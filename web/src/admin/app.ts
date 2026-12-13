// Option A (Tabbed Manga Ledger) Mod Desk controller for /admin.
// All user-provided strings (handles, message bodies, reasons, room keys) render strictly via
// textContent / createTextNode through dom.ts, never innerHTML.
import type { Account, Failure } from '../features/signin/account.ts'
import { createAdminApi, type AdminApi, type AdminMe } from './api.ts'
import { renderAuditTab } from './audit-tab.ts'
import { renderBanDrawer } from './ban-drawer.ts'
import { h, replace } from './dom.ts'
import { captureFocus, focusByKey, restoreFocus } from './focus.ts'
import { renderGate } from './gate.ts'
import { renderReportsTab } from './reports-tab.ts'
import { renderRoomsTab } from './rooms-tab.ts'
import {
  createInitialState,
  resetSessionData,
  type AdminViewActions,
  type BanDrawerState,
  type Gate,
  type TabId,
} from './state.ts'
import { renderUsersTab } from './users-tab.ts'
import { adminErrorText, normalizeBanReason } from './validate.ts'

const SIGN_IN_ERRORS: Record<Exclude<Failure, 'dev-name'>, string> = {
  blocked:
    'Your browser or an ad blocker stopped Google’s window. Allow pop-ups or pause your ad blocker for this site, then try again.',
  blocker:
    'An ad blocker or browser extension stopped Google’s sign-in window. Pause it for this site or try another browser, then try again.',
  closed: 'Google’s window closed before you signed in. Try again when you’re ready.',
  offline: 'Sign-in needs a connection. Check yours and try again.',
  unreachable:
    'Couldn’t reach Google sign-in. Check your connection or pause your ad blocker for this site, then try again.',
  'in-app': 'Google sign-in doesn’t work inside some apps. Open this page in Safari or Chrome.',
  other: 'Sign-in didn’t work. Try again.',
}

function signInErrorText(failure: Failure): string {
  if (failure === 'dev-name') {
    return import.meta.env.DEV
      ? 'Use 1 to 20 letters, numbers, or _ (for example: admin).'
      : SIGN_IN_ERRORS.other
  }
  return SIGN_IN_ERRORS[failure]
}

