// Every way a socket stops (the Phase 7 plan's PR 3, item 3; fixed choices 15 and 16): dropped by
// the server or beneath it, the chat scene's socket connects again, says Reconnecting while it
// can't, joins its room again and then asks for the room's newest page, so a message posted
// meanwhile shows, once (features/chat/session.ts and history.ts). Refused by the server as it
// connects, it says why and when it tries again, tries again by itself, and Try again, or the tab
// coming back to the front, tries at once. The page's chat is the file's own chat server (see
// chatServer.ts), and for the refusals a second, which allows one connection per address, held
// by the check (ChatServer.hold), so the page's is refused too-many-connections. Frieren's card is
// recorded (title-154587.json).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser, poll } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
let capped: ChatServer
let browser: Browser
// The page's WebSockets to each chat server, by its host, from the browser's start: each made,
// and each closed; and what came over them, each frame's text.
const sockets = new Map<string, { made: string[]; closed: string[]; frames: string[] }>()
before(async () => {
  ;[server, capped] = await Promise.all([
    ChatServer.start(),
    ChatServer.start({ DEMO_MAX_CONNECTIONS: '1' }),
  ])
  browser = await Browser.open()
  for (const each of [server, capped])
    sockets.set(new URL(each.address).host, { made: [], closed: [], frames: [] })
  const of = (requestId: string) =>
    [...sockets.values()].find(({ made }) => made.includes(requestId))
  browser.onEvent('Network.webSocketCreated', ({ requestId, url }) =>
    sockets.get(new URL(url).host)?.made.push(requestId),
  )
  browser.onEvent('Network.webSocketClosed', ({ requestId }) =>
    of(requestId)?.closed.push(requestId),
  )
  browser.onEvent('Network.webSocketFrameReceived', ({ requestId, response }) =>
    of(requestId)?.frames.push(response.payloadData),
  )
  await browser.send('Network.enable')
})
after(async () => {
  try {
    await browser?.close()
  } finally {
    await Promise.all([server?.stop(), capped?.stop()])
  }
})

// Each check fails on an uncaught exception, or a console error or warning, from the page while it
// ran (see Browser.problems).
let problemsBefore = 0
beforeEach(() => {
  problemsBefore = browser.problems.length
})
afterEach(() => {
  assert.deepEqual(browser.problems.slice(problemsBefore), [], 'the page reported problems')
})

const ROOM = (episode: number) => `anime:154587:ep:${episode}`
const DESKTOP = { width: 1440, height: 900 }
const at = (path: string) => new URL(path, BASE_URL).href
const hostOf = (chat: ChatServer) => new URL(chat.address).host
/**
 * The page's WebSockets to `chat` still open, of those made since `from` were: one a page made
 * hears no close as the next page takes its place.
 */
const open = (chat: ChatServer, from: number) => {
  const { made, closed } = sockets.get(hostOf(chat))!
  return made.slice(from).filter((id) => !closed.includes(id)).length
}
/** True once the room `key` is open in the scene, and its join answered (data-live). */
const live = (key: string) =>
  `document.querySelector('.ab-chat-scene[data-room="${key}"] .ab-chat-room[data-live]') !== null`
// What the line over the room says of the socket, and its Try again.
const LINE = `document.querySelector('.ab-chat-link p')?.textContent`
const TRY_AGAIN = `document.querySelector('.ab-chat-link button')`
// The line's box over the room: its height, 0 while it says nothing, and whether it is a status
// a screen reader hears as it changes.
const BOX = `document.querySelector('.ab-chat-link').getBoundingClientRect().height`
const STATUS = `document.querySelector('.ab-chat-link p').getAttribute('role')`

/** Clicks the middle of what `selector` finds with the mouse, as a reader does. */
async function click(selector: string) {
  const at = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased'])
    await browser.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
}
// The room's messages as the page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
/** How many times the room shows `body`. */
const shown = (body: string) =>
  browser.evaluate<number>(`${BODIES}.filter((text) => text === ${JSON.stringify(body)}).length`)

// The page's chat server: the one whose address chat's dev switch holds as each page starts.
let pointing: string | undefined
async function pointAt(chat: ChatServer) {
  if (pointing !== undefined)
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: pointing })
  ;({ identifier: pointing } = await chat.use(browser))
}

/** Loads Frieren's room for episode `episode` afresh, its chat at `chat`. */
async function openRoom(chat: ChatServer, episode: number) {
  await pointAt(chat)
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: true, url: at(`/anime/154587?ep=${episode}`) })
}

/**
 * Takes the page offline, as a network gone would, so that the socket can't connect again, or with
 * null brings it back. Chrome's offline holds back WebSockets as it does requests.
 */
const block = (chat: ChatServer | null) =>
  browser.send('Network.emulateNetworkConditions', {
    offline: chat !== null,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })

