import type { Auth, User } from 'firebase/auth'
import type { Account } from './account.ts'
import { failureOf } from './failures.ts'

/**
 * The parts of Firebase a Google sign-in uses, passed in, so that unit tests drive it with stand-ins
 * (google.test.ts), and firebase.ts with Firebase's own.
 */
export interface Firebase {
  /** Firebase started for the page, once, however often asked. */
  start(): Auth
  /** Google's popup, opened at once. */
  signInWithPopup(auth: Auth): Promise<unknown>
  getIdToken(user: User, fresh: boolean): Promise<string>
  signOut(auth: Auth): Promise<void>
}

/**
 * A Google sign-in, ready once Firebase has started and read back any sign-in this browser kept
 * from an earlier visit, so that the tap on "Continue with Google" opens Google's window at once
 * (the plan's D6 A). What Google says of the user, their name and email among them, is never read:
 * the chat server learns who it is from the token alone, and shows only the handle.
 */
export async function googleAccount(firebase: Firebase): Promise<Account> {
  const auth = firebase.start()
  await auth.authStateReady()
  return {
    kind: 'google',
    get signedIn() {
      return auth.currentUser !== null
    },
    // Within the call: no await before the popup opens.
    signIn: () =>
      firebase.signInWithPopup(auth).then(
        () => null,
        (error: unknown) => failureOf(error),
      ),
    token: (fresh) =>
      auth.currentUser ? firebase.getIdToken(auth.currentUser, fresh) : Promise.resolve(null),
    signOut: () => firebase.signOut(auth),
    onChange: (listener) => auth.onAuthStateChanged((user) => listener(user !== null)),
  }
}
