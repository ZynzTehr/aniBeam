import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { chatAddress } from '../../lib/chat.ts'
import { roomStore, timeOf, type Failure, type Message, type RoomState } from './history.ts'
import { REFUSALS, WORDS } from './words.ts'

/**
 * A room: its history, read as it opens (history.ts), shown as the room's list, which is its own
 * scroller; or, while there is none to show, the room's line. While the first page is on its way,
 * the list's place holds rows the height of a message, with a line that says so (spec §3I: never a
 * spinner alone), and the line says the chat may be waking after 3 s; it says the chat can't be
 * reached, with Try again, after 75 s or a failure. An empty room says so, with the way to post
 * first, which takes focus to Sign in to post (`onFirst`). The room's box keeps its size through
 * every state, so nothing outside it moves as history comes.
 */
export function RoomHistory({
  roomKey,
  name,
  onFirst,
}: {
  /** The room's key, as the chat server takes it: anime:154587:ep:5. */
  roomKey: string
  /** The room's name: General, or Episode 5. */
  name: string
  onFirst: () => void
}) {
  const [state, setState] = useState<RoomState | null>(null)
  const store = useRef<ReturnType<typeof roomStore>>(null)
  useEffect(() => {
    const room = roomStore(chatAddress ?? '', roomKey, setState)
    store.current = room
    return () => room.stop()
  }, [roomKey])
  if (!state || state.phase === 'loading' || state.phase === 'waking')
    return (
      <>
        <ol className="ab-chat-list ab-chat-skeleton" aria-hidden="true">
          {[0, 1, 2, 3].map((row) => (
            <li key={row} />
          ))}
        </ol>
        <div className="ab-chat-line">
          <p role="status">{state?.phase === 'waking' ? WORDS.waking : WORDS.loading}</p>
        </div>
      </>
    )
  if (state.phase === 'failed')
    return (
      <div className="ab-chat-line">
        <p role="status">{lineOf(state.failure)}</p>
        <button type="button" className="ab-chat-chip" onClick={() => store.current?.retry()}>
          {WORDS.tryAgain}
        </button>
      </div>
    )
  if (state.messages.length === 0)
    return (
      <div className="ab-chat-line">
        <p role="status">{WORDS.empty(name)}</p>
        <button type="button" className="ab-chat-chip" onClick={onFirst}>
          {WORDS.first}
        </button>
      </div>
    )
  return <MessageList name={name} state={state} onEarlier={() => void store.current?.earlier()} />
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
 * stop, whatever the room holds. A short room's messages sit at its foot, over the composer's
 * place, with the space above them (chat.css: the first item's top margin, so a long room still
 * scrolls up to its oldest). It opens at its foot, the newest, and stays there as the list grows
 * shorter (as when an iPhone's keyboard comes up), unless scrolled up to read. "Show earlier
 * messages", at its top while older ones wait, brings 50 more above, keeping the reader's place.
 */
function MessageList({
  name,
  state,
  onEarlier,
}: {
  name: string
  state: RoomState
  onEarlier: () => void
}) {
  const list = useRef<HTMLOListElement>(null)
  const { messages, nextBefore, earlier } = state

  // At the foot as it opens, and as the list grows shorter, unless scrolled up to read.
  const atFoot = useRef(true)
  useLayoutEffect(() => {
    const scroller = list.current
    if (!scroller) return
    scroller.scrollTop = scroller.scrollHeight
    const resized = new ResizeObserver(() => {
      if (atFoot.current) scroller.scrollTop = scroller.scrollHeight
    })
    resized.observe(scroller)
    return () => resized.disconnect()
  }, [])

  // Earlier messages come in above, the reader's place kept: the list scrolls down by what came.
  const before = useRef<{ height: number; oldest: number } | null>(null)
  useLayoutEffect(() => {
    const scroller = list.current
    const was = before.current
    if (!scroller || !was || messages[0]?.id === was.oldest) return
    scroller.scrollTop += scroller.scrollHeight - was.height
    before.current = null
  }, [messages])
  const showEarlier = () => {
    const scroller = list.current
    if (scroller) before.current = { height: scroller.scrollHeight, oldest: messages[0].id }
    onEarlier()
  }

  // The times are as of when the room opened (PR 3 brings them up to date as messages come).
  const [now] = useState(Date.now)
  return (
    <ol
      ref={list}
      className="ab-chat-list"
      tabIndex={0}
      aria-label={WORDS.messagesIn(name)}
      onScroll={(event) => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        atFoot.current = scrollHeight - scrollTop - clientHeight < 24
      }}
    >
      {nextBefore !== null && (
        <li className="ab-chat-earlier">
          <button
            type="button"
            className="ab-chat-chip"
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
        />
      ))}
    </ol>
  )
}

/**
 * A message, as a manga panel (the user's pick, 2026-12-05): inked, with its sender and time on a
 * name tag across its top edge, which a second message in a row from the same sender goes without,
 * but for screen readers, which hear each as one item: its sender, its time and its words. A
 * spoiler's words are not on the page at all (fixed choice 18): it shows as Spoiler, and is heard
 * as "aki posted a spoiler" and its time, until PR 5 adds its cover and Show.
 */
function Panel({ message, same, now }: { message: Message; same: boolean; now: number }) {
  const { handle, body, spoiler, createdAt } = message
  const { shown, heard } = timeOf(createdAt, now)
  return (
    <li className="ab-chat-msg" data-same={same || undefined}>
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
