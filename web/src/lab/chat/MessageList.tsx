import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { timeOf, type Message } from './rooms.ts'
import { WORDS } from './words.ts'

// The keys that move focus inside the list (fixed choice 38).
const KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']

// The newest messages a room shows at first, and how many more each "Show earlier messages"
// brings (D18).
const PAGE = 50

// "Show earlier messages", an item of the list's own at its top.
const EARLIER = 'earlier'

/**
 * A room's messages, oldest first, in a list that is its own scroller (the plan's fixed choice
 * 38): one Tab stop, whatever the room holds. Up and Down move focus from message to message, Home
 * and End to the oldest and the newest shown, Page Up and Page Down by a screen. Only the focused
 * message is a Tab stop, with its own buttons (Report, and Show on a spoiler) right after it: the
 * list itself is the stop until one is focused, and every other message's buttons wait out of the
 * Tab order. So from the picker to the composer there are the same stops in a room of 3 as in a
 * room of 200. New messages add no stop and move no focus; the list follows them down only while
 * it is at its foot. A message is one item, heard as its handle, its time and its words, or as a
 * spoiler, whose words are not on the page until Show (fixed choice 18).
 */
export function MessageList({
  messages,
  label,
  cover,
  banded = false,
  reportOpen = null,
}: {
  messages: Message[]
  label: string
  /** How a spoiler shows until Show is pressed (D11): a screentone cover, or a plain bar. */
  cover: 'cover' | 'bar'
  /** Whether a line stands over the list's foot, so its newest message keeps clear of it. */
  banded?: boolean
  /** A message whose report reasons show from the start (the Report state). */
  reportOpen?: string | null
}) {
  const list = useRef<HTMLOListElement>(null)
  // How many of the newest messages show, and whether older ones wait behind "Show earlier".
  const [count, setCount] = useState(PAGE)
  const shownMessages = messages.slice(-count)
  const earlier = messages.length > shownMessages.length
  const ids = [...(earlier ? [EARLIER] : []), ...shownMessages.map(({ id }) => id)]
  // The item the keyboard is on: the list's one Tab stop once there is one.
  const [active, setActive] = useState<string | null>(null)
  const shown = active !== null && ids.includes(active) ? active : null
  const tab = (id: string) => (shown === id ? 0 : -1)

  // The spoilers shown, the message whose report reasons show, and the ones reported.
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set())
  const [reporting, setReporting] = useState<string | null>(reportOpen)
  const [reported, setReported] = useState<ReadonlySet<string>>(new Set())

  // At the foot as it opens, and kept there as messages come, unless scrolled up to read.
  const atFoot = useRef(true)
  useLayoutEffect(() => {
    const scroller = list.current
    if (scroller && atFoot.current) scroller.scrollTop = scroller.scrollHeight
  }, [messages.length])

  // And at the foot as the list grows shorter, as when an iPhone's keyboard comes up.
  useLayoutEffect(() => {
    const scroller = list.current
    if (!scroller) return
    const resized = new ResizeObserver(() => {
      if (atFoot.current) scroller.scrollTop = scroller.scrollHeight
    })
    resized.observe(scroller)
    return () => resized.disconnect()
  }, [])

  // Earlier messages come in above, the reader's place kept: the list scrolls down by what came.
  const before = useRef<number | null>(null)
  useLayoutEffect(() => {
    const scroller = list.current
    if (!scroller || before.current === null) return
    scroller.scrollTop += scroller.scrollHeight - before.current
    before.current = null
  }, [count])
  const showEarlier = () => {
    const scroller = list.current
    if (!scroller) return
    before.current = scroller.scrollHeight
    setCount((now) => now + PAGE)
    // The last of them: "Show earlier messages" goes, and its button with it, so focus moves to the
    // newest of those that came, just above where the reader was, never to the page.
    if (count + PAGE >= messages.length) {
      const came = messages[messages.length - shownMessages.length - 1]
      requestAnimationFrame(() => {
        const item = came && itemOf(came.id)
        if (item) focusItem(item)
        else scroller.focus({ preventScroll: true })
      })
    }
  }

  const items = () => [...(list.current?.querySelectorAll<HTMLElement>(':scope > li') ?? [])]
  const itemOf = (id: string) => items().find((item) => item.dataset.id === id)

  // Focus on an item, put into view inside the list alone, which holds its messages' offsets (it
  // is positioned): the card around it never scrolls.
  const focusItem = (item: HTMLElement) => {
    const scroller = list.current
    item.focus({ preventScroll: true })
    if (!scroller) return
    const top = item.offsetTop
    if (top < scroller.scrollTop) scroller.scrollTop = top
    else if (top + item.offsetHeight > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = top + item.offsetHeight - scroller.clientHeight
  }

  const move = (event: KeyboardEvent<HTMLOListElement>) => {
    const scroller = list.current
    if (!scroller || !KEYS.includes(event.key)) return
    const all = items()
    if (all.length === 0) return
    const at = all.findIndex((item) => item.contains(document.activeElement))
    const last = all.length - 1
    let to: number
    if (event.key === 'Home') to = 0
    else if (event.key === 'End') to = last
    else if (at < 0) to = last
    else if (event.key === 'ArrowDown') to = at + 1
    else if (event.key === 'ArrowUp') to = at - 1
    else {
      // A screen's worth of messages, at least one.
      const down = event.key === 'PageDown'
      const from = all[at].offsetTop
      const reach = down ? from + scroller.clientHeight : from - scroller.clientHeight
      to = down
        ? all.findIndex((item) => item.offsetTop >= reach)
        : all.findLastIndex((item) => item.offsetTop <= reach)
      if (to < 0) to = down ? last : 0
      if (to === at) to = down ? at + 1 : at - 1
    }
    event.preventDefault()
    focusItem(all[Math.max(0, Math.min(last, to))])
  }

  // Show: the spoiler's words, focus kept on its message, as the button it was on goes.
  const reveal = (id: string) => {
    setRevealed((now) => new Set(now).add(id))
    requestAnimationFrame(() => itemOf(id)?.focus({ preventScroll: true }))
  }

  // Report: its reasons under the message, focus on the first; a reason or Cancel puts focus back
  // on the message.
  const startReport = (id: string) => {
    setReporting(id)
    requestAnimationFrame(() => itemOf(id)?.querySelector<HTMLElement>('[data-reason]')?.focus())
  }
  const endReport = (id: string, reason: string | null) => {
    setReporting(null)
    if (reason) setReported((now) => new Set(now).add(id))
    itemOf(id)?.focus({ preventScroll: true })
  }

  return (
    <ol
      ref={list}
      className="ab-lab-list"
      data-banded={banded ? '' : undefined}
      aria-label={label}
      tabIndex={shown === null ? 0 : -1}
      onKeyDown={move}
      onScroll={(event) => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        atFoot.current = scrollHeight - scrollTop - clientHeight < 24
      }}
    >
      {earlier && (
        <li
          className="ab-lab-msg ab-lab-earlier"
          data-id={EARLIER}
          tabIndex={tab(EARLIER)}
          onFocus={() => setActive(EARLIER)}
        >
          <button
            type="button"
            className="ab-lab-chip"
            tabIndex={tab(EARLIER)}
            onClick={showEarlier}
          >
            {WORDS.earlier}
          </button>
        </li>
      )}
      {shownMessages.map(({ id, handle, text, minutes, own, spoiler, hidden }) => {
        // A spoiler until Show: heard as one line, "aki posted a spoiler", and its time.
        const covered = spoiler && !revealed.has(id)
        return (
          <li
            key={id}
            className="ab-lab-msg"
            data-id={id}
            data-own={own ? '' : undefined}
            tabIndex={tab(id)}
            onFocus={() => setActive(id)}
          >
            {hidden ? (
              <p className="ab-lab-msg-hidden">{WORDS.hidden}</p>
            ) : (
              <>
                <p className="ab-lab-msg-head">
                  {covered && (
                    <span className="sr-only">
                      {WORDS.spoilerPosted(handle, timeOf(minutes).heard)}
                    </span>
                  )}
                  <b aria-hidden={covered || undefined}>{handle}</b>{' '}
                  <Time minutes={minutes} hidden={covered} />
                  {!own && (
                    <button
                      type="button"
                      className="ab-lab-msg-report"
                      tabIndex={tab(id)}
                      aria-expanded={reporting === id}
                      onClick={() => (reporting === id ? endReport(id, null) : startReport(id))}
                    >
                      {WORDS.report}
                    </button>
                  )}
                </p>
                {covered ? (
                  cover === 'cover' ? (
                    <button
                      type="button"
                      className="ab-lab-cover"
                      tabIndex={tab(id)}
                      onClick={() => reveal(id)}
                    >
                      {WORDS.spoilerCover}
                    </button>
                  ) : (
                    <p className="ab-lab-spoiler-bar">
                      <span aria-hidden="true">{WORDS.spoilerBar}</span>
                      <button
                        type="button"
                        className="ab-lab-msg-report"
                        tabIndex={tab(id)}
                        aria-label={WORDS.showSpoiler}
                        onClick={() => reveal(id)}
                      >
                        {WORDS.show}
                      </button>
                    </p>
                  )
                ) : (
                  <p className="ab-lab-msg-text" dir="auto">
                    {spoiler && <small className="ab-lab-tag">{WORDS.spoilerBar}</small>}
                    {text}
                  </p>
                )}
                {reporting === id && (
                  <div className="ab-lab-reasons" role="group" aria-label={WORDS.reportFor}>
                    <span aria-hidden="true">{WORDS.reportFor}</span>
                    {Object.entries(WORDS.reasons).map(([reason, name]) => (
                      <button
                        key={reason}
                        type="button"
                        className="ab-lab-msg-report"
                        data-reason={reason}
                        tabIndex={tab(id)}
                        onClick={() => endReport(id, reason)}
                      >
                        {name}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="ab-lab-msg-report"
                      tabIndex={tab(id)}
                      onClick={() => endReport(id, null)}
                    >
                      {WORDS.cancel}
                    </button>
                  </div>
                )}
                {reported.has(id) && <p className="ab-lab-reported">{WORDS.reported}</p>}
              </>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/**
 * A message's time as D18 writes it, and, for screen readers in its place, the full date and time;
 * or none of it heard, where the message's own line says it.
 */
function Time({ minutes, hidden = false }: { minutes: number; hidden?: boolean }) {
  const { shown, heard, iso } = timeOf(minutes)
  return (
    <time dateTime={iso} aria-hidden={hidden || undefined}>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{heard}</span>
    </time>
  )
}
