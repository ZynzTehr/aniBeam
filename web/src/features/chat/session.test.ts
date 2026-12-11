import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { roomStore, type Message } from './history.ts'
import {
  ANSWER_MS,
  chatSession,
  RECONNECTING_MS,
  RETRY_MS,
  SEND_MS,
  type Auth,
  type Link,
  type RoomSocket,
  type Token,
} from './session.ts'

// The most rooms the chat server lets one socket be in at once (server/src/sockets/rooms.ts).
const MAX_ROOMS = 5

/**
 * A socket and the chat server's side of it, as server/src/sockets/rooms.ts answers: a join puts
 * it in the room, refused past MAX_ROOMS, a leave takes it out. Each answer comes a turn of the
 * event loop later, as one over the network does, and a drop refuses those still out, as
 * socket.io-client does. `log` notes each connect, each join and leave sent, each answer, and the
 * most rooms the socket was in at once. `send` sends the socket a message:new, as the server does
 * a room's. Each connect sends the session's auth, kept in `sent`; the server refuses it with the
 * next code in `refusing`, if any, as its middleware does (connect_error, and no more tries by
 * itself), or else connects it. `active` is as socket.io-client's: true from connect() until the
 * client disconnects it, the server refuses it or ends it. Dropped beneath it, socket.io-client
 * waits to try again by itself, which a check does with back(), and connect() does nothing
 * meanwhile, as socket.io-client's does while it waits. A message:send is answered with the next of
 * `answers`, or never with none, when socket.io-client gives up on it after the timeout's ms.
 */
class FakeSocket implements RoomSocket {
  connected = false
  active = false
  rooms = new Set<string>()
  most = 0
  log: string[] = []
  sent: object[] = []
  refusing: string[] = []
  answers: object[] = []
  #auth: Auth
  #waiting = false
  #listeners = new Map<string, ((payload?: unknown) => void)[]>()
  #out = new Set<(reason: Error) => void>()

  /** With no auth, as a socket.io-client socket made with none, it sends none. */
  constructor(auth: Auth = (send) => send({})) {
    this.#auth = auth
  }

  on(event: string, listener: (payload?: unknown) => void) {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener])
  }
  #emit(event: string, payload?: unknown) {
    for (const listener of this.#listeners.get(event) ?? []) listener(payload)
  }
  send(message: unknown) {
    this.#emit('message:new', message)
  }
  hide(payload: unknown) {
    this.#emit('message:hidden', payload)
  }
  connect() {
    if (this.connected || this.#waiting) return
    this.active = true
    this.log.push('connect')
    const open = () =>
      this.#auth((data) => {
        this.sent.push(data)
        const refused = this.refusing.shift()
        if (refused !== undefined) {
          this.active = false
          this.#emit('connect_error', new Error(refused))
          return
        }
        this.connected = true
        this.#emit('connect')
      })
    if (this.slow) this.#opening = open
    else open()
  }
  /**
   * While `slow`, a connect asks for the session's auth only once opened() is called, as
   * socket.io-client does once its connection has opened.
   */
  slow = false
  #opening: (() => void) | null = null
  opened() {
    const open = this.#opening
    this.#opening = null
    open?.()
  }
  disconnect() {
    this.active = false
    this.#waiting = false
    if (this.connected) this.#close('io client disconnect')
  }
  /**
   * The connection lost beneath it (transport close): socket.io-client waits, then connects it
   * again by itself, which a check does with back().
   */
  drop() {
    this.#waiting = true
    this.#close('transport close')
  }
  /** socket.io-client trying again by itself, its wait over. */
  back() {
    this.#waiting = false
    this.connect()
  }
  /** Ended by the server, as its expiry timer does: socket.io-client never connects it again. */
  end() {
    this.active = false
    this.#close('io server disconnect')
  }
  /** A try that failed beneath it, as with the network down: socket.io-client tries again. */
  fail() {
    this.#waiting = true
    this.#emit('connect_error', new Error('websocket error'))
  }
  // The server forgets the socket's rooms, and answers still out never come.
  #close(reason: string) {
    this.connected = false
    this.rooms.clear()
    for (const refuse of this.#out) refuse(new Error('socket has been disconnected'))
    this.#out.clear()
    this.#emit('disconnect', reason)
  }
  timeout(ms: number) {
    return {
      emitWithAck: (
        event: 'join' | 'leave' | 'message:send' | 'message:report',
        {
          roomKey,
          body,
          spoiler,
          id,
          reason,
        }: { roomKey?: string; body?: string; spoiler?: boolean; id?: number; reason?: string },
      ) =>
        new Promise<unknown>((resolve, reject) => {
          if (event === 'message:send') {
            this.log.push(`send ${roomKey} ${body}${spoiler ? ' [spoiler]' : ''}`)
            const answer = this.answers.shift()
            if (answer) setImmediate(() => resolve(answer))
            else setTimeout(() => reject(new Error('operation has timed out')), ms)
            return
          }
          if (event === 'message:report') {
            this.log.push(`report ${id} ${reason}`)
            const answer = this.answers.shift()
            if (answer) setImmediate(() => resolve(answer))
            else setTimeout(() => reject(new Error('operation has timed out')), ms)
            return
          }
          this.log.push(`${event} ${roomKey}`)
          this.#out.add(reject)
          setImmediate(() => {
            if (!this.#out.delete(reject)) return
            const key = roomKey as string
            let answer: object = { ok: true }
            if (event === 'leave') this.rooms.delete(key)
            else if (!this.rooms.has(key) && this.rooms.size >= MAX_ROOMS)
              answer = { error: 'too-many-rooms' }
            else this.rooms.add(key)
            this.most = Math.max(this.most, this.rooms.size)
            this.log.push(`answered ${event} ${roomKey}`)
            resolve(answer)
          })
        }),
    }
  }
}

