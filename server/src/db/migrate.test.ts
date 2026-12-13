import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import type pg from 'pg'
import { testDatabase } from '../testing/database.ts'
import { migrate } from './migrate.ts'

/** A database with no tables, as a new server's starts, and a client of its own on it. */
async function emptyDatabase(t: TestContext) {
  const db = await testDatabase({ template: 'template0' })
  const client = await db.pool.connect()
  t.after(async () => {
    client.release()
    await db.close()
  })
  return client
}

/** A folder of migration files, deleted after the test. */
function folder(t: TestContext, files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'anibeam-migrations-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [name, sql] of Object.entries(files)) writeFileSync(path.join(dir, name), sql)
  return pathToFileURL(`${dir}/`)
}

/** The tables in a database, by name. */
async function tables(client: pg.ClientBase) {
  const { rows } = await client.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = 'public' order by 1",
  )
  return rows.map((row) => row.name)
}

test('the migrations make the tables, and a second run skips the file already applied', async (t) => {
  const client = await emptyDatabase(t)
  assert.deepEqual(await migrate(client), [
    '0001_init.sql',
    '0002_admin.sql',
    '0003_list_sync.sql',
    '0004_indexes.sql',
  ])
  assert.deepEqual(await tables(client), [
    'admin_actions',
    'list_items',
    'messages',
    'reports',
    'schema_migrations',
    'users',
  ])
  // Running migrations again would fail if already-applied files were not skipped.
  assert.deepEqual(await migrate(client), [])
  const { rows } = await client.query('select name from schema_migrations order by name')
  assert.deepEqual(rows, [
    { name: '0001_init.sql' },
    { name: '0002_admin.sql' },
    { name: '0003_list_sync.sql' },
    { name: '0004_indexes.sql' },
  ])
})

test('files run in name order, and only the new ones run', async (t) => {
  const client = await emptyDatabase(t)
  const dir = folder(t, {
    '0002_b.sql': 'alter table a add column b int;',
    '0001_a.sql': 'create table a (id int);',
    'notes.txt': 'not a migration',
  })
  assert.deepEqual(await migrate(client, dir), ['0001_a.sql', '0002_b.sql'])
  writeFileSync(new URL('0003_c.sql', dir), 'create table c (id int);')
  assert.deepEqual(await migrate(client, dir), ['0003_c.sql'])
  assert.deepEqual(await tables(client), ['a', 'c', 'schema_migrations'])
})

test('a file that fails leaves nothing behind and is not recorded, so it runs again', async (t) => {
  const client = await emptyDatabase(t)
  const dir = folder(t, {
    '0001_ok.sql': 'create table ok (id int);',
    '0002_bad.sql': 'create table half (id int); select 1 / 0;',
  })
  await assert.rejects(migrate(client, dir), /Migration 0002_bad\.sql failed: division by zero/)
  assert.deepEqual(await tables(client), ['ok', 'schema_migrations'])
  const { rows } = await client.query('select name from schema_migrations')
  assert.deepEqual(rows, [{ name: '0001_ok.sql' }])
  writeFileSync(new URL('0002_bad.sql', dir), 'create table half (id int);')
  assert.deepEqual(await migrate(client, dir), ['0002_bad.sql'])
})

test('a .sql file not named NNNN_words.sql stops the run, rather than never running', async (t) => {
  const client = await emptyDatabase(t)
  for (const name of ['0002_add-index.sql', '002_x.sql', '0002_X.SQL']) {
    const dir = folder(t, { '0001_a.sql': 'create table a (id int);', [name]: 'select 1;' })
    await assert.rejects(migrate(client, dir), {
      message: `Migration file ${name} isn't named NNNN_words.sql (4 digits, _, then letters, digits or _)`,
    })
  }
  assert.deepEqual(await tables(client), [])
})

/** How long a run may take to reach a lock before the test fails, in ms. */
const WAIT = 2000

/**
 * The advisory lock the backend `pid` waits for, read from `watcher`'s connection, once it waits
 * for one: its key, as pg_locks writes a lock taken with one bigint.
 */
async function awaitedLock(watcher: pg.ClientBase, pid: number) {
  const deadline = performance.now() + WAIT
  for (;;) {
    const { rows } = await watcher.query<{ key: string }>(
      `select ((classid::bigint << 32) | objid::bigint)::text as key from pg_locks
       where pid = $1 and locktype = 'advisory' and not granted`,
      [pid],
    )
    if (rows[0]) return Number(rows[0].key)
    if (performance.now() > deadline) throw new Error(`backend ${pid} waits for no lock`)
  }
}

test('two runs at once take turns: the second waits for the lock until the first has run its files', async (t) => {
  const db = await testDatabase({ template: 'template0' })
  const [first, second, watcher] = await Promise.all([1, 2, 3].map(() => db.pool.connect()))
  // A file that waits for a lock the test holds, so that the first run stays inside it.
  const dir = folder(t, {
    '0001_a.sql': 'select pg_advisory_xact_lock(1); create table a (id int);',
  })
  await watcher.query('select pg_advisory_lock(1)')
  const runs: Promise<string[]>[] = []
  t.after(async () => {
    await watcher.query('select pg_advisory_unlock_all()')
    await Promise.allSettled(runs)
    for (const client of [first, second, watcher]) client.release()
    await db.close()
  })
  // Read first: a client runs its queries one at a time, so once a run waits, so would this.
  const [firstPid, secondPid] = await Promise.all(
    [first, second].map(
      async (client) =>
        (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0].pid,
    ),
  )
  runs.push(migrate(first, dir))
  assert.equal(await awaitedLock(watcher, firstPid), 1)
  // The first holds the migrations' lock while it runs 0001_a.sql, so the second waits for it,
  // rather than reading that nothing has run and running the file again.
  runs.push(migrate(second, dir))
  assert.equal(await awaitedLock(watcher, secondPid), 7_204_401)
  await watcher.query('select pg_advisory_unlock(1)')
  assert.deepEqual(await Promise.all(runs), [['0001_a.sql'], []])
})
