import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HANDLE } from './handle.ts'
import { askMe } from './me.ts'

const ADDRESS = 'http://127.0.0.1:3001'

/** A stand-in fetch that answers each request with `status` and `body`, noting what was asked. */
function server(status: number, body: unknown) {
  const asked: { url: string; init: RequestInit | undefined }[] = []
  const fetcher = (async (url: string, init?: RequestInit) => {
    asked.push({ url, init })
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return { asked, fetcher }
}

test('GET /me sends the token in the Authorization header alone, and gives the account', async () => {
  const { asked, fetcher } = server(200, { handle: null, banned: false })
  assert.deepEqual(await askMe(ADDRESS, 'dev:rei', undefined, fetcher), {
    handle: null,
    banned: false,
  })
  assert.deepEqual(asked, [
    { url: `${ADDRESS}/me`, init: { headers: { authorization: 'Bearer dev:rei' } } },
  ])
})

test('POST /me/handle sends { handle } alone, and gives the account with it', async () => {
  const { asked, fetcher } = server(201, { handle: 'rei', banned: false })
  assert.deepEqual(await askMe(ADDRESS, 'dev:rei', 'rei', fetcher), {
    handle: 'rei',
    banned: false,
  })
  assert.deepEqual(asked, [
    {
      url: `${ADDRESS}/me/handle`,
      init: {
        method: 'POST',
        headers: { authorization: 'Bearer dev:rei', 'content-type': 'application/json' },
        body: '{"handle":"rei"}',
      },
    },
  ])
})

test('a refusal comes back by its code, with a limit’s wait; no answer, or one of another shape, is unreachable; signed out asks nothing', async () => {
  const refusals = [
    [409, { error: 'handle-taken' }, { error: 'handle-taken' }],
    [400, { error: 'handle-blocked' }, { error: 'handle-blocked' }],
    [400, { error: 'invalid' }, { error: 'invalid' }],
    [
      429,
      { error: 'rate-limited', retryAfterMs: 4_200 },
      { error: 'rate-limited', retryAfterMs: 4_200 },
    ],
    [401, { error: 'bad-token' }, { error: 'bad-token' }],
    [200, { handle: 7, banned: false }, { error: 'unreachable' }],
    [502, 'Bad Gateway', { error: 'unreachable' }],
  ] as const
  for (const [status, body, expected] of refusals) {
    const { fetcher } = server(status, body)
    assert.deepEqual(await askMe(ADDRESS, 'dev:rei', 'rei', fetcher), expected, String(status))
  }
  const failing = (async () => {
    throw new TypeError('Failed to fetch')
  }) as typeof fetch
  assert.deepEqual(await askMe(ADDRESS, 'dev:rei', undefined, failing), { error: 'unreachable' })
  const { asked, fetcher } = server(200, {})
  assert.deepEqual(await askMe(ADDRESS, null, 'rei', fetcher), { error: 'sign-in-required' })
  assert.deepEqual(asked, [])
})

test('web’s handle rule takes 3 to 20 of letters, numbers and _, and nothing else', () => {
  assert.deepEqual(
    ['rei', 'Aki_99', 'a'.repeat(20), '___'].filter((handle) => !HANDLE.test(handle)),
    [],
  )
  assert.deepEqual(
    ['ab', 'a'.repeat(21), 'rei chan', 'réi', 'rei!', '', 'rei\n'].filter((handle) =>
      HANDLE.test(handle),
    ),
    [],
  )
})