/** Lets every answer out come, and what the session does after each. */
async function settled() {
  for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve))
}

/**
 * A session whose sockets are fakes, kept in `sockets`, the rooms it said it is in, and what it
 * said of its socket, the last in `link()`; its tokens from `token`, if given.
 */
function session(token?: Token) {
  const sockets: FakeSocket[] = []
  const joined: (string | null)[] = []
  const links: Link[] = []
  const made = chatSession(
    (auth) => {
      const socket = new FakeSocket(auth)
      sockets.push(socket)
      return socket
    },
    (room) => joined.push(room),
    { link: (link) => links.push(link), token },
  )
  const open = () => sockets.filter((socket) => socket.connected).length
  const link = () => links.at(-1) ?? { line: null, signedOut: false }
  return { session: made, sockets, joined, open, links, link }
}

const ROOM = (episode: number) => `anime:154587:ep:${episode}`

test('start, start, stop, stop leaves one socket open, then none: React runs the effect twice in development', () => {
  const { session: chat, sockets, open } = session()
  chat.start()
  chat.start()
  assert.deepEqual([sockets.length, open()], [1, 1])
  chat.stop()
  assert.deepEqual([sockets.length, open()], [1, 0])
  chat.stop()
  assert.deepEqual([sockets.length, open()], [1, 0])
  // Started again, as React's second run does: a socket of its own, the one before still closed.
  chat.start()
  assert.deepEqual([sockets.length, open()], [2, 1])
  chat.stop()
  assert.equal(open(), 0)
})

test('the room asked for is joined once the socket connects, and said to be joined once its join is answered', async () => {
  const { session: chat, sockets, joined } = session()
  chat.room(ROOM(5))
  assert.equal(sockets.length, 0, 'a room asked for opens no socket by itself')
  chat.start()
  assert.deepEqual(joined, [], 'joined before the server answered')
  await settled()
  assert.deepEqual(joined, [ROOM(5)])
  assert.deepEqual([...sockets[0].rooms], [ROOM(5)])
})

