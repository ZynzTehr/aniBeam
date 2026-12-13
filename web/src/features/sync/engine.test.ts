import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createListStore, entryIn, type List } from '../list/store.ts'
import type { Account } from '../signin/account.ts'
import type { ApiResult } from './api.ts'
import { createSyncEngine, dirtyEntries, type SyncSocket } from './engine.ts'

class FakeTimers {
  nowMs = 10_000
  private nextId = 1
  private timers = new Map<number, { due: number; fn: () => void }>()
  now = () => this.nowMs
  get pendingCount() {
    return this.timers.size
  }
  setTimeout = (fn: () => void, ms: number) => {
    const id = this.nextId++
    this.timers.set(id, { due: this.nowMs + Math.max(0, ms), fn })
    return id
  }
  clearTimeout = (id: unknown) => {
    this.timers.delete(id as number)
  }
  async advance(ms: number) {
    const target = this.nowMs + ms
    while (true) {
      let nextEntry: [number, { due: number; fn: () => void }] | undefined
      for (const entry of this.timers) {
        if (entry[1].due <= target && (!nextEntry || entry[1].due < nextEntry[1].due)) {
          nextEntry = entry
        }
      }
      if (!nextEntry) break
      this.timers.delete(nextEntry[0])
      this.nowMs = nextEntry[1].due
      nextEntry[1].fn()
      await flushMicrotasks()
    }
    this.nowMs = target
    await flushMicrotasks()
  }
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function fakeStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

function makeFakeAccount(initialSignedIn = true) {
  let signedIn = initialSignedIn
  let tokenValue: string | null = initialSignedIn ? 'tok-1' : null
  let freshTokenValue: string | null = initialSignedIn ? 'tok-2' : null
  let tokenThrows = false
  const authListeners = new Set<(v: boolean) => void>()
  const tokenCalls: boolean[] = []
  let signOutCalls = 0
  const account: Account = {
    kind: 'google',
    get signedIn() {
      return signedIn
    },
    signIn: async () => {
      signedIn = true
      tokenValue = 'tok-1'
      for (const l of authListeners) l(true)
      return null
    },
    token: async (fresh) => {
      tokenCalls.push(fresh)
      if (tokenThrows) throw new Error('token-network-error')
      if (!signedIn) return null
      if (fresh) {
        tokenValue = freshTokenValue
        return freshTokenValue
      }
      return tokenValue
    },
    signOut: async () => {
      signOutCalls++
      signedIn = false
      tokenValue = null
      for (const l of authListeners) l(false)
    },
    onChange: (l) => {
      authListeners.add(l)
      return () => authListeners.delete(l)
    },
  }
  return {
    account,
    tokenCalls,
    get signOutCalls() {
      return signOutCalls
    },
    setToken(next: string | null, freshNext = next) {
      tokenValue = next
      freshTokenValue = freshNext
    },
    setTokenThrows(v: boolean) {
      tokenThrows = v
    },
    emitSignedOut() {
      signedIn = false
      tokenValue = null
      for (const l of authListeners) l(false)
    },
  }
}

class FakeSocket implements SyncSocket {
  connected = false
  active = false
  connectCalls = 0
  disconnectCalls = 0
  subscribes = 0
  lastAuth: unknown = null
  subscribeAnswer: unknown = { ok: true }
  subscribeRejects = false
  private handlers = new Map<string, Set<(payload?: unknown) => void>>()
  private authFn: (send: (data: object) => void) => void

