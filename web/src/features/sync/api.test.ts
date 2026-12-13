import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { List } from '../list/store.ts'
import { fetchList, pushList } from './api.ts'

const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

test('fetchList sends Bearer token + AbortSignal, parses valid entries, and drops malformed server entries safely', async () => {
  const controller = new AbortController()
  const seen: Array<{ url: string; auth: string | null; method: string; signal: unknown }> = []
  const fakeFetch: typeof fetch = async (input, init) => {
    seen.push({
      url: String(input),
      auth: new Headers(init?.headers).get('authorization'),
      method: init?.method ?? 'GET',
      signal: init?.signal,
    })
    return jsonRes({
      items: {
        '154587': { status: 'SAVED', favorite: true, updatedAt: 1797000000000 },
        '21': { status: 'WANT', favorite: false, updatedAt: 5000, deleted: true },
        '0': { status: 'SAVED', favorite: false, updatedAt: 1 }, // invalid id dropped
        '99': { status: 'DROPPED', favorite: false, updatedAt: 1 }, // invalid status dropped
      },
    })
  }

  const res = await fetchList('https://chat.test', 'tok-123', {
    fetch: fakeFetch,
    online: () => true,
    signal: controller.signal,
  })
  assert.deepEqual(seen, [
    {
      url: 'https://chat.test/me/list',
      auth: 'Bearer tok-123',
      method: 'GET',
      signal: controller.signal,
    },
  ])
  assert.deepEqual(res, {
    ok: true,
    items: {
      '154587': { status: 'SAVED', favorite: true, updatedAt: 1797000000000 },
      '21': { status: 'WANT', favorite: false, updatedAt: 5000, deleted: true },
    },
  })
})

test('fetchList classifies 401 variants, 429 Retry-After variants, 413/415, 500, malformed 200, offline, and unreachable', async () => {
  assert.deepEqual(
    await fetchList('https://chat.test', 'bad', {
      fetch: async () => jsonRes({ error: 'bad-token' }, 401),
      online: () => true,
    }),
    { ok: false, error: 'bad-token' },
  )

  assert.deepEqual(
    await fetchList('https://chat.test', 'none', {
      fetch: async () => jsonRes({ error: 'sign-in-required' }, 401),
      online: () => true,
    }),
    { ok: false, error: 'sign-in-required' },
  )

  assert.deepEqual(
    await fetchList('https://chat.test', 'ok', {
      fetch: async () =>
        jsonRes({ error: 'rate-limited', retryAfterMs: 12_500 }, 429, { 'retry-after': '13' }),
      online: () => true,
    }),
    { ok: false, error: 'rate-limited', retryAfterMs: 12_500 },
  )

  // Sub-1s retryAfterMs clamps to 1,000ms.
  assert.deepEqual(
    await fetchList('https://chat.test', 'ok', {
      fetch: async () => jsonRes({ error: 'rate-limited', retryAfterMs: 250 }, 429),
      online: () => true,
    }),
    { ok: false, error: 'rate-limited', retryAfterMs: 1_000 },
  )

  assert.deepEqual(
    await fetchList('https://chat.test', 'ok', {
      fetch: async () => jsonRes({ error: 'rate-limited' }, 429, { 'retry-after': '7' }),
      online: () => true,
    }),
    { ok: false, error: 'rate-limited', retryAfterMs: 7_000 },
  )

  // Missing or non-numeric Retry-After omits retryAfterMs cleanly.
  assert.deepEqual(
    await fetchList('https://chat.test', 'ok', {
      fetch: async () => jsonRes({ error: 'rate-limited' }, 429, { 'retry-after': 'not-a-num' }),
      online: () => true,
    }),
    { ok: false, error: 'rate-limited' },
  )

  for (const status of [400, 413, 415]) {
    assert.deepEqual(
      await fetchList('https://chat.test', 'ok', {
        fetch: async () => jsonRes({ error: 'invalid' }, status),
        online: () => true,
      }),
      { ok: false, error: 'invalid' },
    )
  }

  assert.deepEqual(
    await fetchList('https://chat.test', 'ok', {
      fetch: async () => jsonRes({ error: 'server-error' }, 500),
      online: () => true,
    }),
    { ok: false, error: 'server-error' },
  )

  assert.deepEqual(
    await fetchList('https://chat.test', 'ok', {
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
      online: () => false,
    }),
    { ok: false, error: 'offline' },
  )

  assert.deepEqual(
    await fetchList('https://chat.test', 'ok', {
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
      online: () => true,
    }),
    { ok: false, error: 'unreachable' },
  )

  // Malformed 200 HTML, array items, null items, or missing items must fail as server-error.
  for (const res of [
    new Response('<html>502</html>', { status: 200 }),
    jsonRes({ items: [] }, 200),
    jsonRes({ items: null }, 200),
    jsonRes({ ok: true }, 200),
  ]) {
    assert.deepEqual(
      await fetchList('https://chat.test', 'ok', { fetch: async () => res, online: () => true }),
      { ok: false, error: 'server-error' },
    )
  }
})

