// A room's history, read over plain HTTP from the chat server (the Phase 7 plan's PR 2, item 4),
// and kept in chat's own small store, here, in the chat's file: never in TanStack's cache, which
// the app saves in the visitor's browser for a day or more (fixed choice 13), so other people's
// messages never land on this device. The server answers GET /rooms/<key>/messages with the newest
// 50, newest first, and nextBefore, the id to ask ?before= for the 50 older than them
// (server/src/routes/history.ts). Readers need no sign-in. From the plan's PR 3, a room's new
// messages come live too, over the scene's socket (session.ts), and join its history here, each
// once, in id order.
import { WORDS } from './words.ts'

/** A message as the chat server sends it, or replaced in place once hidden after reports. */
export type Message = {
  id: number
  roomKey: string
  handle: string
  body: string
  spoiler: boolean
  createdAt: string
  hidden?: true
}

/** Seconds without an answer before the room says the chat may be waking up (a free host sleeps). */
export const WAKING_MS = 3_000
/** And before it stops waiting, and says the chat can't be reached: Render's wake is about 25 s. */
export const GIVE_UP_MS = 75_000
/** How long a room opened with the socket connected waits for its join before asking anyway. */
export const JOIN_MS = 1_000

/**
 * Why a room shows no messages, or no more: no answer (the chat's host down, or asleep past
 * GIVE_UP_MS, or the network), the visitor offline, or the server's refusal, by its code
 * (shared/src/errors.ts), which words.ts's REFUSALS puts in words.
 */
export type Failure =
  { kind: 'unreachable' } | { kind: 'offline' } | { kind: 'refused'; code: string }

/** A room as the scene shows it. */
export type RoomState = {
  /** The first page: on its way, on its way for over WAKING_MS, failed, or here. */
  phase: 'loading' | 'waking' | 'failed' | 'ready'
  /** Its messages, oldest first, each id once. */
  messages: Message[]
  /** The id to ask ?before= for the page older than these, or null with none older. */
  nextBefore: number | null
  /** An older page: on its way, or failed. */
  earlier: 'idle' | 'loading' | 'failed'
  failure: Failure | null
}

/**
 * `older` and `newer`, two lists oldest first, as one, oldest first, with each id once: a message
 * in both, as where pages meet, or where a page and a live message do (from PR 3), counts once.
 */
export function merge(older: Message[], newer: Message[]): Message[] {
  const merged: Message[] = []
  let a = 0
  let b = 0
  while (a < older.length || b < newer.length) {
    const left = older[a]
    const right = newer[b]
    if (!right || (left && left.id < right.id)) merged.push(older[a++])
    else if (!left || left.id > right.id) merged.push(newer[b++])
    else {
      merged.push(newer[b++])
      a++
    }
  }
  return merged
}

/**
 * `value` as a message, if it is one: an answer of the wrong shape is a failure, not a crash, and a
 * live message of the wrong shape is dropped (session.ts).
 */
export const isMessage = (value: unknown): value is Message => {
  const m = value as Message
  return (
    typeof m === 'object' &&
    m !== null &&
    Number.isSafeInteger(m.id) &&
    typeof m.roomKey === 'string' &&
    typeof m.handle === 'string' &&
    typeof m.body === 'string' &&
    typeof m.spoiler === 'boolean' &&
    typeof m.createdAt === 'string'
  )
}

/**
 * Asks `address` for the room `key`'s newest page, or with `before` the page older than that id:
 * its messages oldest first and its nextBefore, or why there are none. `signal` stops the wait.
 */
