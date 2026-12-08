import type { Account } from '../signin/account.ts'
import { chatServer } from './address.ts'
import { askMe } from './me.ts'

/**
 * Whether this build signs in with the dev sign-in (the plan's fixed choice 22): npm run dev,
 * unless run with --mode firebase for real Google sign-ins. A production build reads it as false,
 * and so holds neither the dev sign-in's file nor its part of the sheet (privacy.test.ts makes
 * sure).
 */
export const DEV_SIGN_IN = import.meta.env.DEV && import.meta.env.MODE !== 'firebase'

/**
 * The sign-in's own file, loaded, and its sign-in ready (features/signin/): Firebase's, a file of
 * its own that chat's file asks for here and nowhere else, or the dev sign-in's. Fails as the file
 * fails to load; asked again, as Try again does, it asks for the file again.
 */
export const loadAccount = (): Promise<Account> =>
  (DEV_SIGN_IN ? import('../signin/dev.ts') : import('../signin/firebase.ts')).then((file) =>
    file.prepare(),
  )

/**
 * The chat server's account for the sign-in `account` (me.ts), with `handle` picked if given: its
 * token, asked of the sign-in, goes in the request's header alone.
 */
export const meOf = (account: Account, handle?: string) =>
  account.token(false).then(
    (token) => askMe(chatServer, token, handle),
    () => ({ error: 'unreachable' }),
  )

// The one thing chat keeps in this browser of a sign-in (fixed choice 21): that there was one, with
// nothing about who, so that chat, opened again, loads the sign-in's file at once to read it back.
// Firebase keeps the sign-in itself; a reader who never signed in never loads Firebase.
const REMEMBERED = 'anibeam:chat:signed-in'

/** Notes that this browser is signed in, or not, for the next time chat opens. */
export function remember(signedIn: boolean) {
  try {
    if (signedIn) localStorage.setItem(REMEMBERED, '1')
    else localStorage.removeItem(REMEMBERED)
  } catch {
    // Storage blocked: chat opens signed out next time, and Sign in to post finds the sign-in.
  }
}

/** Whether this browser was signed in when chat last knew. */
export function remembered() {
  try {
    return localStorage.getItem(REMEMBERED) === '1'
  } catch {
    return false
  }
}
