import type { Failure } from './account.ts'

// Firebase's error codes for a popup sign-in that didn't finish, by the line the sheet says for
// each (see account.ts's Failure). Any other code is 'other'.
const FAILURES: Record<string, Failure> = {
  'auth/popup-blocked': 'blocked',
  'auth/popup-closed-by-user': 'closed',
  'auth/cancelled-popup-request': 'closed',
  'auth/user-cancelled': 'closed',
  // An app's built-in browser, which can't open Google's window or keep the sign-in.
  'auth/operation-not-supported-in-this-environment': 'in-app',
  'auth/web-storage-unsupported': 'in-app',
}

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false

/**
 * Why a popup sign-in failed, from what Firebase rejected it with: its code, as auth/popup-blocked.
 * When online, auth/network-request-failed maps to 'unreachable' rather than 'offline', because an
 * ad blocker or privacy shield blocking Google's sign-in scripts rejects with the same code.
 */
export function failureOf(error: unknown, online = isOnline()): Failure {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  if (code === 'auth/network-request-failed') return online ? 'unreachable' : 'offline'
  return typeof code === 'string' && Object.hasOwn(FAILURES, code) ? FAILURES[code] : 'other'
}
