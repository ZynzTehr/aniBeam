// What chat's sign-in sheet uses of a sign-in (the Phase 7 plan's PR 4, item 1): Google's, through
// Firebase, in a file of its own (firebase.ts), or in development the dev sign-in (dev.ts). Chat's
// own file loads one of them as "Sign in to post" opens the sheet, never before (see
// features/chat/account.ts), so a reader who never signs in never loads Firebase or contacts
// Google. Types alone: nothing here is in any file the build makes.

/**
 * Why a sign-in didn't finish, each with a line of its own in the sheet (see features/chat/words.ts):
 * the browser or an ad blocker blocked Google's window, an ad blocker/extension intercepted
 * window.open with a decoy, the window closed first, no connection, Google sign-in couldn't be
 * reached while online (e.g. an ad blocker or filter blocked its scripts), an app's built-in
 * browser, where Google refuses sign-in, a dev sign-in's name that can't be one, or anything else.
 */
export type Failure =
  'blocked' | 'blocker' | 'closed' | 'offline' | 'unreachable' | 'in-app' | 'dev-name' | 'other'

/** A sign-in, ready: Firebase loaded and started, or the dev sign-in. */
export interface Account {
  /** Google's popup, or the dev sign-in, which asks for a name. */
  readonly kind: 'google' | 'dev'
  /** Whether someone is signed in now: after signIn(), or from an earlier visit. */
  readonly signedIn: boolean
  /**
   * Signs in: Google's window opens within this call, never after a wait, as Safari allows a
   * window only within the tap that asks for it. `name` is the dev sign-in's, which Google's
   * ignores. Resolves null once signed in, or why not; it never rejects.
   */
  signIn(name?: string): Promise<Failure | null>
  /**
   * The sign-in's token for the chat server, a fresh one if `fresh`, or null signed out. Firebase
   * keeps it, in this browser's own storage for Firebase: chat never stores it, nor puts it in an
   * address or a log.
   */
  token(fresh: boolean): Promise<string | null>
  /** Signs out. */
  signOut(): Promise<void>
  /**
   * Tells `listener` whether someone is signed in, each time that changes from now on: in this
   * tab, in another tab of this browser, as Firebase keeps one sign-in for them all, or as
   * Firebase drops it. Returns what stops it.
   */
  onChange(listener: (signedIn: boolean) => void): () => void
}