  constructor(authFn: (send: (data: object) => void) => void) {
    this.authFn = authFn
  }
  on(event: 'connect' | 'disconnect' | 'connect_error' | 'list:update', fn: (p?: unknown) => void) {
    let set = this.handlers.get(event)
    if (!set) this.handlers.set(event, (set = new Set()))
    set.add(fn)
    return this
  }
  emitServer(event: string, payload?: unknown) {
    for (const fn of this.handlers.get(event) ?? []) fn(payload)
  }
  connect() {
    this.connectCalls++
    this.active = true
    this.authFn((data) => {
      this.lastAuth = data
    })
    return this
  }
  simulateConnect() {
    this.connected = true
    this.emitServer('connect')
  }
  simulateDisconnect(reason: string) {
    this.connected = false
    if (reason === 'io server disconnect') this.active = false
    this.emitServer('disconnect', reason)
  }
  simulateConnectError(code: string, keepActive = false) {
    this.connected = false
    this.active = keepActive
    this.emitServer('connect_error', new Error(code))
  }
  disconnect() {
    this.disconnectCalls++
    this.connected = false
    this.active = false
    return this
  }
  timeout() {
    return {
      emitWithAck: async (event: 'list:subscribe' | 'list:unsubscribe') => {
        if (event === 'list:subscribe') {
          this.subscribes++
          if (this.subscribeRejects) throw new Error('operation has timed out')
          return this.subscribeAnswer
        }
        return { ok: true }
      },
    }
  }
}

test('dirtyEntries follows exact LWW + tie-break order (deleted > SAVED > favorite)', () => {
  const local: List = {
    '1': { status: 'SAVED', favorite: false, updatedAt: 100, deleted: true }, // beats non-deleted at t=100
    '2': { status: 'SAVED', favorite: false, updatedAt: 100 }, // beats WANT at t=100
    '3': { status: 'WANT', favorite: true, updatedAt: 100 }, // beats favorite:false at t=100
    '4': { status: 'WANT', favorite: false, updatedAt: 100 }, // ties -> not dirty
    '5': { status: 'SAVED', favorite: true, updatedAt: 99 }, // loses -> not dirty
  }
  const synced: List = {
    '1': { status: 'SAVED', favorite: true, updatedAt: 100 },
    '2': { status: 'WANT', favorite: true, updatedAt: 100 },
    '3': { status: 'WANT', favorite: false, updatedAt: 100 },
    '4': { status: 'WANT', favorite: false, updatedAt: 100 },
    '5': { status: 'WANT', favorite: false, updatedAt: 100 },
  }
  assert.deepEqual(Object.keys(dirtyEntries(local, synced)).sort(), ['1', '2', '3'])
})

test('signed-out start stays local, clears remember hint, and makes zero API or socket calls', async () => {
  const storage = fakeStorage()
  const store = createListStore({ storage, now: () => 5000 })
  const timers = new FakeTimers()
  const fake = makeFakeAccount(false)
  let fetchCalls = 0
  let socketCreated = 0
  let remembered: boolean | null = null
  const engine = createSyncEngine({
    store,
    timers,
    remember: (v) => void (remembered = v),
    loadAccount: async () => fake.account,
    fetchList: async () => {
      fetchCalls++
      return { ok: true, items: {} }
    },
    pushList: async () => {
      fetchCalls++
      return { ok: true, items: {} }
    },
    openSocket: (auth) => {
      socketCreated++
      return new FakeSocket(auth)
    },
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
  })
  await engine.start()
  assert.equal(remembered, false)
  assert.equal(engine.getSnapshot().status, 'local')
  assert.equal(engine.getSnapshot().signedIn, false)
  assert.equal(fetchCalls, 0)
  assert.equal(socketCreated, 0)
  engine.stop()
})

test('initial sync merges remote, pushes dirty local, debounces, merges server push winners, and ignores malformed list:update without echo', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  store.setStatus(1, 'SAVED') // local-only item at t=10_000

  const fake = makeFakeAccount(true)
  const serverDb: List = {
    '154587': { status: 'WANT', favorite: true, updatedAt: 9000 },
  }
  const pushedBatches: List[] = []
  const sockets: FakeSocket[] = []
  let remembered: boolean | null = null

  const engine = createSyncEngine({
    store,
    timers,
    remember: (v) => void (remembered = v),
    loadAccount: async () => fake.account,
    fetchList: async () => ({ ok: true, items: { ...serverDb } }),
    pushList: async (_token, items) => {
      pushedBatches.push({ ...items })
      const reply = { ...items }
      // Server responds with a newer timestamp on id '30' -> must merge back into local store.
      if (reply['30']) reply['30'] = { status: 'WANT', favorite: true, updatedAt: 20_000 }
      Object.assign(serverDb, reply)
      return { ok: true, items: reply }
    },
    openSocket: (auth) => {
      const s = new FakeSocket(auth)
      sockets.push(s)
      return s
    },
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
  })

  await engine.start()
  await flushMicrotasks()
  assert.equal(remembered, true)
  assert.equal(engine.getSnapshot().status, 'synced')
  assert.deepEqual(entryIn(store.getSnapshot(), 154587), {
    status: 'WANT',
    favorite: true,
    updatedAt: 9000,
  })
  assert.equal(pushedBatches.length, 1)
  assert.deepEqual(Object.keys(pushedBatches[0]), ['1'])

  const socket = sockets[0]
  assert.deepEqual(socket.lastAuth, { token: 'tok-1' })
  socket.simulateConnect()
  await flushMicrotasks()
  assert.equal(socket.subscribes, 1)

  // Malformed list:update payloads (including circular objects and throwing toJSON) never throw.
  const circular: Record<string, unknown> = {}
  circular.self = circular
  const badToJson = {
    toJSON() {
      throw new Error('boom')
    },
  }
  const tickBeforeBad = store.getRemoteTick()
  for (const bad of [
    null,
    undefined,
    'str',
    {},
    { items: null },
    { items: [] },
    { items: circular },
    { items: { '1': badToJson } },
    { items: { '0': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
  ]) {
    socket.emitServer('list:update', bad)
  }
  assert.equal(store.getRemoteTick(), tickBeforeBad)

  // Valid list:update merges remote item 21 and schedules ZERO debounce timer or echo POST.
  const timersBeforeUpdate = timers.pendingCount
  socket.emitServer('list:update', {
    items: { '21': { status: 'SAVED', favorite: true, updatedAt: 12_000 } },
  })
  assert.equal(
    timers.pendingCount,
    timersBeforeUpdate,
    'remote list:update must NOT schedule a push debounce timer',
  )
  await timers.advance(1000)
  assert.equal(store.getRemoteTick(), tickBeforeBad + 1)
  assert.deepEqual(entryIn(store.getSnapshot(), 21), {
    status: 'SAVED',
    favorite: true,
    updatedAt: 12_000,
  })
  assert.equal(pushedBatches.length, 1, 'remote list:update must NOT echo a POST back')

  // Rapid local edits debounce into 1 batched POST and merge server-winning response back locally.
  timers.nowMs = 15_000
  store.setStatus(30, 'SAVED')
  timers.nowMs = 15_050
  store.toggleFavorite(30)
  await timers.advance(200)
  assert.equal(pushedBatches.length, 1)
  await timers.advance(100)
  assert.equal(pushedBatches.length, 2)
  assert.deepEqual(Object.keys(pushedBatches[1]), ['30'])
  assert.equal(pushedBatches[1]['30'].favorite, true)
  assert.deepEqual(entryIn(store.getSnapshot(), 30), {
    status: 'WANT',
    favorite: true,
    updatedAt: 20_000,
  })

  engine.stop()
})

test('429 on GET /me/list retries reconcile (GET before POST even with dirty item) and failed initial GET never claims synced until reconcile finishes', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  store.setStatus(5, 'SAVED') // dirty local item present during 429 retry
  const fake = makeFakeAccount(true)

  const ops: Array<'GET' | 'POST'> = []
  const seenStatuses: string[] = []
  let fetchCalls = 0
  let fetchMode: '429' | '500' | 'defer' | 'ok' = '429'
  let resolveDeferredFetch: ((r: ApiResult<List>) => void) | null = null
  const engine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => fake.account,
    fetchList: async () => {
      fetchCalls++
      ops.push('GET')
      if (fetchMode === '429') {
        fetchMode = 'ok'
        return { ok: false, error: 'rate-limited', retryAfterMs: 3_000 }
      }
      if (fetchMode === '500') {
        fetchMode = 'defer'
        return { ok: false, error: 'server-error' }
      }
      if (fetchMode === 'defer') {
        fetchMode = 'ok'
        return await new Promise<ApiResult<List>>((r) => {
          resolveDeferredFetch = r
        })
      }
      return { ok: true, items: { '154587': { status: 'SAVED', favorite: true, updatedAt: 5000 } } }
    },
    pushList: async (_t, items) => {
      ops.push('POST')
      return { ok: true, items }
    },
    openSocket: (auth) => new FakeSocket(auth),
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
    onSnapshot: (s) => seenStatuses.push(s.status),
  })

