import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { ERROR_CODES } from '@anibeam/shared'
import { buildApp } from '../app.ts'
import { BadToken, type Verify } from '../auth/verify.ts'
import { loadConfig } from '../config.ts'
import { demoSettings } from '../dev/settings.ts'
import { report } from '../moderation/reports.ts'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import { ask, client, connected, listen, ORIGIN } from '../testing/sockets.ts'

// Failing-first tests for PR 1 Commit 1:
// - Migration 0002_admin.sql columns/constraints & admin_actions table
// - Timed bans expiring automatically across GET /me, message:send, and message:report
// - Dismissed reports excluded from 3-report auto-hide
// - 'forbidden' error code in shared/src/errors.ts
// - ADMIN_OWNER_UIDS and DEMO_ADMIN_OWNER_UIDS config parsing

const TOKENS: Record<string, string> = {
  'tok-expired': 'uid-expired',
  'tok-active': 'uid-active',
  'tok-author': 'uid-author',
  'tok-r1': 'uid-r1',
  'tok-r2': 'uid-r2',
  'tok-r3': 'uid-r3',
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
  assert.ok((ERROR_CODES as readonly string[]).includes('forbidden'))
})

test('0002_admin.sql adds role, banned_reason, banned_until, dismissed_at, and admin_actions', async () => {
  const { rows: tables } = await db.pool.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = 'public' and tablename = 'admin_actions'",
  )
  assert.deepEqual(tables, [{ name: 'admin_actions' }])

  await db.pool.query(
    `insert into users (auth_uid, handle, role, banned_at, banned_until, banned_reason)
     values ('uid-role-ok', 'role_ok', 'admin', now(), now() + interval '1 hour', 'test reason')`,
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
  await db.pool.query(
    `insert into admin_actions (actor_uid, actor_handle, action, target_user_id, target_handle, target_message_id, room_key, reason, meta)
     values ('uid-owner', 'owner', 'hide_message', $1, 'role_ok', $2, 'anime:1:all', 'spoiler', '{"live":true}'::jsonb)`,
    [u[0].id, m[0].id],
  )
  await assert.rejects(
    db.pool.query(`insert into admin_actions (actor_uid, action) values ('uid-owner', 'nuke_all')`),
    /admin_actions_action_check/,
  )
  // Deleting message & user sets foreign keys on admin_actions to null instead of failing.
  await db.pool.query('delete from messages where id = $1', [m[0].id])
  await db.pool.query('delete from users where id = $1', [u[0].id])
  const { rows: kept } = await db.pool.query<{
    target_user_id: string | null
    target_message_id: string | null
    target_handle: string | null
  }>(
    `select target_user_id, target_message_id, target_handle from admin_actions where actor_uid = 'uid-owner'`,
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

  // message:report: expired ban can report another user's message; active timed ban is refused 'banned'.
  const { rows: authorMsg } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'author post' from users where auth_uid = 'uid-author' returning id`,
  )
  const msgId = Number(authorMsg[0].id)
  assert.deepEqual(await report(db.pool, 'uid-expired', { id: msgId, reason: 'spam' }), {
    hidden: undefined,
  })
  assert.equal(await report(db.pool, 'uid-active', { id: msgId, reason: 'spam' }), 'banned')
})

test('dismissed reports do not count toward the 3-report auto-hide threshold', async () => {
  await db.pool.query(
    `insert into users (auth_uid, handle) values
       ('uid-r1', 'rep1'), ('uid-r2', 'rep2'), ('uid-r3', 'rep3')
     on conflict do nothing`,
  )
  const { rows: msg } = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body)
     select 'anime:1:all', id, 'watch dismissed count' from users where auth_uid = 'uid-author' returning id`,
  )
  const id = Number(msg[0].id)
  assert.deepEqual(await report(db.pool, 'uid-r1', { id, reason: 'spam' }), { hidden: undefined })
  assert.deepEqual(await report(db.pool, 'uid-r2', { id, reason: 'spam' }), { hidden: undefined })
  // Dismiss those 2 reports; the 3rd reporter should NOT trigger hide because only 1 active report exists.
  await db.pool.query('update reports set dismissed_at = now() where message_id = $1', [id])
  assert.deepEqual(await report(db.pool, 'uid-r3', { id, reason: 'spam' }), { hidden: undefined })
})

test('loadConfig reads ADMIN_OWNER_UIDS and demoSettings reads DEMO_ADMIN_OWNER_UIDS', () => {
  const prodBase = {
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://ani-beam.vercel.app',
    FIREBASE_PROJECT_ID: 'anibeam-ec2b4',
    DATABASE_URL: 'postgres://anibeam@db.example.com:5432/anibeam',
  }
  assert.deepEqual((loadConfig(prodBase) as { adminOwnerUids?: string[] }).adminOwnerUids, [])
  assert.deepEqual(
    (loadConfig({ ...prodBase, ADMIN_OWNER_UIDS: ' uidA, uidB ' }) as { adminOwnerUids?: string[] })
      .adminOwnerUids,
    ['uidA', 'uidB'],
  )
  assert.throws(() => loadConfig({ ...prodBase, ADMIN_OWNER_UIDS: 'uidA,' }), /ADMIN_OWNER_UIDS/)
  assert.throws(() => loadConfig({ ...prodBase, ADMIN_OWNER_UIDS: 'bad uid' }), /ADMIN_OWNER_UIDS/)

  // Dev settings: defaults to ['dev:admin'] with dev sign-in, [] when Firebase project is set.
  assert.deepEqual((demoSettings({}) as { adminOwnerUids?: string[] }).adminOwnerUids, [
    'dev:admin',
  ])
  assert.deepEqual(
    (demoSettings({ DEMO_FIREBASE_PROJECT_ID: 'anibeam-ec2b4' }) as { adminOwnerUids?: string[] })
      .adminOwnerUids,
    [],
  )
  assert.deepEqual(
    (
      demoSettings({ DEMO_ADMIN_OWNER_UIDS: 'dev:boss, dev:mod' }) as {
        adminOwnerUids?: string[]
      }
    ).adminOwnerUids,
    ['dev:boss', 'dev:mod'],
  )
  assert.throws(() => demoSettings({ DEMO_ADMIN_OWNER_UIDS: 'bad uid' }), /DEMO_ADMIN_OWNER_UIDS/)
})
