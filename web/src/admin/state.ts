// Shared state types, initializers, permission rules, and labels for the /admin Mod Desk.
import type {
  AdminActionEntry,
  AdminMe,
  AdminRoomMessage,
  AdminUserMessage,
  AdminUserSummary,
  EffectiveRole,
  ReportedItem,
} from './api.ts'

export type TabId = 'reports' | 'users' | 'rooms' | 'audit'

export type Gate =
  | { kind: 'chat-off' }
  | { kind: 'loading'; waking: boolean }
  | { kind: 'signed-out'; ready: boolean; error: string | null }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: AdminMe }

export interface BanDrawerState {
  key: string
  handle: string
  reason: string
  durationHours: number | null
  error: string | null
  openerKey: string
}

export interface AdminState {
  devNameInput: string
  signingIn: boolean
  gate: Gate
  activeTab: TabId
  notice: { text: string; error: boolean } | null
  busyKeys: Set<string>

  // Reports tab
  reportStatus: 'open' | 'resolved'
  reportItems: ReportedItem[]
  reportNextBefore: number | null
  reportLoading: boolean
  reportError: string | null

  // Users tab
  userQuery: string
  userFilter: 'all' | 'banned' | 'admins'
  usersList: AdminUserSummary[]
  usersNextBefore: number | null
  usersLoading: boolean
  usersError: string | null
  inspectedHandle: string | null
  inspectedMessages: AdminUserMessage[]
  inspectedNextBefore: number | null
  inspectedLoading: boolean

  // Rooms tab
  roomInput: string
  activeRoomKey: string | null
  roomInputError: string | null
  roomMessages: AdminRoomMessage[]
  roomNextBefore: number | null
  roomLoading: boolean
  roomError: string | null

  // Audit log tab
  auditEntries: AdminActionEntry[]
  auditNextBefore: number | null
  auditLoading: boolean
  auditError: string | null

  // Shared inline Ban Drawer (at most one card open at a time)
  banDrawer: BanDrawerState | null
}

export interface AdminViewActions {
  render: (explicitFocus?: string) => void
  submitSignIn: () => void
  doSignOut: () => void
  retryLoad: () => void
  switchTab: (next: TabId, focusTab?: boolean) => void
  loadActiveTab: (append: boolean, focusTarget?: string) => void
  refreshReports: () => void
  scheduleUserSearch: () => void
  clearSearchTimer: () => void
  loadUserHistory: (handle: string, append: boolean) => void
  cancelUserHistory: (clearState: boolean) => void
  openRoom: (roomKey: string) => void
  openUserHistory: (handle: string) => void
  openBanDrawer: (drawer: BanDrawerState) => void
  closeBanDrawer: (restoreFocus?: boolean) => void
  onHideMessage: (id: number) => void
  onUnhideMessage: (id: number) => void
  onDismissReports: (id: number) => void
  onConfirmBan: () => void
  onUnbanUser: (handle: string) => void
  onSetRole: (handle: string, nextRole: 'admin' | 'user') => void
}

export const BAN_DURATIONS: ReadonlyArray<{ label: string; hours: number | null }> = [
  { label: '1 h', hours: 1 },
  { label: '24 h', hours: 24 },
  { label: '7 d', hours: 168 },
  { label: 'Permanent', hours: null },
]

export function actionBadge(action: AdminActionEntry['action']): { label: string; cls: string } {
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

export function createInitialState(initialGate: Gate): AdminState {
  return {
    devNameInput: '',
    signingIn: false,
    gate: initialGate,
    activeTab: 'reports',
    notice: null,
    busyKeys: new Set<string>(),

    reportStatus: 'open',
    reportItems: [],
    reportNextBefore: null,
    reportLoading: false,
    reportError: null,

    userQuery: '',
    userFilter: 'all',
    usersList: [],
    usersNextBefore: null,
    usersLoading: false,
    usersError: null,
    inspectedHandle: null,
    inspectedMessages: [],
    inspectedNextBefore: null,
    inspectedLoading: false,

    roomInput: '',
    activeRoomKey: null,
    roomInputError: null,
    roomMessages: [],
    roomNextBefore: null,
    roomLoading: false,
    roomError: null,

    auditEntries: [],
    auditNextBefore: null,
    auditLoading: false,
    auditError: null,

    banDrawer: null,
  }
}

export function resetSessionData(state: AdminState): void {
  state.busyKeys.clear()
  state.activeTab = 'reports'
  state.reportStatus = 'open'
  state.reportLoading = false
  state.usersLoading = false
  state.roomLoading = false
  state.auditLoading = false
  state.reportItems = []
  state.reportNextBefore = null
  state.reportError = null
  state.userQuery = ''
  state.userFilter = 'all'
  state.usersList = []
  state.usersNextBefore = null
  state.usersError = null
  state.inspectedHandle = null
  state.inspectedMessages = []
  state.inspectedNextBefore = null
  state.inspectedLoading = false
  state.roomInput = ''
  state.activeRoomKey = null
  state.roomInputError = null
  state.roomMessages = []
  state.roomNextBefore = null
  state.roomError = null
  state.auditEntries = []
  state.auditNextBefore = null
  state.auditError = null
  state.banDrawer = null
  state.notice = null
}

export function canBanTarget(
  me: AdminMe,
  targetHandle: string,
  targetRole: EffectiveRole,
): boolean {
  if (me.handle && me.handle.toLowerCase() === targetHandle.toLowerCase()) return false
  if (targetRole === 'owner') return false
  if (targetRole === 'admin' && me.role !== 'owner') return false
  return true
}

export function canUnbanTarget(
  me: AdminMe,
  targetHandle: string,
  targetRole: EffectiveRole,
): boolean {
  if (me.handle && me.handle.toLowerCase() === targetHandle.toLowerCase()) return false
  if ((targetRole === 'owner' || targetRole === 'admin') && me.role !== 'owner') return false
  return true
}

export function canChangeRole(me: AdminMe, user: AdminUserSummary): boolean {
  if (me.role !== 'owner') return false
  if (me.handle && me.handle.toLowerCase() === user.handle.toLowerCase()) return false
  if (user.role === 'owner') return false
  return true
}