test('ten quick presses: never more than 2 rooms at once, the last press wins, and each room is left only after the next one’s join is answered', async () => {
  const { session: chat, sockets, joined } = session()
  chat.start()
  chat.room(ROOM(1))
  await settled()
  for (let episode = 2; episode <= 11; episode++) chat.room(ROOM(episode))
  await settled()
  const [socket] = sockets
  assert.deepEqual([...socket.rooms], [ROOM(11)], 'the last press lost')
  assert.equal(joined.at(-1), ROOM(11))
  assert.ok(socket.most <= 2, `the socket was in ${socket.most} rooms at once`)
  // One join out at a time, and each leave of a room after the answer to the join that took its
  // place: a reader is never out of every room on the way.
  const log = socket.log
  for (const [i, line] of log.entries()) {
    const [event, room] = line.split(' ')
    if (event === 'join')
      assert.ok(
        !log
          .slice(0, i)
          .some(
            (before, j) =>
              before.startsWith('join ') && !log.slice(j, i).includes(`answered ${before}`),
          ),
        `a join was sent while another was out: ${log.slice(0, i + 1).join(', ')}`,
      )
    if (event === 'leave') {
      const next = log.findLastIndex((before, j) => j < i && before.startsWith('answered join '))
      assert.ok(
        next >= 0 && log[next] !== `answered join ${room}`,
        `${room} left before a join was answered`,
      )
    }
  }
  // The presses between the first answer and the last were never joined.
  assert.ok(
    log.filter((line) => line.startsWith('join ')).length < 10,
    `every press was joined: ${log.join(', ')}`,
  )
})

test('presses while the socket is still connecting join only the last', async () => {
  const { session: chat, sockets, joined } = session()
  for (let episode = 1; episode <= 10; episode++) chat.room(ROOM(episode))
  chat.start()
  await settled()
  assert.deepEqual(sockets[0].log, ['connect', `join ${ROOM(10)}`, `answered join ${ROOM(10)}`])
  assert.deepEqual(joined, [ROOM(10)])
})

test('asked for no room, the socket leaves the one it is in', async () => {
  const { session: chat, sockets, joined } = session()
  chat.start()
  chat.room(ROOM(3))
  await settled()
  chat.room(null)
  await settled()
  assert.deepEqual(joined, [ROOM(3), null])
  assert.deepEqual([...sockets[0].rooms], [])
})

test('a dropped socket is in no room; as it connects again it joins the room asked for again', async () => {
  const { session: chat, sockets, joined } = session()
  chat.start()
  chat.room(ROOM(3))
  await settled()
  const [socket] = sockets
  socket.drop()
  assert.deepEqual(joined, [ROOM(3), null])
  socket.back()
  await settled()
  assert.deepEqual(joined, [ROOM(3), null, ROOM(3)])
  assert.deepEqual([...socket.rooms], [ROOM(3)])
})

test('a join out as the socket drops counts for nothing, and the room is joined again on the next connect', async () => {
  const { session: chat, sockets, joined } = session()
  chat.start()
  chat.room(ROOM(3))
  const [socket] = sockets
  socket.drop()
  await settled()
  assert.deepEqual(joined, [])
  socket.back()
  await settled()
  assert.deepEqual(joined, [ROOM(3)])
})

test('stopped, the session says it is in no room, and a join answered after counts for nothing', async () => {
  const { session: chat, sockets, joined } = session()
  chat.start()
  chat.room(ROOM(3))
  await settled()
  chat.room(ROOM(4))
  chat.stop()
  await settled()
  assert.deepEqual(joined, [ROOM(3), null])
  assert.equal(sockets[0].connected, false)
})

/** A message of id `id` in the room `roomKey`, as the server sends it. */
const message = (id: number, roomKey: string): Message => ({
  id,
  roomKey,
  handle: 'aki',
  body: `message ${id}`,
  spoiler: false,
  createdAt: '2026-12-06T10:00:00.000Z',
})

test('the session says whether its socket is connected, so a room opened then waits for its join', async () => {
  const { session: chat, sockets } = session()
  assert.equal(chat.connected(), false, 'before start')
  chat.start()
  const [socket] = sockets
  assert.equal(chat.connected(), socket.connected)
  await settled()
  assert.equal(chat.connected(), true)
  socket.drop()
  assert.equal(chat.connected(), false, 'dropped')
  socket.back()
  await settled()
  assert.equal(chat.connected(), true)
  chat.stop()
  assert.equal(chat.connected(), false, 'stopped')
})

