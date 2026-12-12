import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import { buildApp } from '../app.ts'
import { BadToken, type Verify } from '../auth/verify.ts'
import type { ClientIpHeader, TrustProxy } from '../client-ip.ts'
import type { RestLimits } from '../moderation/rest-limits.ts'
import { testDatabase, type TestDatabase } from '../testing/database.ts'

// The REST routes' limits (D18), on a clock each test moves by hand. Each test has an app of its
// own, so that the counts start from nothing.

const ORIGIN = 'https://ani-beam.vercel.app'
const HISTORY = '/rooms/anime:154587:ep:5/messages'

/** Every token-<name> proves the user uid-<name>. */
const verify: Verify = async (token) => {
  if (!token.startsWith('token-')) throw new BadToken('unknown test token')
  return { uid: `uid-${token.slice('token-'.length)}` }
}

let db: TestDatabase
before(async () => {
  db = await testDatabase()
})
after(() => db?.close())

/** An app with a clock at `clock.now`, and the limits as D18 has them unless `restLimits` says. */
function server(
  t: TestContext,
  options: {
    adminOwnerUids?: string[]
    clientIpHeader?: ClientIpHeader
    restLimits?: Partial<RestLimits>
    trustProxy?: TrustProxy
  } = {},
) {
  const clock = { now: 0 }
  const app = buildApp({
    corsOrigins: [ORIGIN],
    now: () => clock.now,
    pool: db.pool,
    verify,
    ...options,
  })
  t.after(() => app.close())
  return { app, clock }
}

type App = ReturnType<typeof buildApp>

/** POST /me/handle as `token` from the address `from`, asking for `handle`. */
const pick = (app: App, token: string | undefined, handle: string, from = '203.0.113.5') =>
  app.inject({
    method: 'POST',
    url: '/me/handle',
    remoteAddress: from,
    headers: { origin: ORIGIN, ...(token && { authorization: `Bearer ${token}` }) },
    payload: { handle },
  })

/** GET `url` from `from`, with these headers too. */
const get = (app: App, url: string, from = '203.0.113.5', headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url, remoteAddress: from, headers: { origin: ORIGIN, ...headers } })

test('the 11th handle request in a minute from one user is refused 429 with the wait, while another user on the same address is not', async (t) => {
  const { app, clock } = server(t)
  // Ten across the turn of a minute, half a second apart, from 55 s to 59.5 s.
  for (let i = 0; i < 10; i++) {
    clock.now = 55_000 + i * 500
    const response = await pick(app, 'token-aki', 'aki_limits')
    assert.equal(response.statusCode, i === 0 ? 201 : 409, response.body)
  }
  // The window slides: at 61.25 s the first, at 55 s, is still in it, so the 11th waits until
  // 115 s, 53.75 s on, which Retry-After rounds up to 54.
  clock.now = 61_250
  const refused = await pick(app, 'token-aki', 'aki_limits')
  assert.equal(refused.statusCode, 429)
  assert.deepEqual(refused.json(), { error: 'rate-limited', retryAfterMs: 53_750 })
  assert.equal(refused.headers['retry-after'], '54')
  // A classmate on the same Wi-Fi picks theirs.
  assert.equal((await pick(app, 'token-rei', 'rei_limits')).statusCode, 201)
  // Once the first has left the window, the next is let through.
  clock.now = 115_000
  assert.equal((await pick(app, 'token-aki', 'aki_limits')).statusCode, 409)
})

test('the 61st handle request in a minute from one address is refused, whoever sends it, and another address is not', async (t) => {
  const { app } = server(t)
  // Each a user's first, with a handle too short to be one, so that no row is made: the limits
  // come before the body is read.
  for (let i = 0; i < 60; i++)
    assert.equal((await pick(app, `token-class${i}`, 'x')).statusCode, 400, String(i))
  const refused = await pick(app, 'token-class60', 'x')
  assert.equal(refused.statusCode, 429)
  assert.deepEqual(refused.json(), { error: 'rate-limited', retryAfterMs: 60_000 })
  assert.equal((await pick(app, 'token-class60', 'x', '203.0.113.6')).statusCode, 400)
})

