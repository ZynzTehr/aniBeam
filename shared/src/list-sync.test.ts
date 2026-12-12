import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ANIME_ID_KEY,
  LIST_STATUSES,
  LIST_SYNC_MAX_BATCH,
  LIST_SYNC_MAX_ROWS,
  listEntrySchema,
  listSyncPayloadSchema,
} from './list-sync.ts'

test('listEntrySchema accepts valid active and deleted entries at exact bounds', () => {
  assert.deepEqual(LIST_STATUSES, ['SAVED', 'WANT'])
  assert.equal(LIST_SYNC_MAX_BATCH, 500)
  assert.equal(LIST_SYNC_MAX_ROWS, 4000)

  for (const valid of [
    { status: 'SAVED', favorite: false, updatedAt: 0 },
    { status: 'WANT', favorite: true, updatedAt: Number.MAX_SAFE_INTEGER },
    { status: 'SAVED', favorite: false, updatedAt: 1700000000000, deleted: true },
    { status: 'WANT', favorite: true, updatedAt: 42, deleted: true },
  ]) {
    const res = listEntrySchema.safeParse(valid)
    assert.equal(res.success, true, `expected valid: ${JSON.stringify(valid)}`)
    assert.deepEqual(res.data, valid)
  }
})

test('listEntrySchema rejects invalid status, favorite, updatedAt, deleted, or extra keys', () => {
  for (const bad of [
    null,
    undefined,
    [],
    {},
    { favorite: false, updatedAt: 1 },
    { status: 'SAVED', updatedAt: 1 },
    { status: 'SAVED', favorite: false },
    { status: 'COMPLETED', favorite: false, updatedAt: 1 },
    { status: 'saved', favorite: false, updatedAt: 1 },
    { status: 'SAVED', favorite: 'true', updatedAt: 1 },
    { status: 'SAVED', favorite: false, updatedAt: -1 },
    { status: 'SAVED', favorite: false, updatedAt: 1.5 },
    { status: 'SAVED', favorite: false, updatedAt: Number.MAX_SAFE_INTEGER + 1 },
    { status: 'SAVED', favorite: false, updatedAt: Number.NaN },
    { status: 'SAVED', favorite: false, updatedAt: Number.POSITIVE_INFINITY },
    { status: 'SAVED', favorite: false, updatedAt: 1, deleted: false },
    { status: 'SAVED', favorite: false, updatedAt: 1, deleted: null },
    { status: 'SAVED', favorite: false, updatedAt: 1, extra: 'nope' },
  ]) {
    assert.equal(listEntrySchema.safeParse(bad).success, false, `expected invalid: ${String(bad)}`)
  }
})

test('listSyncPayloadSchema enforces anime ID keys, batch size 1..500, and strict shape', () => {
  assert.equal(ANIME_ID_KEY.test('1'), true)
  assert.equal(ANIME_ID_KEY.test('999999999'), true)
  for (const badKey of ['', '0', '01', '1000000000', '-1', '1.5', '154587 ', 'abc', '__proto__']) {
    assert.equal(ANIME_ID_KEY.test(badKey), false, `expected invalid key: ${badKey}`)
  }

  // Single valid item
  const single = {
    items: { '154587': { status: 'SAVED' as const, favorite: true, updatedAt: 100 } },
  }
  const singleRes = listSyncPayloadSchema.safeParse(single)
  assert.equal(singleRes.success, true)
  assert.deepEqual(singleRes.data, single)

  // Null-prototype plain record is also accepted.
  const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
    '42': { status: 'WANT', favorite: false, updatedAt: 10 },
  })
  assert.equal(listSyncPayloadSchema.safeParse({ items: nullProto }).success, true)

  // Exact max batch (500) accepted; 501 rejected; empty {} rejected.
  const exact500: Record<string, { status: 'SAVED'; favorite: boolean; updatedAt: number }> = {}
  for (let i = 1; i <= 500; i++)
    exact500[String(i)] = { status: 'SAVED', favorite: false, updatedAt: i }
  assert.equal(listSyncPayloadSchema.safeParse({ items: exact500 }).success, true)

  const over500 = { ...exact500, '501': { status: 'SAVED', favorite: false, updatedAt: 501 } }
  assert.equal(listSyncPayloadSchema.safeParse({ items: over500 }).success, false)
  assert.equal(listSyncPayloadSchema.safeParse({ items: {} }).success, false)

  // Rejects bad keys, prototype keys parsed via JSON, multi-key batches where a later entry is
  // invalid, non-plain objects (Date), extra top-level fields, and non-objects.
  const withProto = JSON.parse(
    '{"items":{"__proto__":{"status":"SAVED","favorite":false,"updatedAt":1}}}',
  )
  const multiWithProto = JSON.parse(
    '{"items":{"1":{"status":"SAVED","favorite":false,"updatedAt":1},"__proto__":{"status":"SAVED","favorite":false,"updatedAt":1}}}',
  )
  const dateWithProp = Object.assign(new Date(), {
    '1': { status: 'SAVED', favorite: false, updatedAt: 1 },
  })
  for (const bad of [
    null,
    {},
    { items: [] },
    { items: null },
    { items: dateWithProp },
    { items: { '0': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
    { items: { '01': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
    { items: { '1000000000': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
    { items: { constructor: { status: 'SAVED', favorite: false, updatedAt: 1 } } },
    withProto,
    multiWithProto,
    {
      items: {
        '1': { status: 'SAVED', favorite: false, updatedAt: 1 },
        '2': { status: 'DROPPED', favorite: false, updatedAt: 2 },
      },
    },
    {
      items: {
        '1': { status: 'SAVED', favorite: false, updatedAt: 1 },
        '01': { status: 'SAVED', favorite: false, updatedAt: 2 },
      },
    },
    { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } }, extra: 1 },
  ]) {
    assert.equal(
      listSyncPayloadSchema.safeParse(bad).success,
      false,
      `expected invalid payload: ${JSON.stringify(bad)}`,
    )
  }
})