test('pushList verifies request contract, chunks >500 items under 50 KB, merges server winners, and reports committed batches on partial failure', async () => {
  const empty = await pushList(
    'https://chat.test',
    'tok',
    {},
    {
      fetch: async () => {
        throw new Error('should not fetch empty push')
      },
      online: () => true,
    },
  )
  assert.deepEqual(empty, { ok: true, items: {} })

  const items: List = {}
  for (let i = 1; i <= 1100; i++) {
    items[String(i)] = {
      status: i % 2 === 0 ? 'SAVED' : 'WANT',
      favorite: i % 3 === 0,
      updatedAt: 1000 + i,
    }
  }

  const controller = new AbortController()
  const batchSizes: number[] = []
  const batchBytes: number[] = []
  const reqMeta: Array<{
    url: string
    method: string
    auth: string | null
    ct: string | null
    signal: unknown
  }> = []
  const fakeFetch: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    reqMeta.push({
      url: String(input),
      method: init?.method ?? 'GET',
      auth: headers.get('authorization'),
      ct: headers.get('content-type'),
      signal: init?.signal,
    })
    const raw = String(init?.body ?? '')
    batchBytes.push(Buffer.byteLength(raw))
    const parsed = JSON.parse(raw) as { items: List }
    batchSizes.push(Object.keys(parsed.items).length)
    // Simulate server winning with newer timestamp on item '1' and tombstone on item '2'.
    const reply: List = { ...parsed.items }
    if (reply['1']) reply['1'] = { status: 'SAVED', favorite: true, updatedAt: 99_999 }
    if (reply['2'])
      reply['2'] = { status: 'SAVED', favorite: false, updatedAt: 99_999, deleted: true }
    return jsonRes({ items: reply })
  }

  const res = await pushList('https://chat.test', 'tok-xyz', items, {
    fetch: fakeFetch,
    online: () => true,
    signal: controller.signal,
  })
  assert.equal(res.ok, true)
  assert.ok(batchSizes.length >= 3, `expected >=3 batches, got ${batchSizes.length}`)
  assert.ok(batchSizes.every((n) => n >= 1 && n <= 500))
  assert.ok(batchBytes.every((b) => b <= 50_000))
  for (const m of reqMeta) {
    assert.deepEqual(m, {
      url: 'https://chat.test/me/list/sync',
      method: 'POST',
      auth: 'Bearer tok-xyz',
      ct: 'application/json',
      signal: controller.signal,
    })
  }
  if (res.ok) {
    assert.equal(Object.keys(res.items).length, 1100)
    assert.deepEqual(res.items['1'], { status: 'SAVED', favorite: true, updatedAt: 99_999 })
    assert.deepEqual(res.items['2'], {
      status: 'SAVED',
      favorite: false,
      updatedAt: 99_999,
      deleted: true,
    })
  }

  // Batch 1 succeeds, batch 2 fails with 429 -> returns ok: false WITH committed batch 1 winners and stops.
  let partialCalls = 0
  const partialRes = await pushList('https://chat.test', 'tok', items, {
    fetch: async (_input, init) => {
      partialCalls++
      if (partialCalls === 1) {
        const parsed = JSON.parse(String(init?.body)) as { items: List }
        return jsonRes({ items: parsed.items })
      }
      return jsonRes({ error: 'rate-limited', retryAfterMs: 4_000 }, 429)
    },
    online: () => true,
  })
  assert.equal(partialCalls, 2)
  assert.equal(partialRes.ok, false)
  if (!partialRes.ok) {
    assert.equal(partialRes.error, 'rate-limited')
    assert.equal(partialRes.retryAfterMs, 4_000)
    assert.ok(partialRes.committed && Object.keys(partialRes.committed).length === 500)
  }

  // Batch 1 succeeds, batch 2 throws network error -> returns committed batch 1 items alongside unreachable/offline.
  for (const [isOnline, expectedErr] of [
    [true, 'unreachable'],
    [false, 'offline'],
  ] as const) {
    let calls = 0
    const resErr = await pushList('https://chat.test', 'tok', items, {
      fetch: async (_input, init) => {
        calls++
        if (calls === 1) {
          const parsed = JSON.parse(String(init?.body)) as { items: List }
          return jsonRes({ items: parsed.items })
        }
        throw new TypeError('network down')
      },
      online: () => isOnline,
    })
    assert.equal(calls, 2)
    assert.equal(resErr.ok, false)
    if (!resErr.ok) {
      assert.equal(resErr.error, expectedErr)
      assert.ok(resErr.committed && Object.keys(resErr.committed).length === 500)
    }
  }

  // Batch 1 succeeds, batch 2 returns malformed 200 JSON -> returns committed batch 1 items alongside server-error.
  let bad200Calls = 0
  const bad200Res = await pushList('https://chat.test', 'tok', items, {
    fetch: async (_input, init) => {
      bad200Calls++
      if (bad200Calls === 1) {
        const parsed = JSON.parse(String(init?.body)) as { items: List }
        return jsonRes({ items: parsed.items })
      }
      return jsonRes({ ok: true }, 200)
    },
    online: () => true,
  })
  assert.equal(bad200Calls, 2)
  assert.equal(bad200Res.ok, false)
  if (!bad200Res.ok) {
    assert.equal(bad200Res.error, 'server-error')
    assert.ok(bad200Res.committed && Object.keys(bad200Res.committed).length === 500)
  }

  // Error classifications on pushList (400 invalid, 400 list-cap-exceeded, 401, 500, malformed 200, offline, unreachable).
  const one: List = { '1': { status: 'SAVED', favorite: false, updatedAt: 100 } }
  assert.deepEqual(
    await pushList('https://chat.test', 'tok', one, {
      fetch: async () => jsonRes({ error: 'invalid' }, 400),
      online: () => true,
    }),
    { ok: false, error: 'invalid' },
  )
  assert.deepEqual(
    await pushList('https://chat.test', 'tok', one, {
      fetch: async () => jsonRes({ error: 'list-cap-exceeded' }, 400),
      online: () => true,
    }),
    { ok: false, error: 'list-cap-exceeded' },
  )
  assert.deepEqual(
    await pushList('https://chat.test', 'tok', one, {
      fetch: async () => jsonRes({ error: 'bad-token' }, 401),
      online: () => true,
    }),
    { ok: false, error: 'bad-token' },
  )
  assert.deepEqual(
    await pushList('https://chat.test', 'tok', one, {
      fetch: async () => jsonRes({ error: 'server-error' }, 500),
      online: () => true,
    }),
    { ok: false, error: 'server-error' },
  )
  assert.deepEqual(
    await pushList('https://chat.test', 'tok', one, {
      fetch: async () => jsonRes({ ok: true }, 200),
      online: () => true,
    }),
    { ok: false, error: 'server-error' },
  )
  assert.deepEqual(
    await pushList('https://chat.test', 'tok', one, {
      fetch: async () => {
        throw new TypeError('offline')
      },
      online: () => false,
    }),
    { ok: false, error: 'offline' },
  )
  assert.deepEqual(
    await pushList('https://chat.test', 'tok', one, {
      fetch: async () => {
        throw new TypeError('network')
      },
      online: () => true,
    }),
    { ok: false, error: 'unreachable' },
  )
})