test('a request with no token, or a bad one, is answered 401 and counts toward no limit', async (t) => {
  const { app } = server(t, { adminOwnerUids: ['uid-kiri'] })
  for (let i = 0; i < 125; i++) {
    assert.equal((await pick(app, undefined, 'x')).statusCode, 401)
    assert.equal((await pick(app, 'nobody', 'x')).statusCode, 401)
    assert.equal(
      (await get(app, '/me', undefined, { authorization: 'Bearer nobody' })).statusCode,
      401,
    )
    assert.equal((await get(app, '/admin/me')).statusCode, 401)
    assert.equal(
      (await get(app, '/admin/me', undefined, { authorization: 'Bearer nobody' })).statusCode,
      401,
    )
    assert.equal((await get(app, '/me/list')).statusCode, 401)
    assert.equal(
      (await get(app, '/me/list', undefined, { authorization: 'Bearer nobody' })).statusCode,
      401,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/me/list/sync',
          headers: { origin: ORIGIN, authorization: 'Bearer nobody' },
          payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
        })
      ).statusCode,
      401,
    )
  }
  assert.equal((await pick(app, 'token-kiri', 'kiri_limits')).statusCode, 201)
  assert.equal(
    (await get(app, '/me', undefined, { authorization: 'Bearer token-kiri' })).statusCode,
    200,
  )
  assert.equal(
    (await get(app, '/admin/me', undefined, { authorization: 'Bearer token-kiri' })).statusCode,
    200,
  )
  assert.equal(
    (await get(app, '/me/list', undefined, { authorization: 'Bearer token-kiri' })).statusCode,
    200,
  )
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/me/list/sync',
        headers: { origin: ORIGIN, authorization: 'Bearer token-kiri' },
        payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
      })
    ).statusCode,
    200,
  )
})

test('the 121st /me/list or /me/list/sync request in a minute from one user is refused with sliding window recovery, before body parsing, and another user is not', async (t) => {
  const { app, clock } = server(t)
  const getList = (token: string) =>
    get(app, '/me/list', undefined, { authorization: `Bearer ${token}` })
  const syncList = (token: string, rawBody?: string) =>
    app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: {
        origin: ORIGIN,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      payload:
        rawBody ??
        JSON.stringify({ items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } } }),
    })

  // Mix 60 GET /me/list + 60 POST /me/list/sync to prove both share the 120/min limits.list bucket.
  for (let i = 0; i < 120; i++) {
    clock.now = 10_000 + i * 50
    const res = i % 2 === 0 ? await getList('token-sync1') : await syncList('token-sync1')
    assert.equal(res.statusCode, 200, String(i))
  }
  clock.now = 16_000
  // 121st on POST /me/list/sync returns 429 even with an oversized >64 KB body (limit before body parse).
  const refusedPost = await syncList('token-sync1', 'x'.repeat(70_000))
  assert.equal(refusedPost.statusCode, 429)
  assert.deepEqual(refusedPost.json(), { error: 'rate-limited', retryAfterMs: 54_000 })
  assert.equal(refusedPost.headers['retry-after'], '54')
  // Shared bucket also refuses GET /me/list for the same user.
  assert.equal((await getList('token-sync1')).statusCode, 429)
  // Another user on the same IP is unaffected.
  assert.equal((await syncList('token-sync2')).statusCode, 200)
  // Sliding window recovery once the oldest request leaves the 60 s window.
  clock.now = 70_000
  assert.equal((await getList('token-sync1')).statusCode, 200)
})

