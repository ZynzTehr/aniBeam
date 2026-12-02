import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import { buildApp } from '../app.ts'
import { BadToken, type Verify } from '../auth/verify.ts'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import { ask, client, connected, listen, next, ORIGIN, within } from '../testing/sockets.ts'
import { fakeTimers, type FakeTimers } from '../testing/timers.ts'
import type { ChatSocket } from './sockets.ts'

// A sign-in ends with its token (fixed choice 17), on fake timers whose clock starts at 0, so
// that a token ending at 60 s ends the moment a test moves the clock there.

const ROOM = 'anime:154587:ep:5'

/** A day, in ms. */
const DAY = 24 * 3_600_000

/**
 * aki's token ends at 60 s, on the fake clock, and their long one in 30 days; rei's has no end,
 * as the dev entry's has none.
 */
const verify: Verify = async (token) => {
  if (token === 'token-aki') return { uid: 'uid-aki', exp: 60 }
  if (token === 'token-aki-month') return { uid: 'uid-aki', exp: (30 * DAY) / 1000 }
  if (token === 'token-rei') return { uid: 'uid-rei' }
  throw new BadToken('unknown test token')
}

let db: TestDatabase
/** A message of rei's, for aki to report. */
let reis: number
before(async () => {
  db = await testDatabase()
  await db.pool.query(
    "insert into users (auth_uid, handle) values ('uid-aki', 'Aki'), ('uid-rei', 'rei')",
  )
  const { rows } = await db.pool.query<{ id: number }>(
    `insert into messages (room_key, user_id, body)
     select $1, id, 'rei says hi' from users where auth_uid = 'uid-rei' returning id::int`,
    [ROOM],
  )
  reis = rows[0].id
})
after(() => db?.close())

type App = ReturnType<typeof buildApp>

/** A listening app on the file's database with `timers`, and its address. */
async function server(t: TestContext, timers: FakeTimers, options: { max?: number } = {}) {
  const app = buildApp({
    corsOrigins: [ORIGIN],
    maxConnectionsPerIp: options.max,
    pool: db.pool,
    timers,
    verify,
  })
  return { app, url: await listen(t, app) }
}

/** A client signed in with `token`, or signed out without one, connected and in ROOM. */
async function member(t: TestContext, app: App, url: string, token?: string) {
  const arrived = next<ChatSocket>(app.io, 'connection')
  const socket = client(t, url, token === undefined ? {} : { auth: { token } })
  await within(connected(socket), 'connected')
  const server = await arrived
  assert.deepEqual(await ask(socket, 'join', { roomKey: ROOM }), { ok: true })
  return { socket, server }
}

/** Sends `body` to ROOM from `socket`, and gives the ack. */
const send = (socket: ReturnType<typeof client>, body: string) =>
  ask(socket, 'message:send', { roomKey: ROOM, body, spoiler: false }) as Promise<{
    ok?: true
    error?: string
  }>

/** How many saved messages have this body. */
async function saved(body: string) {
  const { rows } = await db.pool.query<{ count: number }>(
    'select count(*)::int as count from messages where body = $1',
    [body],
  )
  return rows[0].count
}

/** How many reports rei's message has. */
async function reportsOfReis() {
  const { rows } = await db.pool.query<{ count: number }>(
    'select count(*)::int as count from reports where message_id = $1',
    [reis],
  )
  return rows[0].count
}

test('a socket whose token ends at 60 s is closed at 65 s, and not before', async (t) => {
  const timers = fakeTimers()
  const { app, url } = await server(t, timers)
  const aki = await member(t, app, url, 'token-aki')
  timers.runTo(64_999)
  assert.equal(aki.server.connected, true)
  assert.equal((await send(aki.socket, 'just in time')).ok, true)
  const disconnected = next<string>(aki.socket, 'disconnect')
  const closed = new Promise<void>((resolve) => aki.server.conn.once('close', () => resolve()))
  timers.runTo(65_000)
  assert.equal(aki.server.connected, false)
  // Its connection is closing too, by the server itself and not left for the client to close, as
  // a script needn't: that frees its place among its address's connections. The client hears it
  // was the server.
  assert.notEqual(aki.server.conn.readyState, 'open')
  assert.equal(await disconnected, 'io server disconnect')
  await within(closed, 'the connection closed')
  assert.equal(timers.pending, 0)
})

test('with its timer late, a send or a report at 66 s is refused token-expired, and nothing is saved', async (t) => {
  const timers = fakeTimers()
  const { app, url } = await server(t, timers)
  const aki = await member(t, app, url, 'token-aki')
  timers.setTo(66_000)
  assert.deepEqual(await send(aki.socket, 'too late'), { error: 'token-expired' })
  assert.deepEqual(await ask(aki.socket, 'message:report', { id: reis, reason: 'spam' }), {
    error: 'token-expired',
  })
  assert.equal(await saved('too late'), 0)
  assert.equal(await reportsOfReis(), 0)
})

test('the sign-in holds at 65 s exactly, and has ended 1 ms later', async (t) => {
  const timers = fakeTimers()
  const { app, url } = await server(t, timers)
  const aki = await member(t, app, url, 'token-aki')
  timers.setTo(65_000)
  assert.equal((await send(aki.socket, 'at the very end')).ok, true)
  assert.equal(await saved('at the very end'), 1)
  timers.setTo(65_001)
  assert.deepEqual(await send(aki.socket, 'a moment after'), { error: 'token-expired' })
  assert.equal(await saved('a moment after'), 0)
})

test('a token that ends in 30 days, past the longest wait one timer takes, ends then and not before', async (t) => {
  // A timer can't wait longer than 2^31-1 ms, about 24.8 days: Node's, and so the fake ones, fire
  // a longer one at once. So the wait is cut into parts, each checking the clock again.
  const timers = fakeTimers()
  const { app, url } = await server(t, timers)
  const aki = await member(t, app, url, 'token-aki-month')
  timers.runTo(29 * DAY)
  assert.equal(aki.server.connected, true)
  timers.runTo(30 * DAY + 4_999)
  assert.equal(aki.server.connected, true)
  timers.runTo(30 * DAY + 5_000)
  assert.equal(aki.server.connected, false)
  assert.equal(timers.pending, 0)
})

test('a signed-out socket, and a sign-in with no end, are never closed', async (t) => {
  const timers = fakeTimers()
  const { app, url } = await server(t, timers)
  const reader = await member(t, app, url)
  const rei = await member(t, app, url, 'token-rei')
  assert.equal(timers.pending, 0)
  // A year on.
  timers.runTo(365 * DAY)
  assert.equal(reader.server.connected, true)
  assert.equal(rei.server.connected, true)
  assert.equal((await send(rei.socket, 'rei, a year on')).ok, true)
})

test('100 signed-in sockets opened and closed leave no timer behind', async (t) => {
  const timers = fakeTimers()
  const { app, url } = await server(t, timers, { max: 100 })
  const servers: ChatSocket[] = []
  app.io.on('connection', (socket) => servers.push(socket))
  const clients = Array.from({ length: 100 }, () =>
    client(t, url, { auth: { token: 'token-aki' } }),
  )
  await within(Promise.all(clients.map(connected)), '100 connected')
  assert.equal(servers.length, 100)
  assert.equal(timers.pending, 100)
  const gone = servers.map((socket) => new Promise((resolve) => socket.once('disconnect', resolve)))
  for (const socket of clients) socket.close()
  await within(Promise.all(gone), '100 closed')
  assert.equal(timers.pending, 0)
})
