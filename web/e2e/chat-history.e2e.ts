// A room's history in the chat scene (the Phase 7 plan's PR 2, item 4, and the user's picks after
// the chat lab, 2026-12-05): read over plain HTTP from the file's own chat server (chatServer.ts),
// as manga panels at the foot of the room's list, 50 at a time; and what the room says while it
// waits, when it is empty, and when the chat can't be reached. Seeded rooms of Frieren's, whose
// card is recorded (title-154587.json): episode 5 holds 120 messages, 3 holds three, 4 holds the
// awkward ones, and 6 none.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser } from './browser.ts'
import { ChatServer, DEV_SWITCH } from './chatServer.ts'

let server: ChatServer
let browser: Browser
before(async () => {
  server = await ChatServer.start()
  // Each body carries a mark of its own, which the checks look for in the page and in storage.
  for (let i = 1; i <= 120; i++)
    await server.seed(ROOM(5), ['nao', 'kaito', 'riku'][i % 3], `${MARK} ${i}`)
  await server.seed(ROOM(3), 'aki', 'First from aki.')
  await server.seed(ROOM(3), 'aki', 'Second from aki, right after.')
  await server.seed(ROOM(3), 'rei', 'And one from rei.')
  await server.seed(ROOM(4), 'mallory', MARKUP)
  await server.seed(ROOM(4), 'aki', LONG_WORD)
  browser = await Browser.open()
  await server.use(browser)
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
const MARK = 'Seeded in Frieren five, number'
const MARKUP = '<img src=x onerror=alert(1)>'
const LONG_WORD = `Aaa${'a'.repeat(140)}h, what an ending`
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844, phone: true }
const at = (path: string) => new URL(path, BASE_URL).href
const LIST = `document.querySelector('.ab-chat-list:not(.ab-chat-skeleton)')`
// The room's messages as the page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
// The room's own line, where no messages show: what it says, and its button's name, if it has one.
const LINE = `(() => {
  const line = document.querySelector('.ab-chat-room .ab-chat-line')
  return line && [...line.children].map((part) => part.textContent.trim()).join(' ')
})()`
// What has focus, by its name.
const FOCUS = `(() => {
  const part = document.activeElement
  return part.getAttribute('aria-label') ?? part.textContent.replace(/\\s+/g, ' ').trim()
})()`

/** Loads Frieren's room for episode `episode` afresh, at `size`, and waits for its scene. */
async function open(episode: number, size: object = DESKTOP) {
  await browser.forget()
  await browser.load({ ...size, reduceMotion: true, url: at(`/anime/154587?ep=${episode}`) })
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-scene[data-room="${ROOM(episode)}"]')`),
    `no room for episode ${episode}`,
  )
}

/** Where `selector`'s part is, in the window. */
const rect = (selector: string) =>
  `(({ top, bottom, left, right }) => ({ top, bottom, left, right }))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`

