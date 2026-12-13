// State machine for Phase 8 cross-device My List sync (REST reconcile + debounced push +
// visibility-scoped Socket.IO live updates). Purely dependency-injected for deterministic unit tests.
import { merge, parseObject, type Entry, type List } from '../list/model.ts'
import type { Account } from '../signin/account.ts'
import type { ApiResult, SyncError } from './api.ts'
import { LOCAL_SYNC, type SyncSnapshot } from './types.ts'

export type SyncTimers = {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
}

export type SyncStore = {
  read(): List
  subscribe(listener: () => void): () => void
  mergeRemote(remote: List): List
}

export type SyncAuth = (send: (data: object) => void) => void

export interface SyncSocket {
  readonly connected: boolean
  readonly active: boolean
  on(
    event: 'connect' | 'disconnect' | 'connect_error' | 'list:update',
    listener: (payload?: unknown) => void,
  ): unknown
  connect(): unknown
  disconnect(): unknown
  timeout(ms: number): {
    emitWithAck(event: 'list:subscribe' | 'list:unsubscribe'): Promise<unknown>
  }
}

export type SyncEngineDeps = {
  store: SyncStore
  timers: SyncTimers
  remember: (signedIn: boolean) => void
  loadAccount: () => Promise<Account>
  fetchList: (token: string) => Promise<ApiResult<List>>
  pushList: (token: string, items: List) => Promise<ApiResult<List>>
  openSocket: (auth: SyncAuth) => SyncSocket
  isVisible: () => boolean
  isOnline: () => boolean
  isChatOpen: () => boolean
  onSnapshot?: (snapshot: SyncSnapshot) => void
}

const DEBOUNCE_MS = 250
const WAKING_MS = 2_500
const SOCKET_ACK_MS = 10_000
const BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 30_000]

function rankEntry(e: Entry) {
  return [e.updatedAt, e.deleted ? 1 : 0, e.status === 'SAVED' ? 1 : 0, e.favorite ? 1 : 0]
}

