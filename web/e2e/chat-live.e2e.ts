// A room live over a socket (the Phase 7 plan's PR 3): the chat scene's session, one socket while
// the scene shows, joining the open room one join at a time (features/chat/session.ts), and the
// room's new messages as they come, each once, in id order, with the announcer and "3 new
// messages" (features/chat/RoomHistory.tsx). The page's chat is the file's own chat server (see
// chatServer.ts), whose test route seeds a message as if posted in another tab. Frieren's card is
// recorded (title-154587.json), with its 28 episodes in the long-series picker. Episode 20 holds
// 60 messages, enough to scroll. A second chat server refuses WebSockets (DEMO_TRANSPORTS=polling),
// as a strict network does (the plan's D12).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser, poll } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
let strict: ChatServer
let browser: Browser
// The page's WebSockets to the chat server, from the browser's start: each made, and each closed;
// and what came over them, each frame's text.
const sockets = { made: [] as string[], closed: [] as string[] }
const frames: string[] = []
// The page's polling requests to the chat servers (Socket.IO's transport=polling), by host.
const polls: string[] = []
// The identifier of the script that points each page at a chat server (see ChatServer.use).
let pointing: string | undefined
before(async () => {
  ;[server, strict] = await Promise.all([
    ChatServer.start(),
    ChatServer.start({ DEMO_TRANSPORTS: 'polling' }),
  ])
  for (let i = 1; i <= 60; i++) await server.seed(ROOM(20), ['nao', 'kaito'][i % 2], `Older ${i}`)
  browser = await Browser.open()
  ;({ identifier: pointing } = await server.use(browser))
  const host = new URL(server.address).host
  browser.onEvent('Network.webSocketCreated', ({ requestId, url }) => {
    if (new URL(url).host === host) sockets.made.push(requestId)
  })
  browser.onEvent('Network.webSocketClosed', ({ requestId }) => {
    if (sockets.made.includes(requestId)) sockets.closed.push(requestId)
  })
  browser.onEvent('Network.webSocketFrameReceived', ({ response }) =>
    frames.push(response.payloadData),
  )
  browser.onEvent('Network.requestWillBeSent', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === '/socket.io/' && url.searchParams.get('transport') === 'polling')
      polls.push(url.host)
  })
  await browser.send('Network.enable')
})
after(async () => {
  try {
    await browser?.close()
  } finally {
    await Promise.all([server?.stop(), strict?.stop()])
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
/** The page's WebSockets to the chat server still open. */
const open = () => sockets.made.filter((id) => !sockets.closed.includes(id)).length
/** True once the room `key` is open in the scene, and its join answered (data-live). */
const live = (key: string) =>
  `document.querySelector('.ab-chat-scene[data-room="${key}"] .ab-chat-room[data-live]')`

/** Loads Frieren's room for episode `episode` afresh, and waits until it is live. */
async function openLive(episode: number) {
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: true, url: at(`/anime/154587?ep=${episode}`) })
  assert.ok(
    await browser.waitFor(live(ROOM(episode)), 10_000),
    `episode ${episode} never went live`,
  )
}

const LIST = `document.querySelector('.ab-chat-list:not(.ab-chat-skeleton)')`
// The room's messages as the page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
// What the scene's announcer says.
const HEARD = `document.querySelector('.ab-chat-scene [aria-live="polite"]').textContent`
// "3 new messages", as its words read, or null while it doesn't show.
const NEW = `document.querySelector('.ab-chat-new')?.lastChild.textContent ?? null`
// Whether the list is at its foot.
const AT_FOOT = `${LIST}.scrollTop + ${LIST}.clientHeight >= ${LIST}.scrollHeight - 1`
/** How many times the room shows `body`. */
const shown = (body: string) =>
  browser.evaluate<number>(`${BODIES}.filter((text) => text === ${JSON.stringify(body)}).length`)

/** Waits up to 5 s until the page has `count` WebSockets to the chat server open; says if it did. */
const openComes = (count: number) => poll(async () => open() === count, 5000)

test('the scene keeps one socket however often it draws: ten quick presses of Next open no other, and the last room goes live', async () => {
  await openLive(5)
  assert.ok(await openComes(1), `${open()} sockets open, not 1`)
  const made = sockets.made.length
  // All in one task, so that no join's answer comes between them; React draws after each, as its
  // work waits for the microtasks the awaits let run.
  await browser.evaluate(`(async () => {
    const next = [...document.querySelectorAll('.ab-chat-picker button')].find((button) => button.textContent.trim() === 'Next')
    for (let press = 0; press < 10; press++) {
      next.click()
      await null
    }
    return true
  })()`)
  assert.ok(
    await browser.waitFor(live(ROOM(15)), 10_000),
    'episode 15, pressed last, never went live',
  )
  assert.equal(sockets.made.length, made, 'the presses opened another socket')
  assert.equal(open(), 1)
})

test('a message posted while the reader watches shows within 1 s, once, and is heard as its sender and its words; a second within 3 s is heard as 2 new messages', async () => {
  await server.seed(ROOM(21), 'rei', 'Already here.')
  await openLive(21)
  assert.ok(await browser.waitFor(LIST, 10_000), 'no messages showed')
  const body = 'And that ending!'
  // When the page first shows it, by the page's own clock, which is this computer's.
  await browser.evaluate(`window.__shownAt = null
    new MutationObserver(() => {
      if (window.__shownAt === null && ${BODIES}.includes(${JSON.stringify(body)})) window.__shownAt = Date.now()
    }).observe(document.querySelector('.ab-chat-room'), { childList: true, subtree: true, characterData: true })
    true`)
  const seeded = Date.now()
  await server.seed(ROOM(21), 'aki', body)
  assert.ok(await browser.waitFor(`window.__shownAt`, 5000), 'the message never showed')
  const took = (await browser.evaluate<number>(`window.__shownAt`)) - seeded
  assert.ok(took < 1000, `the message took ${took} ms to show`)
  assert.equal(await browser.evaluate(HEARD), `aki: ${body}`)
  // Once, after another has come behind it.
  await server.seed(ROOM(21), 'rei', 'Right?')
  assert.ok(await browser.waitFor(`${BODIES}.includes('Right?')`, 5000), 'the second never showed')
  assert.equal(await shown(body), 1)
  assert.equal(await browser.evaluate(HEARD), '2 new messages')
})

test('three posted at once show in id order, in an empty room; messages in other rooms never show', async () => {
  await openLive(22)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-chat-room .ab-chat-line')`, 10_000))
  await server.seed(ROOM(23), 'mallory', 'Episode 23 here.')
  await server.seed('anime:154587:all', 'mallory', 'General here.')
  await server.seed('anime:1:ep:22', 'mallory', 'Another title here.')
  const three = await Promise.all(
    ['One', 'Two', 'Three'].map((body) => server.seed(ROOM(22), 'aki', body)),
  )
  const inOrder = three.toSorted((a, b) => a.id - b.id).map(({ body }) => body)
  assert.ok(
    await browser.waitFor(`${BODIES}.length === 3`, 5000),
    `not three: ${await browser.evaluate(BODIES)}`,
  )
  assert.deepEqual(await browser.evaluate(BODIES), inOrder)
  // One more behind them, so that anything else on its way has come.
  await server.seed(ROOM(22), 'aki', 'Last.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('Last.')`, 5000))
  assert.deepEqual(await browser.evaluate(BODIES), [...inOrder, 'Last.'])
})

test('at the room’s foot, a new message keeps the list at its foot, with no button', async () => {
  await openLive(20)
  assert.ok(await browser.waitFor(`${BODIES}.includes('Older 60')`, 10_000))
  assert.ok(await browser.evaluate(AT_FOOT), "the list didn't open at its foot")
  await server.seed(ROOM(20), 'aki', 'At the foot.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('At the foot.')`, 5000))
  assert.ok(await browser.evaluate(AT_FOOT), "the list didn't follow the new message down")
  assert.equal(await browser.evaluate(NEW), null)
})

test('scrolled up, three new messages move nothing; “3 new messages” says so, as the announcer does, and takes the reader down', async () => {
  await openLive(20)
  assert.ok(await browser.waitFor(`${BODIES}.includes('Older 60')`, 10_000))
  // Up a little way, as a reader scrolls back: the place of a message in view, as read.
  await browser.evaluate(`${LIST}.scrollTop = ${LIST}.scrollHeight - ${LIST}.clientHeight - 400
    ${LIST}.dispatchEvent(new Event('scroll'))
    true`)
  const place = `({ scrollTop: ${LIST}.scrollTop, top: [...document.querySelectorAll('.ab-chat-msg')].find((panel) => panel.textContent.endsWith(' 50')).getBoundingClientRect().top })`
  const was = await browser.evaluate<{ scrollTop: number; top: number }>(place)
  await Promise.all(['Four', 'Five', 'Six'].map((body) => server.seed(ROOM(20), 'aki', body)))
  assert.ok(
    await browser.waitFor(`${NEW} === '3 new messages'`, 5000),
    `the button says ${await browser.evaluate(NEW)}`,
  )
  assert.deepEqual(await browser.evaluate(place), was, 'the reader’s place moved')
  assert.equal(await browser.evaluate(HEARD), '3 new messages')
  await browser.evaluate(`document.querySelector('.ab-chat-new').click(); true`)
  assert.ok(await browser.waitFor(AT_FOOT, 5000), "the button didn't take the reader down")
  assert.equal(await browser.evaluate(NEW), null, 'the button stayed')
  assert.deepEqual((await browser.evaluate<string[]>(BODIES)).slice(-3).toSorted(), [
    'Five',
    'Four',
    'Six',
  ])
})

test('a message come live while the history is on its way shows once as the history comes with it', async () => {
  const body = 'Live before the history.'
  await browser.holdRequests(new RegExp(`^${server.address}/rooms/`))
  try {
    await openLive(24)
    await server.seed(ROOM(24), 'aki', body)
    assert.ok(
      await poll(async () => frames.some((frame) => frame.includes(body)), 5000),
      'the message never came over the socket',
    )
  } finally {
    await browser.holdRequests(null)
  }
  assert.ok(await browser.waitFor(`${BODIES}.includes(${JSON.stringify(body)})`, 10_000))
  await server.seed(ROOM(24), 'rei', 'After it.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('After it.')`, 5000))
  assert.deepEqual(await browser.evaluate(BODIES), [body, 'After it.'])
})

test('where WebSockets are allowed, the socket opens one first and never polls', async () => {
  const from = sockets.made.length
  await openLive(25)
  assert.ok(sockets.made.length > from, 'no WebSocket opened')
  assert.deepEqual(
    polls.filter((host) => host === new URL(server.address).host),
    [],
  )
})

test('where the server refuses WebSockets, as a strict network does, the socket polls instead, and a message posted while the reader watches shows, once', async () => {
  await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: pointing })
  ;({ identifier: pointing } = await strict.use(browser))
  try {
    await openLive(26)
    await strict.seed(ROOM(26), 'aki', 'Over polling.')
    assert.ok(
      await browser.waitFor(`${BODIES}.includes('Over polling.')`, 5000),
      'the message never showed',
    )
    assert.equal(await shown('Over polling.'), 1)
    assert.ok(polls.includes(new URL(strict.address).host), 'it never polled')
  } finally {
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: pointing })
    ;({ identifier: pointing } = await server.use(browser))
  }
})

// Last: the file's chat servers refused nothing for their limits, so that a limit hit by chance
// names itself here (fixed choice 26).
test('the chat servers refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
  assert.deepEqual(await strict.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