test('ended by the server (io server disconnect), the socket connects again by itself at once, joins its room again, and a message posted then shows once', async () => {
  const from = sockets.get(hostOf(server))!.made.length
  await openRoom(server, 5)
  assert.ok(await browser.waitFor(live(ROOM(5)), 10_000), 'the room never went live')
  assert.equal(await browser.evaluate(LINE), '')
  assert.equal(await browser.evaluate(BOX), 0, 'an empty line shows a box')
  assert.equal(await browser.evaluate(STATUS), 'status')
  // Each connection's start, as the server answers it (Socket.IO's 40 packet).
  const connects = () =>
    sockets.get(hostOf(server))!.frames.filter((frame) => frame.startsWith('40')).length
  const before = connects()
  assert.ok((await server.drop('server')) >= 1, 'no socket to drop')
  assert.ok(await poll(async () => connects() > before, 5000), 'it never connected again')
  assert.ok(await browser.waitFor(live(ROOM(5)), 5000), 'it never joined again')
  await server.seed(ROOM(5), 'aki', 'After the server ended it.')
  assert.ok(
    await browser.waitFor(`${BODIES}.includes('After the server ended it.')`, 5000),
    "the message posted then didn't show",
  )
  assert.equal(await shown('After the server ended it.'), 1)
  assert.equal(await browser.evaluate(LINE), '')
  assert.ok(
    await poll(async () => open(server, from) === 1, 5000),
    `${open(server, from)} sockets open, not 1`,
  )
})

