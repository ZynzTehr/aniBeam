// Admin user directory, user history, ban/unban, role management, and audit log routes.
import { adminBanSchema, adminRoleSchema, type AdminAction } from '@anibeam/shared'
import { sql } from 'drizzle-orm'
import { isActiveBanSql, isNotBannedSql } from '../../db/ban-sql.ts'
import { transaction } from '../../db/transaction.ts'
import { HANDLE } from '../me.ts'
import {
  FORBIDDEN,
  formatUser,
  INVALID,
  isEmptyBody,
  LIST_PAGE,
  loadOpenReportCounts,
  loadUserCounts,
  loadUserSummary,
  lockUserMutation,
  NOT_FOUND,
  positiveId,
  recordAction,
  toIso,
  type AdminContext,
  type UserBaseRow,
  type UserMutationResult,
} from './shared.ts'

export function registerUserAndAuditRoutes({
  app,
  pool,
  db,
  owners,
  adminOnly,
  ownerOnly,
}: AdminContext) {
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
          ? isActiveBanSql('u')
          : filter === 'admins'
            ? sql`(${isOwnerSql} or (u.role = 'admin' and ${isNotBannedSql('u')}))`
            : sql`true`
      const cursorSql = from === undefined ? sql`true` : sql`u.id < ${from}`

      const { rows } = await db.execute<UserBaseRow>(sql`
        select u.id, u.auth_uid, u.handle, u.role, u.created_at,
          u.banned_at, u.banned_until, u.banned_reason,
          ${isActiveBanSql('u')} as banned
        from users u
        where ${searchSql} and ${filterSql} and ${cursorSql}
        order by u.id desc
        limit ${LIST_PAGE + 1}`)
      const page = rows.slice(0, LIST_PAGE)
      const counts = await loadUserCounts(
        db,
        page.map((r) => r.id),
      )
      return {
        users: page.map((r) => formatUser(r, counts.get(r.id)!, owners)),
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
      const { rows: found } = await db.execute<UserBaseRow>(sql`
        select u.id, u.auth_uid, u.handle, u.role, u.created_at,
          u.banned_at, u.banned_until, u.banned_reason,
          ${isActiveBanSql('u')} as banned
        from users u
        where lower(u.handle) = lower(${handle})`)
      if (!found[0]) return reply.code(404).send(NOT_FOUND)
      const userId = found[0].id
      const userCounts = await loadUserCounts(db, [userId])
      const user = formatUser(found[0], userCounts.get(userId)!, owners)

      const cursorSql = from === undefined ? sql`true` : sql`m.id < ${from}`
      const { rows } = await db.execute<{
        id: string
        room_key: string
        body: string
        spoiler: boolean
        created_at: Date | string
        hidden_at: Date | string | null
      }>(sql`
        select m.id, m.room_key, m.body, m.spoiler, m.created_at, m.hidden_at
        from messages m
        where m.user_id = ${userId} and ${cursorSql}
        order by m.id desc
        limit ${LIST_PAGE + 1}`)
      const page = rows.slice(0, LIST_PAGE)
      const reportCounts = await loadOpenReportCounts(
        db,
        page.map((r) => Number(r.id)),
      )
      return {
        user,
        messages: page.map((r) => {
          const id = Number(r.id)
          return {
            id,
            roomKey: r.room_key,
            handle: user.handle,
            body: r.body,
            spoiler: r.spoiler,
            createdAt: new Date(r.created_at).toISOString(),
            hiddenAt: toIso(r.hidden_at),
            openReports: reportCounts.get(id) ?? 0,
          }
        }),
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
          select id, auth_uid, handle, role, ${isActiveBanSql()} as banned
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