test('the 121st /admin/* request in a minute from one user is refused with sliding window recovery, and another user is not', async (t) => {
  const { app, clock } = server(t, { adminOwnerUids: ['uid-boss1', 'uid-boss2'] })
  const adminMe = (token: string) =>
    get(app, '/admin/me', undefined, { authorization: `Bearer ${token}` })
  for (let i = 0; i < 120; i++) {
    clock.now = 10_000 + i * 50
    assert.equal((await adminMe('token-boss1')).statusCode, 200, String(i))
  }
  // At 16,000 ms, the oldest of the 120 (at 10,000 ms) leaves the window at 70,000 ms -> 54,000 ms wait.
  clock.now = 16_000
  const refused = await adminMe('token-boss1')
  assert.equal(refused.statusCode, 429)
  assert.deepEqual(refused.json(), { error: 'rate-limited', retryAfterMs: 54_000 })
  assert.equal(refused.headers['retry-after'], '54')
  // An ownerOnly route shares the same per-user limits.admin bucket.
  const refusedOwnerOnly = await app.inject({
    method: 'POST',
    url: '/admin/users/nobody_here/role',
    headers: { origin: ORIGIN, authorization: 'Bearer token-boss1' },
    payload: { role: 'admin' },
  })
  assert.equal(refusedOwnerOnly.statusCode, 429)
  // Another admin on the same IP is unaffected.
  assert.equal((await adminMe('token-boss2')).statusCode, 200)
  // Once the oldest request leaves the 60 s window, boss1 can call again.
  clock.now = 70_000
  assert.equal((await adminMe('token-boss1')).statusCode, 200)
})

test('the 61st GET /me in a minute from one user is refused, and another user is not', async (t) => {
  const { app, clock } = server(t)
  const me = (token: string) => get(app, '/me', undefined, { authorization: `Bearer ${token}` })
  for (let i = 0; i < 60; i++) {
    clock.now = i * 100
    assert.equal((await me('token-mio')).statusCode, 200, String(i))
  }
  const refused = await me('token-mio')
  assert.equal(refused.statusCode, 429)
  assert.deepEqual(refused.json(), { error: 'rate-limited', retryAfterMs: 54_100 })
  assert.equal(refused.headers['retry-after'], '55')
  assert.equal((await me('token-sora')).statusCode, 200)
})

test('the 301st history request in a minute from one address is refused, and another address is not', async (t) => {
  const { app, clock } = server(t)
  for (let i = 0; i < 300; i++) {
    clock.now = i * 10
    const response = await get(app, HISTORY)
    assert.equal(response.statusCode, 200, `${i}: ${response.body}`)
  }
  const refused = await get(app, HISTORY)
  assert.equal(refused.statusCode, 429)
  assert.deepEqual(refused.json(), { error: 'rate-limited', retryAfterMs: 57_010 })
  assert.equal(refused.headers['retry-after'], '58')
  assert.equal((await get(app, HISTORY, '203.0.113.6')).statusCode, 200)
})

test('a 429 carries Access-Control-Allow-Origin and exposes Retry-After for an allowed origin, so its page can read both', async (t) => {
  const one = { limit: 1, windowMs: 60_000 }
  const { app } = server(t, {
    adminOwnerUids: ['uid-nao'],
    restLimits: { history: one, handle: one, me: one, admin: one, list: one },
  })
  const refusals = []
  for (const ask of [
    () => get(app, HISTORY),
    () => get(app, '/me', undefined, { authorization: 'Bearer token-nao' }),
    () => pick(app, 'token-nao', 'nao_limits'),
    () => get(app, '/admin/me', undefined, { authorization: 'Bearer token-nao' }),
    () => get(app, '/me/list', undefined, { authorization: 'Bearer token-nao' }),
    () =>
      app.inject({
        method: 'POST',
        url: '/me/list/sync',
        headers: { origin: ORIGIN, authorization: 'Bearer token-sync-cors' },
        payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
      }),
  ]) {
    assert.notEqual((await ask()).statusCode, 429)
    refusals.push(await ask())
  }
  for (const refused of refusals) {
    assert.equal(refused.statusCode, 429, refused.body)
    assert.equal(refused.headers['access-control-allow-origin'], ORIGIN)
    assert.equal(refused.headers.vary, 'Origin')
    assert.match(String(refused.headers['content-type']), /^application\/json/)
    assert.equal(refused.headers['retry-after'], '60')
    // A page reads only a few headers of another origin's answer, and Retry-After isn't one of
    // them unless the answer names it.
    assert.equal(refused.headers['access-control-expose-headers'], 'Retry-After')
  }
  // Another website's page gets no allow-origin, on a 429 as on any answer.
  const other = await get(app, HISTORY, undefined, { origin: 'https://example.com' })
  assert.equal(other.statusCode, 429)
  assert.equal(other.headers['access-control-allow-origin'], undefined)
  assert.equal(other.headers['access-control-expose-headers'], undefined)
})

