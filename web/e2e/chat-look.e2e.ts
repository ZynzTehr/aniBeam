// The chat scene against spec §3J (the Phase 7 plan's PR 2, item 5): at 360, 768 and 1440 px wide,
// with a banner and without, as it opens and once a room's history has come, no page-wide scroll,
// and the picker and the composer's place inside the card; every color it paints with what it
// stands on, for Frieren's color and the lightest and darkest cover colors in the recordings,
// the title's own color only as deriveAccent gives it; and the layout shift on a title's page
// while chat opens and a room's history comes, under 0.1; and with the card's AniList line at its
// foot, the bar and the composer's place still whole, the card never scrolling. Cowboy Bebop (26
// episodes, a short strip) and Frieren (28, a long one) both, and the page's chat is the file's
// own chat server (see chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { luminance } from '../src/lib/color.ts'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, sessionWindow, type Answer, type LayoutShift } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { copyIn, listsOf, recordings } from './recordings.ts'

let server: ChatServer
let browser: Browser
before(async () => {
  server = await ChatServer.start()
  // Each room the checks open holds a dozen messages from three senders, a long word among them.
  for (const room of ['anime:1:ep:5', 'anime:154587:ep:5'])
    for (let i = 1; i <= 12; i++)
      await server.seed(
        room,
        ['nao', 'kaito', 'riku'][i % 3],
        i === 6 ? `Aaa${'a'.repeat(140)}h, what an ending` : `Message ${i} from the room`,
      )
  browser = await Browser.open()
  await server.use(browser)
  await browser.watchLayoutShifts()
  // Each title's own answer, as the check wants it: with its banner or none, and in its own color
  // or another. Only Frieren's is recorded (title-154587.json), so Cowboy Bebop's is its list's
  // copy, with the status the room rules need.
  await browser.rewriteAniList(({ request, body }: Answer) => {
    if (request.query !== QUERIES.title) return null
    if (look.busy && request.variables.id === FRIEREN)
      return {
        status: 429,
        body: { data: null, errors: [{ message: 'Too Many Requests.', status: 429 }] },
        // A second away, so the app tries again in a second, not a minute.
        headers: { 'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 1) },
      }
    const media =
      request.variables.id === BEBOP.id
        ? { ...BEBOP, status: 'FINISHED' }
        : request.variables.id === FRIEREN
          ? body.data.Media
          : null
    if (!media) return null
    return {
      status: 200,
      body: {
        data: {
          Media: {
            ...media,
            ...(look.airing && {
              status: 'RELEASING',
              nextAiringEpisode: { episode: 29, airingAt: 2_000_000_000 },
            }),
            bannerImage: look.banner ? media.bannerImage : null,
            coverImage: { ...media.coverImage, color: look.color ?? media.coverImage.color },
          },
        },
      },
    }
  })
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
const FRIEREN = 154587
// How the title's answer comes (see before): with its banner or not, in its own color or this one;
// and Frieren's, airing up to its episode 28, or AniList's 429 in its place.
const look = { banner: true, color: null as string | null, airing: false, busy: false }
const SIZES = [
  { width: 360, height: 640, phone: true },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
]
const at = (path: string) => new URL(path, BASE_URL).href
const SCENE = `document.querySelector('dialog.ab-card[open] .ab-chat-scene')`

// The lightest and the darkest cover colors in the recordings, as AniList gives them.
const COLORS = [
  ...new Set(
    [...recordings().values()].flatMap((recording) =>
      Object.values(listsOf(recording))
        .flat()
        .flatMap(({ coverImage }) => (coverImage?.color ? [coverImage.color.toLowerCase()] : [])),
    ),
  ),
].sort((a, b) => luminance(a) - luminance(b))
const [DARKEST, LIGHTEST] = [COLORS[0], COLORS.at(-1)!]

/** Loads `path` afresh at `size`, and waits for its card, landed, in its fonts, with its banner or none. */
async function load(path: string, size: object) {
  await browser.forget()
  await browser.load({ ...size, reduceMotion: true, url: at(path) })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('dialog.ab-card.is-landed') && document.fonts.status === 'loaded'`,
      10_000,
    ),
    `no card at ${path}`,
  )
  assert.equal(
    await browser.evaluate(`Boolean(document.querySelector('dialog.ab-card[open] .ab-band img'))`),
    look.banner,
    `the card at ${path} has the wrong banner`,
  )
}

/** Presses the open card's Chat about it with the keyboard. */
async function pressChat() {
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card[open] button')].find((button) => button.textContent.trim() === 'Chat about it').focus(); true`,
  )
  await browser.press('Enter')
}

/**
 * Opens the title `id`'s chat scene at `size`: from its page by Chat about it, the picker alone
 * with its line ("opened"), or at its room for episode 5, once the room's messages have come.
 */
async function scene(id: number, size: object, state: 'opened' | 'in a room') {
  if (state === 'opened') {
    await load(`/anime/${id}`, size)
    await pressChat()
    assert.ok(
      await browser.waitFor(`${SCENE}?.querySelector('.ab-chat-pick-first')`, 10_000),
      `Chat about it opened no picker for ${id}`,
    )
  } else {
    await load(`/anime/${id}?ep=5`, size)
    assert.ok(
      await browser.waitFor(
        `${SCENE}?.dataset.room && document.querySelector('.ab-chat-msg')`,
        10_000,
      ),
      `no room with messages for ${id}`,
    )
  }
  await browser.animationsDone()
}

// Whether the page or the card scrolls sideways, and whether the picker and the composer's place
// (Sign in to post, where the composer will be) are whole inside the card's sheet and the window.
const FITS = `(() => {
  const card = document.querySelector('dialog.ab-card[open]')
  const sheet = card.querySelector('.ab-sheet').getBoundingClientRect()
  const inside = (selector) => {
    const part = document.querySelector(selector)
    if (!part) return 'none'
    const { left, right, top, bottom } = part.getBoundingClientRect()
    return left >= sheet.left - 0.5 && right <= sheet.right + 0.5 && top >= Math.max(sheet.top, 0) - 0.5 && bottom <= Math.min(sheet.bottom, innerHeight) + 0.5
  }
  return {
    pageSideways: document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth,
    cardSideways: card.scrollWidth > card.clientWidth,
    picker: inside('.ab-chat-picker'),
    composer: inside('.ab-chat-foot'),
  }
})()`

test('at 360, 768 and 1440 px, with a banner and without, opened and in a room, the page never scrolls sideways and the picker and the composer’s place are whole inside the card', async () => {
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  try {
    for (const banner of [true, false]) {
      look.banner = banner
      for (const size of SIZES)
        for (const id of [BEBOP.id, FRIEREN])
          for (const state of ['opened', 'in a room'] as const) {
            await scene(id, size, state)
            const where = `${id === FRIEREN ? 'Frieren' : 'Cowboy Bebop'} ${banner ? 'with' : 'without'} its banner, ${state}, at ${size.width} × ${size.height}`
            seen[where] = await browser.evaluate(FITS)
            want[where] = {
              pageSideways: false,
              cardSideways: false,
              picker: true,
              composer: state === 'opened' ? 'none' : true,
            }
          }
    }
  } finally {
    look.banner = true
  }
  assert.deepEqual(seen, want)
})

/**
 * Every color the chat scene paints, each with what it stands on, by name: a part's text on its
 * background, and its border on what lies around it, with their contrast. The names are the
 * scene's colors: ink, white, the paper, the name tag's grey for its time, the grey of a tile's
 * small label, brand hot-deep (your own messages, PR 4), brand hot (the open room's tile's label,
 * on ink, the episode strip of 2026-12-07), sun yellow (its stickers and JUMP), brand hot text (JUMP's
 * balloon), and the title's two accents (deriveAccent), the fill under ink and the text color on
 * white or paper. Any other color is named by its value.
 */
const SCENE_COLORS = `(() => {
  const scene = ${SCENE}
  const card = scene.closest('dialog')
  const swatch = document.createElement('i')
  card.append(swatch)
  const rgb = (value) => { swatch.style.color = value; return getComputedStyle(swatch).color }
  const accent = rgb(getComputedStyle(card).getPropertyValue('--anime-accent'))
  const accentText = rgb(getComputedStyle(card).getPropertyValue('--anime-accent-text'))
  const named = new Map([[rgb('#141414'), 'ink'], [rgb('#fff'), 'white'], [rgb('#f6f1e6'), 'paper'], [rgb('#d8d2c6'), 'tag grey'], [rgb('#6b6b6b'), 'grey'], [rgb('#d6002a'), 'hot-deep'], [rgb('#ff2d55'), 'hot'], [rgb('#ffd400'), 'sun'], [rgb('#c9003a'), 'hot text'], [accent, 'accent'], [accentText, 'accent text']])
  swatch.remove()
  const channel = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const lum = (color) => { const [r, g, b] = color.match(/[\\d.]+/g).map(Number); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b) }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return Math.round(((x + 0.05) / (y + 0.05)) * 10) / 10 }
  const seen = (color) => !/rgba\\(.*, 0\\)$/.test(color) && color !== 'transparent'
  const under = (part) => { for (let at = part; at; at = at.parentElement) { const bg = getComputedStyle(at).backgroundColor; if (seen(bg)) return bg } return rgb('#f6f1e6') }
  const name = (color) => named.get(color) ?? color
  const found = []
  for (const part of [scene, ...scene.querySelectorAll('*')]) {
    const style = getComputedStyle(part)
    if (!part.checkVisibility()) continue
    const label = part.localName + (part.className ? '.' + String(part.className).split(' ')[0] : '')
    if ([...part.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
      found.push({ part: label, what: 'text', color: name(style.color), on: name(under(part)), ratio: ratio(style.color, under(part)), least: 4.5 })
    if (parseFloat(style.borderTopWidth) > 0 && seen(style.borderTopColor))
      found.push({ part: label, what: 'border', color: name(style.borderTopColor), on: name(under(part.parentElement)), ratio: ratio(style.borderTopColor, under(part.parentElement)), least: 3 })
    if (seen(style.backgroundColor) && !named.has(style.backgroundColor))
      found.push({ part: label, what: 'fill', color: style.backgroundColor, on: name(under(part.parentElement)), ratio: ratio(style.backgroundColor, under(part.parentElement)), least: 3 })
  }
  return found
})()`

test('the scene paints only its own colors and the title’s accents as deriveAccent gives them, every text at 4.5:1 and every border at 3:1, for Frieren’s color and the lightest and darkest in the recordings', async () => {
  // Text in the title's color is deriveAccent's text color, on white or paper; ink on its fill.
  // The name tag is ink, with white and its grey on it, and your own red; a tile's small label is
  // grey on white, and hot on the open room's ink; a sticker is ink on sun yellow, or grey on white
  // (SOON); JUMP's label is ink on yellow, or yellow on ink with its balloon open, and the balloon's
  // line, saying why its box took nothing, is brand hot text on white.
  const PAIRS: Record<string, string[]> = {
    ink: ['white', 'paper', 'accent', 'sun'],
    white: ['ink', 'hot-deep'],
    'tag grey': ['ink'],
    grey: ['white', 'paper'],
    hot: ['ink'],
    'accent text': ['white', 'paper'],
    paper: [],
    accent: [],
    'hot-deep': [],
    sun: ['ink'],
    'hot text': ['white'],
  }
  const wrong: string[] = []
  const checked = new Set<string>()
  const stood = new Set<string>()
  try {
    for (const color of [null, LIGHTEST, DARKEST]) {
      look.color = color
      // Frieren airing too, for NEW! and SOON, and with JUMP's balloon open, saying why its box
      // took nothing.
      for (const [id, size, airing, balloon] of [
        [BEBOP.id, SIZES[0], false, false],
        [BEBOP.id, SIZES[2], false, false],
        [FRIEREN, SIZES[2], false, false],
        [FRIEREN, SIZES[2], true, false],
        [FRIEREN, SIZES[0], false, true],
      ] as const) {
        look.airing = airing
        await scene(id, size, 'in a room')
        if (balloon) {
          await browser.evaluate(`document.querySelector('.ab-chat-jump').click(); true`)
          assert.ok(await browser.waitFor(`document.activeElement.id === 'ab-chat-number'`, 5000))
          await browser.press('Enter')
          assert.ok(
            await browser.waitFor(
              `document.querySelector('#ab-chat-why').textContent !== ''`,
              5000,
            ),
          )
        }
        const where = `${id === FRIEREN ? 'Frieren' : 'Cowboy Bebop'}${airing ? ' airing' : ''}${balloon ? ' with JUMP open' : ''} in ${color ?? 'its own color'} at ${size.width}px`
        const colors = await browser.evaluate<
          {
            part: string
            what: string
            color: string
            on: string
            ratio: number
            least: number
          }[]
        >(SCENE_COLORS)
        for (const { part, what, color: painted, on, ratio, least } of colors) {
          checked.add(painted)
          stood.add(on)
          if (!(painted in PAIRS))
            wrong.push(`${where}: ${part}'s ${what} in ${painted}, not one of the scene's colors`)
          else if (what === 'text' && !PAIRS[painted].includes(on))
            wrong.push(`${where}: ${part}'s text in ${painted} on ${on}`)
          if (ratio < least)
            wrong.push(`${where}: ${part}'s ${what}, ${painted} on ${on}, at ${ratio}:1`)
        }
      }
    }
  } finally {
    look.color = null
    look.airing = false
  }
  assert.deepEqual(wrong, [], 'colors in the chat scene out of their pairs, or too faint')
  // So that a reading that misses can't pass: the title's own color, its text, is among them, and
  // the stickers' yellow.
  assert.ok(checked.has('accent text'), `no text in the title's color: ${[...checked].join(', ')}`)
  assert.ok(stood.has('sun'), `nothing read on a sticker: ${[...stood].join(', ')}`)
  assert.ok(checked.has('hot text'), `no line in the balloon: ${[...checked].join(', ')}`)
})

// Whether the chat's bar (its heading), Sign in to post and the card's AniList line are each whole
// on the screen and in reach of a click at their middle; whether the card is scrolled, or could be;
// and what has focus.
const PLACES = `(() => {
  const card = document.querySelector('dialog.ab-card[open]')
  const reach = (selector) => {
    const part = document.querySelector(selector)
    if (!part) return 'none'
    const { left, right, top, bottom } = part.getBoundingClientRect()
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    return top >= 0 && bottom <= innerHeight && Boolean(hit && part.contains(hit))
  }
  return {
    bar: reach('.ab-chat-title'),
    signIn: reach('.ab-chat-sign-in'),
    line: reach('.ab-card-status.is-shown'),
    cardScrolled: card.scrollTop,
    cardScrolls: card.scrollHeight > card.clientHeight,
    focus: document.activeElement.textContent.trim(),
  }
})()`

test('with the card’s AniList line at its foot, a room’s bar, its Sign in to post and the line are all whole and in reach, and Tab to Sign in to post scrolls nothing', async () => {
  // The card's line (see TitleCard's status) shows while AniList answers 429 for a title opened at
  // its address whose saved answer is out of date, as an airing title's is 6 hours on: Frieren,
  // staged as airing, saved 7 hours ago, opened at its room for episode 5. The scene makes room
  // for the line, as the card fits the window (the user's pick after the lab): the card never
  // scrolls, and the composer's place is always in view.
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  const whole = { bar: true, signIn: true, line: true, cardScrolled: 0, cardScrolls: false }
  try {
    for (const size of [{ width: 390, height: 844, phone: true }, SIZES[2]]) {
      const where = `at ${size.width} × ${size.height}`
      look.airing = true
      await load(`/anime/${FRIEREN}`, size)
      const saved = `JSON.parse(localStorage.getItem('anibeam:cache') ?? 'null')?.clientState.queries.find((query) => query.queryKey[2]?.id === ${FRIEREN})`
      assert.ok(await browser.waitFor(saved, 5000), `${where}: Frieren's answer was never saved`)
      await browser.evaluate(`(() => {
        const copy = JSON.parse(localStorage.getItem('anibeam:cache'))
        copy.clientState.queries.find((query) => query.queryKey[2]?.id === ${FRIEREN}).state.dataUpdatedAt -= 7 * 60 * 60_000
        localStorage.setItem('anibeam:cache', JSON.stringify(copy))
        return true
      })()`)
      look.busy = true
      await browser.load({ ...size, reduceMotion: true, url: at(`/anime/${FRIEREN}?ep=5`) })
      assert.ok(
        await browser.waitFor(
          `document.querySelector('dialog.ab-card[open] .ab-card-status.is-shown') && ${SCENE}?.dataset.room === 'anime:${FRIEREN}:ep:5' && document.querySelector('.ab-chat-msg')`,
          10_000,
        ),
        `${where}: no room with the card's line at its foot`,
      )
      await browser.animationsDone()
      const opened = await browser.evaluate<Record<string, unknown>>(PLACES)
      await browser.evaluate(`document.querySelector('.ab-chat-list').focus(); true`)
      await browser.press('Tab')
      seen[where] = {
        opened: { ...opened, focus: undefined },
        tabbed: await browser.evaluate(PLACES),
      }
      want[where] = {
        opened: { ...whole, focus: undefined },
        tabbed: { ...whole, focus: 'Sign in to post' },
      }
      look.busy = false
    }
  } finally {
    look.airing = look.busy = false
  }
  assert.deepEqual(seen, want)
})

test('on a title’s page, the layout shift while chat opens, a room is picked and its history comes is under 0.1', async () => {
  for (const size of [SIZES[0], SIZES[2]]) {
    // The room's history is held until the room says the chat may be waking (after 3 s), well past
    // the half second after a press in which a shift doesn't count, so the history's own counts.
    await browser.holdRequests(new RegExp(`^${server.address}/rooms/`))
    try {
      await load(`/anime/${BEBOP.id}`, size)
      await browser.animationsDone()
      const from = await browser.evaluate<number>('performance.now()')
      await pressChat()
      assert.ok(await browser.waitFor(`${SCENE}?.querySelector('.ab-chat-tiles')`, 10_000))
      await browser.evaluate(
        `document.querySelector('.ab-chat-tile[aria-label="Episode 5"]').focus(); true`,
      )
      await browser.press('Enter')
      assert.ok(
        await browser.waitFor(
          `document.querySelector('.ab-chat-room .ab-chat-line')?.textContent.startsWith('Waking up')`,
          10_000,
        ),
        'no waking line while history was held',
      )
      await browser.holdRequests(null)
      assert.ok(
        await browser.waitFor(`document.querySelectorAll('.ab-chat-msg').length === 12`, 10_000),
        'no messages once history came',
      )
      await browser.animationsDone()
      const shifts = await browser.evaluate<LayoutShift[]>(
        `(window.__takeLayoutShifts(), window.__layoutShifts)`,
      )
      const { value, shifts: largest } = sessionWindow(shifts.filter(({ time }) => time >= from))
      assert.ok(
        value < 0.1,
        `at ${size.width}px the layout shifted ${value.toFixed(3)}: ${JSON.stringify(largest)}`,
      )
    } finally {
      await browser.holdRequests(null)
    }
  }
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
