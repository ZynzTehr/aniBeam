// The episode strip's marks (the user's picks of 2026-12-07, after the episode-picker mockup's idea
// A): NEW! on a title still airing's newest episode and SOON on its next, FIN on a finished title's
// last, each heard as part of a name, never as its own words; SOON no button and no room; and an
// airing title's strip opening at its newest end. The page's chat is the file's own chat server
// (see chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, type Answer } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { copyIn } from './recordings.ts'

let server: ChatServer
let browser: Browser
// How Cowboy Bebop's own answer comes, as each check stages it: its status, its episodes and its
// next episode's airing. Only Frieren's own answer is recorded (title-154587.json), finished.
const BEBOP: Media = copyIn('list-12', 1)!
type As = Partial<Media> & { status?: string }
const AS: Record<string, As> = {
  finished: { status: 'FINISHED' },
  cancelled: { status: 'CANCELLED' },
  // Airing, 12 of 24 out.
  airing: { status: 'RELEASING', episodes: 24, nextAiringEpisode: { episode: 13, airingAt: 2e9 } },
}
let as: As = AS.finished
before(async () => {
  server = await ChatServer.start()
  browser = await Browser.open()
  await server.use(browser)
  await browser.rewriteAniList(({ request }: Answer) =>
    request.query === QUERIES.title && request.variables.id === BEBOP.id
      ? { status: 200, body: { data: { Media: { ...BEBOP, ...as } } } }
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

const PHONE = { width: 390, height: 844, phone: true }
const at = (path: string) => new URL(path, BASE_URL).href
const SCENE = `document.querySelector('dialog.ab-card[open] .ab-chat-scene')`
// What has focus, by its name: its label, or its text, less any part hidden from screen readers.
const FOCUS = `(() => {
  const part = document.activeElement
  if (part === document.body) return 'the page'
  if (part.labels?.length) return part.labels[0].textContent.trim()
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  return part.getAttribute('aria-label') ?? copy.textContent.replace(/\\s+/g, ' ').trim()
})()`

/** Loads a room's address afresh at `size`, Cowboy Bebop's answer as `how`, until its room shows. */
async function room(path: string, how: As = AS.finished, size: object = PHONE) {
  as = how
  await browser.forget()
  await browser.load({ ...size, reduceMotion: true, url: at(path) })
  assert.ok(
    await browser.waitFor(
      `${SCENE}?.dataset.room && document.querySelector('.ab-chat-tiles .ab-chat-tile') && document.fonts.status === 'loaded'`,
      10_000,
    ),
    `no room with its strip at ${path}`,
  )
}

/**
 * What a screen reader finds in the strip, from the browser's accessibility tree: each button's
 * role and name, and each piece of text not in a button, by its words; and the stickers as drawn,
 * each with the name of the tile it is on.
 */
async function heard() {
  const { nodes } = await browser.send('Accessibility.getFullAXTree')
  type Node = {
    nodeId: string
    parentId?: string
    ignored: boolean
    role?: { value: string }
    name?: { value: string }
  }
  const byId = new Map<string, Node>(nodes.map((node: Node) => [node.nodeId, node]))
  const group = (nodes as Node[]).find(
    (node) => node.role?.value === 'group' && node.name?.value === 'Rooms',
  )
  assert.ok(group, 'no group named Rooms')
  const inGroup = (node: Node) => {
    for (let up = node.parentId; up; up = byId.get(up)?.parentId)
      if (up === group.nodeId) return true
    return false
  }
  const inButton = (node: Node) => {
    for (let up = node.parentId; up; up = byId.get(up)?.parentId)
      if (byId.get(up)?.role?.value === 'button') return true
    return false
  }
  const found = (nodes as Node[]).filter((node) => !node.ignored && inGroup(node))
  return {
    buttons: found
      .filter((node) => node.role?.value === 'button')
      .map((node) => node.name?.value ?? ''),
    texts: found
      .filter((node) => node.role?.value === 'StaticText' && !inButton(node))
      .map((node) => node.name?.value ?? ''),
    stickers: await browser.evaluate<{ on: string; says: string }[]>(
      `[...document.querySelectorAll('.ab-chat-tiles i')].map((sticker) => ({ on: sticker.closest('button')?.getAttribute('aria-label') ?? sticker.parentElement.querySelector('.sr-only')?.textContent, says: sticker.textContent }))`,
    ),
  }
}

test('a title still airing: NEW! on its newest, heard as newest, then its next greyed, SOON, heard as not out yet, no button; its strip opens at its newest end', async () => {
  await room('/anime/1?ep=all', AS.airing)
  const { buttons, texts, stickers } = await heard()
  assert.deepEqual(stickers, [
    { on: 'Episode 12, newest', says: 'NEW!' },
    { on: 'Episode 13, not out yet', says: 'SOON' },
  ])
  assert.deepEqual(buttons, [
    'General',
    ...Array.from({ length: 11 }, (_, i) => `Episode ${i + 1}`),
    'Episode 12, newest',
  ])
  // SOON is heard as its words alone, not as a button; no sticker is heard as its own words.
  assert.deepEqual(texts, ['Episode 13, not out yet'])
  // One SOON, the next episode; none past it, no room for it, and nothing in it to focus.
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const soon = [...document.querySelectorAll('.ab-chat-soon')]
      return { count: soon.length, tag: soon[0].localName, focusable: soon[0].querySelectorAll('button, [tabindex], a, input').length + (soon[0].tabIndex >= 0 ? 1 : 0), last: document.querySelector('.ab-chat-tiles').lastElementChild === soon[0] }
    })()`),
    { count: 1, tag: 'span', focusable: 0, last: true },
  )
  // Opened in General, the strip shows its newest end, NEW! and SOON in view.
  assert.ok(
    await browser.waitFor(
      `(() => { const row = document.querySelector('.ab-chat-tiles'); return row.scrollWidth > row.clientWidth && Math.abs(row.scrollLeft - (row.scrollWidth - row.clientWidth)) <= 1 })()`,
      5000,
    ),
    `the strip isn't at its newest end: ${await browser.evaluate(`document.querySelector('.ab-chat-tiles').scrollLeft`)}`,
  )
  // The arrow keys and End stop at the newest, never at SOON, and the next Tab stop is the room's.
  await browser.evaluate(`document.querySelector('.ab-chat-general').focus(); true`)
  const keys: string[] = []
  for (const key of ['End', 'ArrowRight', 'ArrowLeft', 'ArrowRight'] as const) {
    await browser.press(key)
    keys.push(await browser.evaluate<string>(FOCUS))
  }
  assert.deepEqual(keys, [
    'Episode 12, newest',
    'Episode 12, newest',
    'Episode 11',
    'Episode 12, newest',
  ])
  // The room, empty, has its one button next.
  await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUS), 'Be the first to say something.')
})

