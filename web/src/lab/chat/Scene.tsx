import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { cssVars } from '../../components/cssVars.ts'
import { titleOf } from '../../features/anime/format.ts'
import { MessageList } from './MessageList.tsx'
import { Picker } from './Picker.tsx'
import { airedOf, pickerOf, roomName, typedIn, type Message, type Room } from './rooms.ts'
import { SETTINGS } from './popup.ts'
import { Sheet, type Step } from './Sheet.tsx'
import { OFF, SHEET, sessionOf, TYPED, UNLOADED, type State } from './states.ts'
import type { Options } from './switches.ts'
import type { LabTitle } from './titles.ts'
import { LAB, WORDS } from './words.ts'

/**
 * A page turn to play: its count, which restarts it, which way it turns, and whether it sweeps the
 * whole scene (from the details, D11 C) or the room alone (between rooms).
 */
export type Turn = { count: number; back: boolean; whole?: boolean }

// The text box's lines at most, before it scrolls.
const LINES = 4

// The seconds a state counts down from: the made-up minute of waking up, and a rate limit's wait.
const COUNTS: Partial<Record<State, number>> = { waking: 60, 'rate-limited': 4 }

/**
 * The chat scene, the card's second face (DESIGN.md's "Chat home"): a bar with Details and the
 * title, the episode picker (D8), the room's messages as their own scroller, and at the foot who
 * is posting and the composer. It takes the details' place in the real card (see ChatCard), and
 * takes focus on its heading as it opens (fixed choice 10), never in the text box, which on an
 * iPhone would bring up the keyboard by surprise. Between rooms the page turns: the diagonal sweep
 * in the title's color (ab-lab-turn), none under reduced motion.
 *
 * Each state (states.ts) keeps the scene's frame where it is: a line about the room shows inside
 * the room's box, over its foot, and the foot keeps its height whether it holds the composer or
 * a button, so switching states moves nothing.
 */
