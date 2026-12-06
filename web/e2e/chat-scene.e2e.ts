// The chat scene (the Phase 7 plan's PR 2, item 3, and the user's picks after the chat lab,
// 2026-12-05): loaded only as "Chat about it" is pressed, and saying so when it can't load; focus
// and the dialog's name; the Tab stops; the episode picker, General pinned and the chips a row of
// their own on a phone, wrapped on a wide card; and the card fitting the window, the composer's
// place always in view. The page's chat is the file's own chat server (see chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, poll, type Answer } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { copyIn } from './recordings.ts'

let server: ChatServer
let browser: Browser
// Every request the page made, from the browser's start (see watchRequests).
let requests: { url: string; error?: string }[]
before(async () => {
  server = await ChatServer.start()
  // Each room the checks open holds a few messages, so its list shows.
  for (const room of ['anime:1:ep:5', 'anime:1:ep:20', 'anime:154587:ep:5'])
    for (const handle of ['nao', 'kaito', 'riku'])
      await server.seed(room, handle, `Hi from ${handle}`)
  browser = await Browser.open()
  await server.use(browser)
  requests = await browser.watchRequests()
  // Only Frieren's own answer is recorded (title-154587.json), so Cowboy Bebop's, asked for at its
  // address, is its list's copy, with the status the room rules need.
  await browser.rewriteAniList(({ request }: Answer) =>
    request.query === QUERIES.title && request.variables.id === BEBOP.id
      ? { status: 200, body: { data: { Media: { ...BEBOP, status: 'FINISHED' } } } }
      : null,
  )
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

const BEBOP: Media = copyIn('list-12', 1)!
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844, phone: true }
const SMALL = { width: 360, height: 640, phone: true }
const at = (path: string) => new URL(path, BASE_URL).href
// The chat's own file, as the dev server serves it, and its stylesheet, put in the page's head (the
// dev server adds ?t= to a file changed since it started, and ?url to the stylesheet's address).
const CHAT_FILE = /\/src\/features\/chat\/chat\.ts(\?t=\d+)?$/
const CHAT_SHEET = /\/src\/features\/chat\/chat\.css(\?t=\d+)?$/

// What has focus, by its name: its label, or its text, less any part hidden from screen readers.
const FOCUS = `(() => {
  const part = document.activeElement
  if (part === document.body) return 'the page'
  if (part.labels?.length) return part.labels[0].firstElementChild.textContent.trim()
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  return part.getAttribute('aria-label') ?? copy.textContent.replace(/\\s+/g, ' ').trim()
})()`
const SCENE = `document.querySelector('dialog.ab-card[open] .ab-chat-scene')`

/** Loads `path` afresh at `size`, and waits for its card, landed. */
async function load(path: string, size: object = DESKTOP) {
  await browser.forget()
  await browser.load({ ...size, reduceMotion: true, url: at(path) })
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000),
    `no card at ${path}`,
  )
}

/** Loads a room's address afresh at `size`, and waits for its scene, in the room, its messages in. */
async function room(path: string, size: object = DESKTOP) {
  await load(path, size)
  assert.ok(
    await browser.waitFor(
      `${SCENE}?.dataset.room && document.querySelector('.ab-chat-msg') && document.fonts.status === 'loaded'`,
      10_000,
    ),
    `no room with messages at ${path}`,
  )
}

/** Presses the open card's Chat about it with the keyboard. */
async function pressChat() {
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card[open] button')].find((button) => button.textContent.trim() === 'Chat about it').focus(); true`,
  )
  await browser.press('Enter')
}

