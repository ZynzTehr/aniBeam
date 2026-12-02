import { useEffect, useRef, useState } from 'react'
import { followKeyboardAtFoot } from './fit.ts'
import { loadSignIn, type Settings } from './popup.ts'
import { requestsSoFar, useRequests } from './sandbox.ts'
import type { Options } from './switches.ts'
import { LAB, WORDS } from './words.ts'

/** Where the sheet is: its first step (D6 A), a redirect's (D6 C), or the handle picker. */
export type Step = 'start' | 'redirect' | 'handle'

// The handle rule, as the server has it (server/src/routes/me.ts's HANDLE), and the made-up
// handles taken already and words chat refuses, for the lab's handle picker.
const HANDLE = /^[A-Za-z0-9_]{3,20}$/
const TAKEN = ['aki', 'rei', 'mio', 'sora', 'kaito', 'yuna', 'haru', 'nao', 'riku', 'emi']
const BLOCKED = ['badword']

/** What the lab's handle picker says of a handle: nothing when it can be saved. */
function handleProblem(handle: string) {
  if (!HANDLE.test(handle)) return WORDS.handleChars
  if (TAKEN.includes(handle.toLowerCase())) return WORDS.handleTaken
  if (
    handle
      .toLowerCase()
      .split(/[_\d]+/)
      .some((part) => BLOCKED.includes(part))
  )
    return WORDS.handleBlocked
  return null
}

/**
 * The sign-in sheet (fixed choice 39): a <dialog> of its own inside the card, opened with
 * showModal() as the trailer's is. Esc closes it and not the card, and closing it puts focus back
 * where `onClose` says. Its first step says what is kept and offers Google (D6 A); D6 B starts at
 * the handle, as its one tap opened Google's popup already; D6 C says where a redirect would go.
 * The handle picker is its second step. The lab's sign-in is made up and reaches no one, unless the
 * real popup is switched on (D2 A, see `real`).
 */