  await engine.start()
  assert.equal(fetchCalls, 1)
  assert.equal(engine.getSnapshot().status, 'error')
  assert.equal(entryIn(store.getSnapshot(), 154587), undefined)

  // Local edit made during 429 cooldown must NOT bypass retryAfterMs!
  ops.length = 0
  store.setStatus(6, 'WANT')
  await timers.advance(1_000)
  assert.deepEqual(ops, [], 'local edit during 429 cooldown must not bypass retryAfterMs')

  // Remaining cooldown timer fires -> MUST run GET /me/list reconcile BEFORE pushing dirty items!
  await timers.advance(2_000)
  assert.equal(fetchCalls, 2)
  assert.deepEqual(ops, ['GET', 'POST'])
  assert.equal(engine.getSnapshot().status, 'synced')
  assert.deepEqual(entryIn(store.getSnapshot(), 154587), {
    status: 'SAVED',
    favorite: true,
    updatedAt: 5000,
  })

  // Now fail initial GET on a fresh session -> local edit pushes AND starts deferred reconcile,
  // NEVER emitting 'synced' (not even transiently!) until that reconcile GET resolves!
  fetchMode = '500'
  await engine.attachAccount(fake.account)
  assert.equal(engine.getSnapshot().status, 'error')
  seenStatuses.length = 0
  const fetchesBeforeEdit = fetchCalls
  store.setStatus(99, 'WANT')
  await timers.advance(300)
  assert.equal(
    fetchCalls,
    fetchesBeforeEdit + 1,
    'needsReconcile must pull cloud list after push recovers',
  )
  assert.ok(
    !seenStatuses.includes('synced'),
    `must NOT emit synced even transiently while needsReconcile GET is pending (saw ${seenStatuses.join(', ')})`,
  )
  resolveDeferredFetch!({
    ok: true,
    items: { '154587': { status: 'SAVED', favorite: true, updatedAt: 5000 } },
  })
  await flushMicrotasks()
  assert.equal(engine.getSnapshot().status, 'synced')

  engine.stop()
})

test('waking state, actual refreshed token on 401, double-401 signOut, offline/online, capBlocked, and pendingPush re-entrancy', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  const fake = makeFakeAccount(true)
  fake.setToken('tok-stale', 'tok-fresh')

  let online = true
  let resolveFetch: ((r: ApiResult<List>) => void) | null = null
  let resolveSlowPush: ((r: ApiResult<List>) => void) | null = null
  const seenPushTokens: string[] = []
  const seenPushIds: string[][] = []
  let fetchCount = 0
  let pushMode:
    'ok' | 'offline' | '401-once' | '401-always' | '400' | 'slow' | '429-once' | '429-partial' =
    'ok'
  const sockets: FakeSocket[] = []

  const engine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => fake.account,
    fetchList: async () => {
      fetchCount++
      if (fetchCount === 1) {
        return await new Promise<ApiResult<List>>((r) => {
          resolveFetch = r
        })
      }
      return { ok: true, items: {} }
    },
    pushList: async (token, items) => {
      seenPushTokens.push(token)
      seenPushIds.push(Object.keys(items).sort())
      if (pushMode === 'offline') return { ok: false, error: 'offline' }
      if (pushMode === '401-once') {
        pushMode = 'ok'
        return { ok: false, error: 'bad-token' }
      }
      if (pushMode === '401-always') return { ok: false, error: 'bad-token' }
      if (pushMode === '400') return { ok: false, error: 'list-cap-exceeded' }
      if (pushMode === '429-once') {
        pushMode = 'ok'
        return { ok: false, error: 'rate-limited', retryAfterMs: 2_000 }
      }
      if (pushMode === '429-partial') {
        pushMode = 'ok'
        return {
          ok: false,
          error: 'rate-limited',
          retryAfterMs: 2_000,
          committed: { '63': { status: 'WANT', favorite: true, updatedAt: 99_999 } },
        }
      }
      if (pushMode === 'slow') {
        pushMode = 'ok'
        return await new Promise<ApiResult<List>>((r) => {
          resolveSlowPush = r
        })
      }
      return { ok: true, items }
    },
    openSocket: (auth) => {
      const s = new FakeSocket(auth)
      sockets.push(s)
      return s
    },
    isVisible: () => true,
    isOnline: () => online,
    isChatOpen: () => false,
  })

  const booting = engine.start()
  await flushMicrotasks()
  assert.equal(engine.getSnapshot().status, 'syncing')
  await timers.advance(2_600)
  assert.equal(engine.getSnapshot().waking, true)
  resolveFetch!({ ok: true, items: {} })
  await booting
  assert.equal(engine.getSnapshot().status, 'synced')

  // handleOffline disconnects socket and enters offline state.
  online = false
  engine.handleOffline()
  assert.equal(sockets[0].disconnectCalls, 1)
  assert.equal(engine.getSnapshot().status, 'offline')

  // Local edit offline + handleOnline + 401 refresh must send ACTUAL new token 'tok-fresh'.
  store.setStatus(55, 'WANT')
  online = true
  pushMode = '401-once'
  engine.handleOnline()
  await timers.advance(300)
  assert.deepEqual(seenPushTokens.slice(-2), ['tok-stale', 'tok-fresh'])
  assert.equal(engine.getSnapshot().status, 'synced')

  // pushList returning 'offline' while online flag briefly flips triggers handleApiFailure('offline').
  pushMode = 'offline'
  store.setStatus(56, 'SAVED')
  await timers.advance(300)
  assert.equal(engine.getSnapshot().status, 'offline')

  // pushList 429 retries flushDirty after cooldown.
  pushMode = '429-once'
  store.setStatus(57, 'SAVED')
  await timers.advance(300)
  assert.equal(engine.getSnapshot().status, 'error')
  await timers.advance(2_000)
  assert.equal(engine.getSnapshot().status, 'synced')

  // pendingPush re-entrancy: edit during an in-flight slow push queues a follow-up push.
  pushMode = 'slow'
  const pushesBeforeSlow = seenPushTokens.length
  store.setStatus(58, 'SAVED')
  await timers.advance(300)
  assert.equal(seenPushTokens.length, pushesBeforeSlow + 1)
  store.setStatus(59, 'WANT')
  await timers.advance(300)
  assert.equal(seenPushTokens.length, pushesBeforeSlow + 1, 'still waiting on in-flight push')
  resolveSlowPush!({
    ok: true,
    items: { '58': { status: 'SAVED', favorite: false, updatedAt: timers.nowMs } },
  })
  await flushMicrotasks()
  assert.equal(
    seenPushTokens.length,
    pushesBeforeSlow + 2,
    'queued pendingPush must flush immediately',
  )

  // 400 capBlocked stops subsequent edits until syncNow() clears it.
  pushMode = '400'
  const beforeCap = seenPushTokens.length
  store.setStatus(60, 'SAVED')
  await timers.advance(500)
  assert.equal(engine.getSnapshot().status, 'error')
  store.setStatus(61, 'SAVED')
  await timers.advance(1_000)
  assert.equal(seenPushTokens.length, beforeCap + 1, 'capBlocked must suppress further auto-pushes')
  pushMode = 'ok'
  await engine.syncNow()
  assert.equal(engine.getSnapshot().status, 'synced')

  // Partial batch failure merges committed server winner immediately and retries ONLY uncommitted items!
  pushMode = '429-partial'
  store.setStatus(63, 'SAVED')
  store.setStatus(64, 'WANT')
  await timers.advance(300)
  assert.equal(engine.getSnapshot().status, 'error')
  assert.deepEqual(
    entryIn(store.getSnapshot(), 63),
    { status: 'WANT', favorite: true, updatedAt: 99_999 },
    'committed server winner from partial push failure must merge into store immediately',
  )
  await timers.advance(2_000)
  assert.equal(engine.getSnapshot().status, 'synced')
  assert.deepEqual(
    seenPushIds.at(-1),
    ['64'],
    'retry after partial failure must send ONLY uncommitted item 64, not already-committed 63',
  )

  // Double 401 resets to local AND signs out provider so SyncDialog won't auto-loop.
  pushMode = '401-always'
  const signOutsBefore = fake.signOutCalls
  store.setStatus(62, 'SAVED')
  await timers.advance(300)
  assert.equal(engine.getSnapshot().status, 'local')
  assert.equal(engine.getSnapshot().signedIn, false)
  assert.equal(fake.signOutCalls, signOutsBefore + 1)

  // Null token from account.token(false) on REST call resets to local AND signs out provider.
  const fake2 = makeFakeAccount(true)
  fake2.setToken(null, null)
  await engine.attachAccount(fake2.account)
  assert.equal(engine.getSnapshot().status, 'local')
  assert.equal(engine.getSnapshot().signedIn, false)
  assert.equal(fake2.signOutCalls, 1)
  engine.stop()
})

