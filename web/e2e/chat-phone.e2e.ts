// The chat card on a short screen (the user's pick of 2026-12-08, the phone-chat mockup's idea A,
// Fold, with idea C's row for the keyboard held sideways): the card is a size container, so its
// rules see the height fit.ts gives it while a text box has focus. An iPhone's keyboard shrinks
// only the visual viewport, which Chrome can't do alone, so a stand-in takes its place here (see
// STUB): the window keeps the phone's size, and only fit.ts can bring the card to the room the
// keyboard leaves. Under 520 px the bar slims; held sideways, the bar and the strip share one row;
// with the keyboard up sideways, the room's tile starts the composer's row; and JUMP's balloon
// stays inside the card. Then the page behind, held still while chat shows, and the backdrop
// painted around the card. The page's chat is the file's own chat server (see chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, type Answer } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { copyIn } from './recordings.ts'

let server: ChatServer
let browser: Browser
// Cowboy Bebop as One Piece is: airing, 1,180 out, so its strip is long, with JUMP and hundreds.
const BEBOP: Media = copyIn('list-12', 1)!
const LONG = {
  status: 'RELEASING',
  episodes: null,
  nextAiringEpisode: { episode: 1181, airingAt: 2e9 },
}
const ROOM = 'anime:1:ep:1178'
const FRIEREN_ROOM = 'anime:154587:ep:5'
// The room's newest message, and the one before it, which runs to two or three lines on a phone
// held upright and to two at 844 px wide, so that two whole messages are no easy count.
const NEWEST = 'Same! Can’t wait for 1179.'
const LONGER =
  'Did anyone else notice the background art in the harbour scene? It changes every season.'
