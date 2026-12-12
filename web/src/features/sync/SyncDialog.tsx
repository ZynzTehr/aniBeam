// Handle-free Google sign-in modal for Phase 8 cross-device My List sync.
// Receives loadAccount from the lazy sync module so ListPage never references Firebase directly,
// and prepares the provider on mount so pressing "Continue with Google" opens the popup
// synchronously inside the user's tap gesture (required by Safari and PR #66 ad-blocker checks).
// Tailwind never reads this folder (see styles/index.css), so a word such as slashed-zero here
// adds nothing to the site's stylesheet: privacy.test.ts keeps it as a canary.
import { useEffect, useRef, useState } from 'react'
import { nextLine } from '../list/said.ts'
import type { Account, Failure } from '../signin/account.ts'

const DEV_SIGN_IN = import.meta.env.DEV && import.meta.env.MODE !== 'firebase'

const IN_APP_BROWSER =
  /\b(FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|Snapchat|musical_ly|BytedanceWebview|TikTok|LinkedInApp|Pinterest|KAKAOTALK)\b|\bLine\/|; wv\)/

const SIGN_IN_ERRORS: Record<Exclude<Failure, 'dev-name'>, string> = {
  blocked:
    'Your browser or an ad blocker stopped Google’s window. Allow pop-ups or pause your ad blocker for this site, then try again.',
  blocker:
    'An ad blocker or browser extension stopped Google’s sign-in window. Pause it for this site or try another browser, then try again.',
  closed: 'Google’s window closed before you signed in. Try again when you’re ready.',
  offline: 'Sign-in needs a connection. Check yours and try again.',
  unreachable:
    'Couldn’t reach Google sign-in. Check your connection or pause your ad blocker for this site, then try again.',
  'in-app': 'Google sign-in doesn’t work inside some apps. Open this page in Safari or Chrome.',
  other: 'Sign-in didn’t work. Try again.',
}

const DEV_NAME_ERROR = 'Type a name of 1 to 20 letters, digits, or _.'

export function SyncDialog({
  loadAccount,
  onComplete,
  onClose,
}: {
  loadAccount: () => Promise<Account>
  onComplete: (account: Account) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const pressedAround = useRef(false)
  const submittingRef = useRef(false)
  const mountedRef = useRef(true)
  const onCompleteRef = useRef(onComplete)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCompleteRef.current = onComplete
    onCloseRef.current = onClose
  })
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const [inApp] = useState(() =>
    typeof navigator === 'undefined' ? false : IN_APP_BROWSER.test(navigator.userAgent),
  )
  const [account, setAccount] = useState<Account | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [devName, setDevName] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const el = dialogRef.current
    if (el && !el.open) el.showModal()
    headingRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    let active = true
    void loadAccount().then(
      (acc) => {
        if (!active || !mountedRef.current) return
        if (acc.signedIn) {
          onCompleteRef.current(acc)
          return
        }
        setAccount(acc)
      },
      () => {
        if (active && mountedRef.current) setLoadFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [attempt, loadAccount])

  const submit = () => {
    if (!account || submittingRef.current) return
    submittingRef.current = true
    setBusy(true)
    // Call account.signIn synchronously inside the click/submit event for Safari popup compatibility.
    void account.signIn(DEV_SIGN_IN ? devName : undefined).then(
      (failure) => {
        submittingRef.current = false
        if (!mountedRef.current) return
        if (failure === null) {
          onCompleteRef.current(account)
          return
        }
        setBusy(false)
        const msg = failure === 'dev-name' ? DEV_NAME_ERROR : SIGN_IN_ERRORS[failure]
        setError((before) => nextLine(before || (inApp ? SIGN_IN_ERRORS['in-app'] : ''), msg))
      },
      () => {
        submittingRef.current = false
        if (!mountedRef.current) return
        setBusy(false)
        setError((before) =>
          nextLine(before || (inApp ? SIGN_IN_ERRORS['in-app'] : ''), SIGN_IN_ERRORS.other),
        )
      },
    )
  }

  const statusLine = loadFailed
    ? 'Sign-in couldn’t load. Check your connection and try again.'
    : error || (inApp ? SIGN_IN_ERRORS['in-app'] : '')

  return (
    <dialog
      ref={dialogRef}
      className="ab-sync-dialog"
      aria-labelledby="ab-sync-dialog-title"
      aria-describedby="ab-sync-dialog-desc"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onCloseRef.current()
      }}
      onClose={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current()
      }}
      onPointerDown={(event) => {
        pressedAround.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedAround.current && event.detail <= 1) {
          onCloseRef.current()
        }
      }}
    >
      <form
        className="ab-sync-dialog-body"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <h2 id="ab-sync-dialog-title" ref={headingRef} tabIndex={-1}>
          Sync My List
        </h2>
        <p id="ab-sync-dialog-desc">
          Sign in with Google to keep your Saved, Want to try, and Favorites synced across your
          phone and computer. AniBeam keeps your list under your Google ID, never your email.
        </p>

        {DEV_SIGN_IN && (
          <label className="ab-sync-dev">
            Dev sign-in name
            <input
              value={devName}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={statusLine ? 'ab-sync-dialog-status' : undefined}
              onChange={(event) => {
                setDevName(event.target.value)
                if (error) setError('')
              }}
            />
          </label>
        )}

        <p id="ab-sync-dialog-status" className="ab-sync-error" role="status">
          {statusLine}
        </p>

        <div className="ab-sync-dialog-actions">
          {loadFailed ? (
            <button
              type="button"
              className="ab-btn ab-btn-ink"
              onClick={() => {
                setLoadFailed(false)
                setError('')
                setAttempt((n) => n + 1)
              }}
            >
              Try again
            </button>
          ) : (
            <button
              type="submit"
              className="ab-btn ab-btn-ink"
              aria-disabled={!account || busy || undefined}
            >
              {!account ? 'Getting sign-in ready…' : busy ? 'Signing in…' : 'Continue with Google'}
            </button>
          )}
          <button type="button" className="ab-btn" onClick={() => onCloseRef.current()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  )
}
