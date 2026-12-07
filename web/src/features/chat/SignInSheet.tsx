import { useEffect, useRef, useState } from 'react'
import type { Account } from '../signin/account.ts'
import { DEV_SIGN_IN, loadAccount } from './account.ts'
import { inAppBrowser, signInSheet, type Sheet } from './signInSheet.ts'
import { SIGN_IN_FAILED, WORDS } from './words.ts'

/**
 * Development only (fixed choice 22): the dev sign-in's name, which signs in as dev:<name> with the
 * dev entry (npm run demo:chat). A production build leaves it out, as it does all of the dev
 * sign-in (see account.ts's DEV_SIGN_IN).
 */
function DevName({ name, onName }: { name: string; onName: (name: string) => void }) {
  return (
    <label>
      Dev sign-in name
      <input
        value={name}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => onName(event.target.value)}
      />
    </label>
  )
}

/**
 * The sign-in sheet (the plan's fixed choice 39, and D6 A): a <dialog> of its own inside the card,
 * opened with showModal(), as the trailer's is, so nothing behind it can be reached while it shows,
 * its heading taking focus. As it opens it asks for the sign-in's own file (signInSheet.ts), so
 * that Continue with Google opens Google's window within the tap; with the file still on its way,
 * Continue does nothing yet, and says so (aria-disabled, so it stays in reach of Tab). A file that
 * fails to load says so, with Try again (fixed choice 40), and each sign-in that didn't finish says
 * why, in a line of its own. Esc or Cancel closes it, and not the card, and `onClose` hears with
 * whom it closed: the account once signed in, or null.
 */
export function SignInSheet({ onClose }: { onClose: (account: Account | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [sheet, setSheet] = useState<Sheet>({ step: 'loading' })
  const [doings] = useState(() => signInSheet(loadAccount, setSheet))
  const [inApp] = useState(() => inAppBrowser(navigator.userAgent))
  const [name, setName] = useState('')
  const account = sheet.step === 'done' ? sheet.account : null
  // No cleanup for the dialog: taking it out of the page closes it.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    heading.current?.focus()
    doings.open()
    return doings.stop
  }, [doings])
  useEffect(() => {
    if (account) dialog.current?.close()
  }, [account])

  const ready = sheet.step === 'ready' && !sheet.busy
  const failure = sheet.step === 'ready' ? sheet.failure : null
  const line =
    sheet.step === 'failed'
      ? WORDS.signInFailed
      : failure === 'dev-name'
        ? DEV_SIGN_IN
          ? 'Dev sign-in: a name of 1 to 20 letters, numbers or _.'
          : ''
        : failure
          ? SIGN_IN_FAILED[failure]
          : inApp
            ? SIGN_IN_FAILED['in-app']
            : sheet.step === 'loading'
              ? WORDS.preparing
              : ''
  return (
    <dialog
      ref={dialog}
      className="ab-chat-signin"
      aria-labelledby="ab-chat-signin-title"
      onClose={(event) => event.target === event.currentTarget && onClose(account)}
    >
      {/* Enter in the dev sign-in's name presses Continue, as a form's first button. */}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          doings.signIn(DEV_SIGN_IN ? name : undefined)
        }}
      >
        <h3 ref={heading} id="ab-chat-signin-title" tabIndex={-1}>
          {WORDS.signIn}
        </h3>
        <p>{WORDS.sheetLine}</p>
        {DEV_SIGN_IN && <DevName name={name} onName={setName} />}
        <p className="ab-chat-signin-line" role="status">
          {line}
        </p>
        <div className="ab-chat-signin-actions">
          {sheet.step === 'failed' ? (
            <button type="button" className="ab-btn ab-btn-ink" onClick={doings.open}>
              {WORDS.tryAgain}
            </button>
          ) : (
            <button type="submit" className="ab-btn ab-btn-ink" aria-disabled={!ready || undefined}>
              {WORDS.google}
            </button>
          )}
          <button type="button" className="ab-btn" onClick={() => dialog.current?.close()}>
            {WORDS.cancel}
          </button>
        </div>
      </form>
    </dialog>
  )
}