test('socket auth transient error never signs out; token-expired capped; io server disconnect, bad-token fallback, ack timeout, and cross-gen pushingGen safety', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  const fake = makeFakeAccount(true)
  const sockets: FakeSocket[] = []
  let fetchCalls = 0
  let resolvePush1: ((r: ApiResult<List>) => void) | null = null
  let resolvePush2: ((r: ApiResult<List>) => void) | null = null
  let pushNum = 0

  const engine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => fake.account,
    fetchList: async () => {
      fetchCalls++
      return { ok: true, items: {} }
    },
    pushList: async (_t, items) => {
      pushNum++
      if (pushNum === 1) {
        return await new Promise<ApiResult<List>>((r) => {
          resolvePush1 = r
        })
      }
      if (pushNum === 2) {
        return await new Promise<ApiResult<List>>((r) => {
          resolvePush2 = r
        })
      }
      return { ok: true, items }
    },
    openSocket: (auth) => {
      const s = new FakeSocket(auth)
      sockets.push(s)
      return s
    },
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
  })

  // 1) Transient token() rejection on socket auth & REST must NOT sign out; enters 'error' and retries socket with backoff.
  fake.setTokenThrows(true)
  await engine.attachAccount(fake.account)
  await flushMicrotasks()
  assert.equal(
    engine.getSnapshot().signedIn,
    true,
    'transient socket token error must NOT sign out',
  )
  assert.equal(engine.getSnapshot().status, 'error')
  assert.equal(sockets[0].disconnectCalls, 1)

  // Recover token -> backoff reconnects socket and subscribes cleanly.
  fake.setTokenThrows(false)
  await timers.advance(2_100)
  await flushMicrotasks()
  assert.deepEqual(sockets[0].lastAuth, { token: 'tok-1' })
  sockets[0].simulateConnect()
  await flushMicrotasks()
  assert.equal(sockets[0].subscribes, 1)

  // 2) Same-socket reconnect triggers wasReconnect reconcile.
  const fetchesBeforeReconn = fetchCalls
  sockets[0].simulateDisconnect('transport close')
  sockets[0].simulateConnect()
  await flushMicrotasks()
  assert.equal(fetchCalls, fetchesBeforeReconn + 1)

  // 3) io server disconnect reconnects with fresh token after 100ms.
  const connectsBefore = sockets[0].connectCalls
  sockets[0].simulateDisconnect('io server disconnect')
  await timers.advance(150)
  await flushMicrotasks()
  assert.equal(sockets[0].connectCalls, connectsBefore + 1)
  assert.equal(fake.tokenCalls.at(-1), true)
  assert.deepEqual(sockets[0].lastAuth, { token: 'tok-2' })

  // 4) token-expired ack requests a FRESH token (token(true)) once, then falls back to reconcile (no infinite 100ms loop).
  fake.setToken('tok-2', 'tok-3')
  sockets[0].subscribeAnswer = { error: 'token-expired' }
  sockets[0].simulateConnect()
  await flushMicrotasks()
  await timers.advance(150)
  await flushMicrotasks()
  assert.equal(sockets[0].connectCalls, connectsBefore + 2)
  assert.equal(fake.tokenCalls.at(-1), true, 'token-expired retry must call token(true)')
  assert.deepEqual(sockets[0].lastAuth, { token: 'tok-3' })
  // Second token-expired triggers disconnectSocket + reconcile fallback instead of looping.
  const disconnectsBefore = sockets[0].disconnectCalls
  sockets[0].simulateConnect()
  await flushMicrotasks()
  assert.equal(sockets[0].disconnectCalls, disconnectsBefore + 1)
  await timers.advance(2_100)
  await flushMicrotasks()
  // Fresh socket created after reconcile succeeded.
  assert.equal(sockets.length, 2)

  // 5) Subscribe ack timeout disconnects and escalates backoff (2s -> 4s) until subscribe succeeds!
  // First establish a healthy subscribe on sockets[1] so backoffStep starts at 0.
  sockets[1].simulateConnect()
  await flushMicrotasks()
  assert.equal(sockets[1].subscribes, 1)

  sockets[1].subscribeRejects = true
  sockets[1].simulateDisconnect('transport close')
  sockets[1].simulateConnect()
  await flushMicrotasks()
  assert.equal(sockets[1].disconnectCalls, 1)
  const connectsBeforeFirstRetry = sockets[1].connectCalls
  await timers.advance(2_100)
  await flushMicrotasks()
  assert.equal(sockets[1].connectCalls, connectsBeforeFirstRetry + 1)
  const connectsBeforeSecondFail = sockets[1].connectCalls
  sockets[1].simulateConnect()
  await flushMicrotasks()
  assert.equal(sockets[1].disconnectCalls, 2)
  await timers.advance(2_500)
  assert.equal(
    sockets[1].connectCalls,
    connectsBeforeSecondFail,
    'repeated subscribe timeout must escalate backoff to 4s instead of resetting on connect',
  )
  sockets[1].subscribeRejects = false
  await timers.advance(2_000)
  await flushMicrotasks()
  assert.equal(sockets[1].connectCalls, connectsBeforeSecondFail + 1)
  sockets[1].simulateConnect()
  await flushMicrotasks()
  assert.equal(sockets[1].subscribes, 4)

  // 6) connect_error with active=true schedules ZERO timer and does NOT inflate backoff;
  // bad-token requests a FRESH token once then falls back + recovers.
  const timersBeforeActiveErr = timers.pendingCount
  const connectsBeforeErr = sockets[1].connectCalls
  sockets[1].simulateConnectError('transport error', true)
  assert.equal(
    timers.pendingCount,
    timersBeforeActiveErr,
    'active socket.io reconnect must not schedule a manual reconnect timer',
  )
  await timers.advance(5_000)
  assert.equal(sockets[1].connectCalls, connectsBeforeErr)
  // Prove backoffStep was NOT inflated by active=true: next active=false error retries at 2s (not 4s).
  sockets[1].simulateConnectError('transport error', false)
  await timers.advance(2_100)
  assert.equal(sockets[1].connectCalls, connectsBeforeErr + 1)

  fake.setToken('tok-3', 'tok-4')
  const connectsBeforeBadTok = sockets[1].connectCalls
  sockets[1].simulateConnectError('bad-token', false)
  await timers.advance(150)
  await flushMicrotasks()
  assert.equal(sockets[1].connectCalls, connectsBeforeBadTok + 1)
  assert.equal(fake.tokenCalls.at(-1), true, 'bad-token retry must call token(true)')
  assert.deepEqual(sockets[1].lastAuth, { token: 'tok-4' })
  sockets[1].simulateConnectError('bad-token', false)
  await flushMicrotasks()
  await timers.advance(2_100)
  await flushMicrotasks()
  assert.equal(
    sockets.length,
    3,
    'socket must resume after REST reconcile succeeds on second bad-token',
  )

  // 7) Cross-generation pushingGen mutex: stale gen-1 failure settling while gen-2 push is in flight
  // must neither unlock gen-2's mutex nor clobber gen-2 status/store.
  store.setStatus(70, 'SAVED')
  await timers.advance(300) // starts pushNum=1 (gen 1, pending)
  assert.equal(pushNum, 1)
  const reAct = engine.attachAccount(fake.account) // bumps gen=2, clears pushingGen, starts pushNum=2 (pending)
  await flushMicrotasks()
  assert.equal(pushNum, 2, 'new generation must NOT deadlock on old push')
  // Stale gen-1 push fails while gen-2 push #2 is STILL pending!
  resolvePush1!({ ok: false, error: 'server-error' })
  await flushMicrotasks()
  assert.notEqual(
    engine.getSnapshot().status,
    'error',
    'stale gen-1 error must NOT clobber gen-2 status',
  )
  // Another gen-2 edit while push #2 is pending must queue pendingPush, NOT start concurrent push #3!
  store.setStatus(71, 'WANT')
  await timers.advance(300)
  assert.equal(
    pushNum,
    2,
    'stale gen-1 finally must NOT clear gen-2 pushingGen mutex and allow overlapping push',
  )
  // Settling gen-2 push #2 immediately flushes queued item 71 (pushNum=3) and reaches synced.
  resolvePush2!({
    ok: true,
    items: { '70': { status: 'SAVED', favorite: false, updatedAt: timers.nowMs } },
  })
  await reAct
  await flushMicrotasks()
  assert.equal(pushNum, 3)
  assert.equal(engine.getSnapshot().status, 'synced')

  // 8) acc.onChange(false) resets to local cleanly.
  fake.emitSignedOut()
  assert.equal(engine.getSnapshot().status, 'local')
  assert.equal(engine.getSnapshot().signedIn, false)

  engine.stop()
})

