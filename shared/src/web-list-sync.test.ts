import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listSyncPayloadSchema } from './list-sync.ts'

// Parity check: shared listSyncPayloadSchema and web's store.ts parse() must agree on every
// anime ID key and entry shape so the server never rejects a valid browser list entry and never
// stores one that web's parse() would drop. Loaded dynamically so shared's Node-only tsconfig
// does not pull DOM globals from store.ts.
test('shared listSyncPayloadSchema agrees with web store.ts parse() on valid and invalid entries', async () => {
  const storeUrl = new URL('../../web/src/features/list/store.ts', import.meta.url).href
  const { parse } = (await import(storeUrl)) as {
    parse: (raw: string | null) => Record<string, unknown>
  }

  const cases: Array<[string, Record<string, unknown>, boolean]> = [
    ['valid saved', { '1': { status: 'SAVED', favorite: false, updatedAt: 0 } }, true],
    [
      'valid want favorite',
      { '999999999': { status: 'WANT', favorite: true, updatedAt: 1700000000000 } },
      true,
    ],
    [
      'valid tombstone',
      {
        '154587': {
          status: 'SAVED',
          favorite: false,
          updatedAt: Number.MAX_SAFE_INTEGER,
          deleted: true,
        },
      },
      true,
    ],
    ['zero id', { '0': { status: 'SAVED', favorite: false, updatedAt: 1 } }, false],
    ['leading zero id', { '01': { status: 'SAVED', favorite: false, updatedAt: 1 } }, false],
    ['10-digit id', { '1000000000': { status: 'SAVED', favorite: false, updatedAt: 1 } }, false],
    ['bad status', { '1': { status: 'DROPPED', favorite: false, updatedAt: 1 } }, false],
    ['bad favorite', { '1': { status: 'SAVED', favorite: 1, updatedAt: 1 } }, false],
    ['negative updatedAt', { '1': { status: 'SAVED', favorite: false, updatedAt: -1 } }, false],
    ['fractional updatedAt', { '1': { status: 'SAVED', favorite: false, updatedAt: 1.25 } }, false],
    [
      'over MAX_SAFE_INTEGER',
      { '1': { status: 'SAVED', favorite: false, updatedAt: Number.MAX_SAFE_INTEGER + 1 } },
      false,
    ],
    [
      'deleted false',
      { '1': { status: 'SAVED', favorite: false, updatedAt: 1, deleted: false } },
      false,
    ],
  ]

  for (const [label, items, expected] of cases) {
    const sharedRes = listSyncPayloadSchema.safeParse({ items })
    const webParsed = parse(JSON.stringify(items))
    const webOk = Object.keys(webParsed).length === Object.keys(items).length
    assert.equal(sharedRes.success, expected, `shared disagreed on ${label}`)
    assert.equal(webOk, expected, `web parse() disagreed on ${label}`)
    if (expected) assert.deepEqual(webParsed, items, `web parse() changed valid entry for ${label}`)
  }

  // Multi-key batch with one valid and one invalid entry: shared rejects whole batch, web drops bad entry.
  const mixed = {
    '1': { status: 'SAVED', favorite: false, updatedAt: 10 },
    '2': { status: 'DROPPED', favorite: false, updatedAt: 20 },
  }
  assert.equal(listSyncPayloadSchema.safeParse({ items: mixed }).success, false)
  assert.deepEqual(parse(JSON.stringify(mixed)), {
    '1': { status: 'SAVED', favorite: false, updatedAt: 10 },
  })
})
