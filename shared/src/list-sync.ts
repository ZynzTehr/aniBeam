// Payloads and limits for Phase 8 cross-device My List sync (GET /me/list, POST /me/list/sync).
import * as z from 'zod/mini'

/** Valid shortlist statuses (matches web/src/features/list/store.ts). */
export const LIST_STATUSES = ['SAVED', 'WANT'] as const
export type ListStatus = (typeof LIST_STATUSES)[number]

/** Maximum entries accepted in a single POST /me/list/sync batch. */
export const LIST_SYNC_MAX_BATCH = 500

/** Maximum stored rows per auth_uid in Postgres (active items + delete markers). */
export const LIST_SYNC_MAX_ROWS = 4000

/** Valid AniList media ID string key: 1..999,999,999 with no leading zero. */
export const ANIME_ID_KEY = /^[1-9]\d{0,8}$/

/** One synced My List entry (parity with web/src/features/list/store.ts Entry). */
export const listEntrySchema = z.strictObject({
  status: z.enum(LIST_STATUSES),
  favorite: z.boolean(),
  updatedAt: z.number().check(z.int(), z.gte(0), z.lte(Number.MAX_SAFE_INTEGER)),
  deleted: z.optional(z.literal(true)),
})

export type ListEntry = z.infer<typeof listEntrySchema>

/** Plain object check so arrays, null, and non-plain objects (Date, Map, etc.) fail cleanly. */
const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * POST /me/list/sync request body: `{ items: Record<animeId, ListEntry> }` with 1..500 entries,
 * strict anime ID keys, no prototype keys, and no extra fields.
 */
export const listSyncPayloadSchema = z.strictObject({
  items: z.custom<Record<string, ListEntry>>((value) => {
    if (!isPlainRecord(value)) return false
    const keys = Object.keys(value)
    if (keys.length < 1 || keys.length > LIST_SYNC_MAX_BATCH) return false
    for (const key of keys) {
      if (!ANIME_ID_KEY.test(key)) return false
      if (!listEntrySchema.safeParse(value[key]).success) return false
    }
    return true
  }),
})

export type ListSyncPayload = z.infer<typeof listSyncPayloadSchema>
