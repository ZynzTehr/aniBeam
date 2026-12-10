// The intro's shatter: the cover fan's cards breaking into trending's panels as the page scrolls
// (see src/features/shatter and the Shatter section of components.css), the home-morph mockup's
// idea B. Every other browser check runs with the shatter's file failing to load (see
// Browser.open), which proves the page without it is the page as it was; this file lets it load.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { TIMING } from '../src/features/shatter/shatter.ts'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser } from './browser.ts'
import { recordings, TITLES } from './recordings.ts'

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844, phone: true }
// The shatter's file, as the dev server serves it and as a build names it.
const FILE = /\/shatter(\.ts|-[\w-]+\.js)(\?|$)/

// The shatter's work, as the page itself counts it from its first moment: each listener the
// shatter's file adds and has not taken off yet, each observer it has watching, and each frame it
// asks for. Told apart from the rest of the page by the stack, which names the file.
const WORK = `(() => {
  const ours = () => /\\/shatter(\\.ts|-[\\w-]+\\.js)/.test(new Error().stack)
  const work = (window.__shatterWork = { listeners: new Map(), observers: new Set(), frames: 0, ran: 0, pictures: new Set(), queries: 0, calls: 0, reads: 0 })
  const key = (target, type, listener) => [target === window ? 'window' : target === document ? 'document' : target.constructor.name, type, listener]
  const add = EventTarget.prototype.addEventListener
  const remove = EventTarget.prototype.removeEventListener
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (ours() && this instanceof HTMLImageElement) work.pictures.add(this)
    if (ours() && !(this instanceof HTMLImageElement)) {
      const list = work.listeners.get(this) ?? new Map()
      // A scroll listener names whether it is passive, as the shatter's must be.
      list.set(type + ' ' + listener.name + (type === 'scroll' && options?.passive ? ' passive' : ''), listener)
      work.listeners.set(this, list)
    }
    return add.call(this, type, listener, options)
  }
  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    if (this instanceof HTMLImageElement && ours()) work.pictures.delete(this)
    const list = work.listeners.get(this)
    for (const [name, one] of list ?? []) if (one === listener && name.startsWith(type + ' ')) list.delete(name)
    return remove.call(this, type, listener, options)
  }
  const frame = window.requestAnimationFrame
  window.requestAnimationFrame = function (callback) {
    if (!ours()) return frame.call(window, callback)
    work.frames++
    return frame.call(window, (time) => {
      work.ran++
      callback(time)
    })
  }
  const media = window.matchMedia
  window.matchMedia = function (query) {
    if (ours()) work.queries++
    return media.call(window, query)
  }
  // Layout read by the shatter's file while a check watches (work.watching): offsets, boxes,
  // scroll offsets and computed styles.
  const read = (proto, name) => {
    const was = Object.getOwnPropertyDescriptor(proto, name) ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(proto), name)
    if (typeof was.value === 'function')
      proto[name] = function (...args) {
        if (work.watching && ours()) work.reads++
        return was.value.apply(this, args)
      }
    else
      Object.defineProperty(proto, name, { ...was, get() {
        if (work.watching && ours()) work.reads++
        return was.get.call(this)
      } })
  }
  for (const name of ['offsetTop', 'offsetLeft', 'offsetWidth', 'offsetHeight', 'offsetParent']) read(HTMLElement.prototype, name)
  for (const name of ['clientWidth', 'clientHeight', 'scrollHeight', 'scrollTop', 'getBoundingClientRect', 'getClientRects']) read(Element.prototype, name)
  read(Range.prototype, 'getBoundingClientRect')
  read(Range.prototype, 'getClientRects')
  read(window, 'getComputedStyle')
  for (const name of ['IntersectionObserver', 'ResizeObserver', 'MutationObserver']) {
    // Each time an observer the shatter made calls it back.
    const Base = window[name]
    window[name] = class extends Base {
      constructor(callback, options) {
        const mine = ours()
        super(mine ? (...args) => { work.calls++; return callback(...args) } : callback, options)
      }
    }
    const proto = Base.prototype
    const observe = proto.observe
    const disconnect = proto.disconnect
    proto.observe = function (...args) {
      if (ours()) work.observers.add(this)
      return observe.apply(this, args)
    }
    proto.disconnect = function () {
      work.observers.delete(this)
      return disconnect.call(this)
    }
  }
})()`
/** The shatter's work now: its listeners, by what they listen to, its observers, its frames. */
const work = () =>
  browser.evaluate<{ listeners: string[]; observers: number; frames: number }>(`({
    listeners: [...window.__shatterWork.listeners].flatMap(([target, list]) => [...list.keys()].map((name) => (target === window ? 'window' : target === document ? 'document' : target.constructor.name) + ': ' + name)).sort(),
    observers: window.__shatterWork.observers.size,
    frames: window.__shatterWork.frames,
  })`)

// Shapes as Chrome draws them, in the screen's coordinates: a shard's piece (its clip-path's points,
// through its computed transform, from its layer's place), its middle (the point its transform turns
// about), and whether a polygon and a box cross (a point of either inside the other, or two edges
// crossing).
const GEOMETRY = `(() => {
  const drawn = (el) => {
    const layer = el.parentElement.getBoundingClientRect()
    const style = getComputedStyle(el)
    const m = new DOMMatrix(style.transform === 'none' ? undefined : style.transform)
    const [ox, oy] = style.transformOrigin.split(' ').map(parseFloat)
    return { m, ox, oy, x: layer.left + ox, y: layer.top + oy }
  }
  window.__middle = (el) => {
    const { m, x, y } = drawn(el)
    return [x + m.e, y + m.f]
  }
  // Points in a fraction of the element's box, moved by dx, dy px in its own frame (as a shard's
  // shadow is, 7px down and right of its piece).
  window.__outline = (el, points, dx = 0, dy = dx) => {
    const { m, ox, oy, x, y } = drawn(el)
    return points.map(([px, py]) => {
      const p = m.transformPoint(new DOMPoint(px * el.offsetWidth - ox + dx, py * el.offsetHeight - oy + dy))
      return [x + p.x, y + p.y]
    })
  }
  const clip = (el) => getComputedStyle(el.lastElementChild).clipPath.match(/[-\\d.]+% [-\\d.]+%/g).map((p) => p.split(' ').map((n) => parseFloat(n) / 100))
  window.__piece = (el) => window.__outline(el, clip(el))
  // The shadow by where it is drawn, its own translate read from Chrome.
  window.__shadow = (el) => {
    const [dx, dy = dx] = getComputedStyle(el.firstElementChild).translate.split(' ').map(parseFloat)
    return window.__outline(el, clip(el), dx || 0, dy || 0)
  }
  const inside = ([x, y], poly) => {
    let c = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
    }
    return c
  }
  const turn = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  const cross = (a, b, c, d) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0
  window.__crosses = (poly, r) => {
    const box = [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]]
    if (poly.some(([x, y]) => x > r.left && x < r.right && y > r.top && y < r.bottom)) return true
    if (box.some((corner) => inside(corner, poly))) return true
    return poly.some((a, i) => box.some((c, k) => cross(a, poly[(i + 1) % poly.length], c, box[(k + 1) % 4])))
  }
})()`

// An id AniList has no anime for, and its answer (as addresses.e2e.ts keeps it), for the notice a
// visit to its address shows.
const MISSING = 99999999
const NOT_FOUND = {
  request: { query: QUERIES.title, variables: { id: MISSING } },
  status: 404,
  body: { data: { Media: null }, errors: [{ message: 'Not Found.', status: 404 }] },
}

let browser: Browser
before(async () => {
  browser = await Browser.open({ recordings: [...recordings().values(), NOT_FOUND] })
  await browser.watchLayoutShifts()
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: WORK })
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: GEOMETRY })
})
after(() => browser?.close())

// Each check fails on an uncaught exception, or a console error or warning, from the page while it
// ran (see Browser.problems).
let problemsBefore = 0
beforeEach(() => {
  problemsBefore = browser.problems.length
})
afterEach(() => {
  assert.deepEqual(browser.problems.slice(problemsBefore), [], 'the page reported problems')
})

const frames = () =>
  browser.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
  )
const GRID = `document.querySelector('#ab-trending ~ .ab-grid')`
const started = `document.querySelector('.ab-shatter [data-card]') && document.querySelector('.ab-panel[data-land="morph"]')`

/**
 * Loads the page at the top, and waits for the shatter to have taken the panels and to settle,
 * and, unless `covers` is false, for the panels' covers: a shard waits for its panel's cover.
 */
async function loadShattered(screen: Parameters<Browser['load']>[0] = DESKTOP, covers = true) {
  await browser.load(screen)
  assert.ok(await browser.titlesShown())
  assert.ok(await browser.waitFor(started, 15_000), 'the shatter never started')
  if (covers)
    assert.ok(
      await browser.waitFor(
        `[...${GRID}.querySelectorAll('img')].every((img) => img.complete)`,
        30_000,
      ),
      'the panels’ covers never came',
    )
  await browser.animationsDone()
  await browser.evaluate('scrollTo(0, 0); true')
  await frames()
}

/** A screen's width, as the page's media queries read it. */
const innerWidthOf = (screen: { width?: number }) => screen.width ?? DESKTOP.width

/** Scrolls to `y` and waits for the next frames to be drawn. */
async function scrollTo(y: number) {
  await browser.evaluate(`scrollTo(0, ${y}); true`)
  await frames()
}

type Shard = {
  card: string
  panel: string
  piece: string
  path: string
  shown: boolean
  x: number
  y: number
  rot: number
  sc: number
  op: number
}
type PanelState = {
  id: string
  land: string
  opacity: string
  transform: string
  box: number[]
  rect: number[]
}
type Snapshot = { s: number; shards: Shard[]; panels: PanelState[]; cards: string[] }

// Where each shard is, from its inline transform: the point its transform turns about (its piece's
// middle) is drawn at x, y in the page. Each panel's computed look and its layout box in the page
// (offsets leave transforms out), and where it is drawn; each card's opacity.
const SNAPSHOT = `(() => {
  const box = (el) => { let x = 0, y = 0; for (let n = el; n; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop } return [x, y, el.offsetWidth, el.offsetHeight] }
  const round = (n) => Math.round(n * 10) / 10
  // Each shard as Chrome draws it: its middle in the page, its turn and size, from its computed
  // transform and its layer's place, not from what the shatter wrote.
  const shards = [...document.querySelectorAll('.ab-shatter [data-card]')].map((el) => {
    const style = getComputedStyle(el)
    const shown = style.visibility === 'visible'
    const m = new DOMMatrix(style.transform === 'none' ? undefined : style.transform)
    const [x, y] = window.__middle(el)
    return { card: el.dataset.card, panel: el.dataset.panel, piece: el.dataset.piece, path: el.dataset.path, shown, x: shown ? round(x + scrollX) : null, y: shown ? round(y + scrollY) : null, rot: shown ? round((Math.atan2(m.b, m.a) * 180) / Math.PI) : null, sc: shown ? Math.round(Math.hypot(m.a, m.b) * 1000) / 1000 : null, op: shown ? Number(style.opacity) : 0 }
  })
  const panels = [...${GRID}.children].map((li) => {
    const r = li.getBoundingClientRect()
    return { id: li.dataset.id, land: li.dataset.land, opacity: getComputedStyle(li).opacity, transform: getComputedStyle(li).transform, box: box(li), rect: [r.left + scrollX, r.top + scrollY, r.width, r.height].map(round) }
  })
  const cards = [...document.querySelectorAll('.ab-intro-cover')].map((card) => getComputedStyle(card).opacity)
  return { s: scrollY, shards, panels, cards }
})()`
const snapshot = () => browser.evaluate<Snapshot>(SNAPSHOT)
/** The scroll at which the trending panels' list ends at the screen's foot. */
const gridEnd = () =>
  browser.evaluate<number>(
    `Math.min(document.documentElement.scrollHeight - innerHeight, ${GRID}.getBoundingClientRect().bottom + scrollY - innerHeight + 40)`,
  )

test('the shatter’s file loads once the page has loaded, where the intro shows, and not for reduced motion, the site’s setting, a contrast theme or a Tab', async () => {
  const requests = await browser.watchRequests()
  const asked = (from: number) =>
    requests.slice(from).filter(({ url }) => FILE.test(new URL(url).pathname)).length
  // Once the browser is idle after the page has loaded: never with what the page loads first.
  let from = requests.length
  await loadShattered()
  const timing = await browser.evaluate<{ asked: number; loaded: number }>(`({
    asked: performance.getEntriesByType('resource').find((entry) => ${FILE}.test(new URL(entry.name).pathname))?.startTime ?? -1,
    loaded: performance.getEntriesByType('navigation')[0].loadEventEnd,
  })`)
  const home = asked(from)
  // Then the ways it never loads. Each waits a second past the page's idle for it.
  const idle = () =>
    browser.evaluate(
      'new Promise((resolve) => requestIdleCallback(() => setTimeout(() => resolve(true), 1000)))',
    )
  const none: Record<string, number> = {}
  const settle = async () => {
    assert.ok(await browser.titlesShown())
    await browser.waitFor(`document.readyState === 'complete'`)
    await idle()
  }
  from = requests.length
  await browser.load({ ...DESKTOP, reduceMotion: true })
  await settle()
  none['the device asking for reduced motion'] = asked(from)
  from = requests.length
  await browser.evaluate(`localStorage.setItem('anibeam:motion', 'reduce'); true`)
  try {
    await browser.load()
    await settle()
  } finally {
    await browser.evaluate(`localStorage.removeItem('anibeam:motion'); true`)
  }
  none['the site set to reduce motion'] = asked(from)
  const motion = { name: 'prefers-reduced-motion', value: 'no-preference' }
  from = requests.length
  try {
    await browser.send('Emulation.setEmulatedMedia', {
      features: [motion, { name: 'forced-colors', value: 'active' }],
    })
    await browser.send('Page.navigate', { url: BASE_URL })
    await browser.waitFor(`document.readyState === 'complete' && document.querySelector('#main')`)
    await settle()
  } finally {
    await browser.send('Emulation.setEmulatedMedia', { features: [motion] })
  }
  none['a contrast theme'] = asked(from)
  // Tab pressed before the page has loaded: its fonts held, so it can't have.
  await browser.holdFonts()
  from = requests.length
  try {
    await browser.send('Page.navigate', { url: BASE_URL })
    assert.ok(await browser.titlesShown())
    assert.equal(await browser.evaluate('document.readyState'), 'interactive')
    await browser.press('Tab')
  } finally {
    await browser.holdFonts(false)
  }
  await settle()
  none['a Tab before the page had loaded'] = asked(from)
  // My List shows no intro: none there, until the visitor goes to Discover's page.
  from = requests.length
  await browser.load({ ...DESKTOP, url: new URL('/list', BASE_URL).href })
  await browser.waitFor(`document.readyState === 'complete'`)
  await idle()
  none['My List'] = asked(from)
  await browser.evaluate(`document.querySelector('.ab-logo').click(); true`)
  const fromList = await browser.waitFor(started, 15_000)
  assert.deepEqual(
    { home, after: timing.asked >= timing.loaded, none, fromList },
    {
      home: 1,
      after: true,
      none: {
        'the device asking for reduced motion': 0,
        'the site set to reduce motion': 0,
        'a contrast theme': 0,
        'a Tab before the page had loaded': 0,
        'My List': 0,
      },
      fromList: true,
    },
  )
})

