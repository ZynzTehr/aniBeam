// What a screen reader hears as a room's new messages come (the Phase 7 plan's fixed choice 19),
// through the scene's polite announcer: never more than once every 3 s, so that in a busy room it
// doesn't talk over someone typing, as role="log" would, reading every message out.
import type { Message } from './history.ts'
import { WORDS } from './words.ts'

/** The least time between two things the announcer says, and the time its count is over. */
export const SEVERAL_MS = 3_000

/**
 * Gives `say` the words for a room's new messages, as `heard()` is told each. A message that comes
 * after SEVERAL_MS with none is said at once: its sender and its words, or a spoiler's sender
 * alone. Those that come in the SEVERAL_MS after it wait, and are said together as it ends, as how
 * many came in that time, it among them: "3 new messages". And so on, a count for each SEVERAL_MS
 * while they keep coming: one alone as itself, several as how many, each count of that time's
 * alone. So a stream of messages 1 s apart is heard every 3 s, not at each. `stop()` ends it.
 */
export function announcer(say: (words: string) => void) {
  // The messages come in the time open, the last of them, whether it began with one said at once,
  // and the time's end, or none while it is quiet.
  let count = 0
  let last: Message | undefined
  let first = false
  let ends: ReturnType<typeof setTimeout> | undefined
  const words = ({ spoiler, handle, body }: Message) =>
    spoiler ? WORDS.heardSpoiler(handle) : WORDS.heard(handle, body)
  const end = () => {
    const saying = count > 1 || (count === 1 && !first)
    if (saying) say(count > 1 ? WORDS.newMessages(count) : words(last!))
    count = 0
    first = false
    ends = saying ? setTimeout(end, SEVERAL_MS) : undefined
  }
  return {
    heard(message: Message) {
      count++
      last = message
      if (ends !== undefined) return
      say(words(message))
      first = true
      ends = setTimeout(end, SEVERAL_MS)
    },
    /** Drops a buffered message hidden during the 3 s window so its words are never spoken late. */
    hide(id: number) {
      if (ends === undefined || count === 0) return
      if (last?.id === id) {
        count = Math.max(0, count - 1)
        last = undefined
      }
    },
    stop() {
      clearTimeout(ends)
    },
  }
}