test('loadAccount failure enters recoverable error/offline state and recovers on online, and chat open pauses socket immediately', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  const fake = makeFakeAccount(true)
  let failLoad = true
  let visible = true
  let chatOpen = false
  const sockets: FakeSocket[] = []

  const engine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => {
      if (failLoad) throw new Error('chunk failed')
      return fake.account
    },
    fetchList: async () => ({ ok: true, items: {} }),
    pushList: async (_t, items) => ({ ok: true, items }),
    openSocket: (auth) => {
      const s = new FakeSocket(auth)
      sockets.push(s)
      return s
    },
    isVisible: () => visible,
    isOnline: () => true,
    isChatOpen: () => chatOpen,
  })

  await engine.start()
  assert.equal(engine.getSnapshot().status, 'error')
  assert.equal(engine.getSnapshot().signedIn, true)

  // Returning online recovers loadAccount cleanly.
  failLoad = false
  engine.handleOnline()
  await flushMicrotasks()
  assert.equal(engine.getSnapshot().status, 'synced')
  assert.equal(sockets.length, 1)

  // Manual syncNow() also recovers when loadAccount initially failed (engine.ts:608).
  const retryStore = createListStore({ storage: fakeStorage(), now: () => timers.nowMs })
  let failOnce = true
  const retryEngine = createSyncEngine({
    store: retryStore,
    timers,
    remember: () => {},
    loadAccount: async () => {
      if (failOnce) {
        failOnce = false
        throw new Error('chunk failed')
      }
      return fake.account
    },
    fetchList: async () => ({ ok: true, items: {} }),
    pushList: async (_t, items) => ({ ok: true, items }),
    openSocket: (auth) => new FakeSocket(auth),
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
  })
  await retryEngine.start()
  assert.equal(retryEngine.getSnapshot().status, 'error')
  await retryEngine.syncNow()
  assert.equal(retryEngine.getSnapshot().status, 'synced')
  retryEngine.stop()

  // Opening chat (including picker!) disconnects socket immediately; closing reconnects.
  chatOpen = true
  engine.handleChatChange()
  assert.equal(sockets[0].disconnectCalls, 1)
  chatOpen = false
  engine.handleChatChange()
  assert.equal(sockets.length, 2)
  assert.equal(sockets[1].connectCalls, 1)

  // Hidden tab disconnects; visible reconnects once.
  visible = false
  engine.handleVisibility()
  assert.equal(sockets[1].disconnectCalls, 1)
  visible = true
  engine.handleVisibility()
  assert.equal(sockets.length, 3)

  engine.stop()
})

