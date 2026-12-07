// npm run migrate --workspace server: runs the migrations (migrate.ts) on the real database, from
// your own computer (D15). The address comes from MIGRATE_DATABASE_URL in server/.env.migrate, a
// file of its own, read by migrate-file.ts, which reads nothing else: neither server/.env nor any
// setting in the environment. A file path given after the command reads that file instead, as the
// tests do, so that they never read yours. It prints the database's name and host, as pg reads
// them, and each file it ran, or "none needed", and never the password; any failure exits 1,
// saying why.
import { fileURLToPath } from 'node:url'
import { migrate } from './migrate.ts'
import { clientFromFile } from './migrate-file.ts'

/** Says `why` and exits 1. */
function fail(why: string): never {
  console.error(`npm run migrate stopped: ${why}`)
  process.exit(1)
}

const given = process.argv[2]
const file = given ?? fileURLToPath(new URL('../../.env.migrate', import.meta.url))
const shown = given ?? 'server/.env.migrate'
const client = clientFromFile(file, shown, fail)

// The migrations hold a lock from their start to their end (migrate.ts), which needs one session
// of Postgres's own all along. Neon's pooled address shares sessions out between clients, so the
// lock could be let go, or held by another client, while the files run. Its host has -pooler in
// it, in capitals or not, since DNS ignores a name's case, and the direct address is the same one
// without it.
const { host, database } = client
if (host.toLowerCase().includes('-pooler'))
  fail(
    `the host ${host} is Neon's pooled address, which can't hold the migrations' lock. Use the direct address: the same one with the host ${host.replace(/-pooler/i, '')}.`,
  )

console.log(`Database ${database} at ${host}`)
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
