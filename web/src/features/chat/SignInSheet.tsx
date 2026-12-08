import { useEffect, useRef, useState } from 'react'
import type { Account } from '../signin/account.ts'
import { DEV_SIGN_IN, loadAccount, meOf } from './account.ts'
import type { Me } from './me.ts'
import { inAppBrowser, signInSheet, type Sheet } from './signInSheet.ts'
import { refusalLine, SIGN_IN_FAILED, WORDS, type Refusal } from './words.ts'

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
 * The sheet's second step (the plan's PR 4, item 2): the handle, its rule shown under its box
 * before anything is typed, and in its place why the last pick was refused, until the box is typed
 * in again. A pick under way waits (aria-disabled, so Save stays in reach of Tab).
 */
function HandleStep({
  refusal,
  busy,
  onPick,
}: {
  refusal: Refusal | null
  busy: boolean
  onPick: (handle: string) => void
}) {
  const [handle, setHandle] = useState('')
  // The refusal typed over since it came, which shows no more.
  const [typedOver, setTypedOver] = useState<Refusal | null>(null)
  const said = refusal === typedOver ? null : refusal
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onPick(handle)
      }}
    >
      <p>{WORDS.handleLine}</p>
      <label>
        {WORDS.handleLabel}
        <input
          value={handle}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby="ab-chat-handle-line"
          aria-invalid={said ? true : undefined}
          onChange={(event) => {
            setHandle(event.target.value)
            setTypedOver(refusal)
          }}
        />
      </label>
      <p id="ab-chat-handle-line" className="ab-chat-signin-line" aria-live="polite">
        {!said
          ? WORDS.handleRule
          : said.error === 'invalid'
            ? WORDS.handleChars
            : refusalLine(said, WORDS.handleWait)}
      </p>
      <div className="ab-chat-signin-actions">
        <button type="submit" className="ab-btn ab-btn-ink" aria-disabled={busy || undefined}>
          {WORDS.handleSave}
        </button>
        <button
          type="button"
          className="ab-btn"
          onClick={(event) => event.currentTarget.closest('dialog')?.close()}
        >
          {WORDS.cancel}
        </button>
      </div>
    </form>
  )
}

/**
 * The sign-in sheet (the plan's fixed choice 39, and D6 A): a <dialog> of its own inside the card,
 * opened with showModal(), as the trailer's is, so nothing behind it can be reached while it shows,
 * its heading taking focus. As it opens it asks for the sign-in's own file (signInSheet.ts), so
 * that Continue with Google opens Google's window within the tap; with the file still on its way,
 * Continue does nothing yet, and says so (aria-disabled, so it stays in reach of Tab). A file that
 * fails to load says so, with Try again (fixed choice 40), and each sign-in that didn't finish says
 * why, in a line of its own. Signed in, it asks the chat server for the account, and with no
 * handle yet goes on to pick one, focus on its heading, never in the box, which on an iPhone would
 * bring up the keyboard by surprise (fixed choice 10). Esc or Cancel closes it, and not the card,
 * and `onClose` hears with whom it closed: null signed out, or the account and the chat server's
 * account for it, with its handle or none picked yet, or null if the server didn't give it.
 */
export function SignInSheet({
  onClose,
}: {
  onClose: (signedIn: { account: Account; me: Me | null } | null) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [sheet, setSheet] = useState<Sheet>({ step: 'loading' })
  const [doings] = useState(() => signInSheet(loadAccount, setSheet, meOf))
  const [inApp] = useState(() => inAppBrowser(navigator.userAgent))
  const [name, setName] = useState('')
  const done = sheet.step === 'done' ? sheet : null
  const picking = sheet.step === 'handle'
  // No cleanup for the dialog: taking it out of the page closes it.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    heading.current?.focus({ preventScroll: true })
    doings.open()
    return doings.stop
  }, [doings])
  useEffect(() => {
    if (done) dialog.current?.close()
  }, [done])
  useEffect(() => {
    if (picking) heading.current?.focus({ preventScroll: true })
  }, [picking])

  const ready = sheet.step === 'ready' && !sheet.busy
  const failure = sheet.step === 'ready' ? sheet.failure : null
  const line =
    sheet.step === 'failed'
      ? sheet.refusal
        ? refusalLine(sheet.refusal, WORDS.handleWait)
        : WORDS.signInFailed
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
      onClose={(event) =>
        event.target === event.currentTarget && onClose(done ?? doings.signedIn())
      }
    >
      {sheet.step === 'handle' ? (
        <>
          <h3 ref={heading} id="ab-chat-signin-title" tabIndex={-1}>
            {WORDS.pickHandle}
          </h3>
          <HandleStep refusal={sheet.refusal} busy={sheet.busy} onPick={doings.pick} />
        </>
      ) : (
        /* Enter in the dev sign-in's name presses Continue, as a form's first button. */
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
              <button
                type="submit"
                className="ab-btn ab-btn-ink"
                aria-disabled={!ready || undefined}
              >
                {WORDS.google}
              </button>
            )}
            <button type="button" className="ab-btn" onClick={() => dialog.current?.close()}>
              {WORDS.cancel}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