test('the shatter follows the scrollbar: each scroll draws the same, down and back up, and back at the top the cards are whole again', async () => {
  await loadShattered()
  const top = await snapshot()
  const last = await gridEnd()
  const steps: number[] = []
  for (let y = 0; y <= last; y += 37) steps.push(y)
  const down = new Map<number, Snapshot>()
  for (const y of steps) {
    await scrollTo(y)
    down.set(y, await snapshot())
  }
  const differ: string[] = []
  for (const y of steps.toReversed()) {
    await scrollTo(y)
    const up = await snapshot()
    try {
      assert.deepEqual(up, down.get(y))
    } catch {
      differ.push(`${y}px`)
    }
  }
  const back = await snapshot()
  // On the way: past the crack, shards show, and no card does.
  const midway = steps
    .filter((y) => y > 200 && y < last / 2)
    .map((y) => down.get(y)!)
    .filter((shot) => shot.shards.some((shard) => shard.shown))
  assert.deepEqual(
    {
      differ,
      top: [
        top.cards,
        top.shards.filter((shard) => shard.shown).length,
        top.panels.map((p) => `${p.land} ${p.opacity}`),
      ],
      back: [
        back.cards,
        back.shards.filter((shard) => shard.shown).length,
        back.panels.map((p) => `${p.land} ${p.opacity}`),
      ],
      midway:
        midway.length > 3 && midway.every((shot) => shot.cards.every((opacity) => opacity === '0')),
    },
    {
      differ: [],
      top: [top.cards.map(() => '1'), 0, top.panels.map(() => 'morph 0')],
      back: [top.cards.map(() => '1'), 0, top.panels.map(() => 'morph 0')],
      midway: true,
    },
  )
})

/** Whether a panel shows whole, as it does landed: opaque, with no transform. */
const whole = (panel?: PanelState) => panel?.opacity === '1' && panel.transform === 'none'

/**
 * Each panel a shard flies to, at the scroll where it first shows whole (found 20px at a time,
 * then pixel by pixel), and as it and its shard were drawn a pixel before.
 */
async function landings() {
  const last = await gridEnd()
  const coarse = new Map<string, number>()
  for (let y = 0; y <= last + 20; y += 20) {
    await scrollTo(y)
    const shot = await snapshot()
    for (const p of shot.panels)
      if (!coarse.has(p.id) && p.land === 'morph' && whole(p)) coarse.set(p.id, y)
  }
  const found: {
    id: string
    before: Snapshot
    at: Snapshot
    appears?: Snapshot
    shows: number
  }[] = []
  for (const [id, y] of coarse) {
    for (let s = Math.max(1, y - 19); s <= y; s++) {
      await scrollTo(s)
      const at = await snapshot()
      if (!whole(at.panels.find((p) => p.id === id))) continue
      // Its shard's last frame, a pixel at a time back up.
      let before = at
      for (let back = s - 1; back > s - 80 && back >= 0; back--) {
        await scrollTo(back)
        before = await snapshot()
        if (before.shards.find((one) => one.panel === id)?.shown) break
      }
      // Where the panel first shows, 4px at a time back up, and as it is drawn there.
      let shows = before.s
      let appears: Snapshot | undefined
      for (let back = before.s; back >= 0 && back > before.s - 400; back -= 4) {
        await scrollTo(back)
        const shot = await snapshot()
        if (shot.panels.find((p) => p.id === id)?.opacity === '0') break
        shows = back
        appears = shot
      }
      found.push({ id, before, at, appears, shows })
      break
    }
  }
  return found
}

test('every shard lands on its own panel: over the panel as the panel first shows, over its middle in its last frame, and then the panel shows whole, still, in its place', async () => {
  const wrong: string[] = []
  const counts: Record<string, number> = {}
  for (const [name, screen] of Object.entries({
    '1440px': DESKTOP,
    '900px': { width: 900, height: 900 },
    '390px phone': PHONE,
    'a phone held sideways': { width: 844, height: 390, phone: true },
  })) {
    await loadShattered(screen)
    const taken = (await snapshot()).panels.filter((p) => p.land === 'morph').length
    const found = await landings()
    counts[name] = found.length
    if (found.length !== taken) wrong.push(`${name}: ${found.length} of ${taken} panels landed`)
    for (const { id, before, at, appears, shows } of found) {
      // The shard has faded well before the panel's slam ends, clearing its caption: by about 70%
      // of the way from where the panel first shows to where it lands.
      const gone = (before.s - shows) / (at.s - shows)
      if (!(gone < 0.8))
        wrong.push(
          `${name}, panel ${id}: its shard still shows ${Math.round(gone * 100)}% of the way through its slam`,
        )
      const panel = at.panels.find((p) => p.id === id)!
      const [x, y, w, h] = panel.box
      const early = appears?.shards.find((one) => one.panel === id)
      if (!early?.shown)
        wrong.push(
          `${name}, panel ${id} at ${appears?.s}px, as it first shows: its shard not shown`,
        )
      else if (!(early.x > x && early.x < x + w && early.y > y && early.y < y + h))
        wrong.push(
          `${name}, panel ${id} at ${appears!.s}px, as it first shows: its shard at ${early.x}, ${early.y}, off the panel`,
        )
      const shard = before.shards.find((one) => one.panel === id)
      const after = at.shards.find((one) => one.panel === id)
      const off = shard
        ? Math.max(Math.abs(shard.x - (x + w / 2)), Math.abs(shard.y - (y + h / 2)))
        : NaN
      if (!shard?.shown || !(off <= 3))
        wrong.push(
          `${name}, panel ${id} at ${before.s}px: its shard ${shard?.shown ? `${off.toFixed(1)}px off its middle` : 'not shown'}`,
        )
      // In its last frame it has all but faded.
      else if (!(shard.op < 0.15))
        wrong.push(
          `${name}, panel ${id} at ${before.s}px: its shard in its last frame at ${shard.op}`,
        )
      if (after?.shown) wrong.push(`${name}, panel ${id} at ${at.s}px: its shard still shown`)
      if (panel.transform !== 'none' || panel.rect.some((n, i) => Math.abs(n - panel.box[i]) > 0.5))
        wrong.push(
          `${name}, panel ${id} at ${at.s}px: drawn at ${panel.rect}, laid out at ${panel.box}, ${panel.transform}`,
        )
    }
  }
  assert.deepEqual(wrong, [])
  assert.ok(
    Object.values(counts).every((n) => n >= 6),
    JSON.stringify(counts),
  )
})

test('the cards crack, then on a phone the shards fly out sideways above the headline, and wider the six drop off the foot of the screen', async () => {
  const wrong: string[] = []
  for (const [name, screen] of Object.entries({ '390px phone': PHONE, '1440px': DESKTOP })) {
    await loadShattered(screen)
    const phone = name.includes('phone')
    const { crack, out } = TIMING[phone ? 'phone' : 'wide']
    const { vw, vh, title } = await browser.evaluate<{ vw: number; vh: number; title: number }>(
      `({ vw: document.documentElement.clientWidth, vh: innerHeight, title: document.querySelector('.ab-intro-title').getBoundingClientRect().top + scrollY })`,
    )
    // Cracked: every shard shows, near where its card was.
    await scrollTo(crack)
    const cracked = (await snapshot()).shards.filter((shard) => shard.shown).length
    if (cracked !== 9) wrong.push(`${name}: ${cracked} of 9 shards show as the cards crack`)
    for (let s = crack + 10; s < crack + out; s += 20) {
      await scrollTo(s)
      for (const shard of (await snapshot()).shards.filter((one) => one.shown))
        if (phone && shard.y >= title)
          wrong.push(
            `${name} at ${s}px: shard of ${shard.card} at ${shard.y}px, not above the headline at ${title}px`,
          )
    }
    await scrollTo(crack + out - 1)
    for (const shard of (await snapshot()).shards.filter((one) => one.shown)) {
      // On a phone each is off the screen's side by now; wider, all but those flying straight to
      // the first row have dropped below its foot.
      if (phone && Math.abs(shard.x - vw / 2) <= vw / 2)
        wrong.push(`${name}: shard of ${shard.card} still on screen at ${shard.x}px`)
      if (!phone && shard.path !== 'swoop' && shard.y - (crack + out - 1) <= vh)
        wrong.push(`${name}: shard for ${shard.panel} still on screen at ${shard.y}px`)
    }
  }
  assert.deepEqual(wrong, [])
})

test('the shards are decoration: outside the page’s content, hidden from screen readers, out of the Tab order and the pointer’s way', async () => {
  await loadShattered()
  await scrollTo(300)
  const layer = await browser.evaluate<Record<string, unknown> & { shown: number }>(`(() => {
    const layer = document.querySelector('.ab-shatter')
    return {
      outside: layer.parentElement === document.body,
      hidden: layer.getAttribute('aria-hidden'),
      pointer: getComputedStyle(layer).pointerEvents,
      focusable: layer.querySelectorAll('a, button, input, select, textarea, iframe, [tabindex], [contenteditable]').length,
      shown: [...layer.querySelectorAll('[data-card]')].filter((shard) => shard.style.visibility === 'visible').length,
    }
  })()`)
  // Chrome's accessibility tree, as a screen reader gets it, holds none of it: not the burst's
  // sound, nor a shard's picture.
  const { nodes } = await browser.send('Accessibility.getFullAXTree')
  const heard = nodes.filter((node: any) => /バキッ/.test(node.name?.value ?? '')).length
  assert.deepEqual(
    { ...layer, shown: layer.shown > 0, heard },
    { outside: true, hidden: 'true', pointer: 'none', focusable: 0, shown: true, heard: 0 },
  )
})

test('the panels hold their place and stay links focus takes, the pointer reaching each that shows half or more, all the way down and back, and the shatter moves neither focus nor the page', async () => {
  // As it starts, its file held until then: the page where it was, focus where it was, and each
  // panel where it was laid out, with no layout shift.
  await browser.holdRequests(FILE)
  let unmoved: unknown[]
  let shiftsBefore: number
  try {
    await browser.load()
    assert.ok(await browser.titlesShown())
    await browser.evaluate('scrollTo(0, 120); true')
    await frames()
    unmoved = (await snapshot()).panels.map((p) => p.box.join())
    shiftsBefore = await browser.evaluate<number>('window.__layoutShifts.length')
  } finally {
    await browser.holdRequests(null)
  }
  assert.ok(await browser.waitFor(started, 15_000), 'the shatter never started')
  await frames()
  const atStart = await browser.evaluate(`({
    y: scrollY,
    focus: document.activeElement === document.body,
    moved: [...${GRID}.children].filter((li, i) => { let x = 0, y = 0; for (let n = li; n; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop } return [x, y, li.offsetWidth, li.offsetHeight].join() !== ${JSON.stringify(unmoved)}[i] }).length,
    shifted: (window.__takeLayoutShifts(), window.__layoutShifts.slice(${shiftsBefore}).reduce((sum, shift) => sum + shift.value, 0)),
  })`)
  await scrollTo(0)
  const shifts = await browser.evaluate<number>('window.__layoutShifts.length')
  const laidOut = (await snapshot()).panels.map((p) => p.box.join())
  const last = await gridEnd()
  const steps: number[] = []
  for (let y = 0; y <= last; y += 61) steps.push(y)
  const wrong: string[] = []
  for (const y of [...steps, ...steps.toReversed()]) {
    await scrollTo(y)
    const shot = await snapshot()
    shot.panels.forEach((p, i) => {
      if (p.box.join() !== laidOut[i])
        wrong.push(`${y}px: panel ${p.id} moved from ${laidOut[i]} to ${p.box}`)
    })
    // The point at the middle of each panel in view, below the header, is the panel's link's
    // once the panel shows half or more; while it shows less, the pointer goes through it, to the
    // page behind, so blank space opens no title. Either way it stays in the Tab order and is read.
    const missed = await browser.evaluate<string[]>(`(() => {
      const below = document.querySelector('.ab-top').getBoundingClientRect().bottom
      return [...${GRID}.children].flatMap((li) => {
        const r = li.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
        if (y < below + 4 || y > innerHeight - 4) return []
        const link = li.querySelector('.ab-link')
        const hit = document.elementFromPoint(x, y)?.closest('.ab-link')
        const shown = Number(getComputedStyle(li).opacity) >= 0.5
        return (hit === link) === shown && link.tabIndex === 0 && !link.closest('[inert], [aria-hidden="true"]') ? [] : [li.dataset.id + (shown ? '' : ', faint') + ': ' + (hit ? hit.getAttribute('href') : 'nothing')]
      })
    })()`)
    wrong.push(...missed.map((m) => `${y}px: ${m}`))
  }
  // Mid-way, a panel's link takes focus, and keeps it, and the page stays where it is; focus that
  // isn't Tab's on a panel not yet whole ends the shatter as Tab does, and on one landed whole
  // keeps that one shown and lets it go on (see the checks of focus on a panel).
  await scrollTo(Math.round(last / 2))
  const focused = await browser.evaluate(`(() => {
    const before = scrollY
    const link = [...${GRID}.querySelectorAll('.ab-link')].find((a) => { const r = a.getBoundingClientRect(); return r.top > 100 && r.bottom < innerHeight })
    const li = link.closest('li')
    const landed = getComputedStyle(li).opacity === '1' && getComputedStyle(li).transform === 'none'
    link.focus()
    const taken = document.activeElement === link
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      resolve({ taken, kept: document.activeElement === link, moved: scrollY - before, goesOnOnlyIfLanded: Boolean(document.querySelector(".ab-shatter")) === landed })
      link.blur()
    })))
  })()`)
  const shifted = await browser.evaluate<number>(
    `window.__takeLayoutShifts(), window.__layoutShifts.slice(${shifts}).reduce((sum, shift) => sum + shift.value, 0)`,
  )
  assert.deepEqual(
    { atStart, wrong, focused, shifted },
    {
      atStart: { y: 120, focus: true, moved: 0, shifted: 0 },
      wrong: [],
      focused: { taken: true, kept: true, moved: 0, goesOnOnlyIfLanded: true },
      shifted: 0,
    },
  )
})

