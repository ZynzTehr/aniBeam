// Phase 7.5 admin moderation routes (/admin/*):
// Every route checks the caller's verified Firebase token (signIn), per-user rate limit
// (limits.admin), and active admin or owner role on every request. Owners come from
// ADMIN_OWNER_UIDS (permanent super admins who cannot be banned or demoted and are the only
// callers allowed to grant or revoke DB admin roles). Non-owner DB admins are also re-verified
// under row locks inside every mutating transaction so a concurrent owner ban or demotion cannot be
// bypassed (TOCTOU safe). Non-admins and banned admins get 403 forbidden. No response ever
// includes auth_uid, actor_uid, or email.
import {
  adminBanSchema,
  adminRoleSchema,
  roomKeySchema,
  type AdminAction,
  type ErrorCode,
} from '@anibeam/shared'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { signIn } from '../auth/sign-in.ts'
import type { Verify } from '../auth/verify.ts'
import { transaction } from '../db/transaction.ts'
import type { RestLimitHooks } from '../moderation/rest-limits.ts'
import { HANDLE } from './me.ts'

export type EffectiveRole = 'owner' | 'admin' | 'user'

interface AdminActor {
  uid: string
  role: 'owner' | 'admin'
  handle: string | null
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The verified admin/owner acting on an /admin/* route. */
    admin: AdminActor
  }
}

export const REPORT_PAGE = 30
export const LIST_PAGE = 50

const INVALID: { error: ErrorCode } = { error: 'invalid' }
const FORBIDDEN: { error: ErrorCode } = { error: 'forbidden' }
const NOT_FOUND: { error: ErrorCode } = { error: 'not-found' }

/** Positive integer id from a route param or ?before= query string. */
function positiveId(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return undefined
  const id = Number(value)
  return Number.isSafeInteger(id) ? id : undefined
}

/** Bodyless admin POST routes accept only an omitted body or an empty plain object {}. */
function isEmptyBody(body: unknown): boolean {
  if (body === undefined) return true
  return (
    typeof body === 'object' &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === 0
  )
}

const toIso = (value: Date | string | null | undefined): string | null =>
  value == null ? null : new Date(value).toISOString()

type UserRow = {
  id: string
  auth_uid: string
  handle: string
  role: string
  created_at: Date | string
  banned_at: Date | string | null
  banned_until: Date | string | null
  banned_reason: string | null
  banned: boolean
  message_count: number
  open_report_count: number
}

type UserSummary = ReturnType<typeof formatUser>
type MutationError = { error: { error: ErrorCode }; status: 403 | 404 }
type UserMutationResult = { user: UserSummary | null } | MutationError

function formatUser(row: UserRow, owners: ReadonlySet<string>) {
  const effectiveRole: EffectiveRole = owners.has(row.auth_uid)
    ? 'owner'
    : row.role === 'admin' && !row.banned
      ? 'admin'
      : 'user'
  return {
    id: Number(row.id),
    handle: row.handle,
    role: effectiveRole,
    createdAt: new Date(row.created_at).toISOString(),
    banned: row.banned,
    bannedAt: row.banned ? toIso(row.banned_at) : null,
    bannedUntil: row.banned ? toIso(row.banned_until) : null,
    bannedReason: row.banned ? row.banned_reason : null,
    messageCount: Number(row.message_count),
    openReportCount: Number(row.open_report_count),
  }
}

async function loadUserSummary(db: NodePgDatabase, id: string, owners: ReadonlySet<string>) {
  const { rows } = await db.execute<UserRow>(sql`
    select u.id, u.auth_uid, u.handle, u.role, u.created_at,
      u.banned_at, u.banned_until, u.banned_reason,
      (u.banned_at is not null and (u.banned_until is null or u.banned_until > now())) as banned,
      (select count(*)::int from messages m where m.user_id = u.id) as message_count,
      (select count(*)::int
         from reports r
         join messages m on m.id = r.message_id
         join users rep on rep.id = r.reporter_id
        where m.user_id = u.id
          and r.dismissed_at is null
          and (rep.banned_at is null or rep.banned_until <= now())) as open_report_count
    from users u
    where u.id = ${id}`)
  return rows[0] ? formatUser(rows[0], owners) : null
}