export function Scene({
  title,
  options,
  room,
  messages,
  turn,
  handle,
  heard,
  composer,
  onPick,
  onPost,
  onDetails,
  onState,
  onSignedIn,
}: {
  title: LabTitle
  options: Options
  room: Room | null
  messages: Message[]
  turn: Turn | null
  /** Your handle, while signed in. */
  handle: string
  /** What the announcer said last (fixed choice 19). */
  heard: string
  composer?: Ref<HTMLFormElement>
  onPick: (room: Room) => void
  onPost: (text: string) => void
  onDetails: () => void
  onState: (state: State) => void
  onSignedIn: (handle: string) => void
}) {
  const { state } = options
  // Once the scene is in the card (ChatCard puts its place there as the card opens).
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const kind = pickerOf(title, options.d8)
  const aired = airedOf(title)
  const name = room === null ? null : roomName(room, options)
  const session = sessionOf(state)

  // The sign-in sheet: open from the start in its states, or from "Sign in to post".
  const [sheet, setSheet] = useState<{ for: State; step: Step | null }>(() => ({
    for: state,
    step: SHEET[state] ?? null,
  }))
  const step = sheet.for === state ? sheet.step : (SHEET[state] ?? null)
  // The real Google popup, when it is switched on and set up (D2 A): it follows D6 A, the sheet
  // first, whatever D6 says.
  const real = options.popup === 'google' ? SETTINGS : null
  const openSheet = () =>
    setSheet({
      for: state,
      step: real || options.d6 === 'a' ? 'start' : options.d6 === 'b' ? 'handle' : 'redirect',
    })
  const signInButton = useRef<HTMLButtonElement>(null)
  const who = useRef<HTMLParagraphElement>(null)

  // A state's countdown, a second at a time: waking up ends at 0, and a rate limit's line goes. It
  // starts full however the state came, from a link, a pick with no scene open, or a switch here.
  const [tick, setTick] = useState<{ for: State; left: number }>(() => ({
    for: state,
    left: COUNTS[state] ?? 0,
  }))
  const left = tick.for === state ? tick.left : (COUNTS[state] ?? 0)
  useEffect(() => {
    const from = COUNTS[state]
    if (from === undefined) return
    const timer = window.setInterval(
      () =>
        setTick((now) => ({
          for: state,
          left: Math.max(0, (now.for === state ? now.left : from) - 1),
        })),
      1000,
    )
    return () => clearInterval(timer)
  }, [state])
  useEffect(() => {
    if (state === 'waking' && left === 0) onState('ready')
  }, [state, left, onState])

  // The 500 emoji state's button, which types 480 of them in the text box, so it shows its count.
  const [filled, setFilled] = useState<State | null>(null)

  // The band over the room's foot, while its messages show.
  const band =
    state === 'reconnecting'
      ? WORDS.reconnecting
      : state === 'rate-limited' && left > 0
        ? WORDS.rateLimited(left)
        : state === 'blocked-word'
          ? WORDS.blockedWord
          : state === 'no-answer'
            ? WORDS.noAnswer
            : null

  return (
    <section className="ab-lab-scene" aria-labelledby="ab-lab-scene-title" data-lab-state={state}>
      <div className="ab-lab-scene-bar">
        <button type="button" className="ab-lab-chip" onClick={onDetails}>
          <span aria-hidden="true">←</span>
          {WORDS.details}
        </button>
        <h2 ref={heading} id="ab-lab-scene-title" className="ab-lab-scene-title" tabIndex={-1}>
          <small>{WORDS.sceneLabel}</small> {titleOf(title)}
        </h2>
      </div>
      {kind !== 'none' && (
        <Picker kind={kind} aired={aired} room={room} options={options} onPick={onPick} />
      )}
      <div className="ab-lab-room">
        {name === null ? (
          <p className="ab-lab-pick-first">
            {options.w1 === 'b'
              ? 'Which episode are you on? Each room stays spoiler-free past it.'
              : 'Pick the episode you just watched. Each room talks only up to its episode.'}
          </p>
        ) : UNLOADED.includes(state) || messages.length === 0 ? (
          <div key={state} className="ab-lab-room-line">
            <p>
              {state === 'loading'
                ? WORDS.loading
                : state === 'waking'
                  ? WORDS.waking
                  : state === 'unreachable'
                    ? WORDS.unreachable
                    : state === 'offline'
                      ? WORDS.offline
                      : WORDS.empty(name)}
            </p>
            {state === 'waking' && (
              <>
                <p className="ab-lab-count">{left} s</p>
                <button type="button" className="ab-lab-chip" onClick={() => onState('ready')}>
                  {LAB.skip}
                </button>
              </>
            )}
            {(state === 'offline' || state === 'unreachable') && (
              <button type="button" className="ab-lab-chip" onClick={() => onState('ready')}>
                {WORDS.tryAgain}
              </button>
            )}
          </div>
        ) : (
          <MessageList
            key={`${String(room)}:${state}`}
            messages={messages}
            label={WORDS.messagesIn(name)}
            cover={options.d11cover}
            banded={band !== null || (state === 'emoji' && filled !== state)}
            reportOpen={
              state === 'report' ? (messages.findLast(({ own }) => !own)?.id ?? null) : null
            }
          />
        )}
        {band && name !== null && (
          <p key={state} className="ab-lab-band" role="status">
            {state === 'rate-limited' ? (
              // Heard once, as the limit starts: the seconds tick on screen alone, so a refusal is
              // one announcement, not one a second (fixed choice 19).
              <>
                <span className="sr-only">{WORDS.rateLimited(COUNTS[state] ?? 0)}</span>
                <span aria-hidden="true">{band}</span>
              </>
            ) : (
              band
            )}
          </p>
        )}
        {state === 'emoji' && name !== null && filled !== state && (
          <p className="ab-lab-band">
            <button type="button" className="ab-lab-chip" onClick={() => setFilled(state)}>
              {LAB.typeEmoji}
            </button>
          </p>
        )}
        {state === 'announcer' && name !== null && (
          <p className="ab-lab-heard" aria-hidden="true">
            <small>{LAB.heard}</small> {heard || '…'}
          </p>
        )}
        {turn && !turn.whole && <PageTurn turn={turn} options={options} />}
      </div>
      {turn?.whole && <PageTurn turn={turn} options={options} />}
      {name !== null && (
        <>
          <p ref={who} id="ab-lab-who" className="ab-lab-who" tabIndex={-1}>
            {session === 'out'
              ? WORDS.guest
              : session === 'ended'
                ? WORDS.ended
                : WORDS.signedIn(handle)}
          </p>
          {session === 'in' ? (
            <Composer
              form={composer}
              hint={options.w2 === 'b' ? WORDS.message : `Say something about ${name}`}
              typed={filled === state ? typedIn(state) : ''}
              off={OFF.includes(state)}
              waiting={band !== null && state === 'rate-limited'}
              onPost={onPost}
            />
          ) : (
            <div className="ab-lab-composer">
              {session === 'banned' ? (
                <p className="ab-lab-banned">{WORDS.banned}</p>
              ) : (
                <button
                  ref={signInButton}
                  type="button"
                  className="ab-btn ab-btn-ink ab-lab-wide"
                  onClick={openSheet}
                >
                  {session === 'ended' ? WORDS.signInAgain : WORDS.signIn}
                </button>
              )}
            </div>
          )}
        </>
      )}
      <p className="sr-only" aria-live="polite">
        {heard}
      </p>
      {step && (
        <Sheet
          key={`${state}:${step}`}
          step={step}
          typed={TYPED[state]}
          options={options}
          real={real}
          onClose={() => {
            setSheet({ for: state, step: null })
            signInButton.current?.focus({ preventScroll: true })
          }}
          onSignedIn={(picked) => {
            setSheet({ for: state, step: null })
            onSignedIn(picked)
            // Once signed in, on the line that says so, never in the text box (fixed choice 39).
            requestAnimationFrame(() => who.current?.focus({ preventScroll: true }))
          }}
        />
      )}
    </section>
  )
}