test('printed, mid-shatter, the page is as it is without it: no shards, and every card and panel shows in place', async () => {
  await loadShattered()
  await scrollTo(Math.round((await gridEnd()) / 3))
  const before = await snapshot()
  assert.ok(
    before.shards.some((shard) => shard.shown),
    'no shard showed to print over',
  )
  const motion = [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
  let printed: { layer: string; cards: string[]; panels: string[] }
  try {
    await browser.send('Emulation.setEmulatedMedia', { media: 'print', features: motion })
    await frames()
    printed = await browser.evaluate(`({
      layer: getComputedStyle(document.querySelector('.ab-shatter')).display,
      cards: [...document.querySelectorAll('.ab-intro-cover')].map((card) => getComputedStyle(card).opacity),
      panels: [...${GRID}.children].map((li) => getComputedStyle(li).opacity + ' ' + getComputedStyle(li).transform),
    })`)
  } finally {
    await browser.send('Emulation.setEmulatedMedia', { media: '', features: motion })
  }
  assert.deepEqual(printed, {
    layer: 'none',
    cards: before.cards.map(() => '1'),
    panels: before.panels.map(() => '1 none'),
  })
})

test('mid-shatter, Tab shows every panel whole in its place at once, and reduced motion or a contrast theme turned on shows the page as it is without the shatter', async () => {
  const motion = { name: 'prefers-reduced-motion', value: 'no-preference' }
  const ways: Record<string, { on: () => Promise<unknown>; off: () => Promise<unknown> }> = {
    Tab: { on: () => browser.press('Tab'), off: async () => {} },
    'the device asking for reduced motion': {
      on: () =>
        browser.send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        }),
      off: () => browser.send('Emulation.setEmulatedMedia', { features: [motion] }),
    },
    'the site’s Reduce motion switch': {
      on: () => browser.evaluate(`document.getElementById('reduce-motion').click(); true`),
      off: () =>
        browser.evaluate(
          `localStorage.removeItem('anibeam:motion'); delete document.documentElement.dataset.motion; true`,
        ),
    },
    'a contrast theme': {
      on: () =>
        browser.send('Emulation.setEmulatedMedia', {
          features: [motion, { name: 'forced-colors', value: 'active' }],
        }),
      off: () => browser.send('Emulation.setEmulatedMedia', { features: [motion] }),
    },
  }
  const seen: Record<string, unknown> = {}
  const wanted: Record<string, unknown> = {}
  for (const [name, way] of Object.entries(ways)) {
    await loadShattered()
    await scrollTo(Math.round((await gridEnd()) / 3))
    const before = await snapshot()
    assert.ok(
      before.shards.some((shard) => shard.shown) && before.panels.some((p) => p.opacity !== '1'),
      `${name}: nothing mid-shatter to end`,
    )
    let after: Record<string, unknown>
    try {
      await way.on()
      await frames()
      // With motion allowed in a contrast theme, the panels slam in as they show, as without the
      // shatter: those it hands back waiting in view land, and those below wait.
      if (name === 'a contrast theme')
        assert.ok(await browser.waitFor(`!document.querySelector('[data-land="go"]')`, 5_000))
      after = await browser.evaluate(`({
        layer: Boolean(document.querySelector('.ab-shatter')),
        cards: [...document.querySelectorAll('.ab-intro-cover')].map((card) => getComputedStyle(card).opacity),
        panels: [...${GRID}.children].map((li) => {
          const shown = getComputedStyle(li).opacity + ' ' + getComputedStyle(li).transform
          const below = li.getBoundingClientRect().top > innerHeight
          return ${JSON.stringify(name)} === 'a contrast theme' && li.dataset.land === 'wait' && below ? '1 none' : shown
        }),
        taken: document.querySelectorAll('.ab-panel[data-land="morph"]').length,
        whole: [...${GRID}.children].every((li) => li.dataset.land === 'done'),
      })`)
    } finally {
      await way.off()
    }
    seen[name] = name === 'Tab' ? after : { ...after, whole: undefined }
    wanted[name] = {
      layer: false,
      cards: before.cards.map(() => '1'),
      panels: before.panels.map(() => '1 none'),
      taken: 0,
      whole: name === 'Tab' ? true : undefined,
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), JSON.parse(JSON.stringify(wanted)))
})

/**
 * Whether the shards follow the titles: each card's top piece flies to its own title's panel, the
 * other pieces of those cards to the rest of the panels the shatter takes, one each, and a card
 * whose title has no panel fades all three of its pieces (no panel). Returns what breaks that.
 */
function matched(shot: Snapshot) {
  const wrong: string[] = []
  const ids = shot.panels.map((p) => p.id)
  const taken = shot.panels.filter((p) => p.land === 'morph').map((p) => p.id)
  const cards = [...new Set(shot.shards.map((shard) => shard.card))]
  for (const card of cards) {
    const mine = shot.shards.filter((shard) => shard.card === card)
    const top = mine.find((shard) => shard.piece === '0')
    if (!ids.includes(card)) {
      if (mine.some((shard) => shard.panel !== ''))
        wrong.push(
          `card ${card}, not among the panels: a piece flies to ${mine.map((s) => s.panel)}`,
        )
    } else if (top?.panel !== card) wrong.push(`card ${card}: its top piece flies to ${top?.panel}`)
  }
  const flying = shot.shards.map((shard) => shard.panel).filter(Boolean)
  if (flying.length !== new Set(flying).size) wrong.push(`two shards fly to one panel: ${flying}`)
  if (flying.toSorted().join() !== taken.toSorted().join())
    wrong.push(`shards fly to ${flying.toSorted()}, the panels taken are ${taken.toSorted()}`)
  return wrong
}

test('each card’s top shard flies to its own title’s panel, matched by id, and the rest fill the other panels in order', async () => {
  await loadShattered()
  const shot = await snapshot()
  // The recorded titles' second has a small cover, so the fan skips it: the cards are the first,
  // third and fourth titles, and the third card's panel is the fourth.
  const cards = await browser.evaluate<string[]>(
    `[...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id)`,
  )
  const ids = shot.panels.map((p) => p.id)
  assert.deepEqual(
    { matched: matched(shot), places: cards.map((id) => ids.indexOf(id)) },
    { matched: [], places: [0, 2, 3] },
  )
  // The others, card by card, piece by piece: the panels left, in order.
  const rest = ids.filter((id) => !cards.includes(id))
  assert.deepEqual(
    [1, 2].flatMap((piece) =>
      cards.map(
        (card) => shot.shards.find((s) => s.card === card && s.piece === String(piece))?.panel,
      ),
    ),
    rest.slice(0, 6),
  )
})

test('a fan card whose title is not among the nine panels fades its shards where they broke, and the panels left over slam in as without the shatter', async () => {
  // Small covers for the second to ninth titles but the fifth: the fan is the first, the fifth
  // and the tenth, which has no panel.
  const small = new Set([1, 2, 3, 5, 6, 7, 8])
  await browser.forget()
  await browser.rewriteAniList(({ request, status, body }) => {
    if (status !== 200 || !request.query.includes('TRENDING_DESC') || !body.data.trending)
      return null
    const media = body.data.trending.media.map((one: Media, i: number) =>
      small.has(i)
        ? {
            ...one,
            coverImage: {
              ...one.coverImage,
              extraLarge: one.coverImage.extraLarge.replace('/cover/large/', '/cover/medium/'),
            },
          }
        : one,
    )
    return { status, body: { data: { ...body.data, trending: { media } } } }
  })
  let shot: Snapshot
  let gone: Shard[]
  let left: string[]
  try {
    await loadShattered()
    shot = await snapshot()
    const { crack, out } = TIMING.wide
    await scrollTo(crack + out / 2)
    const after = await snapshot()
    gone = after.shards.filter((shard) => shard.panel === '' && shard.shown)
    // The three panels no shard takes are the slam's: they land as they show.
    left = shot.panels.filter((p) => p.land === 'wait').map((p) => p.id)
    await scrollTo(await gridEnd())
    assert.ok(await browser.waitFor(`!document.querySelector('[data-land="go"]')`, 5_000))
  } finally {
    await browser.rewriteAniList(null)
  }
  const landed = (await snapshot()).panels
    .filter((p) => left.includes(p.id))
    .map((p) => `${p.land} ${p.opacity}`)
  await browser.forget()
  const cards = [...new Set(shot.shards.map((shard) => shard.card))]
  const lost = cards.filter((card) => !shot.panels.some((p) => p.id === card))
  assert.deepEqual(
    {
      matched: matched(shot),
      lost: lost.length,
      fading: shot.shards.filter((shard) => lost.includes(shard.card)).map((shard) => shard.panel),
      gone,
      left: left.length,
      landed,
    },
    {
      matched: [],
      lost: 1,
      fading: ['', '', ''],
      gone: [],
      left: 3,
      landed: ['done 1', 'done 1', 'done 1'],
    },
  )
})

test('a refresh that brings new cards while the panels show mid-shatter plans it again: the new cards’ shards follow the titles, and every panel still lands', async () => {
  // As refresh.e2e.ts stages it: an hour later the saved trending is out of date, and the refresh,
  // held 3 s, brings it with its first two titles moved to the end. The panels on screen hold
  // their order (useSteadyList), and the fan, scrolled away, takes the new first three big covers.
  await loadShattered()
  await sleep(1_500) // the saved copy updates within a second of the page's last change
  await browser.evaluate(`(() => {
    const cache = JSON.parse(localStorage.getItem('anibeam:cache'))
    for (const query of cache.clientState.queries) query.state.dataUpdatedAt -= 60 * 60 * 1000
    localStorage.setItem('anibeam:cache', JSON.stringify(cache))
    return true
  })()`)
  await browser.rewriteAniList(({ request, status, body }) => {
    if (status !== 200 || !request.query.includes('TRENDING_DESC')) return null
    const list = body.data.trending ? 'trending' : 'Page'
    const media = body.data[list].media
    return {
      status,
      body: {
        data: { ...body.data, [list]: { media: [...media.slice(2), ...media.slice(0, 2)] } },
      },
    }
  })
  await browser.holdAniList(3_000)
  let before: string[]
  let shot: Snapshot
  try {
    await browser.load()
    assert.ok(await browser.titlesShown())
    assert.ok(await browser.waitFor(started, 15_000), 'the shatter never started')
    before = await browser.evaluate<string[]>(
      `[...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id)`,
    )
    // The first row of panels in view, the fan out of it.
    await scrollTo(
      await browser.evaluate<number>(`${GRID}.getBoundingClientRect().top + scrollY - 300`),
    )
    assert.ok(
      await browser.waitFor(
        `[...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id).join() !== ${JSON.stringify(before.join())}`,
        15_000,
      ),
      'the fan never changed',
    )
    await frames()
    shot = await snapshot()
  } finally {
    await browser.holdAniList(0)
    await browser.rewriteAniList(null)
  }
  const fan = await browser.evaluate<string[]>(
    `[...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id)`,
  )
  const found = await landings()
  const back = (await scrollTo(0), await snapshot())
  await browser.forget()
  assert.deepEqual(
    {
      cards: [...new Set(shot.shards.map((shard) => shard.card))],
      matched: matched(shot),
      landed: found.length,
      back: back.cards,
    },
    {
      cards: fan,
      matched: [],
      landed: back.panels.filter((p) => p.land === 'morph').length,
      back: fan.map(() => '1'),
    },
  )
})

test('from 900px the shard landing in panel 1 turns from the card’s poster into the title’s wide banner; on a phone it stays the poster', async () => {
  const seen: Record<string, unknown> = {}
  for (const [name, screen] of Object.entries({ '1440px': DESKTOP, '390px phone': PHONE })) {
    await loadShattered(screen)
    const first = (await snapshot()).panels[0].id
    const found = (await landings()).find((one) => one.id === first)
    assert.ok(found, `${name}: panel 1 never landed`)
    await scrollTo(found.before.s)
    seen[name] = await browser.evaluate(`(() => {
      const panel = ${GRID}.firstElementChild.querySelector('img')
      const shard = document.querySelector('.ab-shatter [data-panel="${first}"]')
      const card = document.querySelector('.ab-intro-cover[data-id="' + shard.dataset.card + '"] img')
      const turned = shard.querySelector('[data-dst]')
      const kind = (src) => (/\\/banner\\//.test(src) ? 'banner' : /\\/cover\\//.test(src) ? 'poster' : src)
      return {
        panel: kind(panel.currentSrc),
        card: shard.dataset.card === '${first}' && kind(card.currentSrc),
        turnsInto: turned ? kind(turned.querySelector('img').src) + (turned.querySelector('img').src === panel.currentSrc ? ', the panel’s own' : '') : 'nothing',
        turned: turned ? Number(turned.style.opacity) >= 0.95 : null,
      }
    })()`)
  }
  assert.deepEqual(seen, {
    '1440px': {
      panel: 'banner',
      card: 'poster',
      turnsInto: 'banner, the panel’s own',
      turned: true,
    },
    '390px phone': { panel: 'poster', card: 'poster', turnsInto: 'nothing', turned: null },
  })
})

