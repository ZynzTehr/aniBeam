import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAdminApi } from './api.ts'

test('createAdminApi attaches Bearer token, retries once on server 401 bad-token, stops if retry also fails, and omits Content-Type on bodyless POSTs', async () => {
  const seen: Array<{
    url: string
    method: string
    headers: Record<string, string>
    body?: string
  }> = []
  let tokenCalls = 0
  const api = createAdminApi(
    'http://127.0.0.1:3001///',
    async (fresh) => {
      tokenCalls++
      return fresh ? 'fresh-tok' : 'stale-tok'
    },
    async (input, init) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries())
      seen.push({
        url: String(input),
        method: init?.method ?? 'GET',
        headers,
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      if (headers.authorization === 'Bearer stale-tok') {
        return new Response(JSON.stringify({ error: 'bad-token' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: true, alreadyHidden: false, dismissedReports: 2 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  )

  const res = await api.hideMessage(42)
  assert.deepEqual(res, {
    ok: true,
    data: { ok: true, alreadyHidden: false, dismissedReports: 2 },
  })
  assert.equal(tokenCalls, 2)
  assert.equal(seen.length, 2)
  assert.equal(seen[0].url, 'http://127.0.0.1:3001/admin/messages/42/hide')
  assert.equal(seen[0].method, 'POST')
  assert.equal(seen[0].headers['content-type'], undefined)
  assert.equal(seen[0].body, undefined)
  assert.equal(seen[1].headers.authorization, 'Bearer fresh-tok')

  // Terminates after a single retry when the second response is also 401 bad-token.
  let repeatCount = 0
  const repeatApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'always-bad',
    async () => {
      repeatCount++
      return new Response(JSON.stringify({ error: 'bad-token' }), { status: 401 })
    },
  )
  const failed = await repeatApi.getMe()
  assert.deepEqual(failed, { ok: false, status: 401, error: 'bad-token', retryAfterMs: undefined })
  assert.equal(repeatCount, 2)

  // Does NOT retry on 401 sign-in-required or token-expired, and returns sign-in-required if retry token is null.
  let noRetryCount = 0
  const noRetryApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async () => {
      noRetryCount++
      return new Response(JSON.stringify({ error: 'token-expired' }), { status: 401 })
    },
  )
  const expired = await noRetryApi.getMe()
  assert.deepEqual(expired, {
    ok: false,
    status: 401,
    error: 'token-expired',
    retryAfterMs: undefined,
  })
  assert.equal(noRetryCount, 1)

  const nullOnRetry = createAdminApi(
    'http://127.0.0.1:3001',
    async (fresh) => (fresh ? null : 'stale'),
    async () => new Response(JSON.stringify({ error: 'bad-token' }), { status: 401 }),
  )
  assert.deepEqual(await nullOnRetry.getMe(), {
    ok: false,
    status: 401,
    error: 'sign-in-required',
    retryAfterMs: undefined,
  })
})

test('createAdminApi covers all 12 endpoints with exact URLs, encoding, methods, and payloads', async () => {
  const calls: Array<{ url: string; method: string; contentType?: string; body?: string }> = []
  const api = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'owner-tok',
    async (input, init) => {
      const headers = new Headers(init?.headers)
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        contentType: headers.get('content-type') ?? undefined,
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  )

  await api.getMe()
  await api.getReports({ status: 'open' })
  await api.getReports({ status: 'resolved', before: 55 })
  await api.hideMessage(12)
  await api.unhideMessage(12)
  await api.dismissReports(12)
  await api.getRoomMessages('anime:154587:ep:5')
  await api.getRoomMessages('anime:154587:ep:5', 77)
  await api.getUsers({ filter: 'all' })
  await api.getUsers({ q: 'a_b%', filter: 'banned', before: 99 })
  await api.getUserMessages('aki', 88)
  await api.banUser('aki', { reason: 'spoilers', durationHours: 24 })
  await api.unbanUser('aki')
  await api.setRole('aki', 'admin')
  await api.getActions()
  await api.getActions(33)

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      'GET http://127.0.0.1:3001/admin/me',
      'GET http://127.0.0.1:3001/admin/reports?status=open',
      'GET http://127.0.0.1:3001/admin/reports?status=resolved&before=55',
      'POST http://127.0.0.1:3001/admin/messages/12/hide',
      'POST http://127.0.0.1:3001/admin/messages/12/unhide',
      'POST http://127.0.0.1:3001/admin/messages/12/dismiss-reports',
      'GET http://127.0.0.1:3001/admin/rooms/anime%3A154587%3Aep%3A5/messages',
      'GET http://127.0.0.1:3001/admin/rooms/anime%3A154587%3Aep%3A5/messages?before=77',
      'GET http://127.0.0.1:3001/admin/users',
      'GET http://127.0.0.1:3001/admin/users?q=a_b%25&filter=banned&before=99',
      'GET http://127.0.0.1:3001/admin/users/aki/messages?before=88',
      'POST http://127.0.0.1:3001/admin/users/aki/ban',
      'POST http://127.0.0.1:3001/admin/users/aki/unban',
      'POST http://127.0.0.1:3001/admin/users/aki/role',
      'GET http://127.0.0.1:3001/admin/actions',
      'GET http://127.0.0.1:3001/admin/actions?before=33',
    ],
  )
  // Bodyless POSTs omit Content-Type; JSON POSTs include it with serialized payload.
  for (const idx of [3, 4, 5, 12]) {
    assert.equal(calls[idx].contentType, undefined)
    assert.equal(calls[idx].body, undefined)
  }
  assert.equal(calls[11].contentType, 'application/json')
  assert.equal(calls[11].body, JSON.stringify({ reason: 'spoilers', durationHours: 24 }))
  assert.equal(calls[13].contentType, 'application/json')
  assert.equal(calls[13].body, JSON.stringify({ role: 'admin' }))
})

test('createAdminApi handles getToken errors, 429 Retry-After headers, non-JSON/non-object payloads, and aborts cleanly', async () => {
  // Network failure inside getToken does NOT trigger 401 sign-out or retry.
  let tokenAttempts = 0
  const netTokenErr = Object.assign(new Error('network failed'), {
    code: 'auth/network-request-failed',
  })
  const netTokenApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => {
      tokenAttempts++
      throw netTokenErr
    },
    async () => new Response('{}'),
  )
  assert.deepEqual(await netTokenApi.getMe(), {
    ok: false,
    status: 0,
    error: 'unreachable',
    retryAfterMs: undefined,
  })
  assert.equal(tokenAttempts, 1)

  // 429 without JSON body falls back to rate-limited + Retry-After header seconds.
  const rateApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async () =>
      new Response('Too many requests', { status: 429, headers: { 'retry-after': '15' } }),
  )
  assert.deepEqual(await rateApi.getMe(), {
    ok: false,
    status: 429,
    error: 'rate-limited',
    retryAfterMs: 15_000,
  })

  // 502 HTML gateway error -> server-error; 200 primitive/array JSON -> rejected as server-error.
  const badJsonApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async (input) => {
      if (String(input).includes('/me')) return new Response('<html>502</html>', { status: 502 })
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    },
  )
  assert.deepEqual(await badJsonApi.getMe(), {
    ok: false,
    status: 502,
    error: 'server-error',
    retryAfterMs: undefined,
  })
  assert.deepEqual(await badJsonApi.getActions(), {
    ok: false,
    status: 200,
    error: 'server-error',
    retryAfterMs: undefined,
  })

  // AbortSignal pre-aborted or aborted during fetch/res.json() maps cleanly to 'aborted'.
  const preAborted = new AbortController()
  preAborted.abort()
  let calledOnPreAbort = false
  const abortApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async (_input, init) => {
      calledOnPreAbort = true
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => {
          if (init?.signal?.aborted) throw new Error('stream aborted')
          return {}
        },
      } as unknown as Response
    },
  )
  assert.deepEqual(await abortApi.getMe(preAborted.signal), {
    ok: false,
    status: 0,
    error: 'aborted',
    retryAfterMs: undefined,
  })
  assert.equal(calledOnPreAbort, false)

  const midAbort = new AbortController()
  const jsonAbortApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => {
          midAbort.abort()
          throw new Error('read aborted')
        },
      }) as unknown as Response,
  )
  assert.deepEqual(await jsonAbortApi.getMe(midAbort.signal), {
    ok: false,
    status: 0,
    error: 'aborted',
    retryAfterMs: undefined,
  })

  // Non-network auth error inside getToken maps to 401 bad-token without infinite retry.
  const authErrApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => {
      throw Object.assign(new Error('token expired'), { code: 'auth/user-token-expired' })
    },
    async () => new Response('{}'),
  )
  assert.deepEqual(await authErrApi.getMe(), {
    ok: false,
    status: 401,
    error: 'bad-token',
    retryAfterMs: undefined,
  })

  // 429 JSON retryAfterMs takes precedence over Retry-After header; HTTP-date Retry-After parses cleanly.
  const jsonPrecedenceApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async () =>
      new Response(JSON.stringify({ error: 'rate-limited', retryAfterMs: 4200 }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '99' },
      }),
  )
  assert.deepEqual(await jsonPrecedenceApi.getMe(), {
    ok: false,
    status: 429,
    error: 'rate-limited',
    retryAfterMs: 4200,
  })

  const futureDate = new Date(Date.now() + 10_000).toUTCString()
  const httpDateApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async () => new Response('slow down', { status: 429, headers: { 'retry-after': futureDate } }),
  )
  const httpDateRes = await httpDateApi.getMe()
  assert.equal(httpDateRes.ok, false)
  if (!httpDateRes.ok) {
    assert.equal(httpDateRes.status, 429)
    assert.equal(httpDateRes.error, 'rate-limited')
    assert.ok(
      typeof httpDateRes.retryAfterMs === 'number' &&
        httpDateRes.retryAfterMs > 0 &&
        httpDateRes.retryAfterMs <= 12_000,
      `unexpected retryAfterMs: ${httpDateRes.retryAfterMs}`,
    )
  }

  // Fetcher rejecting with AbortError maps cleanly to 'aborted'.
  const fetchAbortApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async () => {
      throw new DOMException('Aborted', 'AbortError')
    },
  )
  assert.deepEqual(await fetchAbortApi.getMe(), {
    ok: false,
    status: 0,
    error: 'aborted',
    retryAfterMs: undefined,
  })

  // Network fetch failure reports 'unreachable'.
  const unreachableApi = createAdminApi(
    'http://127.0.0.1:3001',
    async () => 'tok',
    async () => {
      throw new TypeError('Failed to fetch')
    },
  )
  assert.deepEqual(await unreachableApi.getActions(), {
    ok: false,
    status: 0,
    error: 'unreachable',
    retryAfterMs: undefined,
  })
})

test('createAdminApi returns sign-in-required without calling fetch when token is null', async () => {
  let fetched = false
  const api = createAdminApi(
    'http://127.0.0.1:3001',
    async () => null,
    async () => {
      fetched = true
      return new Response('{}')
    },
  )
  const res = await api.getMe()
  assert.deepEqual(res, {
    ok: false,
    status: 401,
    error: 'sign-in-required',
    retryAfterMs: undefined,
  })
  assert.equal(fetched, false)
})
