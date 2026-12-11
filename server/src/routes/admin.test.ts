import assert from 'node:assert/strict'
import { after, before, beforeEach, test, type TestContext } from 'node:test'
import { buildApp } from '../app.ts'
import { BadToken, type Verify } from '../auth/verify.ts'
import { report } from '../moderation/reports.ts'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import { ask, client, connected, listen, next, ORIGIN } from '../testing/sockets.ts'
import { LIST_PAGE, REPORT_PAGE } from './admin.ts'

const TOKENS: Record<string, string> = {
  'tok-owner': 'uid-owner',
  'tok-owner2': 'uid-owner2',
  'tok-mod': 'uid-mod',
  'tok-mod2': 'uid-mod2',
  'tok-aki': 'uid-aki',
  'tok-rei': 'uid-rei',
  'tok-sora': 'uid-sora',
  'tok-kiri': 'uid-kiri',
  'tok-nao': 'uid-nao',
  'tok-mio': 'uid-mio',
  'tok-hoshi': 'uid-hoshi',
  'tok-no-row': 'uid-no-row',
  'tok-banned-mod': 'uid-banned-mod',
  'tok-timed-mod': 'uid-timed-mod',
  'tok-expired-mod': 'uid-expired-mod',
  'tok-banned-user': 'uid-banned-user',
  'tok-timed-rep': 'uid-timed-rep',
  'tok-exp-rep': 'uid-exp-rep',
}

const verify: Verify = async (token) => {
  const uid = TOKENS[token]
  if (!uid) throw new BadToken('unknown test token')
  return { uid }
}

const ALL_UIDS = Object.values(TOKENS)
const FORBIDDEN_KEY = /auth_?uid|actor_?uid|target_user_id|email/i

function assertNoForbiddenKeys(value: unknown, label: string) {
  if (Array.isArray(value)) {
    for (const item of value) assertNoForbiddenKeys(item, label)
    return
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assert.ok(!FORBIDDEN_KEY.test(k), `${label}: leaked sensitive key ${k}`)
      assertNoForbiddenKeys(v, label)
    }
  }
}

function assertNoUidLeak(body: string, label: string) {
  for (const uid of ALL_UIDS) {
    assert.ok(!body.includes(uid), `${label}: leaked uid ${uid} in response: ${body}`)
  }
  assertNoForbiddenKeys(JSON.parse(body), label)
}

let db: TestDatabase
before(async () => {
  db = await testDatabase()
})
beforeEach(async () => {
  await db.pool.query('truncate admin_actions, reports, messages, users restart identity cascade')
})
after(async () => {
  await db?.close()
})

function makeApp(t: TestContext, opts: { ownerUids?: string[] } = {}) {
  const app = buildApp({
    adminOwnerUids: opts.ownerUids ?? ['uid-owner', 'uid-owner2'],
    corsOrigins: [ORIGIN],
    pool: db.pool,
    verify,
  })
  t.after(() => app.close())
  return app
}

const req = (
  app: ReturnType<typeof buildApp>,
  method: 'GET' | 'POST',
  url: string,
  token?: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) =>
  app.inject({
    method,
    url,
    headers: { origin: ORIGIN, ...(token && { authorization: `Bearer ${token}` }), ...headers },
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  })

test('every /admin/* route enforces 401/403, timed-ban admin expiry, and CORS headers', async (t) => {
  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at, banned_until) values
       ('uid-aki', 'aki', 'user', null, null),
       ('uid-banned-mod', 'bad_mod', 'admin', now(), null),
       ('uid-timed-mod', 'timed_mod', 'admin', now(), now() + interval '1 hour'),
       ('uid-expired-mod', 'exp_mod', 'admin', now() - interval '2 hours', now() - interval '1 minute')`,
  )
  const app = makeApp(t)
  const endpoints: Array<['GET' | 'POST', string, unknown?]> = [
    ['GET', '/admin/me'],
    ['GET', '/admin/reports'],
    ['POST', '/admin/messages/1/hide'],
    ['POST', '/admin/messages/1/unhide'],
    ['POST', '/admin/messages/1/dismiss-reports'],
    ['GET', '/admin/rooms/anime:1:all/messages'],
    ['GET', '/admin/users'],
    ['GET', '/admin/users/aki/messages'],
    ['POST', '/admin/users/aki/ban', { reason: 'test', durationHours: null }],
    ['POST', '/admin/users/aki/unban'],
    ['POST', '/admin/users/aki/role', { role: 'admin' }],
    ['GET', '/admin/actions'],
  ]
  for (const [method, url, body] of endpoints) {
    const noTok = await req(app, method, url, undefined, body)
    assert.deepEqual([noTok.statusCode, noTok.json()], [401, { error: 'sign-in-required' }], url)

    const badTok = await req(app, method, url, 'bogus', body)
    assert.deepEqual([badTok.statusCode, badTok.json()], [401, { error: 'bad-token' }], url)

    for (const [label, tok] of [
      ['regular user', 'tok-aki'],
      ['signed-in user with no db row', 'tok-no-row'],
      ['permanently banned admin', 'tok-banned-mod'],
      ['active timed-ban admin', 'tok-timed-mod'],
    ] as const) {
      const res = await req(app, method, url, tok, body)
      assert.deepEqual(
        [res.statusCode, res.json()],
        [403, { error: 'forbidden' }],
        `${method} ${url} (${label})`,
      )
      assert.equal(res.headers['access-control-allow-origin'], ORIGIN)
      assert.equal(res.headers.vary, 'Origin')
    }
  }

  // DB admin with an EXPIRED timed ban regains active admin access.
  const expRes = await req(app, 'GET', '/admin/me', 'tok-expired-mod')
  assert.equal(expRes.statusCode, 200, expRes.body)
  assertNoUidLeak(expRes.body, 'expired mod /admin/me')
  assert.equal(expRes.json().role, 'admin')
  assert.equal(expRes.json().handle, 'exp_mod')

  // CORS headers present on 400 and 404 for allowed origin, absent for disallowed origin.
  const bad400 = await req(app, 'POST', '/admin/messages/0/hide', 'tok-owner')
  assert.deepEqual([bad400.statusCode, bad400.json()], [400, { error: 'invalid' }])
  assert.equal(bad400.headers['access-control-allow-origin'], ORIGIN)
  assert.equal(bad400.headers.vary, 'Origin')

  const bad404 = await req(app, 'POST', '/admin/messages/999999/hide', 'tok-owner')
  assert.deepEqual([bad404.statusCode, bad404.json()], [404, { error: 'not-found' }])
  assert.equal(bad404.headers['access-control-allow-origin'], ORIGIN)

  const evil = await req(app, 'GET', '/admin/me', 'tok-aki', undefined, {
    origin: 'https://evil.example',
  })
  assert.equal(evil.statusCode, 403)
  assert.equal(evil.headers['access-control-allow-origin'], undefined)
})

test('GET /admin/me returns accurate roles, handles, and deduplicated live stats', async (t) => {
  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at, banned_until) values
       ('uid-owner2', 'boss2', 'admin', null, null),
       ('uid-mod', 'mod_one', 'admin', null, null),
       ('uid-expired-mod', 'exp_mod', 'admin', now() - interval '2 hours', now() - interval '1 minute'),
       ('uid-banned-mod', 'bad_mod', 'admin', now(), null),
       ('uid-aki', 'aki', 'user', now(), now() + interval '1 hour'),
       ('uid-rei', 'rei', 'user', now() - interval '2 hours', now() - interval '1 minute'),
       ('uid-sora', 'sora', 'user', null, null)`,
  )
  const { rows: msgs } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body, hidden_at)
     select 'anime:1:all', id, v.body, v.hidden
     from users, (values
       ('open reported', null::timestamptz),
       ('dismissed only', null::timestamptz),
       ('banned reporter only', null::timestamptz),
       ('already hidden', now())
     ) as v(body, hidden)
     where auth_uid = 'uid-sora'
     returning id`,
  )
  const [mOpen, mDismissed, mBannedOnly] = msgs.map((r) => Number(r.id))
  // Two active reports on mOpen (expired-ban rei + active mod_one) must count as 1 distinct message!
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason, dismissed_at)
     select $1, id, 'spam', null from users where auth_uid in ('uid-rei', 'uid-mod')`,
    [mOpen],
  )
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason, dismissed_at)
     select $1, id, 'spam', now() from users where auth_uid = 'uid-mod'`,
    [mDismissed],
  )
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason, dismissed_at)
     select $1, id, 'abuse', null from users where auth_uid = 'uid-aki'`,
    [mBannedOnly],
  )

  const app = makeApp(t)
  // Handleless owner: role 'owner', handle null.
  // stats.admins = 2 owners (uid-owner handleless + uid-owner2 deduplicated even with role='admin')
  //                + 2 active DB admins (uid-mod + uid-expired-mod) = 4 (uid-banned-mod excluded).
  // stats.activeBans = uid-banned-mod (perm) + uid-aki (active timed) = 2 (uid-expired-mod & uid-rei expired).
  // stats.openReports = 1 distinct message (2 active reports on mOpen; mDismissed dismissed; mBannedOnly from active-banned aki).
  // stats.hiddenMessages = 1.
  const owner1 = await req(app, 'GET', '/admin/me', 'tok-owner')
  assert.equal(owner1.statusCode, 200, owner1.body)
  assertNoUidLeak(owner1.body, 'GET /admin/me handleless owner')
  assert.deepEqual(owner1.json(), {
    role: 'owner',
    handle: null,
    stats: { openReports: 1, hiddenMessages: 1, activeBans: 2, admins: 4 },
  })

  // Owner with a users row gets handle: 'boss2' and role: 'owner'.
  const owner2 = await req(app, 'GET', '/admin/me', 'tok-owner2')
  assert.equal(owner2.statusCode, 200)
  assertNoUidLeak(owner2.body, 'GET /admin/me owner with handle')
  assert.equal(owner2.json().role, 'owner')
  assert.equal(owner2.json().handle, 'boss2')

  // Regular DB admin gets role: 'admin' and handle: 'mod_one'.
  const mod = await req(app, 'GET', '/admin/me', 'tok-mod')
  assert.equal(mod.statusCode, 200)
  assertNoUidLeak(mod.body, 'GET /admin/me db admin')
  assert.equal(mod.json().role, 'admin')
  assert.equal(mod.json().handle, 'mod_one')
})

