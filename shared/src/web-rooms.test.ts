import assert from 'node:assert/strict'
import { test } from 'node:test'
// Web's own copy of the room rules, which never imports this package (the Phase 7 plan's fixed
// choice 23): it imports nothing itself, so it is read here as it is.
import { roomKey, roomsOf, type Aired, type Room } from '../../web/src/features/chat/rooms.ts'
import { roomKeySchema } from './room-key.ts'

/** Every room web's rules give `title`: its General one and each aired episode's. */
const roomsIn = (title: Aired): Room[] => [
  'all',
  ...Array.from({ length: roomsOf(title).aired }, (_, i) => i + 1),
]

// Titles of every kind the rules tell apart, at the edges of what an AniList id and an episode
// count can be: the address's largest id (9 digits, lib/route.ts), and more episodes than a key
// can hold, which the rules cut to what it can.
const TITLES: Aired[] = [
  { id: 154587, format: 'TV', episodes: 28, nextAiringEpisode: null, status: 'FINISHED' },
  { id: 1, format: 'TV', episodes: 26, nextAiringEpisode: null, status: 'FINISHED' },
  { id: 21, format: 'TV', episodes: null, nextAiringEpisode: { episode: 1181 } },
  { id: 47, format: 'MOVIE', episodes: 1, nextAiringEpisode: null },
  { id: 171630, format: null, episodes: 7, nextAiringEpisode: null },
  { id: 999_999_999, format: 'ONA', episodes: 12, nextAiringEpisode: null, status: 'CANCELLED' },
  { id: 5, format: 'TV_SHORT', episodes: 250_000, nextAiringEpisode: null, status: 'FINISHED' },
  { id: 6, format: 'TV', episodes: null, nextAiringEpisode: { episode: 300_000 } },
  { id: 7, format: 'TV', episodes: 12, nextAiringEpisode: null },
]

test('every room key web’s rules make is one the server takes', () => {
  const keys = TITLES.flatMap((title) => roomsIn(title).map((room) => roomKey(title.id, room)))
  // So that a reading that misses can't pass, it must make the many rooms of the longest series.
  assert.ok(keys.length > 200_000, `only ${keys.length} keys made`)
  // The first few it refuses, should it refuse any: a list of thousands would take minutes to show.
  const refused = keys.filter((key) => !roomKeySchema.safeParse(key).success)
  assert.deepEqual(
    refused.slice(0, 5),
    [],
    `room keys web makes that the server refuses (${refused.length} in all)`,
  )
  assert.equal(roomKey(154587, 5), 'anime:154587:ep:5')
  assert.equal(roomKey(154587, 'all'), 'anime:154587:all')
})