test('Discover and an open card ask the chat server for nothing; Esc closes the card from the chat scene', async () => {
  const from = requests.length
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown(), 'no titles showed')
  await browser.search('frieren')
  const link = `document.querySelector('.ab-results a[href="/anime/154587"]')`
  assert.ok(await browser.waitFor(link, 10_000), 'no result for Frieren')
  await browser.evaluate(`${link}.click(); true`)
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
  const chatServer = () =>
    requests.slice(from).filter(({ url }) => url.startsWith(`${server.address}/`))
  assert.deepEqual(chatServer(), [], 'the page asked the chat server before Chat about it')
  assert.ok(
    requests.slice(from).every(({ url }) => !CHAT_FILE.test(url)),
    "the chat's file loaded before Chat about it",
  )

  await pressChat()
  assert.ok(await browser.waitFor(SCENE, 10_000), 'Chat about it opened no scene')
  await browser.press('Escape')
  assert.ok(
    await browser.waitFor(`!document.querySelector('dialog.ab-card') && location.pathname === '/'`),
    "Esc didn't close the card from the chat scene",
  )
})

test('in a room the Tab stops are the bar, the picker (one stop for the chips), the list, then Sign in to post, and the arrow keys move among the chips', async () => {
  const walk = async (stops: string[]) => {
    await browser.evaluate(`document.querySelector('dialog[open] .ab-close').focus(); true`)
    const forward = [await browser.evaluate<string>(FOCUS)]
    for (let i = 1; i < stops.length; i++) {
      await browser.press('Tab')
      forward.push(await browser.evaluate<string>(FOCUS))
    }
    const backward = [forward.at(-1)]
    for (let i = 1; i < stops.length; i++) {
      await browser.press('Tab', true)
      backward.push(await browser.evaluate<string>(FOCUS))
    }
    assert.deepEqual({ forward, backward }, { forward: stops, backward: stops.toReversed() })
  }
  await room('/anime/1?ep=5')
  await walk(['Close title card', 'Details', 'Ep 5', 'Messages in Episode 5', 'Sign in to post'])
  // The chips are one stop, and the arrow keys, Home and End move along them.
  await browser.evaluate(
    `document.querySelector('.ab-chat-chip[aria-pressed="true"]').focus(); true`,
  )
  const keys: string[] = []
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowLeft', 'End', 'Home'] as const) {
    await browser.press(key)
    keys.push(await browser.evaluate<string>(FOCUS))
  }
  assert.deepEqual(keys, ['Ep 6', 'Ep 5', 'Ep 4', 'Ep 26', 'General'])

  // Past 26 episodes, the long-series picker: each of its parts a stop of its own.
  await room('/anime/154587?ep=5')
  await walk([
    'Close title card',
    'Details',
    'General',
    'Latest (Ep 28)',
    'Previous',
    'Next',
    'Episode',
    'Messages in Episode 5',
    'Sign in to post',
  ])
})

// Where a part is, and whether it shows: its box, and whether the point at its middle is its own.
const box = (selector: string) => `(() => {
  const part = document.querySelector(${JSON.stringify(selector)})
  if (!part) return null
  const { left, right, top, bottom } = part.getBoundingClientRect()
  const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
  return { left, right, top, bottom, shows: Boolean(hit && part.contains(hit)) }
})()`
type Box = { left: number; right: number; top: number; bottom: number; shows: boolean } | null

