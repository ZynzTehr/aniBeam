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

// Bounded pool timeouts prevent hung Neon wakes or runaway queries from wedging all slots.
const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 10,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: 15_000,
  query_timeout: 20_000,
})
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

// Graceful shutdown on SIGTERM/SIGINT with a hard deadline so a wedged query cannot hang exit.
const SHUTDOWN_TIMEOUT_MS = 10_000
let shuttingDown = false
function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return
  shuttingDown = true
  app.log.info({ signal }, 'Shutting down server')
  const deadline = setTimeout(() => {
    app.log.error({ signal }, 'Forced exit after shutdown timeout')
    process.exit(1)
  }, SHUTDOWN_TIMEOUT_MS)
  deadline.unref()
  app
    .close()
    .then(() => {
      clearTimeout(deadline)
    })
    .catch((err) => {
      app.log.error(err, 'Shutdown failed')
      process.exit(1)
    })
}
process.once('SIGTERM', () => shutdown('SIGTERM'))
process.once('SIGINT', () => shutdown('SIGINT'))

const port = Number(process.env.PORT ?? 3001)

try {
  await app.listen({ port, host: '0.0.0.0' })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
