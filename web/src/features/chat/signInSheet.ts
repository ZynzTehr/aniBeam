// What the sign-in sheet does (the plan's PR 4, items 1 and 2, and D6 A), apart from how it looks,
// so that unit tests drive it with a stand-in sign-in and server (signInSheet.test.ts). The sheet
// asks for the sign-in's own file as it opens, and Continue signs in only once that has loaded:
// Google's window then opens within the tap, as Safari allows a window only within the tap that
// asks for it. Once signed in, it asks the chat server for the account (GET /me), and a user with
// no handle yet picks one, its second step (fixed choice 39).
import type { Account, Failure } from '../signin/account.ts'
import { HANDLE } from './handle.ts'
import type { Me } from './me.ts'
import type { Refusal } from './words.ts'

/**
 * What the sheet shows: the sign-in's file on its way, or the account asked for; failed to load,
 * or the account not given, with why, and Try again; ready, with why the last try didn't finish
 * and whether one is under way; the handle to pick, with why the last pick was refused and
 * whether one is under way; or signed in with a handle, as it closes.
 */
export type Sheet =
  | { step: 'loading' }
  | { step: 'failed'; refusal?: Refusal }
  | { step: 'ready'; failure: Failure | null; busy: boolean }
  | { step: 'handle'; refusal: Refusal | null; busy: boolean }
  | { step: 'done'; account: Account; me: Me }

/**
 * The chat server's account for `account`, as me.ts's askMe asks it: its handle picked, with
 * `handle`.
 */
export type AskMe = (account: Account, handle?: string) => Promise<Me | Refusal>

/**
 * A sheet's doings: `load` loads the sign-in's file and gets it ready, `me` asks the chat server
 * for the account, and `told` hears each change of what the sheet shows, from open() until
 * stop(). Opened again after stop(), as React's development checks do with a sheet's effects, it
 * tells again.
 */
export function signInSheet(load: () => Promise<Account>, told: (sheet: Sheet) => void, me: AskMe) {
  let sheet: Sheet = { step: 'loading' }
  let account: Account | null = null
  // The chat server's account, once given.
  let known: Me | null = null
  let live = true
  const tell = (next: Sheet) => {
    sheet = next
    if (live) told(next)
  }
  // An account's answer: done with a handle, the handle to pick without, or why not.
  const answered = (ready: Account, found: Me | Refusal, picking = false) => {
    if ('error' in found) {
      // Picked meanwhile, as in another tab: the account says which.
      if (found.error === 'handle-already-set')
        return void me(ready).then((again) => answered(ready, again))
      tell(
        picking
          ? { step: 'handle', refusal: found, busy: false }
          : { step: 'failed', refusal: found },
      )
    } else {
      known = found
      tell(
        found.handle === null
          ? { step: 'handle', refusal: null, busy: false }
          : { step: 'done', account: ready, me: found },
      )
    }
  }
  // Signed in: the chat server's account for it.
  const finished = (ready: Account) => {
    tell({ step: 'loading' })
    void me(ready).then((found) => answered(ready, found))
  }
  const open = () => {
    live = true
    tell({ step: 'loading' })
    load().then(
      (ready) => {
        account = ready
        // Signed in already, from an earlier visit read back as it loaded.
        if (ready.signedIn) finished(ready)
        else tell({ step: 'ready', failure: null, busy: false })
      },
      () => tell({ step: 'failed' }),
    )
  }
  return {
    /** Asks for the sign-in's file, and the account if signed in: as it opens, and Try again. */
    open,
    /**
     * Continue: signs in, in this call, with no wait before it, or does nothing while the file is
     * still on its way, or a sign-in is under way. `name` is the dev sign-in's.
     */
    signIn(name?: string) {
      const ready = account
      if (!ready || sheet.step !== 'ready' || sheet.busy) return
      const pending = ready.signIn(name)
      tell({ step: 'ready', failure: null, busy: true })
      void pending.then((failure) =>
        failure ? tell({ step: 'ready', failure, busy: false }) : finished(ready),
      )
    },
    /**
     * Save handle: picks `handle`, or says it can't be one (invalid) without asking the server.
     * Does nothing while a pick is under way.
     */
    pick(handle: string) {
      const ready = account
      if (!ready || sheet.step !== 'handle' || sheet.busy) return
      if (!HANDLE.test(handle))
        return tell({ step: 'handle', refusal: { error: 'invalid' }, busy: false })
      tell({ step: 'handle', refusal: null, busy: true })
      void me(ready, handle).then((found) => answered(ready, found, true))
    },
    /**
     * Who is signed in, and their chat account once given, or null signed out: as the sheet closes
     * before a handle is picked.
     */
    signedIn: () => (account?.signedIn ? { account, me: known } : null),
    /** Stops telling: the sheet has gone. */
    stop() {
      live = false
    },
  }
}

/**
 * Whether `userAgent` is an app's built-in browser, as Instagram's, Facebook's, TikTok's or an
 * Android app's web view, where Google refuses to sign anyone in (fixed choice 21). Safari, Chrome
 * and the other browsers people open pages in are not.
 */
export const inAppBrowser = (userAgent: string) =>
  /\b(FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|Snapchat|musical_ly|BytedanceWebview|TikTok|LinkedInApp|Pinterest|KAKAOTALK)\b|\bLine\/|; wv\)/.test(
    userAgent,
  )
