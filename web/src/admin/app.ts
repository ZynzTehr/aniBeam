// Option A (Tabbed Manga Ledger) Mod Desk controller for /admin.
// All user-provided strings (handles, message bodies, reasons, room keys) render strictly via
// textContent / createTextNode through dom.ts — never innerHTML.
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

const SIGN_IN_ERRORS: Record<Failure, string> = {
  blocked: 'Your browser blocked Google’s window. Allow pop-ups for this site, then try again.',
  closed: 'Google’s window closed before you signed in. Try again when you’re ready.',
  offline: 'Sign-in needs a connection. Check yours and try again.',
  'in-app': 'Google sign-in doesn’t work inside some apps. Open this page in Safari or Chrome.',
  'dev-name': 'Use 1 to 20 letters, numbers, or _ (for example: admin).',
  other: 'Sign-in didn’t work. Try again.',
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
  }
}

export function mountAdminApp(
  root: HTMLElement,
  opts: {
    serverUrl: string
    loadAccount: (() => Promise<Account>) | null
  },
) {
  let account: Account | null = null
  let api: AdminApi | null = null
  let unwatchAccount: (() => void) | null = null
  let wakeTimer: ReturnType<typeof setTimeout> | null = null
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  let tabAbort: AbortController | null = null
  let userHistoryAbort: AbortController | null = null
  let devNameInput = ''

  let gate: Gate = opts.serverUrl ? { kind: 'loading', waking: false } : { kind: 'chat-off' }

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
    openerSelector: string
  } | null = null

  function clearWakeTimer() {
    if (wakeTimer !== null) {
      clearTimeout(wakeTimer)
      wakeTimer = null
    }
  }

  function resetData() {
    tabAbort?.abort()
    tabAbort = null
    userHistoryAbort?.abort()
    userHistoryAbort = null
    reportItems = []
    reportNextBefore = null
    reportError = null
    usersList = []
    usersNextBefore = null
    usersError = null
    inspectedHandle = null
    inspectedMessages = []
    inspectedNextBefore = null
    roomMessages = []
    roomNextBefore = null
    roomError = null
    auditEntries = []
    auditNextBefore = null
    auditError = null
    banDrawer = null
    notice = null
  }

  function setNotice(text: string, error = false) {
    notice = { text, error }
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

  async function handleAuthFailure(status: number, error: string): Promise<boolean> {
    if (
      status === 401 &&
      (error === 'sign-in-required' || error === 'bad-token' || error === 'token-expired')
    ) {
      resetData()
      gate = {
        kind: 'signed-out',
        ready: account !== null,
        error: 'Your sign-in ended. Sign in again to continue.',
      }
      render()
      return true
    }
    if (status === 403 && api) {
      const check = await api.getMe()
      if (!check.ok && check.status === 403) {
        resetData()
        gate = { kind: 'forbidden' }
        render()
        return true
      }
    }
    return false
  }

  async function refreshMe(): Promise<boolean> {
    if (!api) return false
    const res = await api.getMe()
    if (!res.ok) {
      if (res.status === 403) {
        resetData()
        gate = { kind: 'forbidden' }
        render()
        return false
      }
      if (res.status === 401) {
        await handleAuthFailure(res.status, res.error)
        return false
      }
      return false
    }
    gate = { kind: 'ready', me: res.data }
    return true
  }

  async function bootstrapMe() {
    if (!api) return
    clearWakeTimer()
    gate = { kind: 'loading', waking: false }
    render()
    wakeTimer = setTimeout(() => {
      if (gate.kind === 'loading') {
        gate = { kind: 'loading', waking: true }
        render()
      }
    }, 3000)

    const res = await api.getMe()
    clearWakeTimer()
    if (!res.ok) {
      if (res.status === 403) {
        gate = { kind: 'forbidden' }
      } else if (res.status === 401) {
        gate = { kind: 'signed-out', ready: account !== null, error: null }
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

  async function loadActiveTab(append: boolean) {
    if (!api || gate.kind !== 'ready') return
    if (!append) {
      tabAbort?.abort()
      tabAbort = new AbortController()
    }
    const signal = tabAbort?.signal

    if (activeTab === 'reports') {
      reportLoading = true
      reportError = null
      render()
      const res = await api.getReports(
        { status: reportStatus, before: append ? (reportNextBefore ?? undefined) : undefined },
        signal,
      )
      reportLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error)) return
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
      render()
      const res = await api.getUsers(
        {
          q: userQuery.trim() || undefined,
          filter: userFilter,
          before: append ? (usersNextBefore ?? undefined) : undefined,
        },
        signal,
      )
      usersLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error)) return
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
        render()
        return
      }
      roomLoading = true
      roomError = null
      render()
      const res = await api.getRoomMessages(
        activeRoomKey,
        append ? (roomNextBefore ?? undefined) : undefined,
        signal,
      )
      roomLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error)) return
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
      render()
      const res = await api.getActions(append ? (auditNextBefore ?? undefined) : undefined, signal)
      auditLoading = false
      if (!res.ok) {
        if (res.error === 'aborted') return
        if (await handleAuthFailure(res.status, res.error)) return
        auditError = adminErrorText(res.error, res.retryAfterMs)
      } else {
        auditEntries = append ? [...auditEntries, ...res.data.actions] : res.data.actions
        auditNextBefore = res.data.nextBefore
      }
      render()
    }
  }

  async function loadUserHistory(handle: string, append: boolean) {
    if (!api) return
    if (!append) {
      userHistoryAbort?.abort()
      userHistoryAbort = new AbortController()
      inspectedHandle = handle
      inspectedMessages = []
      inspectedNextBefore = null
    }
    inspectedLoading = true
    render()
    const res = await api.getUserMessages(
      handle,
      append ? (inspectedNextBefore ?? undefined) : undefined,
      userHistoryAbort?.signal,
    )
    inspectedLoading = false
    if (!res.ok) {
      if (res.error === 'aborted') return
      if (await handleAuthFailure(res.status, res.error)) return
      setNotice(adminErrorText(res.error, res.retryAfterMs), true)
      return
    }
    inspectedMessages = append ? [...inspectedMessages, ...res.data.messages] : res.data.messages
    inspectedNextBefore = res.data.nextBefore
    usersList = usersList.map((u) => (u.id === res.data.user.id ? res.data.user : u))
    render()
  }

  async function runAction(key: string, fn: () => Promise<void>) {
    if (busyKeys.has(key)) return
    busyKeys.add(key)
    render()
    try {
      await fn()
    } finally {
      busyKeys.delete(key)
      render()
    }
  }

  async function onHideMessage(id: number) {
    if (!api) return
    await runAction(`hide:${id}`, async () => {
      const res = await api!.hideMessage(id)
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error)) return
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
      await refreshMe()
      await loadActiveTab(false)
      if (activeTab === 'users' && inspectedHandle) await loadUserHistory(inspectedHandle, false)
    })
  }

  async function onUnhideMessage(id: number) {
    if (!api) return
    await runAction(`unhide:${id}`, async () => {
      const res = await api!.unhideMessage(id)
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error)) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      const { alreadyVisible, dismissedReports } = res.data
      setNotice(
        alreadyVisible
          ? `Message #${id} is already visible.`
          : `Restored message #${id} and dismissed ${dismissedReports} ${dismissedReports === 1 ? 'report' : 'reports'}.`,
      )
      await refreshMe()
      await loadActiveTab(false)
      if (activeTab === 'users' && inspectedHandle) await loadUserHistory(inspectedHandle, false)
    })
  }

  async function onDismissReports(id: number) {
    if (!api) return
    await runAction(`dismiss:${id}`, async () => {
      const res = await api!.dismissReports(id)
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error)) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      setNotice(
        res.data.dismissedReports > 0
          ? `Dismissed ${res.data.dismissedReports} ${res.data.dismissedReports === 1 ? 'report' : 'reports'} on message #${id}.`
          : `No open reports left on message #${id}.`,
      )
      await refreshMe()
      await loadActiveTab(false)
    })
  }

  async function onConfirmBan() {
    if (!api || !banDrawer) return
    const current = banDrawer
    const checked = normalizeBanReason(current.reason)
    if (!checked.ok) {
      banDrawer = { ...current, error: checked.message }
      render()
      return
    }
    await runAction(`ban:${current.handle}`, async () => {
      const res = await api!.banUser(current.handle, {
        reason: checked.reason,
        durationHours: current.durationHours,
      })
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error)) return
        banDrawer = { ...current, error: adminErrorText(res.error, res.retryAfterMs) }
        render()
        return
      }
      const span =
        current.durationHours === null
          ? 'permanently'
          : current.durationHours >= 72
            ? `for ${current.durationHours / 24} d`
            : `for ${current.durationHours} h`
      banDrawer = null
      setNotice(`Banned @${res.data.user.handle} ${span}.`)
      await refreshMe()
      await loadActiveTab(false)
    })
  }

  async function onUnbanUser(handle: string) {
    if (!api) return
    await runAction(`unban:${handle}`, async () => {
      const res = await api!.unbanUser(handle)
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error)) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      setNotice(`Unbanned @${res.data.user.handle}.`)
      await refreshMe()
      await loadActiveTab(false)
    })
  }

  async function onSetRole(handle: string, nextRole: 'admin' | 'user') {
    if (!api) return
    await runAction(`role:${handle}`, async () => {
      const res = await api!.setRole(handle, nextRole)
      if (!res.ok) {
        if (await handleAuthFailure(res.status, res.error)) return
        setNotice(adminErrorText(res.error, res.retryAfterMs), true)
        return
      }
      setNotice(
        nextRole === 'admin'
          ? `Promoted @${res.data.user.handle} to admin.`
          : `Revoked admin role from @${res.data.user.handle}.`,
      )
      await refreshMe()
      await loadActiveTab(false)
    })
  }

  function openRoom(roomKey: string) {
    activeTab = 'rooms'
    roomInput = roomKey
    activeRoomKey = roomKey
    roomInputError = null
    banDrawer = null
    render()
    void loadActiveTab(false)
  }

  function openUserHistory(handle: string) {
    activeTab = 'users'
    userQuery = handle
    userFilter = 'all'
    banDrawer = null
    render()
    void loadActiveTab(false)
    void loadUserHistory(handle, false)
  }

  function switchTab(next: TabId, focusTab = false) {
    if (activeTab === next) return
    activeTab = next
    banDrawer = null
    render()
    void loadActiveTab(false)
    if (focusTab) {
      root.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus()
    }
  }

  function closeBanDrawer(restoreFocus = false) {
    const sel = banDrawer?.openerSelector
    banDrawer = null
    render()
    if (restoreFocus && sel) {
      root.querySelector<HTMLElement>(sel)?.focus()
    }
  }

  function renderBanDrawer(): HTMLElement | null {
    if (!banDrawer) return null
    const d = banDrawer
    const count = reasonLength(d.reason.trim())
    const busy = busyKeys.has(`ban:${d.handle}`)
    const confirmLabel =
      d.durationHours === null
        ? 'Confirm permanent ban'
        : d.durationHours >= 72
          ? `Confirm ${d.durationHours / 24} d ban`
          : `Confirm ${d.durationHours} h ban`

    const input = h('input', {
      id: 'ab-adm-ban-reason',
      className: 'ab-adm-input ab-adm-input-grow',
      type: 'text',
      placeholder: 'Optional reason shown in audit log (max 200 chars)',
      value: d.reason,
      'aria-invalid': d.error ? 'true' : undefined,
      onInput: (e: Event) => {
        if (!banDrawer) return
        banDrawer.reason = (e.target as HTMLInputElement).value
        banDrawer.error = null
        const counter = root.querySelector('#ab-adm-ban-count')
        if (counter) counter.textContent = `${reasonLength(banDrawer.reason.trim())} / 200`
      },
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          closeBanDrawer(true)
        }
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
      d.error ? h('p', { className: 'ab-adm-error', role: 'alert' }, d.error) : null,
      h(
        'div',
        { className: 'ab-adm-drawer-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn ab-adm-btn-danger',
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
            'aria-pressed': String(reportStatus === 'open'),
            onClick: () => {
              if (reportStatus === 'open') return
              reportStatus = 'open'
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
            'aria-pressed': String(reportStatus === 'resolved'),
            onClick: () => {
              if (reportStatus === 'resolved') return
              reportStatus = 'resolved'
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
          'aria-disabled': reportLoading ? 'true' : undefined,
          onClick: () => {
            void refreshMe().then(() => loadActiveTab(false))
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
        const banBtnId = `ban-btn-report-${item.id}`
        const hideBusy = busyKeys.has(`hide:${item.id}`)
        const unhideBusy = busyKeys.has(`unhide:${item.id}`)
        const dismissBusy = busyKeys.has(`dismiss:${item.id}`)

        const topBadgeText =
          isHidden && activeReports.length > 0
            ? `${activeReports.length} REPORTS · AUTO-HIDDEN`
            : activeReports.length > 0
              ? `${activeReports.length} ${activeReports.length === 1 ? 'REPORT' : 'REPORTS'}`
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
                'aria-disabled': hideBusy ? 'true' : undefined,
                onClick: () => void onHideMessage(item.id),
              },
              hideBusy ? 'Hiding…' : 'Hide message live',
            ),
          )
          if (activeReports.length > 0) {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'aria-disabled': dismissBusy ? 'true' : undefined,
                  onClick: () => void onDismissReports(item.id),
                },
                dismissBusy ? 'Dismissing…' : 'Dismiss reports',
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
                'aria-disabled': unhideBusy ? 'true' : undefined,
                onClick: () => void onUnhideMessage(item.id),
              },
              unhideBusy ? 'Restoring…' : 'Restore message & dismiss reports',
            ),
          )
          if (activeReports.length > 0) {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'aria-disabled': hideBusy ? 'true' : undefined,
                  onClick: () => void onHideMessage(item.id),
                },
                hideBusy ? 'Confirming…' : 'Confirm hide & clear reports',
              ),
            )
          }
        }

        if (!item.authorBanned && canBanTarget(me, item.handle, item.authorRole)) {
          actions.push(
            h(
              'button',
              {
                id: banBtnId,
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-danger',
                onClick: () => {
                  banDrawer =
                    banDrawer?.key === drawerKey
                      ? null
                      : {
                          key: drawerKey,
                          handle: item.handle,
                          reason: '',
                          durationHours: 24,
                          error: null,
                          openerSelector: `#${banBtnId}`,
                        }
                  render()
                  if (banDrawer) root.querySelector<HTMLInputElement>('#ab-adm-ban-reason')?.focus()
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
      type: 'search',
      placeholder: 'Search handle (e.g. aki)…',
      'aria-label': 'Search users by handle',
      value: userQuery,
      maxlength: '40',
      onInput: (e: Event) => {
        userQuery = (e.target as HTMLInputElement).value
        if (searchTimer !== null) clearTimeout(searchTimer)
        searchTimer = setTimeout(() => {
          searchTimer = null
          void loadActiveTab(false)
        }, 250)
      },
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          if (searchTimer !== null) {
            clearTimeout(searchTimer)
            searchTimer = null
          }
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
        searchInput,
        userQuery
          ? h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                onClick: () => {
                  userQuery = ''
                  void loadActiveTab(false)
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
              'aria-pressed': String(userFilter === val),
              onClick: () => {
                if (userFilter === val) return
                userFilter = val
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
        const banBtnId = `ban-btn-user-${u.id}`
        const isInspected = inspectedHandle?.toLowerCase() === u.handle.toLowerCase()
        const roleBusy = busyKeys.has(`role:${u.handle}`)
        const unbanBusy = busyKeys.has(`unban:${u.handle}`)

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
              'aria-expanded': String(isInspected),
              onClick: () => {
                if (isInspected) {
                  inspectedHandle = null
                  inspectedMessages = []
                  inspectedNextBefore = null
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
                  'aria-disabled': roleBusy ? 'true' : undefined,
                  onClick: () => void onSetRole(u.handle, 'user'),
                },
                roleBusy ? 'Updating…' : 'Revoke admin',
              ),
            )
          } else if (!u.banned) {
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  className: 'ab-adm-btn',
                  'aria-disabled': roleBusy ? 'true' : undefined,
                  onClick: () => void onSetRole(u.handle, 'admin'),
                },
                roleBusy ? 'Updating…' : 'Make admin',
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
                  'aria-disabled': unbanBusy ? 'true' : undefined,
                  onClick: () => void onUnbanUser(u.handle),
                },
                unbanBusy ? 'Unbanning…' : 'Unban',
              ),
            )
          }
        } else if (canBanTarget(me, u.handle, u.role)) {
          actions.push(
            h(
              'button',
              {
                id: banBtnId,
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-danger',
                onClick: () => {
                  banDrawer =
                    banDrawer?.key === drawerKey
                      ? null
                      : {
                          key: drawerKey,
                          handle: u.handle,
                          reason: '',
                          durationHours: 24,
                          error: null,
                          openerSelector: `#${banBtnId}`,
                        }
                  render()
                  if (banDrawer) root.querySelector<HTMLInputElement>('#ab-adm-ban-reason')?.focus()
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
                        const hBusy = busyKeys.has(`hide:${m.id}`)
                        const uBusy = busyKeys.has(`unhide:${m.id}`)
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
                                    'aria-disabled': uBusy ? 'true' : undefined,
                                    onClick: () => void onUnhideMessage(m.id),
                                  },
                                  uBusy ? 'Restoring…' : 'Restore message',
                                )
                              : h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'ab-adm-btn ab-adm-btn-ink',
                                    'aria-disabled': hBusy ? 'true' : undefined,
                                    onClick: () => void onHideMessage(m.id),
                                  },
                                  hBusy ? 'Hiding…' : 'Hide message live',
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
          { className: 'ab-adm-card', 'data-user-handle': u.handle },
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
            render()
            return
          }
          roomInputError = null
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
          onInput: (e: Event) => {
            roomInput = (e.target as HTMLInputElement).value
            roomInputError = null
          },
        }),
        h('button', { type: 'submit', className: 'ab-adm-btn ab-adm-btn-ink' }, 'Load room'),
      ),
      activeRoomKey
        ? h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn',
              'aria-disabled': roomLoading ? 'true' : undefined,
              onClick: () => void loadActiveTab(false),
            },
            roomLoading ? 'Loading…' : 'Refresh',
          )
        : null,
    )

    let content: Child
    if (roomInputError) {
      content = h('p', { className: 'ab-adm-error', role: 'alert' }, roomInputError)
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
        const hBusy = busyKeys.has(`hide:${m.id}`)
        const uBusy = busyKeys.has(`unhide:${m.id}`)
        const dBusy = busyKeys.has(`dismiss:${m.id}`)
        const drawerKey = `room:${m.id}`
        const banBtnId = `ban-btn-room-${m.id}`

        return h(
          'article',
          {
            className: hidden ? 'ab-adm-card is-hidden' : 'ab-adm-card',
            'data-message-id': String(m.id),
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
                    'aria-disabled': uBusy ? 'true' : undefined,
                    onClick: () => void onUnhideMessage(m.id),
                  },
                  uBusy ? 'Restoring…' : 'Restore message',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'ab-adm-btn ab-adm-btn-ink',
                    'aria-disabled': hBusy ? 'true' : undefined,
                    onClick: () => void onHideMessage(m.id),
                  },
                  hBusy ? 'Hiding…' : 'Hide message live',
                ),
            m.openReports > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'ab-adm-btn',
                    'aria-disabled': dBusy ? 'true' : undefined,
                    onClick: () => void onDismissReports(m.id),
                  },
                  dBusy ? 'Dismissing…' : 'Dismiss reports',
                )
              : null,
            !m.authorBanned && canBanTarget(me, m.handle, m.authorRole)
              ? h(
                  'button',
                  {
                    id: banBtnId,
                    type: 'button',
                    className: 'ab-adm-btn ab-adm-btn-danger',
                    onClick: () => {
                      banDrawer =
                        banDrawer?.key === drawerKey
                          ? null
                          : {
                              key: drawerKey,
                              handle: m.handle,
                              reason: '',
                              durationHours: 24,
                              error: null,
                              openerSelector: `#${banBtnId}`,
                            }
                      render()
                      if (banDrawer)
                        root.querySelector<HTMLInputElement>('#ab-adm-ban-reason')?.focus()
                    },
                  },
                  `Ban @${m.handle}…`,
                )
              : null,
          ),
          banDrawer?.key === drawerKey ? renderBanDrawer() : null,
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
          'aria-disabled': auditLoading ? 'true' : undefined,
          onClick: () => void loadActiveTab(false),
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
          { className: 'ab-adm-gate', role: 'status', 'aria-live': 'polite' },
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
        if (!account || !ready) return
        // Call account.signIn synchronously inside the user gesture so Safari permits the Google popup.
        void account
          .signIn(
            import.meta.env.DEV && import.meta.env.MODE !== 'firebase'
              ? devNameInput.trim()
              : undefined,
          )
          .then((failure) => {
            if (failure) {
              gate = { kind: 'signed-out', ready: true, error: SIGN_IN_ERRORS[failure] }
              render()
              return
            }
            void bootstrapMe()
          })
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
                onInput: (e: Event) => {
                  devNameInput = (e.target as HTMLInputElement).value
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
          errorText ? h('p', { className: 'ab-adm-error', role: 'alert' }, errorText) : null,
          h(
            'div',
            { className: 'ab-adm-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-ink',
                'aria-disabled': !ready ? 'true' : undefined,
                onClick: submitSignIn,
              },
              ready ? 'Continue with Google' : 'Getting sign-in ready…',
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
                onClick: () => {
                  if (!account) return
                  void account.signOut().then(() => {
                    resetData()
                    gate = { kind: 'signed-out', ready: true, error: null }
                    render()
                  })
                },
              },
              'Sign out',
            ),
            h('a', { href: '/', className: 'ab-adm-btn ab-adm-btn-ink' }, 'Back to AniBeam'),
          ),
        ),
      )
    }

    const errMsg = gate.kind === 'error' ? gate.message : 'Could not load Mod Desk.'
    return h(
      'main',
      { className: 'ab-adm-wrap' },
      h(
        'div',
        { className: 'ab-adm-gate', role: 'alert' },
        h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, 'OFFLINE'),
        h('h1', null, 'Mod Desk couldn’t load'),
        h('p', null, errMsg),
        h(
          'div',
          { className: 'ab-adm-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn ab-adm-btn-ink',
              onClick: () => void bootstrapMe(),
            },
            'Try again',
          ),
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
            onClick: () => {
              if (!account) return
              void account.signOut().then(() => {
                resetData()
                gate = { kind: 'signed-out', ready: true, error: null }
                render()
              })
            },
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
      'nav',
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
            'aria-controls': `panel-${t.id}`,
            tabindex: selected ? '0' : '-1',
            onClick: () => switchTab(t.id),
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
          t.count !== undefined && t.count > 0
            ? h('span', { className: 'ab-adm-tab-count' }, t.count)
            : null,
        )
      }),
    )

    const statusBar = h(
      'div',
      { className: 'ab-adm-status', role: 'status', 'aria-live': 'polite' },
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

    return h('main', { className: 'ab-adm-wrap' }, header, statusBar, kpis, tabBar, panel)
  }

  function render() {
    // Preserve focus inside search/room inputs across debounced or status renders.
    const focused = document.activeElement as HTMLInputElement | null
    const focusId =
      focused &&
      (focused.id === 'ab-adm-user-search' ||
        focused.id === 'ab-adm-room-key' ||
        focused.id === 'ab-adm-ban-reason' ||
        focused.id === 'ab-adm-dev-name')
        ? focused.id
        : null
    const selStart = focusId ? focused?.selectionStart : null
    const selEnd = focusId ? focused?.selectionEnd : null

    replace(root, gate.kind === 'ready' ? renderDashboard(gate.me) : renderGate())

    if (focusId) {
      const next = root.querySelector<HTMLInputElement>(`#${focusId}`)
      if (next) {
        next.focus()
        if (typeof selStart === 'number' && typeof selEnd === 'number') {
          try {
            next.setSelectionRange(selStart, selEnd)
          } catch {
            // Input type="search" in some browsers may ignore selection range.
          }
        }
      }
    }
  }

  render()

  if (opts.serverUrl && opts.loadAccount) {
    gate = { kind: 'signed-out', ready: false, error: null }
    render()
    void opts.loadAccount().then(
      (loaded) => {
        account = loaded
        api = createAdminApi(opts.serverUrl, (fresh) => loaded.token(fresh))
        unwatchAccount = loaded.onChange((signedIn) => {
          if (!signedIn) {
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
        gate = { kind: 'error', message: 'Sign-in could not load. Reload and try again.' }
        render()
      },
    )
  }

  return () => {
    clearWakeTimer()
    if (searchTimer !== null) clearTimeout(searchTimer)
    unwatchAccount?.()
    resetData()
  }
}
