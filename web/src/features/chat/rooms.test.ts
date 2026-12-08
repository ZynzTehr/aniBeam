import assert from 'node:assert/strict'
import { test } from 'node:test'
import { episodeFrom } from '../../lib/route.ts'
import {
  airedOf,
  hundredOf,
  hundredsIn,
  jumpTo,
  roomIn,
  roomKey,
  roomsOf,
  runOf,
  spanOf,
  type Aired,
} from './rooms.ts'

// Titles as AniList gives them, each with the fields the rules read, as recorded for the browser
// checks (web/e2e/anilist/): Frieren as its own answer has it (title-154587.json), with its
// status; the others as a list has them, with none.
const FRIEREN: Aired = {
  id: 154587,
  format: 'TV',
  episodes: 28,
  nextAiringEpisode: null,
  status: 'FINISHED',
}
const BEBOP: Aired = { id: 1, format: 'TV', episodes: 26, nextAiringEpisode: null }
const ONE_PIECE: Aired = {
  id: 21,
  format: 'TV',
  episodes: null,
  nextAiringEpisode: { episode: 1181 },
}
const AKIRA: Aired = { id: 47, format: 'MOVIE', episodes: 1, nextAiringEpisode: null }
// 7 episodes announced, no schedule, no format (pool-upcoming.json).
const THE_ONE_PIECE: Aired = { id: 171630, format: null, episodes: 7, nextAiringEpisode: null }

/** The room key an address's query opens in a title, or null for the picker. */
const opens = (title: Aired, search: string) => {
  const room = roomIn(roomsOf(title), episodeFrom(search))
  return room === null ? null : roomKey(title.id, room)
}

test('Frieren’s ?ep=5 opens episode 5’s room, ?ep=all its General, and any other ?ep the picker', () => {
  assert.equal(opens(FRIEREN, '?ep=5'), 'anime:154587:ep:5')
  assert.equal(opens(FRIEREN, '?ep=all'), 'anime:154587:all')
  assert.equal(opens(FRIEREN, '?ep=1'), 'anime:154587:ep:1')
  assert.equal(opens(FRIEREN, '?ep=28'), 'anime:154587:ep:28')
  assert.equal(opens(FRIEREN, '?x=1&ep=5'), 'anime:154587:ep:5')
  // 0, a leading zero, an episode not aired (Frieren has 28), words and a number written otherwise.
  for (const search of [
    '?ep=0',
    '?ep=05',
    '?ep=29',
    '?ep=abc',
    '?ep=1e3',
    '?ep=',
    '?ep=-5',
    '?ep=5.0',
  ])
    assert.equal(opens(FRIEREN, search), null, search)
  // No ?ep at all: the picker too.
  assert.equal(opens(FRIEREN, ''), null)
})

test('Frieren (28 aired) gets a long strip, with JUMP, and Cowboy Bebop (26) a short one, a tile each up to its 26th', () => {
  assert.deepEqual(roomsOf(FRIEREN), { picker: 'long', aired: 28 })
  const bebop = { ...BEBOP, status: 'FINISHED' }
  assert.deepEqual(roomsOf(bebop), { picker: 'short', aired: 26 })
  assert.equal(opens(bebop, '?ep=26'), 'anime:1:ep:26')
  assert.equal(opens(bebop, '?ep=27'), null)
  // One past the cut, 27, is long.
  assert.deepEqual(roomsOf({ ...bebop, episodes: 27 }), { picker: 'long', aired: 27 })
})