test('the covers the shards turn into load only once the page scrolls, and a panel whose cover hasn’t come never shows short of where it lands before its shard has waited for it', async () => {
  // Where panels 5 to 9 land, and first show, measured with their covers in. Then their covers
  // held unanswered (panel 4's is the third card's own, which the fan loads), with Chrome's cache
  // skipped, or they would come from it.
  await loadShattered()
  const found = await landings()
  const landing = new Map(found.map(({ id, at }) => [id, at.s]))
  const shows = new Map(found.map(({ id, shows }) => [id, shows]))
  const { trending } = JSON.parse(
    readFileSync(new URL('./anilist/first-visit.json', import.meta.url), 'utf8'),
  ).body.data
  const late: string[] = trending.media.slice(4, 9).map((one: Media) => String(one.id))
  const held: string[] = trending.media.slice(4, 9).map((one: Media) => one.coverImage.extraLarge)
  // And the first row's panel no card owns, whose cover isn't held but comes cold, Chrome's
  // cache skipped: it too never shows short of where it lands before its shard has waited.
  const cold = await browser.evaluate<string>(`(() => {
    const cards = [...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id)
    const panels = [...${GRID}.children]
    const bottom = panels[0].offsetTop + panels[0].offsetHeight
    return panels.filter((li) => li.offsetTop < bottom && !cards.includes(li.dataset.id)).at(-1).dataset.id
  })()`)
  const watched = [...late, cold]
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  await browser.holdRequests(
    new RegExp(`^(${held.map((url) => url.replace(/[.?/]/g, '\\$&')).join('|')})$`),
  )
  let top: boolean
  const empty: string[] = []
  // When the page first reached where each held panel shows, by the page's clock.
  const reached = new Map<string, number>()
  try {
    await loadShattered(DESKTOP, false)
    // At the top, no shard has asked for the cover it turns into.
    top = await browser.evaluate<boolean>(
      `[...document.querySelectorAll('.ab-shatter [data-dst] img')].every((img) => !img.getAttribute('src'))`,
    )
    const last = Math.max(...watched.map((id) => landing.get(id)!)) - 3
    for (let y = 0; y <= last; y += 47) {
      await scrollTo(y)
      const { now, shown } = await browser.evaluate<{ now: number; shown: string[] }>(`({
        now: performance.now(),
        shown: ${JSON.stringify(watched)}.filter((id) => { const li = ${GRID}.querySelector('[data-id="' + id + '"]'); return Number(getComputedStyle(li).opacity) > 0 && !li.querySelector('img').complete }),
      })`)
      for (const id of watched) if (y >= shows.get(id)! && !reached.has(id)) reached.set(id, now)
      // Short of where it lands, a panel whose cover hasn't come shows only once its shard has
      // waited about a second (see the check of a cover that never comes): here, half a second
      // after the page first came to where it shows at the least. Past where it lands, it lands
      // whatever its cover.
      for (const id of shown)
        if (y < landing.get(id)! && !(now - (reached.get(id) ?? now) >= 500))
          empty.push(
            `${y}px: panel ${id}, ${Math.round(now - (reached.get(id) ?? now))} ms after the page came to where it shows`,
          )
    }
  } finally {
    await browser.holdRequests(null)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  // Their covers in, each lands, whole, as the page scrolls to it.
  await scrollTo(await gridEnd())
  const landed = await browser.waitFor(
    `[...${GRID}.children].every((li) => li.dataset.land !== 'morph' || (getComputedStyle(li).opacity === '1' && getComputedStyle(li).transform === 'none'))`,
    20_000,
  )
  assert.deepEqual(
    { top, empty, landed, reached: watched.filter((id) => reached.has(id)) },
    { top: true, empty: [], landed: true, reached: watched },
  )
})

test('the shatter hears the scroll passively, past the panels does no work, no listener and no frame, and scrolled back picks up again', async () => {
  await loadShattered()
  await scrollTo(Math.round((await gridEnd()) / 3))
  const live = await work()
  // Past every landing: the scroll's listener goes, and scrolling there asks for no frame.
  const bottom = await browser.evaluate<number>(
    'document.documentElement.scrollHeight - innerHeight',
  )
  await scrollTo(bottom)
  await browser.waitFor(
    `window.__shatterWork.listeners.size === 0 || [...window.__shatterWork.listeners.values()].every((list) => list.size === 0)`,
    3_000,
  )
  const past = await work()
  for (const y of [bottom - 120, bottom - 40, bottom]) await scrollTo(y)
  const still = await work()
  // Back up: listening again, and drawing, the same as before.
  const shown = await (async () => (
    await scrollTo(Math.round((await gridEnd()) / 3)),
    snapshot()
  ))()
  // and a scroll there asks for a frame again.
  const listening = await work()
  await scrollTo(Math.round((await gridEnd()) / 3) + 10)
  const back = await work()
  assert.deepEqual(
    {
      live: live.listeners.includes('window: scroll scrolled passive'),
      // Past the panels it still hears motion and contrast themes change, and nothing else.
      past: past.listeners.map((listener) => listener.replace(/ \w*$/, '')),
      watching: past.observers > 0,
      frames: still.frames - past.frames,
      back: listening.listeners,
      drawing: back.frames > listening.frames && shown.shards.some((shard) => shard.shown),
    },
    {
      live: true,
      past: ['MediaQueryList: change', 'MediaQueryList: change'],
      watching: true,
      frames: 0,
      back: live.listeners,
      drawing: true,
    },
  )
})

test('a title’s card stops its work, and closed it picks up where the page is; My List or a search ends it, and coming back home starts it again', async () => {
  await loadShattered()
  await scrollTo(Math.round((await gridEnd()) / 3))
  const before = await snapshot()
  // A title's card, opened from the decade strip, out of view, so focus returns there as it
  // closes, not to a panel the shatter holds (which ends it, as another check sees).
  await browser.evaluate(
    `document.querySelector('.ab-strip-row .ab-strip-panel[href]').click(); true`,
  )
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`))
  await frames()
  const covered = await work()
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5_000))
  await frames()
  const closed = { work: await work(), shot: await snapshot() }
  // My List, from the header: the intro goes, and so does the shatter, all of it.
  await browser.evaluate(`document.querySelector('.ab-top a[href="/list"]').click(); true`)
  assert.ok(await browser.waitFor(`document.getElementById('ab-list')`))
  await frames()
  const onList = {
    work: await work(),
    layer: await browser.evaluate('Boolean(document.querySelector(".ab-shatter"))'),
  }
  // Back home, at its top: it starts again, on the new panels.
  await browser.evaluate(`document.querySelector('.ab-logo').click(); true`)
  const home = await browser.waitFor(started, 15_000)
  // At the top, no panel in view nor landed: a search from here leaves every panel unseen, so
  // clearing it must start the shatter again.
  await scrollTo(0)
  const fresh = await browser.evaluate<string[]>(
    `[...${GRID}.children].map((li) => li.dataset.land)`,
  )
  // A search takes the intro's place: it ends, and hands every panel back to the slam.
  await browser.search('frieren')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`, 10_000),
  )
  await frames()
  const searching = {
    work: await work(),
    layer: await browser.evaluate('Boolean(document.querySelector(".ab-shatter"))'),
    taken: await browser.evaluate('document.querySelectorAll(\'[data-land="morph"]\').length'),
  }
  // The search cleared, the intro is back, and the shatter runs again, every panel its own: none
  // showed meanwhile (the search's results, at the top, keep trending below the screen's foot).
  await browser.search('')
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-intro .ab-intro-cover') && !document.querySelector('.ab-results')`,
      10_000,
    ),
    'the intro never came back',
  )
  const again = await browser.waitFor(started, 15_000)
  const cleared = await browser.evaluate<{ layer: boolean; taken: number; landed: number }>(`({
    layer: Boolean(document.querySelector('.ab-shatter')),
    taken: document.querySelectorAll('[data-land="morph"]').length,
    landed: [...${GRID}.children].filter((li) => li.dataset.land === 'go' || li.dataset.land === 'done').length,
  })`)
  const none = { listeners: [], observers: 0 }
  assert.deepEqual(
    {
      covered: { listeners: covered.listeners, observers: covered.observers },
      closed: { listening: closed.work.listeners.length > 0, shot: closed.shot },
      onList: {
        listeners: onList.work.listeners,
        observers: onList.work.observers,
        layer: onList.layer,
      },
      home,
      fresh,
      searching: {
        listeners: searching.work.listeners,
        observers: searching.work.observers,
        layer: searching.layer,
        taken: searching.taken,
      },
      cleared: { again, ...cleared },
    },
    {
      covered: none,
      closed: { listening: true, shot: before },
      onList: { ...none, layer: false },
      home: true,
      fresh: fresh.map(() => 'morph'),
      searching: { ...none, layer: false, taken: 0 },
      cleared: { again: true, layer: true, taken: fresh.length, landed: 0 },
    },
  )
})

test('a visitor who has seen a panel land before the shatter’s file comes keeps the page as it is', async () => {
  // The file held, the visitor scrolls to the panels, which slam in; then it comes.
  await browser.holdRequests(FILE)
  let landed: string[]
  try {
    await browser.load()
    assert.ok(await browser.titlesShown())
    await browser.evaluate(`${GRID}.scrollIntoView(); true`)
    assert.ok(await browser.waitFor(`${GRID}.firstElementChild.dataset.land === 'done'`, 5_000))
    landed = await browser.evaluate<string[]>(`[...${GRID}.children].map((li) => li.dataset.land)`)
  } finally {
    await browser.holdRequests(null)
  }
  assert.ok(
    await browser.waitFor(
      `[...document.scripts].length >= 0 && performance.getEntriesByType('resource').some((entry) => ${FILE}.test(new URL(entry.name).pathname))`,
      10_000,
    ),
    'the file never came',
  )
  // Proof it has started: it asks about contrast themes as it does.
  assert.ok(
    await browser.waitFor('window.__shatterWork.queries > 0', 10_000),
    'the shatter never started',
  )
  await frames()
  await scrollTo(0)
  const now = await browser.evaluate(`({
    shards: document.querySelectorAll('.ab-shatter [data-card]').length,
    taken: document.querySelectorAll('[data-land="morph"]').length,
    cards: [...document.querySelectorAll('.ab-intro-cover')].map((card) => getComputedStyle(card).opacity),
  })`)
  assert.ok(
    landed.some((land) => land !== 'wait'),
    `no panel landed: ${landed}`,
  )
  assert.deepEqual(now, { shards: 0, taken: 0, cards: ['1', '1', '1'] })
})

test('the burst stays in the fan’s own box, and it and the shards keep off the intro’s words and buttons and the section heading’s words while they fly', async () => {
  const wrong: string[] = []
  for (const [name, screen] of Object.entries({
    '1440px': DESKTOP,
    // From 1100px the intro's buttons sit in one row, reaching under the fan's column, where the
    // shards drop: at 1100px, where that column is narrowest, they pass closest.
    '1100px': { width: 1100, height: 800 },
    '900px': { width: 900, height: 900 },
    '390px phone': PHONE,
  })) {
    await loadShattered(screen)
    const last = await gridEnd()
    // Finely while the cards crack and the shards fly out, the closest they pass.
    const { crack, out } = TIMING[innerWidthOf(screen) <= 820 ? 'phone' : 'wide']
    for (let y = 1; y <= last; y += y < crack + out ? 4 : 23) {
      await scrollTo(y)
      // Each shard's piece and its shadow, and the burst's star by its fourteen tips, as Chrome
      // draws them, against each line of words and each button in view, edges and all.
      wrong.push(
        ...(
          await browser.evaluate<string[]>(`(() => {
          const lines = [...document.querySelectorAll('.ab-intro-kicker, .ab-intro-title > span, .ab-intro-lede')].map((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect() })
          const heading = document.getElementById('ab-trending')
          const r = document.createRange()
          r.selectNodeContents(heading)
          r.setEndBefore(heading.lastElementChild)
          lines.push(r.getBoundingClientRect())
          const buttons = [...document.querySelectorAll('.ab-intro-actions .ab-btn')].filter((b) => getComputedStyle(b).visibility !== 'hidden' && b.getClientRects().length).map((b) => b.getBoundingClientRect())
          const words = [...lines, ...buttons].filter((w) => w.width && w.height)
          const art = document.querySelector('.ab-intro-art').getBoundingClientRect()
          // On a phone only the burst keeps to its box (the shards fly out above the headline, as
          // another check sees).
          const phone = innerWidth <= 820
          const tips = Array.from({ length: 14 }, (_, i) => { const a = (Math.PI * 2 * i) / 14 - Math.PI / 2; return [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)] })
          const pad = 0.06
          const hits = []
          for (const flyer of document.querySelectorAll('.ab-shatter > [data-card], .ab-shatter > [data-burst]')) {
            if (flyer.style.visibility !== 'visible' || Number(getComputedStyle(flyer).opacity) < 0.05) continue
            const burst = flyer.matches('[data-burst]')
            const shapes = burst ? [window.__outline(flyer, tips)] : [window.__piece(flyer), window.__shadow(flyer)]
            const what = burst ? 'the burst' : 'shard of ' + flyer.dataset.card
            if (burst)
              for (const [x, y] of shapes[0])
                if (!(x > art.left - pad * art.width && x < art.right + pad * art.width && y > art.top - pad * art.height && y < art.bottom + pad * art.height))
                  hits.push('the burst outside the fan at (' + Math.round(x) + ', ' + Math.round(y) + ')')
            if (phone && !burst) continue
            shapes.forEach((shape, i) => {
              for (const w of words) if (window.__crosses(shape, w)) hits.push(what + (i ? '’s shadow' : '') + ' over words or a button at (' + Math.round(w.left) + ', ' + Math.round(w.top) + ')')
            })
          }
          return hits
        })()`)
        ).map((hit) => `${name}, ${y}px: ${hit}`),
      )
    }
  }
  assert.deepEqual([...new Set(wrong)].slice(0, 12), [])
})

