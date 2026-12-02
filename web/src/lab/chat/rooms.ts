// The chat lab's rooms: which a title has (the plan's fixed choice 12 and D8), and the made-up
// messages in each. Nothing here reaches a server: the lab's rooms live in the page.
import type { Title } from '../../features/anime/queries.ts'
import { UNLOADED, type State } from './states.ts'
import type { Options } from './switches.ts'
import { WORDS } from './words.ts'

/** A room: the title's General one ('all', at ?ep=all), or an episode's. */
export type Room = 'all' | number

/**
 * How many of a title's episodes have aired, by fixed choice 12's rules, which never read the
 * clock: an airing title has aired up to the episode before the next; with nothing airing, a
 * finished or cancelled title has aired all its episodes; anything else (releasing or on hiatus
 * with no schedule, not yet released, a status not known yet, no episode count) has General only.
 */
export function airedOf({ nextAiringEpisode, status, episodes }: Title) {
  if (nextAiringEpisode) return Math.max(0, nextAiringEpisode.episode - 1)
  if (episodes === null) return 0
  return status === 'FINISHED' || status === 'CANCELLED' ? episodes : 0
}

/** The formats whose episodes get rooms of their own (D8 A): the others have General only. */
const SERIES = ['TV', 'TV_SHORT', 'ONA']

/** The most episodes D8 A shows as chips, one each; past that, the long-series picker. */
export const CHIPS_UP_TO = 26

/**
 * The picker a title gets (D8): none, for a title with General only; a chip for each aired
 * episode; the long-series picker (General, Latest, Previous and Next, and a list of every aired
 * episode); or a number box with Previous and Next.
 */
export type Picker = 'none' | 'chips' | 'long' | 'number'

export function pickerOf(title: Title, d8: Options['d8']): Picker {
  const aired = airedOf(title)
  // General only, whichever D8: nothing aired yet, a movie and the like, or one episode. D8's
  // options differ only in how a series' episodes are picked.
  if (aired === 0 || !title.format || !SERIES.includes(title.format) || title.episodes === 1)
    return 'none'
  if (d8 === 'b') return 'chips'
  if (d8 === 'c') return 'number'
  return aired <= CHIPS_UP_TO ? 'chips' : 'long'
}

/** A room's name, as the picker and the text box's hint say it. */
export const roomName = (room: Room, options: Options) =>
  room === 'all' ? (options.w3 === 'b' ? 'All episodes' : 'General') : `Episode ${room}`

/**
 * A message in a room: made up, or yours, and the lab's reply to it. A spoiler's words stay off the
 * page until shown (fixed choice 18); a hidden one shows only that it was hidden.
 */
export type Message = {
  id: string
  handle: string
  text: string
  /** How long ago it was posted, in minutes. */
  minutes: number
  own?: boolean
  spoiler?: boolean
  hidden?: boolean
}

const HANDLES = ['aki', 'rei', 'mio', 'sora', 'kaito', 'yuna', 'haru', 'nao', 'riku', 'emi']
const LINES = [
  'That opening never gets old.',
  'Who else is watching this for the first time?',
  'The soundtrack in this one!',
  'I need the next one now.',
  'The animation here is so smooth.',
  'Rewatching with my little brother, he is hooked.',
  'Ok that last scene got me.',
  'Best episode so far, no contest.',
  'The background art deserves its own exhibition.',
  'I keep pausing to look at the details in every frame.',
  'Same.',
  'Anyone know the name of the song at the end? It has been stuck in my head all day and I cannot find it anywhere.',
  'lol',
  'The voice acting carries this one.',
]

/**
 * `count` made-up messages in a title's room, the same each time: older first, newest last, their
 * times spread from minutes to days ago, so a room shows each way a time is written.
 */
function made(titleId: number, room: Room, count: number): Message[] {
  const seed = titleId * 31 + (room === 'all' ? 0 : room)
  return Array.from({ length: count }, (_, i) => {
    const n = seed + i * 7
    return {
      id: `${titleId}-${room}-${i}`,
      handle: HANDLES[n % HANDLES.length],
      text: LINES[(n * 5 + i) % LINES.length],
      minutes: (count - i) ** 2 * 9 + (n % 5),
    }
  })
}

// The site's own language for dates, as the browser has it.
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const DAY_AND_YEAR = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const FULL = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' })

