import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AdminMe, AdminUserSummary } from './api.ts'
import {
  actionBadge,
  canBanTarget,
  canChangeRole,
  canUnbanTarget,
  createInitialState,
  resetSessionData,
} from './state.ts'

const ownerMe: AdminMe = {
  handle: 'Boss',
  role: 'owner',
  stats: { openReports: 0, hiddenMessages: 0, activeBans: 0, admins: 2 },
}

const adminMe: AdminMe = {
  handle: 'ModA',
  role: 'admin',
  stats: { openReports: 0, hiddenMessages: 0, activeBans: 0, admins: 2 },
}

const userOf = (handle: string, role: AdminUserSummary['role']): AdminUserSummary => ({
  id: 1,
  handle,
  role,
  createdAt: '2026-01-01T00:00:00.000Z',
  banned: false,
  bannedAt: null,
  bannedUntil: null,
  bannedReason: null,
  messageCount: 0,
  openReportCount: 0,
})

test('admin permission predicates enforce role hierarchy and self-protection case-insensitively', () => {
  // Nobody can ban themselves or an owner.
  assert.equal(canBanTarget(ownerMe, 'boss', 'owner'), false)
  assert.equal(canBanTarget(ownerMe, 'otherOwner', 'owner'), false)
  assert.equal(canBanTarget(adminMe, 'moda', 'admin'), false)
  assert.equal(canBanTarget(adminMe, 'otherOwner', 'owner'), false)

  // Only owner can ban/unban another admin; both owner and admin can ban/unban regular users.
  assert.equal(canBanTarget(adminMe, 'otherAdmin', 'admin'), false)
  assert.equal(canBanTarget(ownerMe, 'otherAdmin', 'admin'), true)
  assert.equal(canBanTarget(adminMe, 'aki', 'user'), true)

  assert.equal(canUnbanTarget(adminMe, 'otherAdmin', 'admin'), false)
  assert.equal(canUnbanTarget(ownerMe, 'otherAdmin', 'admin'), true)
  assert.equal(canUnbanTarget(adminMe, 'aki', 'user'), true)
  assert.equal(canUnbanTarget(ownerMe, 'BOSS', 'owner'), false)

  // Only owner can promote/demote non-owner other users.
  assert.equal(canChangeRole(adminMe, userOf('aki', 'user')), false)
  assert.equal(canChangeRole(ownerMe, userOf('aki', 'user')), true)
  assert.equal(canChangeRole(ownerMe, userOf('otherAdmin', 'admin')), true)
  assert.equal(canChangeRole(ownerMe, userOf('boss', 'owner')), false)
  assert.equal(canChangeRole(ownerMe, userOf('otherOwner', 'owner')), false)
})

test('resetSessionData clears all tabs, drawers, notices, and busy keys', () => {
  const state = createInitialState({ kind: 'ready', me: ownerMe })
  state.activeTab = 'rooms'
  state.reportStatus = 'resolved'
  state.userQuery = 'aki'
  state.userFilter = 'banned'
  state.activeRoomKey = 'anime:1:all'
  state.roomInput = 'anime:1:all'
  state.roomInputError = 'bad'
  state.inspectedHandle = 'aki'
  state.busyKeys.add('msg:1')
  state.notice = { text: 'ok', error: false }
  state.banDrawer = {
    key: 'user:aki',
    handle: 'aki',
    reason: 'spam',
    durationHours: 24,
    error: null,
    openerKey: 'user-ban:aki',
  }

  resetSessionData(state)

  assert.equal(state.activeTab, 'reports')
  assert.equal(state.reportStatus, 'open')
  assert.equal(state.userQuery, '')
  assert.equal(state.userFilter, 'all')
  assert.equal(state.activeRoomKey, null)
  assert.equal(state.roomInput, '')
  assert.equal(state.roomInputError, null)
  assert.equal(state.inspectedHandle, null)
  assert.equal(state.busyKeys.size, 0)
  assert.equal(state.notice, null)
  assert.equal(state.banDrawer, null)
})

test('actionBadge maps known moderation actions and falls back gracefully', () => {
  assert.equal(actionBadge('hide_message').label, 'HIDE MSG')
  assert.equal(actionBadge('ban_user').cls, 'ab-adm-badge ab-adm-badge-danger')
  assert.equal(actionBadge('grant_admin').label, 'GRANT ADMIN')
  assert.equal(
    actionBadge('custom_action' as Parameters<typeof actionBadge>[0]).label,
    'CUSTOM_ACTION',
  )
})