test('an airing title has aired up to the episode before its next, never counting the next', () => {
  // One Piece's next is 1,181, so 1,180 have aired.
  assert.equal(airedOf(ONE_PIECE), 1180)
  assert.deepEqual(roomsOf(ONE_PIECE), { picker: 'long', aired: 1180 })
  assert.equal(opens(ONE_PIECE, '?ep=1180'), 'anime:21:ep:1180')
  assert.equal(opens(ONE_PIECE, '?ep=1181'), null)
  // Its schedule decides, whatever its status says, and with no status at all.
  for (const status of [undefined, null, 'RELEASING', 'FINISHED', 'HIATUS'])
    assert.equal(airedOf({ ...ONE_PIECE, status }), 1180, String(status))
  // A first episode still to air: none has.
  assert.equal(airedOf({ ...ONE_PIECE, nextAiringEpisode: { episode: 1 } }), 0)
})

test('with nothing airing, each status gives what it says aired (fixed choice 12)', () => {
  const quiet = (status: string | null, episodes: number | null = 12): Aired => ({
    id: 99,
    format: 'TV',
    episodes,
    nextAiringEpisode: null,
    status,
  })
  assert.deepEqual(roomsOf(quiet('FINISHED')), { picker: 'short', aired: 12 })
  assert.deepEqual(roomsOf(quiet('CANCELLED')), { picker: 'short', aired: 12 })
  // Releasing or on hiatus with no schedule, and not released: which episodes exist is unknown.
  for (const status of ['RELEASING', 'HIATUS', 'NOT_YET_RELEASED', null])
    assert.deepEqual(roomsOf(quiet(status)), { picker: 'none', aired: 0 }, String(status))
  // No episode count: General only, whatever the status.
  for (const status of ['FINISHED', 'CANCELLED', 'RELEASING'])
    assert.deepEqual(roomsOf(quiet(status, null)), { picker: 'none', aired: 0 }, status)
})

test('a movie, an OVA, a special, a music video, one episode or no format: General only, which any ?ep opens', () => {
  assert.deepEqual(roomsOf(AKIRA), { picker: 'none', aired: 0 })
  for (const format of ['MOVIE', 'OVA', 'SPECIAL', 'MUSIC', null])
    assert.deepEqual(
      roomsOf({ ...BEBOP, format, status: 'FINISHED' }),
      { picker: 'none', aired: 0 },
      String(format),
    )
  assert.deepEqual(roomsOf({ ...BEBOP, episodes: 1, status: 'FINISHED' }), {
    picker: 'none',
    aired: 0,
  })
  // TV short and ONA series have episode rooms, as TV does.
  for (const format of ['TV_SHORT', 'ONA'])
    assert.equal(roomsOf({ ...BEBOP, format, status: 'FINISHED' }).picker, 'short', format)
  assert.equal(opens(AKIRA, '?ep=all'), 'anime:47:all')
  assert.equal(opens(AKIRA, '?ep=1'), null)
})

test('a series whose status a list’s copy lacks waits for it, and its episodes join once it comes', () => {
  // A card opened from a list: no status, nothing airing, so the chat asks for the title.
  assert.deepEqual(roomsOf(BEBOP), { picker: 'waiting', aired: 0 })
  assert.equal(airedOf(BEBOP), undefined)
  // Meanwhile, ?ep=all is still General's.
  assert.equal(opens(BEBOP, '?ep=all'), 'anime:1:all')
  assert.deepEqual(roomsOf({ ...BEBOP, status: 'FINISHED' }), { picker: 'short', aired: 26 })
  // A series announced with no schedule waits too, then stays General only.
  const announced = { ...THE_ONE_PIECE, format: 'TV' }
  assert.deepEqual(roomsOf(announced), { picker: 'waiting', aired: 0 })
  assert.deepEqual(roomsOf({ ...announced, status: 'NOT_YET_RELEASED' }), {
    picker: 'none',
    aired: 0,
  })
})

test('THE ONE PIECE, as the recordings have it (no format), has General only before and after its status', () => {
  assert.deepEqual(roomsOf(THE_ONE_PIECE), { picker: 'none', aired: 0 })
  for (const status of ['NOT_YET_RELEASED', null])
    assert.deepEqual(roomsOf({ ...THE_ONE_PIECE, status }), { picker: 'none', aired: 0 })
})

