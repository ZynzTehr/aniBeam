// The dev entry's own settings (npm run demo:chat), set before its command, as
// DEMO_WEB_ORIGIN=http://localhost:5600 npm run demo:chat, for the web app's browser checks
// (fixed choices 25 and 26), and DEMO_FIREBASE_PROJECT_ID for real Google sign-ins on this
// computer (the plan's PR 4, item 7). It reads none of server/.env. A bad one stops it before its Postgres
// starts, with every problem named at once, as config.ts does for the real server.
import { MOST_CONNECTIONS_PER_IP, parseOwnerUids } from '../config.ts'
import { MAX_CONNECTIONS_PER_IP } from '../moderation/connections.ts'
import { REST_LIMITS, type RestLimits } from '../moderation/rest-limits.ts'
import type { Transport } from '../sockets/sockets.ts'

/** The web dev server's origin, npm run dev's, which an unset DEMO_WEB_ORIGIN means. */
export const DEMO_WEB_ORIGIN = 'http://localhost:5173'

/**
 * D18's REST limits 100 times over: every browser check's requests come from 127.0.0.1, several
 * check files at once, and a limit they hit by chance would fail a check that tests something
 * else. A check that wants a 429 asks for one, and the counts route says whether any came.
 */
export const DEMO_REST_LIMITS: RestLimits = {
  handle: { ...REST_LIMITS.handle, limit: REST_LIMITS.handle.limit * 100 },
  handlePerIp: { ...REST_LIMITS.handlePerIp, limit: REST_LIMITS.handlePerIp.limit * 100 },
  me: { ...REST_LIMITS.me, limit: REST_LIMITS.me.limit * 100 },
  history: { ...REST_LIMITS.history, limit: REST_LIMITS.history.limit * 100 },
  admin: { ...REST_LIMITS.admin, limit: REST_LIMITS.admin.limit * 100 },
  list: { ...REST_LIMITS.list, limit: REST_LIMITS.list.limit * 100 },
}

export interface DemoSettings {
  /** One more page allowed to call it and open sockets, besides its own (DEMO_WEB_ORIGIN). */
  webOrigin: string
  /** The most connections one IP address may have open at once (DEMO_MAX_CONNECTIONS). */
  maxConnectionsPerIp: number
  /** The ways a socket may connect: polling alone with DEMO_TRANSPORTS=polling, else both. */
  transports: readonly Transport[] | undefined
  /**
   * The Firebase project whose sign-ins it takes in place of the dev sign-in's dev:<name>
   * (DEMO_FIREBASE_PROJECT_ID), or none for the dev sign-in.
   */
  firebaseProjectId: string | undefined
  /**
   * Owner uids granted permanent super-admin access in the dev entry (DEMO_ADMIN_OWNER_UIDS).
   * Defaults to ['dev:admin'] under dev sign-in, and [] when DEMO_FIREBASE_PROJECT_ID is set.
   */
  adminOwnerUids: string[]
}

/** This computer's host names, as URL writes them, that a page of DEMO_WEB_ORIGIN may have. */
const LOCAL = new Set(['localhost', '127.0.0.1'])

/** Reads the settings from `env`, or throws an error that names each problem, one per line. */
export function demoSettings(env: NodeJS.ProcessEnv = process.env): DemoSettings {
  const problems: string[] = []

  // A page on this computer alone, over http://, written as a browser sends its origin: anyone
  // can sign in as anyone here, so no other website's page may call it, and a page served over
  // https:// would be some website's.
  const webOrigin = env.DEMO_WEB_ORIGIN?.trim() || DEMO_WEB_ORIGIN
  if (!isLocalOrigin(webOrigin))
    problems.push(
      `DEMO_WEB_ORIGIN has ${JSON.stringify(webOrigin)}, which isn't a page on this computer: http://localhost or http://127.0.0.1, a port if any, and no path or / at the end, such as ${DEMO_WEB_ORIGIN}.`,
    )

  // As MAX_CONNECTIONS_PER_IP is for the real server (config.ts): every check's sockets come from
  // 127.0.0.1, so the checks set more than the 10 of the default.
  const max = env.DEMO_MAX_CONNECTIONS?.trim()
  let maxConnectionsPerIp = MAX_CONNECTIONS_PER_IP
  if (max && /^\d+$/.test(max) && Number(max) >= 1 && Number(max) <= MOST_CONNECTIONS_PER_IP)
    maxConnectionsPerIp = Number(max)
  else if (max)
    problems.push(
      `DEMO_MAX_CONNECTIONS has ${JSON.stringify(max)}, which isn't a whole number from 1 to 1,000: set it to the most connections one IP address may have open at once, or leave it unset for ${MAX_CONNECTIONS_PER_IP}.`,
    )

  // polling refuses WebSockets, as a network that blocks them would (D12's check). The two-tab
  // demo's page connects over WebSocket alone, so it can't connect then.
  const ways = env.DEMO_TRANSPORTS?.trim()
  let transports: readonly Transport[] | undefined
  if (ways === 'polling') transports = ['polling']
  else if (ways)
    problems.push(
      `DEMO_TRANSPORTS has ${JSON.stringify(ways)}: set it to polling to refuse WebSockets, or leave it unset for both.`,
    )

  // A Firebase project's id, as Firebase writes them: 6 to 30 of a to z, 0 to 9 and -, a letter
  // first and no - last. Not a secret: every page that signs in with it holds it. Set, the dev
  // entry checks real Google sign-ins against that project, as the real server does, and refuses
  // dev:<name>; it still listens on 127.0.0.1 alone.
  const project = env.DEMO_FIREBASE_PROJECT_ID?.trim()
  let firebaseProjectId: string | undefined
  if (project && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) firebaseProjectId = project
  else if (project)
    problems.push(
      `DEMO_FIREBASE_PROJECT_ID has ${JSON.stringify(project)}, which isn't a Firebase project's id: 6 to 30 of a to z, 0 to 9 and -, as the Firebase console's project settings show it, or leave it unset for the dev sign-in.`,
    )

  const parsedOwners = parseOwnerUids(env.DEMO_ADMIN_OWNER_UIDS, 'DEMO_ADMIN_OWNER_UIDS', problems)
  const adminOwnerUids = parsedOwners ?? (firebaseProjectId ? [] : ['dev:admin'])

  if (problems.length > 0)
    throw new Error(`The dev entry can't start:\n${problems.map((p) => `- ${p}`).join('\n')}`)
  return { webOrigin, maxConnectionsPerIp, transports, firebaseProjectId, adminOwnerUids }
}

/** Whether `entry` is http://localhost or http://127.0.0.1, a port if any, as browsers send it. */
function isLocalOrigin(entry: string) {
  try {
    const url = new URL(entry)
    return url.protocol === 'http:' && LOCAL.has(url.hostname) && url.origin === entry
  } catch {
    return false
  }
}