test('on a narrow card General stays pinned while the chips scroll beside it; with a mouse › pages the row on, ‹ back, and the open room’s chip is in view as it opens', async () => {
  await room('/anime/1?ep=20', PHONE)
  const ROW = `document.querySelector('.ab-chat-chips')`
  const state = () =>
    browser.evaluate<{ chip: Box; row: Box; general: Box; back: boolean; on: boolean }>(`({
      chip: ${box('.ab-chat-chip[aria-pressed="true"]')},
      row: ${box('.ab-chat-chips')},
      general: ${box('.ab-chat-picker > .ab-chat-chip')},
      back: Boolean(document.querySelector('.ab-chat-page[data-way="back"]')),
      on: Boolean(document.querySelector('.ab-chat-page[data-way="on"]')),
    })`)
  const opened = await state()
  // Episode 20's chip, in view inside the row, clear of the arrows and fades at its edges (56px).
  assert.ok(opened.chip && opened.row, 'no chip or row')
  assert.ok(
    opened.chip.shows &&
      opened.chip.left >= opened.row.left + 56 - 1 &&
      opened.chip.right <= opened.row.right - 56 + 1,
    `Ep 20's chip isn't in view as its room opens: ${JSON.stringify(opened)}`,
  )
  assert.equal(
    await browser.evaluate(`document.querySelector('.ab-chat-picker > .ab-chat-chip').textContent`),
    'General',
  )

  // To the row's end: General still in its place, whole and showing, and only ‹ left.
  await browser.evaluate(`${ROW}.scrollLeft = ${ROW}.scrollWidth; true`)
  assert.ok(await browser.waitFor(`!document.querySelector('.ab-chat-page[data-way="on"]')`, 5000))
  const end = await state()
  assert.deepEqual(end.general, opened.general, 'General moved as the chips scrolled')
  assert.ok(end.general?.shows, 'General is hidden with the chips scrolled to their end')
  assert.deepEqual([end.back, end.on], [true, false])

  // From the row's start, › pages it on, by most of its width, and ‹ then shows, and pages it back.
  await browser.evaluate(`${ROW}.scrollLeft = 0; true`)
  assert.ok(
    await browser.waitFor(`!document.querySelector('.ab-chat-page[data-way="back"]')`, 5000),
  )
  const width = await browser.evaluate<number>(`${ROW}.clientWidth`)
  await browser.evaluate(`document.querySelector('.ab-chat-page[data-way="on"]').click(); true`)
  assert.ok(
    await browser.waitFor(`${ROW}.scrollLeft >= ${width / 2}`, 5000),
    `› didn't page the row on: ${await browser.evaluate(`${ROW}.scrollLeft`)} of ${width}px`,
  )
  assert.ok(await browser.waitFor(`document.querySelector('.ab-chat-page[data-way="back"]')`, 5000))
  await browser.evaluate(`document.querySelector('.ab-chat-page[data-way="back"]').click(); true`)
  assert.ok(await browser.waitFor(`${ROW}.scrollLeft === 0`, 5000), "‹ didn't page the row back")
})

// The row and the open room's chip, and whether each arrow is drawn (a touch screen hides them).
const ROW_STATE = `(() => {
  const drawn = (way) => {
    const arrow = document.querySelector('.ab-chat-page[data-way="' + way + '"]')
    return Boolean(arrow) && getComputedStyle(arrow).display !== 'none'
  }
  const row = document.querySelector('.ab-chat-chips')
  return {
    chip: ${box('.ab-chat-chip[aria-pressed="true"]')},
    row: ${box('.ab-chat-chips')},
    back: drawn('back'),
    on: drawn('on'),
    fades: getComputedStyle(row).maskImage !== 'none',
    scrolled: row.scrollLeft,
  }
})()`
type RowState = {
  chip: Box
  row: Box
  back: boolean
  on: boolean
  fades: boolean
  scrolled: number
}
// The open room's chip whole inside the row, clear of the fades at its edges (56px).
const chipInView = ({ chip, row }: RowState) =>
  Boolean(chip && row && chip.left >= row.left + 56 - 1 && chip.right <= row.right - 56 + 1)

test('on a touch screen the row has no arrows, as a finger swipes it: it fades at each edge with more beyond it, and the open room’s chip is in view', async () => {
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    await room('/anime/1?ep=20', PHONE)
    const touch = await browser.evaluate<RowState>(ROW_STATE)
    assert.deepEqual(
      { back: touch.back, on: touch.on, fades: touch.fades, chip: chipInView(touch) },
      { back: false, on: false, fades: true, chip: true },
      `on a touch screen: ${JSON.stringify(touch)}`,
    )
    // The row still scrolls, as a swipe scrolls it, with more each way from Episode 20.
    assert.ok(touch.scrolled > 0, 'the row is not scrolled to Episode 20')
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
  // With a mouse, at the same width, both arrows are drawn.
  await room('/anime/1?ep=20', PHONE)
  const mouse = await browser.evaluate<RowState>(ROW_STATE)
  assert.deepEqual([mouse.back, mouse.on], [true, true], `with a mouse: ${JSON.stringify(mouse)}`)
})

