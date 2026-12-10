// A chat scene's session (the Phase 7 plan's PR 3, items 1 to 3): one socket to the chat server
// while the scene shows, and the one room it is in. The socket comes from `open`, passed in, so
// that unit tests drive the session with a fake one (session.test.ts), and chat's scene with
// socket.io-client's (see ChatScene). It imports nothing of the browser's, nor socket.io-client.
// A room's part of the scene listens for its room's new messages, and for its join's answer, after
// which its history may need asking again (see history.ts's roomStore).
//
// A socket may be in 5 rooms at most (server/src/sockets/rooms.ts), so room switches wait their
// turn (fixed choice 14): one join at a time, the newest room asked for wins, and the room before
// is left only once the new one's join is answered, as the server's demo page does. So a reader
// is never out of every room while switching, and the socket is never in more than 2, however
// fast the presses come.
//
// And it expects the socket to stop (fixed choice 16). socket.io-client connects again by itself
// after a network or transport drop, but not when the server ends the socket (io server
// disconnect), nor when the server refuses it as it connects (connect_error): then the session
// does. Ended by the server, it connects again at once. Refused bad-token, it asks for a fresh
// token once, then connects signed out. Refused for any other reason (server-error,
// too-many-connections), it tries again after 2, 4, 8, 16, then every 30 s, and says so, with a
// way to try at once (reconnect(), which the scene calls for Try again, and as the tab comes back
// to the front). Out for over 1 s once it had connected, it says Reconnecting. Each new connection
// joins the room again, and its listeners hear the answer, so the room asks for its newest page
// again then, after the join, never before (fixed choice 15).
//
// From the plan's PR 4, a signed-in user posts through it too (send()): the server answers the
// sender in its ack alone, and sends the message to the room's other sockets, so the session hands
// the ack's message to the room's listeners, as the sender's own. And as someone signs in or out,
// the socket connects again (renew()), as the server reads a token only as a socket connects.
//
// A sign-in's token ends (fixed choice 17): the server ends a signed-in socket as its token does,
// and refuses a send after that with token-expired. Either way the session connects again with a
// fresh token from the sign-in, which Firebase renews when asked. A send refused token-expired is
// never sent again by itself: its answer says the sign-in was renewed, once the socket is back,
// so the composer can ask for it to be sent once more.

import { isMessage, type Message } from './history.ts'
import type { ReportReason } from './report.ts'
import type { Refusal } from './words.ts'

/** A join's or a leave's answer, as the chat server sends it (server/src/sockets/rooms.ts). */
type Answer = { ok?: true; error?: string } | null | undefined

/**
 * What a socket sends the server as it connects, asked for at each connect, a reconnect too, as
 * socket.io-client's `auth` option asks: { token } signed in, or {} signed out.
 */
export type Auth = (send: (data: object) => void) => void

/**
 * Where a sign-in's token comes from: a fresh one if `fresh`, else the one at hand, or null
 * signed out. Until posting comes (the plan's PR 4) the scene gives none, so every socket reads
 * signed out.
 */
export type Token = (fresh: boolean) => Promise<string | null>

/** What the session uses of a socket: socket.io-client's Socket has all of it. */
export interface RoomSocket {
  readonly connected: boolean
  /** Whether socket.io-client will connect it again by itself: not once refused, or ended. */
  readonly active: boolean
  /** connect_error's payload is an Error, its message the refusal's code; disconnect's, why. */
  on(
    event: 'connect' | 'disconnect' | 'connect_error' | 'message:new' | 'message:hidden',
    listener: (payload?: unknown) => void,
  ): unknown
  connect(): unknown
  disconnect(): unknown
  /** The event sent, its answer awaited for at most `ms`, or refused as the socket drops. */
  timeout(ms: number): {
    emitWithAck(
      event: 'join' | 'leave' | 'message:send' | 'message:report',
      payload: object,
    ): Promise<unknown>
  }
}

/** What a room's part of the scene hears from the session, for its room alone. */
export interface RoomListener {
  /**
   * A new message in the room, as the server sends it to the room's sockets (message:new), or the
   * sender's own, `own`, from its send's answer.
   */
  message(message: Message, own?: boolean): void
  /** The room's join answered, on a connection: what came before it may be missing. */
  joined(): void
  /** A message in the room hidden after reports (message:hidden). */
  hidden?(id: number): void
}

/** How long a join or a leave waits for its answer before the session stops waiting. */
export const ANSWER_MS = 10_000

