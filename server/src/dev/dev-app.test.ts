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

test("its REST limits are looser than the real server's: a 301st history request is answered", async (t) => {
  // As the real server's limits are tested (routes/limits.test.ts), on a clock that stands still.
  const built = app(t, { now: () => 0 })
  const statuses = new Set<number>()
  for (let i = 0; i < 301; i++)
    statuses.add(
      (await built.inject({ method: 'GET', url: '/rooms/anime:2:all/messages' })).statusCode,
    )
  assert.deepEqual([...statuses], [200])
})

test("the real server's app has none of the routes under /demo/test/", async () => {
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
  await real.close()
})