test('a returning visit that starts at a title’s address loads the shatter paused under the card, and starts it as the card closes', async () => {
  // A first visit saves trending, so the page under the card has its titles at once.
  await loadShattered()
  // Its file held until the card shows, so it starts under it.
  await browser.holdRequests(FILE)
  try {
    await browser.load({ ...DESKTOP, url: new URL(`/anime/${TITLES[0]}`, BASE_URL).href })
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`))
  } finally {
    await browser.holdRequests(null)
  }
  assert.ok(
    await browser.waitFor(
      `performance.getEntriesByType('resource').some((entry) => ${FILE}.test(new URL(entry.name).pathname))`,
      15_000,
    ),
    'the shatter’s file never loaded',
  )
  // Proof it has started: it asks about contrast themes as it does.
  assert.ok(
    await browser.waitFor('window.__shatterWork.queries > 0', 10_000),
    'the shatter never started',
  )
  await frames()
  const covered = {
    ...(await work()),
    layer: await browser.evaluate('Boolean(document.querySelector(".ab-shatter"))'),
  }
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5_000))
  const closed = await browser.waitFor(started, 15_000)
  assert.deepEqual(
    {
      covered: { listeners: covered.listeners, observers: covered.observers, layer: covered.layer },
      closed,
    },
    { covered: { listeners: [], observers: 0, layer: false }, closed: true },
  )
})

test('with AniList’s covers out of reach, no shard holds a broken or empty picture: each shows its title’s color, as the cards and panels do', async () => {
  await browser.send('Network.enable')
  await browser.send('Network.setBlockedURLs', { urls: ['*s4.anilist.co*'] })
  let pictures: { broken: number; empty: number; shown: number }
  try {
    await loadShattered()
    await scrollTo(Math.round((await gridEnd()) / 3))
    pictures = await browser.evaluate(`(() => {
      const imgs = [...document.querySelectorAll('.ab-shatter img')]
      return {
        broken: imgs.filter((img) => img.complete && img.getAttribute('src') && img.naturalWidth === 0 && img.checkVisibility({ visibilityProperty: true })).length,
        empty: imgs.filter((img) => !img.getAttribute('src') && !img.dataset.src).length,
        shown: document.querySelectorAll('.ab-shatter [data-card][style*="visibility: visible"]').length,
      }
    })()`)
  } finally {
    await browser.send('Network.setBlockedURLs', { urls: [] })
  }
  assert.ok(pictures.shown > 0, 'no shard showed')
  assert.deepEqual({ broken: pictures.broken, empty: pictures.empty }, { broken: 0, empty: 0 })
})

test('a picture that fails after the shatter has planned hides, and its shard shows its title’s color, as a cover that fails does', async () => {
  // The covers held as the page loads, so the shatter plans with their pictures; then the
  // connection drops and they are let go, so they fail, the shards' copies with them.
  const covers = /^https:\/\/s4\.anilist\.co\//
  const online = { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }
  await browser.send('Network.enable')
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  await browser.holdRequests(covers)
  let pictures: { failed: number; shown: number }
  try {
    await loadShattered(DESKTOP, false)
    await scrollTo(Math.round((await gridEnd()) * 0.6))
    await browser.send('Network.emulateNetworkConditions', { ...online, offline: true })
    await browser.holdRequests(null)
    assert.ok(
      await browser.waitFor(
        `[...document.querySelectorAll('.ab-shatter img')].some((img) => img.complete && img.naturalWidth === 0)`,
        10_000,
      ),
      'no picture in a shard failed',
    )
    await frames()
    pictures = await browser.evaluate(`(() => {
      const failed = [...document.querySelectorAll('.ab-shatter img')].filter((img) => img.complete && img.getAttribute('src') && img.naturalWidth === 0)
      return { failed: failed.length, shown: failed.filter((img) => img.checkVisibility({ visibilityProperty: true })).length }
    })()`)
  } finally {
    await browser.holdRequests(null)
    await browser.send('Network.emulateNetworkConditions', online)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  assert.ok(pictures.failed > 0, 'no picture failed')
  assert.equal(pictures.shown, 0, 'failed pictures showing Chrome’s broken-image icon')
})

test('a shard never crosses a panel that has landed, and wider than a phone each panel in the first row takes a swooping shard', async () => {
  const wrong: string[] = []
  // Wider than a phone, each width's first row, the panels its swooping shards fly to, and the
  // scrolls at which the first row's panels land, which are one.
  const rows: Record<string, { first: string[]; swooping: string[]; lands: number[] }> = {}
  for (const [name, screen] of Object.entries({
    '1440px': DESKTOP,
    '900px': { width: 900, height: 900 },
    '860px': { width: 860, height: 900 },
    'a phone held sideways': { width: 844, height: 390, phone: true },
    '390px phone': PHONE,
  })) {
    await loadShattered(screen)
    const row = await browser.evaluate<{
      phone: boolean
      first: string[]
      swooping: string[]
    }>(`(() => {
      const panels = [...${GRID}.children]
      const bottom = panels[0].offsetTop + panels[0].offsetHeight
      return {
        phone: matchMedia('(max-width: 820px)').matches,
        first: panels.filter((li) => li.offsetTop < bottom).map((li) => li.dataset.id).sort(),
        swooping: [...document.querySelectorAll('.ab-shatter [data-path="swoop"]')].map((shard) => shard.dataset.panel).sort(),
      }
    })()`)
    // Where each panel of the first row first shows whole, 13px at a time, then pixel by pixel.
    const coarse = new Map<string, number>()
    const last = await gridEnd()
    for (let y = 0; y <= last; y += 13) {
      await scrollTo(y)
      if (!row.phone)
        for (const p of (await snapshot()).panels)
          if (row.first.includes(p.id) && whole(p) && !coarse.has(p.id)) coarse.set(p.id, y)
      wrong.push(
        ...(
          await browser.evaluate<string[]>(`(() => {
          const landed = [...${GRID}.children].filter((li) => getComputedStyle(li).opacity === '1' && getComputedStyle(li).transform === 'none')
          const hits = []
          for (const shard of document.querySelectorAll('.ab-shatter [data-card]')) {
            if (shard.style.visibility !== 'visible' || Number(getComputedStyle(shard).opacity) < 0.02) continue
            const piece = window.__piece(shard)
            for (const li of landed) {
              if (li.dataset.id === shard.dataset.panel) continue
              const r = li.getBoundingClientRect()
              if (window.__crosses(piece, { left: r.left + 2, top: r.top + 2, right: r.right - 2, bottom: r.bottom - 2 }))
                hits.push('the shard for ' + shard.dataset.panel + ' over landed panel ' + li.dataset.id)
            }
          }
          return hits
        })()`)
        ).map((hit) => `${name}, ${y}px: ${hit}`),
      )
    }
    if (row.phone) continue
    const lands: number[] = []
    for (const [id, y] of coarse)
      for (let at = Math.max(0, y - 12); at <= y; at++) {
        await scrollTo(at)
        if (whole((await snapshot()).panels.find((p) => p.id === id))) {
          lands.push(at)
          break
        }
      }
    rows[name] = { first: row.first, swooping: row.swooping, lands: [...new Set(lands)] }
  }
  assert.deepEqual(
    {
      over: [...new Set(wrong)].slice(0, 12),
      rows: Object.fromEntries(
        Object.entries(rows).map(([name, row]) => [
          name,
          { swooping: row.swooping, landing: row.lands.length },
        ]),
      ),
    },
    {
      over: [],
      rows: Object.fromEntries(
        Object.entries(rows).map(([name, row]) => [name, { swooping: row.first, landing: 1 }]),
      ),
    },
  )
  assert.deepEqual(
    { widths: Object.keys(rows), first: rows['1440px']?.first.length },
    { widths: ['1440px', '900px', '860px', 'a phone held sideways'], first: 3 },
  )
})

/** The panels that show whole now, by id. */
const wholeNow = async () => (await snapshot()).panels.filter(whole).map((p) => p.id)

test('a panel that has landed stays landed as the shatter plans again: a refresh that leaves every card without a panel, or the window resized, takes none of them back', async () => {
  // An hour later trending is out of date; the refresh, held until let go, starts at the tenth title, so the
  // fan, scrolled away, takes three cards whose titles have no panel, while the panels in view hold
  // their order (useSteadyList). Every shard then fades, and every panel is the slam's again.
  await loadShattered()
  await sleep(1_500) // the saved copy updates within a second of the page's last change
  await browser.evaluate(`(() => {
    const cache = JSON.parse(localStorage.getItem('anibeam:cache'))
    for (const query of cache.clientState.queries) query.state.dataUpdatedAt -= 60 * 60 * 1000
    localStorage.setItem('anibeam:cache', JSON.stringify(cache))
    return true
  })()`)
  await browser.rewriteAniList(({ request, status, body }) => {
    if (status !== 200 || !request.query.includes('TRENDING_DESC')) return null
    const list = body.data.trending ? 'trending' : 'Page'
    const media = body.data[list].media
    return {
      status,
      body: {
        data: { ...body.data, [list]: { media: [...media.slice(9), ...media.slice(0, 9)] } },
      },
    }
  })
  await browser.holdAniList(120_000)
  let refresh: { before: string[]; after: string[]; slams: number }
  try {
    await browser.load()
    assert.ok(await browser.titlesShown())
    assert.ok(await browser.waitFor(started, 15_000), 'the shatter never started')
    const cards = await browser.evaluate<string>(
      `[...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id).join()`,
    )
    // The first row landed, the fan out of view.
    const first = (await landings()).map(({ at }) => at.s).sort((a, b) => a - b)[0]
    const fan = await browser.evaluate<number>(
      `document.querySelector('.ab-intro-art').getBoundingClientRect().bottom + scrollY`,
    )
    await scrollTo(Math.max(first + 40, Math.ceil(fan) + 10))
    const before = await wholeNow()
    await browser.evaluate(
      `window.__slammed = []; addEventListener('animationstart', (event) => { if (event.animationName === 'ab-panel-slam') window.__slammed.push(event.target.dataset.id) }, true); true`,
    )
    await browser.holdAniList(0)
    assert.ok(
      await browser.waitFor(
        `[...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id).join() !== ${JSON.stringify(cards)}`,
        15_000,
      ),
      'the fan never changed',
    )
    // Planned again for the new fan, every shard its card's; then a slam, had one started, would
    // have begun within two frames of its panel being handed back.
    assert.ok(
      await browser.waitFor(
        `(() => { const fan = [...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id); return [...document.querySelectorAll('.ab-shatter [data-card]')].every((shard) => fan.includes(shard.dataset.card)) })()`,
        5_000,
      ),
      'the shatter never planned for the new fan',
    )
    await frames()
    await frames()
    refresh = {
      before,
      after: await wholeNow(),
      slams: (await browser.evaluate<string[]>('window.__slammed')).filter((id) =>
        before.includes(id),
      ).length,
    }
  } finally {
    await browser.holdAniList(0)
    await browser.rewriteAniList(null)
  }
  await browser.forget()
  // And resized: on a short laptop's screen the first row lands later, past where the page is
  // (where it lands then, laid out anew, another check sees).
  await loadShattered()
  const landedAt = new Map((await landings()).map(({ id, at }) => [id, at.s]))
  const first = Math.min(...landedAt.values())
  await scrollTo(first + 20)
  const sized = { before: await wholeNow() }
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1366,
    height: 600,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await browser.evaluate(
    'new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))), 300))',
  )
  const resized = { ...sized, after: await wholeNow() }
  assert.ok(
    refresh.before.length >= 3 && sized.before.length >= 3,
    'too few panels landed to watch',
  )
  assert.deepEqual(
    {
      refresh: {
        lost: refresh.before.filter((id) => !refresh.after.includes(id)),
        slams: refresh.slams,
      },
      resized: { lost: resized.before.filter((id) => !resized.after.includes(id)) },
    },
    {
      refresh: { lost: [], slams: 0 },
      resized: { lost: [] },
    },
  )
})

test('a panel landed before the window lays the page out anew lands on its new path: from 1440px to a tablet held upright, it shows whole only where its shard reaches it, or where the page was', async () => {
  await loadShattered()
  const landedAt = new Map((await landings()).map(({ id, at }) => [id, at.s]))
  const first = Math.min(...landedAt.values())
  await scrollTo(first + 20)
  const before = await wholeNow()
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 834,
    height: 1112,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await frames()
  await frames()
  // Where the page is in the new layout: kept landed from there down (see the check above).
  const now = await browser.evaluate<number>('Math.round(scrollY)')
  // Scrolling down to there, pixel by pixel, from short of where each landed before: a panel
  // turns whole only as its shard reaches its middle, or at where the page was.
  const wrong: string[] = []
  for (const id of before) {
    let last: Snapshot | null = null
    let steps = 0
    for (let y = Math.max(0, landedAt.get(id)! - 30); y <= now; y++, steps++) {
      await scrollTo(y)
      const shot = await snapshot()
      const panel = shot.panels.find((p) => p.id === id)!
      const was = last?.panels.find((p) => p.id === id)
      if (last && whole(panel) && !whole(was) && y !== now) {
        const shard = last.shards.find((one) => one.panel === id)
        const [x, top, w, h] = panel.box
        const off = shard?.shown
          ? Math.max(Math.abs(shard.x - (x + w / 2)), Math.abs(shard.y - (top + h / 2)))
          : NaN
        if (!(off <= 3))
          wrong.push(
            `panel ${id} whole at ${y}px, its shard a pixel before ${shard?.shown ? `${Math.round(off)}px off its middle` : 'not shown'}`,
          )
      }
      last = shot
    }
    if (steps < 20) wrong.push(`panel ${id}: only ${steps} scrolls watched, the page at ${now}px`)
  }
  assert.ok(before.length >= 3, 'too few panels landed to watch')
  assert.deepEqual(wrong, [])
})

test('a cover that never comes holds its shard about a second at most, and not at all past its panel’s landing point: the panel lands on its title’s color, as a cover still loading shows', async () => {
  // Where panels 5 to 9 land, measured with their covers in.
  await loadShattered()
  const landing = new Map((await landings()).map(({ id, at }) => [id, at.s]))
  const { trending } = JSON.parse(
    readFileSync(new URL('./anilist/first-visit.json', import.meta.url), 'utf8'),
  ).body.data
  const late: Media[] = trending.media.slice(4, 9)
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  await browser.holdRequests(
    new RegExp(
      `^(${late.map(({ coverImage }) => coverImage.extraLarge.replace(/[.?/]/g, '\\$&')).join('|')})$`,
    ),
  )
  const fifth = String(late[0].id)
  const state = (id: string) =>
    browser.evaluate<{ opacity: string; whole: boolean; cover: boolean; color: boolean }>(`(() => {
      const li = ${GRID}.querySelector('[data-id="${id}"]')
      const link = li.querySelector('.ab-link')
      const shade = document.body.appendChild(document.createElement('i'))
      shade.style.color = 'color-mix(in oklab, ' + getComputedStyle(link).getPropertyValue('--anime-accent') + ' 33%, var(--ink))'
      const color = getComputedStyle(link).backgroundColor === getComputedStyle(shade).color
      shade.remove()
      return { opacity: getComputedStyle(li).opacity, whole: getComputedStyle(li).opacity === '1' && getComputedStyle(li).transform === 'none', cover: li.querySelector('img').complete, color }
    })()`)
  let held: { soon: unknown; waiting: unknown; waited: number; then: unknown; past: unknown[] }
  try {
    await loadShattered(DESKTOP, false)
    // Just short of where the fifth panel lands: its shard waits, the panel unseen.
    await scrollTo(landing.get(fifth)! - 3)
    const since = Date.now()
    await sleep(300)
    const soon = await state(fifth)
    // Its shard waits over it, whole: seen over the panel's middle.
    const waiting = await browser.evaluate(`(() => {
      const shard = document.querySelector('.ab-shatter [data-panel="${fifth}"]')
      const r = ${GRID}.querySelector('[data-id="${fifth}"]').getBoundingClientRect()
      const x = r.left + r.width / 2, y = r.top + r.height / 2
      return { shown: shard.style.visibility === 'visible', opaque: Number(getComputedStyle(shard).opacity) > 0.95, over: window.__crosses(window.__piece(shard), { left: x - 1, right: x + 1, top: y - 1, bottom: y + 1 }) }
    })()`)
    assert.ok(
      await browser.waitFor(
        `getComputedStyle(${GRID}.querySelector('[data-id="${fifth}"]')).opacity === '1'`,
        5_000,
      ),
      'the fifth panel never landed',
    )
    const waited = Date.now() - since
    // Scrolled on to where it lands, it is whole, on its title's color.
    await scrollTo(landing.get(fifth)!)
    const then = await state(fifth)
    // Past every landing point: each lands at once, its cover still not in.
    await scrollTo(await gridEnd())
    const past = await Promise.all(late.slice(1).map(({ id }) => state(String(id))))
    held = { soon, waiting, waited, then, past }
  } finally {
    await browser.holdRequests(null)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  assert.ok(held.waited > 800 && held.waited < 2_500, `the shard waited ${held.waited} ms`)
  assert.deepEqual(
    { soon: held.soon, waiting: held.waiting, then: held.then, past: held.past },
    {
      soon: { opacity: '0', whole: false, cover: false, color: true },
      waiting: { shown: true, opaque: true, over: true },
      then: { opacity: '1', whole: true, cover: false, color: true },
      past: late.slice(1).map(() => ({ opacity: '1', whole: true, cover: false, color: true })),
    },
  )
})

test('planned again while a shard waits for its cover, it waits out the same second, not a new one', async () => {
  // Where the fifth panel lands, measured with its cover in; then its cover held, with Chrome's
  // cache skipped.
  await loadShattered()
  const landing = new Map((await landings()).map(({ id, at }) => [id, at.s]))
  const { trending } = JSON.parse(
    readFileSync(new URL('./anilist/first-visit.json', import.meta.url), 'utf8'),
  ).body.data
  const fifth: Media = trending.media[4]
  const id = String(fifth.id)
  const shard = `document.querySelector('.ab-shatter [data-panel="${id}"]')`
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  await browser.holdRequests(
    new RegExp(`^${fifth.coverImage.extraLarge.replace(/[.?/]/g, '\\$&')}$`),
  )
  let held: { waiting: unknown; replanned: boolean; landed: boolean; waited: number }
  try {
    await loadShattered(DESKTOP, false)
    // Just short of where it lands, its shard waits over it, the panel unseen. Timed by the
    // page's own clock, frame by frame: from the frame that scroll draws, in which the shard
    // begins to wait, to the first in which the panel shows whole.
    await browser.evaluate(`new Promise((resolve) => {
      const li = ${GRID}.querySelector('[data-id="${id}"]')
      scrollTo(0, ${landing.get(id)! - 3})
      requestAnimationFrame(() => {
        window.__waitFrom = performance.now()
        const watch = () => {
          if (getComputedStyle(li).opacity === '1') window.__landedAt = performance.now()
          else requestAnimationFrame(watch)
        }
        requestAnimationFrame(watch)
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
      })
    })`)
    const waiting = await browser.evaluate(
      `({ shard: ${shard}.style.visibility, panel: getComputedStyle(${GRID}.querySelector('[data-id="${id}"]')).opacity })`,
    )
    // Half a second into its wait, the window a pixel shorter: the shatter plans again.
    await sleep(500)
    await browser.evaluate(`${shard}.dataset.old = ''; true`)
    await browser.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 899,
      deviceScaleFactor: 1,
      mobile: false,
    })
    const replanned = await browser.waitFor(`!(${shard}.dataset.old === '')`, 3_000)
    const landed = await browser.waitFor('window.__landedAt', 5_000)
    held = {
      waiting,
      replanned,
      landed,
      waited: Math.round(await browser.evaluate<number>('window.__landedAt - window.__waitFrom')),
    }
  } finally {
    await browser.holdRequests(null)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  assert.deepEqual(
    { waiting: held.waiting, replanned: held.replanned, landed: held.landed },
    { waiting: { shard: 'visible', panel: '0' }, replanned: true, landed: true },
  )
  // A second, the timer's 20 ms past it, and a frame or two.
  assert.ok(
    held.waited > 950 && held.waited < 1_250,
    `the shard waited ${held.waited} ms in all by the page's clock, planned again half a second in`,
  )
})

