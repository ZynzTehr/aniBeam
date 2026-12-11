import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { ADMIN_ACTIONS, ERROR_CODES } from '@anibeam/shared'
import { buildApp } from '../app.ts'
import { BadToken, type Verify } from '../auth/verify.ts'
import { loadConfig } from '../config.ts'
import { demoSettings } from '../dev/settings.ts'
import { report } from '../moderation/reports.ts'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import { ask, client, connected, listen, ORIGIN } from '../testing/sockets.ts'

// Migration 0002_admin.sql constraints, timed-ban expiry across GET /me and sockets,
// dismissed and timed-banned report exclusion, 'forbidden' code, and owner config parsing.

const TOKENS: Record<string, string> = {
  'tok-expired': 'uid-expired',
  'tok-active': 'uid-active',
  'tok-author': 'uid-author',
}

const verify: Verify = async (token) => {
  const uid = TOKENS[token]
  if (!uid) throw new BadToken('unknown')
  return { uid }
}

let db: TestDatabase
before(async () => {
  db = await testDatabase()
})
after(async () => {
  await db?.close()
})

test('shared ERROR_CODES includes forbidden', () => {
  assert.ok(ERROR_CODES.includes('forbidden'))
})

test('0002_admin.sql enforces role, banned_reason, admin_actions checks and ON DELETE SET NULL', async () => {
  const { rows: tables } = await db.pool.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = 'public' and tablename = 'admin_actions'",
  )
  assert.deepEqual(tables, [{ name: 'admin_actions' }])

  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at, banned_until, banned_reason)
     values ('uid-role-ok', 'role_ok', 'admin', now(), now() + interval '1 hour', $1)`,
    ['x'.repeat(200)],
  )
  await assert.rejects(
    db.pool.query(
      `insert into users (auth_uid, handle, role) values ('uid-role-bad', 'role_bad', 'super')`,
    ),
    /users_role_check/,
  )
  await assert.rejects(
    db.pool.query(
      `insert into users (auth_uid, handle, banned_reason) values ('uid-reason-empty', 'r_empty', '')`,
    ),
    /users_banned_reason_check/,
  )
  await assert.rejects(
    db.pool.query(
      `insert into users (auth_uid, handle, banned_reason) values ('uid-reason-long', 'r_long', $1)`,
      ['x'.repeat(201)],
    ),
    /users_banned_reason_check/,
  )

  const { rows: u } = await db.pool.query<{ id: string }>(
    `select id from users where auth_uid = 'uid-role-ok'`,
  )
  const { rows: m } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body) values ('anime:1:all', $1, 'hi') returning id`,
    [u[0].id],
  )
  // Every shared ADMIN_ACTIONS entry must be accepted by 0002_admin.sql's check constraint.
  for (const action of ADMIN_ACTIONS) {
    await db.pool.query(
      `insert into admin_actions (actor_uid, actor_handle, action, target_user_id, target_handle, target_message_id, room_key, reason, meta)
       values ('uid-owner', 'owner', $1, $2, 'role_ok', $3, 'anime:1:all', $4, '{"live":true}'::jsonb)`,
      [action, u[0].id, m[0].id, action === 'ban_user' ? 'x'.repeat(200) : null],
    )
  }
  await assert.rejects(
    db.pool.query(`insert into admin_actions (actor_uid, action) values ('uid-owner', 'nuke_all')`),
    /admin_actions_action_check/,
  )
  await assert.rejects(
    db.pool.query(
      `insert into admin_actions (actor_uid, action, reason) values ('uid-owner', 'ban_user', '')`,
    ),
    /admin_actions_reason_check/,
  )
  await assert.rejects(
    db.pool.query(
      `insert into admin_actions (actor_uid, action, reason) values ('uid-owner', 'ban_user', $1)`,
      ['x'.repeat(201)],
    ),
    /admin_actions_reason_check/,
  )

  // Deleting message & user sets foreign keys on admin_actions to null instead of failing.
  await db.pool.query('delete from messages where id = $1', [m[0].id])
  await db.pool.query('delete from users where id = $1', [u[0].id])
  const { rows: kept } = await db.pool.query<{
    target_user_id: string | null
    target_message_id: string | null
    target_handle: string | null
  }>(
    `select distinct target_user_id, target_message_id, target_handle
     from admin_actions where actor_uid = 'uid-owner'`,
  )
  assert.deepEqual(kept, [
    { target_user_id: null, target_message_id: null, target_handle: 'role_ok' },
  ])
})

