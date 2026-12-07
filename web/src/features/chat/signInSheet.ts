// What the sign-in sheet does (the plan's PR 4, item 1, and D6 A), apart from how it looks, so that
// unit tests drive it with a stand-in sign-in (signInSheet.test.ts). The sheet asks for the
// sign-in's own file as it opens, and Continue signs in only once that has loaded: Google's window
// then opens within the tap, as Safari allows a window only within the tap that asks for it.
import type { Account, Failure } from '../signin/account.ts'

/**
 * What the sheet shows: the sign-in's file on its way; failed to load, with Try again; ready, with
 * why the last try didn't finish and whether one is under way; or signed in, as it closes.
 */
export type Sheet =
  | { step: 'loading' }
  | { step: 'failed' }
  | { step: 'ready'; failure: Failure | null; busy: boolean }
  | { step: 'done'; account: Account }

/**
 * A sheet's doings: `load` loads the sign-in's file and gets it ready, and `told` hears each change
 * of what the sheet shows, from open() until stop(). Opened again after stop(), as React's
 * development checks do with a sheet's effects, it tells again.
 */
export function signInSheet(load: () => Promise<Account>, told: (sheet: Sheet) => void) {
  let sheet: Sheet = { step: 'loading' }
  let account: Account | null = null
  let live = true
  const tell = (next: Sheet) => {
    sheet = next
    if (live) told(next)
  }
  const finished = (ready: Account) => tell({ step: 'done', account: ready })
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
    /** Asks for the sign-in's file: as the sheet opens, and again for Try again. */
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