test('the open room’s chip stays in view as the card narrows and widens, as a phone turned or a window resized does', async () => {
  const size = (width: number) =>
    browser.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 875,
      deviceScaleFactor: 2,
      mobile: true,
    })
  const inView = `(() => {
    const chip = document.querySelector('.ab-chat-chip[aria-pressed="true"]').getBoundingClientRect()
    const row = document.querySelector('.ab-chat-chips').getBoundingClientRect()
    return chip.left >= row.left + 56 - 1 && chip.right <= row.right - 56 + 1
  })()`
  // Episode 5 shows without scrolling at 768px, and is past the row's end at 375px.
  await room('/anime/1?ep=5', { width: 768, height: 875, phone: true })
  const wide = await browser.evaluate<RowState>(ROW_STATE)
  assert.ok(chipInView(wide), `Ep 5's chip isn't in view at 768px: ${JSON.stringify(wide)}`)
  for (const width of [375, 768, 425]) {
    await size(width)
    assert.ok(
      await browser.waitFor(inView, 5000),
      `Ep 5's chip isn't in view once the card is ${width}px wide: ${JSON.stringify(
        await browser.evaluate<RowState>(ROW_STATE),
      )}`,
    )
  }
})

test('on a wide card Cowboy Bebop’s 26 chips all show, wrapped beside General, with no scrolling', async () => {
  await room('/anime/1?ep=5')
  const chips = await browser.evaluate<
    { name: string; shows: boolean; inside: boolean }[]
  >(`(() => {
    const scene = document.querySelector('.ab-chat-scene').getBoundingClientRect()
    return [...document.querySelectorAll('.ab-chat-picker .ab-chat-chip')].map((chip) => {
      const { left, right, top, bottom } = chip.getBoundingClientRect()
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      return { name: chip.textContent, shows: Boolean(hit && chip.contains(hit)), inside: left >= scene.left && right <= scene.right && bottom <= innerHeight }
    })
  })()`)
  assert.equal(chips.length, 27)
  assert.deepEqual(
    chips.filter(({ shows, inside }) => !shows || !inside).map(({ name }) => name),
    [],
    'chips out of sight',
  )
  assert.equal(
    await browser.evaluate(`document.querySelectorAll('.ab-chat-page').length`),
    0,
    'a wide card shows an arrow for the chips',
  )
})

test('the card fits the window, with the composer’s place whole in view and only the room scrolling, at 1440 × 900, 390 × 844 and 360 × 640, with chips and with the long-series picker', async () => {
  const fits: Record<string, unknown> = {}
  const whole: Record<string, unknown> = {}
  for (const size of [DESKTOP, PHONE, SMALL])
    // Cowboy Bebop's chips, and Frieren's long name and long-series picker.
    for (const path of ['/anime/1?ep=5', '/anime/154587?ep=5']) {
      await room(path, size)
      const where = `${path} at ${size.width} × ${size.height}`
      fits[where] = await browser.evaluate<Record<string, unknown>>(`(() => {
        const card = document.querySelector('dialog.ab-card[open]')
        const foot = document.querySelector('.ab-chat-foot').getBoundingClientRect()
        const picker = document.querySelector('.ab-chat-picker').getBoundingClientRect()
        const sheet = document.querySelector('.ab-sheet').getBoundingClientRect()
        return {
          foot: foot.top >= 0 && foot.bottom <= innerHeight && foot.height >= 48 && foot.right <= sheet.right,
          picker: picker.top >= 0 && picker.bottom <= innerHeight && picker.right <= sheet.right,
          cardScrolls: card.scrollHeight > card.clientHeight + 1,
          sideways: document.documentElement.scrollWidth > innerWidth || card.scrollWidth > card.clientWidth,
        }
      })()`)
      whole[where] = { foot: true, picker: true, cardScrolls: false, sideways: false }
    }
  assert.deepEqual(fits, whole)
})

