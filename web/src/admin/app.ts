// Option A (Tabbed Manga Ledger) Mod Desk controller for /admin.
// All user-provided strings (handles, message bodies, reasons, room keys) render strictly via
// textContent / createTextNode through dom.ts, never innerHTML.
import type { Account, Failure } from '../features/signin/account.ts'
import {
  createAdminApi,
  type AdminActionEntry,
  type AdminApi,
  type AdminMe,
  type AdminRoomMessage,
  type AdminUserMessage,
  type AdminUserSummary,
  type EffectiveRole,
  type ReportedItem,
} from './api.ts'
import { h, replace, type Child } from './dom.ts'
import {
  adminErrorText,
  describeAction,
  formatAge,
  formatBanRemaining,
  formatClock,
  formatShortDate,
  isValidRoomKey,
  normalizeBanReason,
  reasonLength,
} from './validate.ts'

type TabId = 'reports' | 'users' | 'rooms' | 'audit'
type Gate =
  | { kind: 'chat-off' }
  | { kind: 'loading'; waking: boolean }
  | { kind: 'signed-out'; ready: boolean; error: string | null }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: AdminMe }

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

const BAN_DURATIONS: ReadonlyArray<{ label: string; hours: number | null }> = [
  { label: '1 h', hours: 1 },
  { label: '24 h', hours: 24 },
  { label: '7 d', hours: 168 },
  { label: 'Permanent', hours: null },
]

