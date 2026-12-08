// The chat scene (the Phase 7 plan's PR 2, item 3, and the user's picks after the chat lab,
// 2026-12-05): loaded only as "Chat about it" is pressed, and saying so when it can't load; focus
// and the dialog's name; the Tab stops; the episode strip (the user's pick, 2026-12-07), General
// pinned and the tiles a row of their own on a phone, a short strip's wrapped on a wide card, its
// look, its size on a phone and its focus ring; and the card fitting the window, the composer's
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
  for (const room of [
    'anime:1:ep:5',
    'anime:1:ep:20',
    'anime:154587:ep:5',
    'anime:154587:ep:28',
    'anime:154587:all',
  ])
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
// A part's name, as a screen reader hears it: its label, or its text, less any part hidden.
const nameOf = (part: string) => `((part) => {
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  return part.getAttribute('aria-label') ?? copy.textContent.replace(/\\s+/g, ' ').trim()
})(${part})`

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

test('in a room the Tab stops are the bar, the strip (one stop for its tiles), the list, then Sign in to post, and the arrow keys move among the tiles', async () => {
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
  await walk([
    'Close title card',
    'Details',
    'Episode 5',
    'Messages in Episode 5',
    'Sign in to post',
  ])
  // The tiles are one stop, and the arrow keys, Home and End move along them.
  await browser.evaluate(
    `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
  )
  const keys: string[] = []
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowLeft', 'End', 'Home'] as const) {
    await browser.press(key)
    keys.push(await browser.evaluate<string>(FOCUS))
  }
  assert.deepEqual(keys, ['Episode 6', 'Episode 5', 'Episode 4', 'Episode 26, last', 'General'])

  // Past 26 episodes, one strip too, its tiles one stop, then JUMP (the long-series picker's Latest,
  // Previous, Next and its list, each a stop of its own, gave way to them on 2026-12-07).
  await room('/anime/154587?ep=5')
  await walk([
    'Close title card',
    'Details',
    'Episode 5',
    'Jump to an episode',
    'Messages in Episode 5',
    'Sign in to post',
  ])

  // Before a room is picked, the strip is one stop, at General, and its scrolling row never one,
  // though none of its tiles is in the Tab order then: Tab goes on to JUMP.
  await load('/anime/154587')
  await pressChat()
  assert.ok(await browser.waitFor(`${SCENE}?.querySelector('.ab-chat-pick-first')`, 10_000))
  await walk(['Close title card', 'Details', 'General'])
  await browser.evaluate(`document.querySelector('.ab-chat-general').focus(); true`)
  await browser.press('Tab')
  assert.deepEqual(
    await browser.evaluate(
      `({ row: document.activeElement.matches('.ab-chat-tiles'), jump: document.activeElement.matches('.ab-chat-jump') })`,
    ),
    { row: false, jump: true },
    `Tab from General went to ${await browser.evaluate(FOCUS)}`,
  )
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

// How far in from an edge of the row with more beyond it the fade (22 px) and, with a mouse, the
// arrow (2 px in, 28 px wide, its shadow 2 px) reach (chat.css): a tile brought into view is clear
// of them, its focus ring too.
const CLEAR = 32

test('on a narrow card General stays pinned while the tiles scroll beside it; with a mouse › pages the row on, ‹ back, and the open room’s tile is in view as it opens', async () => {
  await room('/anime/1?ep=20', PHONE)
  const ROW = `document.querySelector('.ab-chat-tiles')`
  const state = () =>
    browser.evaluate<{ chip: Box; row: Box; general: Box; back: boolean; on: boolean }>(`({
      chip: ${box('.ab-chat-tile[aria-pressed="true"]')},
      row: ${box('.ab-chat-tiles')},
      general: ${box('.ab-chat-general')},
      back: Boolean(document.querySelector('.ab-chat-page[data-way="back"]')),
      on: Boolean(document.querySelector('.ab-chat-page[data-way="on"]')),
    })`)
  const opened = await state()
  // Episode 20's tile, in view inside the row, clear of the fades at its edges.
  assert.ok(opened.chip && opened.row, 'no tile or row')
  assert.ok(
    opened.chip.shows &&
      opened.chip.left >= opened.row.left + CLEAR &&
      opened.chip.right <= opened.row.right - CLEAR,
    `Episode 20's tile isn't in view as its room opens: ${JSON.stringify(opened)}`,
  )
  // General is the strip's first tile, by its name.
  assert.equal(
    await browser.evaluate(nameOf(`document.querySelector('.ab-chat-picker > *')`)),
    'General',
  )

  // To the row's end: General still in its place, whole and showing, and only ‹ left.
  await browser.evaluate(`${ROW}.scrollLeft = ${ROW}.scrollWidth; true`)
  assert.ok(await browser.waitFor(`!document.querySelector('.ab-chat-page[data-way="on"]')`, 5000))
  const end = await state()
  assert.deepEqual(end.general, opened.general, 'General moved as the tiles scrolled')
  assert.ok(end.general?.shows, 'General is hidden with the tiles scrolled to their end')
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

// The row and the open room's tile, and whether each arrow is drawn (a touch screen hides them).
const ROW_STATE = `(() => {
  const drawn = (way) => {
    const arrow = document.querySelector('.ab-chat-page[data-way="' + way + '"]')
    return Boolean(arrow) && getComputedStyle(arrow).display !== 'none'
  }
  const row = document.querySelector('.ab-chat-tiles')
  return {
    chip: ${box('.ab-chat-tile[aria-pressed="true"]')},
    row: ${box('.ab-chat-tiles')},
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
// The open room's tile whole inside the row, clear of the fades at its edges.
const chipInView = ({ chip, row }: RowState) =>
  Boolean(chip && row && chip.left >= row.left + CLEAR && chip.right <= row.right - CLEAR)

test('on a touch screen the row has no arrows, as a finger swipes it: it fades at each edge with more beyond it, and the open room’s tile is in view', async () => {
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

test('the open room’s tile stays in view as the card narrows and widens, as a phone turned or a window resized does', async () => {
  const size = (width: number) =>
    browser.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 875,
      deviceScaleFactor: 2,
      mobile: true,
    })
  const inView = `(() => {
    const chip = document.querySelector('.ab-chat-tile[aria-pressed="true"]').getBoundingClientRect()
    const row = document.querySelector('.ab-chat-tiles').getBoundingClientRect()
    return chip.left >= row.left + ${CLEAR} && chip.right <= row.right - ${CLEAR}
  })()`
  // Episode 5 shows without scrolling at 768px, and is past the row's end at 375px.
  await room('/anime/1?ep=5', { width: 768, height: 875, phone: true })
  const wide = await browser.evaluate<RowState>(ROW_STATE)
  assert.ok(chipInView(wide), `Episode 5's tile isn't in view at 768px: ${JSON.stringify(wide)}`)
  for (const width of [375, 768, 425]) {
    await size(width)
    assert.ok(
      await browser.waitFor(inView, 5000),
      `Episode 5's tile isn't in view once the card is ${width}px wide: ${JSON.stringify(
        await browser.evaluate<RowState>(ROW_STATE),
      )}`,
    )
  }
})

test('on a wide card Cowboy Bebop’s 26 tiles all show, wrapped beside General, with no scrolling', async () => {
  await room('/anime/1?ep=5')
  const chips = await browser.evaluate<
    { name: string; shows: boolean; inside: boolean }[]
  >(`(() => {
    const scene = document.querySelector('.ab-chat-scene').getBoundingClientRect()
    return [...document.querySelectorAll('.ab-chat-picker .ab-chat-tile')].map((chip) => {
      const { left, right, top, bottom } = chip.getBoundingClientRect()
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      return { name: chip.getAttribute('aria-label') ?? chip.textContent, shows: Boolean(hit && chip.contains(hit)), inside: left >= scene.left && right <= scene.right && bottom <= innerHeight }
    })
  })()`)
  assert.equal(chips.length, 27)
  assert.deepEqual(
    chips.filter(({ shows, inside }) => !shows || !inside).map(({ name }) => name),
    [],
    'tiles out of sight',
  )
  assert.deepEqual(
    await browser.evaluate(`({
      arrows: document.querySelectorAll('.ab-chat-page').length,
      scrolls: [...document.querySelectorAll('.ab-chat-picker *')].some((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== 'visible'),
    })`),
    { arrows: 0, scrolls: false },
    'a wide card scrolls the tiles, or shows an arrow for them',
  )
})

test('a long strip stays one row on a wide card too, which scrolls, with the arrows for a mouse', async () => {
  await room('/anime/154587?ep=5')
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const row = document.querySelector('.ab-chat-tiles')
      const tops = new Set([...row.querySelectorAll('.ab-chat-tile:not([aria-pressed="true"])')].map((tile) => Math.round(tile.getBoundingClientRect().top)))
      return { oneRow: tops.size === 1, scrolls: row.scrollWidth > row.clientWidth, on: Boolean(document.querySelector('.ab-chat-page[data-way="on"]')) }
    })()`),
    { oneRow: true, scrolls: true, on: true },
  )
})

// On a phone: how many episode tiles show in the row, at least half of each (its middle) inside it
// and not under anything; the tiles under 44 px either way; and the picker's parts, its row and
// each tile and arrow drawn outside the row's scroller, that reach past the card's sheet.
const PHONE_FIT = `(() => {
  const sheet = document.querySelector('dialog.ab-card[open] .ab-sheet').getBoundingClientRect()
  const row = document.querySelector('.ab-chat-tiles').getBoundingClientRect()
  const shown = [...document.querySelectorAll('.ab-chat-tiles > .ab-chat-tile')].filter((tile) => {
    const { left, right, top, bottom } = tile.getBoundingClientRect()
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    return (left + right) / 2 > row.left && (left + right) / 2 < row.right && Boolean(hit && tile.contains(hit))
  }).length
  const small = [...document.querySelectorAll('.ab-chat-picker .ab-chat-tile')].filter((tile) => tile.offsetWidth < 44 || tile.offsetHeight < 44).map((tile) => tile.getAttribute('aria-label') ?? tile.textContent)
  const out = [...document.querySelectorAll('.ab-chat-picker, .ab-chat-picker > *, .ab-chat-row > *')].filter((part) => {
    if (!part.checkVisibility()) return false
    const { left, right } = part.getBoundingClientRect()
    return left < sheet.left - 0.5 || right > sheet.right + 0.5
  }).map((part) => part.className)
  return { five: shown >= 5 || shown, small, out, sideways: document.documentElement.scrollWidth > innerWidth }
})()`

test('on a 390 px phone the strip shows at least five of Frieren’s 28 episodes, each tile 44 px or more, and nothing of the picker past the card’s edge', async () => {
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const touch of [true, false]) {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 5 })
    try {
      for (const ep of ['5', '28', 'all']) {
        await room(`/anime/154587?ep=${ep}`, PHONE)
        const where = `episode ${ep} ${touch ? 'by touch' : 'with a mouse'}`
        seen[where] = await browser.evaluate(PHONE_FIT)
        want[where] = { five: true, small: [], out: [], sideways: false }
      }
    } finally {
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    }
  }
  // With a mouse the arrows cover the row's ends, so fewer show: the touch screen's count is the one
  // a phone sees, and a mouse's must still show three, the arrows inside the row since the review
  // (clear of General's and JUMP's focus rings), and a tile kept 40 px from them.
  for (const where of Object.keys(seen))
    if (where.endsWith('mouse')) {
      const { five } = seen[where] as { five: true | number }
      if (five === true || five >= 3) (seen[where] as { five: unknown }).five = true
    }
  assert.deepEqual(seen, want)
})

// Each tile's look: whether it is pressed, its fill, whether it has halftone dots, its text color,
// its shadow, whether it tilts, its border's color and its text's line.
const LOOK = `[...document.querySelectorAll('.ab-chat-picker button.ab-chat-tile')].map((tile) => {
  const style = getComputedStyle(tile)
  return {
    name: tile.getAttribute('aria-label') ?? tile.querySelector('b').textContent,
    pressed: tile.getAttribute('aria-pressed'),
    fill: style.backgroundColor,
    dots: style.backgroundImage.includes('radial-gradient'),
    color: style.color,
    shadow: style.boxShadow,
    tilts: style.transform !== 'none',
    border: style.borderTopColor,
    line: style.textDecorationLine,
  }
})`
type Look = {
  name: string
  pressed: string
  fill: string
  dots: boolean
  color: string
  shadow: string
  tilts: boolean
  border: string
  line: string
}

test('the open room’s tile is pressed, inked solid, tilted, with a hot offset shadow and halftone dots, the others white and flat; a contrast theme outlines and underlines it', async () => {
  await room('/anime/1?ep=5', PHONE)
  const tiles = await browser.evaluate<Look[]>(LOOK)
  const open = (name: string) => name === 'Episode 5'
  assert.deepEqual(
    tiles.map(({ name, pressed, fill, dots, color, shadow, tilts }) => ({
      name,
      pressed,
      fill,
      dots,
      color,
      shadow,
      tilts,
    })),
    tiles.map(({ name }) => ({
      name,
      pressed: String(open(name)),
      fill: open(name) ? 'rgb(20, 20, 20)' : 'rgb(255, 255, 255)',
      dots: open(name),
      color: open(name) ? 'rgb(255, 255, 255)' : 'rgb(20, 20, 20)',
      shadow: open(name) ? 'rgb(255, 45, 85) 3px 3px 0px 0px' : 'rgb(20, 20, 20) 2px 2px 0px 0px',
      tilts: open(name),
    })),
  )
  assert.equal(tiles.length, 27)
  // A contrast theme paints every fill alike: the open room's tile keeps its own border color and
  // an underline, and only it.
  await browser.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value: 'reduce' },
      { name: 'forced-colors', value: 'active' },
    ],
  })
  try {
    const themed = await browser.evaluate<Look[]>(LOOK)
    const others = themed.filter(({ name }) => !open(name))
    const pressed = themed.find(({ name }) => open(name))!
    assert.deepEqual(
      {
        line: pressed.line,
        border: others.every(({ border }) => border !== pressed.border),
        others: [...new Set(others.map(({ line }) => line))],
      },
      { line: 'underline', border: true, others: ['none'] },
    )
  } finally {
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'forced-colors', value: 'none' },
      ],
    })
  }
})

// Two frames, so that what a key press started has been drawn.
const FRAMES = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`

// The focused tile's focus ring, its outline, and whether the ring, the outline's width and
// offset around the tile, lies whole inside the row's scroller, clear of a fade and an arrow at an
// edge with more beyond it, so that nothing cuts it off: General's, inside the card's sheet.
const RING = `(() => {
  const tile = document.activeElement
  const style = getComputedStyle(tile)
  const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
  const { left, right, top, bottom } = tile.getBoundingClientRect()
  const strip = tile.closest('.ab-chat-tiles')
  // General's, outside the row, inside the card's sheet, which cuts off what passes its edge.
  const row = (strip ?? tile.closest('.ab-sheet')).getBoundingClientRect()
  const back = strip?.hasAttribute('data-back') ? ${CLEAR} : 0
  const on = strip?.hasAttribute('data-on') ? ${CLEAR} : 0
  return {
    outline: style.outlineStyle + ' ' + style.outlineWidth + ' ' + style.outlineColor,
    whole: left - ring >= row.left + back - 0.5 && right + ring <= row.right - on + 0.5 && top - ring >= row.top - 0.5 && bottom + ring <= row.bottom + 0.5,
  }
})()`

test('a tile’s 4 px hot focus ring shows whole, never cut off by the scrolling row, at its start, in its middle and at its end', async () => {
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const size of [PHONE, DESKTOP]) {
    await room('/anime/154587?ep=5', size)
    await browser.evaluate(
      `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
    )
    for (const key of [null, 'End', 'ArrowLeft', 'Home', 'ArrowRight'] as const) {
      if (key) await browser.press(key)
      // The row's fades follow its scroll a frame later, as a scroll event comes.
      await browser.evaluate(FRAMES)
      const where = `${await browser.evaluate<string>(FOCUS)} at ${size.width}px`
      seen[where] = await browser.evaluate(RING)
      want[where] = { outline: 'solid 4px rgb(255, 45, 85)', whole: true }
    }
  }
  assert.deepEqual(seen, want)
  assert.equal(Object.keys(seen).length, 10)
})

test('with a mouse, the row’s arrows cover neither General’s focus ring nor JUMP’s, and pressing them never takes focus, which never falls to the page as the row reaches its end', async () => {
  await room('/anime/154587?ep=5', PHONE)
  // General's ring with the row scrolled, ‹ drawn; JUMP's with more on, › drawn.
  const overlap = (part: string, way: string) => `(() => {
    const focused = document.activeElement
    const style = getComputedStyle(focused)
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
    const box = focused.getBoundingClientRect()
    const arrow = document.querySelector('.ab-chat-page[data-way="${way}"]')
    if (!arrow) return 'no arrow'
    const a = arrow.getBoundingClientRect()
    return {
      focused: focused.matches(${JSON.stringify(part)}),
      overlap: a.left < box.right + ring && a.right > box.left - ring && a.top < box.bottom + ring && a.bottom > box.top - ring,
    }
  })()`
  await browser.evaluate(
    `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
  )
  await browser.press('Home')
  await browser.evaluate(FRAMES)
  const general = await browser.evaluate(overlap('.ab-chat-general', 'back'))
  await browser.press('Tab')
  await browser.evaluate(FRAMES)
  const jump = await browser.evaluate(overlap('.ab-chat-jump', 'on'))
  assert.deepEqual(
    { general, jump },
    { general: { focused: true, overlap: false }, jump: { focused: true, overlap: false } },
  )

  // Pressed by the mouse, › pages the row on to its end, where it goes: focus stays on JUMP.
  const took: string[] = []
  for (let i = 0; i < 20; i++) {
    const at = await browser.evaluate<{ x: number; y: number } | null>(`(() => {
      const arrow = document.querySelector('.ab-chat-page[data-way="on"]')
      if (!arrow) return null
      const { left, right, top, bottom } = arrow.getBoundingClientRect()
      return { x: (left + right) / 2, y: (top + bottom) / 2 }
    })()`)
    if (!at) break
    for (const type of ['mousePressed', 'mouseReleased'])
      await browser.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
    await browser.evaluate(FRAMES)
    took.push(await browser.evaluate<string>(`document.activeElement.className`))
  }
  assert.deepEqual(
    {
      end: await browser.evaluate(`!document.querySelector('.ab-chat-page[data-way="on"]')`),
      took: [...new Set(took)],
      focus: await browser.evaluate(FOCUS),
    },
    { end: true, took: ['ab-chat-tile ab-chat-jump'], focus: 'Jump to an episode' },
  )
})

test('opened at 1024 px with a mouse, then narrowed to a 320 px touch screen with no reload, as a browser’s device mode does, the open room’s tile comes back into view, with motion allowed', async () => {
  await browser.forget()
  await browser.load({ width: 1024, height: 768, url: at('/anime/154587?ep=5') })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-tiles [aria-pressed="true"]') && document.fonts.status === 'loaded'`,
      10_000,
    ),
  )
  const inView = `(() => {
    const strip = document.querySelector('.ab-chat-tiles')
    const row = strip.getBoundingClientRect()
    const tile = strip.querySelector('[aria-pressed="true"]').getBoundingClientRect()
    return tile.left >= row.left + (strip.hasAttribute('data-back') ? ${CLEAR} : 0) && tile.right <= row.right - (strip.hasAttribute('data-on') ? ${CLEAR} : 0)
  })()`
  assert.equal(await browser.evaluate(inView), true, 'not in view at 1024 px')
  try {
    // In one step, and in several, as a window dragged narrower.
    for (const widths of [[320], [900, 700, 500, 400, 320]]) {
      await browser.send('Emulation.setDeviceMetricsOverride', {
        width: 1024,
        height: 768,
        deviceScaleFactor: 1,
        mobile: false,
      })
      await browser.evaluate(FRAMES)
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await browser.send('Emulation.setEmitTouchEventsForMouse', {
        enabled: true,
        configuration: 'mobile',
      })
      for (const width of widths)
        await browser.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 720,
          deviceScaleFactor: 2,
          mobile: true,
        })
      // The row slides there, smoothly, as motion is allowed.
      assert.ok(
        await browser.waitFor(inView, 5000),
        `not in view at 320 px after ${widths.join(', ')}`,
      )
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await browser.send('Emulation.setEmitTouchEventsForMouse', { enabled: false })
    }
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await browser.send('Emulation.setEmitTouchEventsForMouse', { enabled: false })
  }
})

test('the card fits the window, with the composer’s place whole in view and only the room scrolling, at 1440 × 900, 390 × 844 and 360 × 640, with a short strip and a long one', async () => {
  const fits: Record<string, unknown> = {}
  const whole: Record<string, unknown> = {}
  for (const size of [DESKTOP, PHONE, SMALL])
    // Cowboy Bebop's short strip, and Frieren's long name and long strip.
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
