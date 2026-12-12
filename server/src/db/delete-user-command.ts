// npm run delete-user --workspace server -- <handle> (or --uid=<auth_uid>): deletes an account
// from the real database, from your own computer, with everything chat and My List sync keep of
// it, as for the test accounts you sign in with on your phone and your Mac (README, "Deleting test
// accounts"). The address comes from MIGRATE_DATABASE_URL in server/.env.migrate, read as npm run
// migrate reads it (migrate-file.ts), and nothing else: neither server/.env nor any setting in the
// environment.
//
// By handle, it finds the user ignoring case (Aki is aki); by --uid=<auth_uid>, it also handles
// accounts that synced My List without ever picking a chat handle. It prints the handle (or notes
// a sync-only account), the start of its uid that says how it signed in (dev: for the dev sign-in,
// and none for a Firebase one, such as Google's), never the rest of it, and how many of its
// messages, reports, and synced list_items would go. Only with --yes does it delete them, in one
// transaction: the reports it made, the reports on its messages, its messages, its synced
// list_items (serialized under the per-user pg_advisory_xact_lock shared with POST /me/list/sync),
// then the user (if any). The core tables name each other with no ON DELETE CASCADE
// (migrations/0001_init.sql), so that order is the one Postgres allows, and a row of the user's
// left anywhere else makes the whole delete fail, deleting nothing. Its rows are locked as it
// starts, so a chat message or report the user sends meanwhile waits and then fails, and a
// concurrent My List sync push waits on the per-user advisory lock until the transaction ends. A
// handle or uid no one has deletes nothing and exits 1, as any failure does, saying why.
// --from=<file> reads that file in place of server/.env.migrate, as the tests do, so that they
// never read yours. It prints the database's name and host, as migrate does, and never the
// address's password.
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { HANDLE } from '../routes/me.ts'
import { clientFromFile } from './migrate-file.ts'

const HOW =
  'Run it as npm run delete-user --workspace server -- <handle> (or --uid=<auth_uid>), then again with --yes to delete.'

/** Says `why` and exits 1. */
function fail(why: string): never {
  console.error(`npm run delete-user stopped: ${why}`)
  process.exit(1)
}

/** The command's words: one handle (or --uid=<auth_uid>), and --yes or --from=<file>, if given. */
function read() {
  try {
    return parseArgs({
      options: { yes: { type: 'boolean' }, from: { type: 'string' }, uid: { type: 'string' } },
      allowPositionals: true,
    })
  } catch (err) {
    fail(`${(err as Error).message} ${HOW}`)
  }
}

const asked = read()
const { positionals } = asked
const { yes = false, from, uid } = asked.values
if (uid !== undefined) {
  if (positionals.length !== 0) fail(`give either a handle or --uid, not both. ${HOW}`)
  if (uid.length < 1 || uid.length > 128) fail(`--uid must be 1 to 128 characters. ${HOW}`)
} else if (positionals.length !== 1) {
  fail(`give one handle. ${HOW}`)
}
const handle = uid === undefined ? (positionals[0] as string) : undefined
if (handle !== undefined && !HANDLE.test(handle))
  fail(`${handle} isn't a handle, which is 3 to 20 of A to Z, a to z, 0 to 9 and _.`)

const file = from ?? fileURLToPath(new URL('../../.env.migrate', import.meta.url))
const client = clientFromFile(file, from ?? 'server/.env.migrate', fail)
console.log(`Database ${client.database} at ${client.host}`)
// A connection Postgres ends while a query waits comes here, rather than ending the process
// unheard; the query under way then fails, and says so below.
client.on('error', () => {})

/** The account's rows, locked, and what would go with them; or null if nothing matches. */
async function find() {
  const { rows } =
    handle !== undefined
      ? await client.query<{ id: string; handle: string; auth_uid: string }>(
          'select id, handle, auth_uid from users where lower(handle) = lower($1) for update',
          [handle],
        )
      : await client.query<{ id: string; handle: string; auth_uid: string }>(
          'select id, handle, auth_uid from users where auth_uid = $1 for update',
          [uid!],
        )
  const user = rows[0] ?? null
  if (!user && handle !== undefined) return null

  const authUid = user ? user.auth_uid : uid!
  let messagesCount = 0
  let made = 0
  let on = 0
  if (user) {
    const messages = await client.query('select id from messages where user_id = $1 for update', [
      user.id,
    ])
    messagesCount = messages.rowCount ?? 0
    const { rows: reports } = await client.query<{ made: number; on: number }>(
      `select count(*) filter (where reporter_id = $1)::int as made,
              count(*) filter (where reporter_id <> $1)::int as on
         from reports
        where reporter_id = $1 or message_id in (select id from messages where user_id = $1)`,
      [user.id],
    )
    made = reports[0]!.made
    on = reports[0]!.on
  }

  await client.query(`select pg_advisory_xact_lock(hashtextextended('list_items:' || $1, 0))`, [
    authUid,
  ])
  const listRows = await client.query(
    'select anime_id from list_items where auth_uid = $1 for update',
    [authUid],
  )
  const listItems = listRows.rowCount ?? 0
  if (!user && listItems === 0) return null

  return {
    user,
    authUid,
    messages: messagesCount,
    made,
    on,
    listItems,
  }
}

let found: Awaited<ReturnType<typeof find>>
try {
  await client.connect()
  await client.query('begin')
  found = await find()
  if (found && yes) {
    if (found.user) {
      const id = found.user.id
      await client.query('delete from reports where reporter_id = $1', [id])
      await client.query(
        'delete from reports where message_id in (select id from messages where user_id = $1)',
        [id],
      )
      await client.query('delete from messages where user_id = $1', [id])
    }
    await client.query('delete from list_items where auth_uid = $1', [found.authUid])
    if (found.user) await client.query('delete from users where id = $1', [found.user.id])
    await client.query('commit')
  } else await client.query('rollback')
} catch (err) {
  await client.end().catch(() => {})
  fail(`nothing was deleted: ${(err as Error).message}`)
}
await client.end()

if (!found) {
  fail(
    handle !== undefined
      ? `no user has the handle ${handle} in this database. Nothing was deleted.`
      : 'no user or synced list items exist for that uid in this database. Nothing was deleted.',
  )
}
const { user, authUid, messages, made, on, listItems } = found
const colon = authUid.indexOf(':')
const uidKind =
  colon > 0
    ? `its uid starts ${authUid.slice(0, colon + 1)}`
    : 'its uid has no prefix, a Firebase sign-in, such as Google'
if (user) {
  console.log(`User ${user.handle}: ${uidKind}.`)
  const listPart =
    listItems > 0 ? ` and ${listItems} synced list ${listItems === 1 ? 'item' : 'items'}` : ''
  const counts = `${messages} ${messages === 1 ? 'message' : 'messages'} and ${made + on} ${
    made + on === 1 ? 'report' : 'reports'
  } (${made} made by it, ${on} on its messages)${listPart}`
  console.log(
    yes
      ? `Deleted: ${counts}, then the user.`
      : `It has ${counts}. Nothing was deleted: to delete them and the user, run this again with --yes.`,
  )
} else {
  console.log(`Sync-only account (no chat handle): ${uidKind}.`)
  const listCounts = `${listItems} synced list ${listItems === 1 ? 'item' : 'items'}`
  console.log(
    yes
      ? `Deleted: ${listCounts}.`
      : `It has ${listCounts}. Nothing was deleted: to delete ${listItems === 1 ? 'it' : 'them'}, run this again with --yes.`,
  )
}
