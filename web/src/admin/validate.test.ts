import assert from 'node:assert/strict'
import { test } from 'node:test'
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

test('isValidRoomKey matches shared roomKeySchema boundaries (including 10-digit anime IDs)', () => {
  for (const good of [
    'anime:1:all',
    'anime:154587:ep:5',
    'anime:999999999:ep:99999',
    'anime:9999999999:all',
    'anime:9999999999:ep:99999',
  ])
    assert.equal(isValidRoomKey(good), true, good)
  for (const bad of [
    '',
    'anime:0:all',
    'anime:01:all',
    'anime:10000000000:all',
    'anime:1:ep:0',
    'anime:1:ep:05',
    'anime:1:ep:100000',
    'ANIME:1:all',
    'anime:1:all ',
    'anime:1:all\n',
    'manga:1:all',
  ])
    assert.equal(isValidRoomKey(bad), false, bad)
})

test('reasonLength counts code points and normalizeBanReason validates visible text and bounds', () => {
  assert.equal(reasonLength('😀'.repeat(200)), 200)
  assert.deepEqual(normalizeBanReason(''), { ok: true, reason: null })
  assert.deepEqual(normalizeBanReason('   '), { ok: true, reason: null })
  assert.deepEqual(normalizeBanReason('  Repeated spoilers  '), {
    ok: true,
    reason: 'Repeated spoilers',
  })
  assert.deepEqual(normalizeBanReason('😀'.repeat(200)), {
    ok: true,
    reason: '😀'.repeat(200),
  })

  const tooLong = normalizeBanReason('😀'.repeat(201))
  assert.deepEqual(tooLong, {
    ok: false,
    message: 'Keep the ban reason to 200 characters or fewer.',
  })

  for (const invisible of [
    '\u200B',
    '\u2800',
    '\u0007',
    'bad\0nul',
    'lone\uD800high',
    'lone\uDC00low',
  ]) {
    assert.deepEqual(
      normalizeBanReason(invisible),
      { ok: false, message: 'Reason must include visible text.' },
      JSON.stringify(invisible),
    )
  }
})

