import type { Auth, User } from 'firebase/auth'
import type { Account, Failure } from './account.ts'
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

/** Minimal window host surface needed to detect ad-blocker window.open spoofing. */
export interface PopupHost {
  open: (...args: unknown[]) => unknown
}

const activeRestores = new WeakMap<PopupHost, () => void>()

const defaultHost = (): PopupHost | undefined =>
  typeof window !== 'undefined' ? (window as unknown as PopupHost) : undefined

/**
 * Whether `win` returned by `window.open` is a real top-level browser WindowProxy rather than a
 * decoy object or hidden iframe returned by an ad-blocker scriptlet (such as `{ close() {},
 * focus() {}, closed: false }`). Uses only WHATWG cross-origin-accessible Window properties so it
 * works synchronously for both same-origin and cross-origin popups.
 */
export function isRealPopup(win: unknown, host: unknown): boolean {
  if (!win || typeof win !== 'object' || win === host) return false
  let isPlainObject = false
  try {
    isPlainObject = Object.getPrototypeOf(win) === Object.prototype
  } catch {
    // Some strict engines may throw on cross-origin WindowProxy; plain objects never throw.
  }
  if (isPlainObject) return false
  try {
    const w = win as { window?: unknown; top?: unknown; parent?: unknown; postMessage?: unknown }
    return w.window === w && w.top === w && w.parent === w && typeof w.postMessage === 'function'
  } catch {
    return false
  }
}

/**
 * Runs a Firebase popup sign-in while checking `host.open`'s return value once. If an ad blocker
 * replaced `window.open` with a stub returning a fake `{ closed: false }` object (or `undefined`,
 * or a throwing `abort-on-property-read` getter), Firebase would otherwise poll `closed` forever
 * and hang the UI on "Signing in...". Turning a fake stub into `null` makes Firebase abort cleanly
 * with `auth/popup-blocked`, which we report as `'blocker'`.
 */
function signInGuarded(
  host: PopupHost | undefined,
  run: () => Promise<unknown>,
): Promise<Failure | null> {
  let intercepted = false
  let getterThrew = false
  let restore = () => {}

  if (host) {
    try {
      activeRestores.get(host)?.()
      const ownDesc = Object.getOwnPropertyDescriptor(host, 'open')
      let original: unknown
      try {
        original = host.open
      } catch {
        getterThrew = true
      }
      if (typeof original === 'function') {
        const openFn = original as (...args: unknown[]) => unknown
        let active = true
        let wrapper: (...args: unknown[]) => unknown

        restore = () => {
          active = false
          if (activeRestores.get(host) !== restore) return
          activeRestores.delete(host)
          try {
            if (Object.getOwnPropertyDescriptor(host, 'open')?.value !== wrapper) return
            if (ownDesc) Object.defineProperty(host, 'open', ownDesc)
            else delete (host as { open?: unknown }).open
          } catch {
            // Best-effort restore if an extension locked window.open mid-flight.
          }
        }

        wrapper = function (this: unknown, ...args: unknown[]) {
          if (!active) return openFn.apply(this, args)
          // Ignore non-popup targets (_self, _parent, _top) from unrelated scripts while gapi loads.
          if (typeof args[1] === 'string' && /^_(self|parent|top)$/i.test(args[1])) {
            return openFn.apply(this, args)
          }
          restore()
          const win = openFn.apply(this, args)
          if (win !== null && !isRealPopup(win, host)) {
            intercepted = true
            return null
          }
          return win
        }

        Object.defineProperty(host, 'open', {
          value: wrapper,
          writable: true,
          configurable: ownDesc?.configurable ?? true,
          enumerable: ownDesc?.enumerable ?? true,
        })
        activeRestores.set(host, restore)
      }
    } catch {
      // Extension locked window.open as non-configurable read-only/accessor; proceed unwrapped.
      restore = () => {}
    }
  }

  const classify = (error: unknown): Failure => {
    const reason = failureOf(error)
    return (intercepted && reason === 'blocked') || (getterThrew && reason === 'other')
      ? 'blocker'
      : reason
  }

  let pending: Promise<unknown>
  try {
    pending = run()
  } catch (error: unknown) {
    restore()
    return Promise.resolve(classify(error))
  }

  return pending.then(
    () => {
      restore()
      return null
    },
    (error: unknown) => {
      restore()
      return classify(error)
    },
  )
}

/**
 * A Google sign-in, ready once Firebase has started and read back any sign-in this browser kept
 * from an earlier visit, so that the tap on "Continue with Google" opens Google's window at once
 * (the plan's D6 A). What Google says of the user, their name and email among them, is never read:
 * the chat server learns who it is from the token alone, and shows only the handle.
 */
export async function googleAccount(
  firebase: Firebase,
  host: PopupHost | undefined = defaultHost(),
): Promise<Account> {
  const auth = firebase.start()
  await auth.authStateReady()
  return {
    kind: 'google',
    get signedIn() {
      return auth.currentUser !== null
    },
    // Within the call: no await before the popup opens.
    signIn: () => signInGuarded(host, () => firebase.signInWithPopup(auth)),
    token: (fresh) =>
      auth.currentUser ? firebase.getIdToken(auth.currentUser, fresh) : Promise.resolve(null),
    signOut: () => firebase.signOut(auth),
    onChange: (listener) => auth.onAuthStateChanged((user) => listener(user !== null)),
  }
}
