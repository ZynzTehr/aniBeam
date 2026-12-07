// npm run delete-user --workspace server -- <handle>: deletes a chat account from the real
// database, from your own computer, with everything chat keeps of it, as for the test accounts you
// sign in with on your phone and your Mac (README, "Deleting test accounts"). The address comes
// from MIGRATE_DATABASE_URL in server/.env.migrate, read as npm run migrate reads it
// (migrate-file.ts), and nothing else: neither server/.env nor any setting in the environment.
//
// It finds the user by handle as the server tells handles apart, ignoring case (Aki is aki), and
// prints the handle, the start of its uid that says how it signed in (dev: for the dev sign-in, and
// none for a Firebase one, such as Google's), never the rest of it, and how many of its messages,
// and reports made by it or on its messages, would go. Only with --yes does it delete them, in one
// transaction: the reports it made, the reports on its messages, its messages, then the user. The
// tables name each other with no ON DELETE CASCADE (migrations/0001_init.sql), so that order is
// the one Postgres allows, and a row of the user's left anywhere else makes the whole delete fail,
// deleting nothing. Its rows are locked as it
// starts, so a message or report the user sends meanwhile waits, and then fails. A handle no one
// has deletes nothing and exits 1, as any failure does, saying why. --from=<file> reads that file
// in place of server/.env.migrate, as the tests do, so that they never read yours. It prints the
// database's name and host, as migrate does, and never the address's password.
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { HANDLE } from '../routes/me.ts'
import { clientFromFile } from './migrate-file.ts'

const HOW =
  'Run it as npm run delete-user --workspace server -- <handle>, then again with --yes to delete.'

/** Says `why` and exits 1. */
function fail(why: string): never {
  console.error(`npm run delete-user stopped: ${why}`)
  process.exit(1)
}

/** The command's words: one handle, and --yes or --from=<file>, if given. */
function read() {
  try {
    return parseArgs({
      options: { yes: { type: 'boolean' }, from: { type: 'string' } },
      allowPositionals: true,
    })
  } catch (err) {
    fail(`${(err as Error).message} ${HOW}`)
  }
}

const asked = read()
const { positionals } = asked
const { yes = false, from } = asked.values
if (positionals.length !== 1) fail(`give one handle. ${HOW}`)
const [handle] = positionals as [string]
if (!HANDLE.test(handle))
  fail(`${handle} isn't a handle, which is 3 to 20 of A to Z, a to z, 0 to 9 and _.`)

const file = from ?? fileURLToPath(new URL('../../.env.migrate', import.meta.url))
const client = clientFromFile(file, from ?? 'server/.env.migrate', fail)
console.log(`Database ${client.database} at ${client.host}`)
// A connection Postgres ends while a query waits comes here, rather than ending the process
// unheard; the query under way then fails, and says so below.
client.on('error', () => {})

/** The user's rows, locked, and what would go with them; or null if no one has the handle. */
async function find() {
  const { rows } = await client.query<{ id: string; handle: string; auth_uid: string }>(
    'select id, handle, auth_uid from users where lower(handle) = lower($1) for update',
    [handle],
  )
  const user = rows[0]
  if (!user) return null
  const messages = await client.query('select id from messages where user_id = $1 for update', [
    user.id,
  ])
  const { rows: reports } = await client.query<{ made: number; on: number }>(
    `select count(*) filter (where reporter_id = $1)::int as made,
            count(*) filter (where reporter_id <> $1)::int as on
       from reports
      where reporter_id = $1 or message_id in (select id from messages where user_id = $1)`,
    [user.id],
  )
  return { user, messages: messages.rowCount ?? 0, ...reports[0]! }
}

let found: Awaited<ReturnType<typeof find>>
try {
  await client.connect()
  await client.query('begin')
  found = await find()
  if (found && yes) {
    const id = found.user.id
    await client.query('delete from reports where reporter_id = $1', [id])
    await client.query(
      'delete from reports where message_id in (select id from messages where user_id = $1)',
      [id],
    )
    await client.query('delete from messages where user_id = $1', [id])
    await client.query('delete from users where id = $1', [id])
    await client.query('commit')
  } else await client.query('rollback')
} catch (err) {
  await client.end().catch(() => {})
  fail(`nothing was deleted: ${(err as Error).message}`)
}
await client.end()

if (!found) fail(`no user has the handle ${handle} in this database. Nothing was deleted.`)
const { user, messages, made, on } = found
const colon = user.auth_uid.indexOf(':')
console.log(
  `User ${user.handle}: ${
    colon > 0
      ? `its uid starts ${user.auth_uid.slice(0, colon + 1)}`
      : 'its uid has no prefix, a Firebase sign-in, such as Google'
  }.`,
)
const counts = `${messages} ${messages === 1 ? 'message' : 'messages'} and ${made + on} ${
  made + on === 1 ? 'report' : 'reports'
} (${made} made by it, ${on} on its messages)`
console.log(
  yes
    ? `Deleted: ${counts}, then the user.`
    : `It has ${counts}. Nothing was deleted: to delete them and the user, run this again with --yes.`,
)