before(async () => {
  server = await ChatServer.start()
  for (const [handle, body] of [
    ['mika', 'That fight at the end, I screamed.'],
    ['nao', 'The music in this one is so good.'],
    ['riku', 'Rewatching the last scene again.'],
    ['sena', LONGER],
    ['yuna', NEWEST],
  ])
    await server.seed(ROOM, handle, body)
  for (const handle of ['nao', 'kaito', 'riku']) await server.seed(FRIEREN_ROOM, handle, 'Hi')
  browser = await Browser.open()
  await server.use(browser)
  // Cowboy Bebop asked for on its own comes as One Piece is; a title from trending, opened from
  // its panel, comes finished, Bebop's copy with its id (only Frieren's own answer is recorded).
  await browser.rewriteAniList(({ request }: Answer) =>
    request.query !== QUERIES.title
      ? null
      : request.variables.id === BEBOP.id
        ? { status: 200, body: { data: { Media: { ...BEBOP, ...LONG } } } }
        : request.variables.id === 154587
          ? null
          : {
              status: 200,
              body: { data: { Media: { ...BEBOP, id: request.variables.id, status: 'FINISHED' } } },
            },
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
const SCENE = `document.querySelector('dialog.ab-card[open] .ab-chat-scene')`
const SHEET = `document.querySelector('dialog.ab-chat-signin')`
const BOX = `document.querySelector('#ab-chat-say')`
const CLOSE = `document.querySelector('dialog.ab-card[open] .ab-close')`
// Two frames, so that what a key press or a resize started has been drawn.
const FRAMES = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`

// The open card, the dialog.
const CARD = `document.querySelector('dialog.ab-card[open]')`

// The visual viewport, as an iPhone's keyboard moves it: a stand-in in its place (the window's
// visualViewport is [Replaceable]), which a check moves as the keyboard opens, telling its
// listeners as Safari does. Until moved, or once down again, it is the window.
const STUB = `(() => {
  if (window.abView) return true
  const heard = { resize: new Set(), scroll: new Set() }
  let up = null
  const view = {
    get width() { return innerWidth },
    get height() { return up ? up.height : innerHeight },
    get offsetTop() { return up ? up.offsetTop : 0 },
    get scale() { return up?.scale ?? 1 },
    offsetLeft: 0, pageLeft: 0,
    get pageTop() { return view.offsetTop + scrollY },
    addEventListener: (type, listener) => heard[type]?.add(listener),
    removeEventListener: (type, listener) => heard[type]?.delete(listener),
    listening: () => heard.resize.size + heard.scroll.size,
    tell() {
      for (const type of ['resize', 'scroll']) for (const listener of [...heard[type]]) listener(new Event(type))
    },
    move(height, offsetTop) {
      up = { height, offsetTop }
      view.tell()
    },
    // The part in view scrolls, as tall as it was: a scroll event alone.
    scroll(offsetTop) {
      up = { height: view.height, offsetTop, scale: view.scale }
      for (const listener of [...heard.scroll]) listener(new Event('scroll'))
    },
    // A pinch-zoom: the part in view smaller by the scale.
    zoom(scale, offsetTop) {
      up = { height: innerHeight / scale, offsetTop, scale }
      view.tell()
    },
    down() {
      up = null
      view.tell()
    },
  }
  window.abView = view
  window.visualViewport = view
  return true
})()`

// Helpers the page's checks share, defined once per question: a part's name; whether it shows
// whole, inside the card and the part of the window in view, and takes a press at its middle; its
// focus ring whole, neither cut off nor drawn over; the room's whole messages; small targets.
const PARTS = `(() => {
  const card = ${CARD}
  const c = card.getBoundingClientRect()
  const v = visualViewport
  const view = { left: Math.max(c.left, 0), right: Math.min(c.right, innerWidth), top: Math.max(c.top, v.offsetTop, 0), bottom: Math.min(c.bottom, v.offsetTop + v.height, innerHeight) }
  const name = (part) => {
    const copy = part.cloneNode(true)
    copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
    return part.getAttribute('aria-label') ?? (part.labels?.[0]?.textContent.trim() || copy.textContent.replace(/\\s+/g, ' ').trim())
  }
  const drawn = (part) => {
    if (!part) return false
    const box = part.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  }
  const shows = (part) => {
    if (!drawn(part)) return false
    const box = part.getBoundingClientRect()
    if (box.left < view.left - 0.5 || box.right > view.right + 0.5 || box.top < view.top - 0.5 || box.bottom > view.bottom + 0.5) return false
    const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
    return Boolean(hit && part.contains(hit))
  }
  // Where a ring \`width\` px wide, \`offset\` px out from the part's box, runs, as points on the
  // line down its middle: at a quarter, half and three quarters of each straight side, and three
  // points round each corner, which follows the part's border radius (as Chrome's outline does,
  // a radius in % of the part's size, scaled down as CSS does when two corners would meet), turned
  // with the part as a tilted tile is.
  const ringAt = (part, width, offset) => {
    const style = getComputedStyle(part)
    const w = part.offsetWidth
    const h = part.offsetHeight
    const box = part.getBoundingClientRect()
    const cx = (box.left + box.right) / 2
    const cy = (box.top + box.bottom) / 2
    const turn = /matrix\\(([^,]+), ([^,]+)/.exec(style.transform)
    const angle = turn ? Math.atan2(Number(turn[2]), Number(turn[1])) : 0
    const px = (value, of) => (value.endsWith('%') ? (parseFloat(value) / 100) * of : parseFloat(value))
    const radii = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((corner) => {
      const [x, y = x] = style['border' + corner + 'Radius'].split(' ')
      return [px(x, w), px(y, h)]
    })
    const f = Math.min(1, w / (radii[0][0] + radii[1][0] || 1), w / (radii[3][0] + radii[2][0] || 1), h / (radii[0][1] + radii[3][1] || 1), h / (radii[1][1] + radii[2][1] || 1))
    const middle = offset + width / 2
    const W = w / 2 + middle
    const H = h / 2 + middle
    const R = radii.map(([x, y]) => (Math.min(x, y) * f > 0 ? Math.min(x, y) * f + middle : 0))
    const points = []
    const side = (x0, y0, x1, y1) => {
      if (Math.hypot(x1 - x0, y1 - y0) > 4) for (const t of [0.25, 0.5, 0.75]) points.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t])
    }
    side(-W + R[0], -H, W - R[1], -H)
    side(W, -H + R[1], W, H - R[2])
    side(W - R[2], H, -W + R[3], H)
    side(-W, H - R[3], -W, -H + R[0])
    ;[[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], i) => {
      for (const a of [Math.PI / 8, Math.PI / 4, (3 * Math.PI) / 8])
        points.push([sx * (W - R[i]) + sx * R[i] * Math.cos(a), sy * (H - R[i]) + sy * R[i] * Math.sin(a)])
    })
    return points.map(([x, y]) => [cx + x * Math.cos(angle) - y * Math.sin(angle), cy + x * Math.sin(angle) + y * Math.cos(angle)])
  }
  // The room's messages that show whole, each with its tag, inside the list's own box.
  const whole = () => {
    const list = document.querySelector('.ab-chat-list')
    if (!list) return []
    const l = list.getBoundingClientRect()
    const top = l.top + list.clientTop
    const bottom = top + list.clientHeight
    return [...list.querySelectorAll('.ab-chat-msg')].filter((message) => {
      const box = message.getBoundingClientRect()
      const tag = message.querySelector('.ab-chat-tag').getBoundingClientRect()
      return Math.min(box.top, tag.height > 1 ? tag.top : box.top) >= Math.max(top, view.top) - 0.5 && box.bottom <= Math.min(bottom, view.bottom) + 0.5
    }).map((message) => message.querySelector('.ab-chat-text').textContent)
  }
  // Every button and text box drawn in the card, by name, less than 44 px either way.
  const small = () => [...card.querySelectorAll('button, textarea, input')].filter(drawn).filter((part) => {
    const box = part.getBoundingClientRect()
    return box.width < 44 - 0.5 || box.height < 44 - 0.5
  }).map(name)
  // The card where the part of the window in view is, as fit.ts puts it.
  const fits = () => Math.abs(c.top - v.offsetTop) < 0.5 && Math.abs(c.height - v.height) < 0.5
  return { card, view, name, drawn, shows, ringAt, whole, small, fits }
})()`

/**
 * A PNG's pixels, as Chrome writes a screenshot (8 bits a channel, RGB or RGBA, not interlaced):
 * the colour at a device pixel.
 */
function pixelsOf(png: Buffer) {
  let at = 8
  let width = 0
  let height = 0
  let channels = 4
  const data: Buffer[] = []
  while (at < png.length) {
    const length = png.readUInt32BE(at)
    const kind = png.toString('ascii', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + length)
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      channels = body[9] === 6 ? 4 : 3
    }
    if (kind === 'IDAT') data.push(body)
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(data))
  const stride = width * channels
  const out = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? out[y * stride + x - channels] : 0
      const up = y > 0 ? out[(y - 1) * stride + x] : 0
      const corner = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0
      const guess = left + up - corner
      const near =
        Math.abs(guess - left) <= Math.abs(guess - up) &&
        Math.abs(guess - left) <= Math.abs(guess - corner)
          ? left
          : Math.abs(guess - up) <= Math.abs(guess - corner)
            ? up
            : corner
      const add = [0, left, up, (left + up) >> 1, near][filter]
      out[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + add) & 255
    }
  }
  return {
    width,
    height,
    at: (x: number, y: number) => [
      ...out.subarray(y * stride + x * channels, y * stride + x * channels + 3),
    ],
  }
}

/** The window as drawn: the colour at a point, in CSS px from its top left, or null outside it. */
async function screen() {
  const view = await browser.evaluate<{ x: number; y: number; width: number; height: number }>(
    `({ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight })`,
  )
  const { data } = await browser.send('Page.captureScreenshot', {
    format: 'png',
    clip: { ...view, scale: 1 },
  })
  const shot = pixelsOf(Buffer.from(data, 'base64'))
  const dpr = shot.width / view.width
  return (x: number, y: number) =>
    x < 0 || y < 0 || x >= view.width || y >= view.height
      ? null
      : shot.at(Math.floor(x * dpr), Math.floor(y * dpr))
}

// A focus ring's colour for the time of a look, which nothing else on the page is drawn in.
const RING_COLOUR = 'rgb(0, 255, 0)'

/**
 * Whether a focus ring shows whole, as drawn: in RING_COLOUR for the moment, every point down the
 * middle of the ring (PARTS' ringAt) is that colour in a screenshot, so nothing cuts it off or is
 * drawn over it, text, a border or a panel. The focused part's own ring as its style draws it; or,
 * with \`width\` and \`offset\`, a ring drawn on \`part\` as its focus would draw it, without moving
 * focus. True, or how many of the points are not the ring's.
 */
async function ringShown(
  part = 'document.activeElement',
  ring?: { width: number; offset: number },
) {
  const points = await browser.evaluate<[number, number][] | null>(`(() => {
    const part = ${part}
    ${ring ? `part.style.outline = '${ring.width}px solid ${RING_COLOUR}'; part.style.outlineOffset = '${ring.offset}px'` : `part.style.setProperty('outline-color', '${RING_COLOUR}', 'important')`}
    // The room's list draws its ring on the room, over its messages (chat.css), the room's ::after
    // as large as the list.
    const room = document.createElement('style')
    room.id = 'ab-ring-colour'
    room.textContent = '.ab-chat-room::after { outline-color: ${RING_COLOUR} !important }'
    document.head.append(room)
    const own = getComputedStyle(part)
    const style = own.outlineStyle === 'none' && part.matches('.ab-chat-list') ? getComputedStyle(part.parentElement, '::after') : own
    if (style.outlineStyle === 'none' || parseFloat(style.outlineWidth) < 3) return null
    return ${PARTS}.ringAt(part, parseFloat(style.outlineWidth), parseFloat(style.outlineOffset))
  })()`)
  await browser.evaluate(FRAMES)
  const colour = points && (await screen())
  await browser.evaluate(
    `(() => { const part = ${part}; part.style.removeProperty('outline-color'); ${ring ? `part.style.outline = part.style.outlineOffset = ''` : ''}; document.getElementById('ab-ring-colour')?.remove(); return true })()`,
  )
  if (!points || !colour) return 'no ring of 3 px or more'
  const missed = points.filter(([x, y]) => {
    const [r, g, b] = colour(x, y) ?? [0, 0, 0]
    // Clearly green, the ring's colour, though a part drawn faded (Post, while it waits) fades it.
    return !(g - Math.max(r, b) > 60)
  }).length
  return missed === 0 || `${missed} of ${points.length} points not the ring`
}

/**
 * Whether, just over and just under the card, as far as the window goes, what is drawn is the
 * title's colour, the backdrop's or the wipe's with its speed lines (somewhere from the colour to
 * it lightened by 30% white), never the page: the check that the page never shows between the
 * card and the keyboard.
 */
async function painted() {
  const where = await browser.evaluate<{ accent: number[]; ys: number[]; xs: number[] }>(`(() => {
    const card = ${CARD}
    const c = card.getBoundingClientRect()
    const probe = document.createElement('i')
    probe.style.color = getComputedStyle(card).getPropertyValue('--anime-accent')
    card.append(probe)
    const accent = getComputedStyle(probe).color.match(/\\d+/g).map(Number)
    probe.remove()
    return { accent, ys: [c.top - 4, c.bottom + 4].filter((y) => y > 1 && y < innerHeight - 1), xs: [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => c.left + f * c.width) }
  })()`)
  if (!where.ys.length) return true
  const colour = await screen()
  const light = where.accent.map((v) => v * 0.7 + 255 * 0.3)
  return where.ys.every((y) =>
    where.xs.every((x) =>
      (colour(x, y) ?? []).every(
        (v, i) =>
          v >= Math.min(where.accent[i], light[i]) - 10 &&
          v <= Math.max(where.accent[i], light[i]) + 10,
      ),
    ),
  )
}

/** Sizes the window, as a phone turned does, and waits for it drawn. */
async function resize(width: number, height: number) {
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: true,
  })
  await browser.waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 5000)
  await browser.evaluate(FRAMES)
}

/**
 * The keyboard opens, leaving `height` px of the page in view from `offsetTop` (the stand-in
 * moves): the card follows, as fit.ts has it do while a text box has focus.
 */
async function keyboard(height: number, offsetTop: number) {
  await browser.evaluate(`abView.move(${height}, ${offsetTop}); true`)
  assert.ok(
    await browser.waitFor(
      `(() => { const card = ${CARD}.getBoundingClientRect(); return Math.abs(card.top - ${offsetTop}) < 0.5 && Math.abs(card.height - ${height}) < 0.5 })()`,
      5000,
    ),
    `the card never followed the keyboard to ${height} px from ${offsetTop}`,
  )
  await browser.evaluate(FRAMES)
}

/** The keyboard goes: the part of the page in view is the window again. */
async function keyboardDown() {
  await browser.evaluate(`abView.down(); true`)
  await browser.evaluate(FRAMES)
}

/** Puts focus on the button named `name` in `within`, and presses Enter. */
async function press(name: string, within = 'dialog.ab-card[open]') {
  const found = await browser.evaluate<boolean>(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((button) => button.textContent.trim() === ${JSON.stringify(name)})
    button?.focus()
    return Boolean(button)
  })()`)
  assert.ok(found, `no ${name} button`)
  await browser.press('Enter')
}