async function recordAction(
  tx: NodePgDatabase,
  actor: AdminActor,
  entry: {
    action: AdminAction
    targetUserId?: string | number | null
    targetHandle?: string | null
    targetMessageId?: number | null
    roomKey?: string | null
    reason?: string | null
    meta?: Record<string, unknown> | null
  },
) {
  await tx.execute(sql`
    insert into admin_actions (
      actor_uid, actor_handle, action,
      target_user_id, target_handle, target_message_id,
      room_key, reason, meta
    ) values (
      ${actor.uid}, ${actor.handle}, ${entry.action},
      ${entry.targetUserId ?? null}, ${entry.targetHandle ?? null}, ${entry.targetMessageId ?? null},
      ${entry.roomKey ?? null}, ${entry.reason ?? null},
      ${entry.meta ? JSON.stringify(entry.meta) : null}::jsonb
    )`)
}

/**
 * Locks required `users` row(s) with FOR SHARE in strict ascending `id` order BEFORE locking
 * `messages` (`for update of m`) so every transaction follows the global lock DAG
 * (`users` ascending `id` -> `messages` -> `reports` -> `admin_actions`). Locking the message
 * author's `users` row upfront satisfies `admin_actions.target_user_id` FK `FOR KEY SHARE` checks
 * without risking AB-BA deadlocks against `delete-user-command.ts`, while re-verifying non-owner
 * DB admins under the lock (returning 403 before 404 when concurrently demoted or banned).
 */
async function lockMessageUsers(
  tx: NodePgDatabase,
  actor: AdminActor,
  owners: ReadonlySet<string>,
  messageId: number,
): Promise<{ actor: AdminActor } | MutationError> {
  const { rows: msgRows } = await tx.execute<{ user_id: string }>(sql`
    select user_id from messages where id = ${messageId}`)
  const authorId = msgRows[0]?.user_id ?? null

  if (owners.has(actor.uid)) {
    if (authorId === null) return { error: NOT_FOUND, status: 404 }
    await tx.execute(sql`select id from users where id = ${authorId} for share`)
    return { actor }
  }

  const { rows } = await tx.execute<{
    auth_uid: string
    handle: string
    role: string
    banned: boolean
  }>(
    authorId !== null
      ? sql`select auth_uid, handle, role,
            (banned_at is not null and (banned_until is null or banned_until > now())) as banned
          from users
          where auth_uid = ${actor.uid} or id = ${authorId}
          order by id asc for share`
      : sql`select auth_uid, handle, role,
            (banned_at is not null and (banned_until is null or banned_until > now())) as banned
          from users where auth_uid = ${actor.uid} for share`,
  )
  const actorRow = rows.find((r) => r.auth_uid === actor.uid)
  if (!actorRow || actorRow.role !== 'admin' || actorRow.banned)
    return { error: FORBIDDEN, status: 403 }
  if (authorId === null) return { error: NOT_FOUND, status: 404 }
  return { actor: { uid: actor.uid, role: 'admin', handle: actorRow.handle } }
}

type LockedTarget = {
  id: string
  auth_uid: string
  handle: string
  role: string
  banned_at: Date | string | null
  banned: boolean
}

/**
 * Locks target (and non-owner DB admin actor) in strict ascending `id` order with FOR UPDATE so
 * concurrent bans, unbans, and demotions serialize cleanly with zero AB-BA deadlocks.
 */
async function lockUserMutation(
  tx: NodePgDatabase,
  caller: AdminActor,
  owners: ReadonlySet<string>,
  handle: string,
): Promise<{ actor: AdminActor; target: LockedTarget } | MutationError> {
  const isOwner = owners.has(caller.uid)
  const { rows } = await tx.execute<LockedTarget>(
    isOwner
      ? sql`select id, auth_uid, handle, role, banned_at,
          (banned_at is not null and (banned_until is null or banned_until > now())) as banned
        from users where lower(handle) = lower(${handle}) for update`
      : sql`select id, auth_uid, handle, role, banned_at,
          (banned_at is not null and (banned_until is null or banned_until > now())) as banned
        from users
        where auth_uid = ${caller.uid} or lower(handle) = lower(${handle})
        order by id asc for update`,
  )
  let actor: AdminActor = caller
  if (!isOwner) {
    const actorRow = rows.find((r) => r.auth_uid === caller.uid)
    if (!actorRow || actorRow.role !== 'admin' || actorRow.banned)
      return { error: FORBIDDEN, status: 403 }
    actor = { uid: actorRow.auth_uid, role: 'admin', handle: actorRow.handle }
  }
  const target = rows.find((r) => r.handle.toLowerCase() === handle.toLowerCase())
  if (!target) return { error: NOT_FOUND, status: 404 }
  return { actor, target }
}

/**
 * Registers all /admin/* routes on `app`. Requires both `pool` (for row-locked transactions) and
 * `verify` (for Firebase/dev token verification).
 */
