// The chat server's settings, read from the environment as it starts (server/.env.example lists
// them). In production a missing or unsafe one stops the start, before the server listens, with
// every problem named at once: a server started without them would let the wrong websites call
// it, or take sign-ins it has no project to check against.
import { isIP } from 'node:net'
import { CLIENT_IP_HEADERS, type ClientIpHeader, type TrustProxy } from './client-ip.ts'
import { MAX_CONNECTIONS_PER_IP } from './moderation/connections.ts'

/** The web dev server's origin, which an unset CORS_ORIGIN means outside production. */
export const DEV_ORIGIN = 'http://localhost:5173'

/** The most MAX_CONNECTIONS_PER_IP may be: a whole school's worth on one address, not more. */
export const MOST_CONNECTIONS_PER_IP = 1000

export interface Config {
  /**
   * Comma-separated Firebase uids granted permanent owner (super admin) access on every admin
   * route (ADMIN_OWNER_UIDS). Empty when unset.
   */
  adminOwnerUids: string[]
  /**
   * The header an edge in front of the server writes each client's IP address in
   * (CLIENT_IP_HEADER, client-ip.ts), if one is set.
   */
  clientIpHeader: ClientIpHeader | undefined
  /** The web app's origins, allowed to call the server from a browser (CORS_ORIGIN). */
  corsOrigins: string[]
  /** The Postgres database's address (DATABASE_URL), if one is set. */
  databaseUrl: string | undefined
  /** The Firebase project whose sign-ins the server takes (FIREBASE_PROJECT_ID), if one is set. */
  firebaseProjectId: string | undefined
  /**
   * The most sockets' connections one IP address may have open at once (MAX_CONNECTIONS_PER_IP,
   * moderation/connections.ts).
   */
  maxConnectionsPerIp: number
  /** The proxies trusted to say each client's IP address (TRUST_PROXY, client-ip.ts). */
  trustProxy: TrustProxy
}