/** Types `text` into the sign-in sheet's box, in place of what is there. */
async function typeInSheet(text: string) {
  const box = `${SHEET}.querySelector('input')`
  await browser.evaluate(`(() => { ${box}.focus(); ${box}.select(); return true })()`)
  await browser.press('Backspace')
  for (const character of text) await browser.send('Input.insertText', { text: character })
}

/**
 * Signs in where the scene shows, with the dev sign-in as `name`, which is also the handle picked,
 * and waits for the composer, the room live.
 */
async function signIn(name: string) {
  await press('Sign in to post')
  assert.ok(
    await browser.waitFor(
      `[...${SHEET}?.querySelectorAll('button') ?? []].some((button) => button.textContent === 'Continue with Google' && !button.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'Continue never became ready',
  )
  await typeInSheet(name)
  await press('Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(
    await browser.waitFor(
      `${SHEET}?.querySelector('h3')?.textContent === 'Pick your handle'`,
      5000,
    ),
    'no handle picker',
  )
  await typeInSheet(name)
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(
      `!${SHEET} && ${BOX} && document.querySelector('.ab-chat-room[data-live]')`,
      10_000,
    ),
    'the composer never showed, signed in and live',
  )
}

/**
 * Loads the long title's episode 1178 afresh at `width` × `height`, until its room shows its
 * messages, with the visual viewport's stand-in in place.
 */
async function room(width: number, height: number) {
  await browser.forget()
  await browser.load({
    width,
    height,
    phone: true,
    reduceMotion: true,
    url: new URL('/anime/1?ep=1178', BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('dialog.ab-card.is-landed') && ${SCENE}?.dataset.room === '${ROOM}' && document.querySelectorAll('.ab-chat-room[data-live] .ab-chat-msg').length >= 5 && document.fonts.status === 'loaded'`,
      10_000,
    ),
    'the room never went live with its messages',
  )
  await browser.evaluate(STUB)
}

/** The names of the parts Tab reaches from ✕ in the card, with whether each one's ring shows whole. */
async function rings(stops: number) {
  await browser.evaluate(`${CLOSE}.focus(); true`)
  const seen: Record<string, boolean> = {}
  for (let i = 0; i < stops; i++) {
    await browser.evaluate(FRAMES)
    const name = await browser.evaluate<string>(`${PARTS}.name(document.activeElement)`)
    seen[name] = (await ringShown()) === true
    await browser.press('Tab')
  }
  return seen
}

/** What a screen reader finds as the text of the part `selector` names, from Chrome's tree. */
async function heardIn(selector: string) {
  const { result } = await browser.send('Runtime.evaluate', {
    expression: `document.querySelector(${JSON.stringify(selector)})`,
  })
  if (!result.objectId) return null
  const { nodes } = await browser.send('Accessibility.queryAXTree', {
    objectId: result.objectId,
    role: 'StaticText',
  })
  return (nodes as { name?: { value: string } }[]).map((node) => node.name?.value).join(' ')
}

/** The accessible name Chrome's tree gives the part `selector` names. */
async function nameIn(selector: string) {
  const { result } = await browser.send('Runtime.evaluate', {
    expression: `document.querySelector(${JSON.stringify(selector)})`,
  })
  const { nodes } = await browser.send('Accessibility.getPartialAXTree', {
    objectId: result.objectId,
    fetchRelatives: false,
  })
  return (nodes[0]?.name?.value as string | undefined) ?? null
}

