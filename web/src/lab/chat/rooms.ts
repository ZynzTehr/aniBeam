// The chat lab's rooms: which a title has (the plan's fixed choice 12 and D8), and the made-up
// messages in each. Nothing here reaches a server: the lab's rooms live in the page.
import type { Title } from '../../features/anime/queries.ts'
import type { Options } from './switches.ts'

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
  if (aired === 0) return 'none'
  if (d8 === 'b') return 'chips'
  if (d8 === 'c') return 'number'
  if (!title.format || !SERIES.includes(title.format) || title.episodes === 1) return 'none'
  return aired <= CHIPS_UP_TO ? 'chips' : 'long'
}

/** A room's name, as the picker and the text box's hint say it. */
export const roomName = (room: Room, options: Options) =>
  room === 'all' ? (options.w3 === 'b' ? 'All episodes' : 'General') : `Episode ${room}`

/** A message in a room: made up, or yours, and the lab's reply to it. */
export type Message = { id: string; handle: string; text: string; ago: string; own?: boolean }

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

/** The made-up messages in a title's room, the same each time: older first, newest last. */
export function messagesIn(titleId: number, room: Room): Message[] {
  const seed = titleId * 31 + (room === 'all' ? 0 : room)
  const count = room === 'all' ? 14 : 8 + (seed % 7)
  return Array.from({ length: count }, (_, i) => {
    const n = seed + i * 7
    const minutes = (count - i) * 9 + (n % 5)
    return {
      id: `${titleId}-${room}-${i}`,
      handle: HANDLES[n % HANDLES.length],
      text: LINES[(n * 5 + i) % LINES.length],
      ago: minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`,
    }
  })
}

/** The lab's made-up reply to a message of yours, 2 s after it. */
export const replyTo = (id: string): Message => ({
  id: `${id}-reply`,
  handle: HANDLES[id.length % HANDLES.length],
  text: 'Ha, same here. (A made-up reply: the lab has no server.)',
  ago: 'now',
})