export function adminRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  db: NodePgDatabase,
  verify: Verify,
  limits: Pick<RestLimitHooks, 'admin'>,
  ownerUids: readonly string[],
) {
  const owners = new Set(ownerUids)
  const signedIn = signIn(app, verify)
  if (!app.hasRequestDecorator('admin')) app.decorateRequest('admin', null as unknown as AdminActor)

  const guard =
    (ownerOnly = false) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { rows } = await db.execute<{
        handle: string
        role: string
        banned: boolean
      }>(sql`
        select handle, role,
          (banned_at is not null and (banned_until is null or banned_until > now())) as banned
        from users where auth_uid = ${request.uid}`)
      const row = rows[0]
      const isOwner = owners.has(request.uid)
      const role: 'owner' | 'admin' | null = isOwner
        ? 'owner'
        : row?.role === 'admin' && !row.banned
          ? 'admin'
          : null
      if (role === null || (ownerOnly && role !== 'owner')) return reply.code(403).send(FORBIDDEN)
      request.admin = { uid: request.uid, role, handle: row?.handle ?? null }
    }

  const adminOnly = [signedIn, ...limits.admin, guard(false)]
  const ownerOnly = [signedIn, ...limits.admin, guard(true)]

  // GET /admin/me: caller role, handle, and live dashboard summary stats.
  // Note: stats.admins counts distinct active admin UIDs (all ADMIN_OWNER_UIDS plus active DB
  // admins), including configured owners who have not picked a chat handle yet.
  app.get('/admin/me', { onRequest: adminOnly }, async (request) => {
    const { rows } = await db.execute<{
      open_reports: number
      hidden_messages: number
      active_bans: number
    }>(sql`
      select
        (select count(distinct r.message_id)::int
           from reports r
           join users rep on rep.id = r.reporter_id
          where r.dismissed_at is null
            and (rep.banned_at is null or rep.banned_until <= now())) as open_reports,
        (select count(*)::int from messages where hidden_at is not null) as hidden_messages,
        (select count(*)::int from users
          where banned_at is not null and (banned_until is null or banned_until > now())) as active_bans`)
    const { rows: dbAdmins } = await db.execute<{ auth_uid: string }>(sql`
      select auth_uid from users
      where role = 'admin' and (banned_at is null or banned_until <= now())`)
    const adminUidSet = new Set<string>(owners)
    for (const row of dbAdmins) adminUidSet.add(row.auth_uid)
    return {
      role: request.admin.role,
      handle: request.admin.handle,
      stats: {
        openReports: Number(rows[0].open_reports),
        hiddenMessages: Number(rows[0].hidden_messages),
        activeBans: Number(rows[0].active_bans),
        admins: adminUidSet.size,
      },
    }
  })

  // GET /admin/reports?status=open|resolved&before=<id>
  app.get<{ Querystring: { status?: unknown; before?: unknown } }>(
    '/admin/reports',
    { onRequest: adminOnly },
    async (request, reply) => {
      const status = request.query.status ?? 'open'
      if (status !== 'open' && status !== 'resolved') return reply.code(400).send(INVALID)
      const { before } = request.query
      const from = before === undefined ? undefined : positiveId(before)
      if (before !== undefined && from === undefined) return reply.code(400).send(INVALID)

      const activeExists = sql`exists (
        select 1 from reports r join users rep on rep.id = r.reporter_id
        where r.message_id = m.id
          and r.dismissed_at is null
          and (rep.banned_at is null or rep.banned_until <= now())
      )`
      const filterSql =
        status === 'open'
          ? activeExists
          : sql`not ${activeExists} and (m.hidden_at is not null or exists (select 1 from reports r where r.message_id = m.id))`
      const cursorSql = from === undefined ? sql`true` : sql`m.id < ${from}`

      const { rows } = await db.execute<{
        id: string
        room_key: string
        body: string
        spoiler: boolean
        created_at: Date | string
        hidden_at: Date | string | null
        handle: string
        author_uid: string
        author_role: string
        author_banned: boolean
      }>(sql`
        select m.id, m.room_key, m.body, m.spoiler, m.created_at, m.hidden_at,
          u.handle, u.auth_uid as author_uid, u.role as author_role,
          (u.banned_at is not null and (u.banned_until is null or u.banned_until > now())) as author_banned
        from messages m
        join users u on u.id = m.user_id
        where ${filterSql} and ${cursorSql}
        order by m.id desc
        limit ${REPORT_PAGE + 1}`)

      const page = rows.slice(0, REPORT_PAGE)
      const ids = page.map((r) => Number(r.id))
      const reportsByMessage = new Map<
        number,
        Array<{
          id: number
          reason: string
          reporterHandle: string
          reporterBanned: boolean
          createdAt: string
          dismissedAt: string | null
        }>
      >()
      if (ids.length > 0) {
        const idList = sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )
        const { rows: repRows } = await db.execute<{
          id: string
          message_id: string
          reason: string
          reporter_handle: string
          reporter_banned: boolean
          created_at: Date | string
          dismissed_at: Date | string | null
        }>(sql`
          select r.id, r.message_id, r.reason, rep.handle as reporter_handle,
            (rep.banned_at is not null and (rep.banned_until is null or rep.banned_until > now())) as reporter_banned,
            r.created_at, r.dismissed_at
          from reports r
          join users rep on rep.id = r.reporter_id
          where r.message_id in (${idList})
          order by r.id asc`)
        for (const r of repRows) {
          const mid = Number(r.message_id)
          const list = reportsByMessage.get(mid) ?? []
          list.push({
            id: Number(r.id),
            reason: r.reason,
            reporterHandle: r.reporter_handle,
            reporterBanned: r.reporter_banned,
            createdAt: new Date(r.created_at).toISOString(),
            dismissedAt: toIso(r.dismissed_at),
          })
          reportsByMessage.set(mid, list)
        }
      }

      return {
        items: page.map((r) => {
          const id = Number(r.id)
          const authorRole: EffectiveRole = owners.has(r.author_uid)
            ? 'owner'
            : r.author_role === 'admin' && !r.author_banned
              ? 'admin'
              : 'user'
          return {
            id,
            roomKey: r.room_key,
            handle: r.handle,
            body: r.body,
            spoiler: r.spoiler,
            createdAt: new Date(r.created_at).toISOString(),
            hiddenAt: toIso(r.hidden_at),
            authorBanned: r.author_banned,
            authorRole,
            reports: reportsByMessage.get(id) ?? [],
          }
        }),
        nextBefore: rows.length > REPORT_PAGE ? Number(page[REPORT_PAGE - 1].id) : null,
      }
    },
  )

  // POST /admin/messages/:id/hide: hide message, resolve its open reports (including on
  // auto-hidden messages), and broadcast message:hidden live once. Idempotent no-op when
  // already hidden with zero open reports.
  app.post<{ Params: { id: string } }>(
    '/admin/messages/:id/hide',
    { onRequest: adminOnly },
    async (request, reply) => {
      const id = positiveId(request.params.id)
      if (id === undefined || !isEmptyBody(request.body)) return reply.code(400).send(INVALID)
      type HideResult =
        { alreadyHidden: boolean; roomKey: string; dismissedReports: number } | MutationError
      const outcome = await transaction<HideResult>(pool, async (tx) => {
        const locked = await lockMessageUsers(tx, request.admin, owners, id)
        if ('error' in locked) return locked
        const { actor } = locked
        const { rows } = await tx.execute<{
          id: string
          room_key: string
          user_id: string
          handle: string
          hidden_at: Date | string | null
        }>(sql`
          select m.id, m.room_key, m.user_id, u.handle, m.hidden_at
          from messages m join users u on u.id = m.user_id
          where m.id = ${id} for update of m`)
        const msg = rows[0]
        if (!msg) return { error: NOT_FOUND, status: 404 }
        const alreadyHidden = msg.hidden_at !== null
        if (!alreadyHidden) {
          await tx.execute(sql`update messages set hidden_at = now() where id = ${id}`)
        }
        const dismissed = await tx.execute<{ id: string }>(sql`
          update reports set dismissed_at = now()
          where message_id = ${id} and dismissed_at is null returning id`)
        const dismissedReports = dismissed.rows.length
        if (!alreadyHidden || dismissedReports > 0) {
          await recordAction(tx, actor, {
            action: 'hide_message',
            targetUserId: msg.user_id,
            targetHandle: msg.handle,
            targetMessageId: id,
            roomKey: msg.room_key,
            meta: alreadyHidden
              ? { dismissedReports, alreadyHidden: true }
              : dismissedReports > 0
                ? { dismissedReports }
                : null,
          })
        }
        return { alreadyHidden, roomKey: msg.room_key, dismissedReports }
      })
      if ('error' in outcome) return reply.code(outcome.status).send(outcome.error)
      if (!outcome.alreadyHidden)
        app.io.to(outcome.roomKey).emit('message:hidden', { id, roomKey: outcome.roomKey })
      return {
        ok: true,
        alreadyHidden: outcome.alreadyHidden,
        dismissedReports: outcome.dismissedReports,
      }
    },
  )

  // POST /admin/messages/:id/unhide: restore hidden message and dismiss its open reports.
  // Idempotent when already visible (does not dismiss reports or write an audit entry).
  app.post<{ Params: { id: string } }>(
    '/admin/messages/:id/unhide',
    { onRequest: adminOnly },
    async (request, reply) => {
      const id = positiveId(request.params.id)
      if (id === undefined || !isEmptyBody(request.body)) return reply.code(400).send(INVALID)
      type UnhideResult = { alreadyVisible: boolean; dismissedReports: number } | MutationError
      const outcome = await transaction<UnhideResult>(pool, async (tx) => {
        const locked = await lockMessageUsers(tx, request.admin, owners, id)
        if ('error' in locked) return locked
        const { actor } = locked
        const { rows } = await tx.execute<{
          id: string
          room_key: string
          user_id: string
          handle: string
          hidden_at: Date | string | null
        }>(sql`
          select m.id, m.room_key, m.user_id, u.handle, m.hidden_at
          from messages m join users u on u.id = m.user_id
          where m.id = ${id} for update of m`)
        const msg = rows[0]
        if (!msg) return { error: NOT_FOUND, status: 404 }
        if (msg.hidden_at === null) return { alreadyVisible: true, dismissedReports: 0 }
        await tx.execute(sql`update messages set hidden_at = null where id = ${id}`)
        const dismissed = await tx.execute<{ id: string }>(sql`
          update reports set dismissed_at = now()
          where message_id = ${id} and dismissed_at is null returning id`)
        const dismissedReports = dismissed.rows.length
        await recordAction(tx, actor, {
          action: 'unhide_message',
          targetUserId: msg.user_id,
          targetHandle: msg.handle,
          targetMessageId: id,
          roomKey: msg.room_key,
          meta: { dismissedReports },
        })
        return { alreadyVisible: false, dismissedReports }
      })
      if ('error' in outcome) return reply.code(outcome.status).send(outcome.error)
      return {
        ok: true,
        alreadyVisible: outcome.alreadyVisible,
        dismissedReports: outcome.dismissedReports,
      }
    },
  )

  // POST /admin/messages/:id/dismiss-reports: mark open reports on a message dismissed.
  // Skips writing an audit row when 0 open reports existed (idempotent).
  app.post<{ Params: { id: string } }>(
    '/admin/messages/:id/dismiss-reports',
    { onRequest: adminOnly },
    async (request, reply) => {
      const id = positiveId(request.params.id)
      if (id === undefined || !isEmptyBody(request.body)) return reply.code(400).send(INVALID)
      type DismissResult = { dismissedReports: number } | MutationError
      const outcome = await transaction<DismissResult>(pool, async (tx) => {
        const locked = await lockMessageUsers(tx, request.admin, owners, id)
        if ('error' in locked) return locked
        const { actor } = locked
        const { rows } = await tx.execute<{
          id: string
          room_key: string
          user_id: string
          handle: string
        }>(sql`
          select m.id, m.room_key, m.user_id, u.handle
          from messages m join users u on u.id = m.user_id
          where m.id = ${id} for update of m`)
        const msg = rows[0]
        if (!msg) return { error: NOT_FOUND, status: 404 }
        const dismissed = await tx.execute<{ id: string }>(sql`
          update reports set dismissed_at = now()
          where message_id = ${id} and dismissed_at is null returning id`)
        const dismissedReports = dismissed.rows.length
        if (dismissedReports > 0) {
          await recordAction(tx, actor, {
            action: 'dismiss_reports',
            targetUserId: msg.user_id,
            targetHandle: msg.handle,
            targetMessageId: id,
            roomKey: msg.room_key,
            meta: { dismissedReports },
          })
        }
        return { dismissedReports }
      })
      if ('error' in outcome) return reply.code(outcome.status).send(outcome.error)
      return { ok: true, dismissedReports: outcome.dismissedReports }
    },
  )

  // GET /admin/rooms/:roomKey/messages?before=<id>: includes hidden messages and open report count.
  app.get<{ Params: { roomKey: string }; Querystring: { before?: unknown } }>(
    '/admin/rooms/:roomKey/messages',
    { onRequest: adminOnly },
    async (request, reply) => {
      const room = roomKeySchema.safeParse(request.params.roomKey)
      const { before } = request.query
      const from = before === undefined ? undefined : positiveId(before)
      if (!room.success || (before !== undefined && from === undefined))
        return reply.code(400).send(INVALID)
      const cursorSql = from === undefined ? sql`true` : sql`m.id < ${from}`
      const { rows } = await db.execute<{
        id: string
        room_key: string
        handle: string
        author_uid: string
        author_role: string
        author_banned: boolean
        body: string
        spoiler: boolean
        created_at: Date | string
        hidden_at: Date | string | null
        open_reports: number
      }>(sql`
        select m.id, m.room_key, u.handle, u.auth_uid as author_uid, u.role as author_role,
          (u.banned_at is not null and (u.banned_until is null or u.banned_until > now())) as author_banned,
          m.body, m.spoiler, m.created_at, m.hidden_at,
          (select count(*)::int
             from reports r join users rep on rep.id = r.reporter_id
            where r.message_id = m.id
              and r.dismissed_at is null
              and (rep.banned_at is null or rep.banned_until <= now())) as open_reports
        from messages m
        join users u on u.id = m.user_id
        where m.room_key = ${room.data} and ${cursorSql}
        order by m.id desc
        limit ${LIST_PAGE + 1}`)
      const page = rows.slice(0, LIST_PAGE)
      return {
        messages: page.map((r) => ({
          id: Number(r.id),
          roomKey: r.room_key,
          handle: r.handle,
          authorRole: (owners.has(r.author_uid)
            ? 'owner'
            : r.author_role === 'admin' && !r.author_banned
              ? 'admin'
              : 'user') as EffectiveRole,
          authorBanned: r.author_banned,
          body: r.body,
          spoiler: r.spoiler,
          createdAt: new Date(r.created_at).toISOString(),
          hiddenAt: toIso(r.hidden_at),
          openReports: Number(r.open_reports),
        })),
        nextBefore: rows.length > LIST_PAGE ? Number(page[LIST_PAGE - 1].id) : null,
      }
    },
  )

  // GET /admin/users?q=<search>&filter=all|banned|admins&before=<id>
  app.get<{ Querystring: { q?: unknown; filter?: unknown; before?: unknown } }>(
    '/admin/users',
    { onRequest: adminOnly },
    async (request, reply) => {
      const filter = request.query.filter ?? 'all'
      if (filter !== 'all' && filter !== 'banned' && filter !== 'admins')
        return reply.code(400).send(INVALID)
      const qRaw = request.query.q ?? ''
      if (typeof qRaw !== 'string' || qRaw.length > 40 || /[\0\p{Cs}]/u.test(qRaw))
        return reply.code(400).send(INVALID)
      const q = qRaw.trim()
      const { before } = request.query
      const from = before === undefined ? undefined : positiveId(before)
      if (before !== undefined && from === undefined) return reply.code(400).send(INVALID)

      const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`
      const searchSql = q ? sql`lower(u.handle) like lower(${pattern}) escape '\\'` : sql`true`
      const ownerList = [...owners]
      const isOwnerSql =
        ownerList.length > 0
          ? sql`u.auth_uid in (${sql.join(
              ownerList.map((uid) => sql`${uid}`),
              sql`, `,
            )})`
          : sql`false`
      const filterSql =
        filter === 'banned'
          ? sql`u.banned_at is not null and (u.banned_until is null or u.banned_until > now())`
          : filter === 'admins'
            ? sql`(${isOwnerSql} or (u.role = 'admin' and (u.banned_at is null or u.banned_until <= now())))`
            : sql`true`
      const cursorSql = from === undefined ? sql`true` : sql`u.id < ${from}`

      const { rows } = await db.execute<UserRow>(sql`
        select u.id, u.auth_uid, u.handle, u.role, u.created_at,
          u.banned_at, u.banned_until, u.banned_reason,
          (u.banned_at is not null and (u.banned_until is null or u.banned_until > now())) as banned,
          (select count(*)::int from messages m where m.user_id = u.id) as message_count,
          (select count(*)::int
             from reports r
             join messages m on m.id = r.message_id
             join users rep on rep.id = r.reporter_id
            where m.user_id = u.id
              and r.dismissed_at is null
              and (rep.banned_at is null or rep.banned_until <= now())) as open_report_count
        from users u
        where ${searchSql} and ${filterSql} and ${cursorSql}
        order by u.id desc
        limit ${LIST_PAGE + 1}`)
      const page = rows.slice(0, LIST_PAGE)
      return {
        users: page.map((r) => formatUser(r, owners)),
        nextBefore: rows.length > LIST_PAGE ? Number(page[LIST_PAGE - 1].id) : null,
      }
    },
  )

  // GET /admin/users/:handle/messages?before=<id>
  app.get<{ Params: { handle: string }; Querystring: { before?: unknown } }>(
    '/admin/users/:handle/messages',
    { onRequest: adminOnly },
    async (request, reply) => {
      const { handle } = request.params
      const { before } = request.query
      const from = before === undefined ? undefined : positiveId(before)
      if (!HANDLE.test(handle) || (before !== undefined && from === undefined))
        return reply.code(400).send(INVALID)
      const { rows: found } = await db.execute<UserRow>(sql`
        select u.id, u.auth_uid, u.handle, u.role, u.created_at,
          u.banned_at, u.banned_until, u.banned_reason,
          (u.banned_at is not null and (u.banned_until is null or u.banned_until > now())) as banned,
          (select count(*)::int from messages m where m.user_id = u.id) as message_count,
          (select count(*)::int
             from reports r
             join messages m on m.id = r.message_id
             join users rep on rep.id = r.reporter_id
            where m.user_id = u.id
              and r.dismissed_at is null
              and (rep.banned_at is null or rep.banned_until <= now())) as open_report_count
        from users u
        where lower(u.handle) = lower(${handle})`)
      if (!found[0]) return reply.code(404).send(NOT_FOUND)
      const userId = found[0].id
      const user = formatUser(found[0], owners)

      const cursorSql = from === undefined ? sql`true` : sql`m.id < ${from}`
      const { rows } = await db.execute<{
        id: string
        room_key: string
        body: string
        spoiler: boolean
        created_at: Date | string
        hidden_at: Date | string | null
        open_reports: number
      }>(sql`
        select m.id, m.room_key, m.body, m.spoiler, m.created_at, m.hidden_at,
          (select count(*)::int
             from reports r join users rep on rep.id = r.reporter_id
            where r.message_id = m.id
              and r.dismissed_at is null
              and (rep.banned_at is null or rep.banned_until <= now())) as open_reports
        from messages m
        where m.user_id = ${userId} and ${cursorSql}
        order by m.id desc
        limit ${LIST_PAGE + 1}`)
      const page = rows.slice(0, LIST_PAGE)
      return {
        user,
        messages: page.map((r) => ({
          id: Number(r.id),
          roomKey: r.room_key,
          handle: user.handle,
          body: r.body,
          spoiler: r.spoiler,
          createdAt: new Date(r.created_at).toISOString(),
          hiddenAt: toIso(r.hidden_at),
          openReports: Number(r.open_reports),
        })),
        nextBefore: rows.length > LIST_PAGE ? Number(page[LIST_PAGE - 1].id) : null,
      }
    },
  )

  // POST /admin/users/:handle/ban: permanent or timed ban with optional reason.
  app.post<{ Params: { handle: string } }>(
    '/admin/users/:handle/ban',
    { onRequest: adminOnly },
    async (request, reply) => {
      const { handle } = request.params
      const parsed = adminBanSchema.safeParse(request.body === undefined ? {} : request.body)
      if (!HANDLE.test(handle) || !parsed.success) return reply.code(400).send(INVALID)
      const reason = parsed.data.reason ? parsed.data.reason : null
      const durationHours = parsed.data.durationHours ?? null

      const outcome = await transaction<UserMutationResult>(pool, async (tx) => {
        const locked = await lockUserMutation(tx, request.admin, owners, handle)
        if ('error' in locked) return locked
        const { actor, target } = locked
        if (
          target.auth_uid === actor.uid ||
          owners.has(target.auth_uid) ||
          (target.role === 'admin' && actor.role !== 'owner')
        )
          return { error: FORBIDDEN, status: 403 }

        const untilSql =
          durationHours === null
            ? sql`null`
            : sql`now() + make_interval(hours => ${durationHours}::int)`
        const { rows: updated } = await tx.execute<{ banned_until: Date | string | null }>(sql`
          update users
          set banned_at = now(), banned_until = ${untilSql}, banned_reason = ${reason}, role = 'user'
          where id = ${target.id}
          returning banned_until`)
        await recordAction(tx, actor, {
          action: 'ban_user',
          targetUserId: target.id,
          targetHandle: target.handle,
          reason,
          meta: {
            durationHours,
            bannedUntil: toIso(updated[0]?.banned_until),
          },
        })
        return { user: await loadUserSummary(tx, target.id, owners) }
      })
      if ('error' in outcome) return reply.code(outcome.status).send(outcome.error)
      return { user: outcome.user }
    },
  )

  // POST /admin/users/:handle/unban: clears banned_at, banned_until, and banned_reason.
  // Non-owners cannot unban owners or DB admins (prevents privilege restoration via unban).
  // Idempotent: skips writing an audit row if the user was not actively banned.
  app.post<{ Params: { handle: string } }>(
    '/admin/users/:handle/unban',
    { onRequest: adminOnly },
    async (request, reply) => {
      const { handle } = request.params
      if (!HANDLE.test(handle) || !isEmptyBody(request.body)) return reply.code(400).send(INVALID)
      const outcome = await transaction<UserMutationResult>(pool, async (tx) => {
        const locked = await lockUserMutation(tx, request.admin, owners, handle)
        if ('error' in locked) return locked
        const { actor, target } = locked
        if (
          target.auth_uid === actor.uid ||
          ((owners.has(target.auth_uid) || target.role === 'admin') && actor.role !== 'owner')
        )
          return { error: FORBIDDEN, status: 403 }

        if (target.banned_at !== null) {
          await tx.execute(sql`
            update users set banned_at = null, banned_until = null, banned_reason = null
            where id = ${target.id}`)
        }
        if (target.banned) {
          await recordAction(tx, actor, {
            action: 'unban_user',
            targetUserId: target.id,
            targetHandle: target.handle,
          })
        }
        return { user: await loadUserSummary(tx, target.id, owners) }
      })
      if ('error' in outcome) return reply.code(outcome.status).send(outcome.error)
      return { user: outcome.user }
    },
  )

  // POST /admin/users/:handle/role: owner-only grant or revoke DB admin role (idempotent).
  app.post<{ Params: { handle: string } }>(
    '/admin/users/:handle/role',
    { onRequest: ownerOnly },
    async (request, reply) => {
      const { handle } = request.params
      const parsed = adminRoleSchema.safeParse(request.body)
      if (!HANDLE.test(handle) || !parsed.success) return reply.code(400).send(INVALID)
      const nextRole = parsed.data.role
      const outcome = await transaction<UserMutationResult>(pool, async (tx) => {
        const { rows } = await tx.execute<{
          id: string
          auth_uid: string
          handle: string
          role: string
          banned: boolean
        }>(sql`
          select id, auth_uid, handle, role,
            (banned_at is not null and (banned_until is null or banned_until > now())) as banned
          from users where lower(handle) = lower(${handle}) for update`)
        const target = rows[0]
        if (!target) return { error: NOT_FOUND, status: 404 }
        if (
          target.auth_uid === request.admin.uid ||
          owners.has(target.auth_uid) ||
          (nextRole === 'admin' && target.banned)
        )
          return { error: FORBIDDEN, status: 403 }

        if (target.role !== nextRole) {
          await tx.execute(sql`update users set role = ${nextRole} where id = ${target.id}`)
          await recordAction(tx, request.admin, {
            action: nextRole === 'admin' ? 'grant_admin' : 'revoke_admin',
            targetUserId: target.id,
            targetHandle: target.handle,
          })
        }
        return { user: await loadUserSummary(tx, target.id, owners) }
      })
      if ('error' in outcome) return reply.code(outcome.status).send(outcome.error)
      return { user: outcome.user }
    },
  )

  // GET /admin/actions?before=<id>: newest-first append-only audit log (no UIDs).
  app.get<{ Querystring: { before?: unknown } }>(
    '/admin/actions',
    { onRequest: adminOnly },
    async (request, reply) => {
      const { before } = request.query
      const from = before === undefined ? undefined : positiveId(before)
      if (before !== undefined && from === undefined) return reply.code(400).send(INVALID)
      const cursorSql = from === undefined ? sql`true` : sql`id < ${from}`
      const { rows } = await db.execute<{
        id: string
        actor_handle: string | null
        action: string
        target_handle: string | null
        target_message_id: string | null
        room_key: string | null
        reason: string | null
        meta: Record<string, unknown> | null
        created_at: Date | string
      }>(sql`
        select id, actor_handle, action, target_handle, target_message_id, room_key, reason, meta, created_at
        from admin_actions
        where ${cursorSql}
        order by id desc
        limit ${LIST_PAGE + 1}`)
      const page = rows.slice(0, LIST_PAGE)
      return {
        actions: page.map((r) => ({
          id: Number(r.id),
          actorHandle: r.actor_handle,
          action: r.action as AdminAction,
          targetHandle: r.target_handle,
          targetMessageId: r.target_message_id === null ? null : Number(r.target_message_id),
          roomKey: r.room_key,
          reason: r.reason,
          meta: r.meta,
          createdAt: new Date(r.created_at).toISOString(),
        })),
        nextBefore: rows.length > LIST_PAGE ? Number(page[LIST_PAGE - 1].id) : null,
      }
    },
  )
}
