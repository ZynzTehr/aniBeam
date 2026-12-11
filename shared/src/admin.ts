// Payloads for Phase 7.5 admin moderation endpoints (shared/src/admin.ts).
import * as z from 'zod/mini'

/** Every action recorded in the append-only admin_actions audit log. */
export const ADMIN_ACTIONS = [
  'hide_message',
  'unhide_message',
  'dismiss_reports',
  'ban_user',
  'unban_user',
  'grant_admin',
  'revoke_admin',
] as const

export type AdminAction = (typeof ADMIN_ACTIONS)[number]

/** A character that shows (matches message.ts so invisible-only ban reasons are refused). */
const VISIBLE = /[^\p{Default_Ignorable_Code_Point}\p{Cc}\p{Z}\u2800]/u

/** Optional ban reason: trimmed, empty or 1..200 visible code points, no NUL or lone surrogate. */
const reasonSchema = z.string().check(
  z.trim(),
  z.refine(
    (value) =>
      [...value].length <= 200 &&
      !/[\0\p{Cs}]/u.test(value) &&
      (value === '' || VISIBLE.test(value)),
  ),
)

/** Whole hours for a timed ban: 1 hour up to 10 years (87,600 h). */
const durationSchema = z.number().check(z.int(), z.gte(1), z.lte(87_600))

/** POST /admin/users/:handle/ban body: optional reason + optional durationHours (null = permanent). */
export const adminBanSchema = z.strictObject({
  reason: z.optional(z.nullable(reasonSchema)),
  durationHours: z.optional(z.nullable(durationSchema)),
})

export type AdminBan = z.infer<typeof adminBanSchema>

/** POST /admin/users/:handle/role body: promote to admin or demote back to user. */
export const adminRoleSchema = z.strictObject({
  role: z.enum(['admin', 'user']),
})

export type AdminRole = z.infer<typeof adminRoleSchema>