/** True iff `local` strictly beats `remote` under store.ts / server LWW + tie-break order. */
function strictlyBeats(local: Entry, remote: Entry) {
  const a = rankEntry(local)
  const b = rankEntry(remote)
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

/** Entries in `local` that are absent from `synced` or strictly beat `synced`. */
export function dirtyEntries(local: List, synced: List): List {
  const dirty: List = {}
  for (const [id, entry] of Object.entries(local)) {
    if (!Object.hasOwn(synced, id) || strictlyBeats(entry, synced[id])) {
      dirty[id] = entry
    }
  }
  return dirty
}

function errorWords(error: SyncError, retryAfterMs?: number): string {
  if (error === 'offline')
    return 'Offline. Changes stay saved here and sync once you’re back online.'
  if (error === 'rate-limited') {
    const sec = Math.max(1, Math.ceil((retryAfterMs ?? 5000) / 1000))
    return `Sync is cooling down. Trying again in ${sec} s.`
  }
  if (error === 'list-cap-exceeded')
    return 'Your list hit the 4,000-item sync cap. Remove older titles to sync more.'
  if (error === 'invalid') return 'Sync couldn’t send this change. Reload and try again.'
  if (error === 'server-error') return 'Sync hit a problem on the server. Try again in a moment.'
  return 'Couldn’t reach the sync server right now. Changes stay saved here.'
}

export function createSyncEngine(deps: SyncEngineDeps) {
  let gen = 0
  let reconcileSeq = 0
  let socketAuthSeq = 0
  let socketConnectSeq = 0
  let snapshot: SyncSnapshot = LOCAL_SYNC
  let account: Account | null = null
  let unsubAuth: (() => void) | null = null
  let unsubStore: (() => void) | null = null
  let socket: SyncSocket | null = null
  let socketConnectedOnce = false
  let sentAuthToken = false
  let forceFreshSocketToken = false
  let retriedBadSocketToken = false
  let tokenExpiredRetries = 0
  let backoffStep = 0
  let lastServer: List = {}

  let debounceTimer: unknown = null
  let wakingTimer: unknown = null
  let retryTimer: unknown = null
  let socketRetryTimer: unknown = null
  // Generation-owned push mutex so stale generations can never deadlock or clobber newer ones.
  let pushingGen: number | null = null
  let pendingPush = false
  let reconciling = false
  let needsReconcile = true
  let capBlocked = false
  let suppressSchedule = false

  const clearTimer = (t: unknown) => {
    if (t !== null) deps.timers.clearTimeout(t)
    return null
  }

  function clearAllTimers() {
    debounceTimer = clearTimer(debounceTimer)
    wakingTimer = clearTimer(wakingTimer)
    retryTimer = clearTimer(retryTimer)
    socketRetryTimer = clearTimer(socketRetryTimer)
  }

  function emit(next: SyncSnapshot, force = false) {
    if (
      !force &&
      snapshot.status === next.status &&
      snapshot.signedIn === next.signedIn &&
      snapshot.waking === next.waking &&
      snapshot.error === next.error
    )
      return
    snapshot = next
    deps.onSnapshot?.(snapshot)
  }

  function disconnectSocket() {
    socketAuthSeq++
    socketConnectSeq++
    socketRetryTimer = clearTimer(socketRetryTimer)
    if (socket) {
      socket.disconnect()
      socket = null
    }
    socketConnectedOnce = false
    sentAuthToken = false
    forceFreshSocketToken = false
    retriedBadSocketToken = false
    tokenExpiredRetries = 0
    backoffStep = 0
  }

  function resetToLocal(clearHint: boolean, signOutProvider = false) {
    const prevAccount = account
    gen++
    reconcileSeq++
    clearAllTimers()
    disconnectSocket()
    unsubStore?.()
    unsubStore = null
    unsubAuth?.()
    unsubAuth = null
    account = null
    lastServer = {}
    pushingGen = null
    pendingPush = false
    reconciling = false
    needsReconcile = true
    capBlocked = false
    suppressSchedule = false
    if (clearHint) deps.remember(false)
    // Force notification so an optimistic syncing snapshot in lib/sync.ts always clears to LOCAL_SYNC.
    emit(LOCAL_SYNC, true)
    if (signOutProvider && prevAccount) {
      void prevAccount.signOut().catch(() => {})
    }
  }

  async function withFreshTokenRetry<T>(
    runGen: number,
    call: (token: string) => Promise<ApiResult<T>>,
  ): Promise<ApiResult<T> | null> {
    const acc = account
    if (!acc || runGen !== gen) return null
    let token: string | null
    try {
      token = await acc.token(false)
    } catch {
      return { ok: false, error: deps.isOnline() ? 'unreachable' : 'offline' }
    }
    if (runGen !== gen) return null
    if (!token) {
      resetToLocal(true, true)
      return null
    }
    const first = await call(token)
    if (runGen !== gen) return null
    if (first.ok || (first.error !== 'bad-token' && first.error !== 'sign-in-required')) {
      return first
    }
    // Single fresh-token retry on 401.
    let fresh: string | null
    try {
      fresh = await acc.token(true)
    } catch {
      return { ok: false, error: deps.isOnline() ? 'unreachable' : 'offline' }
    }
    if (runGen !== gen) return null
    if (!fresh) {
      resetToLocal(true, true)
      return null
    }
    const second = await call(fresh)
    if (runGen !== gen) return null
    if (!second.ok && (second.error === 'bad-token' || second.error === 'sign-in-required')) {
      resetToLocal(true, true)
      return null
    }
    return second
  }

  function handleApiFailure(
    runGen: number,
    error: SyncError,
    retryAfterMs: number | undefined,
    fromReconcile: boolean,
  ) {
    if (runGen !== gen) return
    wakingTimer = clearTimer(wakingTimer)
    debounceTimer = clearTimer(debounceTimer)
    if (error === 'offline') {
      emit({ status: 'offline', signedIn: true, waking: false, error: errorWords(error) })
      return
    }
    if (error === 'list-cap-exceeded') {
      capBlocked = true
      emit({ status: 'error', signedIn: true, waking: false, error: errorWords(error) })
      return
    }
    if (error === 'rate-limited') {
      const wait = Math.min(60_000, Math.max(1_000, retryAfterMs ?? 5_000))
      emit({ status: 'error', signedIn: true, waking: false, error: errorWords(error, wait) })
      retryTimer = clearTimer(retryTimer)
      retryTimer = deps.timers.setTimeout(() => {
        retryTimer = null
        if (runGen !== gen) return
        if (fromReconcile || needsReconcile) void reconcile(runGen)
        else void flushDirty(runGen)
      }, wait)
      return
    }
    emit({ status: 'error', signedIn: true, waking: false, error: errorWords(error) })
  }

  function resumeSocketIfNeeded(runGen: number) {
    if (runGen === gen && socket === null && socketRetryTimer === null && shouldHoldSocket()) {
      scheduleSocketReconnect(runGen)
    }
  }

  async function flushDirty(runGen: number) {
    if (runGen !== gen || !account || capBlocked || retryTimer !== null) return
    debounceTimer = clearTimer(debounceTimer)
    if (pushingGen === runGen) {
      pendingPush = true
      return
    }
    if (!deps.isOnline()) {
      emit({ status: 'offline', signedIn: true, waking: false, error: errorWords('offline') })
      return
    }
    pushingGen = runGen
    try {
      while (runGen === gen && account) {
        pendingPush = false
        const dirty = dirtyEntries(deps.store.read(), lastServer)
        if (Object.keys(dirty).length === 0) {
          if (
            !reconciling &&
            !needsReconcile &&
            !capBlocked &&
            deps.isOnline() &&
            snapshot.status !== 'synced'
          ) {
            emit({ status: 'synced', signedIn: true, waking: false, error: null })
            resumeSocketIfNeeded(runGen)
          }
          break
        }
        const res = await withFreshTokenRetry(runGen, (tok) => deps.pushList(tok, dirty))
        if (!res || runGen !== gen) return
        if (!res.ok) {
          handleApiFailure(runGen, res.error, res.retryAfterMs, false)
          if (res.committed) {
            lastServer = merge(lastServer, res.committed)
            suppressSchedule = true
            try {
              deps.store.mergeRemote(res.committed)
            } finally {
              suppressSchedule = false
            }
          }
          return
        }
        capBlocked = false
        lastServer = merge(lastServer, res.items)
        deps.store.mergeRemote(res.items)
        if (runGen === gen && !reconciling && !needsReconcile && !pendingPush && deps.isOnline()) {
          emit({ status: 'synced', signedIn: true, waking: false, error: null })
          resumeSocketIfNeeded(runGen)
        }
        if (!pendingPush) break
      }
    } finally {
      if (pushingGen === runGen) pushingGen = null
    }
    // If initial GET /me/list had failed earlier, reconcile now so we never claim SYNCED LIVE
    // without pulling the user's cloud list.
    if (
      runGen === gen &&
      account &&
      needsReconcile &&
      !reconciling &&
      !capBlocked &&
      retryTimer === null
    ) {
      void reconcile(runGen)
    }
  }

  function schedulePush(runGen: number) {
    if (suppressSchedule || runGen !== gen || !account || capBlocked || retryTimer !== null) return
    const dirty = dirtyEntries(deps.store.read(), lastServer)
    if (Object.keys(dirty).length === 0) return
    if (!deps.isOnline()) {
      emit({ status: 'offline', signedIn: true, waking: false, error: errorWords('offline') })
      return
    }
    debounceTimer = clearTimer(debounceTimer)
    debounceTimer = deps.timers.setTimeout(() => {
      debounceTimer = null
      void flushDirty(runGen)
    }, DEBOUNCE_MS)
  }

  async function reconcile(runGen: number) {
    if (runGen !== gen || !account) return
    const seq = ++reconcileSeq
    reconciling = true
    retryTimer = clearTimer(retryTimer)
    if (!deps.isOnline()) {
      reconciling = false
      emit({ status: 'offline', signedIn: true, waking: false, error: errorWords('offline') })
      return
    }
    emit({ status: 'syncing', signedIn: true, waking: false, error: null })
    wakingTimer = clearTimer(wakingTimer)
    wakingTimer = deps.timers.setTimeout(() => {
      wakingTimer = null
      if (runGen === gen && seq === reconcileSeq && snapshot.status === 'syncing') {
        emit({ status: 'syncing', signedIn: true, waking: true, error: null })
      }
    }, WAKING_MS)

    try {
      const fetched = await withFreshTokenRetry(runGen, (tok) => deps.fetchList(tok))
      if (seq === reconcileSeq) wakingTimer = clearTimer(wakingTimer)
      if (!fetched || runGen !== gen || seq !== reconcileSeq) return
      if (!fetched.ok) {
        needsReconcile = true
        handleApiFailure(runGen, fetched.error, fetched.retryAfterMs, true)
        return
      }
      needsReconcile = false
      lastServer = merge(lastServer, fetched.items)
      suppressSchedule = true
      try {
        deps.store.mergeRemote(fetched.items)
      } finally {
        suppressSchedule = false
      }
    } finally {
      if (seq === reconcileSeq) reconciling = false
    }

    if (runGen !== gen || seq !== reconcileSeq) return
    const dirty = dirtyEntries(deps.store.read(), lastServer)
    if (Object.keys(dirty).length > 0) {
      if (capBlocked) {
        emit({
          status: 'error',
          signedIn: true,
          waking: false,
          error: errorWords('list-cap-exceeded'),
        })
        resumeSocketIfNeeded(runGen)
      } else {
        await flushDirty(runGen)
      }
    } else if (runGen === gen && seq === reconcileSeq && deps.isOnline()) {
      capBlocked = false
      emit({ status: 'synced', signedIn: true, waking: false, error: null })
      resumeSocketIfNeeded(runGen)
    }
  }

  function shouldHoldSocket() {
    return account !== null && deps.isVisible() && !deps.isChatOpen() && deps.isOnline()
  }

  function scheduleSocketReconnect(runGen: number, delayMs?: number) {
    if (runGen !== gen || !shouldHoldSocket()) return
    socketRetryTimer = clearTimer(socketRetryTimer)
    const wait = delayMs ?? BACKOFF_MS[Math.min(backoffStep++, BACKOFF_MS.length - 1)]
    socketRetryTimer = deps.timers.setTimeout(() => {
      socketRetryTimer = null
      if (runGen === gen && shouldHoldSocket()) ensureSocket(runGen)
    }, wait)
  }

  function ensureSocket(runGen: number) {
    if (runGen !== gen) return
    if (!shouldHoldSocket()) {
      disconnectSocket()
      return
    }
    if (socket && (socket.connected || socket.active)) return
    if (!socket) {
      const s = deps.openSocket((send) => {
        const authAt = ++socketAuthSeq
        const fresh = forceFreshSocketToken
        forceFreshSocketToken = false
        sentAuthToken = false
        const acc = account
        if (!acc || runGen !== gen || socket !== s) return
        void acc.token(fresh).then(
          (token) => {
            if (authAt !== socketAuthSeq || runGen !== gen || socket !== s) return
            if (!token) {
              resetToLocal(true, true)
              return
            }
            sentAuthToken = true
            send({ token })
          },
          () => {
            // Transient token error: disconnect & retry with backoff without sending {} or signing out.
            if (authAt !== socketAuthSeq || runGen !== gen || socket !== s) return
            s.disconnect()
            scheduleSocketReconnect(runGen)
          },
        )
      })
      s.on('connect', () => {
        if (runGen !== gen || socket !== s) return
        const connectAt = ++socketConnectSeq
        if (!sentAuthToken) {
          s.disconnect()
          scheduleSocketReconnect(runGen)
          return
        }
        void s
          .timeout(SOCKET_ACK_MS)
          .emitWithAck('list:subscribe')
          .then(
            (answer) => {
              if (connectAt !== socketConnectSeq || runGen !== gen || socket !== s || !s.connected)
                return
              const res = answer as { ok?: true; error?: string } | null | undefined
              if (res?.ok) {
                backoffStep = 0
                retriedBadSocketToken = false
                tokenExpiredRetries = 0
                const wasReconnect = socketConnectedOnce
                socketConnectedOnce = true
                if (wasReconnect) {
                  needsReconcile = true
                  void reconcile(runGen)
                }
                return
              }
              if (res?.error === 'token-expired') {
                if (tokenExpiredRetries < 1) {
                  tokenExpiredRetries++
                  forceFreshSocketToken = true
                  s.disconnect()
                  scheduleSocketReconnect(runGen, 100)
                } else {
                  disconnectSocket()
                  void reconcile(runGen)
                }
                return
              }
              if (res?.error === 'sign-in-required') {
                resetToLocal(true, true)
                return
              }
              // Any other non-ok answer leaves the socket unsubscribed; disconnect and retry cleanly.
              s.disconnect()
              scheduleSocketReconnect(runGen)
            },
            () => {
              // Subscribe ack timed out while still connected to this same connection: retry cleanly.
              if (connectAt !== socketConnectSeq || runGen !== gen || socket !== s || !s.connected)
                return
              s.disconnect()
              scheduleSocketReconnect(runGen)
            },
          )
      })
      s.on('list:update', (payload) => {
        if (runGen !== gen || socket !== s) return
        if (typeof payload !== 'object' || payload === null || !('items' in payload)) return
        const raw = (payload as { items?: unknown }).items
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return
        const incoming = parseObject(raw)
        if (Object.keys(incoming).length === 0) return
        // Update lastServer BEFORE mergeRemote so store.subscribe sees zero dirty echo!
        lastServer = merge(lastServer, incoming)
        deps.store.mergeRemote(incoming)
      })
      s.on('disconnect', (reason) => {
        if (runGen !== gen || socket !== s) return
        socketConnectSeq++
        if (reason === 'io server disconnect') {
          forceFreshSocketToken = true
          scheduleSocketReconnect(runGen, 100)
        }
      })
      s.on('connect_error', (err) => {
        if (runGen !== gen || socket !== s) return
        const code = err instanceof Error ? err.message : ''
        if (code === 'bad-token') {
          if (!retriedBadSocketToken) {
            retriedBadSocketToken = true
            forceFreshSocketToken = true
            scheduleSocketReconnect(runGen, 100)
          } else {
            disconnectSocket()
            void reconcile(runGen)
          }
          return
        }
        // Only schedule manual reconnect when Socket.IO is not already auto-reconnecting.
        if (!s.active) scheduleSocketReconnect(runGen)
      })
      socket = s
    }
    socket.connect()
  }

  async function activate(acc: Account) {
    const runGen = ++gen
    reconcileSeq++
    clearAllTimers()
    disconnectSocket()
    unsubStore?.()
    unsubStore = null
    unsubAuth?.()
    unsubAuth = null
    lastServer = {}
    pushingGen = null
    pendingPush = false
    reconciling = false
    needsReconcile = true
    capBlocked = false
    suppressSchedule = false
    account = acc

    if (!acc.signedIn) {
      resetToLocal(true)
      return
    }
    deps.remember(true)
    unsubAuth = acc.onChange((signedIn) => {
      if (runGen === gen && !signedIn) resetToLocal(true)
    })
    unsubStore = deps.store.subscribe(() => schedulePush(runGen))
    ensureSocket(runGen)
    await reconcile(runGen)
  }

  function handlePresenceChange() {
    if (!account) return
    if (shouldHoldSocket()) {
      const hadSocket = socket !== null && (socket.connected || socket.active)
      ensureSocket(gen)
      if (!hadSocket) {
        needsReconcile = true
        void reconcile(gen)
      }
    } else {
      disconnectSocket()
    }
  }

  return {
    getSnapshot: () => snapshot,
    /** Boots sync by loading the account provider; stays local if signed out, no-op if already active. */
    async start() {
      if (account !== null) return
      const runGen = ++gen
      let acc: Account
      try {
        acc = await deps.loadAccount()
      } catch {
        if (runGen === gen) {
          emit({
            status: deps.isOnline() ? 'error' : 'offline',
            signedIn: true,
            waking: false,
            error: errorWords(deps.isOnline() ? 'unreachable' : 'offline'),
          })
        }
        return
      }
      if (runGen !== gen) return
      if (!acc.signedIn) {
        resetToLocal(true)
        return
      }
      await activate(acc)
    },
    /** Called right after SyncDialog completes Google/dev sign-in with an already-ready Account. */
    async attachAccount(acc: Account) {
      await activate(acc)
    },
    /** Manual "Sync now" / "Try again": clears cap block and runs full pull + push reconcile. */
    async syncNow() {
      if (!account) {
        await this.start()
        return
      }
      capBlocked = false
      needsReconcile = true
      ensureSocket(gen)
      await reconcile(gen)
    },
    /** Signs out cleanly (including Firebase even if account had not finished loading), preserving local list. */
    async signOut() {
      const acc = account
      resetToLocal(true)
      const outGen = gen
      try {
        const target = acc ?? (await deps.loadAccount())
        if (gen === outGen && target.signedIn) await target.signOut()
      } catch {
        // Local state and hint are already cleared.
      }
    },
    handleVisibility: handlePresenceChange,
    handleChatChange: handlePresenceChange,
    handleOnline() {
      if (!account) {
        if (snapshot.signedIn) void this.start()
        return
      }
      needsReconcile = true
      ensureSocket(gen)
      void reconcile(gen)
    },
    handleOffline() {
      if (!account) return
      disconnectSocket()
      emit({ status: 'offline', signedIn: true, waking: false, error: errorWords('offline') })
    },
    stop() {
      resetToLocal(false)
    },
  }
}

export type SyncEngine = ReturnType<typeof createSyncEngine>