test('sign-out cancels in-flight reconcile while keeping local list, and overlapping reconcile drops stale result without duplicate visibility fetches', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  store.setStatus(7, 'SAVED')
  const fake = makeFakeAccount(true)
  let visible = true
  const sockets: FakeSocket[] = []
  const resolvers: Array<(r: ApiResult<List>) => void> = []

  const engine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => fake.account,
    fetchList: async () =>
      await new Promise<ApiResult<List>>((r) => {
        resolvers.push(r)
      }),
    pushList: async (_t, items) => ({ ok: true, items }),
    openSocket: (auth) => {
      const s = new FakeSocket(auth)
      sockets.push(s)
      return s
    },
    isVisible: () => visible,
    isOnline: () => true,
    isChatOpen: () => false,
  })

  const firstStart = engine.start()
  await flushMicrotasks()
  assert.equal(resolvers.length, 1)

  // Overlapping syncNow supersedes initial reconcile; stale error must be ignored.
  const secondSync = engine.syncNow()
  await flushMicrotasks()
  assert.equal(resolvers.length, 2)
  resolvers[1]({ ok: true, items: { '10': { status: 'SAVED', favorite: true, updatedAt: 2000 } } })
  await secondSync
  assert.equal(engine.getSnapshot().status, 'synced')
  resolvers[0]({ ok: false, error: 'server-error' })
  await firstStart
  assert.equal(engine.getSnapshot().status, 'synced')

  // Visibility hide + show fires ONE reconcile fetch (new socket connect must NOT fire a 2nd).
  sockets[0].simulateConnect()
  await flushMicrotasks()
  const fetchesBeforeHide = resolvers.length
  visible = false
  engine.handleVisibility()
  visible = true
  engine.handleVisibility()
  await flushMicrotasks()
  assert.equal(resolvers.length, fetchesBeforeHide + 1)
  sockets[1].simulateConnect()
  await flushMicrotasks()
  assert.equal(resolvers.length, fetchesBeforeHide + 1)

  // Sign out while that reconcile fetch is still pending -> stale merge MUST be dropped, local item 7 kept!
  await engine.signOut()
  assert.equal(engine.getSnapshot().status, 'local')
  assert.equal(engine.getSnapshot().signedIn, false)
  resolvers[fetchesBeforeHide]({
    ok: true,
    items: { '999': { status: 'SAVED', favorite: true, updatedAt: 99_999 } },
  })
  await flushMicrotasks()
  assert.equal(entryIn(store.getSnapshot(), 999), undefined)
  assert.ok(entryIn(store.getSnapshot(), 7), 'local list item must stay intact after sign out')
  engine.stop()
})

