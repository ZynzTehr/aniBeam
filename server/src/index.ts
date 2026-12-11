import pg from 'pg'
import { buildApp } from './app.ts'
import { firebaseVerifier } from './auth/verify.ts'
import { loadConfig, type Config } from './config.ts'

// Settings that are missing or unsafe in production stop the server here, before it listens.
let config: Config
try {
  config = loadConfig()
} catch (err) {
  console.error((err as Error).message)
  process.exit(1)
}

// The chat server's entry: builds the app and listens. The database is at DATABASE_URL, which
// production requires (config.ts): the pool connects only at the first query, so the server would
// otherwise start, and answer /health, without one.
const pool = new pg.Pool({ connectionString: config.databaseUrl })
const app = buildApp({
  adminOwnerUids: config.adminOwnerUids,
  clientIpHeader: config.clientIpHeader,
  corsOrigins: config.corsOrigins,
  logger: true,
  maxConnectionsPerIp: config.maxConnectionsPerIp,
  pool,
  // Socket.IO's browser file is for the dev entry's page; the web app brings its own client.
  serveClient: false,
  trustProxy: config.trustProxy,
  verify: firebaseVerifier(config.firebaseProjectId),
})
app.addHook('onClose', () => pool.end())
// Postgres can end a connection the pool holds idle, as a restart or a host that cuts idle
// connections does. The pool lets that connection go, the next query opens a new one, and the
// error comes here: unheard, it would end the process. The log keeps its code and message, not
// the error whole, which carries the pool's client with the database's name and address.
pool.on('error', (err: Error & { code?: string }) =>
  app.log.error({ code: err.code }, `An idle database connection failed: ${err.message}`),
)

// A host stops the server with SIGTERM: stop taking requests, let the ones under way finish, and
// exit once nothing is left open.
process.once('SIGTERM', () => void app.close())

const port = Number(process.env.PORT ?? 3001)

try {
  await app.listen({ port, host: '0.0.0.0' })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
