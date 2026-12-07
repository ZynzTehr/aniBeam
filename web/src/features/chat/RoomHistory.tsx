import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { chatServer } from './address.ts'
import { roomStore, timeOf, type Failure, type Message, type RoomState } from './history.ts'
import type { ChatSession } from './session.ts'
import { REFUSALS, WORDS } from './words.ts'

// The keys that move focus inside the room's list (the plan's fixed choice 38).
const KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']

// "Show earlier messages", an item of the list's own at its top, among the messages' ids.
const EARLIER = 'earlier'

// New messages that come within this long of the one before are heard together, as how many.
const SEVERAL_MS = 3_000

/**
 * A room: its history, read as it opens (history.ts), and its new messages as they come over the
 * scene's socket (`session`), each once, in id order, shown as the room's list, which is its own
 * scroller; or, while there is none to show, the room's line. Each new message is heard, politely,
 * through the scene's announcer (`onHeard`, fixed choice 19): one as its sender and its words, a
 * spoiler as its sender alone, and several within 3 s of each other as how many. While the first
 * page is on its way, the list's place holds rows the height of a message, with a line that says
 * so (spec §3I: never a spinner alone), and the line says the chat may be waking after 3 s; it says
 * the chat can't be reached, with Try again, after 75 s or a failure. An empty room says so, with
 * the way to post first, which takes focus to Sign in to post (`onFirst`). The room's box keeps its
 * size through every state, so nothing outside it moves as history comes. Try again, pressed while
 * it has focus, hands focus on as it goes, as the site's RetryButton does, never to the page, which
 * would lose a keyboard user's place: to the line while history is asked for again, then to Try
 * again if that fails too, or to the list, or the empty room's line, as history comes. Focus moved
 * elsewhere meanwhile stays where it went.
 */
export function RoomHistory({
  roomKey,
  name,
  session,
  onFirst,
  onHeard,
}: {
  /** The room's key, as the chat server takes it: anime:154587:ep:5. */
  roomKey: string
  /** The room's name: General, or Episode 5. */
  name: string
  session: ChatSession
  onFirst: () => void
  /** Puts words in the scene's announcer, or takes them out with ''. */
  onHeard: (words: string) => void
}) {
  const [state, setState] = useState<RoomState | null>(null)
  const store = useRef<ReturnType<typeof roomStore>>(null)
  // Where focus goes next while Try again hands it on: the part of the room that takes it.
  const spot = useRef<HTMLElement>(null)
  const toSpot = useCallback((part: HTMLElement | null) => {
    spot.current = part
  }, [])
  const handing = useRef(false)
  useEffect(() => {
    // With the socket connected, the room's history waits for its join (history.ts).
    const room = roomStore(chatServer, roomKey, setState, undefined, session.connected())
    store.current = room
    // How many new messages have come, each within SEVERAL_MS of the one before, and when the last.
    let count = 0
    let last = -Infinity
    const off = session.listen(roomKey, {
      message(message) {
        if (!room.live(message)) return
        const now = Date.now()
        count = now - last < SEVERAL_MS ? count + 1 : 1
        last = now
        onHeard(
          count > 1
            ? WORDS.newMessages(count)
            : message.spoiler
              ? WORDS.heardSpoiler(message.handle)
              : WORDS.heard(message.handle, message.body),
        )
      },
      // A first page that failed is asked for again as the join is answered (history.ts), and
      // Try again goes: if it had focus, it hands focus on, as when pressed.
      joined() {
        if (spot.current === document.activeElement) handing.current = true
        room.joined()
      },
    })
    return () => {
      off()
      room.stop()
      onHeard('')
    }
  }, [roomKey, session, onHeard])
  const phase = state?.phase
  useLayoutEffect(() => {
    if (!handing.current) return
    if (document.activeElement === document.body) spot.current?.focus({ preventScroll: true })
    if (phase === 'ready') handing.current = false
  }, [phase])
  if (!state || state.phase === 'loading' || state.phase === 'waking')
    return (
      <>
        <ol className="ab-chat-list ab-chat-skeleton" aria-hidden="true">
          {[0, 1, 2, 3].map((row) => (
            <li key={row} />
          ))}
        </ol>
        <div className="ab-chat-line">
          <p ref={toSpot} role="status" tabIndex={-1}>
            {state?.phase === 'waking' ? WORDS.waking : WORDS.loading}
          </p>
        </div>
      </>
    )
  if (state.phase === 'failed')
    return (
      <div className="ab-chat-line">
        <p role="status">{lineOf(state.failure)}</p>
        <button
          ref={toSpot}
          type="button"
          className="ab-chat-chip"
          onClick={(event) => {
            handing.current = event.currentTarget === document.activeElement
            store.current?.retry()
          }}
        >
          {WORDS.tryAgain}
        </button>
      </div>
    )
  if (state.messages.length === 0)
    return (
      <div className="ab-chat-line">
        <p ref={toSpot} role="status" tabIndex={-1}>
          {WORDS.empty(name)}
        </p>
        <button type="button" className="ab-chat-chip" onClick={onFirst}>
          {WORDS.first}
        </button>
      </div>
    )
  return (
    <MessageList
      name={name}
      state={state}
      onSpot={toSpot}
      onEarlier={() => void store.current?.earlier()}
    />
  )
}

