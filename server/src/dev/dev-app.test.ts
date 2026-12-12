import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import { buildApp } from '../app.ts'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import { client, connected, listen, within } from '../testing/sockets.ts'
import { devApp } from './dev-app.ts'
import { DEMO_REST_LIMITS, DEMO_WEB_ORIGIN, demoSettings } from './settings.ts'
import { devVerifier } from './verify.ts'

let db: TestDatabase
before(async () => {
  db = await testDatabase()
})
after(() => db?.close())

/** The dev entry's app on the test's database, as demo.ts builds it, closed after the test. */
function app(t: TestContext, options: Partial<Parameters<typeof devApp>[0]> = {}) {
  const built = devApp({ pool: db.pool, port: 0, settings: demoSettings({}), ...options })
  t.after(() => built.close())
  return built
}

/** What the counts route answers. */
async function counts(built: ReturnType<typeof devApp>) {
  return (await built.inject({ method: 'GET', url: '/demo/test/counts' })).json()
}

test('the counts start at 0, and count each request refused 429', async (t) => {
  // A clock that stands still, so that the window never slides.
  const built = app(t, {
    now: () => 0,
    restLimits: { ...DEMO_REST_LIMITS, history: { limit: 2, windowMs: 60_000 } },
  })
  assert.deepEqual(await counts(built), { refusedConnections: 0, refusedRequests: 0 })
  const history = () => built.inject({ method: 'GET', url: '/rooms/anime:1:all/messages' })
  assert.deepEqual(
    [(await history()).statusCode, (await history()).statusCode, (await history()).statusCode],
    [200, 200, 429],
  )
  assert.deepEqual(await counts(built), { refusedConnections: 0, refusedRequests: 1 })
})

test('the counts count each connection refused too-many-connections', async (t) => {
  const built = app(t, { settings: { ...demoSettings({}), maxConnectionsPerIp: 1 } })
  const address = await listen(t, built)
  const origin = DEMO_WEB_ORIGIN
  await within(connected(client(t, address, { origin })), 'the 1st connection')
  await assert.rejects(within(connected(client(t, address, { origin })), 'the 2nd'), {
    message: 'too-many-connections',
  })
  assert.deepEqual(await counts(built), { refusedConnections: 1, refusedRequests: 0 })
})

test("its REST limits are looser than the real server's: a 301st history request and 121st list request are answered, and /me/list 429s increment counts", async (t) => {
  // As the real server's limits are tested (routes/limits.test.ts), on a clock that stands still.
  const built = app(t, { now: () => 0 })
  const statuses = new Set<number>()
  for (let i = 0; i < 301; i++)
    statuses.add(
      (await built.inject({ method: 'GET', url: '/rooms/anime:2:all/messages' })).statusCode,
    )
  assert.deepEqual([...statuses], [200])

  const listHeaders = { authorization: 'Bearer dev:listlimit' }
  for (let i = 0; i < 121; i++) {
    const res =
      i === 0
        ? await built.inject({
            method: 'POST',
            url: '/me/list/sync',
            headers: listHeaders,
            payload: { items: { '154587': { status: 'SAVED', favorite: true, updatedAt: 100 } } },
          })
        : await built.inject({ method: 'GET', url: '/me/list', headers: listHeaders })
    assert.equal(res.statusCode, 200, String(i))
  }

  // Tightened list limit increments /demo/test/counts on 429.
  const tight = app(t, {
    now: () => 0,
    restLimits: { ...DEMO_REST_LIMITS, list: { limit: 1, windowMs: 60_000 } },
  })
  assert.equal(
    (await tight.inject({ method: 'GET', url: '/me/list', headers: listHeaders })).statusCode,
    200,
  )
  assert.equal(
    (await tight.inject({ method: 'GET', url: '/me/list', headers: listHeaders })).statusCode,
    429,
  )
  assert.deepEqual(await counts(tight), { refusedConnections: 0, refusedRequests: 1 })
})

test("another website's page can't call the routes under /demo/test/, and the web dev server's can", async (t) => {
  const built = app(t)
  const address = await listen(t, built)
  const socket = client(t, address, { origin: DEMO_WEB_ORIGIN })
  await within(connected(socket), 'connected')
  // A page sends no preflight before a POST with no body, such as this, so the route itself must
  // turn it away: it would end every socket otherwise, though the page couldn't read the answer.
  const drop = (headers: Record<string, string>) =>
    built.inject({ method: 'POST', url: '/demo/test/drop?how=server', headers })
  for (const origin of ['https://example.com', 'null', `${DEMO_WEB_ORIGIN}.example.com`]) {
    const refused = await drop({ origin })
    assert.deepEqual([refused.statusCode, refused.json()], [404, { error: 'not-found' }], origin)
  }
  for (const [method, url] of [
    ['GET', '/demo/test/counts'],
    ['POST', '/demo/test/messages'],
    ['POST', '/demo/test/ban'],
  ] as const) {
    const refused = await built.inject({ method, url, headers: { origin: 'https://example.com' } })
    assert.equal(refused.statusCode, 404, url)
  }
  assert.equal(socket.connected, true)
  // The web dev server's page may, and a check run by Node sends no Origin at all.
  assert.deepEqual((await drop({ origin: DEMO_WEB_ORIGIN })).json(), { dropped: 1 })
  assert.deepEqual((await drop({})).json(), { dropped: 0 })
})