function actionBadge(action: AdminActionEntry['action']): { label: string; cls: string } {
  switch (action) {
    case 'hide_message':
      return { label: 'HIDE MSG', cls: 'ab-adm-badge ab-adm-badge-ink' }
    case 'unhide_message':
      return { label: 'UNHIDE MSG', cls: 'ab-adm-badge ab-adm-badge-ok' }
    case 'dismiss_reports':
      return { label: 'DISMISS', cls: 'ab-adm-badge ab-adm-badge-muted' }
    case 'ban_user':
      return { label: 'BAN USER', cls: 'ab-adm-badge ab-adm-badge-danger' }
    case 'unban_user':
      return { label: 'UNBAN USER', cls: 'ab-adm-badge ab-adm-badge-ok' }
    case 'grant_admin':
      return { label: 'GRANT ADMIN', cls: 'ab-adm-badge' }
    case 'revoke_admin':
      return { label: 'REVOKE ADMIN', cls: 'ab-adm-badge ab-adm-badge-muted' }
    default:
      return { label: String(action).toUpperCase(), cls: 'ab-adm-badge ab-adm-badge-muted' }
  }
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
  let devNameInput = ''
  let signingIn = false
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

  let gate: Gate = !opts.serverUrl
    ? { kind: 'chat-off' }
    : !opts.loadAccount
      ? { kind: 'error', message: 'Sign-in is not configured on this build.' }
      : { kind: 'loading', waking: false }

  let activeTab: TabId = 'reports'
  let notice: { text: string; error: boolean } | null = null
  const busyKeys = new Set<string>()

  // Reports tab state
  let reportStatus: 'open' | 'resolved' = 'open'
  let reportItems: ReportedItem[] = []
  let reportNextBefore: number | null = null
  let reportLoading = false
  let reportError: string | null = null

  // Users tab state
  let userQuery = ''
  let userFilter: 'all' | 'banned' | 'admins' = 'all'
  let usersList: AdminUserSummary[] = []
  let usersNextBefore: number | null = null
  let usersLoading = false
  let usersError: string | null = null
  let inspectedHandle: string | null = null
  let inspectedMessages: AdminUserMessage[] = []
  let inspectedNextBefore: number | null = null
  let inspectedLoading = false

  // Rooms tab state
  let roomInput = ''
  let activeRoomKey: string | null = null
  let roomInputError: string | null = null
  let roomMessages: AdminRoomMessage[] = []
  let roomNextBefore: number | null = null
  let roomLoading = false
  let roomError: string | null = null

  // Audit log state
  let auditEntries: AdminActionEntry[] = []
  let auditNextBefore: number | null = null
  let auditLoading = false
  let auditError: string | null = null

  // Shared inline Ban Drawer state (opened for one handle/card key at a time)
  let banDrawer: {
    key: string
    handle: string
    reason: string
    durationHours: number | null
    error: string | null
    openerKey: string
  } | null = null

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
    inspectedLoading = false
    if (clearState) {
      inspectedHandle = null
      inspectedMessages = []
      inspectedNextBefore = null
    }
  }

  function resetData() {
    tabSeq++
    clearSearchTimer()
    clearAnnounceTimer()
    tabAbort?.abort()
    tabAbort = null
    cancelUserHistory(true)
    busyKeys.clear()
    activeTab = 'reports'
    reportStatus = 'open'
    reportLoading = false
    usersLoading = false
    roomLoading = false
    auditLoading = false
    reportItems = []
    reportNextBefore = null
    reportError = null
    userQuery = ''
    userFilter = 'all'
    usersList = []
    usersNextBefore = null
    usersError = null
    roomInput = ''
    activeRoomKey = null
    roomInputError = null
    roomMessages = []
    roomNextBefore = null
    roomError = null
    auditEntries = []
    auditNextBefore = null
    auditError = null
    banDrawer = null
    notice = null
    liveHost.textContent = ''
    alertHost.textContent = ''
  }

  function setNotice(text: string, error = false) {
    notice = { text, error }
    announce(text, error)
    render()
  }

  function canBanTarget(me: AdminMe, targetHandle: string, targetRole: EffectiveRole): boolean {
    if (me.handle && me.handle.toLowerCase() === targetHandle.toLowerCase()) return false
    if (targetRole === 'owner') return false
    if (targetRole === 'admin' && me.role !== 'owner') return false
    return true
  }

  function canUnbanTarget(me: AdminMe, targetHandle: string, targetRole: EffectiveRole): boolean {
    if (me.handle && me.handle.toLowerCase() === targetHandle.toLowerCase()) return false
    if ((targetRole === 'owner' || targetRole === 'admin') && me.role !== 'owner') return false
    return true
  }

  function canChangeRole(me: AdminMe, user: AdminUserSummary): boolean {
    if (me.role !== 'owner') return false
    if (me.handle && me.handle.toLowerCase() === user.handle.toLowerCase()) return false
    if (user.role === 'owner') return false
    return true
  }

  async function handleAuthFailure(status: number, error: string, seq: number): Promise<boolean> {
    if (disposed || seq !== authSeq) return true
    if (
      status === 401 &&
      (error === 'sign-in-required' || error === 'bad-token' || error === 'token-expired')
    ) {
      authSeq++
      signingIn = false
      clearWakeTimer()
      resetData()
      gate = {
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
        signingIn = false
        clearWakeTimer()
        resetData()
        gate = { kind: 'forbidden' }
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
    signingIn = false
    devNameInput = ''
    clearWakeTimer()
    resetData()
    // Keep the sign-in button disabled until account.signOut() completes so a quick click cannot
    // race signInWithPopup against Firebase's async signOut(auth).
    gate = { kind: 'signed-out', ready: false, error: null }
    render()
    void account
      .signOut()
      .catch(() => {})
      .finally(() => {
        if (disposed || seq !== authSeq) return
        gate = { kind: 'signed-out', ready: true, error: null }
        render()
      })
  }

  async function refreshMe(seq: number): Promise<boolean> {
    if (!api || disposed || seq !== authSeq) return false
    const res = await api.getMe()
    if (disposed || seq !== authSeq) return false
    if (!res.ok) {
      if (res.status === 403) {
        authSeq++
        signingIn = false
        clearWakeTimer()
        resetData()
        gate = { kind: 'forbidden' }
        render()
        return false
      }
      if (res.status === 401) {
        await handleAuthFailure(res.status, res.error, seq)
        return false
      }
      return false
    }
    gate = { kind: 'ready', me: res.data }
    return true
  }

  async function bootstrapMe() {
    if (!api || disposed) return
    const seq = ++authSeq
    clearWakeTimer()
    gate = { kind: 'loading', waking: false }
    render()
    wakeTimer = setTimeout(() => {
      if (!disposed && seq === authSeq && gate.kind === 'loading') {
        gate = { kind: 'loading', waking: true }
        announce('Waking up the chat server. This can take up to a minute.')
        render()
      }
    }, 3000)

    const res = await api.getMe()
    if (disposed || seq !== authSeq) return
    clearWakeTimer()
    if (!res.ok) {
      if (res.status === 403) {
        gate = { kind: 'forbidden' }
      } else if (res.status === 401) {
        const msg = res.error === 'sign-in-required' ? null : adminErrorText(res.error)
        gate = {
          kind: 'signed-out',
          ready: account !== null,
          error: msg,
        }
        if (msg) announce(msg, true)
      } else {
        gate = { kind: 'error', message: adminErrorText(res.error, res.retryAfterMs) }
      }
      render()
      return
    }
    gate = { kind: 'ready', me: res.data }
    render()
    void loadActiveTab(false)
  }

  async function loadActiveTab(append: boolean, focusTarget?: string) {
    if (!api || gate.kind !== 'ready' || disposed) return
    if (append) {
      if (activeTab === 'reports' && reportLoading) return
      if (activeTab === 'users' && usersLoading) return
      if (activeTab === 'rooms' && roomLoading) return
      if (activeTab === 'audit' && auditLoading) return
    }
    const aSeq = authSeq
    const seq = append ? tabSeq : ++tabSeq
    if (!append) {
      tabAbort?.abort()
      tabAbort = new AbortController()
      reportLoading = false
      usersLoading = false
      roomLoading = false
      auditLoading = false
    }
    const signal = tabAbort?.signal

    if (activeTab === 'reports') {
      reportLoading = true
      reportError = null
      render(focusTarget)
      const res = await api.getReports(
        { status: reportStatus, before: append ? (reportNextBefore ?? undefined) : undefined },
        signal,
      )
      if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
      reportLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        reportError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        reportItems = append ? [...reportItems, ...res.data.items] : res.data.items
        reportNextBefore = res.data.nextBefore
      }
      render()
      return
    }

    if (activeTab === 'users') {
      usersLoading = true
      usersError = null
      render(focusTarget)
      const res = await api.getUsers(
        {
          q: userQuery.trim() || undefined,
          filter: userFilter,
          before: append ? (usersNextBefore ?? undefined) : undefined,
        },
        signal,
      )
      if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
      usersLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        usersError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        usersList = append ? [...usersList, ...res.data.users] : res.data.users
        usersNextBefore = res.data.nextBefore
      }
      render()
      return
    }

    if (activeTab === 'rooms') {
      if (!activeRoomKey) {
        render(focusTarget)
        return
      }
      roomLoading = true
      roomError = null
      render(focusTarget)
      const res = await api.getRoomMessages(
        activeRoomKey,
        append ? (roomNextBefore ?? undefined) : undefined,
        signal,
      )
      if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
      roomLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        roomError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        roomMessages = append ? [...roomMessages, ...res.data.messages] : res.data.messages
        roomNextBefore = res.data.nextBefore
      }
      render()
      return
    }

    if (activeTab === 'audit') {
      auditLoading = true
      auditError = null
      render(focusTarget)
      const res = await api.getActions(append ? (auditNextBefore ?? undefined) : undefined, signal)
      if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
      auditLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error, aSeq)) return
        if (disposed || aSeq !== authSeq || seq !== tabSeq || signal?.aborted) return
        if (append) {
          setNotice(adminErrorText(res.error, res.retryAfterMs), true)
          return
        }
        auditError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        auditEntries = append ? [...auditEntries, ...res.data.actions] : res.data.actions
        auditNextBefore = res.data.nextBefore
      }
      render()
    }
  }

  async function loadUserHistory(handle: string, append: boolean) {
    if (!api || disposed) return
    if (append && inspectedLoading) return
    const aSeq = authSeq
    const seq = append ? historySeq : ++historySeq
    const sameHandle = inspectedHandle?.toLowerCase() === handle.toLowerCase()
    if (!append) {
      userHistoryAbort?.abort()
      userHistoryAbort = new AbortController()
      inspectedHandle = handle
      if (!sameHandle) {
        inspectedMessages = []
        inspectedNextBefore = null
      }
    } else {
      userHistoryAbort ??= new AbortController()
    }
    const signal = userHistoryAbort?.signal
    inspectedLoading = true
    render()
    const res = await api.getUserMessages(
      handle,
      append ? (inspectedNextBefore ?? undefined) : undefined,
      signal,
    )
    if (disposed || aSeq !== authSeq || seq !== historySeq || signal?.aborted) return
    inspectedLoading = false
    if (!res.ok) {
      if (res.error === 'aborted') return
      if (await handleAuthFailure(res.status, res.error, aSeq)) return
      if (disposed || aSeq !== authSeq || seq !== historySeq || signal?.aborted) return
      if (!append && !sameHandle) inspectedHandle = null
      setNotice(adminErrorText(res.error, res.retryAfterMs), true)
      return
    }
    inspectedMessages = append ? [...inspectedMessages, ...res.data.messages] : res.data.messages
    inspectedNextBefore = res.data.nextBefore
    usersList = usersList.map((u) => (u.id === res.data.user.id ? res.data.user : u))
    render()
  }

  async function runAction(entityKey: string, fn: (seq: number) => Promise<void>) {
    if (busyKeys.has(entityKey) || disposed) return
    const seq = authSeq
    busyKeys.add(entityKey)
    render()
    try {
      await fn(seq)
    } finally {
      if (seq === authSeq) {
        busyKeys.delete(entityKey)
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
      if (!disposed && seq === authSeq && activeTab === 'users' && inspectedHandle) {
        await loadUserHistory(inspectedHandle, false)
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
      if (!disposed && seq === authSeq && activeTab === 'users' && inspectedHandle) {
        await loadUserHistory(inspectedHandle, false)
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
    if (!api || !banDrawer) return
    const current = banDrawer
    const checked = normalizeBanReason(current.reason)
    if (!checked.ok) {
      banDrawer = { ...current, error: checked.message }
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
        if (banDrawer?.key === current.key) {
          // Leave rendering to runAction's finally block so role="alert" mounts once.
          banDrawer = { ...banDrawer, error: adminErrorText(res.error, res.retryAfterMs) }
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
      if (banDrawer?.handle.toLowerCase() === current.handle.toLowerCase()) banDrawer = null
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
    activeTab = 'rooms'
    roomInput = roomKey
    activeRoomKey = roomKey
    roomInputError = null
    roomMessages = []
    roomNextBefore = null
    banDrawer = null
    void loadActiveTab(false, '#ab-adm-room-key')
  }

  function openUserHistory(handle: string) {
    clearSearchTimer()
    activeTab = 'users'
    userQuery = handle
    userFilter = 'all'
    usersList = []
    usersNextBefore = null
    banDrawer = null
    void loadActiveTab(false, '#ab-adm-user-search')
    void loadUserHistory(handle, false)
  }

  function switchTab(next: TabId, focusTab = false) {
    if (activeTab === next) return
    clearSearchTimer()
    cancelUserHistory(true)
    activeTab = next
    banDrawer = null
    void loadActiveTab(false, focusTab ? `[data-tab="${next}"]` : undefined)
  }

  function focusByKey(focusKey: string): boolean {
    for (const el of viewHost.querySelectorAll<HTMLElement>('[data-focus-key]')) {
      if (el.dataset.focusKey === focusKey) {
        el.focus()
        return true
      }
    }
    return false
  }

  function closeBanDrawer(restoreFocus = false) {
    if (!banDrawer) return
    const key = banDrawer.openerKey
    banDrawer = null
    render()
    if (restoreFocus && key) focusByKey(key)
  }

  function renderBanDrawer(): HTMLElement | null {
    if (!banDrawer) return null
    const d = banDrawer
    const count = reasonLength(d.reason.trim())
    const busy = busyKeys.has(`user:${d.handle.toLowerCase()}`)
    const confirmLabel =
      d.durationHours === null
        ? 'Confirm permanent ban'
        : d.durationHours >= 72
          ? `Confirm ${d.durationHours / 24} d ban`
          : `Confirm ${d.durationHours} h ban`

    const describedBy = d.error ? 'ab-adm-ban-count ab-adm-ban-error' : 'ab-adm-ban-count'
    const input = h('input', {
      id: 'ab-adm-ban-reason',
      className: 'ab-adm-input ab-adm-input-grow',
      type: 'text',
      placeholder: 'Optional reason shown in audit log (max 200 chars)',
      value: d.reason,
      'aria-invalid': d.error ? 'true' : undefined,
      'aria-describedby': describedBy,
      onInput: (e: Event) => {
        if (!banDrawer) return
        const hadError = banDrawer.error !== null
        banDrawer.reason = (e.target as HTMLInputElement).value
        banDrawer.error = null
        if (hadError) {
          render()
          return
        }
        const counter = viewHost.querySelector('#ab-adm-ban-count')
        if (counter) counter.textContent = `${reasonLength(banDrawer.reason.trim())} / 200`
      },
    })

    return h(
      'div',
      {
        className: 'ab-adm-drawer',
        role: 'region',
        'aria-label': `Ban @${d.handle}`,
        onKeydown: (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            closeBanDrawer(true)
          }
        },
      },
      h(
        'div',
        { className: 'ab-adm-card-top' },
        h(
          'label',
          { className: 'ab-adm-drawer-label', for: 'ab-adm-ban-reason' },
          `Ban @${d.handle} (optional reason shown in audit log)`,
        ),
        h('span', { id: 'ab-adm-ban-count', className: 'ab-adm-muted' }, `${count} / 200`),
      ),
      h(
        'div',
        { className: 'ab-adm-drawer-row' },
        input,
        h(
          'div',
          { className: 'ab-adm-pills', role: 'group', 'aria-label': 'Ban duration' },
          ...BAN_DURATIONS.map((opt) =>
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-pill',
                'data-focus-key': `ban-dur:${opt.hours ?? 'perm'}`,
                'aria-pressed': String(d.durationHours === opt.hours),
                onClick: () => {
                  if (!banDrawer) return
                  banDrawer = { ...banDrawer, durationHours: opt.hours, error: null }
                  render()
                },
              },
              opt.label,
            ),
          ),
        ),
      ),
      d.error
        ? h('p', { id: 'ab-adm-ban-error', className: 'ab-adm-error', role: 'alert' }, d.error)
        : null,
      h(
        'div',
        { className: 'ab-adm-drawer-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn ab-adm-btn-danger',
            'data-focus-key': `ban-confirm:${d.key}`,
            'aria-disabled': busy ? 'true' : undefined,
            onClick: () => void onConfirmBan(),
          },
          busy ? 'Banning…' : confirmLabel,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn',
            onClick: () => closeBanDrawer(true),
          },
          'Cancel',
        ),
      ),
    )
  }

  function renderReportsTab(me: AdminMe): HTMLElement {
    const activeCount = me.stats.openReports
    const toolbar = h(
      'div',
      { className: 'ab-adm-toolbar' },
      h(
        'div',
        { className: 'ab-adm-pills', role: 'group', 'aria-label': 'Report queue filter' },
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-pill',
            'data-focus-key': 'report-status:open',
            'aria-pressed': String(reportStatus === 'open'),
            onClick: () => {
              if (reportStatus === 'open') return
              reportStatus = 'open'
              reportItems = []
              reportNextBefore = null
              banDrawer = null
              void loadActiveTab(false)
            },
          },
          `Open queue (${activeCount})`,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-pill',
            'data-focus-key': 'report-status:resolved',
            'aria-pressed': String(reportStatus === 'resolved'),
            onClick: () => {
              if (reportStatus === 'resolved') return
              reportStatus = 'resolved'
              reportItems = []
              reportNextBefore = null
              banDrawer = null
              void loadActiveTab(false)
            },
          },
          'Hidden / Resolved',
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'ab-adm-btn',
          'data-focus-key': 'refresh:reports',
          'aria-disabled': reportLoading ? 'true' : undefined,
          onClick: () => {
            if (reportLoading) return
            const seq = authSeq
            reportLoading = true
            render()
            void refreshMe(seq).finally(() => {
              if (!disposed && seq === authSeq && activeTab === 'reports') {
                void loadActiveTab(false)
              }
            })
          },
        },
        reportLoading ? 'Loading…' : 'Refresh',
      ),
    )

    let content: Child
    if (reportError) {
      content = h('div', { className: 'ab-adm-empty', role: 'alert' }, reportError)
    } else if (reportLoading && reportItems.length === 0) {
      content = h('div', { className: 'ab-adm-empty' }, 'Loading reports…')
    } else if (reportItems.length === 0) {
      content = h(
        'div',
        { className: 'ab-adm-empty' },
        reportStatus === 'open'
          ? 'No open reports right now. All clear.'
          : 'No hidden or resolved messages yet.',
      )
    } else {
      const cards = reportItems.map((item) => {
        const activeReports = item.reports.filter((r) => !r.dismissedAt && !r.reporterBanned)
        const isHidden = item.hiddenAt !== null
        const drawerKey = `report:${item.id}`
        const openerKey = `ban-open:${drawerKey}`
        const msgBusy = busyKeys.has(`msg:${item.id}`)
        const reportNoun = activeReports.length === 1 ? 'REPORT' : 'REPORTS'

        const topBadgeText =
          isHidden && activeReports.length > 0
            ? `${activeReports.length} ${reportNoun} · AUTO-HIDDEN`
            : activeReports.length > 0
              ? `${activeReports.length} ${reportNoun}`
              : isHidden
                ? 'HIDDEN'
                : `${item.reports.length} RESOLVED`

        const topBadgeCls =
          isHidden && activeReports.length > 0
            ? 'ab-adm-badge ab-adm-badge-ink'
            : activeReports.length > 0
              ? 'ab-adm-badge ab-adm-badge-danger'
              : 'ab-adm-badge ab-adm-badge-muted'

        const actions: Child[] = []
        if (!isHidden) {
          actions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-ink',
                'data-focus-key': `report-vis:${item.id}`,
                'aria-label': `Hide message live: #${item.id} by @${item.handle}`,
                'aria-disabled': msgBusy ? 'true' : undefined,
                onClick: () => void onHideMessage(item.id),
              },
              msgBusy ? 'Working…' : 'Hide message live',
            ),
          )
          if (activeReports.length > 0) {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': `dismiss:${item.id}`,
                  'aria-label': `Dismiss reports: #${item.id} by @${item.handle}`,
                  'aria-disabled': msgBusy ? 'true' : undefined,
                  onClick: () => void onDismissReports(item.id),
                },
                msgBusy ? 'Working…' : 'Dismiss reports',
              ),
            )
          }
        } else {
          actions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-sun',
                'data-focus-key': `report-vis:${item.id}`,
                'aria-label': `Restore message & dismiss reports: #${item.id} by @${item.handle}`,
                'aria-disabled': msgBusy ? 'true' : undefined,
                onClick: () => void onUnhideMessage(item.id),
              },
              msgBusy ? 'Working…' : 'Restore message & dismiss reports',
            ),
          )
          if (activeReports.length > 0) {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': `confirm-hide:${item.id}`,
                  'aria-label': `Confirm hide & clear reports: #${item.id} by @${item.handle}`,
                  'aria-disabled': msgBusy ? 'true' : undefined,
                  onClick: () => void onHideMessage(item.id),
                },
                msgBusy ? 'Working…' : 'Confirm hide & clear reports',
              ),
            )
          }
        }

        if (!item.authorBanned && canBanTarget(me, item.handle, item.authorRole)) {
          const isOpen = banDrawer?.key === drawerKey
          actions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-danger',
                'data-focus-key': openerKey,
                'aria-expanded': String(isOpen),
                onClick: () => {
                  if (isOpen) {
                    closeBanDrawer(true)
                    return
                  }
                  banDrawer = {
                    key: drawerKey,
                    handle: item.handle,
                    reason: '',
                    durationHours: 24,
                    error: null,
                    openerKey,
                  }
                  render('#ab-adm-ban-reason')
                },
              },
              `Ban @${item.handle}…`,
            ),
          )
        }

        actions.push(
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn',
              onClick: () => openUserHistory(item.handle),
            },
            `View @${item.handle}’s history`,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn',
              'aria-label': `Inspect room ${item.roomKey}`,
              onClick: () => openRoom(item.roomKey),
            },
            'Inspect room',
          ),
        )

        return h(
          'article',
          {
            className: isHidden ? 'ab-adm-card is-hidden' : 'ab-adm-card',
            'data-message-id': String(item.id),
            'aria-label': `Message #${item.id} by @${item.handle} in ${item.roomKey}`,
          },
          h(
            'div',
            { className: 'ab-adm-card-top' },
            h(
              'div',
              { className: 'ab-adm-meta' },
              h('span', { className: topBadgeCls }, topBadgeText),
              h('strong', null, `@${item.handle}`),
              item.authorRole !== 'user'
                ? h(
                    'span',
                    {
                      className:
                        item.authorRole === 'owner'
                          ? 'ab-adm-badge ab-adm-badge-ink'
                          : 'ab-adm-badge',
                    },
                    item.authorRole.toUpperCase(),
                  )
                : null,
              item.authorBanned
                ? h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, 'BANNED')
                : null,
              item.spoiler ? h('span', { className: 'ab-adm-badge' }, 'SPOILER') : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-room-btn',
                  'aria-label': `Inspect room ${item.roomKey}`,
                  onClick: () => openRoom(item.roomKey),
                },
                item.roomKey,
              ),
              h('span', { className: 'ab-adm-muted' }, formatAge(item.createdAt)),
            ),
            h(
              'span',
              {
                className: isHidden
                  ? 'ab-adm-badge ab-adm-badge-muted'
                  : 'ab-adm-badge ab-adm-badge-ok',
              },
              isHidden ? 'HIDDEN' : 'VISIBLE',
            ),
          ),
          h('blockquote', { className: 'ab-adm-quote' }, item.body),
          item.reports.length > 0
            ? h(
                'div',
                { className: 'ab-adm-reports' },
                h('p', { className: 'ab-adm-reports-title' }, 'Reported by'),
                h(
                  'ul',
                  { className: 'ab-adm-report-rows' },
                  ...item.reports.map((r) =>
                    h(
                      'li',
                      null,
                      h('span', { className: 'ab-adm-badge' }, r.reason.toUpperCase()),
                      h('span', null, 'by ', h('strong', null, `@${r.reporterHandle}`)),
                      r.reporterBanned
                        ? h(
                            'span',
                            { className: 'ab-adm-badge ab-adm-badge-muted' },
                            'BANNED REPORTER',
                          )
                        : null,
                      r.dismissedAt
                        ? h('span', { className: 'ab-adm-badge ab-adm-badge-muted' }, 'DISMISSED')
                        : null,
                      h('span', { className: 'ab-adm-muted' }, formatAge(r.createdAt)),
                    ),
                  ),
                ),
              )
            : null,
          h('div', { className: 'ab-adm-actions' }, ...actions),
          banDrawer?.key === drawerKey ? renderBanDrawer() : null,
        )
      })

      content = h(
        'div',
        null,
        h('div', { className: 'ab-adm-list' }, ...cards),
        reportNextBefore !== null
          ? h(
              'div',
              { className: 'ab-adm-more' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': 'more:reports',
                  'aria-disabled': reportLoading ? 'true' : undefined,
                  onClick: () => void loadActiveTab(true),
                },
                reportLoading ? 'Loading…' : 'Load more reports',
              ),
            )
          : null,
      )
    }

    return h(
      'section',
      { id: 'panel-reports', role: 'tabpanel', 'aria-labelledby': 'tab-reports' },
      toolbar,
      content,
    )
  }

  function renderUsersTab(me: AdminMe): HTMLElement {
    const searchInput = h('input', {
      id: 'ab-adm-user-search',
      className: 'ab-adm-input ab-adm-input-grow',
      type: 'text',
      inputmode: 'search',
      placeholder: 'Search handle (e.g. aki)…',
      value: userQuery,
      maxlength: '40',
      onInput: (e: Event) => {
        userQuery = (e.target as HTMLInputElement).value
        clearSearchTimer()
        searchTimer = setTimeout(() => {
          searchTimer = null
          void loadActiveTab(false)
        }, 250)
      },
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          clearSearchTimer()
          void loadActiveTab(false)
        }
      },
    })

    const toolbar = h(
      'div',
      { className: 'ab-adm-toolbar' },
      h(
        'div',
        { className: 'ab-adm-toolbar-group' },
        h('label', { className: 'ab-adm-sr', for: 'ab-adm-user-search' }, 'Search users by handle'),
        searchInput,
        userQuery
          ? h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                onClick: () => {
                  clearSearchTimer()
                  userQuery = ''
                  usersList = []
                  usersNextBefore = null
                  void loadActiveTab(false, '#ab-adm-user-search')
                },
              },
              'Clear',
            )
          : null,
      ),
      h(
        'div',
        { className: 'ab-adm-pills', role: 'group', 'aria-label': 'User status filter' },
        ...(
          [
            ['all', 'All'],
            ['banned', `Banned (${me.stats.activeBans})`],
            ['admins', `Admins (${me.stats.admins})`],
          ] as const
        ).map(([val, label]) =>
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-pill',
              'data-focus-key': `user-filter:${val}`,
              'aria-pressed': String(userFilter === val),
              onClick: () => {
                if (userFilter === val) return
                clearSearchTimer()
                userFilter = val
                usersList = []
                usersNextBefore = null
                banDrawer = null
                void loadActiveTab(false)
              },
            },
            label,
          ),
        ),
      ),
    )

    let content: Child
    if (usersError) {
      content = h('div', { className: 'ab-adm-empty', role: 'alert' }, usersError)
    } else if (usersLoading && usersList.length === 0) {
      content = h('div', { className: 'ab-adm-empty' }, 'Loading users…')
    } else if (usersList.length === 0) {
      content = h('div', { className: 'ab-adm-empty' }, 'No matching users found.')
    } else {
      const cards = usersList.map((u) => {
        const drawerKey = `user:${u.handle}`
        const openerKey = `user-ban:${u.handle}`
        const isInspected = inspectedHandle?.toLowerCase() === u.handle.toLowerCase()
        const userBusy = busyKeys.has(`user:${u.handle.toLowerCase()}`)

        const roleBadge =
          u.role === 'owner'
            ? h('span', { className: 'ab-adm-badge ab-adm-badge-ink' }, 'OWNER')
            : u.role === 'admin'
              ? h('span', { className: 'ab-adm-badge' }, 'ADMIN')
              : h('span', { className: 'ab-adm-badge ab-adm-badge-muted' }, 'USER')

        const actions: Child[] = [
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn',
              'data-focus-key': `user-history:${u.handle}`,
              'aria-expanded': String(isInspected),
              'aria-label': isInspected
                ? `Hide messages: @${u.handle}`
                : `View messages: @${u.handle}`,
              onClick: () => {
                if (isInspected) {
                  cancelUserHistory(true)
                  render()
                } else {
                  void loadUserHistory(u.handle, false)
                }
              },
            },
            isInspected ? 'Hide messages' : 'View messages',
          ),
        ]

        if (canChangeRole(me, u)) {
          if (u.role === 'admin') {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': `role:${u.handle}`,
                  'aria-label': `Revoke admin: @${u.handle}`,
                  'aria-disabled': userBusy ? 'true' : undefined,
                  onClick: () => void onSetRole(u.handle, 'user'),
                },
                userBusy ? 'Updating…' : 'Revoke admin',
              ),
            )
          } else if (!u.banned) {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': `role:${u.handle}`,
                  'aria-label': `Make admin: @${u.handle}`,
                  'aria-disabled': userBusy ? 'true' : undefined,
                  onClick: () => void onSetRole(u.handle, 'admin'),
                },
                userBusy ? 'Updating…' : 'Make admin',
              ),
            )
          }
        }

        if (u.banned) {
          if (canUnbanTarget(me, u.handle, u.role)) {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn ab-adm-btn-sun',
                  'data-focus-key': `user-ban:${u.handle}`,
                  'aria-label': `Unban @${u.handle}`,
                  'aria-disabled': userBusy ? 'true' : undefined,
                  onClick: () => void onUnbanUser(u.handle),
                },
                userBusy ? 'Unbanning…' : 'Unban',
              ),
            )
          }
        } else if (canBanTarget(me, u.handle, u.role)) {
          const isOpen = banDrawer?.key === drawerKey
          actions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-danger',
                'data-focus-key': openerKey,
                'aria-expanded': String(isOpen),
                'aria-label': `Ban @${u.handle}`,
                onClick: () => {
                  if (isOpen) {
                    closeBanDrawer(true)
                    return
                  }
                  banDrawer = {
                    key: drawerKey,
                    handle: u.handle,
                    reason: '',
                    durationHours: 24,
                    error: null,
                    openerKey,
                  }
                  render('#ab-adm-ban-reason')
                },
              },
              'Ban…',
            ),
          )
        }

        const historyPanel = isInspected
          ? h(
              'div',
              { className: 'ab-adm-sublist' },
              inspectedLoading && inspectedMessages.length === 0
                ? h('p', { className: 'ab-adm-muted' }, `Loading @${u.handle}’s messages…`)
                : inspectedMessages.length === 0
                  ? h('p', { className: 'ab-adm-muted' }, `@${u.handle} has no messages yet.`)
                  : h(
                      'div',
                      { className: 'ab-adm-list' },
                      ...inspectedMessages.map((m) => {
                        const hidden = m.hiddenAt !== null
                        const mBusy = busyKeys.has(`msg:${m.id}`)
                        return h(
                          'div',
                          { className: hidden ? 'ab-adm-card is-hidden' : 'ab-adm-card' },
                          h(
                            'div',
                            { className: 'ab-adm-card-top' },
                            h(
                              'div',
                              { className: 'ab-adm-meta' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'ab-adm-room-btn',
                                  'aria-label': `Inspect room ${m.roomKey}`,
                                  onClick: () => openRoom(m.roomKey),
                                },
                                m.roomKey,
                              ),
                              m.spoiler
                                ? h('span', { className: 'ab-adm-badge' }, 'SPOILER')
                                : null,
                              m.openReports > 0
                                ? h(
                                    'span',
                                    { className: 'ab-adm-badge ab-adm-badge-danger' },
                                    `${m.openReports} OPEN`,
                                  )
                                : null,
                              h('span', { className: 'ab-adm-muted' }, formatAge(m.createdAt)),
                            ),
                            h(
                              'span',
                              {
                                className: hidden
                                  ? 'ab-adm-badge ab-adm-badge-muted'
                                  : 'ab-adm-badge ab-adm-badge-ok',
                              },
                              hidden ? 'HIDDEN' : 'VISIBLE',
                            ),
                          ),
                          h('blockquote', { className: 'ab-adm-quote' }, m.body),
                          h(
                            'div',
                            { className: 'ab-adm-actions' },
                            hidden
                              ? h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'ab-adm-btn ab-adm-btn-sun',
                                    'data-focus-key': `hist-vis:${m.id}`,
                                    'aria-label': `Restore message: #${m.id} by @${u.handle}`,
                                    'aria-disabled': mBusy ? 'true' : undefined,
                                    onClick: () => void onUnhideMessage(m.id),
                                  },
                                  mBusy ? 'Working…' : 'Restore message',
                                )
                              : h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'ab-adm-btn ab-adm-btn-ink',
                                    'data-focus-key': `hist-vis:${m.id}`,
                                    'aria-label': `Hide message live: #${m.id} by @${u.handle}`,
                                    'aria-disabled': mBusy ? 'true' : undefined,
                                    onClick: () => void onHideMessage(m.id),
                                  },
                                  mBusy ? 'Working…' : 'Hide message live',
                                ),
                          ),
                        )
                      }),
                      inspectedNextBefore !== null
                        ? h(
                            'div',
                            { className: 'ab-adm-more' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'ab-adm-btn',
                                'data-focus-key': `more:user-history:${u.handle}`,
                                'aria-disabled': inspectedLoading ? 'true' : undefined,
                                onClick: () => void loadUserHistory(u.handle, true),
                              },
                              inspectedLoading ? 'Loading…' : 'Load earlier messages',
                            ),
                          )
                        : null,
                    ),
            )
          : null

        return h(
          'article',
          {
            className: 'ab-adm-card',
            'data-user-handle': u.handle,
            'aria-label': `User @${u.handle} (${u.role})`,
          },
          h(
            'div',
            { className: 'ab-adm-card-top' },
            h(
              'div',
              { className: 'ab-adm-meta' },
              h('strong', null, `@${u.handle}`),
              roleBadge,
              u.banned
                ? h(
                    'span',
                    { className: 'ab-adm-badge ab-adm-badge-danger' },
                    `BANNED · ${formatBanRemaining(u.bannedUntil)}`,
                  )
                : null,
              h(
                'span',
                { className: 'ab-adm-muted' },
                `Joined ${formatShortDate(u.createdAt)} · ${u.messageCount} ${u.messageCount === 1 ? 'message' : 'messages'}${u.openReportCount > 0 ? ` · ${u.openReportCount} open ${u.openReportCount === 1 ? 'report' : 'reports'}` : ''}`,
              ),
            ),
            h('div', { className: 'ab-adm-actions' }, ...actions),
          ),
          u.banned && u.bannedReason
            ? h('p', { className: 'ab-adm-reason' }, `Reason: ${u.bannedReason}`)
            : null,
          banDrawer?.key === drawerKey ? renderBanDrawer() : null,
          historyPanel,
        )
      })

      content = h(
        'div',
        null,
        h('div', { className: 'ab-adm-list' }, ...cards),
        usersNextBefore !== null
          ? h(
              'div',
              { className: 'ab-adm-more' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': 'more:users',
                  'aria-disabled': usersLoading ? 'true' : undefined,
                  onClick: () => void loadActiveTab(true),
                },
                usersLoading ? 'Loading…' : 'Load more users',
              ),
            )
          : null,
      )
    }

    return h(
      'section',
      { id: 'panel-users', role: 'tabpanel', 'aria-labelledby': 'tab-users' },
      toolbar,
      content,
    )
  }

  function renderRoomsTab(me: AdminMe): HTMLElement {
    const form = h(
      'form',
      {
        className: 'ab-adm-toolbar',
        onSubmit: (e: Event) => {
          e.preventDefault()
          const trimmed = roomInput.trim()
          if (!isValidRoomKey(trimmed)) {
            roomInputError = 'Enter a room key like anime:154587:ep:5 or anime:154587:all.'
            render('#ab-adm-room-key')
            return
          }
          roomInputError = null
          if (activeRoomKey !== trimmed) {
            roomMessages = []
            roomNextBefore = null
          }
          activeRoomKey = trimmed
          void loadActiveTab(false)
        },
      },
      h(
        'div',
        { className: 'ab-adm-toolbar-group' },
        h('label', { className: 'ab-adm-sr', for: 'ab-adm-room-key' }, 'Room key'),
        h('input', {
          id: 'ab-adm-room-key',
          className: 'ab-adm-input ab-adm-input-grow',
          type: 'text',
          placeholder: 'Room key (e.g. anime:154587:ep:5 or anime:154587:all)',
          value: roomInput,
          'aria-invalid': roomInputError ? 'true' : undefined,
          'aria-describedby': roomInputError ? 'ab-adm-room-error' : undefined,
          onInput: (e: Event) => {
            const hadError = roomInputError !== null
            roomInput = (e.target as HTMLInputElement).value
            roomInputError = null
            if (hadError) render()
          },
        }),
        h(
          'button',
          { type: 'submit', className: 'ab-adm-btn ab-adm-btn-ink', 'data-focus-key': 'room:load' },
          'Load room',
        ),
      ),
      activeRoomKey
        ? h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn',
              'data-focus-key': 'refresh:rooms',
              'aria-disabled': roomLoading ? 'true' : undefined,
              onClick: () => {
                if (roomLoading) return
                roomInputError = null
                if (activeRoomKey) roomInput = activeRoomKey
                void loadActiveTab(false)
              },
            },
            roomLoading ? 'Loading…' : 'Refresh',
          )
        : null,
    )

    let content: Child
    if (roomInputError) {
      content = h(
        'p',
        { id: 'ab-adm-room-error', className: 'ab-adm-error', role: 'alert' },
        roomInputError,
      )
    } else if (!activeRoomKey) {
      content = h(
        'div',
        { className: 'ab-adm-empty' },
        'Enter a room key above (or click any room chip in Reports) to inspect its visible and hidden messages.',
      )
    } else if (roomError) {
      content = h('div', { className: 'ab-adm-empty', role: 'alert' }, roomError)
    } else if (roomLoading && roomMessages.length === 0) {
      content = h('div', { className: 'ab-adm-empty' }, `Loading ${activeRoomKey}…`)
    } else if (roomMessages.length === 0) {
      content = h('div', { className: 'ab-adm-empty' }, `No messages in ${activeRoomKey} yet.`)
    } else {
      const cards = roomMessages.map((m) => {
        const hidden = m.hiddenAt !== null
        const mBusy = busyKeys.has(`msg:${m.id}`)
        const drawerKey = `room:${m.id}`
        const openerKey = `ban-open:${drawerKey}`
        const isOpen = banDrawer?.key === drawerKey

        return h(
          'article',
          {
            className: hidden ? 'ab-adm-card is-hidden' : 'ab-adm-card',
            'data-message-id': String(m.id),
            'aria-label': `Message #${m.id} by @${m.handle}`,
          },
          h(
            'div',
            { className: 'ab-adm-card-top' },
            h(
              'div',
              { className: 'ab-adm-meta' },
              h('strong', null, `@${m.handle}`),
              m.authorRole !== 'user'
                ? h(
                    'span',
                    {
                      className:
                        m.authorRole === 'owner' ? 'ab-adm-badge ab-adm-badge-ink' : 'ab-adm-badge',
                    },
                    m.authorRole.toUpperCase(),
                  )
                : null,
              m.authorBanned
                ? h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, 'BANNED')
                : null,
              m.spoiler ? h('span', { className: 'ab-adm-badge' }, 'SPOILER') : null,
              m.openReports > 0
                ? h(
                    'span',
                    { className: 'ab-adm-badge ab-adm-badge-danger' },
                    `${m.openReports} OPEN ${m.openReports === 1 ? 'REPORT' : 'REPORTS'}`,
                  )
                : null,
              h('span', { className: 'ab-adm-muted' }, formatAge(m.createdAt)),
            ),
            h(
              'span',
              {
                className: hidden
                  ? 'ab-adm-badge ab-adm-badge-muted'
                  : 'ab-adm-badge ab-adm-badge-ok',
              },
              hidden ? 'HIDDEN' : 'VISIBLE',
            ),
          ),
          h('blockquote', { className: 'ab-adm-quote' }, m.body),
          h(
            'div',
            { className: 'ab-adm-actions' },
            hidden
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'ab-adm-btn ab-adm-btn-sun',
                    'data-focus-key': `room-vis:${m.id}`,
                    'aria-label': `Restore message: #${m.id} by @${m.handle}`,
                    'aria-disabled': mBusy ? 'true' : undefined,
                    onClick: () => void onUnhideMessage(m.id),
                  },
                  mBusy ? 'Working…' : 'Restore message',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'ab-adm-btn ab-adm-btn-ink',
                    'data-focus-key': `room-vis:${m.id}`,
                    'aria-label': `Hide message live: #${m.id} by @${m.handle}`,
                    'aria-disabled': mBusy ? 'true' : undefined,
                    onClick: () => void onHideMessage(m.id),
                  },
                  mBusy ? 'Working…' : 'Hide message live',
                ),
            m.openReports > 0
              ? hidden
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'ab-adm-btn',
                      'data-focus-key': `room-confirm-hide:${m.id}`,
                      'aria-label': `Confirm hide & clear reports: #${m.id} by @${m.handle}`,
                      'aria-disabled': mBusy ? 'true' : undefined,
                      onClick: () => void onHideMessage(m.id),
                    },
                    mBusy ? 'Working…' : 'Confirm hide & clear reports',
                  )
                : h(
                    'button',
                    {
                      type: 'button',
                      className: 'ab-adm-btn',
                      'data-focus-key': `room-dismiss:${m.id}`,
                      'aria-label': `Dismiss reports: #${m.id} by @${m.handle}`,
                      'aria-disabled': mBusy ? 'true' : undefined,
                      onClick: () => void onDismissReports(m.id),
                    },
                    mBusy ? 'Working…' : 'Dismiss reports',
                  )
              : null,
            !m.authorBanned && canBanTarget(me, m.handle, m.authorRole)
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'ab-adm-btn ab-adm-btn-danger',
                    'data-focus-key': openerKey,
                    'aria-expanded': String(isOpen),
                    onClick: () => {
                      if (isOpen) {
                        closeBanDrawer(true)
                        return
                      }
                      banDrawer = {
                        key: drawerKey,
                        handle: m.handle,
                        reason: '',
                        durationHours: 24,
                        error: null,
                        openerKey,
                      }
                      render('#ab-adm-ban-reason')
                    },
                  },
                  `Ban @${m.handle}…`,
                )
              : null,
          ),
          isOpen ? renderBanDrawer() : null,
        )
      })

      content = h(
        'div',
        null,
        h('div', { className: 'ab-adm-list' }, ...cards),
        roomNextBefore !== null
          ? h(
              'div',
              { className: 'ab-adm-more' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': 'more:rooms',
                  'aria-disabled': roomLoading ? 'true' : undefined,
                  onClick: () => void loadActiveTab(true),
                },
                roomLoading ? 'Loading…' : 'Load earlier messages',
              ),
            )
          : null,
      )
    }

    return h(
      'section',
      { id: 'panel-rooms', role: 'tabpanel', 'aria-labelledby': 'tab-rooms' },
      form,
      content,
    )
  }

  function renderAuditTab(): HTMLElement {
    const toolbar = h(
      'div',
      { className: 'ab-adm-toolbar' },
      h(
        'span',
        { className: 'ab-adm-muted' },
        'Append-only log of moderation actions (newest first).',
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'ab-adm-btn',
          'data-focus-key': 'refresh:audit',
          'aria-disabled': auditLoading ? 'true' : undefined,
          onClick: () => {
            if (auditLoading) return
            void loadActiveTab(false)
          },
        },
        auditLoading ? 'Loading…' : 'Refresh',
      ),
    )

    let content: Child
    if (auditError) {
      content = h('div', { className: 'ab-adm-empty', role: 'alert' }, auditError)
    } else if (auditLoading && auditEntries.length === 0) {
      content = h('div', { className: 'ab-adm-empty' }, 'Loading audit log…')
    } else if (auditEntries.length === 0) {
      content = h('div', { className: 'ab-adm-empty' }, 'No moderation actions recorded yet.')
    } else {
      content = h(
        'div',
        null,
        h(
          'div',
          { className: 'ab-adm-audit-list' },
          ...auditEntries.map((entry) => {
            const badge = actionBadge(entry.action)
            return h(
              'div',
              { className: 'ab-adm-audit-row', 'data-action-id': String(entry.id) },
              h('span', { className: 'ab-adm-muted' }, formatClock(entry.createdAt)),
              h('strong', null, entry.actorHandle ? `@${entry.actorHandle}` : 'Owner'),
              h('span', null, h('span', { className: badge.cls }, badge.label)),
              h('span', null, describeAction(entry)),
            )
          }),
        ),
        auditNextBefore !== null
          ? h(
              'div',
              { className: 'ab-adm-more' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'data-focus-key': 'more:audit',
                  'aria-disabled': auditLoading ? 'true' : undefined,
                  onClick: () => void loadActiveTab(true),
                },
                auditLoading ? 'Loading…' : 'Load earlier actions',
              ),
            )
          : null,
      )
    }

    return h(
      'section',
      { id: 'panel-audit', role: 'tabpanel', 'aria-labelledby': 'tab-audit' },
      toolbar,
      content,
    )
  }

  function renderGate(): HTMLElement {
    if (gate.kind === 'chat-off') {
      return h(
        'main',
        { className: 'ab-adm-wrap' },
        h(
          'div',
          { className: 'ab-adm-gate' },
          h('span', { className: 'ab-adm-badge ab-adm-badge-muted' }, 'MOD DESK'),
          h('h1', null, 'Mod Desk unavailable'),
          h('p', null, 'Chat is turned off on this build, so there are no rooms to moderate.'),
          h(
            'div',
            { className: 'ab-adm-actions' },
            h('a', { href: '/', className: 'ab-adm-btn ab-adm-btn-ink' }, 'Back to AniBeam'),
          ),
        ),
      )
    }

    if (gate.kind === 'loading') {
      return h(
        'main',
        { className: 'ab-adm-wrap' },
        h(
          'div',
          { className: 'ab-adm-gate' },
          h('span', { className: 'ab-adm-badge' }, 'MOD DESK'),
          h('h1', null, 'Loading Mod Desk…'),
          h(
            'p',
            null,
            gate.waking
              ? 'Waking up the chat server. This can take up to a minute.'
              : 'Checking your admin session.',
          ),
        ),
      )
    }

    if (gate.kind === 'signed-out') {
      const ready = gate.ready
      const errorText = gate.error
      const submitSignIn = () => {
        if (!account || !ready || signingIn) return
        signingIn = true
        const seq = ++authSeq
        // Clear any prior sign-in error before calling render() so retries re-announce.
        gate = { kind: 'signed-out', ready: true, error: null }
        // Call account.signIn synchronously before any DOM change so Safari preserves the user gesture.
        const pending = account.signIn(
          import.meta.env.DEV && import.meta.env.MODE !== 'firebase'
            ? devNameInput.trim()
            : undefined,
        )
        announce('', true)
        render()
        void pending.then(
          (failure) => {
            if (disposed || seq !== authSeq) return
            signingIn = false
            if (failure) {
              const msg = signInErrorText(failure)
              gate = { kind: 'signed-out', ready: true, error: msg }
              announce(msg, true)
              render()
              return
            }
            void bootstrapMe()
          },
          () => {
            if (disposed || seq !== authSeq) return
            signingIn = false
            const msg = signInErrorText('other')
            gate = { kind: 'signed-out', ready: true, error: msg }
            announce(msg, true)
            render()
          },
        )
      }

      const devField =
        import.meta.env.DEV && import.meta.env.MODE !== 'firebase'
          ? h(
              'div',
              { className: 'ab-adm-field' },
              h('label', { for: 'ab-adm-dev-name' }, 'Local test account name'),
              h('input', {
                id: 'ab-adm-dev-name',
                className: 'ab-adm-input',
                type: 'text',
                autocomplete: 'off',
                autocapitalize: 'none',
                spellcheck: 'false',
                placeholder: 'admin (default owner) or aki',
                value: devNameInput,
                'aria-invalid': errorText ? 'true' : undefined,
                'aria-describedby': errorText ? 'ab-adm-signin-error' : undefined,
                onInput: (e: Event) => {
                  devNameInput = (e.target as HTMLInputElement).value
                  if (gate.kind === 'signed-out' && gate.error) {
                    gate = { ...gate, error: null }
                    render()
                  }
                },
                onKeydown: (e: KeyboardEvent) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    submitSignIn()
                  }
                },
              }),
            )
          : null

      return h(
        'main',
        { className: 'ab-adm-wrap' },
        h(
          'div',
          { className: 'ab-adm-gate' },
          h('span', { className: 'ab-adm-badge' }, 'SIGNED OUT'),
          h('h1', null, 'AniBeam Mod Desk'),
          h(
            'p',
            null,
            'Sign in with an admin Google account to review reports and moderate chat rooms.',
          ),
          devField,
          errorText
            ? h('p', { id: 'ab-adm-signin-error', className: 'ab-adm-error' }, errorText)
            : null,
          h(
            'div',
            { className: 'ab-adm-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-ink',
                'data-focus-key': 'signin-submit',
                'aria-disabled': !ready || signingIn ? 'true' : undefined,
                onClick: submitSignIn,
              },
              signingIn ? 'Signing in…' : ready ? 'Continue with Google' : 'Getting sign-in ready…',
            ),
            h('a', { href: '/', className: 'ab-adm-btn' }, 'Back to AniBeam'),
          ),
        ),
      )
    }

    if (gate.kind === 'forbidden') {
      return h(
        'main',
        { className: 'ab-adm-wrap' },
        h(
          'div',
          { className: 'ab-adm-gate' },
          h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, '403 FORBIDDEN'),
          h('h1', null, 'Admin access required'),
          h(
            'p',
            null,
            'This account does not have chat moderation permissions. Sign out to switch accounts, or return to AniBeam.',
          ),
          h(
            'div',
            { className: 'ab-adm-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                onClick: doSignOut,
              },
              'Sign out',
            ),
            h('a', { href: '/', className: 'ab-adm-btn ab-adm-btn-ink' }, 'Back to AniBeam'),
          ),
        ),
      )
    }

    const errMsg = gate.kind === 'error' ? gate.message : 'Could not load Mod Desk.'
    const badgeLabel = /offline/i.test(errMsg) ? 'OFFLINE' : 'UNAVAILABLE'
    return h(
      'main',
      { className: 'ab-adm-wrap' },
      h(
        'div',
        { className: 'ab-adm-gate' },
        h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, badgeLabel),
        h('h1', null, 'Mod Desk couldn’t load'),
        h('p', { role: 'alert' }, errMsg),
        h(
          'div',
          { className: 'ab-adm-actions' },
          api || opts.loadAccount
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn ab-adm-btn-ink',
                  onClick: () => {
                    if (api) void bootstrapMe()
                    else initAccount()
                  },
                },
                'Try again',
              )
            : null,
          h('a', { href: '/', className: 'ab-adm-btn' }, 'Back to AniBeam'),
        ),
      ),
    )
  }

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
        const selected = activeTab === t.id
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
      { className: 'ab-adm-status', 'aria-hidden': notice ? undefined : 'true' },
      notice
        ? h(
            'div',
            { className: notice.error ? 'ab-adm-status-bar is-error' : 'ab-adm-status-bar' },
            notice.text,
          )
        : null,
    )

    const panel =
      activeTab === 'reports'
        ? renderReportsTab(me)
        : activeTab === 'users'
          ? renderUsersTab(me)
          : activeTab === 'rooms'
            ? renderRoomsTab(me)
            : renderAuditTab()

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
    const focused =
      !explicitFocus &&
      document.activeElement instanceof HTMLElement &&
      viewHost.contains(document.activeElement)
        ? document.activeElement
        : null
    const focusId =
      focused &&
      (focused.id === 'ab-adm-user-search' ||
        focused.id === 'ab-adm-room-key' ||
        focused.id === 'ab-adm-ban-reason' ||
        (import.meta.env.DEV && focused.id === 'ab-adm-dev-name'))
        ? focused.id
        : null
    const focusKey = !focusId ? (focused?.dataset.focusKey ?? null) : null
    const focusTab = !focusId && !focusKey ? (focused?.dataset.tab ?? null) : null
    const selStart = focusId && focused instanceof HTMLInputElement ? focused.selectionStart : null
    const selEnd = focusId && focused instanceof HTMLInputElement ? focused.selectionEnd : null

    replace(viewHost, gate.kind === 'ready' ? renderDashboard(gate.me) : renderGate())

    if (explicitFocus) {
      viewHost.querySelector<HTMLElement>(explicitFocus)?.focus()
      return
    }
    if (focusId) {
      const next = viewHost.querySelector<HTMLInputElement>(`#${focusId}`)
      if (next) {
        next.focus()
        if (typeof selStart === 'number' && typeof selEnd === 'number') {
          try {
            next.setSelectionRange(selStart, selEnd)
          } catch {
            // Some browsers ignore setSelectionRange on certain input types.
          }
        }
      }
    } else if (focusKey) {
      if (!focusByKey(focusKey) && gate.kind === 'ready') {
        let recovered = false
        if (focusKey.startsWith('ban-confirm:')) {
          const rest = focusKey.slice('ban-confirm:'.length)
          if (rest.startsWith('user:')) {
            const handle = rest.slice('user:'.length)
            recovered = focusByKey(`user-ban:${handle}`) || focusByKey(`user-history:${handle}`)
          } else if (rest.startsWith('report:')) {
            recovered = focusByKey(`report-vis:${rest.slice('report:'.length)}`)
          } else if (rest.startsWith('room:')) {
            recovered = focusByKey(`room-vis:${rest.slice('room:'.length)}`)
          }
        }
        if (!recovered) {
          ;(
            viewHost.querySelector<HTMLElement>(
              `#panel-${activeTab} article button[data-focus-key]`,
            ) ?? viewHost.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`)
          )?.focus()
        }
      }
    } else if (focusTab && focusTab === activeTab) {
      viewHost.querySelector<HTMLElement>(`[data-tab="${focusTab}"]`)?.focus()
    }
  }

  function initAccount() {
    if (!opts.serverUrl || !opts.loadAccount || disposed) return
    const seq = ++authSeq
    gate = { kind: 'signed-out', ready: false, error: null }
    render()
    void opts.loadAccount().then(
      (loaded) => {
        if (disposed || seq !== authSeq) return
        account = loaded
        api = createAdminApi(opts.serverUrl, (fresh) => loaded.token(fresh))
        unwatchAccount?.()
        unwatchAccount = loaded.onChange((signedIn) => {
          if (disposed) return
          if (!signedIn && gate.kind !== 'signed-out') {
            authSeq++
            signingIn = false
            devNameInput = ''
            clearWakeTimer()
            resetData()
            gate = { kind: 'signed-out', ready: true, error: null }
            render()
          }
        })
        if (loaded.signedIn) {
          void bootstrapMe()
        } else {
          gate = { kind: 'signed-out', ready: true, error: null }
          render()
        }
      },
      () => {
        if (disposed || seq !== authSeq) return
        gate = { kind: 'error', message: 'Sign-in could not load. Reload and try again.' }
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