test('socket edge cases (too-many-connections, sign-in-required, non-ok ack, unauthed connect, null socket token, seq guards), signOut before loadAccount, and forced LOCAL_SYNC emit', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  const fake = makeFakeAccount(true)
  const sockets: FakeSocket[] = []
  const snapshots: string[] = []

  // 1) Forced LOCAL_SYNC notification on signed-out start (clears optimistic syncing snapshot in lib/sync.ts).
  const signedOutAcc = makeFakeAccount(false)
  const bootEngine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => signedOutAcc.account,
    fetchList: async () => ({ ok: true, items: {} }),
    pushList: async (_t, items) => ({ ok: true, items }),
    openSocket: (auth) => new FakeSocket(auth),
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
    onSnapshot: (s) => snapshots.push(s.status),
  })
  await bootEngine.start()
  assert.deepEqual(
    snapshots,
    ['local'],
    'signed-out start must force onSnapshot(LOCAL_SYNC) even from initial local state',
  )
  bootEngine.stop()

  // 2) engine.signOut() when account === null (e.g. after loadAccount error) still calls loadAccount().signOut().
  let failLoad = true
  const preSignOutEngine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => {
      if (failLoad) {
        failLoad = false
        throw new Error('offline chunk')
      }
      return fake.account
    },
    fetchList: async () => ({ ok: true, items: {} }),
    pushList: async (_t, items) => ({ ok: true, items }),
    openSocket: (auth) => new FakeSocket(auth),
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
  })
  await preSignOutEngine.start()
  assert.equal(preSignOutEngine.getSnapshot().status, 'error')
  await preSignOutEngine.signOut()
  assert.equal(fake.signOutCalls, 1, 'signOut with null account must still sign out provider')
  assert.equal(preSignOutEngine.getSnapshot().status, 'local')
  preSignOutEngine.stop()

  // 3) Socket connect_error('too-many-connections'), non-ok subscribe ack, connect before auth,
  // socketConnectSeq mid-ack disconnect safety, socketAuthSeq stale auth safety, sign-in-required, and null token.
  const fake3 = makeFakeAccount(true)
  let deferSubscribeReject: ((err: Error) => void) | null = null

  class DeferredAckSocket extends FakeSocket {
    override timeout() {
      return {
        emitWithAck: async (event: 'list:subscribe' | 'list:unsubscribe') => {
          if (event === 'list:subscribe') {
            this.subscribes++
            if (this.subscribeRejects) {
              return await new Promise((_resolve, reject) => {
                deferSubscribeReject = reject
              })
            }
            return this.subscribeAnswer
          }
          return { ok: true }
        },
      }
    }
  }

  const engine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => fake3.account,
    fetchList: async () => ({ ok: true, items: {} }),
    pushList: async (_t, items) => ({ ok: true, items }),
    openSocket: (auth) => {
      const s = new DeferredAckSocket(auth)
      sockets.push(s)
      return s
    },
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
  })

  await engine.attachAccount(fake3.account)
  await flushMicrotasks()
  const s0 = sockets[0]

  // 3a) too-many-connections with active=false schedules backoff reconnect (2s).
  const connectsBeforeTmc = s0.connectCalls
  s0.simulateConnectError('too-many-connections', false)
  await timers.advance(1_900)
  assert.equal(s0.connectCalls, connectsBeforeTmc)
  await timers.advance(200)
  assert.equal(s0.connectCalls, connectsBeforeTmc + 1)

  // 3b) Unexpected non-ok list:subscribe ack disconnects and schedules backoff reconnect.
  s0.subscribeAnswer = { error: 'server-error' }
  const discBeforeNonOk = s0.disconnectCalls
  s0.simulateConnect()
  await flushMicrotasks()
  assert.equal(s0.disconnectCalls, discBeforeNonOk + 1)
  s0.subscribeAnswer = { ok: true }
  await timers.advance(2_100)
  await flushMicrotasks()

  // 3c) socketConnectSeq guard: disconnect mid-ack, RECONNECT (s0.connected === true on conn #2),
  // then stale ack #1 rejects -> MUST NOT disconnect conn #2 or schedule reconnect!
  s0.subscribeRejects = true
  s0.simulateConnect()
  await flushMicrotasks()
  s0.simulateDisconnect('transport close')
  s0.subscribeRejects = false
  s0.subscribeAnswer = { ok: true }
  s0.simulateConnect() // conn #2 is now LIVE (s0.connected === true)!
  await flushMicrotasks()
  assert.equal(s0.connected, true)
  const discAfterReconnect = s0.disconnectCalls
  const timersAfterReconnect = timers.pendingCount
  deferSubscribeReject!(new Error('stale ack #1 timeout'))
  await flushMicrotasks()
  assert.equal(
    s0.disconnectCalls,
    discAfterReconnect,
    'stale ack timeout must not disconnect live conn #2',
  )
  assert.equal(timers.pendingCount, timersAfterReconnect, 'stale ack timeout must not burn backoff')

  // 3d) connect firing before sentAuthToken is true disconnects and retries instead of emitting unauthed list:subscribe.
  const slowTokenResolvers: Array<(t: string | null) => void> = []
  const slowFake = makeFakeAccount(true)
  const slowAcc: Account = {
    ...slowFake.account,
    get signedIn() {
      return slowFake.account.signedIn
    },
    token: async () =>
      await new Promise<string | null>((r) => {
        slowTokenResolvers.push(r)
      }),
    signOut: () => slowFake.account.signOut(),
    onChange: (l) => slowFake.account.onChange(l),
  }
  const socketsUnauth: FakeSocket[] = []
  const unauthEngine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => slowAcc,
    fetchList: async () => ({ ok: true, items: {} }),
    pushList: async (_t, items) => ({ ok: true, items }),
    openSocket: (auth) => {
      const s = new FakeSocket(auth)
      socketsUnauth.push(s)
      return s
    },
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
  })
  void unauthEngine.attachAccount(slowAcc)
  const su = socketsUnauth[0]
  // slowTokenResolvers[0] = socket auth #1; slowTokenResolvers[1] = reconcile REST token.
  assert.equal(slowTokenResolvers.length, 2)
  // Socket connects BEFORE async token() resolves -> sentAuthToken is false -> disconnects!
  su.simulateConnect()
  assert.equal(su.subscribes, 0, 'must not subscribe before sentAuthToken is true')
  assert.equal(su.disconnectCalls, 1)
  // Stale first socket auth promise resolving later after reconnect must NOT call send() (socketAuthSeq guard)!
  su.lastAuth = null
  su.connect() // queues slowTokenResolvers[2] and bumps socketAuthSeq
  assert.equal(slowTokenResolvers.length, 3)
  slowTokenResolvers[0]('stale-tok')
  await flushMicrotasks()
  assert.equal(su.lastAuth, null, 'stale socket auth callback must not send token')
  // Null token in active socket auth callback signs out provider and resets to local!
  slowTokenResolvers[2](null)
  await flushMicrotasks()
  assert.equal(unauthEngine.getSnapshot().status, 'local')
  assert.equal(slowFake.signOutCalls, 1)
  unauthEngine.stop()

  // 3e) list:subscribe { error: 'sign-in-required' } resets to local AND signs out provider!
  s0.subscribeAnswer = { error: 'sign-in-required' }
  const signOutsBeforeReq = fake3.signOutCalls
  s0.simulateConnect()
  await flushMicrotasks()
  assert.equal(engine.getSnapshot().status, 'local')
  assert.equal(engine.getSnapshot().signedIn, false)
  assert.equal(fake3.signOutCalls, signOutsBeforeReq + 1)
  engine.stop()
})

