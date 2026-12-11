// The routes under /demo/test/, on the dev entry alone (demo.ts), for the web app's browser checks
// (fixed choice 26): they set up what a check needs and say what the server refused, which a page
// can't. Anyone on this computer may call them, as anyone may sign in as anyone here, so the dev
// entry listens on 127.0.0.1 alone and refuses NODE_ENV=production, and src/index.ts never
// reaches this folder (import-graph.test.ts).
import { messageSendSchema, type ErrorCode } from '@anibeam/shared'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { HANDLE } from '../routes/me.ts'
import type { ChatMessage } from '../sockets/messages.ts'

/** What the dev entry has refused since it started, for a check to read at its end. */
export interface Refusals {
  /** Connections refused too-many-connections. */
  connections: number
  /** REST requests refused 429 rate-limited. */
  requests: number
}

/** `body` as an object, or undefined when it isn't one. */
const fields = (body: unknown) =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : undefined

/**
 * Adds the routes to `app`, which reads and writes the database through `pool`, for the pages of
 * `origins` and for checks run by Node.
 */
export function testRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  refusals: Refusals,
  origins: readonly string[],
) {
  const invalid = { error: 'invalid' satisfies ErrorCode }
  // Any website's page open in your browser can send a request here. CORS stops it reading the
  // answer, not sending the request, and a POST with no body, as drop's, goes without asking
  // first. But a browser names the page's origin in Origin on every POST, so a request whose
  // Origin isn't one of `origins` answers 404, as if the routes weren't there. A check run by
  // Node sends no Origin.
  const ours = async (request: FastifyRequest, reply: FastifyReply) => {
    const { origin } = request.headers
    if (origin !== undefined && !origins.includes(origin))
      return reply.code(404).send({ error: 'not-found' satisfies ErrorCode })
  }

  // { roomKey, handle, body, spoiler? }: saves a message from the user with that handle, made
  // first if no one has it yet (signed in as dev:<handle>), and sends it to the room's sockets as
  // message:new, as a send from another tab would. Answers 201 { message }. The word filter and
  // the limits don't apply: a check seeds what it needs.
  app.post('/demo/test/messages', { onRequest: ours }, async (request, reply) => {
    const { handle, ...rest } = fields(request.body) ?? {}
    const parsed = messageSendSchema.safeParse({ spoiler: false, ...rest })
    if (!parsed.success || typeof handle !== 'string' || !HANDLE.test(handle))
      return reply.code(400).send(invalid)
    const { roomKey, body, spoiler } = parsed.data
    const found = await pool.query<{ id: string; handle: string }>(
      'select id, handle from users where lower(handle) = lower($1)',
      [handle],
    )
    const user =
      found.rows[0] ??
      (
        await pool.query<{ id: string; handle: string }>(
          'insert into users (auth_uid, handle) values ($1, $2) returning id, handle',
          [`dev:${handle}`, handle],
        )
      ).rows[0]
    const { rows } = await pool.query<{ id: string; created_at: Date }>(
      `insert into messages (room_key, user_id, body, spoiler) values ($1, $2, $3, $4)
       returning id, created_at`,
      [roomKey, user.id, body, spoiler],
    )
    const message: ChatMessage = {
      id: Number(rows[0].id),
      roomKey,
      handle: user.handle,
      body,
      spoiler,
      createdAt: rows[0].created_at.toISOString(),
    }
    app.io.to(roomKey).emit('message:new', message)
    return reply.code(201).send({ message })
  })

  // { handle }: bans the user with that handle, as the README's psql line does. Answers
  // { banned: 1 }, or 0 when no one has it.
  app.post('/demo/test/ban', { onRequest: ours }, async (request, reply) => {
    const { handle } = fields(request.body) ?? {}
    if (typeof handle !== 'string' || !HANDLE.test(handle)) return reply.code(400).send(invalid)
    const { rowCount } = await pool.query(
      'update users set banned_at = now(), banned_until = null where lower(handle) = lower($1)',
      [handle],
    )
    return { banned: rowCount ?? 0 }
  })

  // ?how=server ends every socket as the expiry timer does, and its client hears
  // io server disconnect, which a Socket.IO client never recovers from by itself. ?how=transport
  // closes every socket's connection beneath it, as a deploy or a dropped network does, and its
  // client hears transport close, and connects again by itself. Answers { dropped: n }.
  app.post<{ Querystring: { how?: unknown } }>(
    '/demo/test/drop',
    { onRequest: ours },
    async (request, reply) => {
      const { how } = request.query
      if (how !== 'server' && how !== 'transport') return reply.code(400).send(invalid)
      const sockets = [...app.io.sockets.sockets.values()]
      for (const socket of sockets)
        if (how === 'server') socket.disconnect(true)
        else socket.conn.close()
      return { dropped: sockets.length }
    },
  )

  // { refusedConnections, refusedRequests }: what the dev entry has refused for its limits since
  // it started. A check file ends by asserting the ones it didn't mean to are 0, so that a cap hit
  // by chance names itself, rather than showing as a check that failed for no clear reason.
  app.get('/demo/test/counts', { onRequest: ours }, async () => ({
    refusedConnections: refusals.connections,
    refusedRequests: refusals.requests,
  }))
}
