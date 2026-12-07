import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Message } from './history.ts'
import { chatSession, type RoomSocket } from './session.ts'

// The most rooms the chat server lets one socket be in at once (server/src/sockets/rooms.ts).
const MAX_ROOMS = 5

/**
 * A socket and the chat server's side of it, as server/src/sockets/rooms.ts answers: a join puts
 * it in the room, refused past MAX_ROOMS, a leave takes it out. Each answer comes a turn of the
 * event loop later, as one over the network does, and a drop refuses those still out, as
 * socket.io-client does. `log` notes each join and leave sent, each answer, and the most rooms the
 * socket was in at once. `send` sends the socket a message:new, as the server does a room's.
 */
class FakeSocket implements RoomSocket {
  connected = false
  rooms = new Set<string>()
  most = 0
  log: string[] = []
  #listeners = new Map<string, ((payload?: unknown) => void)[]>()
  #out = new Set<(reason: Error) => void>()

  on(event: string, listener: (payload?: unknown) => void) {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener])
  }
  #emit(event: string, payload?: unknown) {
    for (const listener of this.#listeners.get(event) ?? []) listener(payload)
  }
  send(message: unknown) {
    this.#emit('message:new', message)
  }
  connect() {
    this.connected = true
    this.#emit('connect')
  }
  disconnect() {
    this.drop()
  }
  /** The connection lost: the server forgets the socket's rooms, and answers still out never come. */
  drop() {
    this.connected = false
    this.rooms.clear()
    for (const refuse of this.#out) refuse(new Error('socket has been disconnected'))
    this.#out.clear()
    this.#emit('disconnect')
  }
  timeout() {
    return {
      emitWithAck: (event: 'join' | 'leave', { roomKey }: { roomKey?: string }) =>
        new Promise<unknown>((resolve, reject) => {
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

/** A session whose sockets are fakes, kept in `sockets`, and the rooms it said it is in. */
function session() {
  const sockets: FakeSocket[] = []
  const joined: (string | null)[] = []
  const made = chatSession(
    () => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket
    },
    (room) => joined.push(room),
  )
  const open = () => sockets.filter((socket) => socket.connected).length
  return { session: made, sockets, joined, open }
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
  assert.deepEqual(sockets[0].log, [`join ${ROOM(10)}`, `answered join ${ROOM(10)}`])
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
  socket.connect()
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
  socket.connect()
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
  socket.connect()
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