test('Round 3 guards: start() while active is a no-op, partial failure with server winners never bypasses capBlocked/429, and pendingPush suppresses premature synced emit', async () => {
  const storage = fakeStorage()
  const timers = new FakeTimers()
  const store = createListStore({ storage, now: () => timers.nowMs })
  const fake = makeFakeAccount(true)
  const statuses: string[] = []
  let loadAccountCalls = 0
  let failLoadAccount = false
  let pushCalls = 0
  let pushMode: 'ok' | 'partial-400' | 'partial-429' | 'slow-then-500' = 'ok'
  let resolveSlow: ((r: ApiResult<List>) => void) | null = null

  const engine = createSyncEngine({
    store,
    timers,
    remember: () => {},
    loadAccount: async () => {
      loadAccountCalls++
      if (failLoadAccount) throw new Error('offline')
      return fake.account
    },
    fetchList: async () => ({ ok: true, items: {} }),
    pushList: async (_t, items) => {
      pushCalls++
      if (pushMode === 'partial-400') {
        pushMode = 'ok'
        return {
          ok: false,
          error: 'list-cap-exceeded',
          committed: { '80': { status: 'WANT', favorite: true, updatedAt: 99_999 } },
        }
      }
      if (pushMode === 'partial-429') {
        pushMode = 'ok'
        return {
          ok: false,
          error: 'rate-limited',
          retryAfterMs: 5_000,
          committed: { '82': { status: 'WANT', favorite: true, updatedAt: 99_999 } },
        }
      }
      if (pushMode === 'slow-then-500') {
        pushMode = 'ok'
        if (pushCalls === 1) {
          return await new Promise<ApiResult<List>>((r) => {
            resolveSlow = r
          })
        }
        return { ok: false, error: 'server-error' }
      }
      return { ok: true, items }
    },
    openSocket: (auth) => new FakeSocket(auth),
    isVisible: () => true,
    isOnline: () => true,
    isChatOpen: () => false,
    onSnapshot: (s) => statuses.push(s.status),
  })

  await engine.start()
  assert.equal(loadAccountCalls, 1)

  // 1) Partial 400 failure with server winner in committed merges winner WITHOUT scheduling a 250ms retry past capBlocked!
  pushMode = 'partial-400'
  store.setStatus(80, 'SAVED')
  store.setStatus(81, 'SAVED')
  await timers.advance(300)
  assert.equal(engine.getSnapshot().status, 'error')
  assert.deepEqual(entryIn(store.getSnapshot(), 80), {
    status: 'WANT',
    favorite: true,
    updatedAt: 99_999,
  })
  const pushesAfter400 = pushCalls
  await timers.advance(1_000)
  assert.equal(
    pushCalls,
    pushesAfter400,
    'partial 400 committed merge must not re-push past capBlocked',
  )

  // 2) Calling start() while account is active (even in error/capBlocked!) is a strict no-op:
  // never calls loadAccount, never orphans listeners, never wipes capBlocked!
  // Also prove a non-syncNow reconcile (e.g. handleOnline) while capBlocked NEVER wedges in 'syncing'!
  failLoadAccount = true
  await engine.start()
  assert.equal(loadAccountCalls, 1, 'start() while active must not reload account or bump gen')
  assert.equal(engine.getSnapshot().status, 'error')
  engine.handleOnline()
  await flushMicrotasks()
  assert.equal(
    engine.getSnapshot().status,
    'error',
    'reconcile while capBlocked must return to error (never wedge on syncing)',
  )
  await engine.syncNow() // clears capBlocked and pushes item 81 using the intact active listeners!
  assert.equal(engine.getSnapshot().status, 'synced')

  // 3) Partial 429 failure with server winner in committed must NOT schedule a 250ms retry past retryAfterMs!
  pushMode = 'partial-429'
  store.setStatus(82, 'SAVED')
  store.setStatus(83, 'SAVED')
  await timers.advance(300)
  assert.equal(engine.getSnapshot().status, 'error')
  const pushesAfter429 = pushCalls
  await timers.advance(1_000)
  assert.equal(pushCalls, pushesAfter429, 'partial 429 committed merge must not bypass 5s cooldown')
  await timers.advance(4_000)
  assert.equal(pushCalls, pushesAfter429 + 1)
  assert.equal(engine.getSnapshot().status, 'synced')

  // 4) flushDirty starting from 'error' with pendingPush=true must NOT flash 'synced' before the queued push finishes!
  pushMode = 'slow-then-500'
  pushCalls = 1 // force immediate 500 to put snapshot into 'error'
  store.setStatus(86, 'SAVED')
  await timers.advance(300)
  assert.equal(engine.getSnapshot().status, 'error')
  pushCalls = 0
  pushMode = 'slow-then-500'
  store.setStatus(84, 'SAVED')
  await timers.advance(300) // starts push #1 (pending) while status is still 'error'
  statuses.length = 0
  store.setStatus(85, 'WANT')
  await timers.advance(300) // sets pendingPush = true
  pushMode = 'slow-then-500' // push #2 will return 500!
  resolveSlow!({
    ok: true,
    items: { '84': { status: 'SAVED', favorite: false, updatedAt: timers.nowMs } },
  })
  await flushMicrotasks()
  assert.ok(
    !statuses.includes('synced'),
    `flushDirty must not emit synced while pendingPush is queued (saw ${statuses.join(', ')})`,
  )
  assert.equal(engine.getSnapshot().status, 'error')

  engine.stop()
})
