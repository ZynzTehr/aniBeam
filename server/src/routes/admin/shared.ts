// Shared types, auth/role guards, lock helpers, and batch count queries for /admin/* routes.
import type { AdminAction, ErrorCode } from '@anibeam/shared'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { isActiveBanSql, isNotBannedSql } from '../../db/ban-sql.ts'
import type { RestLimitHooks } from '../../moderation/rest-limits.ts'

export type EffectiveRole = 'owner' | 'admin' | 'user'

export interface AdminActor {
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

export const INVALID: { error: ErrorCode } = { error: 'invalid' }
export const FORBIDDEN: { error: ErrorCode } = { error: 'forbidden' }
export const NOT_FOUND: { error: ErrorCode } = { error: 'not-found' }

export interface AdminContext {
  app: FastifyInstance
  pool: pg.Pool
  db: NodePgDatabase
  owners: ReadonlySet<string>
  adminOnly: Array<(request: FastifyRequest, reply: FastifyReply) => Promise<unknown>>
  ownerOnly: Array<(request: FastifyRequest, reply: FastifyReply) => Promise<unknown>>
}

/** Positive integer id from a route param or ?before= query string. */
export function positiveId(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return undefined
  const id = Number(value)
  return Number.isSafeInteger(id) ? id : undefined
}

/** Bodyless admin POST routes accept only an omitted body or an empty plain object {}. */
export function isEmptyBody(body: unknown): boolean {
  if (body === undefined) return true
  return (
    typeof body === 'object' &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === 0
  )
}

export const toIso = (value: Date | string | null | undefined): string | null =>
  value == null ? null : new Date(value).toISOString()

export type UserBaseRow = {
  id: string
  auth_uid: string
  handle: string
  role: string
  created_at: Date | string
  banned_at: Date | string | null
  banned_until: Date | string | null
  banned_reason: string | null
  banned: boolean
}

export type UserSummary = ReturnType<typeof formatUser>
export type MutationError = { error: { error: ErrorCode }; status: 403 | 404 }
export type UserMutationResult = { user: UserSummary | null } | MutationError

export function effectiveRoleOf(
  authUid: string,
  role: string,
  banned: boolean,
  owners: ReadonlySet<string>,
): EffectiveRole {
  return owners.has(authUid) ? 'owner' : role === 'admin' && !banned ? 'admin' : 'user'
}

export function formatUser(
  row: UserBaseRow,
  counts: { messageCount: number; openReportCount: number },
  owners: ReadonlySet<string>,
) {
  return {
    id: Number(row.id),
    handle: row.handle,
    role: effectiveRoleOf(row.auth_uid, row.role, row.banned, owners),
    createdAt: new Date(row.created_at).toISOString(),
    banned: row.banned,
    bannedAt: row.banned ? toIso(row.banned_at) : null,
    bannedUntil: row.banned ? toIso(row.banned_until) : null,
    bannedReason: row.banned ? row.banned_reason : null,
    messageCount: counts.messageCount,
    openReportCount: counts.openReportCount,
  }
}

/** Batch-loads message and open-report counts for a page of user ids using indexed lookups. */
export async function loadUserCounts(
  db: NodePgDatabase,
  userIds: readonly string[],
): Promise<Map<string, { messageCount: number; openReportCount: number }>> {
  const counts = new Map<string, { messageCount: number; openReportCount: number }>()
  if (userIds.length === 0) return counts
  for (const id of userIds) counts.set(id, { messageCount: 0, openReportCount: 0 })

  const idList = sql.join(
    userIds.map((id) => sql`${id}`),
    sql`, `,
  )
  const [msgRes, repRes] = await Promise.all([
    db.execute<{ user_id: string; count: number }>(sql`
      select user_id, count(*)::int as count
      from messages
      where user_id in (${idList})
      group by user_id`),
    db.execute<{ user_id: string; count: number }>(sql`
      select m.user_id, count(*)::int as count
      from reports r
      join messages m on m.id = r.message_id
      join users rep on rep.id = r.reporter_id
      where m.user_id in (${idList})
        and r.dismissed_at is null
        and ${isNotBannedSql('rep')}
      group by m.user_id`),
  ])
  for (const row of msgRes.rows) counts.get(row.user_id)!.messageCount = Number(row.count)
  for (const row of repRes.rows) counts.get(row.user_id)!.openReportCount = Number(row.count)
  return counts
}

/** Batch-loads open report counts for a page of message ids using reports_open_message_id_idx. */
export async function loadOpenReportCounts(
  db: NodePgDatabase,
  messageIds: readonly number[],
): Promise<Map<number, number>> {
  const counts = new Map<number, number>()
  if (messageIds.length === 0) return counts
  const idList = sql.join(
    messageIds.map((id) => sql`${id}`),
    sql`, `,
  )
  const { rows } = await db.execute<{ message_id: string; count: number }>(sql`
    select r.message_id, count(*)::int as count
    from reports r
    join users rep on rep.id = r.reporter_id
    where r.message_id in (${idList})
      and r.dismissed_at is null
      and ${isNotBannedSql('rep')}
    group by r.message_id`)
  for (const row of rows) counts.set(Number(row.message_id), Number(row.count))
  return counts
}

export async function loadUserSummary(
  db: NodePgDatabase,
  id: string,
  owners: ReadonlySet<string>,
): Promise<UserSummary | null> {
  const { rows } = await db.execute<UserBaseRow>(sql`
    select u.id, u.auth_uid, u.handle, u.role, u.created_at,
      u.banned_at, u.banned_until, u.banned_reason,
      ${isActiveBanSql('u')} as banned
    from users u
    where u.id = ${id}`)
  if (!rows[0]) return null
  const counts = await loadUserCounts(db, [rows[0].id])
  return formatUser(rows[0], counts.get(rows[0].id)!, owners)
}

export async function recordAction(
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
 * (`users` ascending `id` -> `messages` -> `reports` -> `admin_actions`).
 */
export async function lockMessageUsers(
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
      ? sql`select auth_uid, handle, role, ${isActiveBanSql()} as banned
          from users
          where auth_uid = ${actor.uid} or id = ${authorId}
          order by id asc for share`
      : sql`select auth_uid, handle, role, ${isActiveBanSql()} as banned
          from users where auth_uid = ${actor.uid} for share`,
  )
  const actorRow = rows.find((r) => r.auth_uid === actor.uid)
  if (!actorRow || actorRow.role !== 'admin' || actorRow.banned)
    return { error: FORBIDDEN, status: 403 }
  if (authorId === null) return { error: NOT_FOUND, status: 404 }
  return { actor: { uid: actor.uid, role: 'admin', handle: actorRow.handle } }
}

export type LockedTarget = {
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
export async function lockUserMutation(
  tx: NodePgDatabase,
  caller: AdminActor,
  owners: ReadonlySet<string>,
  handle: string,
): Promise<{ actor: AdminActor; target: LockedTarget } | MutationError> {
  const isOwner = owners.has(caller.uid)
  const { rows } = await tx.execute<LockedTarget>(
    isOwner
      ? sql`select id, auth_uid, handle, role, banned_at, ${isActiveBanSql()} as banned
        from users where lower(handle) = lower(${handle}) for update`
      : sql`select id, auth_uid, handle, role, banned_at, ${isActiveBanSql()} as banned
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

/** Builds the Fastify onRequest guard arrays for admin-only and owner-only routes. */
export function buildAdminGuards(
  app: FastifyInstance,
  db: NodePgDatabase,
  signedIn: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>,
  limits: Pick<RestLimitHooks, 'admin'>,
  owners: ReadonlySet<string>,
) {
  if (!app.hasRequestDecorator('admin')) app.decorateRequest('admin', null as unknown as AdminActor)

  const guard =
    (ownerOnly = false) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { rows } = await db.execute<{
        handle: string
        role: string
        banned: boolean
      }>(sql`
        select handle, role, ${isActiveBanSql()} as banned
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

  return {
    adminOnly: [signedIn, ...limits.admin, guard(false)],
    ownerOnly: [signedIn, ...limits.admin, guard(true)],
  }
}