test('an airing title opened at an episode shows that episode’s tile, not the newest end', async () => {
  await room('/anime/1?ep=2', AS.airing)
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const row = document.querySelector('.ab-chat-tiles').getBoundingClientRect()
      const tile = document.querySelector('.ab-chat-tile[aria-pressed="true"]').getBoundingClientRect()
      return { name: document.querySelector('.ab-chat-tile[aria-pressed="true"]').getAttribute('aria-label'), inView: tile.left >= row.left && tile.right <= row.right }
    })()`),
    { name: 'Episode 2', inView: true },
  )
})

test('a finished title: FIN on its last, heard as last, with no NEW! and no SOON; a cancelled one has no sticker', async () => {
  for (const [path, how] of [
    ['/anime/154587?ep=5', AS.finished],
    ['/anime/1?ep=5', AS.finished],
  ] as const) {
    await room(path, how)
    const { buttons, texts, stickers } = await heard()
    const last = path.startsWith('/anime/1?') ? 26 : 28
    assert.deepEqual(stickers, [{ on: `Episode ${last}, last`, says: 'FIN' }], path)
    assert.ok(buttons.includes(`Episode ${last}, last`), `${path}: ${buttons.join(', ')}`)
    assert.deepEqual(texts, [], `${path}: words heard outside the tiles`)
    assert.equal(await browser.evaluate(`document.querySelectorAll('.ab-chat-soon').length`), 0)
  }
  await room('/anime/1?ep=5', AS.cancelled)
  const { buttons, stickers } = await heard()
  assert.deepEqual(stickers, [])
  assert.equal(buttons.at(-1), 'Episode 26')
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