test('timed bans expire automatically across GET /me, message:send, and message:report', async (t) => {
  await db.pool.query(
    `insert into users (auth_uid, handle, banned_at, banned_until, banned_reason) values
       ('uid-expired', 'was_banned', now() - interval '2 hours', now() - interval '1 hour', 'old'),
       ('uid-active', 'still_banned', now() - interval '10 minutes', now() + interval '1 hour', 'active'),
       ('uid-author', 'author1', null, null, null)`,
  )
  const app = buildApp({ corsOrigins: [ORIGIN], pool: db.pool, verify })
  const url = await listen(t, app)

  const expiredMe = await app.inject({
    method: 'GET',
    url: '/me',
    headers: { authorization: 'Bearer tok-expired' },
  })
  assert.deepEqual(expiredMe.json(), { handle: 'was_banned', banned: false })

  const activeMe = await app.inject({
    method: 'GET',
    url: '/me',
    headers: { authorization: 'Bearer tok-active' },
  })
  assert.deepEqual(activeMe.json(), { handle: 'still_banned', banned: true })

  // Socket message:send: expired ban can post, active timed ban is refused 'banned'.
  const sExpired = client(t, url, { auth: { token: 'tok-expired' } })
  const sActive = client(t, url, { auth: { token: 'tok-active' } })
  await Promise.all([connected(sExpired), connected(sActive)])
  await ask(sExpired, 'join', { roomKey: 'anime:1:all' })
  await ask(sActive, 'join', { roomKey: 'anime:1:all' })

  const sentOk = (await ask(sExpired, 'message:send', {
    roomKey: 'anime:1:all',
    body: 'back after ban',
    spoiler: false,
  })) as { ok?: boolean; message?: { id: number } }
  assert.equal(sentOk.ok, true)

  const sentBlocked = await ask(sActive, 'message:send', {
    roomKey: 'anime:1:all',
    body: 'should fail',
    spoiler: false,
  })
  assert.deepEqual(sentBlocked, { error: 'banned' })

  // Socket message:report: expired ban can report another user's message; active timed ban is refused 'banned'.
  const { rows: authorMsg } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'author post' from users where auth_uid = 'uid-author' returning id`,
  )
  const msgId = Number(authorMsg[0].id)
  assert.deepEqual(await ask(sExpired, 'message:report', { id: msgId, reason: 'spam' }), {
    ok: true,
  })
  assert.deepEqual(await ask(sActive, 'message:report', { id: msgId, reason: 'spam' }), {
    error: 'banned',
  })
})

test('dismissed reports and active timed-banned reporters are excluded from 3-report auto-hide, and expired timed-banned reporters count again', async () => {
  await db.pool.query(
    `insert into users (auth_uid, handle) values
       ('uid-rep-author', 'rep_author'),
       ('uid-r1', 'rep1'), ('uid-r2', 'rep2'), ('uid-r3', 'rep3')`,
  )
  // 1. Dismissed reports do not count toward HIDE_AT.
  const { rows: mDismiss } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'watch dismissed count' from users where auth_uid = 'uid-rep-author' returning id`,
  )
  const dismissId = Number(mDismiss[0].id)
  assert.deepEqual(await report(db.pool, 'uid-r1', { id: dismissId, reason: 'spam' }), {
    hidden: undefined,
  })
  assert.deepEqual(await report(db.pool, 'uid-r2', { id: dismissId, reason: 'spam' }), {
    hidden: undefined,
  })
  await db.pool.query('update reports set dismissed_at = now() where message_id = $1', [dismissId])
  assert.deepEqual(await report(db.pool, 'uid-r3', { id: dismissId, reason: 'spam' }), {
    hidden: undefined,
  })

  // 2. Prior report from a user who later gets an ACTIVE timed ban is excluded from HIDE_AT.
  const { rows: mTimed } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'watch timed ban reporter' from users where auth_uid = 'uid-rep-author' returning id`,
  )
  const timedId = Number(mTimed[0].id)
  assert.deepEqual(await report(db.pool, 'uid-r1', { id: timedId, reason: 'spam' }), {
    hidden: undefined,
  })
  await db.pool.query(
    `update users set banned_at = now(), banned_until = now() + interval '1 hour' where auth_uid = 'uid-r1'`,
  )
  assert.deepEqual(await report(db.pool, 'uid-r2', { id: timedId, reason: 'spam' }), {
    hidden: undefined,
  })
  assert.deepEqual(await report(db.pool, 'uid-r3', { id: timedId, reason: 'spam' }), {
    hidden: undefined,
  })
  // Still visible because r1's timed ban is active (only 2 active reports).
  const { rows: stillUp } = await db.pool.query<{ hidden_at: Date | null }>(
    'select hidden_at from messages where id = $1',
    [timedId],
  )
  assert.equal(stillUp[0].hidden_at, null)

  // 3. Once r1's timed ban expires, r1's prior report counts again on a fresh message.
  const { rows: mExpired } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'watch expired ban reporter' from users where auth_uid = 'uid-rep-author' returning id`,
  )
  const expId = Number(mExpired[0].id)
  await db.pool.query(
    `update users set banned_at = null, banned_until = null where auth_uid = 'uid-r1'`,
  )
  assert.deepEqual(await report(db.pool, 'uid-r1', { id: expId, reason: 'spam' }), {
    hidden: undefined,
  })
  // Now give r1 an expired timed ban (banned_at non-null, banned_until in the past).
  await db.pool.query(
    `update users set banned_at = now() - interval '2 hours', banned_until = now() - interval '1 minute' where auth_uid = 'uid-r1'`,
  )
  assert.deepEqual(await report(db.pool, 'uid-r2', { id: expId, reason: 'spam' }), {
    hidden: undefined,
  })
  assert.deepEqual(await report(db.pool, 'uid-r3', { id: expId, reason: 'spam' }), {
    hidden: { id: expId, roomKey: 'anime:1:all' },
  })
})