test('planned again as a shard turns into its panel’s picture, the picture in, it shows that picture on, never its card’s for a frame', async () => {
  // Chrome's cache skipped, so a picture asked for anew comes over the network again.
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  let seen: { complete: boolean; opacity: number } | null
  try {
    await loadShattered()
    const last = await gridEnd()
    let id: string | null = null
    for (let y = 0; y <= last && !id; y += 7) {
      await scrollTo(y)
      id = await browser.evaluate<string | null>(
        `[...document.querySelectorAll('.ab-shatter [data-card]')].find((el) => { const dst = el.querySelector('[data-dst]'); return el.style.visibility === 'visible' && dst && Number(dst.style.opacity) > 0.3 && Number(dst.style.opacity) < 0.95 && dst.querySelector('img').complete && dst.querySelector('img').naturalWidth > 0 })?.dataset.panel ?? null`,
      )
    }
    assert.ok(id, 'no shard seen turning into its panel’s picture')
    // As the new plan's shards go into the layer, the one for that panel as it is first drawn.
    await browser.evaluate(`(() => {
      window.__turned = null
      const layer = document.querySelector('.ab-shatter')
      new MutationObserver((records, observer) => {
        const shard = [...layer.querySelectorAll('[data-panel="${id}"]')].find((el) => records.some((record) => [...record.addedNodes].includes(el)))
        if (!shard) return
        const dst = shard.querySelector('[data-dst]')
        window.__turned = { complete: dst.querySelector('img').complete, opacity: Number(dst.style.opacity) }
        observer.disconnect()
      }).observe(layer, { childList: true })
      return true
    })()`)
    await browser.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 899,
      deviceScaleFactor: 1,
      mobile: false,
    })
    assert.ok(await browser.waitFor('window.__turned', 3_000), 'the shatter never planned again')
    seen = await browser.evaluate('window.__turned')
  } finally {
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  assert.ok(
    seen!.complete && seen!.opacity > 0.25,
    `as first drawn, its panel's picture ${seen!.complete ? 'in' : 'not in'}, shown at ${seen!.opacity}`,
  )
})

/**
 * Scrolls down to where a panel is mid-reveal, seen at least `least` but not whole, and returns its
 * id; the page is left there.
 */
async function midReveal(least: number) {
  const last = await gridEnd()
  for (let y = 0; y <= last; y += 5) {
    await scrollTo(y)
    const id = await browser.evaluate<string | null>(
      `[...${GRID}.children].find((li) => { const r = li.getBoundingClientRect(), o = Number(getComputedStyle(li).opacity); return li.dataset.land === 'morph' && o >= ${least} && o < 1 && r.top > 100 && r.bottom < innerHeight - 10 })?.dataset.id ?? null`,
    )
    if (id) return id
  }
  throw new Error(`no panel mid-reveal, seen at least ${least}`)
}

const ended = `({
  layer: Boolean(document.querySelector('.ab-shatter')),
  panels: [...${GRID}.children].map((li) => li.dataset.land + ' ' + getComputedStyle(li).opacity + ' ' + getComputedStyle(li).transform),
})`

/** Scrolls down to where a panel the shatter holds has landed whole in view, and returns its id. */
async function landedInView() {
  const last = await gridEnd()
  for (let y = 0; y <= last; y += 20) {
    await scrollTo(y)
    const id = await browser.evaluate<string | null>(
      `[...${GRID}.children].find((li) => { const r = li.getBoundingClientRect(); return li.dataset.land === 'morph' && getComputedStyle(li).opacity === '1' && getComputedStyle(li).transform === 'none' && r.top > document.querySelector('.ab-top').getBoundingClientRect().bottom + 10 && r.bottom < innerHeight - 10 })?.dataset.id ?? null`,
    )
    if (id) return id
  }
  throw new Error('no panel landed whole in view')
}

/** A click of the mouse on a panel's middle, which focuses its link as it presses. */
async function clickPanel(id: string) {
  const [cx, cy] = await browser.evaluate<number[]>(
    `(() => { const r = ${GRID}.querySelector('[data-id="${id}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`,
  )
  for (const type of ['mousePressed', 'mouseReleased'])
    await browser.send('Input.dispatchMouseEvent', {
      type,
      x: cx,
      y: cy,
      button: 'left',
      clickCount: 1,
    })
}

test('focus that isn’t Tab’s on a panel the shatter holds not yet whole ends it as Tab does, every panel whole: focus by a script, and focus handed back as a title’s card closes', async () => {
  // A script's focus, as a screen reader's swipe or voice control moves it.
  await loadShattered()
  const first = await midReveal(0.05)
  const y = await browser.evaluate<number>('scrollY')
  await browser.evaluate(`${GRID}.querySelector('[data-id="${first}"] .ab-link').focus(); true`)
  await frames()
  const scripted = {
    ...(await browser.evaluate<Record<string, unknown>>(ended)),
    focus: await browser.evaluate(`document.activeElement.closest('.ab-panel')?.dataset.id`),
    moved: (await browser.evaluate<number>('scrollY')) - y,
  }
  // A title opened from a panel mid-reveal by a click of the mouse, which focuses its link as it
  // presses, and closed: focus goes back to that panel.
  await loadShattered()
  const second = await midReveal(0.5)
  await clickPanel(second)
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`))
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5_000))
  await frames()
  const closed = {
    ...(await browser.evaluate<Record<string, unknown>>(ended)),
    focus: await browser.evaluate(`document.activeElement.closest('.ab-panel')?.dataset.id`),
  }
  const whole = Array(9).fill('done 1 none')
  assert.deepEqual(
    { scripted, closed },
    {
      scripted: { layer: false, panels: whole, focus: first, moved: 0 },
      closed: { layer: false, panels: whole, focus: second },
    },
  )
})

test('a panel landed whole that takes focus, a title opened from it by a click and closed, stays shown for good, and the shatter goes on: back up, the cards form again and break again', async () => {
  await loadShattered()
  const id = await landedInView()
  await clickPanel(id)
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`))
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5_000))
  await frames()
  const look = (shot: Snapshot) => {
    const panel = shot.panels.find((p) => p.id === id)!
    return {
      kept: `${panel.land} ${panel.opacity} ${panel.transform}`,
      others: shot.panels.filter((p) => p.id !== id).every((p) => p.land === 'morph'),
      cards: shot.cards.every((opacity) => opacity === '1'),
      shards: shot.shards.filter((shard) => shard.shown).length > 0,
    }
  }
  const closed = {
    layer: await browser.evaluate<boolean>(`Boolean(document.querySelector('.ab-shatter'))`),
    focus: await browser.evaluate(`document.activeElement.closest('.ab-panel')?.dataset.id`),
    kept: look(await snapshot()).kept,
  }
  // Back up at the top, the cards are whole, the panel still shown; down again, they break.
  await scrollTo(0)
  const top = look(await snapshot())
  await scrollTo(Math.round((await gridEnd()) / 4))
  const again = look(await snapshot())
  // And past where it landed and back, it never fades.
  await scrollTo(await gridEnd())
  await scrollTo(0)
  const back = look(await snapshot())
  assert.deepEqual(
    { closed, top, again, back },
    {
      closed: { layer: true, focus: id, kept: 'done 1 none' },
      top: { kept: 'done 1 none', others: true, cards: true, shards: false },
      again: { kept: 'done 1 none', others: true, cards: false, shards: true },
      back: { kept: 'done 1 none', others: true, cards: true, shards: false },
    },
  )
})

