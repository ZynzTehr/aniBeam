import assert from 'node:assert/strict'
import { after, before, beforeEach, test, type TestContext } from 'node:test'
import { LIST_SYNC_MAX_ROWS } from '@anibeam/shared'
import pg from 'pg'
import { buildApp } from '../app.ts'
import { BadToken, type Verify } from '../auth/verify.ts'
import { REAL_TIMERS } from '../sockets/expiry.ts'
import type { ChatSocket } from '../sockets/sockets.ts'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import {
  ask,
  client,
  connected,
  hearing,
  listen,
  next,
  ORIGIN,
  within,
} from '../testing/sockets.ts'
import { fakeTimers } from '../testing/timers.ts'
import { LIST_SYNC_BODY_LIMIT } from './list.ts'

const TOKENS: Record<string, { uid: string; exp?: number }> = {
  'tok-a': { uid: 'uid-alice' },
  'tok-b': { uid: 'uid-bob' },
  'tok-banned': { uid: 'uid-banned' },
  'tok-exp': { uid: 'uid-exp', exp: 1000 },
  'tok-future': { uid: 'uid-future', exp: Math.floor(Date.now() / 1000) + 3600 },
}

const verify: Verify = async (token) => {
  const entry = TOKENS[token]
  if (!entry) throw new BadToken('unknown test token')
  return entry
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` })

let db: TestDatabase
before(async () => {
  db = await testDatabase()
})
beforeEach(async () => {
  await db.pool.query(
    'truncate list_items, admin_actions, reports, messages, users restart identity cascade',
  )
})
after(async () => {
  await db?.close()
})

function makeApp(
  t: TestContext,
  opts: Parameters<typeof buildApp>[0] = {},
  { autoClose = true } = {},
) {
  const app = buildApp({
    pool: db.pool,
    verify,
    corsOrigins: [ORIGIN],
    ...opts,
  })
  if (autoClose) t.after(() => app.close())
  return app
}

async function connectSocket(
  t: TestContext,
  app: ReturnType<typeof buildApp>,
  url: string,
  token?: string,
) {
  const arrived = next<ChatSocket>(app.io, 'connection')
  const socket = client(t, url, token === undefined ? {} : { auth: { token } })
  await within(connected(socket), `connect ${token ?? 'guest'}`)
  return { socket, server: await arrived }
}

test('GET /me/list and POST /me/list/sync require valid Bearer token, handle CORS preflight, and work without a chat handle or while chat-banned', async (t) => {
  const app = makeApp(t)

  // Missing or bad token on GET and POST -> 401 (before body parsing even for malformed/>64 KB body).
  const noTokGet = await app.inject({ method: 'GET', url: '/me/list' })
  assert.equal(noTokGet.statusCode, 401)
  assert.deepEqual(noTokGet.json(), { error: 'sign-in-required' })

  const badTokGet = await app.inject({
    method: 'GET',
    url: '/me/list',
    headers: auth('tok-bogus'),
  })
  assert.equal(badTokGet.statusCode, 401)
  assert.deepEqual(badTokGet.json(), { error: 'bad-token' })

  const noTokPost = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: { 'content-type': 'application/json' },
    payload: '{bad json' + 'x'.repeat(70_000),
  })
  assert.equal(noTokPost.statusCode, 401)
  assert.deepEqual(noTokPost.json(), { error: 'sign-in-required' })

  const badTokPost = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-bogus'),
    payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 10 } } },
  })
  assert.equal(badTokPost.statusCode, 401)
  assert.deepEqual(badTokPost.json(), { error: 'bad-token' })

  // OPTIONS preflight allows POST + Authorization + Content-Type for allowed origin only.
  const preflight = await app.inject({
    method: 'OPTIONS',
    url: '/me/list/sync',
    headers: {
      origin: ORIGIN,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    },
  })
  assert.equal(preflight.statusCode, 204)
  assert.equal(preflight.headers['access-control-allow-origin'], ORIGIN)
  assert.match(String(preflight.headers['access-control-allow-methods']), /POST/)
  assert.match(String(preflight.headers['access-control-allow-headers']), /Authorization/)
  assert.match(String(preflight.headers['access-control-allow-headers']), /Content-Type/)
  const badPreflight = await app.inject({
    method: 'OPTIONS',
    url: '/me/list/sync',
    headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
  })
  assert.equal(badPreflight.headers['access-control-allow-origin'], undefined)

  // User with NO row in `users` (no chat handle) can read & sync cleanly.
  const empty = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-a') })
  assert.equal(empty.statusCode, 200)
  assert.deepEqual(empty.json(), { items: {} })

  const sync = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '154587': { status: 'SAVED', favorite: true, updatedAt: 1000 },
        '21': { status: 'WANT', favorite: false, updatedAt: 2000, deleted: true },
      },
    },
  })
  assert.equal(sync.statusCode, 200)
  assert.deepEqual(sync.json(), {
    items: {
      '154587': { status: 'SAVED', favorite: true, updatedAt: 1000 },
      '21': { status: 'WANT', favorite: false, updatedAt: 2000, deleted: true },
    },
  })

  // Response never leaks auth_uid or email.
  assert.equal(sync.body.includes('uid-alice'), false)

  const afterGet = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-a') })
  assert.equal(afterGet.statusCode, 200)
  assert.deepEqual(afterGet.json(), {
    items: {
      '154587': { status: 'SAVED', favorite: true, updatedAt: 1000 },
      '21': { status: 'WANT', favorite: false, updatedAt: 2000, deleted: true },
    },
  })

  // User isolation: Bob sees an empty list, never Alice's.
  const bobGet = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-b') })
  assert.equal(bobGet.statusCode, 200)
  assert.deepEqual(bobGet.json(), { items: {} })

  // Chat-banned user can STILL sync their personal My List.
  await db.pool.query(
    `insert into users (auth_uid, handle, banned_at, banned_reason)
     values ('uid-banned', 'banned_one', now(), 'spam')`,
  )
  const bannedSync = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-banned'),
    payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 500 } } },
  })
  assert.equal(bannedSync.statusCode, 200)
  assert.deepEqual(bannedSync.json(), {
    items: { '1': { status: 'SAVED', favorite: false, updatedAt: 500 } },
  })
})

test('end-to-end roundtrip of bigint timestamps (0, Date.now(), MAX_SAFE_INTEGER) and animeId bounds (1, 999999999) across POST, GET, and list:update', async (t) => {
  const app = makeApp(t, {}, { autoClose: false })
  const url = await listen(t, app)
  const alice = await connectSocket(t, app, url, 'tok-a')
  assert.deepEqual(await ask(alice.socket, 'list:subscribe'), { ok: true })

  const nowTs = 1_797_000_000_000 // > 2^31 - 1 (would crash if jsonb_to_recordset used integer)
  const items = {
    '1': { status: 'SAVED' as const, favorite: false, updatedAt: 0 },
    '154587': { status: 'WANT' as const, favorite: true, updatedAt: nowTs },
    '999999999': {
      status: 'SAVED' as const,
      favorite: false,
      updatedAt: Number.MAX_SAFE_INTEGER,
      deleted: true as const,
    },
  }

  const update = next<{ items: Record<string, { updatedAt: unknown }> }>(
    alice.socket,
    'list:update',
  )
  const postRes = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: { items },
  })
  assert.equal(postRes.statusCode, 200)
  assert.deepEqual(postRes.json(), { items })

  const live = await update
  assert.deepEqual(live, { items })
  assert.equal(typeof live.items['1'].updatedAt, 'number')
  assert.equal(typeof live.items['154587'].updatedAt, 'number')
  assert.equal(typeof live.items['999999999'].updatedAt, 'number')

  const getRes = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-a') })
  assert.equal(getRes.statusCode, 200)
  const got = getRes.json() as { items: Record<string, { updatedAt: unknown }> }
  assert.deepEqual(got, { items })
  assert.equal(typeof got.items['999999999'].updatedAt, 'number')
})

test('POST /me/list/sync implements deterministic LWW and tie-break parity (deleted > SAVED > favorite)', async (t) => {
  const app = makeApp(t)
  const push = (items: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/me/list/sync', headers: auth('tok-a'), payload: { items } })

  // Initial entries at t=1000.
  const init = await push({
    '1': { status: 'WANT', favorite: false, updatedAt: 1000 },
    '2': { status: 'WANT', favorite: false, updatedAt: 1000 },
    '3': { status: 'SAVED', favorite: true, updatedAt: 1000 },
    '4': { status: 'SAVED', favorite: false, updatedAt: 1000 },
  })
  assert.equal(init.statusCode, 200)

  // 1) Older timestamp loses and returns the winning server entry.
  const older = await push({
    '1': { status: 'SAVED', favorite: true, updatedAt: 999 },
  })
  assert.equal(older.statusCode, 200)
  assert.deepEqual(older.json(), {
    items: { '1': { status: 'WANT', favorite: false, updatedAt: 1000 } },
  })

  // 2) Same timestamp tie-breaks: favorite beats !favorite (id 1); SAVED beats WANT (id 2);
  //    deleted beats active SAVED+favorite (id 3); newer timestamp beats deleted (id 4).
  const ties = await push({
    '1': { status: 'WANT', favorite: true, updatedAt: 1000 },
    '2': { status: 'SAVED', favorite: false, updatedAt: 1000 },
    '3': { status: 'WANT', favorite: false, updatedAt: 1000, deleted: true },
    '4': { status: 'SAVED', favorite: false, updatedAt: 1000, deleted: true },
  })
  assert.equal(ties.statusCode, 200)
  assert.deepEqual(ties.json(), {
    items: {
      '1': { status: 'WANT', favorite: true, updatedAt: 1000 },
      '2': { status: 'SAVED', favorite: false, updatedAt: 1000 },
      '3': { status: 'WANT', favorite: false, updatedAt: 1000, deleted: true },
      '4': { status: 'SAVED', favorite: false, updatedAt: 1000, deleted: true },
    },
  })

  // 3) Lower tie-break at same timestamp cannot overwrite higher tie-break, while newer timestamp CAN revive deleted.
  const reverseTies = await push({
    '1': { status: 'WANT', favorite: false, updatedAt: 1000 },
    '2': { status: 'WANT', favorite: true, updatedAt: 1000 },
    '3': { status: 'SAVED', favorite: true, updatedAt: 1000 },
    '4': { status: 'WANT', favorite: true, updatedAt: 1001 },
  })
  assert.equal(reverseTies.statusCode, 200)
  assert.deepEqual(reverseTies.json(), {
    items: {
      '1': { status: 'WANT', favorite: true, updatedAt: 1000 },
      '2': { status: 'SAVED', favorite: false, updatedAt: 1000 },
      '3': { status: 'WANT', favorite: false, updatedAt: 1000, deleted: true },
      '4': { status: 'WANT', favorite: true, updatedAt: 1001 },
    },
  })
})

test('POST /me/list/sync enforces strict HTTP boundaries, exact 65,536-byte limit, 501-item limit, and 500 error redaction', async (t) => {
  const app = makeApp(t)

  // Invalid JSON payloads -> 400 invalid (including multi-key invalid batch and 501 items).
  const batch501: Record<string, { status: 'SAVED'; favorite: boolean; updatedAt: number }> = {}
  for (let i = 1; i <= 501; i++)
    batch501[String(i)] = { status: 'SAVED', favorite: false, updatedAt: i }

  for (const payload of [
    {},
    { items: {} },
    { items: { '0': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
    { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1, deleted: false } } },
    {
      items: {
        '1': { status: 'SAVED', favorite: false, updatedAt: 1 },
        '2': { status: 'DROPPED', favorite: false, updatedAt: 2 },
      },
    },
    { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } }, extra: true },
    { items: batch501 },
  ]) {
    const res = await app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: auth('tok-a'),
      payload,
    })
    assert.equal(res.statusCode, 400)
    assert.deepEqual(res.json(), { error: 'invalid' })
  }

  // Raw HTTP boundary cases: malformed JSON, empty body, raw __proto__ & constructor, wrong Content-Type.
  for (const raw of [
    '{"items":',
    '',
    '{"items":{"__proto__":{"status":"SAVED","favorite":false,"updatedAt":1}}}',
    '{"items":{"constructor":{"status":"SAVED","favorite":false,"updatedAt":1}}}',
  ]) {
    const res = await app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: { ...auth('tok-a'), 'content-type': 'application/json' },
      payload: raw,
    })
    assert.equal(res.statusCode, 400, raw)
    assert.deepEqual(res.json(), { error: 'invalid' })
  }

  const omittedBody = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
  })
  assert.equal(omittedBody.statusCode, 400)
  assert.deepEqual(omittedBody.json(), { error: 'invalid' })

  for (const [ct, expectedStatus] of [
    ['text/plain', 400],
    ['application/x-www-form-urlencoded', 415],
  ] as const) {
    const wrongCt = await app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: { ...auth('tok-a'), 'content-type': ct },
      payload: '{"items":{"1":{"status":"SAVED","favorite":false,"updatedAt":1}}}',
    })
    assert.equal(wrongCt.statusCode, expectedStatus, ct)
    assert.deepEqual(wrongCt.json(), { error: 'invalid' })
  }

  // 500-item batch (~35 KB, > global 4 KB limit) succeeds.
  const batch500: Record<string, { status: 'SAVED'; favorite: boolean; updatedAt: number }> = {}
  for (let i = 1; i <= 500; i++) {
    batch500[String(i)] = { status: 'SAVED', favorite: i % 2 === 0, updatedAt: 1000 + i }
  }
  const ok500 = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: { items: batch500 },
  })
  assert.equal(ok500.statusCode, 200)
  assert.equal(Object.keys(ok500.json().items).length, 500)

  // Exact bodyLimit boundary: 65,536 bytes passes; 65,537 bytes answers 413 invalid.
  const base = JSON.stringify({
    items: { '1': { status: 'SAVED', favorite: false, updatedAt: 5000 } },
  })
  const exact64k = base + ' '.repeat(LIST_SYNC_BODY_LIMIT - base.length)
  assert.equal(Buffer.byteLength(exact64k), LIST_SYNC_BODY_LIMIT)
  const atLimit = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: { ...auth('tok-a'), 'content-type': 'application/json' },
    payload: exact64k,
  })
  assert.equal(atLimit.statusCode, 200)

  const overLimit = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: { ...auth('tok-a'), 'content-type': 'application/json' },
    payload: `${exact64k} `,
  })
  assert.equal(overLimit.statusCode, 413)
  assert.deepEqual(overLimit.json(), { error: 'invalid' })

  // Global 4 KB limit on /me/handle is still enforced.
  const bigHandle = await app.inject({
    method: 'POST',
    url: '/me/handle',
    headers: { ...auth('tok-a'), 'content-type': 'application/json' },
    payload: JSON.stringify({ handle: 'a'.repeat(5000) }),
  })
  assert.equal(bigHandle.statusCode, 413)

  // Database query failures on BOTH GET /me/list and POST /me/list/sync return 500 server-error
  // and log "A database query failed" via DrizzleQueryError without leaking auth_uid anywhere.
  let logged = ''
  const failingPool = {
    query: () => Promise.reject(Object.assign(new Error('db down'), { code: '57P01' })),
    connect: async () => {
      const real = await db.pool.connect()
      const origQuery = real.query.bind(real)
      let failNextList = true
      const wrapped = Object.create(real) as pg.PoolClient
      wrapped.query = ((...args: unknown[]) => {
        const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string })?.text
        if (failNextList && typeof text === 'string' && text.includes('from "list_items"')) {
          failNextList = false
          return Promise.reject(Object.assign(new Error('query boom'), { code: '57P01' }))
        }
        return (origQuery as (...a: unknown[]) => unknown)(...args)
      }) as pg.PoolClient['query']
      wrapped.release = (destroy?: boolean | Error) => real.release(destroy)
      return wrapped
    },
  } as unknown as pg.Pool
  const brokenApp = makeApp(t, {
    pool: failingPool,
    logger: { stream: { write: (line: string) => void (logged += line) } },
  })
  const failGet = await brokenApp.inject({
    method: 'GET',
    url: '/me/list',
    headers: auth('tok-a'),
  })
  assert.equal(failGet.statusCode, 500)
  assert.deepEqual(failGet.json(), { error: 'server-error' })
  assert.equal(failGet.body.includes('uid-alice'), false)

  const failPost = await brokenApp.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
  })
  assert.equal(failPost.statusCode, 500)
  assert.deepEqual(failPost.json(), { error: 'server-error' })
  assert.equal(failPost.body.includes('uid-alice'), false)
  assert.equal(logged.includes('uid-alice'), false)
  assert.equal(
    (logged.match(/"msg":"A database query failed"/g) ?? []).length,
    2,
    'both GET and POST DB query failures must be logged via DrizzleQueryError redaction',
  )
})

test('storage cap prunes oldest tombstones by (updated_at asc, anime_id asc), keeps in-batch winning tombstones, broadcasts active->deleted->pruned, and rolls back >4,000 active rows silently', async (t) => {
  const app = makeApp(t, {}, { autoClose: false })
  const url = await listen(t, app)
  const alice = await connectSocket(t, app, url, 'tok-a')
  assert.deepEqual(await ask(alice.socket, 'list:subscribe'), { ok: true })

  // Seed 3,995 active rows (101..4095) + 5 tombstones with NON-monotonic timestamps relative to
  // anime_id (plus a tie on updated_at = 200 between anime_id 20 and 30), and an older tombstone
  // for uid-bob (updated_at = 1) that must never be touched.
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at, deleted)
     select 'uid-alice', g, 'SAVED', false, 5000, false
     from generate_series(101, $1) g`,
    [100 + LIST_SYNC_MAX_ROWS - 5],
  )
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at, deleted)
     values
       ('uid-alice', 50, 'SAVED', false, 100, true), -- oldest (rank 1)
       ('uid-alice', 30, 'SAVED', false, 200, true), -- tie (rank 3, higher anime_id)
       ('uid-alice', 20, 'SAVED', false, 200, true), -- tie (rank 2, lower anime_id)
       ('uid-alice', 10, 'SAVED', false, 300, true), -- newer (rank 4)
       ('uid-alice', 40, 'SAVED', false, 400, true), -- newest (rank 5)
       ('uid-bob', 1, 'SAVED', false, 1, true),
       ('uid-bob', 50, 'SAVED', true, 5000, false)`, // collides with Alice's pruned anime_id = 50!
  )

  // 1) Adding 2 active items + a stale push for tombstone 50 (updatedAt 50 < 100) prunes the 2
  //    oldest tombstones (50 at t=100, and 20 at t=200 before 30 at t=200), yet STILL returns the
  //    winning tombstone for 50 in the HTTP response so the stale device learns 50 is deleted.
  const updatePrune = next<{ items: Record<string, unknown> }>(alice.socket, 'list:update')
  const pruned = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '50': { status: 'SAVED', favorite: true, updatedAt: 50 },
        '5001': { status: 'SAVED', favorite: false, updatedAt: 9000 },
        '5002': { status: 'SAVED', favorite: false, updatedAt: 9000 },
      },
    },
  })
  assert.equal(pruned.statusCode, 200)
  assert.deepEqual(pruned.json(), {
    items: {
      '50': { status: 'SAVED', favorite: false, updatedAt: 100, deleted: true },
      '5001': { status: 'SAVED', favorite: false, updatedAt: 9000 },
      '5002': { status: 'SAVED', favorite: false, updatedAt: 9000 },
    },
  })
  // Only the two new items changed; stale id 50 was NOT broadcast.
  assert.deepEqual(await updatePrune, {
    items: {
      '5001': { status: 'SAVED', favorite: false, updatedAt: 9000 },
      '5002': { status: 'SAVED', favorite: false, updatedAt: 9000 },
    },
  })
  const { rows: survivingTombs } = await db.pool.query<{ anime_id: number }>(
    `select anime_id from list_items where auth_uid = 'uid-alice' and deleted = true order by updated_at asc, anime_id asc`,
  )
  assert.deepEqual(
    survivingTombs.map((r) => r.anime_id),
    [30, 10, 40],
    'must prune (50, t=100) and (20, t=200) before (30, t=200), keeping [30, 10, 40]',
  )
  // Bob's older tombstone AND Bob's colliding active row (anime_id = 50) are completely untouched.
  const { rows: bobRows } = await db.pool.query<{ anime_id: number; deleted: boolean }>(
    `select anime_id, deleted from list_items where auth_uid = 'uid-bob' order by anime_id asc`,
  )
  assert.deepEqual(bobRows, [
    { anime_id: 1, deleted: true },
    { anime_id: 50, deleted: false },
  ])

  // 1b) Partial-prune rollback: Alice has 3,997 active + 3 tombstones [30, 10, 40]. Pushing an edit
  //     to existing active row 101 PLUS 4 new active rows exceeds 4,000 active -> must roll back
  //     atomically (keeping all 3 tombstones, original row 101, and zero new rows, and emitting no socket event).
  const heardPartialRollback = hearing(alice.socket, alice.server)
  const partialOver = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '101': { status: 'WANT', favorite: true, updatedAt: 9999 },
        '6101': { status: 'SAVED', favorite: false, updatedAt: 9999 },
        '6102': { status: 'SAVED', favorite: false, updatedAt: 9999 },
        '6103': { status: 'SAVED', favorite: false, updatedAt: 9999 },
        '6104': { status: 'SAVED', favorite: false, updatedAt: 9999 },
      },
    },
  })
  assert.equal(partialOver.statusCode, 400)
  assert.deepEqual(partialOver.json(), { error: 'list-cap-exceeded' })
  assert.deepEqual(await heardPartialRollback(), [])
  const { rows: tombsIntact } = await db.pool.query<{ anime_id: number }>(
    `select anime_id from list_items where auth_uid = 'uid-alice' and deleted = true order by updated_at asc, anime_id asc`,
  )
  assert.deepEqual(
    tombsIntact.map((r) => r.anime_id),
    [30, 10, 40],
    'rollback must restore tombstones pruned before ListCapExceeded threw',
  )
  const { rows: row101 } = await db.pool.query<{
    status: string
    favorite: boolean
    updated_at: string
  }>(
    `select status, favorite, updated_at from list_items where auth_uid = 'uid-alice' and anime_id = 101`,
  )
  assert.deepEqual(row101, [{ status: 'SAVED', favorite: false, updated_at: '5000' }])
  const { rows: leakedNew } = await db.pool.query<{ n: number }>(
    `select count(*)::int as n from list_items where auth_uid = 'uid-alice' and anime_id between 6101 and 6104`,
  )
  assert.equal(leakedNew[0].n, 0)

  // 2) Fill 2 of the remaining 3 tombstone slots (pruning 30 and 10, leaving 1 pre-existing tombstone: 40).
  const fillUpdate = next<{ items: Record<string, unknown> }>(alice.socket, 'list:update')
  const filled = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '5003': { status: 'SAVED', favorite: false, updatedAt: 9001 },
        '5004': { status: 'SAVED', favorite: false, updatedAt: 9001 },
      },
    },
  })
  assert.equal(filled.statusCode, 200)
  await fillUpdate

  // 2b) Pre-existing tombstone (40, already deleted: true) updated AND pruned in the same batch as
  //     new active item 5005: HTTP returns both, while list:update emits ONLY 5005 (not 40, since
  //     40 was NOT previously active -> verifies `eq(listItems.deleted, false)` in `wasActive`).
  const tombUpdate = next<{ items: Record<string, unknown> }>(alice.socket, 'list:update')
  const tombPush = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '40': { status: 'SAVED', favorite: false, updatedAt: 401, deleted: true },
        '5005': { status: 'SAVED', favorite: false, updatedAt: 9001 },
      },
    },
  })
  assert.equal(tombPush.statusCode, 200)
  assert.deepEqual(tombPush.json(), {
    items: {
      '40': { status: 'SAVED', favorite: false, updatedAt: 401, deleted: true },
      '5005': { status: 'SAVED', favorite: false, updatedAt: 9001 },
    },
  })
  assert.deepEqual(await tombUpdate, {
    items: { '5005': { status: 'SAVED', favorite: false, updatedAt: 9001 } },
  })

  // 3) At exactly 4,000 active rows, updating an existing active row succeeds (no cap violation).
  const editUpdate = next<{ items: Record<string, unknown> }>(alice.socket, 'list:update')
  const edited = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: { items: { '5005': { status: 'WANT', favorite: true, updatedAt: 9002 } } },
  })
  assert.equal(edited.statusCode, 200)
  await editUpdate

  // 4) At 4,000 active rows, deleting an existing active row (5005) + adding a new active row
  //    (5006) in one batch prunes 5005's tombstone from DB, YET STILL returns both in HTTP and
  //    broadcasts 5005 (deleted: true) + 5006 over list:update so other tabs remove 5005 live.
  const delAddUpdate = next<{ items: Record<string, unknown> }>(alice.socket, 'list:update')
  const delAdd = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '5005': { status: 'WANT', favorite: true, updatedAt: 9003, deleted: true },
        '5006': { status: 'SAVED', favorite: false, updatedAt: 9003 },
      },
    },
  })
  assert.equal(delAdd.statusCode, 200)
  assert.deepEqual(delAdd.json(), {
    items: {
      '5005': { status: 'WANT', favorite: true, updatedAt: 9003, deleted: true },
      '5006': { status: 'SAVED', favorite: false, updatedAt: 9003 },
    },
  })
  assert.deepEqual(await delAddUpdate, {
    items: {
      '5005': { status: 'WANT', favorite: true, updatedAt: 9003, deleted: true },
      '5006': { status: 'SAVED', favorite: false, updatedAt: 9003 },
    },
  })

  // 5) At 4,000 active rows, pushing a brand-new (never-active) tombstone immediately prunes it
  //    from DB, returns it in HTTP, and emits ZERO ghost list:update events.
  const heardSilent = hearing(alice.socket, alice.server)
  const ghostTomb = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '99999': { status: 'SAVED', favorite: false, updatedAt: 9004, deleted: true },
      },
    },
  })
  assert.equal(ghostTomb.statusCode, 200)
  assert.deepEqual(ghostTomb.json(), {
    items: { '99999': { status: 'SAVED', favorite: false, updatedAt: 9004, deleted: true } },
  })

  // 6) Adding a new active item past 4,000 active rows rolls back with 400 invalid and emits ZERO list:update.
  const overCap = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '6001': { status: 'SAVED', favorite: false, updatedAt: 9005 },
      },
    },
  })
  assert.equal(overCap.statusCode, 400)
  assert.deepEqual(overCap.json(), { error: 'list-cap-exceeded' })
  assert.deepEqual(
    await heardSilent(),
    [],
    'self-pruned tombstone and cap rollback emit no list:update',
  )

  const { rows: afterRollback } = await db.pool.query<{
    total: number
    tombs: number
    added: number
  }>(
    `select count(*)::int as total,
            count(*) filter (where deleted)::int as tombs,
            count(*) filter (where anime_id in (6001, 99999))::int as added
     from list_items where auth_uid = 'uid-alice'`,
  )
  assert.deepEqual(afterRollback[0], { total: LIST_SYNC_MAX_ROWS, tombs: 0, added: 0 })
})

test('concurrent POST /me/list/sync requests serialize via per-user advisory lock (both overlapping keys and disjoint batches at the 4,000-row cap)', async (t) => {
  const app = makeApp(t)

  // 1) Overlapping keys converge monotonically.
  const responses = await Promise.all([
    app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: auth('tok-a'),
      payload: {
        items: {
          '10': { status: 'SAVED', favorite: false, updatedAt: 100 },
          '20': { status: 'WANT', favorite: false, updatedAt: 200 },
        },
      },
    }),
    app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: auth('tok-a'),
      payload: {
        items: {
          '20': { status: 'SAVED', favorite: true, updatedAt: 300 },
          '10': { status: 'WANT', favorite: true, updatedAt: 150 },
        },
      },
    }),
  ])
  for (const res of responses) assert.equal(res.statusCode, 200)
  const final = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-a') })
  assert.equal(final.statusCode, 200)
  assert.deepEqual(final.json(), {
    items: {
      '10': { status: 'WANT', favorite: true, updatedAt: 150 },
      '20': { status: 'SAVED', favorite: true, updatedAt: 300 },
    },
  })

  // 2) Disjoint batches racing at the 4,000-row cap: without pg_advisory_xact_lock, READ COMMITTED
  //    would let both transactions see total = 4,000 and commit 4,004 rows.
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at, deleted)
     select 'uid-bob', g, 'SAVED', false, 1000, false
     from generate_series(1, $1) g`,
    [LIST_SYNC_MAX_ROWS - 4],
  )
  const capRace = await Promise.all([
    app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: auth('tok-b'),
      payload: {
        items: {
          '9001': { status: 'SAVED', favorite: false, updatedAt: 2000 },
          '9002': { status: 'SAVED', favorite: false, updatedAt: 2000 },
          '9003': { status: 'SAVED', favorite: false, updatedAt: 2000 },
          '9004': { status: 'SAVED', favorite: false, updatedAt: 2000 },
        },
      },
    }),
    app.inject({
      method: 'POST',
      url: '/me/list/sync',
      headers: auth('tok-b'),
      payload: {
        items: {
          '9101': { status: 'SAVED', favorite: false, updatedAt: 2000 },
          '9102': { status: 'SAVED', favorite: false, updatedAt: 2000 },
          '9103': { status: 'SAVED', favorite: false, updatedAt: 2000 },
          '9104': { status: 'SAVED', favorite: false, updatedAt: 2000 },
        },
      },
    }),
  ])
  assert.deepEqual(
    capRace.map((r) => r.statusCode).sort((a, b) => a - b),
    [200, 400],
    'one concurrent disjoint batch must win (200) and the second must roll back (400)',
  )
  const { rows: bobCount } = await db.pool.query<{ total: number }>(
    `select count(*)::int as total from list_items where auth_uid = 'uid-bob'`,
  )
  assert.equal(bobCount[0].total, LIST_SYNC_MAX_ROWS)
})

