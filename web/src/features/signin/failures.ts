import type { Failure } from './account.ts'

// Firebase's error codes for a popup sign-in that didn't finish, by the line the sheet says for
// each (see account.ts's Failure). Any other code is 'other'.
const FAILURES: Record<string, Failure> = {
  'auth/popup-blocked': 'blocked',
  'auth/popup-closed-by-user': 'closed',
  'auth/cancelled-popup-request': 'closed',
  'auth/user-cancelled': 'closed',
  'auth/network-request-failed': 'offline',
  // An app's built-in browser, which can't open Google's window or keep the sign-in.
  'auth/operation-not-supported-in-this-environment': 'in-app',
  'auth/web-storage-unsupported': 'in-app',
}

/** Why a popup sign-in failed, from what Firebase rejected it with: its code, as auth/popup-blocked. */
export function failureOf(error: unknown): Failure {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  return typeof code === 'string' && Object.hasOwn(FAILURES, code) ? FAILURES[code] : 'other'
}