test('a panel no card owns, kept by focus once landed whole, leaves every other panel its own shard, the same piece turning into the same picture', async () => {
  await loadShattered()
  // Each panel's shard: its card, its piece, and the picture it turns into.
  const shards = () =>
    browser.evaluate<Record<string, string>>(
      `Object.fromEntries([...document.querySelectorAll('.ab-shatter [data-card]')].filter((el) => el.dataset.panel).map((el) => { const img = el.querySelector('[data-dst] img'); return [el.dataset.panel, el.dataset.card + ' piece ' + el.dataset.piece + ' ' + (img ? img.getAttribute('src') || img.dataset.src : 'its own picture')] }))`,
    )
  const before = await shards()
  // The first row's last panel no card owns (the third at 1440px).
  const id = await browser.evaluate<string>(`(() => {
    const cards = [...document.querySelectorAll('.ab-intro-cover')].map((card) => card.dataset.id)
    const panels = [...${GRID}.children]
    const bottom = panels[0].offsetTop + panels[0].offsetHeight
    return panels.filter((li) => li.offsetTop < bottom && !cards.includes(li.dataset.id)).at(-1).dataset.id
  })()`)
  // Scrolled to where it shows whole, in view, a click opens its title, and the card is closed.
  const last = await gridEnd()
  let shown = false
  for (let y = 0; y <= last && !shown; y += 20) {
    await scrollTo(y)
    shown = await browser.evaluate<boolean>(
      `(() => { const li = ${GRID}.querySelector('[data-id="${id}"]'), r = li.getBoundingClientRect(); return getComputedStyle(li).opacity === '1' && getComputedStyle(li).transform === 'none' && r.top > document.querySelector('.ab-top').getBoundingClientRect().bottom + 10 && r.bottom < innerHeight - 10 })()`,
    )
  }
  assert.ok(shown, `panel ${id} never showed whole in view`)
  await clickPanel(id)
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`))
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5_000))
  await frames()
  const after = await shards()
  const lands = await browser.evaluate<Record<string, string>>(
    `Object.fromEntries([...${GRID}.children].map((li) => [li.dataset.id, li.dataset.land]))`,
  )
  const others = (map: Record<string, string>) =>
    Object.fromEntries(Object.entries(map).filter(([panel]) => panel !== id))
  assert.ok(before[id], `panel ${id} had no shard to begin with`)
  assert.deepEqual(
    { kept: lands[id], lands: others(lands), shards: others(after), its: after[id] },
    {
      kept: 'done',
      lands: Object.fromEntries(Object.keys(others(lands)).map((panel) => [panel, 'morph'])),
      shards: others(before),
      its: undefined,
    },
  )
})

test('the heading’s sound effect, ドン!, is drawn over a shard flying past it, the heading focused by a click’s jump too', async () => {
  // Hit-tested where a shard crosses it, with the layer let to take the pointer for the test: the
  // topmost thing drawn there must be the sound effect. Then again with the heading focused as a
  // click on the header's Trending link leaves it, which Safari shows as :focus-visible (the
  // heading then a stacking context of its own, see components.css).
  const found: string[] = []
  for (const screen of [DESKTOP, { width: 900, height: 900 }, { width: 860, height: 900 }, PHONE]) {
    await loadShattered(screen)
    const last = await gridEnd()
    for (let y = 0; y <= last && !found.length; y += 9) {
      await scrollTo(y)
      const hit = await browser.evaluate<string[] | null>(`(() => {
        const sfx = document.getElementById('ab-trending').lastElementChild
        const r = sfx.getBoundingClientRect()
        const x = r.left + r.width / 2, cy = r.top + r.height / 2
        if (cy < document.querySelector('.ab-top').getBoundingClientRect().bottom + 4 || cy > innerHeight) return null
        const over = [...document.querySelectorAll('.ab-shatter [data-card]')].find((shard) => shard.style.visibility === 'visible' && window.__crosses(window.__piece(shard), { left: x - 1, right: x + 1, top: cy - 1, bottom: cy + 1 }))
        if (!over) return null
        const layer = document.querySelector('.ab-shatter')
        const heading = document.getElementById('ab-trending')
        layer.style.pointerEvents = 'auto'
        const top = document.elementFromPoint(x, cy)
        heading.dataset.jump = 'pointer'
        heading.focus({ preventScroll: true, focusVisible: true })
        const shown = heading.matches(':focus-visible')
        const focused = document.elementFromPoint(x, cy)
        heading.blur()
        delete heading.dataset.jump
        layer.style.pointerEvents = 'none'
        const what = (el) => (sfx.contains(el) ? 'the sound effect' : 'a shard')
        return [what(top), shown ? what(focused) + ', the heading focused' : 'the heading not :focus-visible']
      })()`)
      if (hit) found.push(...hit)
    }
    if (found.length) break
  }
  assert.deepEqual(found, ['the sound effect', 'the sound effect, the heading focused'])
})

test('an error inside the shatter leaves the page as it is without it: every panel whole, the error reported', async () => {
  // The shatter's file held while the page loads, then a fault planted in what it shows panels by
  // (setting its custom properties), and the file let go.
  await browser.holdRequests(FILE)
  try {
    await browser.load()
    assert.ok(await browser.titlesShown())
    await browser.evaluate(`(() => {
      const set = CSSStyleDeclaration.prototype.setProperty
      CSSStyleDeclaration.prototype.setProperty = function (name, ...rest) {
        if (String(name).startsWith('--shatter-')) throw new Error('planted: drawing fails')
        return set.call(this, name, ...rest)
      }
      return true
    })()`)
  } finally {
    await browser.holdRequests(null)
  }
  const reported = await browser.waitFor(
    `performance.getEntriesByType('resource').some((entry) => ${FILE}.test(new URL(entry.name).pathname))`,
    15_000,
  )
  assert.ok(reported, 'the shatter’s file never loaded')
  const whole = await browser.waitFor(
    `[...${GRID}.children].every((li) => li.dataset.land === 'done' && getComputedStyle(li).opacity === '1')`,
    5_000,
  )
  await browser.animationsDone() // the cards' entrance
  const state = await browser.evaluate(`({
    layer: Boolean(document.querySelector('.ab-shatter')),
    cards: [...document.querySelectorAll('.ab-intro-cover')].map((card) => getComputedStyle(card).opacity),
  })`)
  // The planted error is this check's own, reported as any is: the page's other problems still fail it.
  const planted = browser.problems
    .slice(problemsBefore)
    .filter((problem) => problem.includes('planted'))
  browser.problems.splice(
    problemsBefore,
    Infinity,
    ...browser.problems.slice(problemsBefore).filter((problem) => !problem.includes('planted')),
  )
  assert.deepEqual(
    { whole, state, reported: planted.length > 0 },
    { whole: true, state: { layer: false, cards: ['1', '1', '1'] }, reported: true },
  )
})

test('planned again and again, as a window resized frame by frame, the shatter keeps listening to no more pictures than one plan’s', async () => {
  await loadShattered()
  const once = await browser.evaluate<number>('window.__shatterWork.pictures.size')
  for (let i = 0; i < 20; i++) {
    await browser.send('Emulation.setDeviceMetricsOverride', {
      width: i % 2 ? 1440 : 1400,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await frames()
  }
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await frames()
  const after = await browser.evaluate<number>('window.__shatterWork.pictures.size')
  assert.ok(once > 0, 'the shatter listened to no picture')
  assert.ok(after <= once + 9, `listening to ${after} pictures after 20 plans, ${once} after one`)
})

test('planning again, the shatter lets go of every picture it listened to, a panel’s the page has replaced too', async () => {
  // The fifth panel's cover held, so the shatter listens for it on the panel's own picture.
  const { trending } = JSON.parse(
    readFileSync(new URL('./anilist/first-visit.json', import.meta.url), 'utf8'),
  ).body.data
  const fifth: Media = trending.media[4]
  const id = String(fifth.id)
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  await browser.holdRequests(
    new RegExp(`^${fifth.coverImage.extraLarge.replace(/[.?/]/g, '\\$&')}$`),
  )
  let listened: { before: boolean; after: boolean; gone: number }
  try {
    await loadShattered(DESKTOP, false)
    await scrollTo(Math.round((await gridEnd()) / 3))
    const before = await browser.evaluate<boolean>(
      `window.__shatterWork.pictures.has(window.__oldPicture = ${GRID}.querySelector('[data-id="${id}"] img'))`,
    )
    // The page puts another picture in its place, as a title's changing cover does: the shatter
    // plans again.
    await browser.evaluate(`(() => {
      document.querySelector('.ab-shatter [data-card]').dataset.old = ''
      const img = document.createElement('img')
      img.alt = ''
      img.src = ${JSON.stringify(trending.media[0].coverImage.extraLarge)}
      window.__oldPicture.replaceWith(img)
      return true
    })()`)
    assert.ok(
      await browser.waitFor(`!document.querySelector('.ab-shatter [data-old]')`, 3_000),
      'the shatter never planned again',
    )
    listened = await browser.evaluate(`({
      before: ${before},
      after: window.__shatterWork.pictures.has(window.__oldPicture),
      gone: [...window.__shatterWork.pictures].filter((img) => !img.isConnected).length,
    })`)
  } finally {
    await browser.holdRequests(null)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  assert.deepEqual(listened, { before: true, after: false, gone: 0 })
})

test('the panels a card without a panel leaves to the slam land without the shatter planning again', async () => {
  // As in the check of a card whose title has no panel: the fan is the first, fifth and tenth.
  const small = new Set([1, 2, 3, 5, 6, 7, 8])
  await browser.forget()
  await browser.rewriteAniList(({ request, status, body }) => {
    if (status !== 200 || !request.query.includes('TRENDING_DESC') || !body.data.trending)
      return null
    const media = body.data.trending.media.map((one: Media, i: number) =>
      small.has(i)
        ? {
            ...one,
            coverImage: {
              ...one.coverImage,
              extraLarge: one.coverImage.extraLarge.replace('/cover/large/', '/cover/medium/'),
            },
          }
        : one,
    )
    return { status, body: { data: { ...body.data, trending: { media } } } }
  })
  let plans: number
  let landed: string[]
  try {
    await loadShattered()
    // Each plan puts new shards in the layer.
    await browser.evaluate(`(() => {
      window.__plans = 0
      new MutationObserver((records) => { if (records.some((record) => record.addedNodes.length > 1)) window.__plans++ }).observe(document.querySelector('.ab-shatter'), { childList: true })
      return true
    })()`)
    const last = await gridEnd()
    for (let y = 0; y <= last; y += 60) {
      await scrollTo(y)
      await browser.waitFor(`!document.querySelector('[data-land="go"]')`, 3_000)
    }
    landed = await browser.evaluate<string[]>(
      `[...${GRID}.children].filter((li) => li.dataset.land === 'done').map((li) => li.dataset.id)`,
    )
    plans = await browser.evaluate<number>('window.__plans')
  } finally {
    await browser.rewriteAniList(null)
  }
  await browser.forget()
  assert.ok(landed.length >= 3, `only ${landed.length} panels slammed in`)
  assert.equal(plans, 0, `planned ${plans} times as the slam landed its panels`)
})

test('a frame the shatter asked for before it ends draws nothing after it, past the panels too', async () => {
  // The fifth panel's cover held as the page loads; the page then past every landing, where the
  // scroll is no longer heard. As the cover comes, the shatter asks for a frame to draw it, and in
  // the same moment Tab is pressed, which ends it, before that frame comes.
  const { trending } = JSON.parse(
    readFileSync(new URL('./anilist/first-visit.json', import.meta.url), 'utf8'),
  ).body.data
  const fifth: Media = trending.media[4]
  await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
  await browser.holdRequests(
    new RegExp(`^${fifth.coverImage.extraLarge.replace(/[.?/]/g, '\\$&')}$`),
  )
  let ran: unknown
  try {
    await loadShattered(DESKTOP, false)
    await scrollTo(
      await browser.evaluate<number>('document.documentElement.scrollHeight - innerHeight'),
    )
    assert.ok(
      await browser.waitFor(
        `![...window.__shatterWork.listeners.values()].some((list) => [...list.keys()].some((key) => key.startsWith('scroll')))`,
        3_000,
      ),
      'the scroll still heard past the panels',
    )
    ran = browser.evaluate(`new Promise((resolve) => {
      ${GRID}.querySelector('[data-id="${fifth.id}"] img').addEventListener('load', () => {
        const before = window.__shatterWork.ran
        dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
        requestAnimationFrame(() => requestAnimationFrame(() => resolve({ ended: !document.querySelector('.ab-shatter'), after: window.__shatterWork.ran - before })))
      }, { once: true })
    })`)
  } finally {
    await browser.holdRequests(null)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  assert.deepEqual(await ran, { ended: true, after: 0 })
})

test('crossing 900px, the shard landing in panel 1 turns into the picture the panel then shows, and lands', async () => {
  // Lower covers, lazy, may not be asked for yet in this taller grid.
  await loadShattered({ width: 860, height: 900 }, false)
  const first = (await snapshot()).panels[0].id
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  assert.ok(
    await browser.waitFor(
      `(() => { const img = ${GRID}.firstElementChild.querySelector('img'); return /\\/banner\\//.test(img.currentSrc) && img.complete })()`,
      15_000,
    ),
    'panel 1 never showed its banner',
  )
  assert.ok(
    await browser.waitFor(
      `[...${GRID}.querySelectorAll('img')].every((img) => img.complete)`,
      30_000,
    ),
    'the panels’ covers never came',
  )
  await frames()
  const turns = await browser.evaluate(`(() => {
    const img = document.querySelector('.ab-shatter [data-panel="${first}"] [data-dst] img')
    return img ? (img.getAttribute('src') || img.dataset.src) === ${GRID}.firstElementChild.querySelector('img').currentSrc : 'nothing'
  })()`)
  const landed = (await landings()).some(({ id }) => id === first)
  assert.deepEqual({ turns, landed }, { turns: true, landed: true })
})

