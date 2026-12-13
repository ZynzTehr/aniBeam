import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { test } from 'node:test'
import { handleAniListProxy, resolveCatalogRequest } from '../../api/anilist.ts'
import { ERAS, FIRST_ERA, QUERIES } from '../features/anime/catalog.ts'

test('web/api contains only production serverless entrypoints (no *.test.ts files)', () => {
  const files = readdirSync(new URL('../../api/', import.meta.url))
  assert.deepEqual(files, ['anilist.ts'])
})

test('resolveCatalogRequest matches catalog.ts queries and variables across every allowlisted op and era', () => {
  assert.deepEqual(resolveCatalogRequest(new URLSearchParams('op=trending')), {
    query: QUERIES.trending,
    variables: {},
    ttlSeconds: 1800,
  })
  assert.deepEqual(resolveCatalogRequest(new URLSearchParams('op=firstVisit')), {
    query: QUERIES.firstVisit,
    variables: FIRST_ERA.variables,
    ttlSeconds: 1800,
  })

  for (const era of ERAS) {
    for (const op of ['era', 'pool', 'decadeWithPool', 'poolPage3'] as const) {
      assert.deepEqual(
        resolveCatalogRequest(new URLSearchParams(`op=${op}&era=${era.id}`)),
        { query: QUERIES[op], variables: era.variables, ttlSeconds: 21600 },
        `${op} for ${era.id} must match catalog.ts`,
      )
    }
  }

  assert.deepEqual(resolveCatalogRequest(new URLSearchParams('op=title&id=154587')), {
    query: QUERIES.title,
    variables: { id: 154587 },
    ttlSeconds: 21600,
  })

  // High-cardinality search/list and malformed params must be refused.
  for (const qs of [
    '',
    'op=search&q=frieren',
    'op=list&ids=1,2',
    'op=era&era=1950s',
    'op=pool',
    'op=title&id=0',
    'op=title&id=01',
    'op=title&id=abc',
    'op=title&id=1000000000',
  ]) {
    assert.equal(resolveCatalogRequest(new URLSearchParams(qs)), null, qs)
  }
})

test('handleAniListProxy sets CDN-Cache-Control on valid 200 catalog responses and rejects non-GET/invalid', async () => {
  const wrongMethod = await handleAniListProxy(
    new Request('https://anibeam.test/api/anilist?op=trending', { method: 'POST' }),
  )
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.get('cdn-cache-control'), 'no-store')

  const invalid = await handleAniListProxy(
    new Request('https://anibeam.test/api/anilist?op=search&q=bebop'),
  )
  assert.equal(invalid.status, 400)
  assert.equal(invalid.headers.get('cdn-cache-control'), 'no-store')

  const calls: Array<{ url: string; body: string }> = []
  const ok = await handleAniListProxy(
    new Request('https://anibeam.test/api/anilist?op=trending'),
    async (input, init) => {
      calls.push({ url: String(input), body: String(init?.body ?? '') })
      return new Response(JSON.stringify({ data: { Page: { media: [{ id: 1 }] } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-RateLimit-Remaining': '28' },
      })
    },
  )
  assert.equal(ok.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://graphql.anilist.co')
  assert.equal(
    ok.headers.get('cdn-cache-control'),
    'public, max-age=1800, stale-while-revalidate=86400',
  )
  assert.equal(ok.headers.get('x-ratelimit-remaining'), '28')
  assert.deepEqual(await ok.json(), { data: { Page: { media: [{ id: 1 }] } } })
})

test('handleAniListProxy never caches 429, GraphQL errors, or upstream failures and forwards rate headers', async () => {
  const limited = await handleAniListProxy(
    new Request('https://anibeam.test/api/anilist?op=title&id=1'),
    async () =>
      new Response(JSON.stringify({ data: null, errors: [{ message: 'Too Many Requests.' }] }), {
        status: 429,
        headers: { 'X-RateLimit-Reset': '1900000000', 'X-RateLimit-Remaining': '0' },
      }),
  )
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('cdn-cache-control'), 'no-store')
  assert.equal(limited.headers.get('cache-control'), 'no-store')
  assert.equal(limited.headers.get('x-ratelimit-reset'), '1900000000')

  const gqlErrOn200 = await handleAniListProxy(
    new Request('https://anibeam.test/api/anilist?op=title&id=1'),
    async () =>
      new Response(
        JSON.stringify({ data: null, errors: [{ message: 'Not Found.', status: 404 }] }),
        {
          status: 200,
        },
      ),
  )
  assert.equal(gqlErrOn200.status, 502)
  assert.equal(gqlErrOn200.headers.get('cdn-cache-control'), 'no-store')

  const down = await handleAniListProxy(
    new Request('https://anibeam.test/api/anilist?op=trending'),
    async () => {
      throw new TypeError('network down')
    },
  )
  assert.equal(down.status, 502)
  assert.equal(down.headers.get('cdn-cache-control'), 'no-store')
})
