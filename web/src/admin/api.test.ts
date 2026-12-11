import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAdminApi } from './api.ts'

test('createAdminApi attaches Bearer token, retries once with fresh token on 401 bad-token, and omits Content-Type on bodyless POSTs', async () => {
  const seen: Array<{
    url: string
    method: string
    headers: Record<string, string>
    body?: string
  }> = []
  let tokenCalls = 0
  const api = createAdminApi(
    'http://127.0.0.1:3001',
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
})

test('createAdminApi sends JSON on ban and role, encodes query params, and surfaces 403/429/unreachable cleanly', async () => {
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
      const url = String(input)
      if (url.includes('/ban')) {
        return new Response(JSON.stringify({ error: 'rate-limited', retryAfterMs: 12_500 }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/role')) {
        return new Response(JSON.stringify({ error: 'forbidden' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/actions')) throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify({ users: [], nextBefore: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  )

  const users = await api.getUsers({ q: 'a_b%', filter: 'banned', before: 99 })
  assert.equal(users.ok, true)
  assert.equal(calls[0].url, 'http://127.0.0.1:3001/admin/users?q=a_b%25&filter=banned&before=99')

  const ban = await api.banUser('aki', { reason: 'spoilers', durationHours: 24 })
  assert.deepEqual(ban, { ok: false, status: 429, error: 'rate-limited', retryAfterMs: 12_500 })
  assert.equal(calls[1].contentType, 'application/json')
  assert.equal(calls[1].body, JSON.stringify({ reason: 'spoilers', durationHours: 24 }))

  const role = await api.setRole('aki', 'admin')
  assert.deepEqual(role, { ok: false, status: 403, error: 'forbidden', retryAfterMs: undefined })
  assert.equal(calls[2].body, JSON.stringify({ role: 'admin' }))

  const offline = await api.getActions()
  assert.deepEqual(offline, { ok: false, status: 0, error: 'unreachable', retryAfterMs: undefined })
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