test('a chat file that fails to load says so under Chat about it, which keeps focus, and Try again loads it; so does its stylesheet', async () => {
  for (const file of [CHAT_FILE, CHAT_SHEET]) {
    // A fresh browser each time: one that loaded the file keeps it.
    await load('/anime/154587')
    await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
    await browser.failRequests(file)
    try {
      await pressChat()
      assert.ok(
        await browser.waitFor(`document.querySelector('dialog.ab-card [role="alert"]')`, 10_000),
        `no line once ${file} failed`,
      )
      assert.deepEqual(
        await browser.evaluate(`({
          line: document.querySelector('dialog.ab-card [role="alert"]').textContent.replace(/\\s+/g, ' ').trim(),
          focus: ${FOCUS},
          scene: Boolean(${SCENE}),
        })`),
        { line: 'Chat couldn’t load. Try again', focus: 'Chat about it', scene: false },
        String(file),
      )
    } finally {
      await browser.failRequests(null)
    }
    await browser.evaluate(`document.querySelector('dialog.ab-card .ab-retry').focus(); true`)
    await browser.press('Enter')
    assert.ok(await browser.waitFor(SCENE, 10_000), `Try again opened no scene after ${file}`)
    assert.ok(
      await browser.waitFor(`document.activeElement.id === 'ab-chat-title'`, 5000),
      'the scene took no focus',
    )
    assert.deepEqual(
      await browser.evaluate(`({
        line: Boolean(document.querySelector('dialog.ab-card [role="alert"]')),
        styled: getComputedStyle(document.querySelector('.ab-chat-room')).borderTopWidth,
      })`),
      { line: false, styled: '3px' },
    )
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
})

test('a chat file still missing as Try again asks for it again reloads the page at its own address, room and all, but not offline', async () => {
  // As after a new version of the site, where the chat's old file is gone for good: what comes in
  // its place (on Vercel, the site's page) fails as the file, every time it is asked for.
  await browser.forget()
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  await browser.failRequests(CHAT_FILE)
  try {
    await browser.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/154587?ep=5') })
    const line = `document.querySelector('dialog.ab-card [role="alert"] .ab-retry')`
    const how = `performance.getEntriesByType('navigation')[0].type`
    assert.ok(await browser.waitFor(line, 10_000), 'no line as the room’s address opened')
    // The first failure only says so: the page reloads for Try again, never on its own.
    assert.equal(await browser.evaluate(how), 'navigate')
    await browser.evaluate(`window.abSamePage = true; ${line}.focus(); true`)
    await browser.press('Enter')
    assert.ok(
      await browser.waitFor(`!window.abSamePage && ${how} === 'reload' && ${line}`, 10_000),
      'Try again didn’t reload the page',
    )
    assert.equal(
      await browser.evaluate('location.pathname + location.search'),
      '/anime/154587?ep=5',
    )

    // Offline, a reload would bring only the browser's own error page, so the line stays.
    await browser.evaluate(
      `Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }); window.abSamePage = true; ${line}.focus(); true`,
    )
    const failed = () => requests.filter(({ url, error }) => CHAT_FILE.test(url) && error).length
    const before = failed()
    await browser.press('Enter')
    assert.ok(await poll(async () => failed() > before, 10_000), 'Try again asked for nothing')
    // Back online, the next Try again loads it, in the same page.
    await browser.failRequests(null)
    await browser.evaluate(`delete navigator.onLine; ${line}.focus(); true`)
    await browser.press('Enter')
    assert.ok(await browser.waitFor(SCENE, 10_000), 'Try again opened no scene once online')
    assert.equal(await browser.evaluate('window.abSamePage'), true, 'the page reloaded offline')
  } finally {
    await browser.failRequests(null)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