test('the newest 50 show in order at the room’s foot; Show earlier messages twice reaches all 120, each once, keeping the reader’s place, and the oldest scrolls into view', async () => {
  await open(5)
  assert.ok(await browser.waitFor(LIST, 10_000), 'no messages showed')
  const newest = Array.from({ length: 50 }, (_, i) => `${MARK} ${71 + i}`)
  assert.deepEqual(await browser.evaluate(BODIES), newest)
  assert.ok(
    await browser.evaluate(`${LIST}.scrollTop + ${LIST}.clientHeight >= ${LIST}.scrollHeight - 1`),
    "the list didn't open at its foot",
  )
  for (const [shown, oldest] of [
    [100, 71],
    [120, 21],
  ]) {
    // Up to the top, where Show earlier messages is; the place of the oldest shown, as read.
    await browser.evaluate(`${LIST}.scrollTop = 0; true`)
    const read = `[...document.querySelectorAll('.ab-chat-msg')].find((panel) => panel.textContent.endsWith(' ${oldest}')).getBoundingClientRect().top`
    const was = await browser.evaluate<number>(read)
    await browser.evaluate(
      `[...document.querySelectorAll('.ab-chat-list button')].find((button) => button.textContent === 'Show earlier messages').click(); true`,
    )
    assert.ok(
      await browser.waitFor(
        `document.querySelectorAll('.ab-chat-msg').length === ${shown}`,
        10_000,
      ),
      `Show earlier messages didn't bring ${shown}`,
    )
    assert.ok(
      Math.abs((await browser.evaluate<number>(read)) - was) <= 1,
      `the reader's place moved as earlier messages came: message ${oldest} went from ${was}px to ${await browser.evaluate(read)}px`,
    )
  }
  const all = await browser.evaluate<string[]>(BODIES)
  assert.deepEqual(
    all,
    Array.from({ length: 120 }, (_, i) => `${MARK} ${i + 1}`),
    'not each of the 120 once, in order',
  )
  assert.equal(
    await browser.evaluate(`document.querySelector('.ab-chat-earlier')`),
    null,
    'Show earlier messages stayed with none left',
  )
  // The oldest, scrolled to: in view, whole, inside the list.
  await browser.evaluate(`${LIST}.scrollTop = 0; true`)
  const [list, first] = await browser.evaluate<{ top: number; bottom: number }[]>(
    `[${rect('.ab-chat-list')}, ${rect('.ab-chat-msg')}]`,
  )
  assert.ok(
    first.top >= list.top && first.bottom <= list.bottom,
    `the oldest message is out of reach: ${JSON.stringify({ list, first })}`,
  )
})

test('while history is held back, rows the height of a message show with a line (no spinner alone), which says the chat may be waking after 3 s; as it comes, nothing outside the room moves', async () => {
  await browser.holdRequests(new RegExp(`^${server.address}/rooms/`))
  try {
    await open(3)
    const frame = `({ bar: ${rect('.ab-chat-bar')}, picker: ${rect('.ab-chat-picker')}, room: ${rect('.ab-chat-room')}, foot: ${rect('.ab-chat-foot')} })`
    assert.ok(
      await browser.waitFor(`document.querySelectorAll('.ab-chat-skeleton li').length >= 3`),
    )
    assert.deepEqual(
      await browser.evaluate(`({
        line: ${LINE},
        rows: [...document.querySelectorAll('.ab-chat-skeleton li')].every((row) => row.getBoundingClientRect().height >= 40),
        spinner: Boolean(document.querySelector('.ab-chat-room [role="progressbar"]')),
      })`),
      { line: 'Loading messages…', rows: true, spinner: false },
    )
    const before = await browser.evaluate(frame)
    assert.ok(
      await browser.waitFor(
        `${LINE} === 'Waking up the chat. This can take up to a minute.'`,
        6000,
      ),
      'no waking line after 3 s',
    )
    await browser.holdRequests(null)
    assert.ok(await browser.waitFor(LIST, 10_000), 'no messages once history came')
    assert.deepEqual(await browser.evaluate(frame), before, 'the frame moved as history came')
  } finally {
    await browser.holdRequests(null)
  }
})

test('an empty room says so, and its action takes focus to Sign in to post', async () => {
  await open(6)
  assert.ok(await browser.waitFor(`${LINE}?.startsWith('Nothing')`, 10_000), 'no empty line')
  assert.equal(
    await browser.evaluate(LINE),
    'Nothing in Episode 6 yet. Be the first to say something.',
  )
  await browser.evaluate(`document.querySelector('.ab-chat-line button').focus(); true`)
  await browser.press('Enter')
  assert.equal(await browser.evaluate(FOCUS), 'Sign in to post')
})

