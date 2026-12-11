import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADMIN_ACTIONS, adminBanSchema, adminRoleSchema } from './admin.ts'

test('adminBanSchema accepts permanent, timed, and reasoned bans and enforces boundaries', () => {
  assert.deepEqual(adminBanSchema.parse({}), {})
  assert.deepEqual(adminBanSchema.parse({ reason: '  spoilers  ', durationHours: 24 }), {
    reason: 'spoilers',
    durationHours: 24,
  })
  assert.deepEqual(adminBanSchema.parse({ reason: null, durationHours: null }), {
    reason: null,
    durationHours: null,
  })
  assert.deepEqual(adminBanSchema.parse({ reason: '', durationHours: 1 }), {
    reason: '',
    durationHours: 1,
  })
  assert.deepEqual(adminBanSchema.parse({ reason: '   ', durationHours: 87_600 }), {
    reason: '',
    durationHours: 87_600,
  })
  // 200 emoji = 200 code points (400 UTF-16 code units): accepted; 201 rejected.
  const maxEmoji = '😀'.repeat(200)
  assert.deepEqual(adminBanSchema.parse({ reason: maxEmoji }), { reason: maxEmoji })
  assert.equal(adminBanSchema.safeParse({ reason: '😀'.repeat(201) }).success, false)

  // Invalid durations, non-objects, extra keys, control/invisible-only/surrogate reasons.
  for (const bad of [
    null,
    'ban',
    [],
    { durationHours: 0 },
    { durationHours: -1 },
    { durationHours: 1.5 },
    { durationHours: 87_601 },
    { durationHours: Number.NaN },
    { durationHours: Number.POSITIVE_INFINITY },
    { durationHours: Number.NEGATIVE_INFINITY },
    { reason: 'x'.repeat(201) },
    { reason: 'bad\0nul' },
    { reason: '\uD800' },
    { reason: 'ok\uDC00' },
    { reason: '\u200B' },
    { reason: '  \u200B  ' },
    { reason: '\u2800' },
    { reason: '\u0007' },
    { extra: true },
  ])
    assert.equal(adminBanSchema.safeParse(bad).success, false, JSON.stringify(bad))
})

test('adminRoleSchema accepts admin or user only, and ADMIN_ACTIONS lists all 7 exact actions', () => {
  assert.deepEqual(adminRoleSchema.parse({ role: 'admin' }), { role: 'admin' })
  assert.deepEqual(adminRoleSchema.parse({ role: 'user' }), { role: 'user' })
  for (const bad of [null, {}, { role: 'owner' }, { role: '' }, { role: 'admin', extra: 1 }])
    assert.equal(adminRoleSchema.safeParse(bad).success, false, JSON.stringify(bad))
  assert.deepEqual(ADMIN_ACTIONS, [
    'hide_message',
    'unhide_message',
    'dismiss_reports',
    'ban_user',
    'unban_user',
    'grant_admin',
    'revoke_admin',
  ])
})