export function mountAdminApp(
  root: HTMLElement,
  opts: {
    serverUrl: string
    loadAccount: (() => Promise<Account>) | null
  },
) {
  let disposed = false
  let account: Account | null = null
  let api: AdminApi | null = null
  let unwatchAccount: (() => void) | null = null
  let wakeTimer: ReturnType<typeof setTimeout> | null = null
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  let announceTimer: ReturnType<typeof setTimeout> | null = null
  let tabAbort: AbortController | null = null
  let userHistoryAbort: AbortController | null = null
  let authSeq = 0
  let tabSeq = 0
  let historySeq = 0

  // Keep polite status and assertive alert live regions persistently mounted inside a footer
  // landmark so screen readers always hear updates and repeat announcements never coalesce away.
  const viewHost = h('div', null)
  const liveHost = h('div', {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  })
  const alertHost = h('div', {
    role: 'alert',
    'aria-live': 'assertive',
    'aria-atomic': 'true',
  })
  const liveFooter = h('footer', { className: 'ab-adm-sr' }, liveHost, alertHost)
  replace(root, viewHost, liveFooter)

  const initialGate: Gate = !opts.serverUrl
    ? { kind: 'chat-off' }
    : !opts.loadAccount
      ? { kind: 'error', message: 'Sign-in is not configured on this build.' }
      : { kind: 'loading', waking: false }

  const state = createInitialState(initialGate)

  function clearWakeTimer() {
    if (wakeTimer !== null) {
      clearTimeout(wakeTimer)
      wakeTimer = null
    }
  }

  function clearSearchTimer() {
    if (searchTimer !== null) {
      clearTimeout(searchTimer)
      searchTimer = null
    }
  }

  function clearAnnounceTimer() {
    if (announceTimer !== null) {
      clearTimeout(announceTimer)
      announceTimer = null
    }
  }

  function announce(text: string, assertive = false) {
    clearAnnounceTimer()
    liveHost.textContent = ''
    alertHost.textContent = ''
    if (!text) return
    const target = assertive ? alertHost : liveHost
    // Schedule text insertion on a macrotask so identical consecutive messages still announce.
    announceTimer = setTimeout(() => {
      announceTimer = null
      if (!disposed) target.textContent = text
    }, 40)
  }

  function cancelUserHistory(clearState: boolean) {
    historySeq++
    userHistoryAbort?.abort()
    userHistoryAbort = null
    state.inspectedLoading = false
    if (clearState) {
      state.inspectedHandle = null
      state.inspectedMessages = []
      state.inspectedNextBefore = null
    }
  }

  function resetData() {
    tabSeq++
    clearSearchTimer()
    clearAnnounceTimer()
    tabAbort?.abort()
    tabAbort = null
    cancelUserHistory(true)
    resetSessionData(state)
    liveHost.textContent = ''
    alertHost.textContent = ''
  }

  function setNotice(text: string, error = false) {
    state.notice = { text, error }
    announce(text, error)
    render()
  }

  async function handleAuthFailure(status: number, error: string, seq: number): Promise<boolean> {
    if (disposed || seq !== authSeq) return true
    if (
      status === 401 &&
      (error === 'sign-in-required' || error === 'bad-token' || error === 'token-expired')
    ) {
      authSeq++
      state.signingIn = false
      clearWakeTimer()
      resetData()
      state.gate = {
        kind: 'signed-out',
        ready: account !== null,
        error: 'Your sign-in ended. Sign in again to continue.',
      }
      announce('Your sign-in ended. Sign in again to continue.', true)
      render()
      return true
    }
    if (status === 403 && api) {
      const check = await api.getMe()
      if (disposed || seq !== authSeq) return true
      if (!check.ok && check.status === 403) {
        authSeq++
        state.signingIn = false
        clearWakeTimer()
        resetData()
        state.gate = { kind: 'forbidden' }
        render()
        return true
      }
      if (!check.ok && check.status === 401) {
        return handleAuthFailure(check.status, check.error, seq)
      }
    }
    return false
  }

  function doSignOut() {
    if (!account) return
    const seq = ++authSeq
    state.signingIn = false
    state.devNameInput = ''
    clearWakeTimer()
    resetData()
    // Keep the sign-in button disabled until account.signOut() completes so a quick click cannot
    // race signInWithPopup against Firebase's async signOut(auth).
    state.gate = { kind: 'signed-out', ready: false, error: null }
    render()
    void account
      .signOut()
      .catch(() => {})
      .finally(() => {
        if (disposed || seq !== authSeq) return
        state.gate = { kind: 'signed-out', ready: true, error: null }
        render()
      })
  }

  function submitSignIn() {
    if (!account || state.gate.kind !== 'signed-out' || !state.gate.ready || state.signingIn) return
    state.signingIn = true
    const seq = ++authSeq
    // Clear any prior sign-in error before calling render() so retries re-announce.
    state.gate = { kind: 'signed-out', ready: true, error: null }
    // Call account.signIn synchronously before any DOM change so Safari preserves the user gesture.
    const pending = account.signIn(
      import.meta.env.DEV && import.meta.env.MODE !== 'firebase'
        ? state.devNameInput.trim()
        : undefined,
    )
    announce('', true)
    render()
    void pending.then(
      (failure) => {
        if (disposed || seq !== authSeq) return
        state.signingIn = false
        if (failure) {
          const msg = signInErrorText(failure)
          state.gate = { kind: 'signed-out', ready: true, error: msg }
          announce(msg, true)
          render()
          return
        }
        void bootstrapMe()
      },
      () => {
        if (disposed || seq !== authSeq) return
        state.signingIn = false
        const msg = signInErrorText('other')
        state.gate = { kind: 'signed-out', ready: true, error: msg }
        announce(msg, true)
        render()
      },
    )
  }

  async function refreshMe(seq: number): Promise<boolean> {
    if (!api || disposed || seq !== authSeq) return false
    const res = await api.getMe()
    if (disposed || seq !== authSeq) return false
    if (!res.ok) {
      if (res.status === 403) {
        authSeq++
        state.signingIn = false
        clearWakeTimer()
        resetData()
        state.gate = { kind: 'forbidden' }
        render()
        return false
      }
      if (res.status === 401) {
        await handleAuthFailure(res.status, res.error, seq)
        return false
      }
      return false
    }
    state.gate = { kind: 'ready', me: res.data }
    return true
  }

  async function bootstrapMe() {
    if (!api || disposed) return
    const seq = ++authSeq
    clearWakeTimer()
    state.gate = { kind: 'loading', waking: false }
    render()
    wakeTimer = setTimeout(() => {
      if (!disposed && seq === authSeq && state.gate.kind === 'loading') {
        state.gate = { kind: 'loading', waking: true }
        announce('Waking up the chat server. This can take up to a minute.')
        render()
      }
    }, 3000)

    const res = await api.getMe()
    if (disposed || seq !== authSeq) return
    clearWakeTimer()
    if (!res.ok) {
      if (res.status === 403) {
        state.gate = { kind: 'forbidden' }
      } else if (res.status === 401) {
        const msg = res.error === 'sign-in-required' ? null : adminErrorText(res.error)
        state.gate = {
          kind: 'signed-out',
          ready: account !== null,
          error: msg,
        }
        if (msg) announce(msg, true)
      } else {
        state.gate = { kind: 'error', message: adminErrorText(res.error, res.retryAfterMs) }
      }
      render()
      return
    }
    state.gate = { kind: 'ready', me: res.data }
    render()
    void loadActiveTab(false)
  }

  async function loadActiveTab(append: boolean, focusTarget?: string) {
    if (!api || state.gate.kind !== 'ready' || disposed) return
    if (append) {
      if (state.activeTab === 'reports' && state.reportLoading) return
      if (state.activeTab === 'users' && state.usersLoading) return
      if (state.activeTab === 'rooms' && state.roomLoading) return
      if (state.activeTab === 'audit' && state.auditLoading) return
    }
    const aSeq = authSeq
    const seq = append ? tabSeq : ++tabSeq
    if (!append) {
      tabAbort?.abort()
      tabAbort = new AbortController()
      state.reportLoading = false
      state.usersLoading = false
      state.roomLoading = false
      state.auditLoading = false
    }
    const signal = tabAbort?.signal
    const stale = () => disposed || aSeq !== authSeq || seq !== tabSeq || Boolean(signal?.aborted)

    if (state.activeTab === 'reports') {
      state.reportLoading = true
      state.reportError = null
      render(focusTarget)
      const res = await api.getReports(
        {
          status: state.reportStatus,
          before: append ? (state.reportNextBefore ?? undefined) : undefined,
        },
        signal,
      )
      if (stale()) return
      state.reportLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (stale()) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        state.reportError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        state.reportItems = append ? [...state.reportItems, ...res.data.items] : res.data.items
        state.reportNextBefore = res.data.nextBefore
      }
      render()
      return
    }

    if (state.activeTab === 'users') {
      state.usersLoading = true
      state.usersError = null
      render(focusTarget)
      const res = await api.getUsers(
        {
          q: state.userQuery.trim() || undefined,
          filter: state.userFilter,
          before: append ? (state.usersNextBefore ?? undefined) : undefined,
        },
        signal,
      )
      if (stale()) return
      state.usersLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (stale()) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        state.usersError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        state.usersList = append ? [...state.usersList, ...res.data.users] : res.data.users
        state.usersNextBefore = res.data.nextBefore
      }
      render()
      return
    }

    if (state.activeTab === 'rooms') {
      if (!state.activeRoomKey) {
        render(focusTarget)
        return
      }
      state.roomLoading = true
      state.roomError = null
      render(focusTarget)
      const res = await api.getRoomMessages(
        state.activeRoomKey,
        append ? (state.roomNextBefore ?? undefined) : undefined,
        signal,
      )
      if (stale()) return
      state.roomLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (stale()) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        state.roomError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        state.roomMessages = append
          ? [...state.roomMessages, ...res.data.messages]
          : res.data.messages
        state.roomNextBefore = res.data.nextBefore
      }
      render()
      return
    }

    if (state.activeTab === 'audit') {
      state.auditLoading = true
      state.auditError = null
      render(focusTarget)
      const res = await api.getActions(
        append ? (state.auditNextBefore ?? undefined) : undefined,
        signal,
      )
      if (stale()) return
      state.auditLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (stale()) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        state.auditError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        state.auditEntries = append
          ? [...state.auditEntries, ...res.data.actions]
          : res.data.actions
        state.auditNextBefore = res.data.nextBefore
      }
      render()
    }
  }

  async function loadUserHistory(handle: string, append: boolean) {
    if (!api || disposed) return
    if (append && state.inspectedLoading) return
    const aSeq = authSeq
    const seq = append ? historySeq : ++historySeq
    const sameHandle = state.inspectedHandle?.toLowerCase() === handle.toLowerCase()
    if (!append) {
      userHistoryAbort?.abort()
      userHistoryAbort = new AbortController()
      state.inspectedHandle = handle
      if (!sameHandle) {
        state.inspectedMessages = []
        state.inspectedNextBefore = null
      }
    } else {
      userHistoryAbort ??= new AbortController()
    }
    const signal = userHistoryAbort?.signal
    state.inspectedLoading = true
    render()
    const res = await api.getUserMessages(
      handle,
      append ? (state.inspectedNextBefore ?? undefined) : undefined,
      signal,
    )
    if (disposed || aSeq !== authSeq || seq !== historySeq || signal?.aborted) return
    state.inspectedLoading = false
    if (!res.ok) {
      if (res.error === 'aborted') return
      if (await handleAuthFailure(res.status, res.error, aSeq)) return
      if (disposed || aSeq !== authSeq || seq !== historySeq || signal?.aborted) return
      if (!append && !sameHandle) state.inspectedHandle = null
      setNotice(adminErrorText(res.error, res.retryAfterMs), true)
      return
    }
    state.inspectedMessages = append
      ? [...state.inspectedMessages, ...res.data.messages]
      : res.data.messages
    state.inspectedNextBefore = res.data.nextBefore
    state.usersList = state.usersList.map((u) => (u.id === res.data.user.id ? res.data.user : u))
    render()
  }

  async function runAction(entityKey: string, fn: (seq: number) => Promise<void>) {
    if (state.busyKeys.has(entityKey) || disposed) return
    const seq = authSeq
    state.busyKeys.add(entityKey)
    render()
    try {
      await fn(seq)
    } finally {
      if (seq === authSeq) {
        state.busyKeys.delete(entityKey)
        if (!disposed) render()
      }
    }
  }

  async function onHideMessage(id: number) {
    if (!api) return
    await runAction(`msg:${id}`, async (seq) => {
      const res = await api!.hideMessage(id)
      if (disposed || seq !== authSeq) return
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error, seq)) return
        if (disposed || seq !== authSeq) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      const { alreadyHidden, dismissedReports } = res.data
      const cleared =
        dismissedReports > 0
          ? ` and cleared ${dismissedReports} ${dismissedReports === 1 ? 'report' : 'reports'}`
          : ''
      setNotice(
        alreadyHidden
          ? dismissedReports > 0
            ? `Confirmed auto-hidden message #${id}${cleared}.`
            : `Message #${id} was already hidden.`
          : `Hid message #${id} live${cleared}.`,
      )
      await refreshMe(seq)
      if (disposed || seq !== authSeq) return
      await loadActiveTab(false)
      if (!disposed && seq === authSeq && state.activeTab === 'users' && state.inspectedHandle) {
        await loadUserHistory(state.inspectedHandle, false)
      }
    })
  }

  async function onUnhideMessage(id: number) {
    if (!api) return
    await runAction(`msg:${id}`, async (seq) => {
      const res = await api!.unhideMessage(id)
      if (disposed || seq !== authSeq) return
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error, seq)) return
        if (disposed || seq !== authSeq) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      const { alreadyVisible, dismissedReports } = res.data
      const cleared =
        dismissedReports > 0
          ? ` and dismissed ${dismissedReports} ${dismissedReports === 1 ? 'report' : 'reports'}`
          : ''
      setNotice(
        alreadyVisible
          ? `Message #${id} is already visible.`
          : `Restored message #${id}${cleared}.`,
      )
      await refreshMe(seq)
      if (disposed || seq !== authSeq) return
      await loadActiveTab(false)
      if (!disposed && seq === authSeq && state.activeTab === 'users' && state.inspectedHandle) {
        await loadUserHistory(state.inspectedHandle, false)
      }
    })
  }

  async function onDismissReports(id: number) {
    if (!api) return
    await runAction(`msg:${id}`, async (seq) => {
      const res = await api!.dismissReports(id)
      if (disposed || seq !== authSeq) return
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error, seq)) return
        if (disposed || seq !== authSeq) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      setNotice(
        res.data.dismissedReports > 0
          ? `Dismissed ${res.data.dismissedReports} ${res.data.dismissedReports === 1 ? 'report' : 'reports'} on message #${id}.`
          : `No open reports left on message #${id}.`,
      )
      await refreshMe(seq)
      if (disposed || seq !== authSeq) return
      await loadActiveTab(false)
    })
  }

  async function onConfirmBan() {
    if (!api || !state.banDrawer) return
    const current = state.banDrawer
    const checked = normalizeBanReason(current.reason)
    if (!checked.ok) {
      state.banDrawer = { ...current, error: checked.message }
      render('#ab-adm-ban-reason')
      return
    }
    await runAction(`user:${current.handle.toLowerCase()}`, async (seq) => {
      const res = await api!.banUser(current.handle, {
        reason: checked.reason,
        durationHours: current.durationHours,
      })
      if (disposed || seq !== authSeq) return
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error, seq)) return
        if (disposed || seq !== authSeq) return
        if (state.banDrawer?.key === current.key) {
          // Leave rendering to runAction's finally block so role="alert" mounts once.
          state.banDrawer = {
            ...state.banDrawer,
            error: adminErrorText(res.error, res.retryAfterMs),
          }
        } else {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        }
        return
      }
      const span =
        current.durationHours === null
          ? 'permanently'
          : current.durationHours >= 72
            ? `for ${current.durationHours / 24} d`
            : `for ${current.durationHours} h`
      if (state.banDrawer?.handle.toLowerCase() === current.handle.toLowerCase()) {
        state.banDrawer = null
      }
      setNotice(`Banned @${res.data.user.handle} ${span}.`)
      await refreshMe(seq)
      if (disposed || seq !== authSeq) return
      await loadActiveTab(false)
    })
  }

  async function onUnbanUser(handle: string) {
    if (!api) return
    await runAction(`user:${handle.toLowerCase()}`, async (seq) => {
      const res = await api!.unbanUser(handle)
      if (disposed || seq !== authSeq) return
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error, seq)) return
        if (disposed || seq !== authSeq) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      setNotice(`Unbanned @${res.data.user.handle}.`)
      await refreshMe(seq)
      if (disposed || seq !== authSeq) return
      await loadActiveTab(false)
    })
  }

  async function onSetRole(handle: string, nextRole: 'admin' | 'user') {
    if (!api) return
    await runAction(`user:${handle.toLowerCase()}`, async (seq) => {
      const res = await api!.setRole(handle, nextRole)
      if (disposed || seq !== authSeq) return
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error, seq)) return
        if (disposed || seq !== authSeq) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      setNotice(
        nextRole === 'admin'
          ? `Promoted @${res.data.user.handle} to admin.`
          : `Revoked admin role from @${res.data.user.handle}.`,
      )
      await refreshMe(seq)
      if (disposed || seq !== authSeq) return
      await loadActiveTab(false)
    })
  }

  function openRoom(roomKey: string) {
    clearSearchTimer()
    cancelUserHistory(true)
    state.activeTab = 'rooms'
    state.roomInput = roomKey
    state.activeRoomKey = roomKey
    state.roomInputError = null
    state.roomMessages = []
    state.roomNextBefore = null
    state.banDrawer = null
    void loadActiveTab(false, '#ab-adm-room-key')
  }

  function openUserHistory(handle: string) {
    clearSearchTimer()
    state.activeTab = 'users'
    state.userQuery = handle
    state.userFilter = 'all'
    state.usersList = []
    state.usersNextBefore = null
    state.banDrawer = null
    void loadActiveTab(false, '#ab-adm-user-search')
    void loadUserHistory(handle, false)
  }

  function switchTab(next: TabId, focusTab = false) {
    if (state.activeTab === next) return
    clearSearchTimer()
    cancelUserHistory(true)
    state.activeTab = next
    state.banDrawer = null
    void loadActiveTab(false, focusTab ? `[data-tab="${next}"]` : undefined)
  }

  function openBanDrawer(drawer: BanDrawerState) {
    state.banDrawer = drawer
    render('#ab-adm-ban-reason')
  }

  function closeBanDrawer(restore = false) {
    if (!state.banDrawer) return
    const key = state.banDrawer.openerKey
    state.banDrawer = null
    render()
    if (restore && key) focusByKey(viewHost, key)
  }

  const actions: AdminViewActions = {
    render,
    submitSignIn,
    doSignOut,
    retryLoad: () => {
      if (api) void bootstrapMe()
      else initAccount()
    },
    switchTab,
    loadActiveTab: (append, focusTarget) => {
      void loadActiveTab(append, focusTarget)
    },
    refreshReports: () => {
      if (state.reportLoading) return
      const seq = authSeq
      state.reportLoading = true
      render()
      void refreshMe(seq).finally(() => {
        if (!disposed && seq === authSeq && state.activeTab === 'reports') {
          void loadActiveTab(false)
        }
      })
    },
    scheduleUserSearch: () => {
      clearSearchTimer()
      searchTimer = setTimeout(() => {
        searchTimer = null
        void loadActiveTab(false)
      }, 250)
    },
    clearSearchTimer,
    loadUserHistory: (handle, append) => {
      void loadUserHistory(handle, append)
    },
    cancelUserHistory,
    openRoom,
    openUserHistory,
    openBanDrawer,
    closeBanDrawer,
    onHideMessage: (id) => {
      void onHideMessage(id)
    },
    onUnhideMessage: (id) => {
      void onUnhideMessage(id)
    },
    onDismissReports: (id) => {
      void onDismissReports(id)
    },
    onConfirmBan: () => {
      void onConfirmBan()
    },
    onUnbanUser: (handle) => {
      void onUnbanUser(handle)
    },
    onSetRole: (handle, nextRole) => {
      void onSetRole(handle, nextRole)
    },
  }

  const drawBanDrawer = () => renderBanDrawer(state, actions, viewHost)

  function renderDashboard(me: AdminMe): HTMLElement {
    const tabs: ReadonlyArray<{ id: TabId; label: string; count?: number }> = [
      { id: 'reports', label: 'Reports', count: me.stats.openReports },
      { id: 'users', label: 'Users & Bans' },
      { id: 'rooms', label: 'Rooms' },
      { id: 'audit', label: 'Audit Log' },
    ]
    const tabOrder: TabId[] = ['reports', 'users', 'rooms', 'audit']

    const header = h(
      'header',
      { className: 'ab-adm-head' },
      h(
        'div',
        { className: 'ab-adm-brand' },
        h('h1', null, 'AniBeam'),
        h('span', { className: 'ab-adm-badge' }, 'MOD DESK'),
      ),
      h(
        'div',
        { className: 'ab-adm-head-right' },
        h(
          'span',
          { className: 'ab-adm-who' },
          me.handle ? `Signed in as @${me.handle}` : 'Signed in (no chat handle)',
        ),
        h(
          'span',
          {
            className: me.role === 'owner' ? 'ab-adm-badge ab-adm-badge-ink' : 'ab-adm-badge',
          },
          me.role.toUpperCase(),
        ),
        h('a', { href: '/', className: 'ab-adm-btn' }, 'Back to AniBeam'),
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn',
            onClick: doSignOut,
          },
          'Sign out',
        ),
      ),
    )

    const kpis = h(
      'section',
      { className: 'ab-adm-stats', 'aria-label': 'Summary counts' },
      h(
        'div',
        { className: me.stats.openReports > 0 ? 'ab-adm-stat is-alert' : 'ab-adm-stat' },
        h(
          'div',
          { className: 'ab-adm-stat-num', 'data-stat': 'openReports' },
          me.stats.openReports,
        ),
        h('div', { className: 'ab-adm-stat-label' }, 'Open reports'),
      ),
      h(
        'div',
        { className: 'ab-adm-stat' },
        h(
          'div',
          { className: 'ab-adm-stat-num', 'data-stat': 'hiddenMessages' },
          me.stats.hiddenMessages,
        ),
        h('div', { className: 'ab-adm-stat-label' }, 'Hidden messages'),
      ),
      h(
        'div',
        { className: 'ab-adm-stat' },
        h('div', { className: 'ab-adm-stat-num', 'data-stat': 'activeBans' }, me.stats.activeBans),
        h('div', { className: 'ab-adm-stat-label' }, 'Active bans'),
      ),
      h(
        'div',
        { className: 'ab-adm-stat' },
        h('div', { className: 'ab-adm-stat-num', 'data-stat': 'admins' }, me.stats.admins),
        h('div', { className: 'ab-adm-stat-label' }, 'Admins'),
      ),
    )

    const tabBar = h(
      'div',
      { className: 'ab-adm-tabs', role: 'tablist', 'aria-label': 'Moderation sections' },
      ...tabs.map((t) => {
        const selected = state.activeTab === t.id
        return h(
          'button',
          {
            id: `tab-${t.id}`,
            type: 'button',
            className: 'ab-adm-tab',
            role: 'tab',
            'data-tab': t.id,
            'aria-selected': String(selected),
            'aria-controls': selected ? `panel-${t.id}` : undefined,
            tabindex: selected ? '0' : '-1',
            onClick: () => switchTab(t.id, true),
            onKeydown: (e: KeyboardEvent) => {
              const i = tabOrder.indexOf(t.id)
              if (e.key === 'ArrowRight') {
                e.preventDefault()
                switchTab(tabOrder[(i + 1) % tabOrder.length], true)
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault()
                switchTab(tabOrder[(i - 1 + tabOrder.length) % tabOrder.length], true)
              } else if (e.key === 'Home') {
                e.preventDefault()
                switchTab(tabOrder[0], true)
              } else if (e.key === 'End') {
                e.preventDefault()
                switchTab(tabOrder[tabOrder.length - 1], true)
              }
            },
          },
          t.label,
          t.count !== undefined && t.count > 0 ? ' ' : null,
          t.count !== undefined && t.count > 0
            ? h(
                'span',
                { className: 'ab-adm-tab-count' },
                t.count,
                h('span', { className: 'ab-adm-sr' }, ' open'),
              )
            : null,
        )
      }),
    )

    const statusBar = h(
      'div',
      { className: 'ab-adm-status', 'aria-hidden': state.notice ? undefined : 'true' },
      state.notice
        ? h(
            'div',
            { className: state.notice.error ? 'ab-adm-status-bar is-error' : 'ab-adm-status-bar' },
            state.notice.text,
          )
        : null,
    )

    const panel =
      state.activeTab === 'reports'
        ? renderReportsTab(me, state, actions, drawBanDrawer)
        : state.activeTab === 'users'
          ? renderUsersTab(me, state, actions, drawBanDrawer)
          : state.activeTab === 'rooms'
            ? renderRoomsTab(me, state, actions, drawBanDrawer)
            : renderAuditTab(state, actions)

    // Keep <header> as a sibling of <main> so it preserves its implicit banner landmark role.
    return h(
      'div',
      { className: 'ab-adm-wrap' },
      header,
      h('main', null, statusBar, kpis, tabBar, panel),
    )
  }

  function render(explicitFocus?: string) {
    if (disposed) return
    const snap = captureFocus(viewHost, explicitFocus)
    replace(
      viewHost,
      state.gate.kind === 'ready'
        ? renderDashboard(state.gate.me)
        : renderGate(state, actions, Boolean(api || opts.loadAccount)),
    )
    restoreFocus(viewHost, snap, {
      explicitFocus,
      activeTab: state.activeTab,
      isReady: state.gate.kind === 'ready',
    })
  }

  function initAccount() {
    if (!opts.serverUrl || !opts.loadAccount || disposed) return
    const seq = ++authSeq
    state.gate = { kind: 'signed-out', ready: false, error: null }
    render()
    void opts.loadAccount().then(
      (loaded) => {
        if (disposed || seq !== authSeq) return
        account = loaded
        api = createAdminApi(opts.serverUrl, (fresh) => loaded.token(fresh))
        unwatchAccount?.()
        unwatchAccount = loaded.onChange((signedIn) => {
          if (disposed) return
          if (!signedIn && state.gate.kind !== 'signed-out') {
            authSeq++
            state.signingIn = false
            state.devNameInput = ''
            clearWakeTimer()
            resetData()
            state.gate = { kind: 'signed-out', ready: true, error: null }
            render()
          }
        })
        if (loaded.signedIn) {
          void bootstrapMe()
        } else {
          state.gate = { kind: 'signed-out', ready: true, error: null }
          render()
        }
      },
      () => {
        if (disposed || seq !== authSeq) return
        state.gate = { kind: 'error', message: 'Sign-in could not load. Reload and try again.' }
        render()
      },
    )
  }

  render()
  if (opts.serverUrl && opts.loadAccount) {
    initAccount()
  }

  return () => {
    disposed = true
    authSeq++
    clearWakeTimer()
    clearSearchTimer()
    clearAnnounceTimer()
    unwatchAccount?.()
    resetData()
  }
}
