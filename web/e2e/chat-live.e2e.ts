// A room live over a socket (the Phase 7 plan's PR 3): the chat scene's session, one socket while
// the scene shows, joining the open room one join at a time (features/chat/session.ts). The page's
// chat is the file's own chat server (see chatServer.ts). Frieren's card is recorded
// (title-154587.json), with its 28 episodes in the long-series picker.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser, poll } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
let browser: Browser
// The page's WebSockets to the chat server, from the browser's start: each made, and each closed.
const sockets = { made: [] as string[], closed: [] as string[] }
before(async () => {
  server = await ChatServer.start()
  browser = await Browser.open()
  await server.use(browser)
  const host = new URL(server.address).host
  browser.onEvent('Network.webSocketCreated', ({ requestId, url }) => {
    if (new URL(url).host === host) sockets.made.push(requestId)
  })
  browser.onEvent('Network.webSocketClosed', ({ requestId }) => {
    if (sockets.made.includes(requestId)) sockets.closed.push(requestId)
  })
  await browser.send('Network.enable')
})
after(async () => {
  try {
    await browser?.close()
  } finally {
    await server?.stop()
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

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