test('a Tab pressed on My List keeps the shatter away on coming back home, as one pressed there does', async () => {
  const requests = await browser.watchRequests()
  await browser.load({ ...DESKTOP, url: new URL('/list', BASE_URL).href })
  await browser.waitFor(`document.readyState === 'complete'`)
  await browser.press('Tab')
  const from = requests.length
  await browser.evaluate(`document.querySelector('.ab-logo').click(); true`)
  assert.ok(await browser.titlesShown())
  await browser.waitFor(`document.readyState === 'complete'`)
  // Proof the loader had its chance: the browser idle, after the page and its titles.
  await browser.evaluate(
    'new Promise((resolve) => requestIdleCallback(() => requestIdleCallback(() => setTimeout(() => resolve(true), 300))))',
  )
  assert.deepEqual(
    {
      asked: requests.slice(from).filter(({ url }) => FILE.test(new URL(url).pathname)).length,
      layer: await browser.evaluate('Boolean(document.querySelector(".ab-shatter"))'),
    },
    { asked: 0, layer: false },
  )
})

test('past the panels, the footer’s Reduce motion switch, the device’s setting or a contrast theme still end the shatter, the page as it is without it', async () => {
  const motion = { name: 'prefers-reduced-motion', value: 'no-preference' }
  const seen: Record<string, unknown> = {}
  for (const [name, on, off] of [
    [
      'the switch',
      () => browser.evaluate(`document.getElementById('reduce-motion').click(); true`),
      () =>
        browser.evaluate(
          `localStorage.removeItem('anibeam:motion'); delete document.documentElement.dataset.motion; true`,
        ),
    ],
    [
      'the device',
      () =>
        browser.send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        }),
      () => browser.send('Emulation.setEmulatedMedia', { features: [motion] }),
    ],
    [
      'a contrast theme',
      () =>
        browser.send('Emulation.setEmulatedMedia', {
          features: [motion, { name: 'forced-colors', value: 'active' }],
        }),
      () => browser.send('Emulation.setEmulatedMedia', { features: [motion] }),
    ],
  ] as const) {
    await loadShattered()
    // Past every landing: the scroll is no longer heard.
    await scrollTo(
      await browser.evaluate<number>('document.documentElement.scrollHeight - innerHeight'),
    )
    assert.ok(
      await browser.waitFor(
        `![...window.__shatterWork.listeners.values()].some((list) => [...list.keys()].some((key) => key.startsWith('scroll')))`,
        3_000,
      ),
      `${name}: the scroll still heard past the panels`,
    )
    try {
      await on()
      await frames()
      seen[name] = await browser.evaluate(
        `({ layer: Boolean(document.querySelector('.ab-shatter')), taken: document.querySelectorAll('[data-land="morph"]').length })`,
      )
    } finally {
      await off()
    }
  }
  const gone = { layer: false, taken: 0 }
  assert.deepEqual(seen, { 'the switch': gone, 'the device': gone, 'a contrast theme': gone })
})

test('past its last landing the shatter does nothing: no scroll heard, no frame, no observer called back, no layout read, while the page below it changes', async () => {
  await loadShattered()
  const last = Math.max(...(await landings()).map(({ at }) => at.s))
  const quiet = `![...window.__shatterWork.listeners.values()].some((list) => [...list.keys()].some((key) => key.startsWith('scroll')))`
  const count = `Object.assign(window.__shatterWork, { frames: 0, calls: 0, reads: 0, watching: true }); true`
  // At the last landing, still heard; then the first scroll past it: the scroll draws one frame
  // at most, reads no layout, and its listener goes.
  await scrollTo(last)
  const heard = !(await browser.evaluate<boolean>(quiet))
  await browser.evaluate(count)
  await scrollTo(last + 1)
  assert.ok(await browser.waitFor(quiet, 3_000), 'the scroll still heard past the last landing')
  await frames()
  const crossing = await browser.evaluate<{ frames: number; reads: number }>(
    '({ frames: window.__shatterWork.frames, reads: window.__shatterWork.reads })',
  )
  await browser.evaluate(count)
  // Below, the page changes: the decades land as they show, and another decade is picked.
  const bottom = await browser.evaluate<number>(
    'document.documentElement.scrollHeight - innerHeight',
  )
  for (let y = last + 1; y <= bottom; y += 200) {
    await scrollTo(y)
    await browser.waitFor(`!document.querySelector('[data-land="go"]')`, 3_000)
  }
  const strip = `[...document.querySelectorAll('[aria-labelledby="decades"] .ab-strip-row:not([aria-hidden]) .ab-strip-panel[href]')].map((a) => a.getAttribute('href')).join()`
  const before = await browser.evaluate<string>(strip)
  await browser.evaluate(`document.querySelector('.ab-eras input[value="1980s"]').click(); true`)
  assert.ok(
    await browser.waitFor(`${strip} !== ${JSON.stringify(before)} && ${strip} !== ''`, 10_000),
    'the 1980s never showed',
  )
  await browser.waitFor(`!document.querySelector('[data-land="go"]')`, 3_000)
  await frames()
  const past = await browser.evaluate<Record<string, unknown>>(`(() => {
    const work = window.__shatterWork
    work.watching = false
    return { frames: work.frames, calls: work.calls, reads: work.reads, scroll: !(${quiet}) }
  })()`)
  assert.deepEqual(
    { heard, crossing: { oneFrame: crossing.frames <= 1, reads: crossing.reads }, past },
    {
      heard: true,
      crossing: { oneFrame: true, reads: 0 },
      past: { frames: 0, calls: 0, reads: 0, scroll: false },
    },
  )
})

test('the shatter never widens the page nor lengthens it, the shards flying out sideways or not', async () => {
  const wrong: string[] = []
  for (const [name, screen] of Object.entries({
    '390px phone': PHONE,
    'a phone held sideways': { width: 844, height: 390, phone: true },
    '1440px': DESKTOP,
  })) {
    // The page's size before the shatter's file comes, its covers in.
    await browser.holdRequests(FILE)
    let size: { width: number; height: number }
    try {
      await browser.load(screen)
      assert.ok(await browser.titlesShown())
      assert.ok(
        await browser.waitFor(
          `[...${GRID}.querySelectorAll('img')].every((img) => img.complete)`,
          30_000,
        ),
      )
      size = await browser.evaluate(
        `({ width: document.documentElement.clientWidth, height: document.documentElement.scrollHeight })`,
      )
    } finally {
      await browser.holdRequests(null)
    }
    assert.ok(await browser.waitFor(started, 15_000), `${name}: the shatter never started`)
    const last = await gridEnd()
    for (let y = 0; y <= last; y += 17) {
      await scrollTo(y)
      const now = await browser.evaluate<{ width: number; height: number }>(
        `({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })`,
      )
      if (now.width > size.width)
        wrong.push(`${name}, ${y}px: ${now.width}px wide, ${size.width}px wanted`)
      if (now.height !== size.height)
        wrong.push(`${name}, ${y}px: ${now.height}px long, ${size.height}px before`)
    }
  }
  assert.deepEqual([...new Set(wrong)].slice(0, 10), [])
})

test('a window resized while a title’s card covers the page: closed, the shatter plans for the new size and every panel lands exactly', async () => {
  await loadShattered()
  await scrollTo(Math.round((await gridEnd()) / 3))
  await browser.evaluate(
    `document.querySelector('.ab-strip-row .ab-strip-panel[href]').click(); true`,
  )
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`))
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1200,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await frames()
  const covered = await work()
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5_000))
  assert.ok(
    await browser.waitFor(
      `[...${GRID}.querySelectorAll('img')].every((img) => img.complete)`,
      30_000,
    ),
  )
  await frames()
  const taken = (await snapshot()).panels.filter((p) => p.land === 'morph').length
  const found = await landings()
  const wrong = found.flatMap(({ id, at }) => {
    const panel = at.panels.find((p) => p.id === id)!
    return panel.transform === 'none' &&
      panel.rect.every((n, i) => Math.abs(n - panel.box[i]) <= 0.5)
      ? []
      : [`panel ${id}: drawn at ${panel.rect}, laid out at ${panel.box}`]
  })
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  assert.deepEqual(
    { covered: covered.listeners, landed: found.length, wrong },
    { covered: [], landed: taken, wrong: [] },
  )
})

test('the notice for a title that isn’t there pauses the shatter as a card does, and closing it lets it run', async () => {
  // A saved page under the notice, the shatter's file held until the notice shows.
  await loadShattered()
  await browser.holdRequests(FILE)
  try {
    await browser.load({ ...DESKTOP, url: new URL(`/anime/${MISSING}`, BASE_URL).href })
    assert.ok(
      await browser.waitFor(`document.querySelector('dialog.ab-notice[open]')`, 15_000),
      'no notice',
    )
  } finally {
    await browser.holdRequests(null)
  }
  assert.ok(
    await browser.waitFor('window.__shatterWork.queries > 0', 15_000),
    'the shatter never started',
  )
  await frames()
  const covered = {
    ...(await work()),
    layer: await browser.evaluate('Boolean(document.querySelector(".ab-shatter"))'),
  }
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-notice')`, 5_000))
  const runs = await browser.waitFor(started, 15_000)
  assert.deepEqual(
    {
      covered: { listeners: covered.listeners, observers: covered.observers, layer: covered.layer },
      runs,
    },
    { covered: { listeners: [], observers: 0, layer: false }, runs: true },
  )
})

test('with the shatter’s file failing to load, the page is as it was without it: no layer, the cards still, the panels slamming in as they show', async () => {
  await browser.allowShatter(false)
  let page: Record<string, unknown>
  try {
    const requests = await browser.watchRequests()
    const from = requests.length
    await browser.load()
    assert.ok(await browser.titlesShown())
    assert.ok(
      await browser.waitFor(
        `performance.getEntriesByType('resource').some((entry) => ${FILE}.test(new URL(entry.name).pathname))`,
        15_000,
      ),
      'the shatter’s file was never asked for',
    )
    await frames()
    const atTop = await browser.evaluate<string[]>(
      `[...${GRID}.children].map((li) => li.dataset.land)`,
    )
    // Chrome says why a request failed a moment after the page saw it fail.
    const asked = () => requests.slice(from).filter(({ url }) => FILE.test(new URL(url).pathname))
    for (let i = 0; i < 100 && !(asked().length && asked().every(({ error }) => error)); i++)
      await sleep(50)
    const failed = asked().map(({ error }) => error)
    // Down through the panels as a visitor scrolls, each slamming in as it shows.
    const last = await gridEnd()
    for (let y = 0; y <= last + 150; y += 150) {
      await scrollTo(Math.min(y, last))
      assert.ok(await browser.waitFor(`!document.querySelector('[data-land="go"]')`, 5_000))
    }
    page = {
      failed,
      atTop: [...new Set(atTop)],
      layer: await browser.evaluate('Boolean(document.querySelector(".ab-shatter"))'),
      landed: await browser.evaluate(
        `[...${GRID}.children].every((li) => li.dataset.land === 'done' && getComputedStyle(li).opacity === '1')`,
      ),
      cards: await browser.evaluate(
        `[...document.querySelectorAll('.ab-intro-cover')].map((card) => getComputedStyle(card).opacity)`,
      ),
    }
  } finally {
    await browser.allowShatter(true)
  }
  assert.deepEqual(page, {
    failed: ['net::ERR_CONNECTION_REFUSED'],
    atTop: ['wait'],
    layer: false,
    landed: true,
    cards: ['1', '1', '1'],
  })
})

// Every panel wholly in view below the header (with the 24px a landing leaves at the screen's foot)
// shows whole, still: none stays see-through.
const allInViewWhole = `(() => {
  const top = document.querySelector('.ab-top').getBoundingClientRect().bottom
  return [...${GRID}.children].every((li) => {
    const r = li.getBoundingClientRect()
    if (r.top < top || r.bottom > innerHeight - 30) return true
    return getComputedStyle(li).opacity === '1' && getComputedStyle(li).transform === 'none'
  })
})()`

test('with the shatter running, wherever a jump, a restored place, a new decade, a turned phone or the menu leaves the page, no panel in view stays see-through', async () => {
  const seen: Record<string, boolean> = {}
  // The intro's button to trending, an instant jump past the shards' flights.
  await loadShattered(DESKTOP, false)
  await browser.evaluate(
    `[...document.querySelectorAll('.ab-intro-actions a')].find((a) => a.getAttribute('href') === '#ab-trending').click(); true`,
  )
  seen['the intro’s button'] = await browser.waitFor(allInViewWhole, 5_000)
  // A visit that starts at trending's address.
  await browser.load({ ...DESKTOP, url: new URL('/#ab-trending', BASE_URL).href })
  assert.ok(await browser.titlesShown())
  seen['a visit to /#ab-trending'] = await browser.waitFor(allInViewWhole, 5_000)
  // Mid-shatter to My List and Back, the browser putting the page back where it was.
  await loadShattered()
  await scrollTo(Math.round((await gridEnd()) / 2))
  await browser.evaluate(`document.querySelector('.ab-top a[href="/list"]').click(); true`)
  assert.ok(await browser.waitFor(`document.getElementById('ab-list')`))
  await browser.evaluate('history.back(); true')
  assert.ok(await browser.waitFor(`document.querySelector('#ab-trending')`))
  seen['Back from My List'] = await browser.waitFor(allInViewWhole, 5_000)
  // Another decade picked mid-shatter.
  await loadShattered()
  await scrollTo(Math.round((await gridEnd()) / 2))
  await browser.evaluate(`document.querySelector('.ab-eras input[value="1980s"]').click(); true`)
  seen['another decade'] = await browser.waitFor(allInViewWhole, 5_000)
  // A phone turned sideways mid-shatter, and its menu opened and closed.
  await loadShattered(PHONE)
  await scrollTo(Math.round((await gridEnd()) / 2))
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 844,
    height: 390,
    deviceScaleFactor: 2,
    mobile: true,
  })
  seen['a phone turned sideways'] = await browser.waitFor(allInViewWhole, 5_000)
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  })
  await browser.evaluate(`document.querySelector('.ab-burger').click(); true`)
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-drawer[open]')`, 5_000),
    'the menu never opened',
  )
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-drawer[open]')`, 5_000))
  seen['the menu, opened and closed'] = await browser.waitFor(allInViewWhole, 5_000)
  assert.deepEqual(seen, {
    'the intro’s button': true,
    'a visit to /#ab-trending': true,
    'Back from My List': true,
    'another decade': true,
    'a phone turned sideways': true,
    'the menu, opened and closed': true,
  })
})
