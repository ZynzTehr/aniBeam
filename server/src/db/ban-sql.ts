// Shared SQL predicates for active chat bans (permanent or timed with future banned_until).
import { sql, type SQL } from 'drizzle-orm'

const IDENT = /^[a-z_][a-z0-9_]*$/i

function qualified(alias: string | undefined, column: string): SQL {
  if (alias !== undefined && !IDENT.test(alias)) {
    throw new Error(`Invalid SQL alias: ${alias}`)
  }
  return sql.raw(alias ? `${alias}.${column}` : column)
}

/** True while the user row has an active ban (permanent or timed and unexpired). */
export function isActiveBanSql(alias?: string): SQL {
  const bannedAt = qualified(alias, 'banned_at')
  const bannedUntil = qualified(alias, 'banned_until')
  return sql`(${bannedAt} is not null and (${bannedUntil} is null or ${bannedUntil} > now()))`
}

/** True when the user row is not currently banned (never banned, unbanned, or timed ban expired). */
export function isNotBannedSql(alias?: string): SQL {
  const bannedAt = qualified(alias, 'banned_at')
  const bannedUntil = qualified(alias, 'banned_until')
  return sql`(${bannedAt} is null or ${bannedUntil} <= now())`
}
