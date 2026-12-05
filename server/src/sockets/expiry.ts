// A sign-in ends when its token does (fixed choice 17). The token is checked once, as the socket
// opens (sockets.ts), so without this a socket would keep its user for as long as it stayed open,
// hours or days after the token ended. So the server closes a signed-in socket once its token has
// ended, with the 5 s the verifier allows for clocks a little off (CLOCK_TOLERANCE), and refuses
// a send or report after that moment with token-expired, in case the timer is late. The client
// then connects again, with a new token. A sign-in with no end, as the dev entry's, never ends.
import { CLOCK_TOLERANCE } from '../auth/verify.ts'
import type { ChatSocket } from './sockets.ts'

/**
 * The clock and the timers that end sign-ins: the time now, in ms since 1970, the clock a token's
 * exp is written on, and timers on it. Passed in, so that tests move time by hand.
 */
export interface Timers {
  now(): number
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
}

/** The computer's clock and Node's timers. */
export const REAL_TIMERS: Timers = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout),
}

/**
 * The longest wait Node's setTimeout takes, about 24.8 days: a longer one fires at once. A token
 * ending later than that is waited for in parts.
 */
const LONGEST_WAIT = 2 ** 31 - 1

/**
 * The moment a sign-in whose token ends at `exp`, in s since 1970 as a JWT writes it, ends, in ms:
 * exp plus the verifier's tolerance. Undefined for a sign-in with no end.
 */
export const endOf = (exp: number | undefined) =>
  exp === undefined ? undefined : (exp + CLOCK_TOLERANCE) * 1000

/** Whether `socket`'s sign-in has ended by now: after its end, not at it. */
export const ended = (socket: ChatSocket, timers: Timers) =>
  socket.data.endsAt !== undefined && timers.now() > socket.data.endsAt

/**
 * Closes `socket` at its sign-in's end, if it has one, and stops waiting when it closes first.
 * disconnect(true) closes its connection too, which frees its place among its IP address's
 * connections, and its client hears "io server disconnect".
 */
export function endAtExpiry(socket: ChatSocket, timers: Timers) {
  const { endsAt } = socket.data
  // A socket that closed before it got here has nothing to wait for.
  if (endsAt === undefined || !socket.connected) return
  let timer: unknown
  const wait = () => {
    timer = timers.setTimeout(
      () => (timers.now() < endsAt ? wait() : socket.disconnect(true)),
      Math.min(endsAt - timers.now(), LONGEST_WAIT),
    )
  }
  wait()
  socket.once('disconnect', () => timers.clearTimeout(timer))
}
