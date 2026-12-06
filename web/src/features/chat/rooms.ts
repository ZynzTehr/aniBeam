// The chat's rooms (the Phase 7 plan's fixed choice 12 and D8): which a title has, how they are
// picked, and each one's key, as the chat server takes it. The server's rule for a key is
// roomKeySchema in shared/src/room-key.ts, which web never imports (fixed choice 23), so web keeps
// this copy, and shared/src/web-rooms.test.ts holds every key it makes to the server's rule. It
// imports nothing, so that test can read it as it is. Only the chat's own file imports it (fixed
// choice 7): a visit that never chats downloads none of it.

/** A room: the title's General one ('all', at ?ep=all), or an aired episode's (5, at ?ep=5). */
export type Room = 'all' | number

/**
 * What the rules read of a title, as AniList gives it. Only a title asked for on its own has its
 * status (QUERIES.title): a list's copy of it, as a card opened from a list shows, has none, which
 * is undefined here; null is AniList's own "not known".
 */
export type Aired = {
  id: number
  format: string | null
  episodes: number | null
  nextAiringEpisode: { episode: number } | null
  status?: string | null
}

/** The formats whose episodes get rooms of their own (D8): movies, OVAs and the like get General. */
const SERIES = ['TV', 'TV_SHORT', 'ONA']

/** The most aired episodes shown as chips, one each (D8); past that, the long-series picker. */
export const CHIPS_UP_TO = 26

// The server's room key holds an episode of at most 5 digits (shared/src/room-key.ts).
const MOST_EPISODES = 99_999

/**
 * How many of a title's episodes have aired (fixed choice 12), never by the clock, as some
 * recorded airing times are still to come: an airing title has aired up to the episode before its
 * next; with nothing airing, a finished or cancelled one has aired all its episodes (AniList's
 * count of what came out); one releasing or on hiatus with no schedule, or not yet released, has
 * none known, nor has one with no episode count. Undefined while it takes the title's status, which
 * a list's copy of it hasn't: the chat then asks for the title on its own (see ChatScene).
 */
export function airedOf({ nextAiringEpisode, status, episodes }: Aired): number | undefined {
  if (nextAiringEpisode) return Math.min(MOST_EPISODES, Math.max(0, nextAiringEpisode.episode - 1))
  if (episodes === null) return 0
  if (status === undefined) return undefined
  return status === 'FINISHED' || status === 'CANCELLED' ? Math.min(MOST_EPISODES, episodes) : 0
}

/**
 * How a title's rooms are picked (D8, D9): none, for a title with General alone, which opens
 * straight into it (a movie, an OVA, a special or a music video, a title of one episode or with no
 * format, and one with no episode aired); a chip for each aired episode, up to 26; or, past that,
 * the long-series picker. While its status is still to come (see airedOf), it waits: General is its
 * one choice, under the picker's line, and its episodes join once the status comes.
 */
export type Picker = 'none' | 'waiting' | 'chips' | 'long'

/** A title's rooms: how they are picked, and its aired episodes, each with a room (1 to aired). */
export function roomsOf(title: Aired): { picker: Picker; aired: number } {
  if (!title.format || !SERIES.includes(title.format) || title.episodes === 1)
    return { picker: 'none', aired: 0 }
  const aired = airedOf(title)
  if (aired === undefined) return { picker: 'waiting', aired: 0 }
  if (aired === 0) return { picker: 'none', aired: 0 }
  return { picker: aired <= CHIPS_UP_TO ? 'chips' : 'long', aired }
}

/**
 * The room an address names among a title's `rooms`: `episode` as episodeFrom (lib/route.ts) reads
 * it from ?ep=, General for any title, or an episode it has aired, else null, for the picker.
 */
export const roomIn = ({ aired }: { aired: number }, episode: Room | null | undefined) =>
  episode === 'all' || (typeof episode === 'number' && episode <= aired) ? episode : null

/** A room's key, as the chat server takes it: anime:154587:ep:5, or anime:154587:all. */
export const roomKey = (id: number, room: Room) =>
  room === 'all' ? `anime:${id}:all` : `anime:${id}:ep:${room}`