test('a room’s listener hears its new messages, and each answer to its join; another room’s messages, and anything not a message, never', async () => {
  const { session: chat, sockets } = session()
  const heard: string[] = []
  chat.start()
  chat.room(ROOM(3))
  const stop = chat.listen(ROOM(3), {
    message: ({ id }) => heard.push(`message ${id}`),
    joined: () => heard.push('joined'),
  })
  await settled()
  const [socket] = sockets
  socket.send(message(1, ROOM(3)))
  socket.send(message(2, ROOM(4)))
  socket.send({ id: 3, roomKey: ROOM(3) })
  socket.send(message(4, ROOM(3)))
  assert.deepEqual(heard, ['joined', 'message 1', 'message 4'])
  // A listener that comes once the room is joined hears so at once.
  const late: string[] = []
  chat.listen(ROOM(3), { message: () => {}, joined: () => late.push('joined') })
  assert.deepEqual(late, ['joined'])
  // Dropped and connected again, it hears the join's answer again.
  socket.drop()
  socket.back()
  await settled()
  assert.deepEqual(heard.at(-1), 'joined')
  stop()
  socket.send(message(5, ROOM(3)))
  assert.equal(heard.at(-1), 'joined', 'a listener stopped still heard')
})

test('switching rooms, the room before’s messages are dropped while the socket is still in it', async () => {
  const { session: chat, sockets } = session()
  const heard: number[] = []
  chat.start()
  chat.room(ROOM(3))
  chat.listen(ROOM(3), { message: ({ id }) => heard.push(id), joined: () => {} })
  chat.listen(ROOM(4), { message: ({ id }) => heard.push(id), joined: () => {} })
  await settled()
  chat.room(ROOM(4))
  const [socket] = sockets
  // The join of episode 4 is out, and the socket still in episode 3.
  socket.send(message(1, ROOM(3)))
  await settled()
  socket.send(message(2, ROOM(3)))
  socket.send(message(3, ROOM(4)))
  assert.deepEqual(heard, [3])
})

// Every way a socket stops (the plan's fixed choices 15 and 16). The session's timers run on a
// clock the check moves (`t.mock.timers`); the answers still come a turn of the event loop later.

/** The session's clock, the check's to move. */
const clock = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  return (ms: number) => t.mock.timers.tick(ms)
}

test('a transport close says Reconnecting once out for 1 s, never sooner, and nothing once connected again, in the room again', async (t) => {
  const tick = clock(t)
  const { session: chat, sockets, joined, link } = session()
  chat.start()
  chat.room(ROOM(3))
  await settled()
  const [socket] = sockets
  // Back within the second: nothing said.
  socket.drop()
  tick(RECONNECTING_MS - 1)
  socket.back()
  tick(1)
  assert.equal(link().line, null)
  await settled()
  // Out for the second: Reconnecting, until it connects again by itself.
  socket.drop()
  socket.fail()
  tick(RECONNECTING_MS - 1)
  assert.equal(link().line, null, 'Reconnecting came before 1 s')
  tick(1)
  assert.deepEqual(link().line, { kind: 'reconnecting' })
  socket.back()
  assert.equal(link().line, null)
  await settled()
  assert.deepEqual(joined, [ROOM(3), null, ROOM(3), null, ROOM(3)])
  assert.deepEqual([...socket.rooms], [ROOM(3)])
  assert.equal(sockets.length, 1)
})

test('a first connect that takes long says nothing: the room says what is happening', (t) => {
  const tick = clock(t)
  // A token that never comes: the socket never gets as far as connecting.
  const { session: chat, sockets, links } = session(() => new Promise(() => {}))
  chat.start()
  sockets[0].fail()
  tick(10 * RECONNECTING_MS)
  assert.deepEqual(links, [])
})

test('ended by the server (io server disconnect), the socket connects again at once and joins its room', async () => {
  const { session: chat, sockets, joined } = session()
  chat.start()
  chat.room(ROOM(3))
  await settled()
  const [socket] = sockets
  socket.end()
  assert.equal(socket.connected, true, 'the session left the socket ended')
  await settled()
  assert.deepEqual(joined, [ROOM(3), null, ROOM(3)])
  assert.deepEqual([...socket.rooms], [ROOM(3)])
  assert.equal(sockets.length, 1)
})

