import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { testDatabase, type TestDatabase } from '../testing/database.ts'

// npm run delete-user, run as you would run it, on a database of the test's own, copied from the
// tests' template with its tables. Each run reads a file of the test's own (--from), never
// server/.env.migrate, which holds the real address.

const SERVER = fileURLToPath(new URL('../../', import.meta.url))
const COMMAND = fileURLToPath(new URL('delete-user-command.ts', import.meta.url))

/**
 * A database of the check's own, closed as it ends, with three users and what they posted and
 * reported: aki, signed in with the dev sign-in, posted two messages, one reported by mio, and
 * reported one of nao's; mio, signed in with Google (a Firebase uid, with no prefix), posted one,
 * reported by nao, and reported nao's too; nao posted one.
 */
async function seeded(t: TestContext) {
  const db = await testDatabase()
  t.after(() => db.close())
  const users = await db.pool.query<{ id: string; handle: string }>(
    `insert into users (auth_uid, handle) values
       ('dev:aki', 'aki'), ('Q2xv7RkT1mXy9AbCdEfGhIjKlMn3', 'mio'), ('dev:nao', 'nao')
     returning id, handle`,
  )
  const id = Object.fromEntries(users.rows.map((row) => [row.handle, row.id]))
  const messages = await db.pool.query<{ id: string }>(
    `insert into messages (room_key, user_id, body) values
       ('anime:1:ep:5', $1, 'aki one'), ('anime:1:ep:5', $1, 'aki two'),
       ('anime:1:ep:5', $2, 'mio one'), ('anime:1:ep:5', $3, 'nao one')
     returning id`,
    [id.aki, id.mio, id.nao],
  )
  const [akiOne, , mioOne, naoOne] = messages.rows.map((row) => row.id)
  await db.pool.query(
    `insert into reports (message_id, reporter_id, reason) values
       ($1, $2, 'spam'), ($3, $4, 'abuse'), ($3, $2, 'other'), ($5, $6, 'spoiler')`,
    [akiOne, id.mio, naoOne, id.aki, mioOne, id.nao],
  )
  return db
}

/** What `db` holds: each user, each message by its words, each report as who reported what. */
async function rows(db: TestDatabase) {
  const users = await db.pool.query('select handle from users order by handle')
  const messages = await db.pool.query('select body from messages order by body')
  const reports = await db.pool.query(
    `select reporter.handle || ' reported ' || messages.body as report
       from reports
       join users reporter on reporter.id = reports.reporter_id
       join messages on messages.id = reports.message_id
      order by 1`,
  )
  return {
    users: users.rows.map((row) => row.handle),
    messages: messages.rows.map((row) => row.body),
    reports: reports.rows.map((row) => row.report),
  }
}

/** All of the seeded rows, as rows() gives them. */
const SEEDED = {
  users: ['aki', 'mio', 'nao'],
  messages: ['aki one', 'aki two', 'mio one', 'nao one'],
  reports: [
    'aki reported nao one',
    'mio reported aki one',
    'mio reported nao one',
    'nao reported mio one',
  ],
}

/**
 * Runs the command with `words` after it, reading a file of the check's own that holds `address`
 * as MIGRATE_DATABASE_URL, with `env` added to the environment, through npm run as you would if
 * `npm`; gives its exit code and output.
 */