export function Sheet({
  step: first,
  typed = '',
  options,
  real = null,
  onClose,
  onSignedIn,
}: {
  step: Step
  /** What the handle picker starts with typed in it, and so says of it. */
  typed?: string
  options: Options
  /**
   * The real Google popup's settings, when it is switched on: then the first step loads Firebase
   * as the sheet opens, never before (popup.ts), and offers "Try Google sign-in".
   */
  real?: Settings | null
  onClose: () => void
  onSignedIn: (handle: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  // Once the scene is in the card (ChatCard puts its place there as the card opens). Taken out of
  // the page and put back, as React's development checks do with the card's places, a dialog stays
  // open but no longer modal, so it closes without a close event as it goes, and opens again.
  useEffect(() => {
    const sheet = dialog.current
    if (!sheet) return
    if (!sheet.open) sheet.showModal()
    return () => sheet.removeAttribute('open')
  }, [])
  const [step, setStep] = useState(first)
  // On an iPhone, the keyboard comes up over the sheet's foot as the handle field takes focus: the
  // sheet keeps to the part of the screen it leaves, Save and the hint with it.
  useEffect(() => {
    const sheet = dialog.current
    if (!sheet || step !== 'handle') return
    return followKeyboardAtFoot(
      sheet,
      (target) => target instanceof HTMLElement && target.id === 'ab-lab-handle',
    )
  }, [step])
  const [handle, setHandle] = useState(typed)
  const [problem, setProblem] = useState(() => (typed ? handleProblem(typed) : null))
  const field = useRef<HTMLInputElement>(null)
  // On to the handle, with focus on its heading: never in the text box, which on an iPhone would
  // bring up the keyboard by surprise (fixed choice 10).
  const heading = useRef<HTMLHeadingElement>(null)
  const toHandle = () => {
    setStep('handle')
    requestAnimationFrame(() => heading.current?.focus())
  }
  // The real popup: Firebase loads as the sheet opens, and starts, so a tap opens Google's window
  // at once (D6 A). Again after a failed load, on Try again.
  const [signIn, setSignIn] = useState<{
    auth: Awaited<ReturnType<Awaited<ReturnType<typeof loadSignIn>>['prepare']>>
    tryPopup: Awaited<ReturnType<typeof loadSignIn>>['tryPopup']
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [said, setSaid] = useState<string | null>(null)
  // What has gone to Google or Firebase since the sheet opened, from the lab's own counter, so the
  // ready line says what happened on this device rather than what a computer would do.
  const [openedAt] = useState(requestsSoFar)
  const sent = useRequests() - openedAt
  useEffect(() => {
    if (!real || step !== 'start') return
    let live = true
    loadSignIn()
      .then(async ({ prepare, tryPopup }) => ({ auth: await prepare(real), tryPopup }))
      .then(
        (ready) => live && setSignIn(ready),
        () => live && setFailed(true),
      )
    return () => {
      live = false
    }
  }, [real, step, tries])
  // Only whether Google said yes: what it sent back is never read.
  const tryGoogle = () => {
    if (!signIn) return
    setSaid(null)
    signIn.tryPopup(signIn.auth).then(
      () => setSaid(LAB.keptNothing),
      (error: unknown) =>
        setSaid(
          LAB.popupFailed(
            typeof error === 'object' && error && 'code' in error ? String(error.code) : 'unknown',
          ),
        ),
    )
  }

  const save = () => {
    const found = handleProblem(handle)
    setProblem(found)
    if (found) field.current?.focus()
    else onSignedIn(handle)
  }

  return (
    <dialog
      ref={dialog}
      className="ab-lab-signin"
      aria-labelledby="ab-lab-signin-title"
      onClose={(event) => event.target === event.currentTarget && onClose()}
    >
      {step === 'handle' ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          <h3 ref={heading} id="ab-lab-signin-title" tabIndex={-1}>
            {WORDS.handleTitle}
          </h3>
          {options.d6 === 'b' && first === 'handle' && !typed && (
            <p className="ab-lab-made-up">{LAB.popupDone}</p>
          )}
          <p>{WORDS.handleLine}</p>
          <label className="ab-lab-handle" htmlFor="ab-lab-handle">
            {WORDS.handleLabel}
          </label>
          <input
            ref={field}
            id="ab-lab-handle"
            value={handle}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="ab-lab-handle-hint"
            aria-invalid={problem ? true : undefined}
            onChange={(event) => {
              setHandle(event.target.value)
              setProblem(null)
            }}
          />
          <p
            id="ab-lab-handle-hint"
            className={problem ? 'ab-lab-hint ab-lab-bad' : 'ab-lab-hint'}
            aria-live="polite"
          >
            {problem ?? WORDS.handleHint}
          </p>
          <div className="ab-lab-signin-actions">
            <button type="submit" className="ab-btn ab-btn-ink">
              {WORDS.handleSave}
            </button>
            <button type="button" className="ab-btn" onClick={() => dialog.current?.close()}>
              {WORDS.cancel}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <h3 id="ab-lab-signin-title">{WORDS.sheetTitle}</h3>
          <p>{WORDS.sheetLine}</p>
          {real ? (
            <p className="ab-lab-made-up" role="status">
              {failed ? WORDS.signInFailed : (said ?? (signIn ? LAB.ready(sent) : WORDS.preparing))}
            </p>
          ) : (
            <p className="ab-lab-made-up">{step === 'redirect' ? LAB.redirect : LAB.madeUp}</p>
          )}
          <div className="ab-lab-signin-actions">
            {!real ? (
              <button type="button" className="ab-btn ab-btn-ink" onClick={toHandle}>
                {WORDS.google}
              </button>
            ) : failed ? (
              <button
                type="button"
                className="ab-btn ab-btn-ink"
                onClick={() => {
                  setFailed(false)
                  setTries((count) => count + 1)
                }}
              >
                {WORDS.tryAgain}
              </button>
            ) : (
              <button
                type="button"
                className="ab-btn ab-btn-ink"
                disabled={!signIn}
                onClick={tryGoogle}
              >
                {LAB.tryGoogle}
              </button>
            )}
            <button type="button" className="ab-btn" onClick={() => dialog.current?.close()}>
              {WORDS.cancel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  )
}