test('reports queue, timed/perm banned reporters, author roles, live hide, auto-hide confirm, unhide reset, dismiss, and room history', async (t) => {
  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at, banned_until) values
       ('uid-owner2', 'boss2', 'user', null, null),
       ('uid-mod', 'mod_one', 'admin', null, null),
       ('uid-aki', 'aki', 'user', null, null),
       ('uid-rei', 'rei', 'user', null, null),
       ('uid-sora', 'sora', 'user', null, null),
       ('uid-kiri', 'kiri', 'user', null, null),
       ('uid-nao', 'nao', 'user', null, null),
       ('uid-mio', 'mio', 'user', null, null),
       ('uid-hoshi', 'hoshi', 'user', null, null),
       ('uid-banned-user', 'banned_u', 'user', now(), null),
       ('uid-timed-rep', 'timed_rep', 'user', now(), now() + interval '1 hour'),
       ('uid-exp-rep', 'exp_rep', 'user', now() - interval '2 hours', now() - interval '1 minute')`,
  )
  const { rows: msgs } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body, spoiler)
     select v.room, u.id, v.body, v.spoiler
     from (values
       (1, 'uid-aki', 'anime:154587:ep:5', 'untagged ending spoiler', false),
       (2, 'uid-aki', 'anime:154587:ep:5', 'second reported post', true),
       (3, 'uid-aki', 'anime:154587:ep:5', 'auto-hidden candidate', false),
       (4, 'uid-aki', 'anime:154587:ep:5', 'auto-hidden confirm hide', false),
       (5, 'uid-banned-user', 'anime:154587:ep:5', 'banned author banned reporter only', false),
       (6, 'uid-owner2', 'anime:154587:ep:5', 'owner post', false),
       (7, 'uid-mod', 'anime:154587:ep:5', 'admin post', false),
       (8, 'uid-aki', 'anime:154587:ep:5', 'clean zero-report post', false),
       (9, 'uid-aki', 'anime:999:all', 'other room post', false)
     ) as v(ord, uid, room, body, spoiler)
     join users u on u.auth_uid = v.uid
     order by v.ord
     returning id`,
  )
  const [m1, m2, mAuto, mAutoConfirm, mBannedOnly, mOwner, mAdmin, mClean, mOtherRoom] = msgs.map(
    (r) => Number(r.id),
  )

  // m1: 2 active reports (rei + expired-timed-ban exp_rep) + 2 excluded banned reports (perm banned_u + active timed_rep)
  await report(db.pool, 'uid-rei', { id: m1, reason: 'spoiler' })
  await report(db.pool, 'uid-exp-rep', { id: m1, reason: 'abuse' })
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason)
     select $1, id, 'other' from users where auth_uid = 'uid-banned-user'`,
    [m1],
  )
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason)
     select $1, id, 'spam' from users where auth_uid = 'uid-timed-rep'`,
    [m1],
  )
  // m2: 2 active reports (rei, sora)
  await report(db.pool, 'uid-rei', { id: m2, reason: 'spam' })
  await report(db.pool, 'uid-sora', { id: m2, reason: 'other' })
  // mBannedOnly (authored by banned_u): reported ONLY by active timed_rep (must NOT appear in open queue)
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason)
     select $1, id, 'spam' from users where auth_uid = 'uid-timed-rep'`,
    [mBannedOnly],
  )
  // Report owner's and admin's messages once so authorRole ('owner', 'admin') is verified in /admin/reports & /rooms
  await report(db.pool, 'uid-rei', { id: mOwner, reason: 'other' })
  await report(db.pool, 'uid-rei', { id: mAdmin, reason: 'other' })
  // mAuto & mAutoConfirm: 3 distinct reports -> both auto-hidden, yet remain in status=open until admin reviews
  for (const mid of [mAuto, mAutoConfirm]) {
    await report(db.pool, 'uid-rei', { id: mid, reason: 'spoiler' })
    await report(db.pool, 'uid-sora', { id: mid, reason: 'spoiler' })
    const autoHide = await report(db.pool, 'uid-kiri', { id: mid, reason: 'spoiler' })
    assert.deepEqual(autoHide, { hidden: { id: mid, roomKey: 'anime:154587:ep:5' } })
  }

  const app = makeApp(t)
  const url = await listen(t, app)
  const viewer = client(t, url)
  await connected(viewer)
  await ask(viewer, 'join', { roomKey: 'anime:154587:ep:5' })
  let hiddenEventsReceived = 0
  viewer.on('message:hidden', () => {
    hiddenEventsReceived++
  })

  // Default omitted status === status=open: excludes mBannedOnly (only reported by active timed_rep)
  const defaultQ = await req(app, 'GET', '/admin/reports', 'tok-owner')
  assert.equal(defaultQ.statusCode, 200, defaultQ.body)
  assertNoUidLeak(defaultQ.body, 'GET /admin/reports default')
  const openQ = await req(app, 'GET', '/admin/reports?status=open', 'tok-owner')
  assert.deepEqual(defaultQ.json(), openQ.json())
  const openItems = openQ.json().items
  assert.deepEqual(
    openItems.map((x: { id: number }) => x.id),
    [mAdmin, mOwner, mAutoConfirm, mAuto, m2, m1],
  )
  assert.equal(openQ.json().nextBefore, null)

  // Verify authorRole ('owner', 'admin', 'user') and timed/expired/perm reporterBanned flags
  assert.equal(openItems.find((x: { id: number }) => x.id === mOwner).authorRole, 'owner')
  assert.equal(openItems.find((x: { id: number }) => x.id === mAdmin).authorRole, 'admin')
  const item1 = openItems.find((x: { id: number }) => x.id === m1)
  assert.equal(item1.roomKey, 'anime:154587:ep:5')
  assert.equal(item1.handle, 'aki')
  assert.equal(item1.body, 'untagged ending spoiler')
  assert.equal(item1.spoiler, false)
  assert.equal(item1.hiddenAt, null)
  assert.equal(item1.authorBanned, false)
  assert.equal(item1.authorRole, 'user')
  assert.ok(!Number.isNaN(Date.parse(item1.createdAt)))
  assert.deepEqual(
    item1.reports.map(
      (r: {
        reason: string
        reporterHandle: string
        reporterBanned: boolean
        dismissedAt: string | null
      }) => [r.reason, r.reporterHandle, r.reporterBanned, r.dismissedAt],
    ),
    [
      ['spoiler', 'rei', false, null],
      ['abuse', 'exp_rep', false, null],
      ['other', 'banned_u', true, null],
      ['spam', 'timed_rep', true, null],
    ],
  )
  assert.notEqual(openItems.find((x: { id: number }) => x.id === mAuto).hiddenAt, null)

  // mBannedOnly (authored by banned_u, reported only by active timed_rep) appears in status=resolved with authorBanned: true
  const resolvedBefore = await req(app, 'GET', '/admin/reports?status=resolved', 'tok-owner')
  assert.equal(resolvedBefore.statusCode, 200)
  assertNoUidLeak(resolvedBefore.body, 'GET /admin/reports?status=resolved')
  assert.deepEqual(
    resolvedBefore.json().items.map((x: { id: number }) => x.id),
    [mBannedOnly],
  )
  assert.equal(resolvedBefore.json().items[0].authorBanned, true)
  assert.equal(resolvedBefore.json().items[0].reports[0].reporterBanned, true)

  // Verify room messages BEFORE hiding m1: openReports on m1 = 2 (rei + exp_rep; excludes banned_u & timed_rep),
  // authorRole ('owner', 'admin', 'user'), authorBanned: true on mBannedOnly, excludes other room
  const adminRoomPre = await req(app, 'GET', '/admin/rooms/anime:154587:ep:5/messages', 'tok-owner')
  assert.equal(adminRoomPre.statusCode, 200, adminRoomPre.body)
  assertNoUidLeak(adminRoomPre.body, 'GET /admin/rooms')
  const roomMsgs = adminRoomPre.json().messages as Array<{
    id: number
    hiddenAt: string | null
    openReports: number
    authorRole: string
    authorBanned: boolean
  }>
  assert.deepEqual(
    roomMsgs.map((m) => m.id),
    [mClean, mAdmin, mOwner, mBannedOnly, mAutoConfirm, mAuto, m2, m1],
  )
  assert.ok(!roomMsgs.some((m) => m.id === mOtherRoom))
  assert.equal(roomMsgs.find((m) => m.id === m1)?.openReports, 2)
  assert.equal(roomMsgs.find((m) => m.id === mBannedOnly)?.openReports, 0)
  assert.equal(roomMsgs.find((m) => m.id === mBannedOnly)?.authorBanned, true)
  assert.equal(roomMsgs.find((m) => m.id === mOwner)?.authorRole, 'owner')
  assert.equal(roomMsgs.find((m) => m.id === mAdmin)?.authorRole, 'admin')
  assert.equal(roomMsgs.find((m) => m.id === mClean)?.authorRole, 'user')

  // Manual hide on m1 broadcasts message:hidden, dismisses its 4 non-dismissed reports, moves it out of open queue
  const hiddenEvent = next<{ id: number; roomKey: string }>(viewer, 'message:hidden')
  const hideRes = await req(app, 'POST', `/admin/messages/${m1}/hide`, 'tok-owner')
  assert.equal(hideRes.statusCode, 200, hideRes.body)
  assertNoUidLeak(hideRes.body, 'POST hide')
  assert.deepEqual(hideRes.json(), { ok: true, alreadyHidden: false, dismissedReports: 4 })
  assert.deepEqual(await hiddenEvent, { id: m1, roomKey: 'anime:154587:ep:5' })
  assert.equal(hiddenEventsReceived, 1)

  // Calling /hide on an already AUTO-HIDDEN message (mAutoConfirm) resolves its 3 open reports
  // WITHOUT emitting a duplicate message:hidden broadcast, and logs hide_message with alreadyHidden: true
  const confirmAutoHide = await req(
    app,
    'POST',
    `/admin/messages/${mAutoConfirm}/hide`,
    'tok-owner',
  )
  assert.equal(confirmAutoHide.statusCode, 200, confirmAutoHide.body)
  assert.deepEqual(confirmAutoHide.json(), { ok: true, alreadyHidden: true, dismissedReports: 3 })
  // Second /hide on mAutoConfirm (and on m1) is a pure idempotent no-op (0 dismissed, 0 audit, 0 broadcast)
  const confirmRetry = await req(app, 'POST', `/admin/messages/${mAutoConfirm}/hide`, 'tok-owner')
  assert.deepEqual(
    [confirmRetry.statusCode, confirmRetry.json()],
    [200, { ok: true, alreadyHidden: true, dismissedReports: 0 }],
  )
  const hideAgain = await req(app, 'POST', `/admin/messages/${m1}/hide`, 'tok-owner', {})
  assert.deepEqual(
    [hideAgain.statusCode, hideAgain.json()],
    [200, { ok: true, alreadyHidden: true, dismissedReports: 0 }],
  )
  // Flush socket round-trip so any stray broadcast would arrive before asserting count === 1
  await ask(viewer, 'leave', { roomKey: 'anime:154587:ep:5' })
  assert.equal(hiddenEventsReceived, 1)

  // Manual hide on 0-report mClean moves it into status=resolved (hidden with reports: [])
  const hideClean = await req(app, 'POST', `/admin/messages/${mClean}/hide`, 'tok-owner')
  assert.deepEqual(
    [hideClean.statusCode, hideClean.json()],
    [200, { ok: true, alreadyHidden: false, dismissedReports: 0 }],
  )

  // Public room history excludes hidden m1, mAuto, mAutoConfirm, mClean
  const pubHist = (
    await app.inject({ method: 'GET', url: '/rooms/anime:154587:ep:5/messages' })
  ).json()
  assert.deepEqual(
    pubHist.messages.map((m: { id: number }) => m.id),
    [mAdmin, mOwner, mBannedOnly, m2],
  )

  // Unhide auto-hidden mAuto -> returns to public history and dismisses all 3 reports
  const unhideRes = await req(app, 'POST', `/admin/messages/${mAuto}/unhide`, 'tok-owner')
  assert.equal(unhideRes.statusCode, 200, unhideRes.body)
  assertNoUidLeak(unhideRes.body, 'POST unhide')
  assert.deepEqual(unhideRes.json(), { ok: true, alreadyVisible: false, dismissedReports: 3 })
  const unhideAgain = await req(app, 'POST', `/admin/messages/${mAuto}/unhide`, 'tok-owner')
  assert.deepEqual(
    [unhideAgain.statusCode, unhideAgain.json()],
    [200, { ok: true, alreadyVisible: true, dismissedReports: 0 }],
  )
  const pubAfterUnhide = (
    await app.inject({ method: 'GET', url: '/rooms/anime:154587:ep:5/messages' })
  ).json()
  assert.ok(pubAfterUnhide.messages.some((m: { id: number }) => m.id === mAuto))

  // CRITICAL INVARIANT: 4th distinct user reporting unhidden mAuto must NOT instantly re-hide it!
  assert.deepEqual(await report(db.pool, 'uid-nao', { id: mAuto, reason: 'spoiler' }), {
    hidden: undefined,
  })
  assert.deepEqual(await report(db.pool, 'uid-mio', { id: mAuto, reason: 'spoiler' }), {
    hidden: undefined,
  })
  // 3rd NEW active report (hoshi) DOES auto-hide it again
  assert.deepEqual(await report(db.pool, 'uid-hoshi', { id: mAuto, reason: 'spoiler' }), {
    hidden: { id: mAuto, roomKey: 'anime:154587:ep:5' },
  })
  // Clear remaining open reports (mAuto, m2, mOwner, mAdmin)
  assert.deepEqual(
    (await req(app, 'POST', `/admin/messages/${mAuto}/dismiss-reports`, 'tok-owner')).json(),
    { ok: true, dismissedReports: 3 },
  )
  const disM2 = await req(app, 'POST', `/admin/messages/${m2}/dismiss-reports`, 'tok-owner')
  assert.equal(disM2.statusCode, 200, disM2.body)
  assertNoUidLeak(disM2.body, 'POST dismiss-reports')
  assert.deepEqual(disM2.json(), { ok: true, dismissedReports: 2 })
  // Idempotent second dismiss on m2 writes no audit entry
  assert.deepEqual(
    (await req(app, 'POST', `/admin/messages/${m2}/dismiss-reports`, 'tok-owner')).json(),
    { ok: true, dismissedReports: 0 },
  )
  // Next report on m2 after dismissal does NOT auto-hide
  assert.deepEqual(await report(db.pool, 'uid-nao', { id: m2, reason: 'spam' }), {
    hidden: undefined,
  })
  await req(app, 'POST', `/admin/messages/${m2}/dismiss-reports`, 'tok-owner')
  await req(app, 'POST', `/admin/messages/${mOwner}/dismiss-reports`, 'tok-owner')
  await req(app, 'POST', `/admin/messages/${mAdmin}/dismiss-reports`, 'tok-owner')

  const openEmpty = await req(app, 'GET', '/admin/reports?status=open', 'tok-owner')
  assert.deepEqual(openEmpty.json().items, [])
  const resolvedAll = await req(app, 'GET', '/admin/reports?status=resolved', 'tok-owner')
  assertNoUidLeak(resolvedAll.body, 'GET /admin/reports?status=resolved all')
  assert.deepEqual(
    resolvedAll.json().items.map((x: { id: number }) => x.id),
    [mClean, mAdmin, mOwner, mBannedOnly, mAutoConfirm, mAuto, m2, m1],
  )
  assert.deepEqual(resolvedAll.json().items[0].reports, [])
  assert.notEqual(
    resolvedAll.json().items.find((x: { id: number }) => x.id === m1).reports[0].dismissedAt,
    null,
  )

  // Verify audit counts & auto-hide confirm metadata:
  // 3 hide_message (m1, mAutoConfirm confirm, mClean), 1 unhide_message (mAuto), 5 dismiss_reports
  const { rows: auditCounts } = await db.pool.query<{ action: string; n: number }>(
    `select action, count(*)::int as n from admin_actions group by action order by action`,
  )
  assert.deepEqual(auditCounts, [
    { action: 'dismiss_reports', n: 5 },
    { action: 'hide_message', n: 3 },
    { action: 'unhide_message', n: 1 },
  ])
  const { rows: confirmAudit } = await db.pool.query<{ meta: Record<string, unknown> | null }>(
    `select meta from admin_actions where action = 'hide_message' and target_message_id = $1`,
    [mAutoConfirm],
  )
  assert.deepEqual(confirmAudit, [{ meta: { dismissedReports: 3, alreadyHidden: true } }])
})

test('GET /admin/users search, LIKE escaping, filters (all/banned/admins), expired bans, dismissed/timed reports, empty ownerUids, and user messages', async (t) => {
  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at, banned_until, banned_reason) values
       ('uid-owner', 'boss', 'user', null, null, null),
       ('uid-mod', 'mod_one', 'admin', null, null, null),
       ('uid-expired-mod', 'exp_mod', 'admin', now() - interval '2 hours', now() - interval '1 minute', 'old mod ban'),
       ('uid-banned-mod', 'bad_mod', 'admin', now(), null, 'perm mod ban'),
       ('uid-aki', 'aki_100', 'user', now(), now() + interval '12 hours', 'timed ban'),
       ('uid-kiri', 'akix100', 'user', null, null, null),
       ('uid-rei', 'rei_past', 'user', now() - interval '3 hours', now() - interval '1 hour', 'expired reason'),
       ('uid-sora', 'sora_ok', 'user', null, null, null),
       ('uid-banned-user', 'banned_u', 'user', now(), null, 'perm user ban'),
       ('uid-timed-rep', 'timed_rep', 'user', now(), now() + interval '1 hour', 'timed rep ban')`,
  )
  const { rows: akiMsgs } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body, spoiler, hidden_at)
     select 'anime:1:all', id, v.body, v.spoiler, v.hidden
     from users, (values
       ('aki visible', false, null::timestamptz),
       ('aki hidden', true, now())
     ) as v(body, spoiler, hidden)
     where auth_uid = 'uid-aki'
     returning id`,
  )
  const [akiVis, akiHid] = akiMsgs.map((r) => Number(r.id))
  await db.pool.query(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'sora message' from users where auth_uid = 'uid-sora'`,
  )
  // On akiVis:
  // - 1 active report by expired-timed-ban rei_past (COUNTS -> 1)
  // - 1 dismissed report by sora_ok (EXCLUDED)
  // - 1 report by perm banned_u (EXCLUDED)
  // - 1 report by active timed_rep (EXCLUDED)
  // => openReportCount and openReports must be exactly 1!
  await report(db.pool, 'uid-rei', { id: akiVis, reason: 'spam' })
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason, dismissed_at)
     select $1, id, 'other', now() from users where auth_uid = 'uid-sora'`,
    [akiVis],
  )
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason)
     select $1, id, 'abuse' from users where auth_uid in ('uid-banned-user', 'uid-timed-rep')`,
    [akiVis],
  )

  const app = makeApp(t)

  // Search escapes %, _, and \ literally (akix100 must NOT match _100); trims whitespace; case-insensitive; 40-char allowed, 41/NUL/arrays rejected
  assert.deepEqual((await req(app, 'GET', '/admin/users?q=%25', 'tok-owner')).json().users, [])
  assert.deepEqual((await req(app, 'GET', '/admin/users?q=%5C', 'tok-owner')).json().users, [])
  const under = await req(app, 'GET', '/admin/users?q=%20_100%20', 'tok-owner')
  assert.equal(under.statusCode, 200)
  assertNoUidLeak(under.body, 'GET /admin/users?q=_100')
  assert.deepEqual(
    under.json().users.map((u: { handle: string }) => u.handle),
    ['aki_100'],
  )
  const ci = await req(app, 'GET', '/admin/users?q=AKI_100', 'tok-owner')
  assert.equal(ci.statusCode, 200)
  assert.deepEqual(
    ci.json().users.map((u: { handle: string }) => u.handle),
    ['aki_100'],
  )
  assert.equal(
    (await req(app, 'GET', `/admin/users?q=${'a'.repeat(40)}`, 'tok-owner')).statusCode,
    200,
  )
  for (const badUrl of [
    `/admin/users?q=${'a'.repeat(41)}`,
    '/admin/users?q=%00',
    '/admin/users?q=a&q=b',
    '/admin/users?filter=unknown',
    '/admin/users?filter=all&filter=banned',
  ]) {
    const res = await req(app, 'GET', badUrl, 'tok-owner')
    assert.deepEqual([res.statusCode, res.json()], [400, { error: 'invalid' }], badUrl)
  }

  // filter=all: expired timed bans show banned=false & null ban fields; banned DB admin shows effective role='user'
  const allRes = await req(app, 'GET', '/admin/users?filter=all', 'tok-owner')
  assert.equal(allRes.statusCode, 200)
  assertNoUidLeak(allRes.body, 'GET /admin/users?filter=all')
  const allUsers = allRes.json().users as Array<{
    handle: string
    role: string
    banned: boolean
    bannedAt: string | null
    bannedUntil: string | null
    bannedReason: string | null
    messageCount: number
    openReportCount: number
  }>
  const reiPast = allUsers.find((u) => u.handle === 'rei_past')!
  assert.deepEqual(
    {
      banned: reiPast.banned,
      bannedAt: reiPast.bannedAt,
      bannedUntil: reiPast.bannedUntil,
      bannedReason: reiPast.bannedReason,
    },
    { banned: false, bannedAt: null, bannedUntil: null, bannedReason: null },
  )
  assert.equal(allUsers.find((u) => u.handle === 'bad_mod')?.role, 'user')
  const akiRow = allUsers.find((u) => u.handle === 'aki_100')!
  assert.equal(akiRow.messageCount, 2)
  assert.equal(akiRow.openReportCount, 1)

  // filter=banned: permanent + active timed bans only (excludes expired timed bans rei_past & exp_mod)
  const bannedRes = await req(app, 'GET', '/admin/users?filter=banned', 'tok-owner')
  assert.equal(bannedRes.statusCode, 200)
  assertNoUidLeak(bannedRes.body, 'GET /admin/users?filter=banned')
  assert.deepEqual(
    bannedRes
      .json()
      .users.map((u: { handle: string }) => u.handle)
      .sort(),
    ['aki_100', 'bad_mod', 'banned_u', 'timed_rep'],
  )
  assert.equal(
    bannedRes.json().users.find((u: { handle: string }) => u.handle === 'bad_mod').role,
    'user',
  )

  // filter=admins: owners (even with DB role='user') + active DB admins + expired-ban DB admins; excludes actively banned DB admin
  const adminsRes = await req(app, 'GET', '/admin/users?filter=admins', 'tok-owner')
  assert.equal(adminsRes.statusCode, 200)
  assertNoUidLeak(adminsRes.body, 'GET /admin/users?filter=admins')
  assert.deepEqual(
    adminsRes
      .json()
      .users.map((u: { handle: string; role: string }) => [u.handle, u.role])
      .sort((a: [string, string], b: [string, string]) => a[0].localeCompare(b[0])),
    [
      ['boss', 'owner'],
      ['exp_mod', 'admin'],
      ['mod_one', 'admin'],
    ],
  )

  // App with empty ownerUids ([]): filter=admins still succeeds cleanly (isOwnerSql = false)
  const noOwnersApp = makeApp(t, { ownerUids: [] })
  const noOwnersAdmins = await req(noOwnersApp, 'GET', '/admin/users?filter=admins', 'tok-mod')
  assert.equal(noOwnersAdmins.statusCode, 200, noOwnersAdmins.body)
  assertNoUidLeak(noOwnersAdmins.body, 'GET /admin/users?filter=admins (no owners)')
  assert.deepEqual(
    noOwnersAdmins
      .json()
      .users.map((u: { handle: string }) => u.handle)
      .sort(),
    ['exp_mod', 'mod_one'],
  )

  // GET /admin/users/:handle/messages: case-insensitive, newest-first, includes hidden, excludes other users, exact openReports
  const uMsgs = await req(app, 'GET', '/admin/users/AKI_100/messages', 'tok-owner')
  assert.equal(uMsgs.statusCode, 200, uMsgs.body)
  assertNoUidLeak(uMsgs.body, 'GET /admin/users/:handle/messages')
  const body = uMsgs.json()
  assert.equal(body.user.handle, 'aki_100')
  assert.equal(body.user.messageCount, 2)
  assert.equal(body.user.openReportCount, 1)
  assert.deepEqual(
    body.messages.map((m: { id: number; openReports: number; hiddenAt: string | null }) => ({
      id: m.id,
      openReports: m.openReports,
      hidden: m.hiddenAt !== null,
    })),
    [
      { id: akiHid, openReports: 0, hidden: true },
      { id: akiVis, openReports: 1, hidden: false },
    ],
  )

  // Also verify loadUserSummary inside a mutation returns the exact same openReportCount = 1 (excluding dismissed & banned)
  const mutRes = await req(app, 'POST', '/admin/users/aki_100/ban', 'tok-owner', {
    reason: 'verify summary',
    durationHours: 1,
  })
  assert.equal(mutRes.statusCode, 200)
  assert.equal(mutRes.json().user.openReportCount, 1)
})