test('loadConfig reads ADMIN_OWNER_UIDS and demoSettings reads DEMO_ADMIN_OWNER_UIDS', () => {
  const prodBase = {
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://ani-beam.vercel.app',
    FIREBASE_PROJECT_ID: 'anibeam-ec2b4',
    DATABASE_URL: 'postgres://anibeam@db.example.com:5432/anibeam',
  }
  assert.deepEqual(loadConfig(prodBase).adminOwnerUids, [])
  assert.deepEqual(loadConfig({ ...prodBase, ADMIN_OWNER_UIDS: '   ' }).adminOwnerUids, [])
  assert.deepEqual(
    loadConfig({ ...prodBase, ADMIN_OWNER_UIDS: ' uidA, uidB, uidA ' }).adminOwnerUids,
    ['uidA', 'uidB'],
  )
  const maxUid = 'a'.repeat(128)
  assert.deepEqual(loadConfig({ ...prodBase, ADMIN_OWNER_UIDS: maxUid }).adminOwnerUids, [maxUid])
  for (const bad of ['uidA,', 'uidA, , uidB', 'bad uid', 'a'.repeat(129)]) {
    assert.throws(() => loadConfig({ ...prodBase, ADMIN_OWNER_UIDS: bad }), /ADMIN_OWNER_UIDS/, bad)
    // Also throws outside production.
    assert.throws(() => loadConfig({ ADMIN_OWNER_UIDS: bad }), /ADMIN_OWNER_UIDS/, bad)
  }

  // Dev settings: defaults to ['dev:admin'] with dev sign-in, [] when Firebase project is set,
  // and honors explicit DEMO_ADMIN_OWNER_UIDS even alongside DEMO_FIREBASE_PROJECT_ID.
  assert.deepEqual(demoSettings({}).adminOwnerUids, ['dev:admin'])
  assert.deepEqual(demoSettings({ DEMO_FIREBASE_PROJECT_ID: 'anibeam-ec2b4' }).adminOwnerUids, [])
  assert.deepEqual(
    demoSettings({
      DEMO_FIREBASE_PROJECT_ID: 'anibeam-ec2b4',
      DEMO_ADMIN_OWNER_UIDS: 'uidX, uidY, uidX',
    }).adminOwnerUids,
    ['uidX', 'uidY'],
  )
  assert.deepEqual(demoSettings({ DEMO_ADMIN_OWNER_UIDS: 'dev:boss, dev:mod' }).adminOwnerUids, [
    'dev:boss',
    'dev:mod',
  ])
  for (const bad of ['dev:boss,', 'dev:a, , dev:b', 'bad uid', 'a'.repeat(129)])
    assert.throws(() => demoSettings({ DEMO_ADMIN_OWNER_UIDS: bad }), /DEMO_ADMIN_OWNER_UIDS/, bad)
})
