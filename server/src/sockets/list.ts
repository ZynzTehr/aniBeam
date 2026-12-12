// Private per-user Socket.IO room for live My List sync (Phase 8).
// Signed-in sockets subscribe to their own verified `sync:<uid>` room; chat room join/leave only
// accepts `anime:...` keys (rooms.ts), so no caller can subscribe to another user's sync room.
import type { ErrorCode } from '@anibeam/shared'
import type { FastifyBaseLogger } from 'fastify'
import { acked } from './acked.ts'
import { ended, type Timers } from './expiry.ts'
import type { ChatSocket } from './sockets.ts'

/** Internal Socket.IO room name for live My List updates for `uid`. */
export const syncRoom = (uid: string) => `sync:${uid}`

/** Registers `list:subscribe` and `list:unsubscribe` on `socket`. */
export function listEvents(socket: ChatSocket, log: FastifyBaseLogger, timers: Timers) {
  socket.on(
    'list:subscribe',
    acked(log, async (_payload, argCount) => {
      if (argCount !== 0) return { error: 'invalid' satisfies ErrorCode }
      if (socket.data.uid === undefined) return { error: 'sign-in-required' satisfies ErrorCode }
      if (ended(socket, timers)) return { error: 'token-expired' satisfies ErrorCode }
      await socket.join(syncRoom(socket.data.uid))
      return { ok: true }
    }),
  )

  socket.on(
    'list:unsubscribe',
    acked(log, async (_payload, argCount) => {
      if (argCount !== 0) return { error: 'invalid' satisfies ErrorCode }
      if (socket.data.uid !== undefined) await socket.leave(syncRoom(socket.data.uid))
      return { ok: true }
    }),
  )
}