test('formatAge, formatBanRemaining, formatClock, and formatShortDate handle normal and edge inputs', () => {
  const now = Date.parse('2026-12-10T20:00:00Z')
  assert.equal(formatAge('not-a-date', now), '')
  assert.equal(formatAge('2026-12-10T20:05:00Z', now), 'now')
  assert.equal(formatAge('2026-12-10T19:59:40Z', now), 'now')
  assert.equal(formatAge('2026-12-10T19:45:00Z', now), '15 min ago')
  assert.equal(formatAge('2026-12-10T17:00:00Z', now), '3 h ago')
  assert.match(formatAge('2026-12-08T17:00:00Z', now), /^[A-Z][a-z]{2} \d{1,2}$/)

  assert.equal(formatBanRemaining(null, now), 'Permanent')
  assert.equal(formatBanRemaining('bad-iso', now), 'Timed')
  assert.equal(formatBanRemaining('2026-12-10T20:00:00Z', now), 'Expired')
  assert.equal(formatBanRemaining('2026-12-10T19:59:00Z', now), 'Expired')
  assert.equal(formatBanRemaining('2026-12-10T20:00:10Z', now), '1 min left')
  assert.equal(formatBanRemaining('2026-12-10T20:30:00Z', now), '30 min left')
  assert.equal(formatBanRemaining('2026-12-11T20:00:00Z', now), '24 h left')
  assert.equal(formatBanRemaining('2026-12-12T20:00:00Z', now), '48 h left')
  assert.equal(formatBanRemaining('2026-12-12T21:00:00Z', now), '3 d left')
  assert.equal(formatBanRemaining('2026-12-17T20:00:00Z', now), '7 d left')

  assert.equal(formatClock('bad-iso'), '')
  assert.match(formatClock('2026-12-10T20:15:30Z'), /^[A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(formatShortDate('bad-iso'), '')
  assert.match(formatShortDate('2026-12-10T20:15:30Z'), /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/)
})

test('describeAction covers all 7 audit actions, singular/plural counts, and unknown fallback', () => {
  const base = {
    id: 1,
    actorHandle: 'boss',
    targetHandle: 'aki',
    targetMessageId: 42,
    roomKey: 'anime:154587:ep:5',
    reason: null,
    meta: null,
    createdAt: '2026-12-10T20:00:00Z',
  }

  assert.equal(
    describeAction({ ...base, action: 'hide_message', meta: { dismissedReports: 2 } }),
    'Hid message #42 by @aki in anime:154587:ep:5 (cleared 2 reports)',
  )
  assert.equal(
    describeAction({
      ...base,
      action: 'hide_message',
      meta: { alreadyHidden: true, dismissedReports: 1 },
    }),
    'Confirmed auto-hidden message #42 by @aki in anime:154587:ep:5 (cleared 1 report)',
  )
  assert.equal(
    describeAction({ ...base, action: 'unhide_message', meta: { dismissedReports: 1 } }),
    'Restored message #42 by @aki in anime:154587:ep:5 (cleared 1 report)',
  )
  assert.equal(
    describeAction({ ...base, action: 'unhide_message', meta: { dismissedReports: 0 } }),
    'Restored message #42 by @aki in anime:154587:ep:5',
  )
  assert.equal(
    describeAction({ ...base, action: 'dismiss_reports', meta: { dismissedReports: 3 } }),
    'Dismissed 3 reports on message #42 by @aki in anime:154587:ep:5',
  )
  assert.equal(
    describeAction({ ...base, action: 'dismiss_reports', meta: { dismissedReports: 1 } }),
    'Dismissed 1 report on message #42 by @aki in anime:154587:ep:5',
  )
  assert.equal(
    describeAction({
      ...base,
      targetHandle: null,
      targetMessageId: null,
      roomKey: null,
      action: 'dismiss_reports',
      meta: { dismissedReports: 0 },
    }),
    'Dismissed open reports on a message by user',
  )
  assert.equal(
    describeAction({
      ...base,
      action: 'ban_user',
      reason: 'Untagged spoilers',
      meta: { durationHours: 24 },
    }),
    'Banned @aki for 24 h: "Untagged spoilers"',
  )
  assert.equal(
    describeAction({
      ...base,
      action: 'ban_user',
      meta: { durationHours: 168 },
    }),
    'Banned @aki for 7 d',
  )
  assert.equal(
    describeAction({
      ...base,
      action: 'ban_user',
      reason: 'Severe abuse',
      meta: { durationHours: null },
    }),
    'Banned @aki permanently: "Severe abuse"',
  )
  assert.equal(describeAction({ ...base, action: 'unban_user' }), 'Unbanned @aki')
  assert.equal(describeAction({ ...base, action: 'grant_admin' }), 'Promoted @aki to admin')
  assert.equal(describeAction({ ...base, action: 'revoke_admin' }), 'Revoked admin from @aki')
  assert.equal(
    describeAction({
      ...base,
      action: 'future_action' as 'unban_user',
    }),
    'future_action on @aki',
  )
})

test('adminErrorText maps every server and network code to plain English without leaking raw codes', () => {
  assert.match(adminErrorText('sign-in-required'), /sign-in expired/i)
  assert.match(adminErrorText('bad-token'), /sign-in expired/i)
  assert.match(adminErrorText('token-expired'), /sign-in expired/i)
  assert.match(adminErrorText('forbidden'), /permission/i)
  assert.match(adminErrorText('not-found'), /could not be found/i)
  assert.match(adminErrorText('invalid'), /Check that input/i)
  assert.match(adminErrorText('rate-limited', 12_200), /13 s/)
  assert.match(adminErrorText('rate-limited', 0), /1 s/)
  assert.match(adminErrorText('rate-limited'), /5 s/)
  assert.match(adminErrorText('offline'), /offline/i)
  assert.match(adminErrorText('unreachable'), /reach the chat server/i)
  assert.match(adminErrorText('server-error'), /hit a problem/i)
  assert.doesNotMatch(adminErrorText('unknown-code'), /unknown-code/)
})
