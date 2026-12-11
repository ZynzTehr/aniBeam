// What the composer does (the Phase 7 plan's PR 4, item 3, fixed choice 20 and D18), apart from how
// it looks, so that unit tests drive it with a stand-in send (composer.test.ts): what it holds,
// when a key sends, how it counts, and what a send's answer does to it. Composer.tsx draws it.
import type { Sent } from './session.ts'

/** The most a message holds, in code points, as the server counts (shared/src/message.ts). */
export const MOST = 500

/** The count shows from here (D18). */
export const COUNT_FROM = 450

/**
 * `text`'s length as the server counts it, trimmed and in code points, so one emoji counts once
 * where .length counts it twice, and 500 emoji fit. So the composer needs no maxlength, which
 * counts as .length does (fixed choice 20).
 */
export const lengthOf = (text: string) => [...text.trim()].length

/** The parts of a key press that say whether it sends. */
export type Press = { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number }

/**
 * Whether a key press in the text box sends: Enter alone, as Shift and Enter make a new line, and
 * never while an input method is composing a word (isComposing, or keyCode 229, which Safari gives
 * the Enter that ends a word), so a fan typing Japanese, Chinese or Korean can press Enter to pick
 * a word without sending half a message. The search box's rule (lib/ime.ts's confirmsWord), copied:
 * imported into the chat's file, it would weigh 107 B more on every visit, as the build would share
 * lib/ime.ts between the two. composer.test.ts holds the two alike.
 */
export const sends = ({ key, shiftKey, isComposing, keyCode }: Press) =>
  key === 'Enter' && !shiftKey && !isComposing && keyCode !== 229

/**
 * What the composer shows: its text; whether a send is under way, which says Sending and keeps the
 * text as it is; why the last send didn't post, by its code, or 'no-answer' when none came in time;
 * the seconds a limit has left, while Post waits it out; and whether the socket is out, while
 * Reconnecting shows, when the text box and Post wait, the text kept (spec section 3I).
 */
export type Posting = {
  text: string
  spoiler: boolean
  sending: boolean
  said: Exclude<Sent, { message: unknown }> | null
  wait: number
  out: boolean
}

/**
 * The composer's doings: `send` sends a message's body and whether it is a spoiler, and `told`
 * hears each change of what the composer shows. A refusal keeps the text and spoiler state, to be
 * changed or sent again by hand; nothing is ever sent again by itself, as a send with no answer
 * may have posted (D18). A limit's refusal counts its seconds down, a second at a time, and Post
 * comes back at 0.
 */
export function composer(
  send: (body: string, spoiler: boolean) => Promise<Sent>,
  told: (posting: Posting) => void,
) {
  let posting: Posting = {
    text: '',
    spoiler: false,
    sending: false,
    said: null,
    wait: 0,
    out: false,
  }
  let tick: ReturnType<typeof setTimeout> | undefined
  const tell = (next: Partial<Posting>) => {
    posting = { ...posting, ...next }
    told(posting)
  }
  const countDown = () => {
    tick = setTimeout(() => {
      const wait = posting.wait - 1
      tell(wait > 0 ? { wait } : { wait, said: null })
      if (wait > 0) countDown()
    }, 1000)
  }
  return {
    /** The text box's text, as typed: kept as it is while the socket is out. */
    type: (text: string) => {
      if (!posting.out) tell({ text })
    },
    /** Whether the next message is marked as a spoiler: held steady while sending or out. */
    spoiler: (spoiler: boolean) => {
      if (!posting.sending && !posting.out && spoiler !== posting.spoiler) tell({ spoiler })
    },
    /** Whether the socket is out, as Reconnecting shows: the composer waits until it is back. */
    out: (out: boolean) => {
      if (out !== posting.out) tell({ out })
    },
    /**
     * Post, or Enter: sends the text, trimmed, with its spoiler flag, once, unless it is empty or
     * over MOST, a send is under way, a limit has seconds left, or the socket is out. Cleared once
     * posted.
     */
    post() {
      const length = lengthOf(posting.text)
      if (posting.sending || posting.wait > 0 || posting.out || length === 0 || length > MOST)
        return
      tell({ sending: true, said: null })
      void send(posting.text.trim(), posting.spoiler).then((sent) => {
        if ('message' in sent) return tell({ sending: false, text: '', spoiler: false })
        const wait = sent.error === 'rate-limited' ? Math.ceil((sent.retryAfterMs ?? 0) / 1000) : 0
        tell({ sending: false, said: sent, wait })
        clearTimeout(tick)
        if (wait > 0) countDown()
      })
    },
    /** Stops the count: the composer has gone. */
    stop: () => clearTimeout(tick),
  }
}
