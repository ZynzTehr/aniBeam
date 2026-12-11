// The dev entry's app (demo.ts), apart from starting its Postgres and listening, so that tests can
// build it in their own process: the chat server's routes and sockets, with the dev sign-in
// (verify.ts), or real Google sign-ins with DEMO_FIREBASE_PROJECT_ID set, the two-tab demo's page
// (page.ts), and the routes for the browser checks (test-routes.ts), under the dev entry's
// settings (settings.ts).
import type pg from 'pg'
import { buildApp } from '../app.ts'
import { firebaseVerifier } from '../auth/verify.ts'
import type { RestLimits } from '../moderation/rest-limits.ts'
import { demoPage } from './page.ts'
import { DEMO_REST_LIMITS, type DemoSettings } from './settings.ts'
import { testRoutes, type Refusals } from './test-routes.ts'
import { devVerifier } from './verify.ts'

/**
 * The app on `pool`, for a dev entry listening on `port` (0 for one the system picks), with
 * `settings`. `restLimits` are DEMO_REST_LIMITS unless a test sets tighter ones, `now` the limits'
 * clock, the computer's unless a test sets one, and `logger` true to log to stdout.
 */
export function devApp({
  pool,
  port,
  settings,
  logger = false,
  restLimits = DEMO_REST_LIMITS,
  now,
}: {
  pool: pg.Pool
  port: number
  settings: DemoSettings
  logger?: boolean
  restLimits?: RestLimits
  now?: () => number
}) {
  // Its own pages, under either name of this computer, and DEMO_WEB_ORIGIN's, the web dev
  // server's unless set, may open sockets, read its answers and call the routes under /demo/test/,
  // and no other website's. With port 0 its own port isn't known until it listens, so only
  // DEMO_WEB_ORIGIN's may.
  const own = port === 0 ? [] : [`http://127.0.0.1:${port}`, `http://localhost:${port}`]
  const origins = [...own, settings.webOrigin]
  const refusals: Refusals = { connections: 0, requests: 0 }
  const app = buildApp({
    adminOwnerUids: settings.adminOwnerUids,
    corsOrigins: origins,
    logger,
    maxConnectionsPerIp: settings.maxConnectionsPerIp,
    now,
    onRefused: (code) => {
      if (code === 'rate-limited') refusals.requests++
      else refusals.connections++
    },
    pool,
    restLimits,
    // Its pages load Socket.IO's browser file from it.
    serveClient: true,
    transports: settings.transports,
    // With a Firebase project set, its sign-ins, checked as the real server checks them, and no
    // dev:<name>; else the dev sign-in.
    verify: settings.firebaseProjectId ? firebaseVerifier(settings.firebaseProjectId) : devVerifier,
  })
  // The two-tab demo's page, at /demo, and the checks' routes, under /demo/test/.
  demoPage(app)
  testRoutes(app, pool, refusals, origins)
  return app
}
