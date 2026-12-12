// Limits on the REST routes (D18, fixed choice 25), on the same sliding window as the sockets'
// (rate-limit.ts). A whole class shares one IP address, on the school's Wi-Fi, so a route with a
// sign-in counts per user, with only a generous ceiling per IP address on top where one person
// could make many accounts. History, which anyone may read without signing in, counts per IP
// address. A refusal answers 429 rate-limited with retryAfterMs, the ms until another may come,
// and Retry-After, the same in whole seconds rounded up, as browsers and proxies read it. It
// carries the CORS headers, as every answer does (cors.ts's hook runs before any route's), which
// let a page read Retry-After too: a page can't read an answer without them, and its browser would
// report a network error, not a 429.
import type { ErrorCode } from '@anibeam/shared'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { countedAs } from './connections.ts'
import { rateLimit } from './rate-limit.ts'

/** At most `limit` requests in any `windowMs` ms. */
export interface Window {
  limit: number
  windowMs: number
}

export interface RestLimits {
  /** POST /me/handle, per signed-in user. */
  handle: Window
  /** POST /me/handle, per IP address: a ceiling for a whole class together. */
  handlePerIp: Window
  /** GET /me, per signed-in user. */
  me: Window
  /** GET /rooms/:roomKey/messages, per IP address: a class of 30 switching episodes fits. */
  history: Window
  /** /admin/* moderation routes, per signed-in user. */
  admin: Window
  /** /me/list and /me/list/sync routes, per signed-in user. */
  list: Window
}

/** D18's limits, a minute each. */
export const REST_LIMITS: RestLimits = {
  handle: { limit: 10, windowMs: 60_000 },
  handlePerIp: { limit: 60, windowMs: 60_000 },
  me: { limit: 60, windowMs: 60_000 },
  history: { limit: 300, windowMs: 60_000 },
  admin: { limit: 120, windowMs: 60_000 },
  list: { limit: 120, windowMs: 60_000 },
}

type Hook = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>

/**
 * An onRequest hook that lets `window.limit` requests through for each key(request) in any
 * `window.windowMs` ms, by the clock `now`, and answers the rest 429, telling `refused`.
 */
function limited(
  window: Window,
  now: () => number,
  key: (request: FastifyRequest) => string,
  refused: () => void,
) {
  const tries = rateLimit({ ...window, now })
  const hook: Hook = async (request, reply) => {
    const retryAfterMs = tries.take(key(request))
    if (retryAfterMs === undefined) return
    refused()
    return reply
      .code(429)
      .header('retry-after', String(Math.ceil(retryAfterMs / 1000)))
      .send({ error: 'rate-limited' satisfies ErrorCode, retryAfterMs })
  }
  return hook
}

/**
 * The hooks that keep each route to `windows`, by the clock `now`, for the routes to run in their
 * onRequest: history's before anything else, and the signed-in routes' after the sign-in's
 * (auth/sign-in.ts), which sets the user they count by. A request with no good token is answered
 * by the sign-in, and so counts toward no limit. A user's limit comes before the ceiling of their
 * address, so a user refused for their own requests uses up none of their classmates'. An address
 * is read by app.clientIp (client-ip.ts): CLIENT_IP_HEADER's header if set, else TRUST_PROXY's
 * rule. So a client can't buy more requests by writing addresses into X-Forwarded-For, nor, where
 * Cloudflare is in front, into CF-Connecting-IP, and an IPv6 one counts by its /64, as connections
 * do.
 * `refused`, if given, hears each refusal, for the dev entry's counts.
 */
export function restLimits(
  app: FastifyInstance,
  now: () => number,
  windows: RestLimits,
  refused: () => void = () => {},
) {
  const address = (request: FastifyRequest) => countedAs(app.clientIp(request.raw) ?? '')
  const user = (request: FastifyRequest) => request.uid
  const limit = (window: Window, key: (request: FastifyRequest) => string) =>
    limited(window, now, key, refused)
  return {
    history: [limit(windows.history, address)],
    me: [limit(windows.me, user)],
    handle: [limit(windows.handle, user), limit(windows.handlePerIp, address)],
    admin: [limit(windows.admin, user)],
    list: [limit(windows.list, user)],
  }
}

/** The hooks restLimits() gives, for each route. */
export type RestLimitHooks = ReturnType<typeof restLimits>
