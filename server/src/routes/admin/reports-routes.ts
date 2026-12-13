// Admin dashboard summary, report queue, message moderation actions, and room inspection routes.
import { roomKeySchema } from '@anibeam/shared'
import { sql } from 'drizzle-orm'
import { isActiveBanSql, isNotBannedSql } from '../../db/ban-sql.ts'
import { transaction } from '../../db/transaction.ts'
import {
  effectiveRoleOf,
  INVALID,
  isEmptyBody,
  LIST_PAGE,
  loadOpenReportCounts,
  lockMessageUsers,
  NOT_FOUND,
  positiveId,
  recordAction,
  REPORT_PAGE,
  toIso,
  type AdminContext,
  type MutationError,
} from './shared.ts'

export function registerReportAndMessageRoutes({ app, pool, db, owners, adminOnly }: AdminContext) {
  // GET /admin/me: caller role, handle, and live dashboard summary stats.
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
            and ${isNotBannedSql('rep')}) as open_reports,
        (select count(*)::int from messages where hidden_at is not null) as hidden_messages,
        (select count(*)::int from users where ${isActiveBanSql()}) as active_bans`)
    const { rows: dbAdmins } = await db.execute<{ auth_uid: string }>(sql`
      select auth_uid from users
      where role = 'admin' and ${isNotBannedSql()}`)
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

      const reportCursor = from === undefined ? sql`true` : sql`r.message_id < ${from}`
      const msgCursor = from === undefined ? sql`true` : sql`m.id < ${from}`

      // Drive open reports from reports_open_message_id_idx and resolved items from hidden/reported
      // subsets rather than scanning the entire messages table backward.
      const candidateSql =
        status === 'open'
          ? sql`
            select distinct r.message_id as id
            from reports r
            join users rep on rep.id = r.reporter_id
            where r.dismissed_at is null
              and ${isNotBannedSql('rep')}
              and ${reportCursor}`
          : sql`
            select c.id
            from (
              select m.id from messages m where m.hidden_at is not null and ${msgCursor}
              union
              select distinct r.message_id as id from reports r where ${reportCursor}
            ) c
            where not exists (
              select 1 from reports r join users rep on rep.id = r.reporter_id
              where r.message_id = c.id
                and r.dismissed_at is null
                and ${isNotBannedSql('rep')}
            )`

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
        with candidates as (${candidateSql})
        select m.id, m.room_key, m.body, m.spoiler, m.created_at, m.hidden_at,
          u.handle, u.auth_uid as author_uid, u.role as author_role,
          ${isActiveBanSql('u')} as author_banned
        from candidates c
        join messages m on m.id = c.id
        join users u on u.id = m.user_id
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
            ${isActiveBanSql('rep')} as reporter_banned,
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
          return {
            id,
            roomKey: r.room_key,
            handle: r.handle,
            body: r.body,
            spoiler: r.spoiler,
            createdAt: new Date(r.created_at).toISOString(),
            hiddenAt: toIso(r.hidden_at),
            authorBanned: r.author_banned,
            authorRole: effectiveRoleOf(r.author_uid, r.author_role, r.author_banned, owners),
            reports: reportsByMessage.get(id) ?? [],
          }
        }),
        nextBefore: rows.length > REPORT_PAGE ? Number(page[REPORT_PAGE - 1].id) : null,
      }
    },
  )

  // POST /admin/messages/:id/hide: hide message, resolve open reports, and broadcast once.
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
      }>(sql`
        select m.id, m.room_key, u.handle, u.auth_uid as author_uid, u.role as author_role,
          ${isActiveBanSql('u')} as author_banned,
          m.body, m.spoiler, m.created_at, m.hidden_at
        from messages m
        join users u on u.id = m.user_id
        where m.room_key = ${room.data} and ${cursorSql}
        order by m.id desc
        limit ${LIST_PAGE + 1}`)
      const page = rows.slice(0, LIST_PAGE)
      const reportCounts = await loadOpenReportCounts(
        db,
        page.map((r) => Number(r.id)),
      )
      return {
        messages: page.map((r) => {
          const id = Number(r.id)
          return {
            id,
            roomKey: r.room_key,
            handle: r.handle,
            authorRole: effectiveRoleOf(r.author_uid, r.author_role, r.author_banned, owners),
            authorBanned: r.author_banned,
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
}