test('the page behind the chat holds still: as the card opens and chat shows, through the composer’s focus and blur as an iPhone’s keyboard opens with the part in view scrolled and the page scrolled for the text box, and back where it was after Close, after Details, and after Back; and with motion allowed too', async () => {
  // Where the page is: how far it is scrolled, where its main part's top shows on the screen, and
  // whether a phone's header is hidden.
  const PLACE = `({ y: scrollY, main: Math.round(document.querySelector('main').getBoundingClientRect().top), header: document.querySelector('.ab-top').hasAttribute('data-hide') })`
  const MAIN = `Math.round(document.querySelector('main').getBoundingClientRect().top)`
  // As an iPhone does while a text box takes focus, even with the page's overflow hidden: it
  // scrolls the page, by its own reckoning.
  const IPHONE_SCROLL = `(() => { scrollBy({ top: 400, behavior: 'instant' }); document.scrollingElement.scrollTop += 200; return true })()`
  const link = `document.querySelector('.ab-results a[href="/anime/154587"]')`
  /** Loads Discover with Frieren found, scrolled to 1200, the stand-in in place; where it is. */
  const start = async (reduceMotion: boolean) => {
    await browser.forget()
    await browser.load({ ...PHONE, reduceMotion })
    assert.ok(await browser.titlesShown(), 'no titles showed')
    await browser.search('frieren')
    assert.ok(await browser.waitFor(link, 10_000), 'no result for Frieren')
    await browser.evaluate(`scrollTo({ top: 1200, behavior: 'instant' }); true`)
    await browser.evaluate(FRAMES)
    await browser.evaluate(STUB)
    const place = await browser.evaluate<{ y: number; main: number; header: boolean }>(PLACE)
    assert.equal(place.y, 1200, 'the page didn’t scroll to 1200')
    return place
  }
  /** Opens Frieren's card from its result, and its chat, in the picker or a room. */
  const openChat = async () => {
    await browser.evaluate(`${link}.click(); true`)
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
    await press('Chat about it')
    assert.ok(await browser.waitFor(SCENE, 10_000), 'Chat about it opened no scene')
    await browser.evaluate(FRAMES)
  }
  const gone = async (how: string) => {
    assert.ok(
      await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000),
      `${how} left the card open`,
    )
    await browser.evaluate(FRAMES)
    await browser.evaluate(FRAMES)
  }

  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  const first = await start(true)
  await openChat()
  seen.opened = await browser.evaluate(MAIN)
  want.opened = first.main
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-tile[data-at="5"]')`, 10_000),
    'episode 5 tile never showed',
  )
  await browser.evaluate(`document.querySelector('.ab-chat-tile[data-at="5"]').click(); true`)
  assert.ok(
    await browser.waitFor(
      `${SCENE}?.dataset.room === '${FRIEREN_ROOM}' && document.querySelector('.ab-chat-room[data-live]')`,
      10_000,
    ),
    'episode 5 never went live',
  )
  await signIn('sora')
  for (let i = 1; i <= 3; i++) {
    await browser.evaluate(`${BOX}.focus(); true`)
    await keyboard(508, 180)
    await browser.evaluate(IPHONE_SCROLL)
    await browser.evaluate(FRAMES)
    seen[`focus ${i}`] = await browser.evaluate(MAIN)
    want[`focus ${i}`] = first.main
    await browser.evaluate(`document.activeElement.blur(); true`)
    await keyboardDown()
    await browser.evaluate(IPHONE_SCROLL)
    await browser.evaluate(FRAMES)
    seen[`blur ${i}`] = await browser.evaluate(MAIN)
    want[`blur ${i}`] = first.main
  }
  await browser.evaluate(`${CLOSE}.click(); true`)
  await gone('Close')
  seen['after Close'] = await browser.evaluate(PLACE)
  want['after Close'] = first

  // Details: the card stays, its details back, and the page where it was beneath it.
  await openChat()
  await browser.evaluate(IPHONE_SCROLL)
  await browser.evaluate(`document.querySelector('.ab-chat-bar > .ab-chat-chip').focus(); true`)
  await browser.press('Enter')
  await browser.evaluate(FRAMES)
  seen['after Details'] = await browser.evaluate(PLACE)
  want['after Details'] = first
  await browser.evaluate(`${CLOSE}.click(); true`)
  await gone('Close after Details')
  seen['after Details and Close'] = await browser.evaluate(PLACE)
  want['after Details and Close'] = first

  // Back, as the browser's button: the card goes, and the page is where it was.
  await openChat()
  await browser.evaluate(IPHONE_SCROLL)
  await browser.evaluate(`history.back(); true`)
  await gone('Back')
  seen['after Back'] = await browser.evaluate(PLACE)
  want['after Back'] = first

  // With motion allowed: the card wipes in and goes back the way it came.
  const moving = await start(false)
  await openChat()
  await browser.evaluate(IPHONE_SCROLL)
  await browser.evaluate(`${CLOSE}.click(); true`)
  await gone('Close with motion allowed')
  seen['after Close, motion allowed'] = await browser.evaluate(PLACE)
  want['after Close, motion allowed'] = moving
  assert.deepEqual(seen, want)
})

test('a phone’s header stays as it was, shown or hidden, never once changing, as chat closes by ✕, by Esc, by Details then ✕, and by Back over a page scrolled far down; the card, closed, is out of sight at once; the page is where it was', async () => {
  const PLACE = `({ y: scrollY, header: document.querySelector('.ab-top').hasAttribute('data-hide') })`
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [how, header] of [
    ['✕', 'shown'],
    ['Esc', 'shown'],
    ['Details, then ✕', 'shown'],
    ['Back', 'shown'],
    ['✕', 'hidden'],
    ['Back', 'hidden'],
  ]) {
    await browser.forget()
    await browser.load({ ...PHONE, reduceMotion: true })
    assert.ok(await browser.titlesShown(), 'no titles showed')
    // Far down the page, then a little way on, as a visitor does: a phone's header hides on the
    // way down, and shows again on the way back up. The sixth trending panel ends in view.
    const panel = `document.querySelectorAll('.ab-grid .ab-link')[5]`
    await browser.evaluate(
      `scrollTo({ top: ${panel}.getBoundingClientRect().top + scrollY - ${header === 'shown' ? 100 : 500}, behavior: 'instant' }); true`,
    )
    await browser.evaluate(FRAMES)
    for (let i = 0; i < 6; i++) {
      await browser.evaluate(
        `scrollBy({ top: ${header === 'shown' ? -40 : 40}, behavior: 'instant' }); true`,
      )
      await browser.evaluate(FRAMES)
    }
    const before = await browser.evaluate<{ y: number; header: boolean }>(PLACE)
    assert.ok(
      before.y > 600 && before.header === (header === 'hidden'),
      `the header isn't ${header} far down: ${JSON.stringify(before)}`,
    )
    // Each time the header hides or shows from here on; and whether the card, as it closes, is
    // still drawn.
    await browser.evaluate(`(() => {
      window.abHeader = []
      window.abDrawn = []
      const top = document.querySelector('.ab-top')
      new MutationObserver(() => abHeader.push(top.hasAttribute('data-hide') ? 'hidden' : 'shown')).observe(top, { attributes: true, attributeFilter: ['data-hide'] })
      return true
    })()`)
    await browser.evaluate(`${panel}.click(); true`)
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
    await browser.evaluate(`(() => {
      const card = ${CARD}
      new MutationObserver(() => card.open || abDrawn.push(getComputedStyle(card).display)).observe(card, { attributes: true, attributeFilter: ['open'] })
      return true
    })()`)
    await press('Chat about it')
    assert.ok(await browser.waitFor(SCENE, 10_000), 'Chat about it opened no scene')
    await browser.evaluate(FRAMES)
    if (how === 'Esc') await browser.press('Escape')
    else if (how === 'Back') await browser.evaluate(`history.back(); true`)
    else {
      if (how !== '✕') {
        await browser.evaluate(
          `document.querySelector('.ab-chat-bar > .ab-chat-chip').focus(); true`,
        )
        await browser.press('Enter')
        assert.ok(await browser.waitFor(`!${SCENE}`, 5000), 'Details left the scene')
      }
      await browser.evaluate(`${CLOSE}.click(); true`)
    }
    assert.ok(
      await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000),
      `${how} left the card open`,
    )
    for (let i = 0; i < 3; i++) await browser.evaluate(FRAMES)
    const where = `${how}, the header ${header}`
    seen[where] = {
      ...(await browser.evaluate<object>(PLACE)),
      changes: await browser.evaluate('abHeader'),
      drawnClosed: await browser.evaluate('abDrawn'),
    }
    // Back takes the card away open, never closing it.
    want[where] = { ...before, changes: [], drawnClosed: how === 'Back' ? [] : ['none'] }
  }
  assert.deepEqual(seen, want)
})

