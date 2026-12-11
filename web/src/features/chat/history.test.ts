import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import {
  askPage,
  GIVE_UP_MS,
  JOIN_MS,
  merge,
  roomStore,
  timeOf,
  WAKING_MS,
  type Message,
  type RoomState,
} from './history.ts'

/** A message of id `id`, from `handle`, written then. */
const message = (id: number, handle = 'aki', createdAt = '2026-12-05T10:00:00.000Z'): Message => ({
  id,
  roomKey: 'anime:1:ep:5',
  handle,
  body: `message ${id}`,
  spoiler: false,
  createdAt,
})
const ids = (messages: Message[]) => messages.map(({ id }) => id)
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => message(from + i))

test('merging pages keeps each id once, oldest first, where they meet and where they overlap', () => {
  assert.deepEqual(ids(merge(range(1, 3), range(4, 6))), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(ids(merge(range(1, 4), range(3, 6))), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(ids(merge(range(3, 6), range(1, 4))), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(
    ids(merge([message(2), message(5)], [message(1), message(5), message(9)])),
    [1, 2, 5, 9],
  )
  assert.deepEqual(ids(merge([], range(1, 2))), [1, 2])
  assert.deepEqual(ids(merge(range(1, 2), [])), [1, 2])
  // Where both hold a message, the newer list's copy is kept.
  const edited = { ...message(4), body: 'newer' }
  assert.equal(merge(range(1, 4), [edited])[3].body, 'newer')
})

/** A fetch that answers `status` with `body`, noting each address asked. */
function answering(status: number, body: unknown, asked: string[] = []) {
  return (async (address: string) => {
    asked.push(address)
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
}

test('a page comes oldest first, with its nextBefore; ?before= asks for the page older than it', async () => {
  const asked: string[] = []
  const signal = new AbortController().signal
  const newest = range(51, 100).toReversed()
  assert.deepEqual(
    await askPage(
      'http://chat.test',
      'anime:1:ep:5',
      null,
      signal,
      answering(200, { messages: newest, nextBefore: 51 }, asked),
    ),
    { messages: range(51, 100), nextBefore: 51 },
  )
  await askPage(
    'http://chat.test',
    'anime:1:ep:5',
    51,
    signal,
    answering(200, { messages: [], nextBefore: null }, asked),
  )
  assert.deepEqual(asked, [
    'http://chat.test/rooms/anime:1:ep:5/messages',
    'http://chat.test/rooms/anime:1:ep:5/messages?before=51',
  ])
})

test('a failure says why: no answer, a busy or broken server, a refusal by its code, or an answer of the wrong shape', async () => {
  const signal = new AbortController().signal
  const ask = (fetcher: typeof fetch) =>
    askPage('http://chat.test', 'anime:1:all', null, signal, fetcher)
  const unreachable = { kind: 'unreachable' }
  assert.deepEqual(
    await ask((async () => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch),
    unreachable,
  )
  assert.deepEqual(
    await ask(answering(429, { error: 'rate-limited', retryAfterMs: 900 })),
    unreachable,
  )
  assert.deepEqual(await ask(answering(500, { error: 'server-error' })), unreachable)
  assert.deepEqual(await ask(answering(400, { error: 'invalid' })), {
    kind: 'refused',
    code: 'invalid',
  })
  assert.deepEqual(await ask(answering(404, { error: 'not-found' })), {
    kind: 'refused',
    code: 'not-found',
  })
  assert.deepEqual(await ask(answering(200, { messages: [{ id: 'one' }], nextBefore: null })), {
    kind: 'refused',
    code: 'server-error',
  })
  assert.deepEqual(await ask(answering(200, 'not json at all')), {
    kind: 'refused',
    code: 'server-error',
  })
})

test('offline, the failure says so', async (t) => {
  // Node's navigator says nothing of being online, as a browser's does.
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  t.after(() => Reflect.deleteProperty(navigator, 'onLine'))
  assert.deepEqual(
    await askPage(
      'http://chat.test',
      'anime:1:all',
      null,
      new AbortController().signal,
      (async () => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch,
    ),
    { kind: 'offline' },
  )
})

// A fetch that never answers on its own: it waits for its signal, as one to a sleeping host does.
const silent = (async (_: string, { signal }: RequestInit = {}) =>
  new Promise((_, reject) =>
    signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
  )) as typeof fetch

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
afterEach(() => mock.timers.reset())

/** Lets the store's promises settle, its timers held. */
const settled = () => new Promise((resolve) => setImmediate(resolve))

test('without an answer the room says the chat may be waking at 3 s, and that it can’t be reached at 75 s; Try again asks again', async () => {
  const states: RoomState['phase'][] = []
  let fetcher = silent
  const room = roomStore(
    'http://chat.test',
    'anime:1:all',
    (state) => states.push(state.phase),
    (...args) => fetcher(...args),
  )
  mock.timers.tick(WAKING_MS - 1)
  await settled()
  assert.deepEqual(states, [])
  mock.timers.tick(1)
  await settled()
  assert.deepEqual(states, ['waking'])
  mock.timers.tick(GIVE_UP_MS - WAKING_MS - 1)
  await settled()
  assert.deepEqual(states, ['waking'])
  mock.timers.tick(1)
  await settled()
  assert.deepEqual(states, ['waking', 'failed'])
  fetcher = answering(200, { messages: [message(1)], nextBefore: null })
  room.retry()
  await settled()
  assert.deepEqual(states, ['waking', 'failed', 'loading', 'ready'])
})

test('Show earlier messages adds the older page above, by nextBefore, each message once', async () => {
  const pages: Record<string, unknown> = {
    'http://chat.test/rooms/anime:1:all/messages': {
      messages: range(71, 120).toReversed(),
      nextBefore: 71,
    },
    'http://chat.test/rooms/anime:1:all/messages?before=71': {
      messages: range(21, 70).toReversed(),
      nextBefore: 21,
    },
    'http://chat.test/rooms/anime:1:all/messages?before=21': {
      messages: range(1, 20).toReversed(),
      nextBefore: null,
    },
  }
  let state: RoomState | undefined
  const room = roomStore(
    'http://chat.test',
    'anime:1:all',
    (now) => (state = now),
    (async (address: string) =>
      new Response(JSON.stringify(pages[address]), { status: 200 })) as typeof fetch,
  )
  await settled()
  assert.deepEqual(ids(state!.messages), ids(range(71, 120)))
  await room.earlier()
  assert.deepEqual([ids(state!.messages), state!.nextBefore], [ids(range(21, 120)), 21])
  await room.earlier()
  assert.deepEqual([ids(state!.messages), state!.nextBefore], [ids(range(1, 120)), null])
})

test('a room stopped while its page is out drops the answer', async () => {
  const states: string[] = []
  let answer: (response: Response) => void = () => {}
  const room = roomStore(
    'http://chat.test',
    'anime:1:all',
    (state) => states.push(state.phase),
    (() => new Promise<Response>((resolve) => (answer = resolve))) as typeof fetch,
  )
  room.stop()
  answer(new Response(JSON.stringify({ messages: [], nextBefore: null })))
  await settled()
  mock.timers.tick(GIVE_UP_MS)
  await settled()
  assert.deepEqual(states, [])
})

test('a message’s time: now, minutes, hours, then its date, and the full date and time to hear', () => {
  const at = Date.parse('2026-12-05T12:00:00.000Z')
  const ago = (ms: number) => new Date(at - ms).toISOString()
  assert.equal(timeOf(ago(30_000), at).shown, 'now')
  assert.equal(timeOf(ago(5 * 60_000), at).shown, '5 min')
  assert.equal(timeOf(ago(3 * 3_600_000 + 59 * 60_000), at).shown, '3 h')
  assert.match(timeOf(ago(2 * 86_400_000), at).shown, /\b3\b/)
  assert.doesNotMatch(timeOf(ago(2 * 86_400_000), at).shown, /2026/)
  assert.match(timeOf('2025-06-01T12:00:00.000Z', at).shown, /2025/)
  assert.match(timeOf(ago(5 * 60_000), at).heard, /2026/)
  // A clock a little behind the server's says now, never a time to come.
  assert.equal(timeOf(ago(-20_000), at).shown, 'now')
})

/**
 * A fetch whose answers come as the test says: `asked` holds each address asked, and `answer`
 * answers the oldest still waiting. One whose signal stops it stops waiting.
 */
function answeredByHand() {
  const asked: string[] = []
  const waiting: ((response: Response) => void)[] = []
  const fetcher = ((address: string, { signal }: RequestInit = {}) => {
    asked.push(address)
    return new Promise<Response>((resolve, reject) => {
      waiting.push(resolve)
      signal?.addEventListener('abort', () => {
        waiting.splice(waiting.indexOf(resolve), 1)
        reject(new DOMException('aborted', 'AbortError'))
      })
    })
  }) as typeof fetch
  // Answers the one asked `at`th of those still waiting, the oldest by default.
  const answer = async (messages: Message[], nextBefore: number | null = null, at = 0) => {
    waiting.splice(at, 1)[0](
      new Response(JSON.stringify({ messages: messages.toReversed(), nextBefore }), {
        status: 200,
      }),
    )
    await settled()
  }
  return { asked, fetcher, answer }
}

test('a message come live joins in id order, once: come live twice, or live and in a page', async () => {
  const { fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  assert.equal(room.live(message(5)), true)
  assert.equal(room.live({ ...message(6), roomKey: 'anime:1:ep:6' }), false, "another room's")
  await answer(range(3, 5))
  assert.deepEqual(ids(state!.messages), [3, 4, 5])
  assert.equal(room.live(message(7)), true)
  assert.equal(room.live(message(6)), true)
  assert.deepEqual(ids(state!.messages), [3, 4, 5, 6, 7])
  room.stop()
  assert.equal(room.live(message(8)), false, 'a stopped room took a message')
})

test('a join answered after the newest page was asked asks for it again once it has come, and merges it by id with what came live', async () => {
  const { asked, fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  room.joined()
  room.live(message(4))
  assert.equal(asked.length, 1, 'asked again before the first page came')
  // The first page was read before the socket joined, so it lacks 3, sent between.
  await answer(range(1, 2))
  assert.equal(asked.length, 2, "the newest page wasn't asked for again")
  assert.equal(state!.phase, 'ready')
  await answer(range(1, 4))
  assert.deepEqual(ids(state!.messages), [1, 2, 3, 4])
  // Joined again on a new connection, as after a drop: asked for again at once.
  room.joined()
  assert.equal(asked.length, 3)
  await answer(range(1, 5))
  assert.deepEqual(ids(state!.messages), [1, 2, 3, 4, 5])
  room.stop()
})

test('a newest page asked for after the join’s answer is not asked for again', async () => {
  const { asked, fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  room.joined()
  // The first page fails; Try again asks after the join, and misses nothing.
  mock.timers.tick(GIVE_UP_MS)
  await settled()
  assert.equal(state!.phase, 'failed')
  room.retry()
  await answer(range(1, 2))
  assert.deepEqual([state!.phase, asked.length], ['ready', 2])
  room.stop()
})

test('a message hidden while the socket was out is gone once the room is joined again; what came meanwhile is added, and what came live as the page was on its way stays', async () => {
  const { fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  await answer(range(1, 5))
  // Out, and in again: 3 was hidden after reports meanwhile, and 6 posted. 7 comes live as the
  // page is on its way, after the server read it.
  room.joined()
  room.live(message(7))
  await answer([...range(1, 2), ...range(4, 6)])
  assert.deepEqual(ids(state!.messages), [1, 2, 4, 5, 6, 7])
  // The page's reach is from its oldest up, while there are older pages: a message shown older
  // than that, from Show earlier messages, is not the page's to take out.
  room.joined()
  await answer(range(5, 7), 4)
  assert.deepEqual(ids(state!.messages), [1, 2, 4, 5, 6, 7])
  // Every message hidden: an empty room takes them all out.
  room.joined()
  await answer([])
  assert.deepEqual(ids(state!.messages), [])
  room.stop()
})

test('of two newest pages asked for one after the other, only the later counts, whichever comes last', async () => {
  const waiting: ((response: Response) => void)[] = []
  const fetcher = (() => new Promise<Response>((resolve) => waiting.push(resolve))) as typeof fetch
  const page = (messages: Message[]) =>
    new Response(JSON.stringify({ messages: messages.toReversed(), nextBefore: null }))
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  waiting[0](page(range(1, 3)))
  await settled()
  room.joined()
  room.joined()
  // The later page, which has 4, comes first; the earlier, read before 4 was posted, after it.
  waiting[2](page(range(1, 4)))
  await settled()
  waiting[1](page(range(1, 3)))
  await settled()
  assert.deepEqual(ids(state!.messages), [1, 2, 3, 4])
  room.stop()
})

test('more than a page posted while the socket was out: what showed below the newest page goes, and Show earlier messages brings back all between, each once', async () => {
  const { asked, fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  await answer(range(51, 100), 51)
  // Fewer than a page posted while out: the newest page reaches what shows, and all of it stays.
  room.joined()
  await answer(range(61, 110), 61)
  assert.deepEqual([ids(state!.messages), state!.nextBefore], [ids(range(51, 110)), 51])
  // An older page asked for before the socket drops, still on its way as it joins again.
  void room.earlier()
  // Out, and in again: 70 posted meanwhile, more than the newest page's 50, so 111 to 130 are in
  // no page the room has.
  room.joined()
  await answer(range(131, 180), 131, 1)
  assert.deepEqual([ids(state!.messages), state!.nextBefore], [ids(range(131, 180)), 131])
  // The older page, from below the gap, comes last, and changes nothing.
  await answer(range(1, 50), null)
  assert.deepEqual([ids(state!.messages), state!.nextBefore], [ids(range(131, 180)), 131])
  void room.earlier()
  assert.equal(asked.at(-1), 'http://chat.test/rooms/anime:1:ep:5/messages?before=131')
  await answer(range(81, 130), 81)
  void room.earlier()
  await answer(range(31, 80), 31)
  void room.earlier()
  await answer(range(1, 30), null)
  assert.deepEqual([ids(state!.messages), state!.nextBefore], [ids(range(1, 180)), null])
  // And again, after a gap was filled.
  room.joined()
  await answer(range(141, 190), 141)
  assert.deepEqual([ids(state!.messages), state!.nextBefore], [ids(range(1, 190)), null])
  room.stop()
})

test('a newest page asked for again that fails is asked for again after 2, 4, 8 s, until it comes, with what came while the socket was out', async () => {
  const asked: string[] = []
  const page = (messages: Message[]) =>
    new Response(JSON.stringify({ messages: messages.toReversed(), nextBefore: null }))
  const busy = () => new Response(JSON.stringify({ error: 'rate-limited' }), { status: 429 })
  const replies = [
    () => page(range(1, 2)),
    busy,
    () => new Response(JSON.stringify({ error: 'server-error' }), { status: 500 }),
    () => Promise.reject(new TypeError('Failed to fetch')),
    () => page(range(1, 5)),
    busy,
    busy,
  ]
  const fetcher = (async (address: string) => {
    asked.push(address)
    return replies.shift()!()
  }) as typeof fetch
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  await settled()
  // Out, and in again: 3 and 4 posted meanwhile. The newest page, asked for again, is refused.
  room.joined()
  await settled()
  assert.equal(asked.length, 2)
  room.live(message(5))
  const after = async (ms: number) => {
    mock.timers.tick(ms)
    await settled()
    return asked.length
  }
  assert.equal(await after(1_999), 2, 'asked again before 2 s')
  assert.equal(await after(1), 3, 'not asked again at 2 s')
  assert.equal(await after(3_999), 3, 'asked again before 4 s')
  // Joined again meanwhile, on another connection: asked for at once, and only then.
  room.joined()
  await settled()
  assert.equal(asked.length, 4)
  assert.equal(await after(1), 4, 'asked again by the wait before')
  assert.equal(await after(7_998), 4, 'asked again before 8 s')
  assert.equal(await after(1), 5, 'not asked again at 8 s')
  assert.deepEqual(
    [ids(state!.messages), state!.phase, state!.failure],
    [[1, 2, 3, 4, 5], 'ready', null],
  )
  assert.equal(await after(60_000), 5, 'asked again once the page came')
  // Refused again later: the waits start over at 2 s, and end as the room does.
  room.joined()
  await settled()
  assert.equal(await after(1_999), 6)
  assert.equal(await after(1), 7, 'the waits didn’t start over')
  room.stop()
  assert.equal(await after(60_000), 7, 'asked again after the room ended')
})

test('a room whose first page failed asks for it again as its join is answered; a message come live meanwhile is not said to show until the page comes', async () => {
  const { asked, fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  mock.timers.tick(GIVE_UP_MS)
  await settled()
  assert.equal(state!.phase, 'failed')
  assert.equal(room.live(message(3)), false, 'said to show while the room shows its failure')
  // The socket joins, as the network comes back: chat can be reached again.
  room.joined()
  assert.deepEqual([state!.phase, asked.length], ['loading', 2])
  await answer(range(1, 2))
  // Asked for after the join, the page misses nothing, and is not asked for again.
  assert.deepEqual([state!.phase, ids(state!.messages), asked.length], ['ready', [1, 2, 3], 2])
  assert.equal(room.live(message(4)), true)
  room.stop()
})

test('a room opened with the socket connected asks for its first page once its join is answered, once; or after JOIN_MS, and again after the join', async () => {
  const { asked, fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher, true)
  mock.timers.tick(JOIN_MS - 1)
  await settled()
  assert.equal(asked.length, 0, 'asked before the join was answered')
  room.joined()
  assert.equal(asked.length, 1)
  await answer(range(1, 3))
  mock.timers.tick(GIVE_UP_MS)
  await settled()
  assert.deepEqual([state!.phase, ids(state!.messages), asked.length], ['ready', [1, 2, 3], 1])
  room.stop()
  // No answer within JOIN_MS, as when the socket drops meanwhile: asked for then, and again after
  // the join, as a page asked for before it may miss a message.
  const late = answeredByHand()
  const slow = roomStore(
    'http://chat.test',
    'anime:1:ep:5',
    (now) => (state = now),
    late.fetcher,
    true,
  )
  mock.timers.tick(JOIN_MS)
  assert.equal(late.asked.length, 1, 'not asked once JOIN_MS had passed')
  slow.joined()
  await late.answer(range(1, 3))
  assert.equal(late.asked.length, 2, 'not asked again after the join')
  slow.stop()
  // A room closed before its join was answered asks for nothing.
  const closed = answeredByHand()
  roomStore('http://chat.test', 'anime:1:ep:5', () => {}, closed.fetcher, true).stop()
  mock.timers.tick(JOIN_MS)
  assert.equal(closed.asked.length, 0, 'a closed room asked')
})

test('hide(id) replaces a shown message in place with no body or spoiler flag, prevents live or in-flight resurrection across first/earlier/catchUp, and catch-up removes it', async () => {
  const { fetcher, answer } = answeredByHand()
  let state: RoomState | undefined
  const room = roomStore('http://chat.test', 'anime:1:ep:5', (now) => (state = now), fetcher)
  // Hide id 9 while the first page is still in flight: first() must omit 9 when it lands.
  room.hide(9)
  await answer([message(1), { ...message(2), spoiler: true }, message(3), message(9)], 1)
  assert.deepEqual(ids(state!.messages), [1, 2, 3])

  // Hide spoiler message 2 in place: keeps its slot as hidden, clears body AND spoiler flag.
  room.hide(2)
  assert.deepEqual(
    state!.messages.map(({ id, body, spoiler, hidden }) => ({
      id,
      body,
      spoiler,
      hidden: Boolean(hidden),
    })),
    [
      { id: 1, body: 'message 1', spoiler: false, hidden: false },
      { id: 2, body: '', spoiler: false, hidden: true },
      { id: 3, body: 'message 3', spoiler: false, hidden: false },
    ],
  )
  // Duplicate hide(2) is a no-op.
  const sameRef = state!.messages
  room.hide(2)
  assert.equal(state!.messages, sameRef)

  // A live copy of an already-hidden message (shown OR unknown) is ignored and never brings words back.
  assert.equal(room.live(message(2)), false)
  assert.equal(state!.messages.find(({ id }) => id === 2)?.hidden, true)
  room.hide(99)
  assert.equal(room.live(message(99)), false)
  assert.equal(
    state!.messages.some(({ id }) => id === 99),
    false,
  )

  // An earlier() page containing an id hidden while in flight omits it.
  const loadingEarlier = room.earlier()
  room.hide(10)
  await answer([message(10), message(11)], null)
  await loadingEarlier
  assert.deepEqual(ids(state!.messages), [1, 2, 3, 11])

  // A message arriving live while catchUp() is in flight, then hidden before catchUp resolves,
  // must NOT be kept via cameLive.
  room.joined()
  assert.equal(room.live(message(4)), true)
  room.hide(4)
  await answer([message(1), message(2), message(3), message(11)])
  assert.deepEqual(ids(state!.messages), [1, 3, 11])

  // Hiding after stop() is ignored.
  const stoppedMessages = state!.messages
  room.stop()
  room.hide(1)
  assert.equal(state!.messages, stoppedMessages)
})