test('REST rate limit enforces shared per-user list quota across GET /me/list and POST /me/list/sync with 429 and Retry-After', async (t) => {
  let now = 1000
  const app = makeApp(t, {
    now: () => now,
    restLimits: { list: { limit: 2, windowMs: 60_000 } },
  })
  const r1 = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-a') })
  assert.equal(r1.statusCode, 200)
  const r2 = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: { items: { '1': { status: 'SAVED', favorite: false, updatedAt: 1 } } },
  })
  assert.equal(r2.statusCode, 200)

  const r3 = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: { items: { '2': { status: 'SAVED', favorite: false, updatedAt: 2 } } },
  })
  assert.equal(r3.statusCode, 429)
  assert.equal(r3.json().error, 'rate-limited')
  assert.ok(Number(r3.headers['retry-after']) >= 1)

  // Another user is NOT affected by Alice's per-user list limit.
  const bob = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-b') })
  assert.equal(bob.statusCode, 200)

  now += 61_000
  const recovered = await app.inject({ method: 'GET', url: '/me/list', headers: auth('tok-a') })
  assert.equal(recovered.statusCode, 200)
})

test('Socket.IO list:subscribe/unsubscribe enforce auth, zero-arg validation, expiry boundaries, user isolation, 5 chat room slots, and changed-only broadcasts', async (t) => {
  const timers = fakeTimers(100_000)
  const app = makeApp(t, { timers }, { autoClose: false })
  const url = await listen(t, app)

  const guest = await connectSocket(t, app, url)
  const alice1 = await connectSocket(t, app, url, 'tok-a')
  const alice2 = await connectSocket(t, app, url, 'tok-a')
  const bob = await connectSocket(t, app, url, 'tok-b')
  const expUser = await connectSocket(t, app, url, 'tok-exp')

  // 1. Auth, zero-arg validation (both 1-arg AND multi-arg), and signed-out unsubscribe.
  assert.deepEqual(await ask(guest.socket, 'list:subscribe'), { error: 'sign-in-required' })
  assert.deepEqual(await ask(guest.socket, 'list:unsubscribe'), { ok: true })
  assert.deepEqual(await ask(guest.socket, 'list:subscribe', 'a', 'b'), { error: 'invalid' })
  assert.deepEqual(await ask(alice1.socket, 'list:subscribe', { uid: 'uid-bob' }), {
    error: 'invalid',
  })
  assert.deepEqual(await ask(alice1.socket, 'list:subscribe', { uid: 'uid-bob' }, 'extra'), {
    error: 'invalid',
  })
  assert.deepEqual(await ask(alice1.socket, 'list:unsubscribe', { uid: 'uid-bob' }), {
    error: 'invalid',
  })
  assert.deepEqual(await ask(alice1.socket, 'list:unsubscribe', 'a', 'b'), { error: 'invalid' })

  // 2. Manual join/leave of sync:<uid> is refused as invalid by chat roomEvents.
  assert.deepEqual(await ask(bob.socket, 'join', { roomKey: 'sync:uid-alice' }), {
    error: 'invalid',
  })
  assert.deepEqual(await ask(bob.socket, 'leave', { roomKey: 'sync:uid-alice' }), {
    error: 'invalid',
  })

  // 3. Exact expiry boundary (endsAt = (1000 + 5) * 1000 = 1_005_000): at endsAt is still allowed,
  //    endsAt + 1 is refused token-expired without joining, and firing endAtExpiry disconnects it.
  timers.setTo(1_005_000)
  assert.deepEqual(await ask(expUser.socket, 'list:subscribe'), { ok: true })
  assert.deepEqual(await ask(expUser.socket, 'list:unsubscribe'), { ok: true })
  timers.setTo(1_005_001)
  assert.deepEqual(await ask(expUser.socket, 'list:subscribe'), { error: 'token-expired' })
  assert.equal(expUser.server.rooms.has('sync:uid-exp'), false)
  // Unsubscribe while expired is still safe/idempotent.
  assert.deepEqual(await ask(expUser.socket, 'list:unsubscribe'), { ok: true })
  const expDisconnected = next<string>(expUser.socket, 'disconnect')
  timers.runTo(1_005_001)
  assert.equal(await expDisconnected, 'io server disconnect')

  // 4. Subscribe is idempotent, works without ack (verified directly on server rooms), and NEVER
  //    consumes any of the 5 chat room slots (both subscribe-before-join and join-5-before-subscribe).
  assert.deepEqual(await ask(alice1.socket, 'list:subscribe'), { ok: true })
  assert.deepEqual(await ask(alice1.socket, 'list:subscribe'), { ok: true })
  alice2.socket.emit('list:subscribe') // no-ack emit actually joins sync:uid-alice
  assert.deepEqual(await ask(alice2.socket, 'leave', { roomKey: 'anime:999:all' }), { ok: true })
  assert.equal(alice2.server.rooms.has('sync:uid-alice'), true)
  for (let i = 1; i <= 5; i++) {
    assert.deepEqual(await ask(alice1.socket, 'join', { roomKey: `anime:${i}:all` }), { ok: true })
  }
  assert.deepEqual(await ask(alice1.socket, 'join', { roomKey: 'anime:6:all' }), {
    error: 'too-many-rooms',
  })
  for (let i = 1; i <= 5; i++) {
    assert.deepEqual(await ask(bob.socket, 'join', { roomKey: `anime:${i}:all` }), { ok: true })
  }
  assert.deepEqual(await ask(bob.socket, 'list:subscribe'), { ok: true })

  // 5. Pushing a change for Alice fans out to BOTH alice1 and alice2, and NEVER to Bob.
  const heardByBob = hearing(bob.socket, bob.server)
  const update1a = next<{ items: Record<string, unknown> }>(alice1.socket, 'list:update')
  const update1b = next<{ items: Record<string, unknown> }>(alice2.socket, 'list:update')
  const pushRes = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '154587': { status: 'SAVED', favorite: true, updatedAt: 5000 },
      },
    },
  })
  assert.equal(pushRes.statusCode, 200)
  const expected1 = { items: { '154587': { status: 'SAVED', favorite: true, updatedAt: 5000 } } }
  assert.deepEqual(await update1a, expected1)
  assert.deepEqual(await update1b, expected1)

  // 6. Mixed batch (1 winning tombstone + 1 stale losing entry): HTTP returns BOTH winning rows,
  //    while list:update emits ONLY the changed tombstone (never the unchanged stale row).
  const mixedUpdate1 = next<{ items: Record<string, unknown> }>(alice1.socket, 'list:update')
  const mixedUpdate2 = next<{ items: Record<string, unknown> }>(alice2.socket, 'list:update')
  const mixedRes = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '154587': { status: 'WANT', favorite: false, updatedAt: 4999 }, // loses
        '99': { status: 'SAVED', favorite: false, updatedAt: 5500, deleted: true }, // wins
      },
    },
  })
  assert.equal(mixedRes.statusCode, 200)
  assert.deepEqual(mixedRes.json(), {
    items: {
      '99': { status: 'SAVED', favorite: false, updatedAt: 5500, deleted: true },
      '154587': { status: 'SAVED', favorite: true, updatedAt: 5000 },
    },
  })
  const expectedMixed = {
    items: { '99': { status: 'SAVED', favorite: false, updatedAt: 5500, deleted: true } },
  }
  assert.deepEqual(await mixedUpdate1, expectedMixed)
  assert.deepEqual(await mixedUpdate2, expectedMixed)

  // 7. Pushing an older OR identical replay batch returns 200 + winning rows and emits ZERO list:update.
  const heardByAlice2 = hearing(alice2.socket, alice2.server)
  const olderRes = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '154587': { status: 'WANT', favorite: false, updatedAt: 4999 },
      },
    },
  })
  assert.equal(olderRes.statusCode, 200)
  assert.deepEqual(olderRes.json(), expected1)

  const replayRes = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '154587': { status: 'SAVED', favorite: true, updatedAt: 5000 },
      },
    },
  })
  assert.equal(replayRes.statusCode, 200)
  assert.deepEqual(replayRes.json(), expected1)

  // 8. Unsubscribing without ack actually leaves sync:uid-alice (and with-ack is idempotent).
  alice2.socket.emit('list:unsubscribe')
  assert.deepEqual(await ask(alice2.socket, 'leave', { roomKey: 'anime:999:all' }), { ok: true })
  assert.equal(alice2.server.rooms.has('sync:uid-alice'), false)
  assert.deepEqual(await ask(alice2.socket, 'list:unsubscribe'), { ok: true })
  const updateAlice1 = next<{ items: Record<string, unknown> }>(alice1.socket, 'list:update')
  const push2 = await app.inject({
    method: 'POST',
    url: '/me/list/sync',
    headers: auth('tok-a'),
    payload: {
      items: {
        '21': { status: 'WANT', favorite: false, updatedAt: 6000 },
      },
    },
  })
  assert.equal(push2.statusCode, 200)
  assert.deepEqual(await updateAlice1, {
    items: { '21': { status: 'WANT', favorite: false, updatedAt: 6000 } },
  })

  assert.deepEqual(await heardByBob(), [], 'Bob must never receive Alice list updates')
  assert.deepEqual(
    await heardByAlice2(),
    [],
    'No-op, identical replay, or unsubscribed socket must not receive updates',
  )
})

test('list:subscribe works with real timers and a token with a real future exp', async (t) => {
  const app = makeApp(t, { timers: REAL_TIMERS }, { autoClose: false })
  const url = await listen(t, app)
  const { socket } = await connectSocket(t, app, url, 'tok-future')
  assert.deepEqual(await ask(socket, 'list:subscribe'), { ok: true })
  assert.deepEqual(await ask(socket, 'list:unsubscribe'), { ok: true })
})