test('refused bad-token, it asks once for a fresh token; refused again, it connects signed out and says so', async () => {
  const asked: boolean[] = []
  const token: Token = async (fresh) => {
    asked.push(fresh)
    return fresh ? 'fresh' : 'stale'
  }
  // The token comes a moment after each connect, so each refusal is set before the server reads it.
  // A fresh token the server takes: signed in, and nothing said.
  const taken = session(token)
  taken.session.start()
  taken.sockets[0].refusing = ['bad-token']
  await settled()
  assert.deepEqual(asked, [false, true])
  assert.deepEqual(taken.sockets[0].sent, [{ token: 'stale' }, { token: 'fresh' }])
  assert.equal(taken.sockets[0].connected, true)
  assert.equal(taken.link().signedOut, false)
  // Refused with the fresh one too: it asks no more, and reads signed out, in its room, saying so.
  asked.length = 0
  const { session: chat, sockets, link } = session(token)
  chat.room(ROOM(3))
  chat.start()
  sockets[0].refusing = ['bad-token', 'bad-token']
  await settled()
  assert.deepEqual(asked, [false, true])
  assert.deepEqual(sockets[0].sent, [{ token: 'stale' }, { token: 'fresh' }, {}])
  assert.equal(sockets[0].connected, true, 'left with no socket')
  assert.equal(link().signedOut, true)
  assert.deepEqual([...sockets[0].rooms], [ROOM(3)])
})

test('refused server-error, it tries again at 2, 4, 8, 16 and 30 s, saying when, and again every 30 s; a connect starts the count again', (t) => {
  const tick = clock(t)
  const { session: chat, sockets, link } = session()
  chat.start()
  const [socket] = sockets
  const tries = () => socket.log.filter((line) => line === 'connect').length
  socket.drop()
  socket.refusing = ['too-many-connections', ...Array(6).fill('server-error')]
  socket.back()
  const waits = [...RETRY_MS, 30_000, 30_000]
  for (const [i, wait] of waits.entries()) {
    const code = i === 0 ? 'too-many-connections' : 'server-error'
    assert.deepEqual(link().line, { kind: 'refused', code, seconds: wait / 1000 })
    const before = tries()
    tick(wait - 1)
    assert.equal(tries(), before, `tried again before ${wait} ms`)
    tick(1)
    assert.equal(tries(), before + 1, `didn't try again at ${wait} ms`)
  }
  assert.equal(socket.connected, true)
  assert.equal(link().line, null)
  socket.drop()
  socket.refusing = ['server-error']
  socket.back()
  assert.deepEqual(link().line, { kind: 'refused', code: 'server-error', seconds: 2 })
})

test('Try again, and the tab come back to the front, connect at once: waiting after a refusal, or connecting again by itself', async (t) => {
  const tick = clock(t)
  const { session: chat, sockets, link } = session()
  chat.start()
  chat.room(ROOM(3))
  await settled()
  const [socket] = sockets
  socket.drop()
  socket.refusing = ['server-error']
  socket.back()
  assert.equal(link().line?.kind, 'refused')
  chat.reconnect()
  assert.equal(socket.connected, true, "Try again didn't connect at once")
  assert.equal(link().line, null)
  // Its wait was stopped: it doesn't try again at 2 s.
  const tries = socket.log.filter((line) => line === 'connect').length
  tick(RETRY_MS[0])
  assert.equal(socket.log.filter((line) => line === 'connect').length, tries)
  // Connecting again by itself, waiting on socket.io-client's own clock: at once too.
  socket.drop()
  socket.fail()
  tick(RECONNECTING_MS)
  assert.deepEqual(link().line, { kind: 'reconnecting' })
  chat.reconnect()
  assert.equal(socket.connected, true)
  assert.equal(link().line, null)
  await settled()
  assert.deepEqual([...socket.rooms], [ROOM(3)])
  // Connected, it does nothing.
  chat.reconnect()
  assert.equal(socket.log.filter((line) => line === 'connect').length, tries + 1)
})

test('stopped while waiting to try again, it never tries, and says nothing', (t) => {
  const tick = clock(t)
  const { session: chat, sockets, link } = session()
  chat.start()
  const [socket] = sockets
  socket.drop()
  socket.refusing = ['server-error']
  socket.back()
  chat.stop()
  assert.equal(link().line, null)
  tick(30_000)
  assert.equal(socket.log.filter((line) => line === 'connect').length, 2)
  assert.equal(socket.active, false)
})

