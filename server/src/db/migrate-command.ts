// npm run migrate --workspace server: runs the migrations (migrate.ts) on the real database, from
// your own computer (D15). The address comes from MIGRATE_DATABASE_URL in server/.env.migrate, a
// file of its own, so that npm run dev:server, which reads server/.env, can never reach it. The
// script reads that file itself, with util.parseEnv, rather than with node --env-file, which
// would put the address in the environment and stop with Node's own words when the file is
// missing: here a missing file is named, with what to put in it. Nothing else is read, neither
// server/.env nor a DATABASE_URL or MIGRATE_DATABASE_URL in the environment, so a setting left in
// a terminal can't send it to another database. A file path given after the command reads that
// file instead, as the tests do, so that they never read yours. It prints the database's host and
// each file it ran, or "none needed", and never the password; any failure exits 1, saying why.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import pg from 'pg'
import { migrate } from './migrate.ts'

/** Says `why` and exits 1. */
function fail(why: string): never {
  console.error(`npm run migrate stopped: ${why}`)
  process.exit(1)
}

const given = process.argv[2]
const file = given ?? fileURLToPath(new URL('../../.env.migrate', import.meta.url))
const shown = given ?? 'server/.env.migrate'

let text: string
try {
  text = readFileSync(file, 'utf8')
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'ENOENT')
    fail(
      `${shown} not found. Create it with one line, MIGRATE_DATABASE_URL= and the database's direct address, then run this again. It is gitignored, as every .env file is.`,
    )
  fail(`${shown} couldn't be read: ${(err as Error).message}`)
}

const address = parseEnv(text).MIGRATE_DATABASE_URL?.trim()
if (!address)
  fail(
    `MIGRATE_DATABASE_URL is missing from ${shown}: add the line MIGRATE_DATABASE_URL= and the database's direct address.`,
  )

let url: URL
try {
  url = new URL(address)
} catch {
  fail(
    `MIGRATE_DATABASE_URL in ${shown} isn't an address: copy the whole one Neon shows, which starts postgres:// or postgresql://.`,
  )
}
if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')
  fail(
    `MIGRATE_DATABASE_URL in ${shown} starts ${url.protocol}//, not postgres:// or postgresql://.`,
  )
// The migrations hold a lock from their start to their end (migrate.ts), which needs one session
// of Postgres's own all along. Neon's pooled address shares sessions out between clients, so the
// lock could be let go, or held by another client, while the files run. Its host has -pooler in
// it, and the direct address is the same one without it.
if (url.hostname.includes('-pooler'))
  fail(
    `the host ${url.hostname} is Neon's pooled address, which can't hold the migrations' lock. Use the direct address: the same one with the host ${url.hostname.replace('-pooler', '')}.`,
  )

const database = decodeURIComponent(url.pathname.slice(1)) || '(the user name)'
console.log(`Database ${database} at ${url.hostname}`)
const client = new pg.Client({ connectionString: address })
// A connection Postgres ends while the migrations wait comes here, rather than ending the
// process unheard; the query under way then fails, and says so below.
client.on('error', () => {})
let ran: string[]
try {
  await client.connect()
  ran = await migrate(client)
} catch (err) {
  await client.end().catch(() => {})
  fail(`the migrations didn't run: ${(err as Error).message}`)
}
await client.end()
for (const name of ran) console.log(`Ran ${name}`)
if (ran.length === 0) console.log('Migrations: none needed, every file has run on it already.')