test('no room past what the server’s key holds: an episode of at most 5 digits', () => {
  assert.equal(airedOf({ ...BEBOP, episodes: 123_456, status: 'FINISHED' }), 99_999)
  assert.equal(airedOf({ ...ONE_PIECE, nextAiringEpisode: { episode: 200_000 } }), 99_999)
  assert.equal(opens({ ...ONE_PIECE, nextAiringEpisode: { episode: 200_000 } }, '?ep=100000'), null)
})

test('a title still airing has its run airing, by its schedule; one finished with nothing airing, finished; any other, none', () => {
  assert.equal(runOf(ONE_PIECE), 'airing')
  // Its schedule decides, whatever its status says, as airedOf's does.
  for (const status of [undefined, null, 'RELEASING', 'FINISHED', 'HIATUS'])
    assert.equal(runOf({ ...ONE_PIECE, status }), 'airing', String(status))
  assert.equal(runOf(FRIEREN), 'finished')
  // Cancelled, on hiatus, releasing with no schedule, not released, not known, or not given yet.
  for (const status of ['CANCELLED', 'HIATUS', 'RELEASING', 'NOT_YET_RELEASED', null, undefined])
    assert.equal(runOf({ ...FRIEREN, status }), null, String(status))
})

test('past 100 aired, the strip holds one hundred at a time: the open room’s, else the newest of a title still airing, else the first', () => {
  // 100 aired is one hundred, 1 to 100; 101 is two, the second only episode 101.
  assert.equal(hundredsIn(26), 1)
  assert.equal(hundredsIn(100), 1)
  assert.equal(hundredsIn(101), 2)
  assert.equal(hundredsIn(1180), 12)
  assert.deepEqual(spanOf(28, 0), { from: 1, to: 28 })
  assert.deepEqual(spanOf(100, 0), { from: 1, to: 100 })
  assert.deepEqual(spanOf(101, 0), { from: 1, to: 100 })
  assert.deepEqual(spanOf(101, 1), { from: 101, to: 101 })
  assert.deepEqual(spanOf(1180, 11), { from: 1101, to: 1180 })
  assert.deepEqual(spanOf(1180, 3), { from: 301, to: 400 })
  // The open room's hundred: episode 100 is in the first, 101 in the second.
  for (const [room, hundred] of [
    [1, 0],
    [100, 0],
    [101, 1],
    [200, 1],
    [201, 2],
    [1152, 11],
    [1180, 11],
  ] as const)
    assert.equal(hundredOf(1180, room, 'airing'), hundred, String(room))
  // With General or no room open: a title still airing shows its newest hundred, any other its
  // first; a title of 100 or fewer has one.
  for (const room of ['all', null] as const) {
    assert.equal(hundredOf(1180, room, 'airing'), 11)
    assert.equal(hundredOf(1180, room, 'finished'), 0)
    assert.equal(hundredOf(1180, room, null), 0)
    assert.equal(hundredOf(100, room, 'airing'), 0)
  }
  assert.equal(hundredOf(28, 5, 'finished'), 0)
})

test('JUMP takes an aired episode’s number, and says why it takes nothing else', () => {
  assert.equal(jumpTo(28, '5'), 5)
  assert.equal(jumpTo(28, ' 28 '), 28)
  assert.equal(jumpTo(28, '1'), 1)
  // A leading zero is still the number.
  assert.equal(jumpTo(28, '05'), 5)
  assert.equal(jumpTo(1180, '1180'), 1180)
  for (const text of ['', '   ']) assert.equal(jumpTo(28, text), 'empty', JSON.stringify(text))
  // 0, past the newest, and anything but a whole number written in digits.
  for (const text of ['0', '29', '1000', '-5', '5.0', '1e1', 'abc', '5a', '+5', '٥'])
    assert.equal(jumpTo(28, text), 'out', text)
})