async function deleteUser(
  t: TestContext,
  address: string,
  words: string[],
  { npm = false, env = {} }: { npm?: boolean; env?: Record<string, string> } = {},
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'anibeam-delete-user-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, '.env.migrate')
  writeFileSync(file, `MIGRATE_DATABASE_URL=${address}\n`, { mode: 0o600 })
  const args = [...words, `--from=${file}`]
  const child = npm
    ? spawn('npm', ['run', '--silent', 'delete-user', '--', ...args], {
        cwd: SERVER,
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn(process.execPath, [COMMAND, ...args], {
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk))
  const [code] = (await once(child, 'close')) as [number | null]
  return { code, out, err }
}

test('without --yes, npm run delete-user says whose account it is, how it signed in, and what would go with it, and deletes nothing', async (t) => {
  const db = await seeded(t)
  const { hostname, password, pathname } = new URL(db.url)
  const where = `Database ${pathname.slice(1)} at ${hostname}\n`
  const aki = await deleteUser(t, db.url, ['aki'], { npm: true })
  assert.equal(aki.code, 0, aki.err)
  assert.equal(
    aki.out,
    `${where}User aki: its uid starts dev:.\nIt has 2 messages and 2 reports (1 made by it, 1 on its messages). Nothing was deleted: to delete them and the user, run this again with --yes.\n`,
  )
  // A Firebase uid is never shown, nor any of it: it has no prefix.
  const mio = await deleteUser(t, db.url, ['mio'])
  assert.equal(mio.code, 0, mio.err)
  assert.equal(
    mio.out,
    `${where}User mio: its uid has no prefix, a Firebase sign-in, such as Google.\nIt has 1 message and 3 reports (2 made by it, 1 on its messages). Nothing was deleted: to delete them and the user, run this again with --yes.\n`,
  )
  assert.deepEqual(await rows(db), SEEDED)
  for (const { out, err } of [aki, mio]) {
    assert.ok(!`${out}${err}`.includes(password), 'the password was shown')
    assert.ok(!`${out}${err}`.includes('Q2xv7RkT'), 'the uid was shown')
  }
})

test('with --yes, it deletes the reports the user made, the reports on its messages, its messages and the user, finding the handle whatever its case, and touches no one else’s', async (t) => {
  const db = await seeded(t)
  const { code, out, err } = await deleteUser(t, db.url, ['AKI', '--yes'])
  assert.equal(code, 0, err)
  assert.match(
    out,
    /\nUser aki: its uid starts dev:\.\nDeleted: 2 messages and 2 reports \(1 made by it, 1 on its messages\), then the user\.\n$/,
  )
  assert.deepEqual(await rows(db), {
    users: ['mio', 'nao'],
    messages: ['mio one', 'nao one'],
    reports: ['mio reported nao one', 'nao reported mio one'],
  })
  // Once deleted, the handle is no one's.
  const again = await deleteUser(t, db.url, ['aki', '--yes'])
  assert.equal(again.code, 1)
})

test('a handle no one has, or words that are no handle, delete nothing and exit 1, saying so', async (t) => {
  const db = await seeded(t)
  const nobody = await deleteUser(t, db.url, ['rei', '--yes'])
  assert.equal(nobody.code, 1)
  assert.equal(
    nobody.err,
    'npm run delete-user stopped: no user has the handle rei in this database. Nothing was deleted.\n',
  )
  const wrong = await deleteUser(t, db.url, ['a b', '--yes'])
  assert.equal(wrong.code, 1)
  assert.match(wrong.err, /a b isn't a handle, which is 3 to 20 of A to Z/)
  assert.equal(wrong.out, '', 'it reached the database')
  for (const words of [[], ['aki', 'mio'], ['aki', '--yse']]) {
    const asked = await deleteUser(t, db.url, words)
    assert.equal(asked.code, 1, words.join(' '))
    assert.match(asked.err, /Run it as npm run delete-user --workspace server -- <handle>/)
  }
  assert.deepEqual(await rows(db), SEEDED)
})

test('it reads only the file it is given: an address or Postgres settings in the environment change nothing', async (t) => {
  const db = await seeded(t)
  const other = await seeded(t)
  const env = {
    MIGRATE_DATABASE_URL: other.url,
    DATABASE_URL: other.url,
    PGDATABASE: new URL(other.url).pathname.slice(1),
  }
  const { code, err } = await deleteUser(t, db.url, ['nao', '--yes'], { env })
  assert.equal(code, 0, err)
  assert.deepEqual((await rows(db)).users, ['aki', 'mio'])
  assert.deepEqual(await rows(other), SEEDED)
})

test('a delete Postgres refuses deletes nothing, and says why', async (t) => {
  const db = await seeded(t)
  // A table of rows that name aki's messages, as a later migration might add, that the command
  // doesn't know of: Postgres refuses to delete the messages, and so nothing goes.
  await db.pool.query(
    `create table pins (message_id bigint not null references messages (id));
     insert into pins select id from messages where body = 'aki one'`,
  )
  const { code, out, err } = await deleteUser(t, db.url, ['aki', '--yes'])
  assert.equal(code, 1)
  assert.match(err, /^npm run delete-user stopped: nothing was deleted: .*pins/)
  assert.doesNotMatch(out, /Deleted/)
  assert.deepEqual(await rows(db), SEEDED)
})

test('with --yes, delete-user succeeds when admin_actions references the user and their messages, nulling FKs and keeping audit history', async (t) => {
  const db = await seeded(t)
  const { rows: akiRows } = await db.pool.query<{ id: string }>(
    `select id from users where handle = 'aki'`,
  )
  const { rows: msgRows } = await db.pool.query<{ id: string }>(
    `select id from messages where body = 'aki one'`,
  )
  await db.pool.query(
    `insert into admin_actions (actor_uid, actor_handle, action, target_user_id, target_handle, target_message_id, room_key, reason)
     values
       ('uid-owner', 'boss', 'hide_message', $1, 'aki', $2, 'anime:1:ep:5', null),
       ('uid-owner', 'boss', 'ban_user', $1, 'aki', null, null, 'test ban')`,
    [akiRows[0].id, msgRows[0].id],
  )
  const { code, err } = await deleteUser(t, db.url, ['aki', '--yes'])
  assert.equal(code, 0, err)
  assert.deepEqual((await rows(db)).users, ['mio', 'nao'])
  const { rows: audit } = await db.pool.query<{
    action: string
    target_user_id: string | null
    target_message_id: string | null
    target_handle: string | null
    reason: string | null
  }>(
    `select action, target_user_id, target_message_id, target_handle, reason
     from admin_actions order by id asc`,
  )
  assert.deepEqual(audit, [
    {
      action: 'hide_message',
      target_user_id: null,
      target_message_id: null,
      target_handle: 'aki',
      reason: null,
    },
    {
      action: 'ban_user',
      target_user_id: null,
      target_message_id: null,
      target_handle: 'aki',
      reason: 'test ban',
    },
  ])
})

test('delete-user reports and deletes synced list_items for the user auth_uid without touching others, and rolls back atomically on FK failure', async (t) => {
  const db = await seeded(t)
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at, deleted)
     values
       ('dev:aki', 154587, 'SAVED', true, 1000, false),
       ('dev:aki', 21, 'WANT', false, 2000, true),
       ('dev:nao', 1, 'SAVED', false, 3000, false)`,
  )
  const dry = await deleteUser(t, db.url, ['aki'])
  assert.equal(dry.code, 0, dry.err)
  assert.match(dry.out, /2 synced list items\. Nothing was deleted/)
  const { rows: afterDry } = await db.pool.query<{ auth_uid: string; anime_id: number }>(
    'select auth_uid, anime_id from list_items order by auth_uid, anime_id',
  )
  assert.equal(afterDry.length, 3, 'dry run must not delete any list_items')

  // Singular wording check ("1 synced list item") for nao.
  const dryNao = await deleteUser(t, db.url, ['nao'])
  assert.equal(dryNao.code, 0, dryNao.err)
  assert.match(dryNao.out, /and 1 synced list item\. Nothing was deleted/)

  // FK failure on users (after delete from list_items runs) rolls back list_items too.
  await db.pool.query(
    `create table user_locks (user_id bigint not null references users (id));
     insert into user_locks select id from users where handle = 'nao'`,
  )
  const blocked = await deleteUser(t, db.url, ['nao', '--yes'])
  assert.equal(blocked.code, 1)
  assert.match(blocked.err, /nothing was deleted: .*user_locks/)
  const { rows: naoStillThere } = await db.pool.query<{ anime_id: number }>(
    `select anime_id from list_items where auth_uid = 'dev:nao'`,
  )
  assert.deepEqual(naoStillThere, [{ anime_id: 1 }])

  const del = await deleteUser(t, db.url, ['aki', '--yes'])
  assert.equal(del.code, 0, del.err)
  assert.match(del.out, /Deleted: .*2 synced list items, then the user\./)

  assert.deepEqual((await rows(db)).users, ['mio', 'nao'])
  const { rows: left } = await db.pool.query<{ auth_uid: string; anime_id: number }>(
    'select auth_uid, anime_id from list_items order by auth_uid, anime_id',
  )
  assert.deepEqual(left, [{ auth_uid: 'dev:nao', anime_id: 1 }])
})

test('delete-user --uid deletes handle-less sync-only accounts and full accounts without ever printing a Firebase uid', async (t) => {
  const db = await seeded(t)
  const secretUid = 'Z9xY8wV7uT6sR5qP4oN3mL2kJ1hG'
  const secretPluralUid = 'Y8wV7uT6sR5qP4oN3mL2kJ1hGfEd'
  await db.pool.query(
    `insert into list_items (auth_uid, anime_id, status, favorite, updated_at, deleted)
     values
       ($1, 154587, 'SAVED', true, 1000, false),
       ($2, 10, 'SAVED', false, 1000, false),
       ($2, 20, 'WANT', true, 1001, false),
       ('dev:aki', 21, 'WANT', false, 2000, false)`,
    [secretUid, secretPluralUid],
  )

  // Dry run on handle-less Firebase sync-only account (singular item + "to delete it", UID never printed).
  const dry = await deleteUser(t, db.url, [`--uid=${secretUid}`])
  assert.equal(dry.code, 0, dry.err)
  assert.match(dry.out, /Sync-only account \(no chat handle\): its uid has no prefix/)
  assert.match(dry.out, /It has 1 synced list item\. Nothing was deleted: to delete it,/)
  assert.ok(!`${dry.out}${dry.err}`.includes(secretUid), 'Firebase uid must never be printed')

  // Dry run and delete on plural sync-only account ("2 synced list items" + "to delete them").
  const dryPlural = await deleteUser(t, db.url, [`--uid=${secretPluralUid}`])
  assert.equal(dryPlural.code, 0, dryPlural.err)
  assert.match(dryPlural.out, /It has 2 synced list items\. Nothing was deleted: to delete them,/)
  const delPlural = await deleteUser(t, db.url, [`--uid=${secretPluralUid}`, '--yes'])
  assert.equal(delPlural.code, 0, delPlural.err)
  assert.match(delPlural.out, /Deleted: 2 synced list items\./)

  // Delete singular handle-less account with --yes.
  const del = await deleteUser(t, db.url, [`--uid=${secretUid}`, '--yes'])
  assert.equal(del.code, 0, del.err)
  assert.match(del.out, /Deleted: 1 synced list item\./)
  assert.ok(!`${del.out}${del.err}`.includes(secretUid), 'Firebase uid must never be printed')
  const { rows: remaining } = await db.pool.query<{ auth_uid: string }>(
    'select auth_uid from list_items',
  )
  assert.deepEqual(remaining, [{ auth_uid: 'dev:aki' }])

  // Missing uid exits 1 and never echoes the uid.
  const missing = await deleteUser(t, db.url, [`--uid=${secretUid}`, '--yes'])
  assert.equal(missing.code, 1)
  assert.match(missing.err, /no user or synced list items exist for that uid/)
  assert.ok(!`${missing.out}${missing.err}`.includes(secretUid))

  // delete-user acquires the exact per-user advisory lock shared with POST /me/list/sync.
  const holder = await db.pool.connect()
  let waiting: ReturnType<typeof deleteUser> | undefined
  try {
    const { rows: pidRows } = await holder.query<{ pid: number }>(
      `select pg_backend_pid() as pid, pg_advisory_lock(hashtextextended('list_items:dev:aki', 0))`,
    )
    const holderPid = pidRows[0].pid
    waiting = deleteUser(t, db.url, ['--uid=dev:aki', '--yes'])
    const deadline = performance.now() + 5000
    let blocked = false
    while (performance.now() < deadline) {
      const { rows: lockRows } = await db.pool.query<{ n: number }>(
        `select count(*)::int as n
           from pg_locks w
           join pg_locks h
             on h.database = w.database
            and h.locktype = w.locktype
            and h.classid = w.classid
            and h.objid = w.objid
            and h.objsubid = w.objsubid
          where w.database = (select oid from pg_database where datname = current_database())
            and w.locktype = 'advisory'
            and not w.granted
            and h.pid = $1
            and h.granted`,
        [holderPid],
      )
      if (lockRows[0].n >= 1) {
        blocked = true
        break
      }
      await new Promise((r) => setTimeout(r, 10))
    }
    assert.equal(blocked, true, 'delete-user must wait on list_items:<uid> advisory lock')
    await holder.query(`select pg_advisory_unlock(hashtextextended('list_items:dev:aki', 0))`)
    const delAki = await waiting
    waiting = undefined
    assert.equal(delAki.code, 0, delAki.err)
    assert.match(delAki.out, /User aki: its uid starts dev:\./)
    assert.match(delAki.out, /Deleted: .*1 synced list item, then the user\./)
  } finally {
    holder.release(true)
    if (waiting) await waiting.catch(() => {})
  }
  assert.deepEqual((await rows(db)).users, ['mio', 'nao'])
  const { rows: afterAki } = await db.pool.query('select auth_uid from list_items')
  assert.deepEqual(afterAki, [], '--uid full-account delete must remove list_items from DB')

  // CLI validation rejects combining handle + --uid (against existing users), empty --uid, and >128-char --uid BEFORE reaching Postgres.
  for (const [bad, pattern] of [
    [['mio', '--uid=dev:nao'], /give either a handle or --uid, not both/],
    [['--uid='], /--uid must be 1 to 128 characters/],
    [[`--uid=${'a'.repeat(129)}`], /--uid must be 1 to 128 characters/],
  ] as const) {
    const res = await deleteUser(t, db.url, [...bad])
    assert.equal(res.code, 1, bad.join(' '))
    assert.equal(
      res.out,
      '',
      `validation must fail before connecting to Postgres: ${bad.join(' ')}`,
    )
    assert.match(res.err, pattern)
  }
})