test('while chat shows, the card’s backdrop is painted, opaque, in the title’s color, so the page never shows between the card’s foot and the keyboard; as the card goes, with motion allowed or not, the backdrop shows the page again', async () => {
  const BACKDROP = `(() => {
    const card = ${CARD}
    const probe = document.createElement('i')
    probe.style.color = getComputedStyle(card).getPropertyValue('--anime-accent')
    card.append(probe)
    const accent = getComputedStyle(probe).color
    probe.remove()
    const color = getComputedStyle(card, '::backdrop').backgroundColor
    return { opaque: !/rgba\\(.*, 0(\\.\\d+)?\\)$/.test(color) && color !== 'transparent', accent: color === accent }
  })()`
  // ✕ pressed, and the backdrop read the moment the card starts to go, as its class changes,
  // before any frame of its going is drawn.
  const GOING = `new Promise((done) => {
    const card = ${CARD}
    new MutationObserver((_, watch) => {
      if (!card.matches('.is-leaving, .is-closing')) return
      watch.disconnect()
      done({ going: true, backdrop: getComputedStyle(card, '::backdrop').backgroundColor })
    }).observe(card, { attributes: true, attributeFilter: ['class'] })
    ${CLOSE}.click()
  })`
  const seen: Record<string, unknown> = {}
  await room(PHONE.width, PHONE.height)
  seen['reduced motion'] = await browser.evaluate(BACKDROP)
  seen['reduced motion, going'] = await browser.evaluate(GOING)
  // With motion allowed: painted once the card has landed, and not as it goes back.
  await browser.forget()
  await browser.load({
    ...PHONE,
    reduceMotion: false,
    url: new URL('/anime/1?ep=1178', BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed') && ${SCENE}`, 10_000),
    'no landed card with chat',
  )
  seen.motion = await browser.evaluate(BACKDROP)
  seen['motion, going back'] = await browser.evaluate(GOING)
  assert.deepEqual(seen, {
    'reduced motion': { opaque: true, accent: true },
    'reduced motion, going': { going: true, backdrop: 'rgba(0, 0, 0, 0)' },
    motion: { opaque: true, accent: true },
    'motion, going back': { going: true, backdrop: 'rgba(20, 20, 20, 0.35)' },
  })
})

test('upright under 520 px, with the keyboard up, the bar slims: Details a round ← button 44 px wide, named Details, the title on one line; the card where the keyboard leaves room, the page never showing beside it; Signed in as and Sign out fold away while the composer has focus, Sign out is the next Tab stop after Post, and both show again as the keyboard goes', async () => {
  await room(430, 932)
  await signIn('hana')
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [width, height, kb, top] of [
    [430, 932, 486, 54],
    [390, 844, 508, 180],
  ]) {
    await resize(width, height)
    await browser.evaluate(`${BOX}.focus(); true`)
    await keyboard(kb, top)
    const where = `${width} × ${height}, ${kb} px in view from ${top}, typing`
    seen[where] = {
      ...(await browser.evaluate<Record<string, unknown>>(`(() => {
        const { shows, drawn, whole, fits } = ${PARTS}
        const details = document.querySelector('.ab-chat-bar > .ab-chat-chip')
        const d = details.getBoundingClientRect()
        const title = document.querySelector('.ab-chat-title')
        return {
          fits: fits(),
          // 44 px each way, and round: every corner's radius, both ways, in px, at least half its
          // size.
          round: Math.abs(details.offsetWidth - 44) <= 1 && Math.abs(details.offsetHeight - 44) <= 1 && ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].every((corner) => {
            const [x, y = x] = getComputedStyle(details)['border' + corner + 'Radius'].split(' ')
            const px = (value, of) => (value.endsWith('%') ? (parseFloat(value) / 100) * of : parseFloat(value))
            const least = Math.min(details.offsetWidth, details.offsetHeight) / 2 - 0.5
            return px(x, details.offsetWidth) >= least && px(y, details.offsetHeight) >= least
          }),
          details: shows(details),
          oneLine: title.getBoundingClientRect().height < 32,
          who: drawn(document.querySelector('.ab-chat-who')),
          signOut: drawn(document.querySelector('.ab-chat-out')),
          messages: whole().slice(-2),
          composer: shows(${BOX}),
          post: shows(document.querySelector('.ab-chat-post')),
          close: shows(${CLOSE}),
        }
      })()`)),
      named: await nameIn('.ab-chat-bar > .ab-chat-chip'),
      painted: await painted(),
    }
    want[where] = {
      fits: true,
      painted: true,
      round: true,
      details: true,
      oneLine: true,
      who: false,
      signOut: false,
      messages: [LONGER, NEWEST],
      composer: true,
      post: true,
      close: true,
      named: 'Details',
    }
    // Tab from the composer: Spoiler, Post, then Sign out, which shows as focus leaves the text
    // box and the keyboard goes.
    const tabbed: string[] = []
    for (let i = 0; i < 3; i++) {
      await browser.press('Tab')
      if (i === 0) await keyboardDown()
      await browser.evaluate(FRAMES)
      tabbed.push(
        await browser.evaluate<string>(
          `(() => { const { name, shows } = ${PARTS}; return name(document.activeElement) + (shows(document.activeElement) ? '' : ', hidden') })()`,
        ),
      )
    }
    seen[`${where}, Tab through composer`] = tabbed
    want[`${where}, Tab through composer`] = ['Spoiler', 'Post', 'Sign out']
    seen[`${where}, keyboard down`] = await browser.evaluate(
      `(() => { const { shows } = ${PARTS}; return { who: shows(document.querySelector('.ab-chat-who')), signOut: shows(document.querySelector('.ab-chat-out')) } })()`,
    )
    want[`${where}, keyboard down`] = { who: true, signOut: true }
  }
  assert.deepEqual(seen, want)
})

test('held sideways, at 932 × 430, 844 × 390 and 932 × 330, the bar and the strip share one row with ✕ at its end; the room shows two whole messages or more; the composer, Post, Sign out and ✕ show inside the card and take a press; every target is 44 px or more, and every focus ring shows whole', async () => {
  await room(932, 430)
  await signIn('tomo')
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [width, height] of [
    [932, 430],
    [844, 390],
    [932, 330],
  ]) {
    await resize(width, height)
    const where = `${width} × ${height}`
    const measured = await browser.evaluate<Record<string, unknown>>(`(() => {
      const { shows, whole, small } = ${PARTS}
      const box = (selector) => document.querySelector(selector).getBoundingClientRect()
      const bar = box('.ab-chat-bar')
      const strip = box('.ab-chat-picker')
      const jump = box('.ab-chat-jump')
      const close = ${CLOSE}.getBoundingClientRect()
      return {
        oneRow: strip.top < bar.bottom && bar.top < strip.bottom && strip.left >= bar.right - 0.5,
        closeAtItsEnd: close.left >= jump.right - 0.5 && close.top < strip.bottom && strip.top < close.bottom,
        close: shows(${CLOSE}),
        messages: whole().slice(-2),
        composer: shows(${BOX}),
        post: shows(document.querySelector('.ab-chat-post')),
        signOut: shows(document.querySelector('.ab-chat-out')),
        small: small(),
      }
    })()`)
    seen[where] = { ...measured, rings: await rings(9) }
    want[where] = {
      oneRow: true,
      closeAtItsEnd: true,
      close: true,
      messages: [LONGER, NEWEST],
      composer: true,
      post: true,
      signOut: true,
      small: [],
      rings: {
        'Close title card': true,
        Details: true,
        'Episode 1178': true,
        'Jump to an episode': true,
        'Messages in Episode 1178': true,
        Message: true,
        Spoiler: true,
        Post: true,
        'Sign out': true,
      },
    }
  }
  assert.deepEqual(seen, want)
})