/** What a failure says: the chat out of reach, the visitor offline, or a refusal in its words. */
const lineOf = (failure: Failure | null) =>
  failure?.kind === 'offline'
    ? WORDS.offline
    : failure?.kind === 'refused'
      ? (REFUSALS[failure.code as keyof typeof REFUSALS] ?? WORDS.unreachable)
      : WORDS.unreachable

/**
 * The room's messages, oldest first, at the foot of the list, which is its own scroller, one Tab
 * stop, whatever the room holds (the plan's fixed choice 38): the list itself until the keyboard
 * is on a message, then that message, with its own buttons right after it, every other's out of
 * the Tab order. Up and Down move from message to message, Home to the oldest shown and End to
 * the newest (the user's mapping, 2026-12-02), Page Up and Page Down by a screen; so from the
 * picker to the composer the stops are the same in a room of 3 as in one of 200. A short room's
 * messages sit at its foot, over the composer's place, with the space above them (chat.css: the
 * first item's top margin, so a long room still scrolls up to its oldest). It opens at its foot,
 * the newest, and stays there as the list grows shorter (as when an iPhone's keyboard comes up),
 * unless scrolled up to read. "Show earlier messages", at its top while older ones wait, brings 50
 * more above, keeping the reader's place. New messages come in at its foot: at the foot, the list
 * follows them down; scrolled up, nothing moves, and "3 new messages" over the foot takes the
 * reader down to them. That button is out of the Tab order, so that new messages add no Tab stop
 * (fixed choice 38): the keyboard's End goes to the newest, and the announcer says they came.
 */
