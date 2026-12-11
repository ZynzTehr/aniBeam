import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { composer, COUNT_FROM, lengthOf, MOST, sends, type Posting } from './composer.ts'
import { useFit } from './fit.ts'
import { refusalLine, WORDS } from './words.ts'

/** The most lines the text box grows to before it scrolls. */
const LINES = 4

/**
 * The composer at the scene's foot (the plan's PR 4, item 3, and fixed choice 20), for the room
 * `name`, sending with `send` (the session's): a text box in 16px text, so an iPhone doesn't zoom,
 * which grows to a few lines as the text does (the browser floor has no field-sizing), and Post.
 * Enter posts, Shift and Enter makes a new line, and an input method's Enter picks its word
 * (composer.ts's sends). It counts as the server does, in code points, with no maxlength, and shows
 * the count from 450 (D18). Over its foot, a line says Sending until the answer, then why it didn't
 * post, in words, the text kept, or that it may not have posted after 10 s with no answer, or, once
 * chat renewed an ended sign-in, that it can be sent once more. A limit's wait counts down on
 * screen, heard once as it starts. While the socket is `out`, as Reconnecting shows, the text box
 * and Post wait, the text kept (spec section 3I): read-only and aria-disabled, not disabled, so
 * focus stays in the text box.
 */
export function Composer({
  name,
  send,
  out,
}: {
  name: string
  send: Parameters<typeof composer>[0]
  out: boolean
}) {
  const [posting, setPosting] = useState<Posting>({
    text: '',
    spoiler: false,
    sending: false,
    said: null,
    wait: 0,
    out: false,
  })
  const [doings] = useState(() => composer(send, setPosting))
  useEffect(() => doings.stop, [doings])
  useLayoutEffect(() => doings.out(out), [doings, out])
  const { text, spoiler, sending, said, wait, out: held } = posting

  // The text box's height: its one line while empty, however long the hint, else its text's, up
  // to LINES lines.
  const box = useRef<HTMLTextAreaElement>(null)
  // The iPhone fit (fit.ts): while the text box has focus, the card follows the visual viewport,
  // which an iPhone's keyboard shrinks; as the box loses focus, or goes with it, the card takes the
  // window's height again.
  const fit = useFit()
  useLayoutEffect(() => {
    const field = box.current
    if (!field) return
    field.style.height = ''
    if (!text) return
    const line = parseFloat(getComputedStyle(field).lineHeight)
    const extra = field.offsetHeight - field.clientHeight
    field.style.height = `${Math.min(field.scrollHeight, line * LINES) + extra}px`
  }, [text])

  const count = lengthOf(text)
  const waiting = sending || held || wait > 0 || count === 0 || count > MOST
  const paused = sending || held
  return (
    <form
      className="ab-chat-composer"
      onSubmit={(event) => {
        event.preventDefault()
        doings.post()
      }}
    >
      <p className="ab-chat-said" role="status">
        {sending ? (
          WORDS.sending
        ) : said?.error === 'no-answer' ? (
          WORDS.noAnswer
        ) : said && wait > 0 ? (
          <>
            <span className="sr-only">{refusalLine(said, WORDS.postWait)}</span>
            <span aria-hidden="true">{WORDS.postWait(wait)}</span>
          </>
        ) : said ? (
          refusalLine(said, WORDS.postWait)
        ) : (
          ''
        )}
      </p>
      <label className="sr-only" htmlFor="ab-chat-say">
        {WORDS.message}
      </label>
      <textarea
        ref={box}
        id="ab-chat-say"
        rows={1}
        value={text}
        placeholder={spoiler ? WORDS.spoilerAbout(name) : WORDS.sayAbout(name)}
        data-spoiler={spoiler || undefined}
        enterKeyHint="send"
        readOnly={paused}
        aria-disabled={held || undefined}
        aria-describedby={count >= COUNT_FROM ? 'ab-chat-count' : undefined}
        onChange={(event) => doings.type(event.target.value)}
        {...fit}
        onKeyDown={(event) => {
          const { key, shiftKey, keyCode, nativeEvent } = event
          if (!sends({ key, shiftKey, keyCode, isComposing: nativeEvent.isComposing })) return
          event.preventDefault()
          doings.post()
        }}
      />
      {count >= COUNT_FROM && (
        <span id="ab-chat-count" className="ab-chat-count" data-over={count > MOST || undefined}>
          {WORDS.count(count)}
        </span>
      )}
      {/* Spoiler toggle (user pick 2026-12-10: inline beside Post on wide/landscape and keyboard-up,
          and up in the foot bar beside Sign out on narrow portrait at rest). Keeps focus in the
          text box on tap (WebKit bug 229895), just like Post. */}
      <button
        type="button"
        className="ab-chat-spoiler-toggle"
        aria-pressed={spoiler}
        aria-disabled={paused || undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => doings.spoiler(!spoiler)}
      >
        <span className="ab-chat-spoiler-chip">
          <span className="ab-chat-spoiler-dot" aria-hidden="true" />
          {WORDS.spoiler}
        </span>
      </button>
      {/* A press on Post leaves focus in the text box: Safari focuses no button it taps, so the box
          lost focus and the keyboard closed after every post (WebKit bug 229895). Tab still
          reaches Post, and Enter or Space on it posts. */}
      <button
        type="submit"
        className="ab-chat-post"
        aria-disabled={waiting || undefined}
        onMouseDown={(event) => event.preventDefault()}
      >
        {WORDS.post}
      </button>
    </form>
  )
}