test('bans, unbans, roles, hierarchy guards, body validation, idempotency, and complete audit log', async (t) => {
  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at, banned_until, banned_reason) values
       ('uid-owner', 'boss', 'user', null, null, null),
       ('uid-owner2', 'boss2', 'user', now(), null, 'manual psql owner ban'),
       ('uid-mod', 'mod_one', 'admin', null, null, null),
       ('uid-mod2', 'mod_two', 'admin', null, null, null),
       ('uid-banned-mod', 'psql_banned_mod', 'admin', now(), null, 'manual psql ban'),
       ('uid-timed-mod', 'psql_revoke_mod', 'admin', now(), null, 'manual psql ban 2'),
       ('uid-aki', 'aki_100', 'user', null, null, null),
       ('uid-rei', 'rei_exp', 'user', now() - interval '2 hours', now() - interval '1 minute', 'old')`,
  )
  const { rows: msgs } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'audit target' from users where auth_uid = 'uid-aki' returning id`,
  )
  const msgId = Number(msgs[0].id)
  await report(db.pool, 'uid-rei', { id: msgId, reason: 'spam' })

  const app = makeApp(t)

  // --- Hierarchy & self-action guards (all must return 403 { error: 'forbidden' }) ---
  for (const [label, method, url, tok, payload] of [
    ['mod cannot grant role', 'POST', '/admin/users/aki_100/role', 'tok-mod', { role: 'admin' }],
    ['mod cannot ban owner', 'POST', '/admin/users/boss/ban', 'tok-mod', { durationHours: null }],
    [
      'mod cannot ban other admin',
      'POST',
      '/admin/users/mod_two/ban',
      'tok-mod',
      { durationHours: null },
    ],
    ['mod cannot ban self', 'POST', '/admin/users/mod_one/ban', 'tok-mod', { durationHours: null }],
    ['mod cannot unban self', 'POST', '/admin/users/mod_one/unban', 'tok-mod', undefined],
    // Security Blocker #1: non-owner cannot unban a banned DB admin or an owner
    [
      'mod cannot unban psql-banned DB admin',
      'POST',
      '/admin/users/psql_banned_mod/unban',
      'tok-mod',
      undefined,
    ],
    ['mod cannot unban owner', 'POST', '/admin/users/boss2/unban', 'tok-mod', undefined],
    ['owner cannot ban self', 'POST', '/admin/users/boss/ban', 'tok-owner', { durationHours: 24 }],
    [
      'owner cannot ban other owner',
      'POST',
      '/admin/users/boss2/ban',
      'tok-owner',
      { durationHours: 24 },
    ],
    ['owner cannot unban self', 'POST', '/admin/users/boss/unban', 'tok-owner', undefined],
    [
      'owner cannot change own role',
      'POST',
      '/admin/users/boss/role',
      'tok-owner',
      { role: 'user' },
    ],
    [
      'owner cannot demote other owner',
      'POST',
      '/admin/users/boss2/role',
      'tok-owner',
      { role: 'user' },
    ],
    [
      'owner cannot promote other owner',
      'POST',
      '/admin/users/boss2/role',
      'tok-owner',
      { role: 'admin' },
    ],
  ] as const) {
    const res = await req(app, method, url, tok, payload)
    assert.deepEqual([res.statusCode, res.json()], [403, { error: 'forbidden' }], label)
  }

  // --- Body validation (Moderates #4 and #5, Nit #1 with empty array []) ---
  const nullBan = await app.inject({
    method: 'POST',
    url: '/admin/users/aki_100/ban',
    headers: {
      origin: ORIGIN,
      authorization: 'Bearer tok-owner',
      'content-type': 'application/json',
    },
    payload: 'null',
  })
  assert.deepEqual([nullBan.statusCode, nullBan.json()], [400, { error: 'invalid' }])
  assert.equal(
    (await req(app, 'GET', '/admin/users/aki_100/messages', 'tok-owner')).json().user.banned,
    false,
  )

  for (const url of [
    `/admin/messages/${msgId}/hide`,
    `/admin/messages/${msgId}/unhide`,
    `/admin/messages/${msgId}/dismiss-reports`,
    '/admin/users/aki_100/unban',
  ]) {
    for (const badBody of [{ extra: 1 }, [], [1]]) {
      const r = await req(app, 'POST', url, 'tok-owner', badBody)
      assert.deepEqual(
        [r.statusCode, r.json()],
        [400, { error: 'invalid' }],
        `${url} ${JSON.stringify(badBody)}`,
      )
    }
    const rNull = await app.inject({
      method: 'POST',
      url,
      headers: {
        origin: ORIGIN,
        authorization: 'Bearer tok-owner',
        'content-type': 'application/json',
      },
      payload: 'null',
    })
    assert.deepEqual([rNull.statusCode, rNull.json()], [400, { error: 'invalid' }], `${url} null`)
    const rEmptyJson = await app.inject({
      method: 'POST',
      url,
      headers: {
        origin: ORIGIN,
        authorization: 'Bearer tok-owner',
        'content-type': 'application/json',
      },
      payload: '',
    })
    assert.deepEqual(
      [rEmptyJson.statusCode, rEmptyJson.json()],
      [400, { error: 'invalid' }],
      `${url} empty json`,
    )
  }

  // --- Invalid params & 404s across all routes ---
  for (const [method, url, body] of [
    ['GET', '/admin/reports?status=bogus', undefined],
    ['GET', '/admin/reports?status=', undefined],
    ['GET', '/admin/reports?status=open&status=resolved', undefined],
    ['POST', '/admin/messages/0/hide', undefined],
    ['POST', '/admin/messages/-5/unhide', undefined],
    ['POST', '/admin/messages/abc/dismiss-reports', undefined],
    ['GET', '/admin/rooms/bad:room/messages', undefined],
    ['GET', '/admin/users/ab/messages', undefined],
    ['GET', '/admin/users/bad!/messages', undefined],
    ['GET', `/admin/users/${'a'.repeat(21)}/messages`, undefined],
    ['POST', '/admin/users/ab/ban', {}],
    ['POST', '/admin/users/ab/unban', undefined],
    ['POST', '/admin/users/ab/role', { role: 'admin' }],
    ['POST', '/admin/users/aki_100/ban', { durationHours: 0 }],
    ['POST', '/admin/users/aki_100/ban', { reason: 'x'.repeat(201), durationHours: null }],
    ['POST', '/admin/users/aki_100/ban', { reason: '\u200B', durationHours: null }],
    ['POST', '/admin/users/aki_100/role', { role: 'owner' }],
  ] as const) {
    const r = await req(app, method, url, 'tok-owner', body)
    assert.deepEqual([r.statusCode, r.json()], [400, { error: 'invalid' }], `${method} ${url}`)
  }
  for (const [method, url, body] of [
    ['POST', '/admin/messages/999999/hide', undefined],
    ['POST', '/admin/messages/999999/unhide', undefined],
    ['POST', '/admin/messages/999999/dismiss-reports', undefined],
    ['GET', '/admin/users/no_such_user/messages', undefined],
    ['POST', '/admin/users/no_such_user/ban', {}],
    ['POST', '/admin/users/no_such_user/unban', undefined],
    ['POST', '/admin/users/no_such_user/role', { role: 'admin' }],
  ] as const) {
    const r = await req(app, method, url, 'tok-owner', body)
    assert.deepEqual([r.statusCode, r.json()], [404, { error: 'not-found' }], `${method} ${url}`)
  }

  // --- Allowed mutations exercising ALL 7 audit actions, mixed-case handles, DB cleanup, and idempotency ---
  // 1. dismiss_reports (on msgId by mod_one)
  assert.deepEqual(
    (await req(app, 'POST', `/admin/messages/${msgId}/dismiss-reports`, 'tok-mod')).json(),
    { ok: true, dismissedReports: 1 },
  )
  // 2. hide_message (on msgId by mod_one)
  assert.deepEqual((await req(app, 'POST', `/admin/messages/${msgId}/hide`, 'tok-mod')).json(), {
    ok: true,
    alreadyHidden: false,
    dismissedReports: 0,
  })
  // 3. unhide_message (on msgId by owner)
  assert.deepEqual(
    (await req(app, 'POST', `/admin/messages/${msgId}/unhide`, 'tok-owner')).json(),
    { ok: true, alreadyVisible: false, dismissedReports: 0 },
  )

  // 4. ban_user: timed ban (24 h) with trimmed reason & mixed-case handle; verify exact DB timestamp delta
  const banRes = await req(app, 'POST', '/admin/users/AKI_100/ban', 'tok-mod', {
    reason: '  Repeated spoilers  ',
    durationHours: 24,
  })
  assert.equal(banRes.statusCode, 200, banRes.body)
  assertNoUidLeak(banRes.body, 'POST ban timed')
  const bannedUser = banRes.json().user
  assert.equal(bannedUser.banned, true)
  assert.equal(bannedUser.bannedReason, 'Repeated spoilers')
  assert.equal(Date.parse(bannedUser.bannedUntil) - Date.parse(bannedUser.bannedAt), 24 * 3_600_000)

  // Owner cannot promote actively banned user
  const promoBanned = await req(app, 'POST', '/admin/users/aki_100/role', 'tok-owner', {
    role: 'admin',
  })
  assert.deepEqual([promoBanned.statusCode, promoBanned.json()], [403, { error: 'forbidden' }])

  // 5. unban_user (mixed-case handle): verify ALL THREE Postgres columns cleared to null!
  const unbanTimed = await req(app, 'POST', '/admin/users/AKI_100/unban', 'tok-mod', {})
  assert.equal(unbanTimed.statusCode, 200)
  assertNoUidLeak(unbanTimed.body, 'POST unban')
  assert.deepEqual(
    {
      banned: unbanTimed.json().user.banned,
      bannedAt: unbanTimed.json().user.bannedAt,
      bannedUntil: unbanTimed.json().user.bannedUntil,
      bannedReason: unbanTimed.json().user.bannedReason,
    },
    { banned: false, bannedAt: null, bannedUntil: null, bannedReason: null },
  )
  const { rows: akiDbAfterUnban } = await db.pool.query<{
    banned_at: Date | null
    banned_until: Date | null
    banned_reason: string | null
  }>(`select banned_at, banned_until, banned_reason from users where auth_uid = 'uid-aki'`)
  assert.deepEqual(akiDbAfterUnban, [{ banned_at: null, banned_until: null, banned_reason: null }])
  // Second unban is idempotent (writes no duplicate audit row)
  assert.equal((await req(app, 'POST', '/admin/users/aki_100/unban', 'tok-mod')).statusCode, 200)

  // Permanent ban with omitted body and whitespace-only reason -> bannedReason: null, bannedUntil: null
  const banOmitted = await req(app, 'POST', '/admin/users/aki_100/ban', 'tok-mod')
  assert.equal(banOmitted.statusCode, 200)
  assert.equal(banOmitted.json().user.banned, true)
  assert.equal(banOmitted.json().user.bannedUntil, null)
  assert.equal(banOmitted.json().user.bannedReason, null)

  const banBlankReason = await req(app, 'POST', '/admin/users/aki_100/ban', 'tok-mod', {
    reason: '   ',
    durationHours: null,
  })
  assert.equal(banBlankReason.statusCode, 200)
  assert.equal(banBlankReason.json().user.bannedReason, null)
  assert.equal(banBlankReason.json().user.bannedUntil, null)

  // Unbanning a user with an EXPIRED timed ban cleans all 3 DB columns without writing an unban_user audit entry
  const cleanExp = await req(app, 'POST', '/admin/users/REI_EXP/unban', 'tok-mod')
  assert.equal(cleanExp.statusCode, 200)
  const { rows: reiDb } = await db.pool.query<{
    banned_at: Date | null
    banned_until: Date | null
    banned_reason: string | null
  }>(`select banned_at, banned_until, banned_reason from users where auth_uid = 'uid-rei'`)
  assert.deepEqual(reiDb, [{ banned_at: null, banned_until: null, banned_reason: null }])

  // Owner CAN promote a user with an expired timed ban (mixed-case handle)
  await db.pool.query(
    `update users set banned_at = now() - interval '2 hours', banned_until = now() - interval '1 minute' where auth_uid = 'uid-rei'`,
  )
  const grantExp = await req(app, 'POST', '/admin/users/REI_EXP/role', 'tok-owner', {
    role: 'admin',
  })
  assert.equal(grantExp.statusCode, 200)
  assertNoUidLeak(grantExp.body, 'POST grant_admin expired ban')
  assert.equal(grantExp.json().user.role, 'admin')
  // Idempotent second grant_admin writes NO duplicate audit row
  assert.equal(
    (await req(app, 'POST', '/admin/users/rei_exp/role', 'tok-owner', { role: 'admin' }))
      .statusCode,
    200,
  )

  // Owner CAN unban a manually psql-banned DB admin AND another psql-banned owner (boss2)
  const ownerUnbanAdmin = await req(app, 'POST', '/admin/users/psql_banned_mod/unban', 'tok-owner')
  assert.equal(ownerUnbanAdmin.statusCode, 200)
  assert.equal(ownerUnbanAdmin.json().user.banned, false)
  assert.equal(ownerUnbanAdmin.json().user.role, 'admin')

  const ownerUnbanOwner = await req(app, 'POST', '/admin/users/boss2/unban', 'tok-owner')
  assert.equal(ownerUnbanOwner.statusCode, 200)
  assert.equal(ownerUnbanOwner.json().user.banned, false)
  assert.equal(ownerUnbanOwner.json().user.role, 'owner')

  // Owner CAN revoke a manually psql-banned DB admin to 'user'
  const revokeBannedAdmin = await req(
    app,
    'POST',
    '/admin/users/psql_revoke_mod/role',
    'tok-owner',
    {
      role: 'user',
    },
  )
  assert.equal(revokeBannedAdmin.statusCode, 200)
  assert.equal(revokeBannedAdmin.json().user.role, 'user')

  // Owner banning an admin strips their DB role to 'user' (must stay 'user' even after unban!)
  const banAdmin = await req(app, 'POST', '/admin/users/rei_exp/ban', 'tok-owner', {
    reason: 'compromised',
    durationHours: null,
  })
  assert.equal(banAdmin.statusCode, 200)
  assert.equal(banAdmin.json().user.role, 'user')
  assert.equal(banAdmin.json().user.banned, true)
  assert.equal(banAdmin.json().user.bannedUntil, null)
  assert.equal(banAdmin.json().user.bannedReason, 'compromised')
  assert.equal((await req(app, 'GET', '/admin/me', 'tok-rei')).statusCode, 403)
  const unbanFormerAdmin = await req(app, 'POST', '/admin/users/rei_exp/unban', 'tok-owner')
  assert.equal(unbanFormerAdmin.statusCode, 200)
  assert.equal(unbanFormerAdmin.json().user.banned, false)
  assert.equal(unbanFormerAdmin.json().user.role, 'user')
  assert.equal((await req(app, 'GET', '/admin/me', 'tok-rei')).statusCode, 403)

  // 7. revoke_admin (mixed-case handle, with idempotent retry)
  const revokeRes = await req(app, 'POST', '/admin/users/MOD_TWO/role', 'tok-owner', {
    role: 'user',
  })
  assert.equal(revokeRes.statusCode, 200)
  assertNoUidLeak(revokeRes.body, 'POST revoke_admin')
  assert.equal(revokeRes.json().user.role, 'user')
  assert.equal(
    (await req(app, 'POST', '/admin/users/mod_two/role', 'tok-owner', { role: 'user' })).statusCode,
    200,
  )
  assert.equal((await req(app, 'GET', '/admin/me', 'tok-mod2')).statusCode, 403)

  // --- Full GET /admin/actions verification: exact order, all 7 actions, every field, zero duplicates ---
  const logRes = await req(app, 'GET', '/admin/actions', 'tok-owner')
  assert.equal(logRes.statusCode, 200, logRes.body)
  assertNoUidLeak(logRes.body, 'GET /admin/actions')
  const entries = logRes.json().actions as Array<{
    id: number
    actorHandle: string | null
    action: string
    targetHandle: string | null
    targetMessageId: number | null
    roomKey: string | null
    reason: string | null
    meta: Record<string, unknown> | null
    createdAt: string
  }>
  for (let i = 1; i < entries.length; i++) {
    assert.ok(entries[i - 1].id > entries[i].id, 'audit log must be strictly newest-first')
  }
  assert.deepEqual(
    entries.map((e) => [e.action, e.actorHandle, e.targetHandle]),
    [
      ['revoke_admin', 'boss', 'mod_two'],
      ['unban_user', 'boss', 'rei_exp'],
      ['ban_user', 'boss', 'rei_exp'],
      ['revoke_admin', 'boss', 'psql_revoke_mod'],
      ['unban_user', 'boss', 'boss2'],
      ['unban_user', 'boss', 'psql_banned_mod'],
      ['grant_admin', 'boss', 'rei_exp'],
      ['ban_user', 'mod_one', 'aki_100'],
      ['ban_user', 'mod_one', 'aki_100'],
      ['unban_user', 'mod_one', 'aki_100'],
      ['ban_user', 'mod_one', 'aki_100'],
      ['unhide_message', 'boss', 'aki_100'],
      ['hide_message', 'mod_one', 'aki_100'],
      ['dismiss_reports', 'mod_one', 'aki_100'],
    ],
  )
  // Spot-check rich fields on message actions and null targetMessageId/roomKey on non-message actions
  const dismissEntry = entries.find((e) => e.action === 'dismiss_reports')!
  assert.equal(dismissEntry.targetMessageId, msgId)
  assert.equal(dismissEntry.roomKey, 'anime:1:all')
  assert.deepEqual(dismissEntry.meta, { dismissedReports: 1 })

  const hideEntry = entries.find((e) => e.action === 'hide_message')!
  assert.equal(hideEntry.targetMessageId, msgId)
  assert.equal(hideEntry.roomKey, 'anime:1:all')
  assert.equal(hideEntry.meta, null)

  const unhideEntry = entries.find((e) => e.action === 'unhide_message')!
  assert.equal(unhideEntry.targetMessageId, msgId)
  assert.equal(unhideEntry.roomKey, 'anime:1:all')
  assert.deepEqual(unhideEntry.meta, { dismissedReports: 0 })
  assert.ok(!Number.isNaN(Date.parse(unhideEntry.createdAt)))

  const timedBanEntry = entries.find(
    (e) => e.action === 'ban_user' && e.reason === 'Repeated spoilers',
  )!
  assert.equal(timedBanEntry.targetMessageId, null)
  assert.equal(timedBanEntry.roomKey, null)
  assert.equal(timedBanEntry.meta?.durationHours, 24)
  assert.equal(typeof timedBanEntry.meta?.bannedUntil, 'string')
})