function MessageList({
  name,
  state,
  onSpot,
  onEarlier,
}: {
  name: string
  state: RoomState
  /** Given the list, where focus goes as Try again hands it on (see RoomHistory). */
  onSpot: (list: HTMLElement) => void
  onEarlier: () => void
}) {
  const list = useRef<HTMLOListElement>(null)
  const { messages, nextBefore, earlier } = state
  // The newest message's id, and the newest the reader has been at the foot for: those after it
  // came while the reader was scrolled up.
  const newest = messages.at(-1)?.id ?? 0
  const [seen, setSeen] = useState(newest)
  const unseen = messages.length - 1 - messages.findLastIndex(({ id }) => id <= seen)

  // At the foot as it opens, and as the list grows shorter, unless scrolled up to read. And the list
  // is where Try again hands focus once history has come (see RoomHistory).
  const atFoot = useRef(true)
  useLayoutEffect(() => {
    const scroller = list.current
    if (!scroller) return
    onSpot(scroller)
    scroller.scrollTop = scroller.scrollHeight
    const resized = new ResizeObserver(() => {
      if (atFoot.current) scroller.scrollTop = scroller.scrollHeight
    })
    resized.observe(scroller)
    return () => resized.disconnect()
  }, [onSpot])

  // As newer messages come: at the foot, the list follows them down, before the browser draws;
  // scrolled up, nothing moves. And the times are as of their coming.
  const [now, setNow] = useState(Date.now)
  useLayoutEffect(() => {
    const scroller = list.current
    if (!scroller || newest <= seen) return
    setNow(Date.now())
    if (!atFoot.current) return
    scroller.scrollTop = scroller.scrollHeight
    setSeen(newest)
  }, [newest, seen])

  // The item the keyboard is on, by its id: the list's one Tab stop once there is one.
  const [active, setActive] = useState<string | null>(null)
  const ids = [...(nextBefore === null ? [] : [EARLIER]), ...messages.map(({ id }) => `${id}`)]
  const on = active !== null && ids.includes(active) ? active : null
  const tab = (id: string) => (on === id ? 0 : -1)
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>(':scope > li') ?? [])]

  // Focus on an item, brought into view inside the list alone, which its items' offsets are of
  // (chat.css positions it): the card around it never scrolls.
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
    const panels = all.filter((item) => item.dataset.id !== EARLIER)
    if (panels.length === 0) return
    const at = all.findIndex((item) => item.contains(document.activeElement))
    const last = all.length - 1
    let to: number
    if (event.key === 'Home') to = all.indexOf(panels[0])
    else if (event.key === 'End' || at < 0) to = last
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

  // Earlier messages come in above, the reader's place kept: the list scrolls down by what came.
  // Once the last of them has come, "Show earlier messages" goes, and if it had focus, focus goes
  // to the newest of those that came, just above where the reader was, never to the page.
  const before = useRef<{ height: number; oldest: number; focused: boolean } | null>(null)
  useLayoutEffect(() => {
    const scroller = list.current
    const was = before.current
    if (!scroller || !was || messages[0]?.id === was.oldest) return
    scroller.scrollTop += scroller.scrollHeight - was.height
    before.current = null
    if (!was.focused || nextBefore !== null) return
    const came = messages[messages.findIndex(({ id }) => id === was.oldest) - 1]
    const item = items().find((each) => each.dataset.id === `${came?.id}`)
    if (item) focusItem(item)
  }, [messages, nextBefore])
  const showEarlier = () => {
    const scroller = list.current
    if (scroller)
      before.current = {
        height: scroller.scrollHeight,
        oldest: messages[0].id,
        focused: on === EARLIER,
      }
    onEarlier()
  }

  // "3 new messages": down to the foot, where the newest are. If it had focus, as a screen reader
  // can give it, focus goes to the newest message, never to the page, as the button goes.
  const toFoot = (event: MouseEvent<HTMLButtonElement>) => {
    const scroller = list.current
    if (!scroller) return
    const focused = event.currentTarget === document.activeElement
    scroller.scrollTop = scroller.scrollHeight
    atFoot.current = true
    setSeen(newest)
    const last = items().at(-1)
    if (focused && last) focusItem(last)
  }

  return (
    <>
      <ol
        ref={list}
        className="ab-chat-list"
        tabIndex={on === null ? 0 : -1}
        aria-label={WORDS.messagesIn(name)}
        onKeyDown={move}
        onScroll={(event) => {
          const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
          atFoot.current = scrollHeight - scrollTop - clientHeight < 24
          if (atFoot.current && newest > seen) setSeen(newest)
        }}
      >
        {nextBefore !== null && (
          <li
            className="ab-chat-earlier"
            data-id={EARLIER}
            tabIndex={tab(EARLIER)}
            onFocus={() => setActive(EARLIER)}
          >
            <button
              type="button"
              className="ab-chat-chip"
              tabIndex={tab(EARLIER)}
              aria-disabled={earlier === 'loading' || undefined}
              onClick={() => earlier !== 'loading' && showEarlier()}
            >
              {earlier === 'loading' ? WORDS.loading : WORDS.earlier}
            </button>
            {earlier === 'failed' && <p role="status">{lineOf(state.failure)}</p>}
          </li>
        )}
        {messages.map((message, i) => (
          <Panel
            key={message.id}
            message={message}
            same={messages[i - 1]?.handle === message.handle}
            now={now}
            tab={tab(`${message.id}`)}
            onFocus={() => setActive(`${message.id}`)}
          />
        ))}
      </ol>
      {unseen > 0 && (
        <button type="button" className="ab-chat-chip ab-chat-new" tabIndex={-1} onClick={toFoot}>
          <span aria-hidden="true">↓</span>
          {WORDS.newMessages(unseen)}
        </button>
      )}
    </>
  )
}

/**
 * A message, as a manga panel (the user's pick, 2026-12-05): inked, with its sender and time on a
 * name tag across its top edge, which a second message in a row from the same sender goes without,
 * but for screen readers, which hear each as one item: its sender, its time and its words. A
 * spoiler's words are not on the page at all (fixed choice 18): it shows as Spoiler, and is heard
 * as "aki posted a spoiler" and its time, until PR 5 adds its cover and Show.
 */
function Panel({
  message,
  same,
  now,
  tab,
  onFocus,
}: {
  message: Message
  same: boolean
  now: number
  /** 0 for the message the keyboard is on, the list's one Tab stop, else -1. */
  tab: number
  onFocus: () => void
}) {
  const { id, handle, body, spoiler, createdAt } = message
  const { shown, heard } = timeOf(createdAt, now)
  return (
    <li
      className="ab-chat-msg"
      data-id={id}
      data-same={same || undefined}
      tabIndex={tab}
      onFocus={onFocus}
    >
      <p className="ab-chat-tag">
        {spoiler && <span className="sr-only">{WORDS.spoilerPosted(handle, heard)}</span>}
        <b aria-hidden={spoiler || undefined}>{handle}</b>{' '}
        <time dateTime={createdAt} aria-hidden={spoiler || undefined}>
          <span aria-hidden="true">{shown}</span>
          <span className="sr-only">{heard}</span>
        </time>
      </p>
      {spoiler ? (
        <p className="ab-chat-spoiler" aria-hidden="true">
          {WORDS.spoiler}
        </p>
      ) : (
        <p className="ab-chat-text" dir="auto">
          {body}
        </p>
      )}
    </li>
  )
}