test('with DEMO_FIREBASE_PROJECT_ID set, the dev sign-in is refused bad-token, over REST and as a socket connects; unset, it signs in', async (t) => {
  const asDev = { authorization: 'Bearer dev:aki' }
  // Unset: the dev sign-in, so dev:aki is the user dev:aki, with no handle yet.
  const dev = app(t)
  const me = await dev.inject({ method: 'GET', url: '/me', headers: asDev })
  assert.equal(me.statusCode, 200, me.body)
  const devAddress = await listen(t, dev)
  await within(
    connected(client(t, devAddress, { origin: DEMO_WEB_ORIGIN, auth: { token: 'dev:aki' } })),
    'the dev sign-in connected',
  )
  // Set: Firebase's sign-ins alone, checked as the real server checks them, so dev:aki, which is
  // no token Google signed, is refused before any key is fetched (no network in these tests).
  const real = app(t, {
    settings: demoSettings({ DEMO_FIREBASE_PROJECT_ID: 'anibeam-stand-in' }),
  })
  const refused = await real.inject({ method: 'GET', url: '/me', headers: asDev })
  assert.deepEqual([refused.statusCode, refused.json()], [401, { error: 'bad-token' }])
  const refusedList = await real.inject({ method: 'GET', url: '/me/list', headers: asDev })
  assert.deepEqual([refusedList.statusCode, refusedList.json()], [401, { error: 'bad-token' }])
  const refusedSync = await real.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: asDev,
    payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
  })
  assert.deepEqual([refusedSync.statusCode, refusedSync.json()], [401, { error: 'bad-token' }])
  const realAddress = await listen(t, real)
  await assert.rejects(
    within(
      connected(client(t, realAddress, { origin: DEMO_WEB_ORIGIN, auth: { token: 'dev:aki' } })),
      'refused',
    ),
    { message: 'bad-token' },
  )
})

test("the real server's app has none of the routes under /demo/test/, nor any under /demo", async () => {
  // buildApp, as src/index.ts calls it, with everything that turns routes on.
  const real = buildApp({ pool: db.pool, verify: devVerifier })
  for (const [method, url] of [
    ['GET', '/demo/test/counts'],
    ['POST', '/demo/test/drop?how=server'],
    ['POST', '/demo/test/messages'],
    ['POST', '/demo/test/ban'],
  ] as const) {
    const response = await real.inject({ method, url })
    assert.deepEqual([response.statusCode, response.json()], [404, { error: 'not-found' }], url)
  }
  // Nor a route of another name there.
  await real.ready()
  assert.doesNotMatch(real.printRoutes(), /demo/)
  await real.close()
})

test('by default under dev sign-in, dev:admin is an owner on /admin/me while dev:aki gets 403', async (t) => {
  const built = app(t)
  const owner = await built.inject({
    method: 'GET',
    url: '/admin/me',
    headers: { authorization: 'Bearer dev:admin' },
  })
  assert.equal(owner.statusCode, 200, owner.body)
  assert.equal(owner.json().role, 'owner')

  const regular = await built.inject({
    method: 'GET',
    url: '/admin/me',
    headers: { authorization: 'Bearer dev:aki' },
  })
  assert.deepEqual([regular.statusCode, regular.json()], [403, { error: 'forbidden' }])
})

test('POST /demo/test/ban clears banned_until so a user with a previously expired timed ban becomes actively banned', async (t) => {
  const built = app(t)
  await db.pool.query(
    `insert into users (auth_uid, handle, banned_at, banned_until)
     values ('dev:reban', 'reban_user', now() - interval '2 hours', now() - interval '1 hour')
     on conflict (auth_uid) do update set banned_at = excluded.banned_at, banned_until = excluded.banned_until`,
  )
  const beforeBan = await built.inject({
    method: 'GET',
    url: '/me',
    headers: { authorization: 'Bearer dev:reban' },
  })
  assert.deepEqual(beforeBan.json(), { handle: 'reban_user', banned: false })

  const banned = await built.inject({
    method: 'POST',
    url: '/demo/test/ban',
    payload: { handle: 'reban_user' },
  })
  assert.deepEqual([banned.statusCode, banned.json()], [200, { banned: 1 }])

  const afterBan = await built.inject({
    method: 'GET',
    url: '/me',
    headers: { authorization: 'Bearer dev:reban' },
  })
  assert.deepEqual(afterBan.json(), { handle: 'reban_user', banned: true })
})