test('sideways with the keyboard up, 160 px in view, at 932 and 844 wide: the card where the keyboard leaves room, the bar and the strip hidden, the open room’s tile, heard as its name, no button, starting the composer’s row; the room shows its newest message whole; ✕, its ring, the composer and Post show and take a press, 44 px or more, while the text box has focus; as the keyboard goes, the row of bar and strip comes back; a tap on ✕ closes the card', async () => {
  await room(932, 430)
  await signIn('kenji')
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [width, height, top] of [
    [932, 430, 44],
    [844, 390, 40],
  ]) {
    await resize(width, height)
    await browser.evaluate(`${BOX}.focus(); true`)
    for (const character of 'That last panel though')
      await browser.send('Input.insertText', { text: character })
    await keyboard(160, top)
    const where = `${width} × ${height}, 160 px in view from ${top}, typing`
    seen[where] = {
      ...(await browser.evaluate<Record<string, unknown>>(`(() => {
        const { shows, drawn, whole, small, fits } = ${PARTS}
        const tile = document.querySelector('.ab-chat-here')
        const t = tile?.getBoundingClientRect()
        const box = ${BOX}
        const b = box.getBoundingClientRect()
        const foot = document.querySelector('.ab-chat-foot')
        return {
          typing: document.activeElement === box,
          fits: fits(),
          bar: drawn(document.querySelector('.ab-chat-bar')),
          strip: drawn(document.querySelector('.ab-chat-picker')),
          tile: shows(tile),
          drawn: tile ? [...tile.querySelectorAll('[aria-hidden="true"]')].map((part) => part.textContent).join(' ') : null,
          button: tile ? tile.matches('button, [role="button"], [tabindex]') || Boolean(tile.querySelector('button, [tabindex]')) : null,
          // Its place in the row, not its tilt's box: first in the foot, wholly before the text box.
          startsTheRow: Boolean(t && tile.offsetParent === foot && box.offsetParent === foot && tile.offsetLeft <= 1 && tile.offsetLeft + tile.offsetWidth <= box.offsetLeft && t.top < b.bottom && b.top < t.bottom),
          newest: whole().at(-1) ?? null,
          close: shows(${CLOSE}),
          composer: shows(box),
          post: shows(document.querySelector('.ab-chat-post')),
          small: small(),
          // The tile as tall as the composer's row, 44 px, not the strip's 46; the foot's 6 px under
          // it while the text box has focus.
          tileHeight: tile?.offsetHeight,
          footPad: getComputedStyle(foot).paddingBottom,
        }
      })()`)),
      heard: await heardIn('.ab-chat-here'),
      painted: await painted(),
      // The text box's ring, as it has focus; and ✕'s (4 px, 3 px out, components.css), drawn where
      // its focus would draw it, as focus there would close the keyboard.
      boxRing: await ringShown(),
      closeRing: await ringShown(CLOSE, { width: 4, offset: 3 }),
    }
    // In a contrast theme, the tile is outlined and underlined, as the strip's open room's is.
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'forced-colors', value: 'active' },
      ],
    })
    ;(seen[where] as Record<string, unknown>).contrast = await browser.evaluate(
      `getComputedStyle(document.querySelector('.ab-chat-here')).textDecorationLine`,
    )
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'forced-colors', value: 'none' },
      ],
    })
    want[where] = {
      typing: true,
      fits: true,
      painted: true,
      bar: false,
      strip: false,
      tile: true,
      drawn: 'EP 1178',
      button: false,
      startsTheRow: true,
      newest: NEWEST,
      close: true,
      closeRing: true,
      composer: true,
      boxRing: true,
      post: true,
      small: [],
      tileHeight: 44,
      footPad: '6px',
      heard: 'Episode 1178',
      contrast: 'underline',
    }
    // The keyboard goes: the row of bar and strip again, and no tile in the composer's row.
    await browser.evaluate(`document.activeElement.blur(); true`)
    await keyboardDown()
    seen[`${width} × ${height}, keyboard down`] = await browser.evaluate(`(() => {
      const { drawn } = ${PARTS}
      const bar = document.querySelector('.ab-chat-bar').getBoundingClientRect()
      const strip = document.querySelector('.ab-chat-picker').getBoundingClientRect()
      return { oneRow: strip.top < bar.bottom && bar.top < strip.bottom, tile: drawn(document.querySelector('.ab-chat-here')) }
    })()`)
    want[`${width} × ${height}, keyboard down`] = { oneRow: true, tile: false }
  }
  assert.deepEqual(seen, want)
  // A tap on ✕, the keyboard up, the text box with focus: the card closes.
  await resize(932, 430)
  await browser.evaluate(`${BOX}.focus(); true`)
  await keyboard(160, 44)
  const at = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const { left, right, top, bottom } = ${CLOSE}.getBoundingClientRect()
    return { x: (left + right) / 2, y: (top + bottom) / 2 }
  })()`)
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  try {
    await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    assert.ok(
      await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000),
      '✕ took no tap at 160 px',
    )
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
})

test('JUMP’s balloon stays inside the card, ✕ showing and taking a press beside it: sideways at 932 × 430 and 844 × 390, under the row of bar and strip, its box, Go, First and Latest on the left and its hundreds on the right, the two halves alike; upright with the number pad up, capped to the room, its hundreds scrolling; sideways with the pad up, as short as 160 px; and its box brings the card above the pad, as the composer does; too short for that, upright to 390 px and sideways to 256 px, it covers the bar and the strip, First and Latest and every hundred still in reach', async () => {
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [width, height, kb, top] of [
    [932, 430, null, 0],
    [844, 390, null, 0],
    [430, 932, 486, 54],
    [390, 844, 508, 180],
    [932, 430, 160, 44],
    [932, 430, 250, 20],
    [932, 430, 256, 20],
    [932, 430, 257, 20],
    [390, 844, 391, 100],
    [390, 844, 390, 100],
    [390, 844, 350, 100],
    [390, 844, 280, 100],
    [390, 844, 250, 60],
    [390, 844, 220, 100],
  ] as const) {
    await room(width, height)
    await browser.evaluate(`document.querySelector('.ab-chat-jump').click(); true`)
    assert.ok(
      await browser.waitFor(`document.activeElement?.id === 'ab-chat-number'`, 5000),
      'the balloon’s box took no focus',
    )
    if (kb) await keyboard(kb, top)
    await browser.evaluate(FRAMES)
    const where = `${width} × ${height}${kb ? `, the number pad up, ${kb} px in view from ${top}` : ''}`
    seen[where] = await browser.evaluate(`(() => {
      const { shows, name, view, fits } = ${PARTS}
      const balloon = document.querySelector('#ab-chat-jump')
      const sheet = document.querySelector('dialog.ab-card[open] .ab-sheet')
      const s = sheet.getBoundingClientRect()
      const inner = { left: s.left + sheet.clientLeft, right: s.left + sheet.clientLeft + sheet.clientWidth, top: s.top + sheet.clientTop, bottom: s.top + sheet.clientTop + sheet.clientHeight }
      const b = balloon.getBoundingClientRect()
      const group = balloon.querySelector('[role="group"]')
      const scrolled = () => ${CARD}.scrollTop + document.scrollingElement.scrollTop
      const before = scrolled()
      const parts = [balloon.querySelector('input'), ...balloon.querySelectorAll('form button, div:not([role]) > button')]
      const hidden = parts.filter((part) => !shows(part)).map(name)
      // Each hundred, brought into view by scrolling its group alone.
      const unreached = [...group.querySelectorAll('button')].filter((button) => {
        group.scrollTop += button.getBoundingClientRect().top - group.getBoundingClientRect().top - 6
        const box = button.getBoundingClientRect()
        const scroller = group.getBoundingClientRect()
        return !(box.top >= scroller.top - 0.5 && box.bottom <= scroller.bottom + 0.5 && shows(button))
      }).map(name)
      group.scrollTop = 0
      const form = balloon.querySelector('form').getBoundingClientRect()
      const g = group.getBoundingClientRect()
      const jump = document.querySelector('.ab-chat-jump').getBoundingClientRect()
      return {
        fits: fits(),
        inside: b.left >= inner.left - 0.5 && b.right <= inner.right + 0.5 && b.top >= Math.max(inner.top, view.top) - 0.5 && b.bottom <= Math.min(inner.bottom, view.bottom) + 0.5,
        hidden,
        unreached,
        scrolled: before + scrolled(),
        close: shows(${CLOSE}),
        // Side by side, the box's column and the hundreds' (which stand 6 px out into the
        // balloon's padding each side) as wide as each other.
        sideBySide: g.left >= form.right - 0.5 && g.top < form.bottom && Math.abs(form.width - (g.width - 12)) <= 2,
        underTheRow: b.top >= jump.bottom - 0.5,
        hundredsScroll: group.scrollHeight > group.clientHeight + 1,
      }
    })()`)
    const got = seen[where] as Record<string, unknown>
    got.painted = await painted()
    // Whether the hundreds scroll is the design's word only sideways at rest (all show) and upright
    // with the pad up (capped to the room); elsewhere every hundred in reach is what counts.
    const settled = !kb || kb === 486 || kb === 508
    if (!settled) delete got.hundredsScroll
    const sideways = width > height && !kb
    // Too short for the balloon under the strip, it covers the bar and the strip from the card's
    // top: to 256 px sideways, to 390 px upright.
    const covering = kb !== null && (kb <= 256 || (width < 600 && kb <= 390))
    want[where] = {
      fits: true,
      painted: true,
      inside: true,
      hidden: [],
      unreached: [],
      scrolled: 0,
      close: true,
      // Sideways, the box's column and the hundreds' side by side, under the row; upright with
      // the pad up, the hundreds under the box, scrolling; sideways with the pad up, over it all.
      sideBySide: width > height,
      underTheRow: !covering,
      ...(settled && { hundredsScroll: !sideways }),
    }
  }
  assert.deepEqual(seen, want)
})

test('a press on Post, a tap or a mouse’s, posts the message and leaves focus in the text box, the keyboard up and the card above it', async () => {
  await room(390, 844)
  await signIn('mina')
  const seen: Record<string, unknown> = {}
  for (const how of ['tap', 'mouse']) {
    await browser.evaluate(`${BOX}.focus(); true`)
    await keyboard(508, 180)
    const body = `Posted by a ${how}`
    for (const character of body) await browser.send('Input.insertText', { text: character })
    const at = await browser.evaluate<{ x: number; y: number }>(`(() => {
      const { left, right, top, bottom } = document.querySelector('.ab-chat-post').getBoundingClientRect()
      return { x: (left + right) / 2, y: (top + bottom) / 2 }
    })()`)
    if (how === 'tap') {
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
      try {
        await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
        await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      } finally {
        await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      }
    } else
      for (const type of ['mousePressed', 'mouseReleased'])
        await browser.send('Input.dispatchMouseEvent', {
          type,
          ...at,
          button: 'left',
          clickCount: 1,
        })
    assert.ok(
      await browser.waitFor(
        `${BOX}.value === '' && [...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].some((text) => text.textContent === ${JSON.stringify(body)})`,
        10_000,
      ),
      `the ${how} on Post never posted`,
    )
    await browser.evaluate(FRAMES)
    seen[how] = await browser.evaluate(
      `({ focus: document.activeElement === ${BOX}, fits: ${PARTS}.fits() })`,
    )
    await browser.evaluate(`document.activeElement.blur(); true`)
    await keyboardDown()
  }
  assert.deepEqual(seen, { tap: { focus: true, fits: true }, mouse: { focus: true, fits: true } })
})

test('at rest, with no text box followed, the card takes the part of the page in view while an iPhone leaves it scrolled down (iOS 26), whatever took focus from the text box: a room tapped while typing, JUMP’s Go, Details and back to chat; it lets go as the part in view scrolls back; a pinch-zoom is left alone; and nothing listens once the card closes, however often the text box took focus again', async () => {
  await room(390, 844)
  await signIn('niko')
  // The scene again, so that its rest listens to the stand-in, which came after it.
  await browser.evaluate(`document.querySelector('.ab-chat-bar > .ab-chat-chip').click(); true`)
  await press('Chat about it')
  // Details took the room out of the address: the strip picks it again.
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-tile[data-at="1178"]')`, 10_000),
  )
  await browser.evaluate(`document.querySelector('.ab-chat-tile[data-at="1178"]').click(); true`)
  assert.ok(
    await browser.waitFor(`${BOX} && document.querySelector('.ab-chat-room[data-live]')`, 10_000),
    'no composer back in chat',
  )
  const listening = () => browser.evaluate<number>('abView.listening()')
  const card = () =>
    browser.evaluate<{ top: string; height: string }>(
      `({ top: ${CARD}.style.top, height: ${CARD}.style.height })`,
    )
  const STUCK = { top: '120px', height: '844px' }
  const FREE = { top: '', height: '' }
  /** The keyboard closes, the part in view left 120 px down the page. */
  const stuck = async () => {
    await browser.evaluate(`abView.move(844, 120); true`)
    await browser.evaluate(FRAMES)
  }
  /** It scrolls back: a scroll event alone. */
  const unstuck = async () => {
    await browser.evaluate(`abView.scroll(0); true`)
    await browser.evaluate(FRAMES)
  }
  /** A real press, a mouse's, at the middle of the part `selector` names. */
  const pressOn = async (selector: string) => {
    const at = await browser.evaluate<{ x: number; y: number }>(`(() => {
      const { left, right, top, bottom } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      return { x: (left + right) / 2, y: (top + bottom) / 2 }
    })()`)
    for (const type of ['mousePressed', 'mouseReleased'])
      await browser.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  }
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  // The scene's rest listens to resizes and scrolls; a text box followed, two more; the same
  // after it loses focus and takes it again with the keyboard still up.
  seen['listening, at rest'] = await listening()
  await browser.evaluate(`${BOX}.focus(); true`)
  await keyboard(508, 180)
  seen['listening, typing'] = await listening()
  await browser.evaluate(`document.activeElement.blur(); true`)
  await browser.evaluate(FRAMES)
  seen['listening, focus gone'] = await listening()
  await browser.evaluate(`${BOX}.focus(); true`)
  await browser.evaluate(FRAMES)
  seen['listening, focus back'] = await listening()
  Object.assign(want, {
    'listening, at rest': 2,
    'listening, typing': 4,
    'listening, focus gone': 2,
    'listening, focus back': 4,
  })

  // A room pressed while typing (General, pinned, never under the row's arrows): the composer
  // goes with its room.
  await pressOn('.ab-chat-general')
  assert.ok(
    await browser.waitFor(`${SCENE}?.dataset.room === 'anime:1:all'`, 10_000),
    'General never opened',
  )
  await stuck()
  seen['a room tapped while typing'] = await card()
  await unstuck()
  seen['scrolled back'] = await card()
  Object.assign(want, { 'a room tapped while typing': STUCK, 'scrolled back': FREE })

  // JUMP's Go: the balloon goes with its box.
  await browser.evaluate(`document.querySelector('.ab-chat-jump').click(); true`)
  assert.ok(await browser.waitFor(`document.activeElement?.id === 'ab-chat-number'`, 5000))
  await keyboard(508, 180)
  await browser.send('Input.insertText', { text: '5' })
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(`${SCENE}?.dataset.room === 'anime:1:ep:5'`, 10_000),
    'Go never opened episode 5',
  )
  await stuck()
  seen['JUMP’s Go'] = await card()
  await unstuck()
  want['JUMP’s Go'] = STUCK

  // Details, typing: the scene goes, and the details keep no fit; back to chat, the scene's rest
  // takes the part in view again.
  await browser.evaluate(`${BOX}.focus(); true`)
  await keyboard(508, 180)
  await browser.evaluate(`document.querySelector('.ab-chat-bar > .ab-chat-chip').focus(); true`)
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`!${SCENE}`, 5000), 'Details left the scene')
  await stuck()
  seen.details = await card()
  await press('Chat about it')
  assert.ok(await browser.waitFor(SCENE, 10_000), 'Chat about it opened no scene')
  await browser.evaluate(FRAMES)
  seen['back to chat'] = await card()
  Object.assign(want, { details: FREE, 'back to chat': STUCK })

  // A pinch-zoom moves the part in view, and the card, still with the part left scrolled, stays
  // where it was; the zoom undone, back at the page's top, it lets go.
  await browser.evaluate(`abView.zoom(2, 300); true`)
  await browser.evaluate(FRAMES)
  seen.zoomed = await card()
  await browser.evaluate(`abView.zoom(1, 0); true`)
  await browser.evaluate(FRAMES)
  seen['zoom undone'] = await card()
  Object.assign(want, { zoomed: STUCK, 'zoom undone': FREE })

  // Closed: nothing listens on.
  await browser.evaluate(`${CLOSE}.click(); true`)
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000))
  await browser.evaluate(FRAMES)
  seen.closed = await listening()
  want.closed = 0
  assert.deepEqual(seen, want)
})

