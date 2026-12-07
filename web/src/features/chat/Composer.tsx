import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { composer, COUNT_FROM, lengthOf, MOST, sends, type Posting } from './composer.ts'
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
 * post, in words, the text kept, or that it may not have posted after 10 s with no answer. A
 * limit's wait counts down on screen, heard once as it starts.
 */
export function Composer({ name, send }: { name: string; send: Parameters<typeof composer>[0] }) {
  const [posting, setPosting] = useState<Posting>({
    text: '',
    sending: false,
    said: null,
    wait: 0,
  })
  const [doings] = useState(() => composer(send, setPosting))
  useEffect(() => doings.stop, [doings])
  const { text, sending, said, wait } = posting

  // The text box's height: its one line while empty, however long the hint, else its text's, up
  // to LINES lines.
  const box = useRef<HTMLTextAreaElement>(null)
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
  const waiting = sending || wait > 0 || count === 0 || count > MOST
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
        placeholder={WORDS.sayAbout(name)}
        enterKeyHint="send"
        readOnly={sending}
        aria-describedby={count >= COUNT_FROM ? 'ab-chat-count' : undefined}
        onChange={(event) => doings.type(event.target.value)}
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
      <button type="submit" className="ab-chat-post" aria-disabled={waiting || undefined}>
        {WORDS.post}
      </button>
    </form>
  )
}