test('a send goes once, its answer the message, which the room’s listeners hear as the sender’s own; a refusal comes back by its code', async () => {
  const { session: chat, sockets } = session()
  chat.start()
  chat.room(ROOM(5))
  await settled()
  const heard: [number, boolean | undefined][] = []
  chat.listen(ROOM(5), { message: (message, own) => heard.push([message.id, own]), joined() {} })
  const message: Message = {
    id: 7,
    roomKey: ROOM(5),
    handle: 'rei',
    body: 'Episode 5 was beautiful',
    spoiler: false,
    createdAt: '2026-12-07T10:00:00.000Z',
  }
  sockets[0].answers.push(
    { ok: true, message },
    { error: 'rate-limited', retryAfterMs: 4_200 },
    { error: 'message-blocked' },
  )
  assert.deepEqual(await chat.send(ROOM(5), 'Episode 5 was beautiful'), { message })
  assert.deepEqual(heard, [[7, true]])
  assert.deepEqual(await chat.send(ROOM(5), 'six'), { error: 'rate-limited', retryAfterMs: 4_200 })
  assert.deepEqual(await chat.send(ROOM(5), 'that ending'), { error: 'message-blocked' })
  assert.deepEqual(
    sockets[0].log.filter((line) => line.startsWith('send')),
    [
      `send ${ROOM(5)} Episode 5 was beautiful`,
      `send ${ROOM(5)} six`,
      `send ${ROOM(5)} that ending`,
    ],
  )
  assert.deepEqual(heard, [[7, true]], 'a refusal reached the room')
})

test('a send with no answer in 10 s says so, and is never sent again', async (t) => {
  const tick = clock(t)
  const { session: chat, sockets } = session()
  chat.start()
  let sent: unknown = null
  void chat.send(ROOM(5), 'hello?').then((answer) => (sent = answer))
  tick(SEND_MS - 1)
  await settled()
  assert.equal(sent, null, 'it gave up before 10 s')
  tick(1)
  await settled()
  assert.deepEqual(sent, { error: 'no-answer' })
  tick(60_000)
  await settled()
  assert.deepEqual(
    sockets[0].log.filter((line) => line.startsWith('send')),
    [`send ${ROOM(5)} hello?`],
    'the send went again',
  )
})

test('renew() connects the socket again at once, with the token of the moment, and joins its room again', async () => {
  let token: string | null = null
  const { session: chat, sockets, joined } = session(async () => token)
  chat.start()
  chat.room(ROOM(5))
  await settled()
  token = 'dev:rei'
  chat.renew()
  await settled()
  assert.equal(sockets.length, 1)
  assert.deepEqual(sockets[0].sent, [{}, { token: 'dev:rei' }])
  assert.deepEqual(joined, [ROOM(5), null, ROOM(5)])
  assert.equal(sockets[0].connected, true)
})

test('signing in, then out: renew() connects again with the token, then with none, joining the room again each time', async () => {
  let token: string | null = null
  const { session: chat, sockets, joined } = session(async () => token)
  chat.start()
  chat.room(ROOM(5))
  await settled()
  token = 'dev:rei'
  chat.renew()
  await settled()
  token = null
  chat.renew()
  await settled()
  assert.equal(sockets.length, 1)
  assert.deepEqual(sockets[0].sent, [{}, { token: 'dev:rei' }, {}])
  assert.deepEqual(sockets[0].log.filter((line) => line === 'connect').length, 3)
  assert.deepEqual(joined, [ROOM(5), null, ROOM(5), null, ROOM(5)])
  assert.equal(sockets[0].connected, true)
})

test('a token still on its way as Sign out connects again is sent on no connection: the one Sign out made stays signed out', async () => {
  // Signed in, the token slow to come (Firebase asking the network for a fresh one); then signed
  // out before it comes.
  let late: (token: string) => void = () => {}
  let token: Token = async () => null
  const { session: chat, sockets, joined } = session((fresh) => token(fresh))
  chat.start()
  chat.room(ROOM(5))
  await settled()
  token = () => new Promise((resolve) => (late = resolve))
  chat.renew()
  await settled()
  token = async () => null
  chat.renew()
  await settled()
  assert.deepEqual(sockets[0].sent, [{}, {}])
  late('dev:rin')
  await settled()
  assert.deepEqual(sockets[0].sent, [{}, {}], 'the late token was sent')
  assert.deepEqual(joined, [ROOM(5), null, ROOM(5)])
  // The same with the connection Sign out made still opening as the token comes.
  token = () => new Promise((resolve) => (late = resolve))
  chat.renew()
  await settled()
  sockets[0].slow = true
  token = async () => null
  chat.renew()
  late('dev:rin')
  await settled()
  sockets[0].slow = false
  sockets[0].opened()
  await settled()
  assert.deepEqual(
    sockets[0].sent,
    [{}, {}, {}],
    'the late token was sent as the connection opened',
  )
  // A token asked for that fails late sends nothing either: not a signed-out connect in place of
  // the newer one's token.
  let failed: (error: Error) => void = () => {}
  token = () => new Promise((_, reject) => (failed = reject))
  chat.renew()
  await settled()
  token = async () => 'dev:rin'
  chat.renew()
  await settled()
  failed(new Error('network'))
  await settled()
  assert.deepEqual(sockets[0].sent, [{}, {}, {}, { token: 'dev:rin' }])
  // And stopped while a token is on its way, the socket sends nothing more.
  token = () => new Promise((resolve) => (late = resolve))
  chat.renew()
  await settled()
  chat.stop()
  late('dev:rin')
  await settled()
  assert.deepEqual(
    sockets[0].sent,
    [{}, {}, {}, { token: 'dev:rin' }],
    'a token was sent after stop()',
  )
})

