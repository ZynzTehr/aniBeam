import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { testDatabase, type TestDatabase } from '../testing/database.ts'

// npm run migrate, run as you would run it, on the tests' Postgres. Each run reads a file of the
// test's own, named after the command, never server/.env.migrate, which holds the real address.

const SERVER = fileURLToPath(new URL('../../', import.meta.url))
const COMMAND = fileURLToPath(new URL('migrate-command.ts', import.meta.url))

/** Two empty databases, as a new Neon one starts: one to migrate, and one nothing may touch. */
let db: TestDatabase
let untouched: TestDatabase
before(async () => {
  db = await testDatabase({ template: 'template0' })
  untouched = await testDatabase({ template: 'template0' })
})
after(async () => {
  await db?.close()
  await untouched?.close()
})

/**
 * Runs the command on a file holding `contents` (none at all if undefined), with `env` added to
 * the environment, through npm run as you would with `npm`, and gives its exit code and output.
 */
async function migrateWith(
  t: TestContext,
  contents: string | undefined,
  { npm = false, env = {} }: { npm?: boolean; env?: Record<string, string> } = {},
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'anibeam-migrate-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, '.env.migrate')
  if (contents !== undefined) writeFileSync(file, contents, { mode: 0o600 })
  const child = npm
    ? spawn('npm', ['run', '--silent', 'migrate', '--', file], {
        cwd: SERVER,
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn(process.execPath, [COMMAND, file], {
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk))
  // close, not exit: once its output has all been read.
  const [code] = (await once(child, 'close')) as [number | null]
  return { code, out, err, file }
}

/** The tables in `database`, by name. */
async function tables(database: TestDatabase) {
  const { rows } = await database.pool.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = 'public' order by 1",
  )
  return rows.map((row) => row.name)
}

test('npm run migrate runs 0001_init.sql on the database the file names, then says none needed', async (t) => {
  const first = await migrateWith(t, `MIGRATE_DATABASE_URL=${db.url}\n`, { npm: true })
  assert.equal(first.code, 0, first.err)
  const { hostname, password, pathname } = new URL(db.url)
  assert.equal(first.out, `Database ${pathname.slice(1)} at ${hostname}\nRan 0001_init.sql\n`)
  assert.deepEqual(await tables(db), ['messages', 'reports', 'schema_migrations', 'users'])
  const second = await migrateWith(t, `MIGRATE_DATABASE_URL=${db.url}\n`, { npm: true })
  assert.equal(second.code, 0, second.err)
  assert.match(second.out, /^Migrations: none needed/m)
  assert.doesNotMatch(second.out, /Ran /)
  // The address's password is never shown, so the output can go into a chat or a screenshot.
  for (const { out, err } of [first, second]) assert.ok(!`${out}${err}`.includes(password))
})

test("a -pooler address is refused, naming the direct one's host, and nothing is reached", async (t) => {
  // ?host= points pg at 127.0.0.1:1 underneath, where nothing listens, so a run that let the
  // address through would fail here, and never reach the internet.
  const pooled =
    'postgres://anibeam@ep-cool-name-123456-pooler.us-east-2.aws.neon.tech/neondb?host=127.0.0.1&port=1'
  const { code, out, err } = await migrateWith(t, `MIGRATE_DATABASE_URL=${pooled}\n`)
  assert.equal(code, 1, out)
  assert.match(
    err,
    /ep-cool-name-123456-pooler\.us-east-2\.aws\.neon\.tech is Neon's pooled address/,
  )
  assert.match(err, /Use the direct address: the same one with the host ep-cool-name-123456\.us-/)
  assert.doesNotMatch(err, /ECONNREFUSED/)
  assert.equal(out, '')
})

test('with no file, or no MIGRATE_DATABASE_URL in it, it exits 1 saying so, and reads nothing else', async (t) => {
  // An address in the environment, as one left in a terminal would be, is never read.
  const env = { MIGRATE_DATABASE_URL: untouched.url, DATABASE_URL: untouched.url }
  const missing = await migrateWith(t, undefined, { env })
  assert.equal(missing.code, 1)
  assert.match(
    missing.err,
    /\.env\.migrate not found\. Create it with one line, MIGRATE_DATABASE_URL=/,
  )
  const without = await migrateWith(t, `DATABASE_URL=${untouched.url}\n`, { env })
  assert.equal(without.code, 1)
  assert.match(without.err, /MIGRATE_DATABASE_URL is missing from .*\.env\.migrate/)
  const blank = await migrateWith(t, 'MIGRATE_DATABASE_URL=\n', { env })
  assert.equal(blank.code, 1)
  assert.match(blank.err, /MIGRATE_DATABASE_URL is missing/)
  for (const { out } of [missing, without, blank]) assert.equal(out, '')
  assert.deepEqual(await tables(untouched), [])
})

test("an address that isn't Postgres's, or a database that can't be reached, exits 1 with why", async (t) => {
  const bad = await migrateWith(t, 'MIGRATE_DATABASE_URL=not an address\n')
  assert.equal(bad.code, 1)
  assert.match(bad.err, /isn't an address: copy the whole one Neon shows/)
  const other = await migrateWith(t, 'MIGRATE_DATABASE_URL=mysql://anibeam@127.0.0.1:1/x\n')
  assert.equal(other.code, 1)
  assert.match(other.err, /starts mysql:\/\/, not postgres:\/\/ or postgresql:\/\//)
  const down = await migrateWith(t, 'MIGRATE_DATABASE_URL=postgres://anibeam@127.0.0.1:1/x\n')
  assert.equal(down.code, 1)
  assert.match(down.err, /the migrations didn't run: .*ECONNREFUSED/)
})