/** How long a socket that had connected is out before the scene says Reconnecting. */
export const RECONNECTING_MS = 1_000

/**
 * How long a send waits for its answer: then the composer says it may not have posted, and nothing
 * sends it again (D18). socket.io-client takes a send that times out out of what it waits to send,
 * so a send made while the socket was out never goes later either.
 */
export const SEND_MS = 10_000

/**
 * A send's answer: the message, saved; or why not, by its code; or 'no-answer' within SEND_MS; or
 * 'renewed', refused token-expired and connected again since with a fresh token, so it can be sent
 * once more.
 */
export type Sent = { message: Message } | Refusal

/** A report's answer: accepted, or why not by its code, 'no-answer', or 'renewed'. */
export type Reported = { ok: true } | Refusal

/** The waits before trying again after each refusal in a row, the last for every one after. */
export const RETRY_MS = [2_000, 4_000, 8_000, 16_000, 30_000]

/**
 * What the scene says of its socket: nothing while it is connected, or connecting for the first
 * time; Reconnecting, once out for RECONNECTING_MS; or why the server refused it, by its code, and
 * in how many seconds it tries again. And whether a sign-in the server refused left it reading
 * signed out.
 */
export type Link = {
  line: null | { kind: 'reconnecting' } | { kind: 'refused'; code: string; seconds: number }
  signedOut: boolean
}

/**
 * A session, its socket made by `open` with the `auth` it sends (not connected: the session
 * connects it), and `changed` told the room the socket is in each time that changes: a room key
 * once a join is answered, or null as the socket drops, the scene leaves, or no room is asked for.
 * `link` is told what the scene says of the socket each time that changes, and `token` is where a
 * sign-in's token comes from: with none, it reads signed out.
 */
