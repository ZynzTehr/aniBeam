// A clock and timers for the app's `timers` option (sockets/expiry.ts) that move only when a test
// moves them, so that a sign-in that ends a minute from now ends at once, at the moment the test
// names, and a late timer can be played by moving the clock without running it. As Node's do, they
// fire a wait longer than 2^31-1 ms, about 24.8 days, after 1 ms.
import type { Timers } from '../sockets/expiry.ts'

export interface FakeTimers extends Timers {
  /** Moves the clock to `ms`, running each timer due by then, earliest first, at its own time. */
  runTo(ms: number): void
  /** Moves the clock to `ms` and runs no timer, as if each due one were late. */
  setTo(ms: number): void
  /** How many timers are set and not yet run or cleared. */
  readonly pending: number
}

/** The longest wait a Node timer takes: a longer one fires after 1 ms. */
const LONGEST_WAIT = 2 ** 31 - 1

/**
 * How many timers one runTo may run. A timer that sets another due at once, over and over, as one
 * cut short by the longest wait can, would otherwise keep the test running for good.
 */
const MOST_RUN = 10_000

/** Fake timers whose clock starts at `start` ms. */
export function fakeTimers(start = 0): FakeTimers {
  let at = start
  let made = 0
  /** Each timer set and not yet run or cleared, by its id, with the time it is due. */
  const timers = new Map<number, { due: number; callback: () => void }>()
  return {
    now: () => at,
    setTimeout(callback, ms) {
      const id = ++made
      timers.set(id, { due: at + (ms > LONGEST_WAIT ? 1 : Math.max(0, ms)), callback })
      return id
    },
    clearTimeout(timer) {
      timers.delete(timer as number)
    },
    runTo(ms) {
      for (let run = 0; ; run++) {
        if (run === MOST_RUN) throw new Error(`more than ${MOST_RUN} timers ran before ${ms} ms`)
        // The earliest due by `ms`, the first set of those due at once, as Node runs them.
        let first: [number, { due: number; callback: () => void }] | undefined
        for (const entry of timers)
          if (entry[1].due <= ms && (first === undefined || entry[1].due < first[1].due))
            first = entry
        if (first === undefined) break
        timers.delete(first[0])
        at = first[1].due
        first[1].callback()
      }
      at = ms
    },
    setTo(ms) {
      at = ms
    },
    get pending() {
      return timers.size
    },
  }
}