test('a faked leftmost X-Forwarded-For entry changes nothing: the address is the one the proxy saw', async (t) => {
  const three = { limit: 3, windowMs: 60_000 }
  // Behind one proxy, at 10.0.0.2, which adds the address it got each request from.
  const { app } = server(t, { restLimits: { history: three, handlePerIp: three }, trustProxy: 1 })
  const via = (seen: string, i: number) => ({ 'x-forwarded-for': `198.51.100.${i}, ${seen}` })
  for (let i = 0; i < 3; i++)
    assert.equal((await get(app, HISTORY, '10.0.0.2', via('203.0.113.5', i))).statusCode, 200)
  assert.equal((await get(app, HISTORY, '10.0.0.2', via('203.0.113.5', 9))).statusCode, 429)
  // Another client behind the same proxy has its own count.
  assert.equal((await get(app, HISTORY, '10.0.0.2', via('203.0.113.6', 9))).statusCode, 200)
  // The handle route's ceiling reads the address by the same rule.
  const handle = (token: string, i: number) =>
    app.inject({
      method: 'POST',
      url: '/me/handle',
      remoteAddress: '10.0.0.2',
      headers: { authorization: `Bearer ${token}`, ...via('203.0.113.7', i) },
      payload: { handle: 'x' },
    })
  for (let i = 0; i < 3; i++) assert.equal((await handle(`token-fake${i}`, i)).statusCode, 400)
  assert.equal((await handle('token-fake3', 3)).statusCode, 429)
})

test("on Render, with CLIENT_IP_HEADER, the limits count each visitor by Cloudflare's header, though all come through one proxy", async (t) => {
  // Render's way in, as a captured request showed it: Cloudflare, then Render's own proxy, which
  // connects from a private address and adds Cloudflare's address and its own to whatever the
  // caller wrote in X-Forwarded-For. Cloudflare writes CF-Connecting-IP itself, every time.
  const three = { limit: 3, windowMs: 60_000 }
  const { app } = server(t, {
    clientIpHeader: 'cf-connecting-ip',
    restLimits: { history: three, handlePerIp: three },
    trustProxy: 1,
  })
  const render = (visitor: string, i: number) => ({
    'cf-connecting-ip': visitor,
    'x-forwarded-for': `198.51.100.${i}, ${visitor}, 104.22.17.40, 10.21.157.68`,
  })
  for (let i = 0; i < 3; i++)
    assert.equal((await get(app, HISTORY, '10.21.157.9', render('203.0.113.5', i))).statusCode, 200)
  assert.equal((await get(app, HISTORY, '10.21.157.9', render('203.0.113.5', 9))).statusCode, 429)
  // Another visitor, through the same Cloudflare edge and the same proxy, has a count of their own.
  assert.equal((await get(app, HISTORY, '10.21.157.9', render('203.0.113.6', 9))).statusCode, 200)
  // The handle route's ceiling reads the address by the same rule.
  const handle = (token: string, i: number) =>
    app.inject({
      method: 'POST',
      url: '/me/handle',
      remoteAddress: '10.21.157.9',
      headers: { authorization: `Bearer ${token}`, ...render('203.0.113.7', i) },
      payload: { handle: 'x' },
    })
  for (let i = 0; i < 3; i++) assert.equal((await handle(`token-cf${i}`, i)).statusCode, 400)
  assert.equal((await handle('token-cf3', 3)).statusCode, 429)
})
