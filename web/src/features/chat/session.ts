// A chat scene's session (the Phase 7 plan's PR 3, items 1 and 2): one socket to the chat server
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

import { isMessage, type Message } from './history.ts'

/** A join's or a leave's answer, as the chat server sends it (server/src/sockets/rooms.ts). */
type Answer = { ok?: true; error?: string } | null | undefined

/** What the session uses of a socket: socket.io-client's Socket has all of it. */
export interface RoomSocket {
  readonly connected: boolean
  on(
    event: 'connect' | 'disconnect' | 'message:new',
    listener: (payload?: unknown) => void,
  ): unknown
  connect(): unknown
  disconnect(): unknown
  /** The event sent, its answer awaited for at most `ms`, or refused as the socket drops. */
  timeout(ms: number): { emitWithAck(event: 'join' | 'leave', payload: object): Promise<unknown> }
}

/** What a room's part of the scene hears from the session, for its room alone. */
export interface RoomListener {
  /** A new message in the room, as the server sends it to the room's sockets: message:new. */
  message(message: Message): void
  /** The room's join answered, on a connection: what came before it may be missing. */
  joined(): void
}

/** How long a join or a leave waits for its answer before the session stops waiting. */
export const ANSWER_MS = 10_000

/**
 * A session, its socket made by `open` (not connected: the session connects it), and `changed`
 * told the room the socket is in each time that changes: a room key once a join is answered, or
 * null as the socket drops, the scene leaves, or no room is asked for.
 */
export function chatSession(open: () => RoomSocket, changed: (joined: string | null) => void) {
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

  return {
    /** Opens the socket, once: started again before stop(), it does nothing. */
    start() {
      if (socket) return
      const made = open()
      socket = made
      made.on('connect', () => {
        if (socket !== made) return
        epoch++
        joined = null
        void settle()
      })
      made.on('disconnect', () => {
        if (socket !== made) return
        epoch++
        into(null)
      })
      // A new message goes to the room asked for alone: while the socket is in the room before it
      // too, between the new one's join and the old one's leave, that room's are dropped. One of
      // another shape than a message is dropped too.
      made.on('message:new', (message) => {
        if (socket !== made || !isMessage(message) || message.roomKey !== wanted) return
        for (const listener of listeners.get(message.roomKey) ?? []) listener.message(message)
      })
      made.connect()
    },
    /** Closes the socket, once: stopped again, or before start(), it does nothing. */
    stop() {
      const made = socket
      if (!made) return
      socket = null
      epoch++
      into(null)
      made.disconnect()
    },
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
