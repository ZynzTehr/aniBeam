// Client-side validators and plain-English formatters for the /admin Mod Desk.
import type { AdminActionEntry } from './api.ts'

const ROOM_KEY = /^anime:[1-9]\d{0,9}:(?:all|ep:[1-9]\d{0,4})$/
const VISIBLE = /[^\p{Default_Ignorable_Code_Point}\p{Cc}\p{Z}\u2800]/u
const FORBIDDEN_CHARS = /[\0\p{Cs}]/u

/** Matches shared/src/room-key.ts exactly so bad room keys are caught before calling the server. */
export function isValidRoomKey(value: string): boolean {
  return ROOM_KEY.test(value)
}

/** Counts Unicode code points (matching server/Postgres char_length and shared/src/admin.ts). */
export function reasonLength(value: string): number {
  return [...value].length
}

/** Trims and validates an optional ban reason (empty -> null; 1..200 visible code points). */
export function normalizeBanReason(
  raw: string,
): { ok: true; reason: string | null } | { ok: false; message: string } {
  const trimmed = raw.trim()
  if (trimmed === '') return { ok: true, reason: null }
  if (FORBIDDEN_CHARS.test(trimmed) || !VISIBLE.test(trimmed))
    return { ok: false, message: 'Reason must include visible text.' }
  if (reasonLength(trimmed) > 200)
    return { ok: false, message: 'Keep the ban reason to 200 characters or fewer.' }
  return { ok: true, reason: trimmed }
}

/** Short relative timestamp ("now", "5 min ago", "3 h ago", or short date past 24 h). */
export function formatAge(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  const sec = Math.max(0, Math.floor((now - ms) / 1000))
  if (sec < 60) return 'now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} min ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} h ago`
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** Remaining time on an active ban ("Permanent", "30 min left", "24 h left", "7 d left"). */
export function formatBanRemaining(bannedUntil: string | null, now = Date.now()): string {
  if (bannedUntil === null) return 'Permanent'
  const ms = Date.parse(bannedUntil)
  if (Number.isNaN(ms)) return 'Timed'
  if (ms <= now) return 'Expired'
  const diffMin = Math.ceil((ms - now) / 60_000)
  if (diffMin < 60) return `${diffMin} min left`
  const diffHr = Math.ceil(diffMin / 60)
  if (diffHr <= 48) return `${diffHr} h left`
  return `${Math.ceil(diffHr / 24)} d left`
}

/** Local HH:MM:SS + short date for audit log rows. */
export function formatClock(iso: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  const d = new Date(ms)
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString('en-US', { hour12: false })}`
}

/** Short date for account creation ("Dec 10, 2026"). */
export function formatShortDate(iso: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/** Human-readable sentence for an append-only audit log row. */
export function describeAction(entry: AdminActionEntry): string {
  const who = entry.targetHandle ? `@${entry.targetHandle}` : 'user'
  const msg = entry.targetMessageId !== null ? `message #${entry.targetMessageId}` : 'a message'
  const room = entry.roomKey ? ` in ${entry.roomKey}` : ''
  const dismissed =
    typeof entry.meta?.dismissedReports === 'number' ? entry.meta.dismissedReports : 0
  const cleared =
    dismissed > 0 ? ` (cleared ${dismissed} ${dismissed === 1 ? 'report' : 'reports'})` : ''

  switch (entry.action) {
    case 'hide_message':
      return entry.meta?.alreadyHidden
        ? `Confirmed auto-hidden ${msg} by ${who}${room}${cleared}`
        : `Hid ${msg} by ${who}${room}${cleared}`
    case 'unhide_message':
      return `Restored ${msg} by ${who}${room}${cleared}`
    case 'dismiss_reports':
      return `Dismissed ${dismissed || 'open'} ${dismissed === 1 ? 'report' : 'reports'} on ${msg} by ${who}${room}`
    case 'ban_user': {
      const hours = typeof entry.meta?.durationHours === 'number' ? entry.meta.durationHours : null
      const span =
        hours === null
          ? 'permanently'
          : hours >= 72 && hours % 24 === 0
            ? `for ${hours / 24} d`
            : `for ${hours} h`
      const why = entry.reason ? `: "${entry.reason}"` : ''
      return `Banned ${who} ${span}${why}`
    }
    case 'unban_user':
      return `Unbanned ${who}`
    case 'grant_admin':
      return `Promoted ${who} to admin`
    case 'revoke_admin':
      return `Revoked admin from ${who}`
    default:
      return `${entry.action} on ${who}`
  }
}

/** Maps a server refusal code to plain English for Mod Desk status messages. */
export function adminErrorText(error: string, retryAfterMs?: number): string {
  if (error === 'rate-limited') {
    const secs = retryAfterMs !== undefined ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : 5
    return `Slow down: try again in ${secs} s.`
  }
  switch (error) {
    case 'forbidden':
      return 'You do not have permission for that action.'
    case 'not-found':
      return 'That user or message could not be found.'
    case 'invalid':
      return 'Check that input and try again.'
    case 'sign-in-required':
    case 'bad-token':
    case 'token-expired':
      return 'Your sign-in expired. Sign in again to continue.'
    case 'offline':
      return 'You appear to be offline. Check your connection and try again.'
    case 'server-error':
      return 'The chat server hit a problem. Try again in a moment.'
    default:
      return 'Could not reach the chat server right now.'
  }
}