test('why a message didn’t post, over the room’s foot, shows whole over the room’s focus ring as Shift+Tab takes focus to the list', async () => {
  await room(390, 844)
  await signIn('rina')
  await browser.evaluate(`${BOX}.focus(); true`)
  for (const character of 'what the fuck was that ending')
    await browser.send('Input.insertText', { text: character })
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-said').textContent.includes('Nothing was posted')`,
      10_000,
    ),
    'the message was never refused',
  )
  await browser.press('Tab', true)
  assert.ok(
    await browser.waitFor(`document.activeElement?.matches('.ab-chat-list:focus-visible')`, 5000),
    'Shift+Tab didn’t bring focus to the list',
  )
  // The ring in RING_COLOUR for the moment; its points that fall on the line must be the line's.
  const points = await browser.evaluate<[number, number][]>(`(() => {
    const ring = document.head.appendChild(document.createElement('style'))
    ring.id = 'ab-ring-colour'
    ring.textContent = '.ab-chat-room::after { outline-color: ${RING_COLOUR} !important }'
    const said = document.querySelector('.ab-chat-said').getBoundingClientRect()
    const list = document.querySelector('.ab-chat-list')
    return ${PARTS}.ringAt(list, 4, -4).filter(([x, y]) => x > said.left + 2 && x < said.right - 2 && y > said.top + 2 && y < said.bottom - 2)
  })()`)
  await browser.evaluate(FRAMES)
  const colour = await screen()
  await browser.evaluate(`document.getElementById('ab-ring-colour').remove(); true`)
  const green = points.filter(([x, y]) => {
    const [r, g, b] = colour(x, y) ?? [0, 0, 0]
    return g - Math.max(r, b) > 60
  })
  assert.deepEqual(
    { under: points.length > 0, crossing: green.length },
    { under: true, crossing: 0 },
    `the ring crosses the line at ${JSON.stringify(green)}`,
  )
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