export function chatSession(
  open: (auth: Auth) => RoomSocket,
  changed: (joined: string | null) => void,
  { link: told = () => {}, token }: { link?: (link: Link) => void; token?: Token } = {},
) {
  let socket: RoomSocket | null = null
  // The room asked for, and the room the socket is in, its join answered on this connection.
  let wanted: string | null = null
  let joined: string | null = null
  // A count of the socket's connects and drops, so that an answer from a connection gone since
  // counts for nothing: the server forgets a socket's rooms as it drops.
  let epoch = 0
  let busy = false
  // Each room's listeners, by its key.
  const listeners = new Map<string, Set<RoomListener>>()

  // What the scene says of the socket, and whether it had connected once, and the timers: the
  // second before Reconnecting shows, and the wait before trying again after a refusal.
  let link: Link = { line: null, signedOut: false }
  let connectedOnce = false
  let slow: ReturnType<typeof setTimeout> | undefined
  let later: ReturnType<typeof setTimeout> | undefined
  // Refusals in a row, for the next wait; whether the token was renewed since the last connect,
  // and whether the next connect asks for a fresh one; and whether it reads signed out for good.
  let refusals = 0
  let renewed = false
  let fresh = false
  let signedOut = false
  // Whether the last connect sent a token, and the sends refused token-expired waiting for the
  // socket to be back, each told whether it is, signed in.
  let sentToken = false
  // A count of the connects asked for, renew() and stop(), so a token that comes late is dropped.
  let asks = 0
  const back = new Set<(signedIn: boolean) => void>()
  const tellBack = (signedIn: boolean) => {
    for (const done of [...back]) done(signedIn)
  }

  const tell = (next: Partial<Link>) => {
    link = { ...link, ...next }
    told(link)
  }
  const stopTimers = () => {
    clearTimeout(slow)
    clearTimeout(later)
    slow = later = undefined
  }
  // Out, and connecting again: Reconnecting shows if it stays out for RECONNECTING_MS, once it
  // had connected. A first connect that takes long says nothing: the room says what is happening.
  const out = () => {
    if (!connectedOnce || slow !== undefined || later !== undefined) return
    slow = setTimeout(() => {
      slow = undefined
      if (socket && !socket.connected && later === undefined)
        tell({ line: { kind: 'reconnecting' } })
    }, RECONNECTING_MS)
  }

  // Sent as each connect opens: the token, fresh after a bad-token refusal, or none signed out.
  // A token that comes once a newer connect has begun, or renew() or stop() came since, is sent
  // nowhere: socket.io-client would send it on the connection of the moment, so a token asked for
  // before Sign out could sign in the connection Sign out made.
  const auth: Auth = (send) => {
    const at = ++asks
    const renew = fresh
    fresh = false
    sentToken = false
    if (signedOut || !token) return send({})
    token(renew).then(
      (given) => {
        if (at !== asks) return
        sentToken = given !== null
        send(given === null ? {} : { token: given })
      },
      () => at === asks && send({}),
    )
  }

  // Connects `made` again at once with a fresh token: a fresh one once, as after a bad-token.
  const again = (made: RoomSocket) => {
    renewed = fresh = true
    made.disconnect()
    made.connect()
  }

  const into = (room: string | null) => {
    if (joined === room) return
    joined = room
    changed(room)
    if (room !== null) for (const listener of listeners.get(room) ?? []) listener.joined()
  }

  const ask = (event: 'join' | 'leave', roomKey: string, on: RoomSocket) =>
    on
      .timeout(ANSWER_MS)
      .emitWithAck(event, { roomKey })
      .then(
        (answer) => answer as Answer,
        () => null,
      )

  // Joins the room asked for, one join at a time, until the socket is in it: then leaves the room
  // it was in, once the join is answered. A room asked for meanwhile is joined next, and those
  // asked for between are never joined. A join refused, or unanswered, of the room still asked
  // for stops here: the next connect, or the room asked for again, tries again.
  async function settle() {
    if (busy) return
    busy = true
    try {
      while (socket?.connected && wanted !== joined) {
        const on = socket
        const at = epoch
        const room = wanted
        const before = joined
        if (room !== null) {
          const answer = await ask('join', room, on)
          if (at !== epoch) continue
          if (!answer?.ok) {
            if (wanted === room) break
            continue
          }
          into(room)
        } else into(null)
        if (before !== null) await ask('leave', before, on)
      }
    } finally {
      busy = false
    }
  }

  // Refused token-expired: reconnect with a fresh token and resolve 'renewed' once back signed in.
  const renewing = (made: RoomSocket) =>
    new Promise<Refusal>((resolve) => {
      const done = (signedIn: boolean) => {
        clearTimeout(late)
        back.delete(done)
        resolve({ error: signedIn ? 'renewed' : 'token-expired' })
      }
      const late = setTimeout(() => done(false), ANSWER_MS)
      back.add(done)
      again(made)
    })

  // Refused ack from message:send or message:report: renew on token-expired, else return its code.
  const refused = (
    made: RoomSocket,
    error: unknown,
    retryAfterMs: unknown,
  ): Promise<Refusal> | Refusal => {
    if (typeof error !== 'string') return { error: 'server-error' }
    if (error === 'token-expired' && socket === made) return renewing(made)
    return typeof retryAfterMs === 'number' ? { error, retryAfterMs } : { error }
  }

  return {
    /** Opens the socket, once: started again before stop(), it does nothing. */
    start() {
      if (socket) return
      const made = open(auth)
      socket = made
      connectedOnce = renewed = fresh = false
      refusals = 0
      made.on('connect', () => {
        if (socket !== made) return
        stopTimers()
        connectedOnce = true
        refusals = 0
        renewed = false
        if (link.line !== null) tell({ line: null })
        epoch++
        joined = null
        tellBack(sentToken)
        void settle()
      })
      // Ended by the server, as at its token's end, it connects again at once, with a fresh token;
      // any other way it stops but by stop(), socket.io-client connects it again.
      made.on('disconnect', (reason) => {
        if (socket !== made) return
        epoch++
        into(null)
        out()
        if (reason === 'io server disconnect') {
          renewed = fresh = true
          made.connect()
        }
      })
      // A connect that failed: socket.io-client tries again by itself unless the server refused it.
      made.on('connect_error', (error) => {
        if (socket !== made) return
        if (made.active) return out()
        const code = error instanceof Error ? error.message : 'server-error'
        if (code === 'bad-token') {
          // A token the server can't read: a fresh one once, then signed out, so it can read.
          if (renewed) {
            signedOut = true
            tell({ signedOut: true })
            tellBack(false)
          } else renewed = fresh = true
          made.connect()
          return
        }
        const wait = RETRY_MS[Math.min(refusals, RETRY_MS.length - 1)]
        refusals++
        stopTimers()
        tell({ line: { kind: 'refused', code, seconds: wait / 1000 } })
        later = setTimeout(() => {
          later = undefined
          tell({ line: { kind: 'reconnecting' } })
          made.connect()
        }, wait)
      })
      // A new message goes to the room asked for alone: while the socket is in the room before it
      // too, between the new one's join and the old one's leave, that room's are dropped. One of
      // another shape than a message is dropped too.
      made.on('message:new', (message) => {
        if (socket !== made || !isMessage(message) || message.roomKey !== wanted) return
        for (const listener of listeners.get(message.roomKey) ?? []) listener.message(message)
      })
      made.on('message:hidden', (payload) => {
        if (socket !== made || !payload || typeof payload !== 'object') return
        const { id, roomKey } = payload as Record<string, unknown>
        if (
          typeof id !== 'number' ||
          !Number.isInteger(id) ||
          id <= 0 ||
          typeof roomKey !== 'string' ||
          roomKey !== wanted
        )
          return
        for (const listener of listeners.get(roomKey) ?? []) listener.hidden?.(id)
      })
      made.connect()
    },
    /** Closes the socket, once: stopped again, or before start(), it does nothing. */
    stop() {
      const made = socket
      if (!made) return
      socket = null
      asks++
      stopTimers()
      tellBack(false)
      if (link.line !== null) tell({ line: null })
      epoch++
      into(null)
      made.disconnect()
    },
    /**
     * Connects at once a socket that is out, waiting to try again or connecting again by itself:
     * for Try again, and as the tab comes back to the front. Connected, it does nothing.
     */
    reconnect() {
      const made = socket
      if (!made || made.connected) return
      // A first connect still on its way says nothing, as out() does.
      if (connectedOnce || later !== undefined) tell({ line: { kind: 'reconnecting' } })
      stopTimers()
      // socket.io-client's own wait before its next try ends, and it tries at once.
      if (made.active) made.disconnect()
      made.connect()
    },
    /**
     * Connects the socket again, at once, as someone signs in or out: the server reads a token only
     * as a socket connects, and the new connect sends theirs, or none.
     */
    renew() {
      const made = socket
      if (!made) return
      asks++
      signedOut = renewed = false
      if (link.signedOut) tell({ signedOut: false })
      made.disconnect()
      made.connect()
    },
    /**
     * Sends `body` to the room `roomKey`, once, never again by itself: its answer, the message as
     * saved, which the room's listeners hear as the sender's own, or why not. Refused
     * token-expired, the socket connects again with a fresh token, and the answer waits for it:
     * 'renewed' once it is back signed in, or token-expired if it comes back signed out, or isn't
     * back within ANSWER_MS.
     */
    send(roomKey: string, body: string, spoiler = false): Promise<Sent> {
      const made = socket
      if (!made) return Promise.resolve({ error: 'no-answer' })
      return made
        .timeout(SEND_MS)
        .emitWithAck('message:send', { roomKey, body, spoiler })
        .then(
          (answer) => {
            const { message, error, retryAfterMs } = (answer ?? {}) as Record<string, unknown>
            if (isMessage(message)) {
              if (socket === made)
                for (const listener of listeners.get(message.roomKey) ?? [])
                  listener.message(message, true)
              return { message }
            }
            return refused(made, error, retryAfterMs)
          },
          () => ({ error: 'no-answer' }),
        )
    },
    /**
     * Reports message `id` for `reason`, once: accepted, or why not. Refused token-expired, the
     * socket connects again with a fresh token and resolves 'renewed' once back signed in.
     */
    report(id: number, reason: ReportReason): Promise<Reported> {
      const made = socket
      if (!made) return Promise.resolve({ error: 'no-answer' })
      return made
        .timeout(SEND_MS)
        .emitWithAck('message:report', { id, reason })
        .then(
          (answer) => {
            const { ok, error, retryAfterMs } = (answer ?? {}) as Record<string, unknown>
            if (ok === true) return { ok: true }
            return refused(made, error, retryAfterMs)
          },
          () => ({ error: 'no-answer' }),
        )
    },
    /** Whether the socket is connected: a room asked for now is joined in a moment. */
    connected: () => socket?.connected === true,
    /** Asks for the room `roomKey`, or for none with null: the newest asked for wins. */
    room(roomKey: string | null) {
      wanted = roomKey
      void settle()
    },
    /**
     * Tells `listener` the room `roomKey`'s new messages, and each answer to its join, from now
     * on: at once too, if the socket is in it already. Returns what stops it.
     */
    listen(roomKey: string, listener: RoomListener) {
      const room = listeners.get(roomKey) ?? new Set()
      listeners.set(roomKey, room.add(listener))
      if (joined === roomKey) listener.joined()
      return () => {
        room.delete(listener)
        if (room.size === 0 && listeners.get(roomKey) === room) listeners.delete(roomKey)
      }
    },
  }
}

/** A chat session, as chatSession makes it. */
export type ChatSession = ReturnType<typeof chatSession>