test('keyset pagination (?before=<id> and nextBefore) works on all 5 paginated routes and rejects invalid cursors', async (t) => {
  const userIds: string[] = []
  for (let i = 1; i <= LIST_PAGE + 1; i++) {
    const pad = String(i).padStart(2, '0')
    const { rows } = await db.pool.query<{ id: string }>(
      `insert into users (auth_uid, handle) values ($1, $2) returning id`,
      [`uid-p-${pad}`, `user_${pad}`],
    )
    userIds.push(rows[0].id)
  }
  const msgIds: number[] = []
  for (let i = 1; i <= LIST_PAGE + 1; i++) {
    const { rows } = await db.pool.query<{ id: string }>(
      `insert into messages (room_key, user_id, body) values ('anime:77:all', $1, $2) returning id`,
      [userIds[0], `msg #${i}`],
    )
    msgIds.push(Number(rows[0].id))
  }
  for (let i = 0; i < REPORT_PAGE + 1; i++) {
    await db.pool.query(
      `insert into reports (message_id, reporter_id, reason) values ($1, $2, 'spam')`,
      [msgIds[i], userIds[1]],
    )
  }
  const actionIds: number[] = []
  for (let i = 1; i <= LIST_PAGE + 1; i++) {
    const { rows } = await db.pool.query<{ id: string }>(
      `insert into admin_actions (actor_uid, actor_handle, action, target_handle)
       values ('uid-owner', null, 'dismiss_reports', 'user_01') returning id`,
    )
    actionIds.push(Number(rows[0].id))
  }

  const app = makeApp(t)

  async function checkTwoPages(
    baseUrl: string,
    key: string,
    expectedIds: number[],
    pageSize: number,
  ) {
    const sep = baseUrl.includes('?') ? '&' : '?'
    const p1 = await req(app, 'GET', baseUrl, 'tok-owner')
    assert.equal(p1.statusCode, 200, `${baseUrl}: ${p1.body}`)
    assertNoUidLeak(p1.body, `${baseUrl} page 1`)
    const b1 = p1.json()
    const ids1 = (b1[key] as Array<{ id: number }>).map((x) => x.id)
    assert.equal(ids1.length, pageSize, `${baseUrl} page 1 length`)
    assert.equal(b1.nextBefore, ids1[pageSize - 1])

    const p2 = await req(app, 'GET', `${baseUrl}${sep}before=${b1.nextBefore}`, 'tok-owner')
    assert.equal(p2.statusCode, 200, `${baseUrl} page 2: ${p2.body}`)
    assertNoUidLeak(p2.body, `${baseUrl} page 2`)
    const b2 = p2.json()
    const ids2 = (b2[key] as Array<{ id: number }>).map((x) => x.id)
    assert.equal(ids2.length, expectedIds.length - pageSize, `${baseUrl} page 2 length`)
    assert.equal(b2.nextBefore, null)
    assert.deepEqual([...ids1, ...ids2], [...expectedIds].reverse(), `${baseUrl} exact IDs`)
  }

  await checkTwoPages(
    '/admin/reports?status=open',
    'items',
    msgIds.slice(0, REPORT_PAGE + 1),
    REPORT_PAGE,
  )
  await checkTwoPages('/admin/rooms/anime:77:all/messages', 'messages', msgIds, LIST_PAGE)
  await checkTwoPages('/admin/users', 'users', userIds.map(Number), LIST_PAGE)
  await checkTwoPages('/admin/users/user_01/messages', 'messages', msgIds, LIST_PAGE)
  await checkTwoPages('/admin/actions', 'actions', actionIds, LIST_PAGE)

  // Exact boundary check (30 reports & 50 actions -> nextBefore: null)
  await db.pool.query('delete from reports where message_id = $1', [msgIds[0]])
  const exactRep = await req(app, 'GET', '/admin/reports?status=open', 'tok-owner')
  assert.equal(exactRep.json().items.length, REPORT_PAGE)
  assert.equal(exactRep.json().nextBefore, null)

  await db.pool.query('delete from admin_actions where id = $1', [actionIds[0]])
  const exactAct = await req(app, 'GET', '/admin/actions', 'tok-owner')
  assert.equal(exactAct.json().actions.length, LIST_PAGE)
  assert.equal(exactAct.json().nextBefore, null)
  assert.equal(exactAct.json().actions[0].actorHandle, null)

  const paginatedUrls = [
    '/admin/reports?status=open',
    '/admin/rooms/anime:77:all/messages',
    '/admin/users',
    '/admin/users/user_01/messages',
    '/admin/actions',
  ]
  for (const base of paginatedUrls) {
    const sep = base.includes('?') ? '&' : '?'
    for (const bad of ['0', '-1', '01', 'abc', '', '9007199254740992', '1&before=2']) {
      const r = await req(app, 'GET', `${base}${sep}before=${bad}`, 'tok-owner')
      assert.deepEqual(
        [r.statusCode, r.json()],
        [400, { error: 'invalid' }],
        `${base} before=${bad}`,
      )
    }
  }
})