/**
 * A message's time (D18): "now", "2 min", "3 h", then a date, with its year once it is another
 * year's; and the full date and time, which screen readers hear in its place.
 */
export function timeOf(minutes: number, now = Date.now()) {
  const at = new Date(now - minutes * 60_000)
  const shown =
    minutes < 1
      ? WORDS.now
      : minutes < 60
        ? WORDS.minutes(minutes)
        : minutes < 24 * 60
          ? WORDS.hours(Math.floor(minutes / 60))
          : (at.getFullYear() === new Date(now).getFullYear() ? DAY : DAY_AND_YEAR).format(at)
  return { shown, heard: FULL.format(at), iso: at.toISOString() }
}

/**
 * The made-up messages in a title's room: 14 in General, 8 to 14 in an episode's, and 3 in the
 * newest episode of a title still airing, which came out only hours ago.
 */
export function messagesIn(title: Title, room: Room): Message[] {
  const seed = title.id * 31 + (room === 'all' ? 0 : room)
  const newest = title.nextAiringEpisode !== null && room === airedOf(title)
  return made(title.id, room, room === 'all' ? 14 : newest ? 3 : 8 + (seed % 7))
}

/** A spoiler's words, which no state shows before Show. */
export const SPOILER = 'The captain was the one sending the letters all along.'

// A long message: 500 characters, the most a message may hold (counted as the server counts).
const LONG = [
  ...'Long one, sorry. I went back and rewatched the first three episodes before this one, and it is wild how much of this episode was set up from the very start: the song the captain hums, the broken compass on the shelf, the letter nobody opened. I love a show that trusts you to notice things without pointing at them. The music in the last five minutes did a lot of work too, and the quiet scene on the train afterwards was exactly the right length. Anyway, see you all next week, same room, same time, I hope!'.repeat(
    2,
  ),
]
  .slice(0, 500)
  .join('')

// 500 emoji, each one code point, so the server counts 500 (though they are 1,000 UTF-16 units).
const EMOJI = ['🌸', '✨', '😭', '🔥', '🍙']
const emoji = (count: number) =>
  Array.from({ length: count }, (_, i) => EMOJI[i % EMOJI.length]).join('')

/** What the lab types in the composer in a state: 480 emoji, so it shows its count (from 450). */
export const typedIn = (state: State) => (state === 'emoji' ? emoji(480) : '')

/** The messages a state shows in a title's room, as the lab makes them up. */
export function messagesFor(title: Title, room: Room, state: State): Message[] {
  if (state === 'empty' || UNLOADED.includes(state)) return []
  if (state === 'room-200') return made(title.id, room, 200)
  if (state === 'room-50') return made(title.id, room, 50)
  const messages = messagesIn(title, room)
  const id = `${title.id}-${room}-${state}`
  if (state === 'long') return [...messages, { id, handle: 'haru', text: LONG, minutes: 1 }]
  if (state === 'emoji') return [...messages, { id, handle: 'mio', text: emoji(500), minutes: 1 }]
  if (state === 'rtl')
    return [
      ...messages,
      { id, handle: 'nour', text: 'الحلقة كانت رائعة، والموسيقى في النهاية!', minutes: 2 },
      { id: `${id}-he`, handle: 'noa', text: 'איזה פרק! המוזיקה בסוף פשוט מושלמת.', minutes: 1 },
    ]
  if (state === 'spoiler')
    return [...messages, { id, handle: 'aki', text: SPOILER, minutes: 1, spoiler: true }]
  if (state === 'hidden')
    return messages.map((message, i) =>
      i === messages.length - 3 ? { ...message, hidden: true } : message,
    )
  return messages
}

/** The lab's made-up reply to a message of yours, 2 s after it. */
export const replyTo = (id: string): Message => ({
  id: `${id}-reply`,
  handle: HANDLES[id.length % HANDLES.length],
  text: 'Ha, same here. (A made-up reply: the lab has no server.)',
  minutes: 0,
})

/** What arrives while the announcer's line shows: a message, then a spoiler. */
export const ARRIVALS: Message[] = [
  { id: 'arrival-1', handle: 'mio', text: 'And that ending!', minutes: 0 },
  { id: 'arrival-2', handle: 'aki', text: SPOILER, minutes: 0, spoiler: true },
]