test('ended by the server, as at its token’s end, the socket connects again with a fresh token', async () => {
  const asked: boolean[] = []
  const {
    session: chat,
    sockets,
    joined,
  } = session(async (fresh) => {
    asked.push(fresh)
    return fresh ? 'fresh' : 'old'
  })
  chat.start()
  chat.room(ROOM(5))
  await settled()
  sockets[0].end()
  await settled()
  assert.deepEqual(asked, [false, true])
  assert.deepEqual(sockets[0].sent, [{ token: 'old' }, { token: 'fresh' }])
  assert.deepEqual(joined, [ROOM(5), null, ROOM(5)])
})

test('a send refused token-expired connects again with a fresh token, and answers renewed once back in its room; it is never sent again', async () => {
  const asked: boolean[] = []
  const {
    session: chat,
    sockets,
    joined,
  } = session(async (fresh) => {
    asked.push(fresh)
    return fresh ? 'fresh' : 'old'
  })
  chat.start()
  chat.room(ROOM(5))
  await settled()
  sockets[0].answers.push({ error: 'token-expired' })
  assert.deepEqual(await chat.send(ROOM(5), 'still here?'), { error: 'renewed' })
  assert.equal(sockets[0].connected, true)
  assert.deepEqual(asked, [false, true])
  assert.deepEqual(sockets[0].sent, [{ token: 'old' }, { token: 'fresh' }])
  await settled()
  assert.deepEqual(joined, [ROOM(5), null, ROOM(5)])
  assert.deepEqual(
    sockets[0].log.filter((line) => line.startsWith('send')),
    [`send ${ROOM(5)} still here?`],
    'the send went again',
  )
})

test('a send refused token-expired whose fresh token is refused too answers token-expired, reading signed out', async () => {
  const { session: chat, sockets, link } = session(async (fresh) => (fresh ? 'fresh' : 'old'))
  chat.start()
  chat.room(ROOM(5))
  await settled()
  sockets[0].answers.push({ error: 'token-expired' })
  sockets[0].refusing = ['bad-token']
  assert.deepEqual(await chat.send(ROOM(5), 'still here?'), { error: 'token-expired' })
  assert.deepEqual(sockets[0].sent, [{ token: 'old' }, { token: 'fresh' }, {}])
  assert.equal(link().signedOut, true)
  assert.equal(sockets[0].connected, true, 'left with no socket')
})

test('a send refused token-expired whose socket isn’t back within 10 s answers token-expired', async (t) => {
  const tick = clock(t)
  // The fresh token never comes, so the socket never connects again.
  const { session: chat, sockets } = session((fresh) =>
    fresh ? new Promise<string>(() => {}) : Promise.resolve('old'),
  )
  chat.start()
  await settled()
  sockets[0].answers.push({ error: 'token-expired' })
  let answer: unknown = null
  void chat.send(ROOM(5), 'still here?').then((given) => (answer = given))
  await settled()
  tick(ANSWER_MS - 1)
  await settled()
  assert.equal(answer, null, 'it gave up before 10 s')
  tick(1)
  await settled()
  assert.deepEqual(answer, { error: 'token-expired' })
})