/** Waits until another Postgres session in this database is blocked waiting on a Lock, or `race` finishes first. */
async function waitUntilLocked(
  pool: TestDatabase['pool'],
  race: Promise<unknown>,
): Promise<'locked' | 'finished-early' | 'timed-out'> {
  let done = false
  void race.then(
    () => {
      done = true
    },
    () => {
      done = true
    },
  )
  const deadline = performance.now() + 3000
  while (!done && performance.now() < deadline) {
    const { rows } = await pool.query<{ locked: boolean }>(
      `select exists (
         select 1 from pg_stat_activity
         where datname = current_database()
           and pid <> pg_backend_pid()
           and wait_event_type = 'Lock'
       ) as locked`,
    )
    if (rows[0]?.locked) return 'locked'
    await new Promise((r) => setTimeout(r, 5))
  }
  return done ? 'finished-early' : 'timed-out'
}

test('TOCTOU safety & lock DAG: concurrent demotion/ban blocks all DB-admin mutations, ban vs role serializes, and message mutations lock users before messages', async (t) => {
  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at) values
       ('uid-mod', 'mod_one', 'admin', null),
       ('uid-mod2', 'mod_two', 'admin', null),
       ('uid-kiri', 'mod_three', 'admin', null),
       ('uid-nao', 'mod_four', 'admin', null),
       ('uid-mio', 'mod_five', 'admin', null),
       ('uid-aki', 'aki', 'user', null),
       ('uid-sora', 'sora_banned', 'user', now()),
       ('uid-rei', 'rei', 'user', null)`,
  )
  const { rows: msgs } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body, hidden_at)
     select 'anime:1:all', id, v.body, v.hidden
     from users, (values
       ('visible race msg', null::timestamptz),
       ('hidden race msg', now())
     ) as v(body, hidden)
     where auth_uid = 'uid-aki'
     returning id`,
  )
  const [visMsgId, hidMsgId] = msgs.map((r) => Number(r.id))
  await report(db.pool, 'uid-rei', { id: visMsgId, reason: 'spam' })
  const app = makeApp(t)

  // Helper: hold FOR UPDATE on actorUid, launch admin mutation, wait for Lock, demote/ban actor, commit, assert 403.
  async function assertToctouBlocked(
    actorUid: string,
    actorToken: string,
    url: string,
    payload: unknown,
    revokeSql: string,
    label: string,
  ) {
    const holder = await db.pool.connect()
    try {
      await holder.query('begin')
      await holder.query('select id from users where auth_uid = $1 for update', [actorUid])
      const inFlight = req(app, 'POST', url, actorToken, payload)
      const state = await waitUntilLocked(db.pool, inFlight)
      await holder.query(revokeSql, [actorUid])
      await holder.query('commit')
      const res = await inFlight
      assert.equal(state, 'locked', `${label}: expected request to block on actor row lock`)
      assert.deepEqual([res.statusCode, res.json()], [403, { error: 'forbidden' }], label)
    } finally {
      await holder.query('rollback').catch(() => {})
      holder.release()
    }
  }

  // 1-5: TOCTOU protection across ALL 5 DB-admin mutation routes (/hide, /unhide, /dismiss-reports, /ban, /unban)
  await assertToctouBlocked(
    'uid-mod',
    'tok-mod',
    `/admin/messages/${visMsgId}/hide`,
    undefined,
    `update users set role = 'user' where auth_uid = $1`,
    'TOCTOU /hide',
  )
  await assertToctouBlocked(
    'uid-kiri',
    'tok-kiri',
    `/admin/messages/${hidMsgId}/unhide`,
    undefined,
    `update users set role = 'user' where auth_uid = $1`,
    'TOCTOU /unhide',
  )
  await assertToctouBlocked(
    'uid-nao',
    'tok-nao',
    `/admin/messages/${visMsgId}/dismiss-reports`,
    undefined,
    `update users set banned_at = now(), role = 'user' where auth_uid = $1`,
    'TOCTOU /dismiss-reports',
  )
  await assertToctouBlocked(
    'uid-mod2',
    'tok-mod2',
    '/admin/users/aki/ban',
    { reason: 'sneak ban', durationHours: null },
    `update users set banned_at = now(), role = 'user' where auth_uid = $1`,
    'TOCTOU /ban',
  )
  await assertToctouBlocked(
    'uid-mio',
    'tok-mio',
    '/admin/users/sora_banned/unban',
    undefined,
    `update users set banned_at = now(), role = 'user' where auth_uid = $1`,
    'TOCTOU /unban',
  )
  const { rows: zeroAudit } = await db.pool.query<{ n: number }>(
    'select count(*)::int as n from admin_actions',
  )
  assert.equal(zeroAudit[0].n, 0)

  // 6. Deterministic ban vs /role serialization: hold FOR UPDATE on uid-rei, launch /role { role: 'admin' },
  //    confirm it blocks on FOR UPDATE, ban uid-rei and commit -> /role MUST return 403 and leave role='user'!
  const roleHolder = await db.pool.connect()
  try {
    await roleHolder.query('begin')
    await roleHolder.query(`select id from users where auth_uid = 'uid-rei' for update`)
    const rolePromise = req(app, 'POST', '/admin/users/rei/role', 'tok-owner', { role: 'admin' })
    const state = await waitUntilLocked(db.pool, rolePromise)
    await roleHolder.query(
      `update users set banned_at = now(), role = 'user' where auth_uid = 'uid-rei'`,
    )
    await roleHolder.query('commit')
    const roleRes = await rolePromise
    assert.equal(state, 'locked', 'role mutation must block on target users row FOR UPDATE')
    assert.deepEqual([roleRes.statusCode, roleRes.json()], [403, { error: 'forbidden' }])
  } finally {
    await roleHolder.query('rollback').catch(() => {})
    roleHolder.release()
  }
  const { rows: reiFinal } = await db.pool.query<{ role: string; banned_at: Date | null }>(
    `select role, banned_at from users where auth_uid = 'uid-rei'`,
  )
  assert.equal(reiFinal[0].role, 'user')
  assert.notEqual(reiFinal[0].banned_at, null)

  // 7. Lock DAG proof (zero AB-BA deadlock vs delete-user-command.ts):
  //    Hold users(aki) FOR UPDATE, launch /hide on aki's message; verify /hide blocks on users(aki)
  //    BEFORE acquiring messages(visMsgId), proven by FOR UPDATE NOWAIT succeeding on messages(visMsgId)!
  const dagHolder = await db.pool.connect()
  let hidePromise: ReturnType<typeof req> | undefined
  try {
    await dagHolder.query('begin')
    await dagHolder.query(`select id from users where auth_uid = 'uid-aki' for update`)
    hidePromise = req(app, 'POST', `/admin/messages/${visMsgId}/hide`, 'tok-owner')
    const state = await waitUntilLocked(db.pool, hidePromise)
    // If /hide had locked messages first, this NOWAIT would throw lock_not_available (55P03)!
    await dagHolder.query('select id from messages where id = $1 for update nowait', [visMsgId])
    await dagHolder.query('commit')
    const hideRes = await hidePromise
    hidePromise = undefined
    assert.equal(state, 'locked', '/hide must lock users(author) FOR SHARE before messages')
    assert.equal(hideRes.statusCode, 200, hideRes.body)
  } finally {
    await dagHolder.query('rollback').catch(() => {})
    dagHolder.release()
    await hidePromise?.catch(() => {})
  }
})
