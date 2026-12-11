import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  describeAction,
  formatAge,
  formatBanRemaining,
  isValidRoomKey,
  normalizeBanReason,
  reasonLength,
} from './validate.ts'

test('isValidRoomKey matches server roomKeySchema rules exactly', () => {
  for (const good of ['anime:1:all', 'anime:154587:ep:5', 'anime:999999999:ep:99999'])
    assert.equal(isValidRoomKey(good), true, good)
  for (const bad of [
    '',
    'anime:0:all',
    'anime:01:all',
    'anime:1:ep:0',
    'anime:1:ep:05',
    'anime:1:ep:100000',
    'ANIME:1:all',
    'anime:1:all ',
    'manga:1:all',
  ])
    assert.equal(isValidRoomKey(bad), false, bad)
})

test('reasonLength counts code points and normalizeBanReason trims or rejects invisible/overlong reasons', () => {
  assert.equal(reasonLength('😀'.repeat(200)), 200)
  assert.deepEqual(normalizeBanReason('  Repeated spoilers  '), {
    ok: true,
    reason: 'Repeated spoilers',
  })
  assert.deepEqual(normalizeBanReason('   '), { ok: true, reason: null })
  assert.equal(normalizeBanReason('😀'.repeat(201)).ok, false)
  assert.equal(normalizeBanReason('\u200B').ok, false)
  assert.equal(normalizeBanReason('bad\0nul').ok, false)
})

test('formatAge, formatBanRemaining, and describeAction format plain English labels', () => {
  const now = Date.parse('2026-12-10T20:00:00Z')
  assert.equal(formatAge('2026-12-10T19:59:40Z', now), 'now')
  assert.equal(formatAge('2026-12-10T19:45:00Z', now), '15 min ago')
  assert.equal(formatAge('2026-12-10T17:00:00Z', now), '3 h ago')
  assert.equal(formatBanRemaining(null, now), 'Permanent')
  assert.equal(formatBanRemaining('2026-12-10T20:30:00Z', now), '30 min left')
  assert.equal(formatBanRemaining('2026-12-11T20:00:00Z', now), '24 h left')
  assert.equal(formatBanRemaining('2026-12-17T20:00:00Z', now), '7 d left')

  assert.equal(
    describeAction({
      id: 1,
      actorHandle: 'boss',
      action: 'ban_user',
      targetHandle: 'aki',
      targetMessageId: null,
      roomKey: null,
      reason: 'Untagged spoilers',
      meta: { durationHours: 24, bannedUntil: '2026-12-11T20:00:00Z' },
      createdAt: '2026-12-10T20:00:00Z',
    }),
    'Banned @aki for 24 h: "Untagged spoilers"',
  )
  assert.equal(
    describeAction({
      id: 2,
      actorHandle: null,
      action: 'hide_message',
      targetHandle: 'aki',
      targetMessageId: 42,
      roomKey: 'anime:154587:ep:5',
      reason: null,
      meta: { dismissedReports: 2 },
      createdAt: '2026-12-10T20:00:00Z',
    }),
    'Hid message #42 by @aki in anime:154587:ep:5 (cleared 2 reports)',
  )
})