export async function askPage(
  address: string,
  key: string,
  before: number | null,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<{ messages: Message[]; nextBefore: number | null } | Failure> {
  let answer: Response
  try {
    answer = await fetcher(
      `${address}/rooms/${key}/messages${before === null ? '' : `?before=${before}`}`,
      { signal },
    )
  } catch {
    return { kind: navigator.onLine === false ? 'offline' : 'unreachable' }
  }
  const body: unknown = await answer.json().catch(() => null)
  const { messages, nextBefore, error } = (body ?? {}) as Record<string, unknown>
  if (
    answer.ok &&
    Array.isArray(messages) &&
    messages.every(isMessage) &&
    (nextBefore === null || Number.isSafeInteger(nextBefore))
  )
    return { messages: messages.toReversed(), nextBefore: nextBefore as number | null }
  // A 429 is the history's limit for an address, which a whole classroom shares, and a 500 the
  // server's own trouble: either passes with time, as no answer at all does. Any other refusal
  // says why in its code.
  if (answer.status === 429 || answer.status >= 500) return { kind: 'unreachable' }
  return { kind: 'refused', code: typeof error === 'string' ? error : 'server-error' }
}

/**
 * A room's store: asks for its newest page at once, and for each older page as `earlier()` is
 * called, merging them by id, and tells `changed` each time its state does. While the first page
 * is out, it says the chat may be waking after WAKING_MS, and gives up after GIVE_UP_MS; `retry()`
 * asks again after a failure. `live()` adds a message as it comes over the socket, and `joined()`
 * hears that the room's join was answered (session.ts). `stop()` ends it, as the room closes: an
 * answer still out is dropped.
 *
 * A page asked for before the join's answer may miss a message sent between the server reading
 * the page and the socket joining: it came to the room before the socket was in it. So once the
 * newest page asked for before a join has come, the store asks for the newest page again, and
 * merges it by id with what it has, live messages and all, each once. A page asked for after the
 * join's answer misses nothing, and needs no second asking: so a room opened with the socket
 * connected (`joining`), whose join is answered in a moment, waits for it to ask, or for JOIN_MS,
 * as when the socket drops meanwhile. One request then does where two would, against the history's
 * limit for an address, which a classroom shares (server/src/moderation/rest-limits.ts). And a room
 * opened with the socket out asks at once, so history shows meanwhile. The same happens on each new
 * connection, as the socket joins the room again after a drop: what came while it was out comes
 * with that page (fixed choice 15). If more than a page came, the page's oldest is newer than the
 * newest any page had before, and those between are in no page the room has: then what shows
 * below the page goes, and Show earlier messages asks for the page older than it, as for a room
 * just opened, which brings them, each once (the plan's PR 3 risks).
 *
 * A message hidden after reports is left out of history (server/src/routes/history.ts), so one
 * shown here and hidden while the socket was out is not in that page. So a message shown inside
 * the page's reach, from its oldest up, or every one with no page older than it, that the page
 * lacks is taken out, unless it came live while the page was on its way, after the server read it.
 */
export function roomStore(
  address: string,
  key: string,
  changed: (state: RoomState) => void,
  fetcher: typeof fetch = fetch,
  joining = false,
) {
  let state: RoomState = {
    phase: 'loading',
    messages: [],
    nextBefore: null,
    earlier: 'idle',
    failure: null,
  }
  const set = (next: Partial<RoomState>) => {
    state = { ...state, ...next }
    changed(state)
  }
  const stopped = new AbortController()
  // Whether a join was answered after the newest page was asked for: the page may miss what came
  // between, so it is asked for again once it is here.
  let behind = false
  // How many times the newest page has been asked for again, and the ids come live since the
  // last: only the last asked counts, as it misses nothing an earlier one has.
  let catchUps = 0
  let cameLive = new Set<number>()
  // Ids hidden after reports while this room was open: never brought back by live or in-flight
  // pages, and pruned cleanly on catch-up once the server omits them.
  const hiddenIds = new Set<number>()
  const visible = (list: Message[]) => list.filter(({ id }) => !hiddenIds.has(id))
  // The newest id the newest pages have had: the room shows every message up to it.
  let top = -Infinity
  // The wait before asking again for a newest page that failed, and how many failed in a row.
  let again: ReturnType<typeof setTimeout> | undefined
  let failures = 0

  // Asks for the newest page again, and merges it by id with what is shown, less what the page
  // lacks within its reach (see above). A failure leaves what is shown, and the live messages still
  // come, but what came while the socket was out comes with that page alone: so it is asked for
  // again after 2, 4, 8, 16, then every 30 s, as the session tries its socket (session.ts), until
  // it comes.
  const catchUp = async () => {
    clearTimeout(again)
    behind = false
    const asked = ++catchUps
    const since = (cameLive = new Set())
    const page = await askPage(address, key, null, stopped.signal, fetcher)
    if (stopped.signal.aborted || asked !== catchUps) return
    if ('kind' in page) {
      again = setTimeout(catchUp, Math.min(2_000 * 2 ** failures++, 30_000))
      return
    }
    failures = 0
    const incoming = visible(page.messages)
    const from = page.nextBefore === null ? -Infinity : (page.messages[0]?.id ?? -Infinity)
    const gap = from > top
    top = page.messages.at(-1)?.id ?? top
    const kept = new Set(incoming.map(({ id }) => id))
    const shown = state.messages.filter(
      ({ id }) => !hiddenIds.has(id) && ((id < from && !gap) || kept.has(id) || since.has(id)),
    )
    set({
      messages: merge(shown, incoming),
      nextBefore: gap ? page.nextBefore : state.nextBefore,
    })
  }

  const first = async () => {
    behind = false
    const asking = new AbortController()
    const stop = () => asking.abort()
    stopped.signal.addEventListener('abort', stop)
    const waking = setTimeout(
      () => state.phase === 'loading' && set({ phase: 'waking' }),
      WAKING_MS,
    )
    const givingUp = setTimeout(stop, GIVE_UP_MS)
    const page = await askPage(address, key, null, asking.signal, fetcher)
    clearTimeout(waking)
    clearTimeout(givingUp)
    stopped.signal.removeEventListener('abort', stop)
    if (stopped.signal.aborted) return
    if ('kind' in page) set({ phase: 'failed', failure: page })
    else {
      top = page.messages.at(-1)?.id ?? top
      set({
        phase: 'ready',
        messages: merge(state.messages, visible(page.messages)),
        nextBefore: page.nextBefore,
        failure: null,
      })
      if (behind) void catchUp()
    }
  }

  // Asks again for the first page, after a failure.
  const retry = () => {
    if (state.phase !== 'failed') return
    set({ phase: 'loading', failure: null })
    void first()
  }

  // The wait for the join, with the socket connected as the room opens (see above), and the first
  // page asked for as it ends.
  const ask = () => {
    clearTimeout(waiting)
    waiting = undefined
    void first()
  }
  let waiting = joining ? setTimeout(ask, JOIN_MS) : undefined

  // Hears that the room's join was answered: the newest page is asked for, or asked for again if
  // need be. A first page that failed is asked for again then, as chat can be reached again: asked
  // for after the join, it misses nothing.
  const joined = () => {
    if (stopped.signal.aborted) return
    if (waiting !== undefined) return ask()
    behind = true
    if (state.phase === 'ready') void catchUp()
    else retry()
  }

  if (!joining) void first()
  return {
    /** Asks again for the first page, after a failure: Try again. */
    retry,
    /**
     * Asks for the page older than those shown, once, while there is one. Its answer is dropped
     * if a gap opened meanwhile (see above): it is from below the gap.
     */
    async earlier() {
      const before = state.nextBefore
      if (before === null || state.earlier === 'loading') return
      set({ earlier: 'loading' })
      const page = await askPage(address, key, before, stopped.signal, fetcher)
      if (stopped.signal.aborted) return
      if (state.nextBefore !== before) set({ earlier: 'idle' })
      else if ('kind' in page) set({ earlier: 'failed', failure: page })
      else
        set({
          earlier: 'idle',
          messages: merge(visible(page.messages), state.messages),
          nextBefore: page.nextBefore,
          failure: null,
        })
    },
    /**
     * Adds `message`, come live, in id order, once: a message shown already, from a page or come
     * live before, is not added again. Says whether it was added where it shows: not while the
     * first page has failed, as the room shows its failure then, so a screen reader hears none
     * (RoomHistory). It shows with the page, asked for again.
     */
    live(message: Message) {
      if (message.roomKey !== key || stopped.signal.aborted || hiddenIds.has(message.id))
        return false
      cameLive.add(message.id)
      const messages = merge(state.messages, [message])
      if (messages.length === state.messages.length) return false
      set({ messages })
      return state.phase !== 'failed'
    },
    /**
     * Replaces message `id` in place with an empty hidden tombstone once reports hide it, and
     * records the id so neither live events nor in-flight history pages bring its words back.
     */
    hide(id: number) {
      if (stopped.signal.aborted) return
      hiddenIds.add(id)
      cameLive.delete(id)
      if (!state.messages.some((message) => message.id === id && !message.hidden)) return
      set({
        messages: state.messages.map((message) =>
          message.id === id ? { ...message, body: '', spoiler: false, hidden: true } : message,
        ),
      })
    },
    /** Hears that the room's join was answered (see above). */
    joined,
    /** Ends the store: an answer still out is dropped, and nothing more is asked. */
    stop() {
      stopped.abort()
      clearTimeout(again)
      clearTimeout(waiting)
    },
  }
}

// How a message's time shows: its date, with its year once it is another year's; and as heard.
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const DAY_AND_YEAR = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const FULL = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' })

/**
 * A message's time, written at `createdAt`, as the plan's D18 writes it: "now", "2 min", "3 h",
 * then its date, with its year once it is another year's; and the full date and time, which a
 * screen reader hears in its place. A clock a little behind the server's says now.
 */
export function timeOf(createdAt: string, now = Date.now()) {
  const at = new Date(createdAt)
  const minutes = Math.max(0, Math.floor((now - at.getTime()) / 60_000))
  const shown =
    minutes < 1
      ? WORDS.now
      : minutes < 60
        ? WORDS.minutes(minutes)
        : minutes < 24 * 60
          ? WORDS.hours(Math.floor(minutes / 60))
          : (at.getFullYear() === new Date(now).getFullYear() ? DAY : DAY_AND_YEAR).format(at)
  return { shown, heard: FULL.format(at) }
}