test('a message’s words show as written: markup as its characters, and a long word wrapped inside its panel', async () => {
  for (const size of [DESKTOP, PHONE]) {
    await open(4, size)
    assert.ok(await browser.waitFor(LIST, 10_000))
    assert.deepEqual(
      await browser.evaluate(`({
        bodies: ${BODIES},
        images: document.querySelectorAll('.ab-chat-list img').length,
        wrapped: [...document.querySelectorAll('.ab-chat-msg')].every((panel) => panel.scrollWidth <= panel.clientWidth && panel.getBoundingClientRect().right <= ${LIST}.getBoundingClientRect().right),
      })`),
      { bodies: [MARKUP, LONG_WORD], images: 0, wrapped: true },
      `${JSON.stringify(size)}`,
    )
  }
})

test('the room’s panels: a second message in a row from one sender has no name tag, and in a short room the newest sits just over the composer’s place', async () => {
  for (const size of [DESKTOP, PHONE]) {
    await open(3, size)
    assert.ok(await browser.waitFor(LIST, 10_000))
    const panels = await browser.evaluate<{ tag: boolean; heard: string }[]>(
      `[...document.querySelectorAll('.ab-chat-msg')].map((panel) => {
        const tag = panel.querySelector('.ab-chat-tag')
        const { width, height } = tag.getBoundingClientRect()
        return { tag: width > 1 && height > 1, heard: tag.querySelector('b').textContent }
      })`,
    )
    assert.deepEqual(panels, [
      { tag: true, heard: 'aki' },
      { tag: false, heard: 'aki' },
      { tag: true, heard: 'rei' },
    ])
    const gap = await browser.evaluate<number>(
      `document.querySelector('.ab-chat-foot').getBoundingClientRect().top - [...document.querySelectorAll('.ab-chat-msg')].at(-1).getBoundingClientRect().bottom`,
    )
    assert.ok(gap >= 0 && gap <= 24, `the newest panel stands ${gap}px over the composer's place`)
  }
})

test('with the chat server out of reach, or stopped, the room says it can’t be reached, with Try again, which reads the room once it answers', async () => {
  await browser.failRequests(new RegExp(`^${server.address}/`))
  try {
    await open(3)
    assert.ok(await browser.waitFor(`${LINE}?.startsWith('Chat can’t')`, 10_000), 'no line')
    assert.equal(await browser.evaluate(LINE), 'Chat can’t be reached right now. Try again')
  } finally {
    await browser.failRequests(null)
  }
  await browser.evaluate(`document.querySelector('.ab-chat-line button').focus(); true`)
  await browser.press('Enter')
  assert.ok(await browser.waitFor(LIST, 10_000), 'Try again showed no messages')
  assert.equal((await browser.evaluate<string[]>(BODIES)).length, 3)

  // A chat server that has stopped, as a page pointed at it finds it.
  const stopped = await ChatServer.start()
  await stopped.stop()
  try {
    await browser.forget()
    await browser.load({ ...DESKTOP, reduceMotion: true })
    await browser.evaluate(`localStorage.setItem('${DEV_SWITCH}', '${stopped.address}'); true`)
    await browser.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/154587?ep=3') })
    assert.ok(await browser.waitFor(`${LINE}?.startsWith('Chat can’t')`, 10_000), 'no line')
    assert.equal(await browser.evaluate(LINE), 'Chat can’t be reached right now. Try again')
  } finally {
    await browser.evaluate(`localStorage.removeItem('${DEV_SWITCH}'); true`)
  }
})

test('once a room has loaded, none of its messages is kept in the browser’s storage', async () => {
  await open(5)
  assert.ok(await browser.waitFor(LIST, 10_000))
  // The app saves TanStack's cache at most once a second after it changes: three seconds is room
  // enough for a copy of the messages to land there, which must not.
  assert.equal(
    await browser.waitFor(
      `Object.values(localStorage).some((value) => value.includes(${JSON.stringify(MARK)}))`,
      3000,
    ),
    false,
    "the room's messages are in localStorage",
  )
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