/** Reads the settings from `env`, or throws an error that names each problem, one per line. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production'
  const problems: string[] = []

  const origins = env.CORS_ORIGIN?.trim()
  if (!origins && production)
    problems.push(
      "CORS_ORIGIN is missing: set it to the web app's origin, such as https://anibeam.app.",
    )
  const corsOrigins = origins ? origins.split(',').map((entry) => entry.trim()) : [DEV_ORIGIN]
  // A browser sends its page's origin exactly: a scheme, a host and a port if any, with no path
  // and no / at the end, so an entry written any other way would never match and is a mistake,
  // a wildcard too, which URL takes as a host. This holds outside production too, where a typo
  // would only show as a refused request. In production each is https://, but for this
  // computer's: a page sent over http:// can be changed on its way, to read the answers too.
  for (const entry of corsOrigins)
    if (entry.includes('*'))
      problems.push(
        `CORS_ORIGIN has ${JSON.stringify(entry)}, and a * matches no page, since a browser sends its page's origin exactly: list each origin, comma-separated.`,
      )
    else if (!isOrigin(entry))
      problems.push(
        `CORS_ORIGIN has ${JSON.stringify(entry)}, which isn't an origin: http:// or https://, a host and a port if any, and no path or / at the end, such as https://anibeam.app.`,
      )
    else if (production && entry.startsWith('http:') && !LOCAL.has(new URL(entry).hostname))
      problems.push(
        `CORS_ORIGIN has ${JSON.stringify(entry)}, which isn't https://: in production only this computer's pages (localhost, 127.0.0.1) may be http://.`,
      )

  const firebaseProjectId = env.FIREBASE_PROJECT_ID?.trim() || undefined
  if (!firebaseProjectId && production)
    problems.push(
      'FIREBASE_PROJECT_ID is missing: set it to the Firebase project that signs users in.',
    )
  // Firebase's own libraries take tokens no one signed when this is set, for its emulator. The
  // server checks tokens itself and never reads it, but a production server with it set is
  // misconfigured, and would be unsafe the day a Firebase library joins.
  if (env.FIREBASE_AUTH_EMULATOR_HOST !== undefined && production)
    problems.push(
      'FIREBASE_AUTH_EMULATOR_HOST is set: unset it, since it is for the emulator only.',
    )

  // Unset, no proxy is trusted, and each client's IP is its connection's. Then the hop count 1,
  // or the proxies' addresses, so that only the X-Forwarded-For entries they added are read
  // (fixed choice 3). This holds outside production too, since a wrong one only shows as limits
  // that count the wrong address. true, as Express and Fastify take it, trusts every hop, so
  // the leftmost entry, which any client can write, would be taken as its address.
  const trust = env.TRUST_PROXY?.trim()
  let trustProxy: TrustProxy
  if (trust === '1') trustProxy = 1
  else if (trust?.toLowerCase() === 'true')
    problems.push(
      "TRUST_PROXY is true, which trusts every hop, so a client could write its own address at the start of X-Forwarded-For: set it to the proxy's address, or to 1 for the one proxy in front of the server.",
    )
  else if (trust) {
    const entries = trust.split(',').map((entry) => entry.trim())
    const bad = entries.find((entry) => isIP(entry) === 0)
    if (bad === undefined) trustProxy = entries
    else
      problems.push(
        `TRUST_PROXY has ${JSON.stringify(bad)}, which is neither 1 nor an IP address: set it to the proxy's address (several comma-separated), or to 1 for the one proxy in front of the server, or leave it unset for none.`,
      )
  }

  // Unset, no header is read. Set, it is the header Cloudflare writes each visitor's address in,
  // refusing a request that brings one of its own, on a host where Cloudflare is in front of every request, as on
  // Render. Anywhere else a visitor could write it, so it is opt-in, and only Cloudflare's is
  // taken: a header any client can write would let each claim a new address. A wrong one stops
  // the start in production or not, like TRUST_PROXY.
  const header = env.CLIENT_IP_HEADER?.trim().toLowerCase()
  let clientIpHeader: ClientIpHeader | undefined
  if (header) {
    clientIpHeader = CLIENT_IP_HEADERS.find((known) => known === header)
    if (clientIpHeader === undefined)
      problems.push(
        `CLIENT_IP_HEADER has ${JSON.stringify(env.CLIENT_IP_HEADER?.trim())}, which isn't a header the server reads: set it to cf-connecting-ip on a host where Cloudflare is in front of every request, as on Render, or leave it unset.`,
      )
  }

  // The pool connects only at its first query, so without this a server with no database would
  // start, and answer /health as if all were well, and a host's health check would pass. Outside
  // production it may be unset: the dev entry makes a database of its own.
  const databaseUrl = env.DATABASE_URL?.trim() || undefined
  if (!databaseUrl && production)
    problems.push(
      "DATABASE_URL is missing: set it to the Postgres database's address, on Neon the direct one, whose host has no -pooler.",
    )

  // 10 unless set, and set to 40 on the host, so that a class of 30 on one Wi-Fi fits and one
  // script still can't hold hundreds (D18). A whole number from 1 to 1,000, in production or not:
  // 0 would refuse everyone, and anything else is a mistake.
  const max = env.MAX_CONNECTIONS_PER_IP?.trim()
  let maxConnectionsPerIp = MAX_CONNECTIONS_PER_IP
  if (max && /^\d+$/.test(max) && Number(max) >= 1 && Number(max) <= MOST_CONNECTIONS_PER_IP)
    maxConnectionsPerIp = Number(max)
  else if (max)
    problems.push(
      `MAX_CONNECTIONS_PER_IP has ${JSON.stringify(max)}, which isn't a whole number from 1 to 1,000: set it to the most connections one IP address may have open at once, such as 40 for a class on one Wi-Fi, or leave it unset for ${MAX_CONNECTIONS_PER_IP}.`,
    )

  const adminOwnerUids = parseOwnerUids(env.ADMIN_OWNER_UIDS, 'ADMIN_OWNER_UIDS', problems) ?? []

  if (problems.length > 0)
    throw new Error(`The chat server can't start:\n${problems.map((p) => `- ${p}`).join('\n')}`)
  return {
    adminOwnerUids,
    corsOrigins,
    databaseUrl,
    firebaseProjectId,
    clientIpHeader,
    maxConnectionsPerIp,
    trustProxy,
  }
}

/**
 * Parses a comma-separated list of owner uids (`ADMIN_OWNER_UIDS` or `DEMO_ADMIN_OWNER_UIDS`):
 * undefined when unset or blank; each entry must be 1 to 128 non-whitespace characters with no
 * empty slots (such as a trailing comma). Deduplicates preserving order.
 */
export function parseOwnerUids(
  raw: string | undefined,
  name: string,
  problems: string[],
): string[] | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  const seen = new Set<string>()
  const uids: string[] = []
  for (const part of trimmed.split(',')) {
    const entry = part.trim()
    if (!entry || entry.length > 128 || /\s/.test(entry)) {
      problems.push(
        `${name} has ${JSON.stringify(entry)}, which isn't a valid uid: list non-empty uids with no spaces, comma-separated, or leave it unset.`,
      )
      return []
    }
    if (!seen.has(entry)) {
      seen.add(entry)
      uids.push(entry)
    }
  }
  return uids
}

/** This computer's host names, as URL writes them. */
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Whether `entry` is an http or https origin, written as a browser sends it. */
function isOrigin(entry: string) {
  try {
    const url = new URL(entry)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === entry
  } catch {
    return false
  }
}