test("dropped beneath it (transport close), as a network gone does, the socket connects again by itself, saying Reconnecting while it can't, and a message posted meanwhile shows once", async () => {
  const episode = 6
  const from = sockets.get(hostOf(server))!.made.length
  await openRoom(server, episode)
  assert.ok(await browser.waitFor(live(ROOM(episode)), 10_000), 'the room never went live')
  assert.equal(await browser.evaluate(LINE), '')
  assert.equal(await browser.evaluate(BOX), 0, 'an empty line shows a box')
  assert.equal(await browser.evaluate(STATUS), 'status')
  // Drop before going offline: ChatServer listens on 127.0.0.1, where engine.io-client's window
  // offline listener closes the open socket right away, so blocking first raced server.drop().
  assert.ok((await server.drop('transport')) >= 1, 'no socket to drop')
  await block(server)
  try {
    assert.ok(
      await browser.waitFor(`${LINE} === 'Reconnecting…'`, 5000),
      `the line says ${JSON.stringify(await browser.evaluate(LINE))}`,
    )
    assert.ok((await browser.evaluate<number>(BOX)) > 20, "the line's box doesn't show")
    assert.equal(await browser.evaluate(live(ROOM(episode))), false, 'still live while out')
    await server.seed(ROOM(episode), 'aki', 'Posted while out.')
  } finally {
    await block(null)
  }
  // socket.io-client tries again by itself, at most 5 s apart.
  assert.ok(await browser.waitFor(live(ROOM(episode)), 15_000), 'it never joined again')
  assert.ok(
    await browser.waitFor(`${BODIES}.includes('Posted while out.')`, 5000),
    "the message posted meanwhile didn't show",
  )
  assert.equal(await shown('Posted while out.'), 1)
  assert.equal(await browser.evaluate(LINE), '')
  // And live again: a message posted now comes, once.
  await server.seed(ROOM(episode), 'rei', 'Live again.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('Live again.')`, 5000))
  assert.deepEqual(await browser.evaluate(BODIES), ['Posted while out.', 'Live again.'])
  assert.ok(
    await poll(async () => open(server, from) === 1, 5000),
    `${open(server, from)} sockets open, not 1`,
  )
})

test('refused too-many-connections, the room says why and when it tries again, and tries again by itself; Try again, and the tab come back to the front, connect at once', async () => {
  const refusals = () =>
    sockets.get(hostOf(capped))!.frames.filter((frame) => frame.includes('too-many-connections'))
      .length
  /** Waits until the line says it tries again in `seconds`; says when it did, by this clock. */
  const saysAgainIn = async (seconds: number) => {
    const words = `Too many chats are open on this network. Trying again in ${seconds} s.`
    assert.ok(
      await browser.waitFor(`${LINE} === ${JSON.stringify(words)}`, (seconds + 10) * 1000),
      `the line says ${JSON.stringify(await browser.evaluate(LINE))}`,
    )
    return Date.now()
  }
  await capped.seed(ROOM(7), 'rei', 'Already here.')
  let letGo = await capped.hold()
  try {
    await openRoom(capped, 7)
    await saysAgainIn(2)
    assert.equal(await browser.evaluate(`${TRY_AGAIN}?.textContent`), 'Try again')
    // Refused again as it tries by itself, it waits longer each time.
    await saysAgainIn(4)
    const waiting = await saysAgainIn(8)
    await letGo()
    await click('.ab-chat-link button')
    assert.ok(await browser.waitFor(live(ROOM(7)), 5000), 'Try again never connected')
    assert.ok(Date.now() - waiting < 6000, 'it connected only as its own wait ran out')
    assert.equal(await browser.evaluate(LINE), '')
    assert.equal(
      await browser.evaluate(`document.activeElement.matches('.ab-chat-list')`),
      true,
      'focus didn’t go to the room’s list as Try again went',
    )
  } finally {
    await letGo()
  }
  const afterBlock1 = await capped.counts()
  const refusalsBlock1 = refusals()
  // Out again, the address's one connection taken meanwhile, then back to the front. Block first
  // here (without asserting >= 1 on drop) so the browser can't take the one slot before hold().
  await block(capped)
  try {
    await capped.drop('transport')
    letGo = await capped.hold()
  } finally {
    await block(null)
  }
  try {
    await saysAgainIn(2)
    await saysAgainIn(4)
    const waiting = await saysAgainIn(8)
    await letGo()
    await browser.evaluate(`document.dispatchEvent(new Event('visibilitychange')); true`)
    assert.ok(await browser.waitFor(live(ROOM(7)), 5000), 'coming back never connected')
    assert.ok(Date.now() - waiting < 6000, 'it connected only as its own wait ran out')
  } finally {
    await letGo()
  }
  // In block 1 under Vite's React StrictMode, the initial mount-unmount-remount against a 1-slot
  // cap can trigger one handshake refusal + polling fallback before the 2s/4s/8s WebSocket retries.
  // In block 2 (no remount), every refusal must match the WebSocket frames the page heard, and no
  // REST request is ever refused.
  const counts = await capped.counts()
  assert.equal(counts.refusedRequests, 0)
  assert.ok(
    afterBlock1.refusedConnections >= 3 && afterBlock1.refusedConnections <= 5,
    `block 1 refused ${afterBlock1.refusedConnections} connections, expected 3..5`,
  )
  assert.equal(
    counts.refusedConnections - afterBlock1.refusedConnections,
    refusals() - refusalsBlock1,
    'block 2 refused connections beyond the WebSocket refusals the page heard',
  )
})

test('a room whose history failed reads itself once the socket joins again, as when the network comes back; Try again, focused, hands focus to the list as it goes', async () => {
  await server.seed(ROOM(9), 'rei', 'Read once back.')
  const line = `document.querySelector('.ab-chat-room .ab-chat-line button')`
  await browser.failRequests(new RegExp(`^${server.address}/rooms/`))
  try {
    await openRoom(server, 9)
    assert.ok(await browser.waitFor(live(ROOM(9)), 10_000), 'the room never went live')
    assert.ok(await browser.waitFor(line, 10_000), 'the room showed no failure, with Try again')
    await browser.evaluate(`${line}.focus(); true`)
  } finally {
    await browser.failRequests(null)
  }
  // Dropped beneath it, as a network gone and back does: it connects again by itself and joins
  // the room again. No one presses Try again.
  assert.ok((await server.drop('transport')) >= 1, 'no socket to drop')
  assert.ok(
    await browser.waitFor(`${BODIES}.includes('Read once back.')`, 15_000),
    `the room says ${await browser.evaluate(`document.querySelector('.ab-chat-room .ab-chat-line')?.textContent`)}`,
  )
  assert.equal(
    await browser.evaluate(`document.activeElement.matches('.ab-chat-list')`),
    true,
    'focus didn’t go to the room’s list as Try again went',
  )
})

test('while Reconnecting shows over the room’s top, a press on “Show earlier messages” beneath it reaches it', async () => {
  for (let i = 1; i <= 60; i++) await server.seed(ROOM(10), 'nao', `Older ${i}`)
  const earlier = '.ab-chat-earlier button'
  await openRoom(server, 10)
  assert.ok(await browser.waitFor(live(ROOM(10)), 10_000), 'the room never went live')
  assert.ok(await browser.waitFor(`document.querySelector('${earlier}')`, 10_000), 'no earlier')
  await browser.evaluate(`document.querySelector('.ab-chat-list').scrollTop = 0; true`)
  // Drop before going offline: ChatServer listens on 127.0.0.1, where engine.io-client's window
  // offline listener closes the open socket right away, so blocking first raced server.drop().
  assert.ok((await server.drop('transport')) >= 1, 'no socket to drop')
  await block(server)
  try {
    assert.ok(
      await browser.waitFor(`${LINE} === 'Reconnecting…'`, 5000),
      `the line says ${JSON.stringify(await browser.evaluate(LINE))}`,
    )
    // The pill stands over the button: what a press at the button's middle meets is the button.
    const over = await browser.evaluate<boolean>(`(() => {
      const pill = document.querySelector('.ab-chat-link').getBoundingClientRect()
      const button = document.querySelector('${earlier}').getBoundingClientRect()
      return pill.bottom > button.top && pill.top < button.bottom
    })()`)
    assert.ok(over, 'the pill doesn’t stand over the button here, so this checks nothing')
    await click(earlier)
    assert.ok(
      await browser.waitFor(
        `document.querySelector('${earlier}')?.textContent !== 'Show earlier messages' || document.querySelector('.ab-chat-earlier p') !== null`,
        5000,
      ),
      'the press never reached Show earlier messages',
    )
  } finally {
    await block(null)
  }
  assert.ok(await browser.waitFor(live(ROOM(10)), 15_000), 'it never joined again')
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