/** The page turn: look B's diagonal sweep from the Phase 2 home screens, made again (lab.css). */
function PageTurn({ turn, options }: { turn: Turn; options: Options }) {
  return (
    <div
      key={turn.count}
      className="ab-lab-turn"
      data-back={turn.back ? '' : undefined}
      style={cssVars({ '--ab-lab-turn-s': `${options.d11speed}s` })}
      aria-hidden="true"
    />
  )
}

/**
 * The composer at the scene's foot: a text box that grows to a few lines as the text does (the
 * browser floor has no field-sizing), in 16px text so an iPhone doesn't zoom, and Post. Enter
 * posts; Shift and Enter starts a new line. It counts as the server does, in code points, so 500
 * emoji fit, and shows the count from 450 (D18). It is off until chat is connected, and Post waits
 * out a rate limit.
 */
function Composer({
  form,
  hint,
  typed,
  off,
  waiting,
  onPost,
}: {
  form?: Ref<HTMLFormElement>
  hint: string
  /** What the lab typed in the text box, to show its count. */
  typed: string
  off: boolean
  waiting: boolean
  onPost: (text: string) => void
}) {
  const [text, setText] = useState(typed)
  // What the lab types goes in place of yours.
  const [typedNow, setTypedNow] = useState(typed)
  if (typedNow !== typed) {
    setTypedNow(typed)
    setText(typed)
  }
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const field = box.current
    if (!field) return
    field.style.height = ''
    // Empty, it keeps its one line, however long the hint.
    if (!text) return
    const line = parseFloat(getComputedStyle(field).lineHeight)
    const extra = field.offsetHeight - field.clientHeight
    field.style.height = `${Math.min(field.scrollHeight, line * LINES) + extra}px`
  }, [text])
  const count = [...text].length
  const over = count > 500
  const post = () => {
    if (!text.trim() || off || waiting || over) return
    onPost(text.trim())
    setText('')
  }
  return (
    <form
      ref={form}
      className="ab-lab-composer"
      onSubmit={(event) => {
        event.preventDefault()
        post()
      }}
    >
      <label className="sr-only" htmlFor="ab-lab-say">
        {WORDS.message}
      </label>
      <textarea
        ref={box}
        id="ab-lab-say"
        rows={1}
        value={text}
        placeholder={hint}
        enterKeyHint="send"
        disabled={off}
        aria-describedby={count >= 450 ? 'ab-lab-count' : undefined}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          post()
        }}
      />
      {count >= 450 && (
        <span id="ab-lab-count" className={over ? 'ab-lab-chars ab-lab-bad' : 'ab-lab-chars'}>
          {WORDS.count(count)}
        </span>
      )}
      <button type="submit" className="ab-btn ab-btn-ink" disabled={off || waiting || over}>
        {WORDS.post}
      </button>
    </form>
  )
}
