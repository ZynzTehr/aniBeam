// The real database's address, as the commands you run from your own computer read it (npm run
// migrate, migrate-command.ts, and npm run delete-user, delete-user-command.ts): MIGRATE_DATABASE_URL
// in server/.env.migrate, a file of its own, so that npm run dev:server, which reads server/.env,
// can never reach it. The file is read here, with util.parseEnv, rather than with node --env-file,
// which would put the address in the environment and stop with Node's own words when the file is
// missing: here a missing file is named, with what to put in it. Nothing else is read, neither
// server/.env nor a DATABASE_URL, MIGRATE_DATABASE_URL or Postgres's own PG* settings in the
// environment, so a setting left in a terminal can't send a command to another database. Nothing
// here prints the address or its password.
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'

/**
 * A client, not yet connected, for the address MIGRATE_DATABASE_URL gives in `file`, called
 * `shown` in what it says. Anything wrong with the file or the address goes to `fail`, saying why.
 */
export function clientFromFile(file: string, shown: string, fail: (why: string) => never) {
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
  // The address alone says where. pg fills a part it leaves out, such as the port or the
  // database, from Postgres's own settings in the environment (PGHOST, PGPORT, PGDATABASE and the
  // rest), so those are dropped first, and an address with no host at all is refused.
  for (const name of Object.keys(process.env)) if (name.startsWith('PG')) delete process.env[name]
  if (url.hostname === '')
    fail(`MIGRATE_DATABASE_URL in ${shown} names no host: copy the whole address Neon shows.`)
  // pg reads the address by rules of its own: it decodes a %-escape in the host, and a host given
  // after the ?, as ?host=, wins over the one before it. So the client is made here, which
  // connects to nothing yet, and what a command checks or prints is the host and the database it
  // will use, not the URL's.
  try {
    return new pg.Client({ connectionString: address })
  } catch {
    fail(
      `MIGRATE_DATABASE_URL in ${shown} isn't written right, so pg can't read it (a % that doesn't start a %-escape, such as %40, is one cause): copy the whole address Neon shows.`,
    )
  }
}