test('on a new connection the room is joined first, and its newest page asked for after the join’s answer, never before', async () => {
  const { session: chat, sockets } = session()
  const log: string[] = []
  // Each page asked for is noted in the socket's log, and answered at once with the newest page.
  const fetcher = (async () => {
    log.push('fetch')
    return new Response(JSON.stringify({ messages: [message(1, ROOM(3))], nextBefore: null }))
  }) as typeof fetch
  chat.start()
  chat.room(ROOM(3))
  const room = roomStore('http://chat.test', ROOM(3), () => {}, fetcher)
  chat.listen(ROOM(3), { message: (got) => room.live(got), joined: () => room.joined() })
  await settled()
  const [socket] = sockets
  log.length = 0
  socket.log = log
  socket.drop()
  await settled()
  assert.deepEqual(log, [], 'asked for the page while out of the room')
  socket.back()
  await settled()
  assert.deepEqual(log, ['connect', `join ${ROOM(3)}`, `answered join ${ROOM(3)}`, 'fetch'])
  room.stop()
})

test('send() forwards spoiler: true; report() sends message:report, handles refusals, renews on token-expired, and times out to no-answer', async (t) => {
  const tick = clock(t)
  const { session: chat, sockets } = session(async (fresh) => (fresh ? 'fresh' : 'old'))
  // Before start(), report() fails cleanly without throwing.
  assert.deepEqual(await chat.report(7, 'other'), { error: 'no-answer' })
  chat.start()
  chat.room(ROOM(5))
  await settled()
  const [socket] = sockets

  socket.answers.push({ ok: true, message: { ...message(7, ROOM(5)), spoiler: true } })
  const sent = await chat.send(ROOM(5), 'the twist', true)
  assert.ok('message' in sent && sent.message.spoiler === true)
  assert.ok(socket.log.includes(`send ${ROOM(5)} the twist [spoiler]`))

  socket.answers.push({ ok: true })
  assert.deepEqual(await chat.report(7, 'spoiler'), { ok: true })
  assert.ok(socket.log.includes('report 7 spoiler'))

  socket.answers.push({ error: 'cannot-report-own' })
  assert.deepEqual(await chat.report(7, 'abuse'), { error: 'cannot-report-own' })

  socket.answers.push({ error: 'rate-limited', retryAfterMs: 42_000 })
  assert.deepEqual(await chat.report(7, 'spam'), { error: 'rate-limited', retryAfterMs: 42_000 })

  socket.answers.push({ weird: true })
  assert.deepEqual(await chat.report(7, 'other'), { error: 'server-error' })

  socket.answers.push({ error: 'token-expired' })
  assert.deepEqual(await chat.report(7, 'other'), { error: 'renewed' })
  assert.deepEqual(socket.sent.at(-1), { token: 'fresh' })

  let timedOut: unknown = null
  void chat.report(7, 'other').then((given) => (timedOut = given))
  await settled()
  tick(SEND_MS - 1)
  await settled()
  assert.equal(timedOut, null, 'report timed out before SEND_MS')
  tick(1)
  await settled()
  assert.deepEqual(timedOut, { error: 'no-answer' })

  // After stop(), report() resolves no-answer.
  chat.stop()
  assert.deepEqual(await chat.report(7, 'other'), { error: 'no-answer' })
})

test('message:hidden reaches only listeners of the open room, and ignores other rooms or malformed payloads', async () => {
  const { session: chat, sockets } = session()
  const hidden5: number[] = []
  const hidden6: number[] = []
  chat.start()
  chat.room(ROOM(5))
  // Listener without optional hidden callback must not throw.
  chat.listen(ROOM(5), { message: () => {}, joined: () => {} })
  chat.listen(ROOM(5), { message: () => {}, joined: () => {}, hidden: (id) => hidden5.push(id) })
  chat.listen(ROOM(6), { message: () => {}, joined: () => {}, hidden: (id) => hidden6.push(id) })
  await settled()
  const [socket] = sockets

  socket.hide({ id: 42, roomKey: ROOM(5) })
  socket.hide({ id: 99, roomKey: ROOM(6) })
  socket.hide({ id: 'bad', roomKey: ROOM(5) })
  socket.hide({ id: 0, roomKey: ROOM(5) })
  socket.hide({ id: -3, roomKey: ROOM(5) })
  socket.hide({ id: 1.5, roomKey: ROOM(5) })
  socket.hide({ id: 50, roomKey: 123 })
  socket.hide(null)
  assert.deepEqual(hidden5, [42])
  assert.deepEqual(hidden6, [])
})
