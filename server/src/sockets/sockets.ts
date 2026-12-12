// Socket.IO (D14): a connection that stays open, so that the server can send each new message to
// a room's viewers the moment it is saved, where HTTP only answers what it is asked. It shares
// Fastify's HTTP server, and so its port: requests under /socket.io/ go to Socket.IO, the rest to
// Fastify's routes.
import type { ErrorCode } from '@anibeam/shared'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { Server, type DefaultEventsMap, type Socket } from 'socket.io'
import { BadToken, type Verify } from '../auth/verify.ts'
import { connectionCap } from '../moderation/connections.ts'
import { rateLimit } from '../moderation/rate-limit.ts'
import { REPORT_LIMIT } from '../moderation/reports.ts'
import { endAtExpiry, endOf, type Timers } from './expiry.ts'
import { listEvents } from './list.ts'
import { messageEvents, SEND_LIMIT } from './messages.ts'
import { reportEvents } from './reports.ts'
import { roomEvents } from './rooms.ts'

/** What the server keeps on each socket. */
export interface SocketData {
  /**
   * The uid the handshake's token proved, or undefined on a signed-out socket, which may join
   * rooms and read but not send or report.
   */
  uid?: string
  /**
   * When the sign-in ends, in ms on the clock of the app's timers: its token's end plus 5 s
   * (expiry.ts). Undefined on a signed-out socket, and on one whose sign-in has no end.
   */
  endsAt?: number
}

/** A way a client may connect: polling (HTTP requests), or a WebSocket. */
export type Transport = 'polling' | 'websocket'

/** The chat server's Socket.IO server. Each payload is checked as it comes, so events are untyped. */
export type ChatServer = Server<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>
/** One client's socket on it. */
export type ChatSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>

declare module 'fastify' {
  interface FastifyInstance {
    /** The app's Socket.IO server, which sends to rooms. */
    io: ChatServer
  }
}

/**
 * The largest packet a client may send, 16 KB: a polling client can send several messages in
 * one request, and five of 500 emoji are about 10 KB (fixed choice 4). A larger one closes a
 * WebSocket; over polling, the request is refused with 413, and Socket.IO's client then closes
 * the socket itself. Each message still has its own limit of 500 code points.
 */
export const MAX_PACKET = 16 * 1024

/**
 * Attaches Socket.IO to `app`'s HTTP server, as app.io. `allows` is the CORS hook's check of an
 * origin (cors.ts), so that sockets take the same websites' pages as REST. `verify` checks the
 * sign-in tokens, as it does for REST; without one, every token is refused. `db` is where
 * message:send saves messages, message:report records reports, and list:subscribe/list:unsubscribe
 * live alongside synced lists; without one, as for the routes that read it, sockets may join and
 * leave chat rooms but have none of those events. `serveClient`
 * serves Socket.IO's browser file at /socket.io/socket.io.min.js, for the dev entry's page.
 * `now` is the clock the limits read, in ms. `maxConnectionsPerIp` is the most connections one
 * IP address may have open at once, the address read by app.clientIp (client-ip.ts), and
 * `refusalGraceMs` how long one past it stays open for its refusal, and `refused`, if given,
 * hears each connection refused past it. `timers` are the clock and timers that close a signed-in
 * socket once its token has ended (expiry.ts). `transports` are the ways a client may connect,
 * Socket.IO's two (polling, then an upgrade to WebSocket) unless set.
 */
export function sockets(
  app: FastifyInstance,
  options: {
    allows: (origin: string | undefined) => boolean
    db: (NodePgDatabase & { $client: pg.Pool }) | undefined
    maxConnectionsPerIp: number
    now: () => number
    refusalGraceMs: number
    refused?: () => void
    serveClient: boolean
    timers: Timers
    transports?: readonly Transport[]
    verify: Verify | undefined
  },
) {
  // The connections per IP address (moderation/connections.ts).
  const cap = connectionCap({
    max: options.maxConnectionsPerIp,
    ipOf: (request) => app.clientIp(request),
    graceMs: options.refusalGraceMs,
    refused: options.refused,
  })
  const io: ChatServer = new Server(app.server, {
    // Socket.IO's default, both, unless set: an undefined here would replace it with none.
    ...(options.transports && { transports: [...options.transports] }),
    serveClient: options.serveClient,
    maxHttpBufferSize: MAX_PACKET,
    // The request that opens a connection, over polling or as a WebSocket upgrade, is checked
    // here before Socket.IO reads it. CORS covers none of a WebSocket: a browser opens one to any
    // site without asking first, sending its page's origin, so the server must refuse that
    // origin itself. A request with no Origin is refused too. A browser sends one with every
    // WebSocket and every request to another site, but not with a GET to its page's own server,
    // which polling's first request is: a page this server serves, as the dev entry's demo page,
    // connects over WebSocket alone. An address far past its connections is refused here too.
    allowRequest: (request, callback) =>
      callback(null, options.allows(request.headers.origin) && cap.admits(request)),
    // Socket.IO answers every request under /socket.io/ itself, before Fastify's hooks, so the
    // CORS headers of cors.ts never reach them. Polling's answers carry them here instead, for
    // the same origins: a page on another site, as the web app is, reads an answer only if it
    // names its origin. An origin not allowed gets none, and allowRequest refuses it.
    cors: {
      origin: (origin, callback) => callback(null, options.allows(origin)),
      methods: ['GET', 'POST'],
    },
  })
  app.decorate('io', io)
  // app.close() waits for every connection to end, and a socket's stays open, so they are closed
  // first. A client whose server went away this way connects again, as it should when a host
  // restarts the server.
  app.addHook('preClose', async () => {
    io.engine.close()
  })

  // First, the connections per IP address, so that a connection past its address's max costs no
  // token check.
  cap.attach(io)

  // The sign-in, as a socket opens: the token is read from the handshake's auth alone, which a
  // client sets as io(url, { auth: { token } }), and checked by the verifier REST uses. A token
  // in the address or a header is never read, nor a uid anywhere. With no token, the socket opens
  // signed out, with no uid. A token that proves nothing, or isn't a string, refuses the socket
  // with the connect_error bad-token. The verifier failing itself, as when Google's keys don't
  // load, is the server's trouble: logged, and refused with server-error. The token's end, if it
  // has one, is kept, so that the sign-in ends with it.
  const { verify, timers } = options
  io.use(async (socket, next) => {
    const refuse = (code: ErrorCode) => next(new Error(code))
    const { token } = socket.handshake.auth as { token?: unknown }
    if (token === undefined) return next()
    if (typeof token !== 'string' || verify === undefined) return refuse('bad-token')
    try {
      const { uid, exp } = await verify(token)
      socket.data.uid = uid
      socket.data.endsAt = endOf(exp)
    } catch (err) {
      if (err instanceof BadToken) return refuse('bad-token')
      app.log.error(err)
      return refuse('server-error')
    }
    next()
  })

  const { db } = options
  // One limit of each for all the app's sockets, so that a user's sends and reports from each of
  // their tabs count together.
  const sends = rateLimit({ ...SEND_LIMIT, now: options.now })
  const reports = rateLimit({ ...REPORT_LIMIT, now: options.now })
  io.on('connection', (socket) => {
    endAtExpiry(socket, timers)
    roomEvents(socket, app.log)
    if (db) {
      listEvents(socket, app.log, timers)
      messageEvents(socket, db, app.log, sends, timers)
      // A report is a transaction, on a connection of the pool's own.
      reportEvents(socket, io, db.$client, app.log, reports, timers)
    }
  })
  return io
}
