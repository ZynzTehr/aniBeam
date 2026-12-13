// Phase 8 cross-device My List sync routes: GET /me/list and POST /me/list/sync.
// Authenticated strictly by verified Firebase UID (signIn), independent of chat handles and chat
// bans. Merges use the exact deterministic LWW + tie-break order from web/src/features/list/store.ts:
// (updated_at, deleted, status = 'SAVED', favorite) > (...).
import {
  LIST_SYNC_MAX_ROWS,
  listSyncPayloadSchema,
  type ErrorCode,
  type ListEntry,
  type ListStatus,
} from '@anibeam/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { signIn } from '../auth/sign-in.ts'
import type { Verify } from '../auth/verify.ts'
import { listItems } from '../db/schema.ts'
import { transaction } from '../db/transaction.ts'
import type { RestLimitHooks } from '../moderation/rest-limits.ts'
import { syncRoom } from '../sockets/list.ts'

/** Route-specific body limit for POST /me/list/sync (fits 500 entries while keeping global 4 KB). */
export const LIST_SYNC_BODY_LIMIT = 65_536

type ListRow = {
  anime_id: number
  status: string
  favorite: boolean
  updated_at: string | number
  deleted: boolean
}

class ListCapExceeded extends Error {}

function formatEntry(row: {
  status: string
  favorite: boolean
  updatedAt: number | string
  deleted: boolean
}): ListEntry {
  const updatedAt = Number(row.updatedAt)
  const status = row.status as ListStatus
  return row.deleted
    ? { status, favorite: row.favorite, updatedAt, deleted: true }
    : { status, favorite: row.favorite, updatedAt }
}

/** Registers GET /me/list and POST /me/list/sync on `app`. */
export function listRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  db: NodePgDatabase,
  verify: Verify,
  limits: Pick<RestLimitHooks, 'list'>,
) {
  const signedIn = signIn(app, verify)
  const guard = [signedIn, ...limits.list]

  // GET /me/list: returns all synced list entries (including delete markers) for the verified user.
  app.get('/me/list', { onRequest: guard }, async (request) => {
    const rows = await db
      .select({
        animeId: listItems.animeId,
        status: listItems.status,
        favorite: listItems.favorite,
        updatedAt: listItems.updatedAt,
        deleted: listItems.deleted,
      })
      .from(listItems)
      .where(eq(listItems.authUid, request.uid))
      .orderBy(asc(listItems.animeId))

    const items: Record<string, ListEntry> = {}
    for (const row of rows) items[String(row.animeId)] = formatEntry(row)
    return { items }
  })

  // POST /me/list/sync: merges up to 500 entries atomically with LWW + tie-break parity, enforces
  // the 4,000-row storage cap (pruning oldest tombstones first), returns the winning rows for
  // every requested animeId, and broadcasts only rows that changed to `sync:<uid>` after commit.
  app.post(
    '/me/list/sync',
    { onRequest: guard, bodyLimit: LIST_SYNC_BODY_LIMIT },
    async (request, reply) => {
      const parsed = listSyncPayloadSchema.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'invalid' satisfies ErrorCode })

      const uid = request.uid
      const sorted = Object.entries(parsed.data.items)
        .map(([key, entry]) => ({
          anime_id: Number(key),
          status: entry.status,
          favorite: entry.favorite,
          updated_at: entry.updatedAt,
          deleted: entry.deleted === true,
        }))
        .sort((a, b) => a.anime_id - b.anime_id)

      const animeIds = sorted.map((row) => row.anime_id)
      const payloadJson = JSON.stringify(sorted)

      let outcome: { winning: Record<string, ListEntry>; changed: Record<string, ListEntry> }
      try {
        outcome = await transaction(pool, async (tx) => {
          // Serialize per-user sync batches so concurrent pushes cannot race the 4,000-row cap.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`list_items:${uid}`}, 0))`,
          )

          // Track which requested IDs were active before this batch so an active -> deleted ->
          // pruned transition still broadcasts its tombstone to other connected tabs.
          const existingActive = await tx
            .select({ animeId: listItems.animeId })
            .from(listItems)
            .where(
              and(
                eq(listItems.authUid, uid),
                inArray(listItems.animeId, animeIds),
                eq(listItems.deleted, false),
              ),
            )
          const wasActive = new Set(existingActive.map((row) => row.animeId))

          const { rows: changedRows } = await tx.execute<ListRow>(sql`
            insert into list_items (auth_uid, anime_id, status, favorite, updated_at, deleted)
            select ${uid}, v.anime_id, v.status, v.favorite, v.updated_at, v.deleted
            from jsonb_to_recordset(${payloadJson}::jsonb)
              as v(anime_id integer, status text, favorite boolean, updated_at bigint, deleted boolean)
            on conflict (auth_uid, anime_id) do update set
              status = excluded.status,
              favorite = excluded.favorite,
              updated_at = excluded.updated_at,
              deleted = excluded.deleted
            where (excluded.updated_at, excluded.deleted, excluded.status = 'SAVED', excluded.favorite)
                > (list_items.updated_at, list_items.deleted, list_items.status = 'SAVED', list_items.favorite)
            returning anime_id, status, favorite, updated_at, deleted`)

          // Read winning rows for every requested ID before tombstone pruning so a stale caller
          // still receives the winning tombstone even if storage pruning drops that row below.
          const winningRows = await tx
            .select({
              animeId: listItems.animeId,
              status: listItems.status,
              favorite: listItems.favorite,
              updatedAt: listItems.updatedAt,
              deleted: listItems.deleted,
            })
            .from(listItems)
            .where(and(eq(listItems.authUid, uid), inArray(listItems.animeId, animeIds)))
            .orderBy(asc(listItems.animeId))

          const { rows: countRows } = await tx.execute<{ total: number }>(sql`
            select count(*)::int as total from list_items where auth_uid = ${uid}`)
          let total = Number(countRows[0].total)
          const prunedIds = new Set<number>()

          if (total > LIST_SYNC_MAX_ROWS) {
            const excess = total - LIST_SYNC_MAX_ROWS
            const { rows: pruned } = await tx.execute<{ anime_id: number }>(sql`
              with victims as (
                select anime_id from list_items
                where auth_uid = ${uid} and deleted = true
                order by updated_at asc, anime_id asc
                limit ${excess}
              )
              delete from list_items
              where auth_uid = ${uid} and anime_id in (select anime_id from victims)
              returning anime_id`)
            for (const p of pruned) prunedIds.add(Number(p.anime_id))
            total -= pruned.length
            if (total > LIST_SYNC_MAX_ROWS) throw new ListCapExceeded()
          }

          const winning: Record<string, ListEntry> = {}
          for (const row of winningRows) winning[String(row.animeId)] = formatEntry(row)

          const changed: Record<string, ListEntry> = {}
          for (const row of changedRows) {
            const id = Number(row.anime_id)
            if (prunedIds.has(id) && !wasActive.has(id)) continue
            changed[String(id)] = formatEntry({
              status: row.status,
              favorite: row.favorite,
              updatedAt: row.updated_at,
              deleted: row.deleted,
            })
          }

          return { winning, changed }
        })
      } catch (err) {
        if (err instanceof ListCapExceeded) {
          return reply.code(400).send({ error: 'list-cap-exceeded' satisfies ErrorCode })
        }
        throw err
      }

      if (Object.keys(outcome.changed).length > 0) {
        app.io.to(syncRoom(uid)).emit('list:update', { items: outcome.changed })
      }
      return { items: outcome.winning }
    },
  )
}
