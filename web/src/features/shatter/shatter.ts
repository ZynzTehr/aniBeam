import { reducedMotion, watchDeviceMotion } from '../../lib/motion.ts'

// The intro's cover fan breaking into trending's panels (the home-morph mockup's idea B, Shatter,
// the user's pick): as the visitor scrolls from the intro down to "Trending now", each of the fan's
// cards cracks into three shards with an impact burst. Wider than a phone, the shards whose panels
// are in the first row fly straight to them, and the others drop off the foot of the screen and
// rise back up inside their own panel as it scrolls in, turning from the shard's picture into the
// panel's cover; on a phone the shards fly out sideways above the headline, then rise into their
// panels the same way. Everything follows the scrollbar: where each shard is, and how far each
// panel has slammed in, is worked out from the page's scroll alone, so scrolling back up takes the
// shards out of the panels and puts the cards back together.
//
// A file of its own, which load.ts loads once the page has loaded, where the intro shows, and not
// for a visitor who asks for reduced motion, uses a contrast theme or has pressed Tab: without it
// the page is as it was, the panels slamming in as they show (lib/landing.ts). The shards are
// decoration, drawn on a layer of their own over the page (the intro clips what it holds), out of
// reach of the pointer, the keyboard and screen readers. The panels stay where they are, real
// links, which the shatter only fades and turns, by custom properties that components.css reads
// inside its motion gate, on a screen: printed, or with motion reduced, every panel shows.

/** What the loader holds of a running shatter (see load.ts). */
export type Shatter = {
  /**
   * Stops all its work while a title's card covers the page (`true`), and picks up again from
   * wherever the page is scrolled once it doesn't (`false`).
   */
  pause: (covered: boolean) => void
  /**
   * Ends it for good, and hands the panels back to the slam: every one whole at once with `all`,
   * as Tab asks; else those a shard had reached whole, and the rest waiting, to slam in as they
   * show.
   */
  end: (all?: boolean) => void
  /**
   * Focus on a panel it holds: one landed whole stays shown for good, handed back to the slam
   * (`true`); one not whole is left to the loader, which ends it all (`false`).
   */
  keep: (panel: HTMLElement) => boolean
}

type Point = { x: number; y: number }
/** Where a flyer is drawn: its middle in the page, its turn and size, how far it has come (u). */
type Pose = Point & { rot: number; sc: number; u: number; op?: number; dst?: number }
type Rect = { left: number; right: number; top: number; bottom: number }
/** A panel in the page, and the scroll at which it shows whole (L) and starts to show (in). */
type Slot = { x: number; y: number; w: number; h: number; cx: number; cy: number; L: number }
type Card = Point & { w: number; h: number; rot: number }
type Flyer = {
  el: HTMLElement
  ox: number
  oy: number
  fn: (s: number) => Pose | null
  shown: boolean
  tr: string
  op: number
  dst: HTMLElement | null
  dv: number
}
/**
 * A panel a shard flies into: how far along its shard is at a scroll, 0 to 1, the scroll from which
 * it shows whole (L), and what was last written to it.
 */
type Target = {
  panel: HTMLElement
  role: (s: number) => number
  u: number
  L: number
  box: string
  written: string
}

// From 821px the fan sits beside the headline; on a phone, above it (components.css, Intro).
const PHONE = '(max-width: 820px)'
const FORCED = '(forced-colors: active)'
// How far along its flight a shard arrives over its panel's middle, and has faded out: the panel
// slams in over the last 16%, so its caption is clear of the shard well before it lands.
const ARRIVE = 0.95
// How long a shard waits over its panel for the panel's cover, at most (see hold).
const WAIT = 1000
// The custom properties a taken panel is shown by (components.css, Shatter).
const PROPS = ['--shatter-o', '--shatter-t', '--shatter-sp', '--shatter-pe']

// ---------- Math ----------
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const clamp01 = (v: number) => clamp(v, 0, 1)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** How far s has come through [a, b], 0 to 1. */
const prog = (s: number, a: number, b: number) =>
  b <= a ? (s >= b ? 1 : 0) : clamp01((s - a) / (b - a))
const smooth = (t: number) => t * t * (3 - 2 * t)
const eOut2 = (t: number) => 1 - (1 - t) * (1 - t)
const eIn2 = (t: number) => t * t
const eOut3 = (t: number) => 1 - (1 - t) ** 3
const eOutBack = (t: number) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2
const rotV = (x: number, y: number, deg: number): Point => {
  const r = (deg * Math.PI) / 180
  return { x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) }
}

// ---------- The pieces ----------
// A card's three pieces, in percent of the card, which tile it exactly. Each card's top piece,
// with its title's name on the cover, goes to its own title's panel.
const PIECES = [
  [
    [0, 0],
    [100, 0],
    [100, 30],
    [58, 44],
    [0, 36],
  ],
  [
    [0, 36],
    [58, 44],
    [100, 30],
    [100, 68],
    [38, 61],
    [0, 74],
  ],
  [
    [0, 74],
    [38, 61],
    [100, 68],
    [100, 100],
    [0, 100],
  ],
]
// Which way each piece is thrown as the card cracks, and how far it turns.
const DIRS = [
  { x: -0.25, y: -1 },
  { x: 1, y: 0.1 },
  { x: -0.3, y: 1 },
]
const SPINS = [-7, 6, -9]

/**
 * How far the page scrolls while the cards crack (`crack`), and then while the shards fly out
 * (`out`), on a phone and wider.
 */
export const TIMING = { phone: { crack: 90, out: 170 }, wide: { crack: 150, out: 300 } }

/** A piece's middle (its centroid), that middle's offset from the card's, its box, its clip-path. */
function pieceOf(poly: number[][], w: number, h: number) {
  const pts = poly.map(([px, py]) => [(px / 100) * w, (py / 100) * h])
  let a = 0
  let cx = 0
  let cy = 0
  pts.forEach(([x0, y0], i) => {
    const [x1, y1] = pts[(i + 1) % pts.length]
    const c = x0 * y1 - x1 * y0
    a += c / 2
    cx += (x0 + x1) * c
    cy += (y0 + y1) * c
  })
  cx /= 6 * a
  cy /= 6 * a
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return {
    // Its points from its middle, for how high it reaches as it turns (see rise).
    pts: pts.map(([x, y]) => [x - cx, y - cy]),
    ox: cx,
    oy: cy,
    gx: cx - w / 2,
    gy: cy - h / 2,
    bw: Math.max(...xs) - Math.min(...xs),
    bh: Math.max(...ys) - Math.min(...ys),
    clip: `polygon(${poly.map(([x, y]) => `${x}% ${y}%`).join(', ')})`,
  }
}

/** An element with its look written inline: components.css styles nothing in the layer. */
function make<K extends keyof HTMLElementTagNameMap>(tag: K, css: string) {
  const el = document.createElement(tag)
  el.style.cssText = css
  return el
}

/**
 * A card's face, or a panel's, as a shard shows it: its picture in an ink frame, on its color, or
 * its color alone with no picture, as a cover that can't load shows (see cover.ts). A panel's
 * picture waits (`later`) until the page scrolls (see begin).
 */
function face(src: string, accent: string, later = false) {
  const el = make(
    'span',
    `position:absolute;inset:0;border:var(--border) solid var(--ink);background:${accent};background-clip:padding-box`,
  )
  if (!src) return el
  const img = make('img', 'display:block;width:100%;height:100%;object-fit:cover')
  img.alt = ''
  // Failed, it hides, as every cover does (img[data-broken] in components.css).
  img.onerror = () => (img.dataset.broken = '')
  if (later) img.dataset.src = src
  else img.src = src
  el.append(img)
  return el
}

/** A cover's picture, as it shows: none for one that failed (see cover.ts). */
const pictureOf = (img: HTMLImageElement | null) =>
  img && !('broken' in img.dataset) ? img.currentSrc || img.getAttribute('src') || '' : ''
/** Whether a picture is in, or failed, so what shows it never shows it half-loaded or blank. */
const loaded = (img: HTMLImageElement | null) => !img || (img.complete && img.hasAttribute('src'))
const accentOf = (el: HTMLElement) => el.style.getPropertyValue('--anime-accent') || 'var(--hot)'

// ---------- Measuring: layout reads happen here only, never as the page scrolls ----------
/** An element's layout box in the page: offsets leave transforms out, so a turned card measures true. */
function docBox(el: HTMLElement) {
  let x = 0
  let y = 0
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft
    y += n.offsetTop
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight }
}
/** What a range of text, or an element, covers in the page, with `pad` around it. */
function boxOf(target: Range | Element | null | undefined, pad = 6): Rect | null {
  const b = target?.getBoundingClientRect()
  if (!b?.width || !b.height) return null
  return {
    left: b.left + scrollX - pad,
    right: b.right + scrollX + pad,
    top: b.top + scrollY - pad,
    bottom: b.bottom + scrollY + pad,
  }
}
/** The box of an element's words, up to `upTo`, one of its children, if given. */
function wordsOf(el: Element | null, upTo?: Element | null) {
  if (!el) return null
  const range = document.createRange()
  range.selectNodeContents(el)
  if (upTo) range.setEndBefore(upTo)
  return boxOf(range)
}

/** The trending panels' list, the one with titles (not the empty panels that hold its place). */
const gridOf = () =>
  document
    .getElementById('ab-trending')
    ?.parentElement?.querySelector<HTMLElement>('.ab-grid:not([aria-hidden])') ?? null

/**
 * Starts the shatter, paused while `covered`. It waits for the cards and the panels if they haven't
 * come yet, and takes the panels only if none has landed yet: a visitor who has seen one land keeps
 * the page as it is.
 */
export function startShatter(covered: boolean): Shatter {
  const main = document.getElementById('main')
  const header = document.querySelector<HTMLElement>('.ab-top')
  // The flight layer, page-wide, in page coordinates, so a shard keeps up with the page's scroll.
  const layer = make(
    'div',
    'position:absolute;top:0;left:0;width:100%;overflow:clip;pointer-events:none;z-index:10',
  )
  layer.className = 'ab-shatter'
  layer.setAttribute('aria-hidden', 'true')
  // From the top of the page to the scroll at which every shard has landed: while any of it shows,
  // the shatter has work to do (see past).
  const sentinel = make('div', 'position:absolute;top:0;left:0;width:1px')
  let art: HTMLElement | null = null
  let shattered = false
  let flyers: Flyer[] = []
  let targets: Target[] = []
  let seen = ''
  let size = ''
  let taken = false
  let ended = false
  let live = false
  // Whether it watches the page: from run() until stop().
  let observing = false
  let frame = 0
  let stopMotion = () => {}
  // Whether the page has scrolled since the shatter began (see begin).
  let begun = false
  // The pictures listened to for coming in (see waitFor), and the panels' pictures listened to for
  // a new picture (see plan).
  const pictures = new Set<HTMLImageElement>()
  const panelPictures = new Set<HTMLImageElement>()
  // When each shard began to wait for its panel's cover, by panel and picture (see hold): planned
  // again, it waits out the same second.
  const waits = new Map<string, number>()
  const forced = matchMedia(FORCED)

  // What the page holds that the shatter is made of: a change to it, as a refresh or a new
  // decade's list brings, plans it again, but only if it touched the cards or the panels.
  const page = () => {
    art = document.querySelector<HTMLElement>('.ab-intro-art')
    const cards = [...(art?.querySelectorAll<HTMLElement>('.ab-intro-cover') ?? [])]
    const panels = [...(gridOf()?.querySelectorAll<HTMLElement>(':scope > .ab-panel') ?? [])]
    const pictures = [...cards, ...panels].map((el) => pictureOf(el.querySelector('img')))
    return {
      cards,
      panels,
      // Only whether the shatter holds a panel: one it handed back is the slam's, whose landing
      // changes nothing here.
      seen: [...cards, ...panels]
        .map((el, i) => `${el.dataset.id} ${el.dataset.land === 'morph'} ${pictures[i]}`)
        .join(),
    }
  }
  const sizeNow = () =>
    `${main?.offsetWidth} ${document.querySelector('.ab-intro')?.clientHeight} ${gridOf()?.offsetTop} ${gridOf()?.offsetHeight} ${header?.offsetHeight} ${innerHeight}`
  // Whatever goes wrong in here, the page is left as it is without the shatter, every panel whole,
  // and the error reported as any uncaught one is.
  const safely =
    <A extends unknown[]>(work: (...args: A) => void) =>
    (...args: A) => {
      try {
        work(...args)
      } catch (error) {
        end(true)
        reportError(error)
      }
    }
  const changes = new MutationObserver(
    safely(() => {
      if (page().seen !== seen) plan()
    }),
  )
  const sizes = new ResizeObserver(
    safely(() => {
      if (sizeNow() !== size) plan()
    }),
  )
  const past = new IntersectionObserver(
    safely((entries: IntersectionObserverEntry[]) =>
      goLive(entries[entries.length - 1].isIntersecting),
    ),
  )

  /** Hands a panel back to the slam, whole or waiting. */
  const handBack = (panel: HTMLElement, whole: boolean) => {
    for (const name of PROPS) panel.style.removeProperty(name)
    if (panel.dataset.land === 'morph') panel.dataset.land = whole ? 'done' : 'wait'
  }

  // ---------- Planning: measures the page and makes the burst and the shards ----------
  function plan() {
    // What the last plan listened to goes: its shards' pictures, and the panels' it listened to,
    // which the page may have replaced since. This plan listens again to those it needs.
    release()
    // The pictures the last plan's shards turn into that are in, which this plan's shards take
    // over: planned again, a shard never shows its card's picture while its own comes again.
    const ready = new Map<string, HTMLImageElement>()
    for (const img of layer.querySelectorAll<HTMLImageElement>('[data-dst] img'))
      if (loaded(img)) ready.set(img.getAttribute('src')!, img)
    const { cards, panels } = page()
    size = sizeNow()
    const free = (panel: HTMLElement) =>
      panel.dataset.land === 'wait' || panel.dataset.land === 'morph'
    if (!taken && panels.length && !panels.every(free)) return end()
    const grid = gridOf()
    const heading = document.getElementById('ab-trending')
    if (!art || !grid || !heading || !cards.length || !panels.length) {
      sentinel.style.height = '0'
      draw([], [])
      return
    }
    taken = true
    // A panel's picture changes after the plan that saw it as the window crosses 900px (its
    // <source> swaps the banner in): planned again once it has come.
    for (const panel of panels) {
      const img = panel.querySelector('img')
      img?.addEventListener('load', recheck)
      if (img) panelPictures.add(img)
    }
    const vh = innerHeight
    const vw = document.documentElement.clientWidth
    const topH = header?.offsetHeight ?? 0
    const phone = matchMedia(PHONE).matches
    const maxS = Math.max(0, document.documentElement.scrollHeight - vh)
    const C: Card[] = cards.map((el, k) => {
      const b = docBox(el)
      // Turned, then lowered in its own frame, as components.css sets each card (Intro).
      const rot = (k - 1) * 9
      const o = rotV(0, (k - 1) * (k - 1) * 14, rot)
      return { x: b.x + b.w / 2 + o.x, y: b.y + b.h / 2 + o.y, w: b.w, h: b.h, rot }
    })
    const T: Slot[] = panels.map((el) => {
      const b = docBox(el)
      // Landed once the whole panel shows, 24px above the screen's foot, or, for one taller than
      // the screen, once its top reaches the header.
      const L = clamp(Math.min(b.y + b.h - vh + 24, b.y - topH - 12), 30, Math.max(30, maxS - 4))
      return { ...b, cx: b.x + b.w / 2, cy: b.y + b.h / 2, L }
    })
    const fan = {
      x: C.reduce((sum, c) => sum + c.x, 0) / C.length,
      y: C.reduce((sum, c) => sum + c.y, 0) / C.length,
    }
    // What a shard must never cover wider than a phone: the intro's words and buttons, and the
    // section heading's words.
    const heads = wordsOf(heading, heading.lastElementChild)
    const protect = phone
      ? []
      : [
          wordsOf(document.querySelector('.ab-intro-kicker')),
          ...[...document.querySelectorAll('.ab-intro-title > span')].map((el) => wordsOf(el)),
          wordsOf(document.querySelector('.ab-intro-lede')),
          ...[...document.querySelectorAll('.ab-intro-actions .ab-btn')].map((el) => boxOf(el)),
          heads,
        ].filter((box): box is Rect => box !== null)
    const artBox = docBox(art)
    const gridBox = docBox(grid)
    const M = { vh, vw, topH, phone, cards: C, T, fan, protect, heads: phone ? null : heads }

    // ---------- Paths ----------
    // Wider than a phone, a shard flies to its panel in the first row: over into a lane clear of
    // the words below it first, then down the right, then across at the end (from xFrom), so it
    // passes the section heading on its right and slides in under it.
    const yE = (u: number) => 1 - (1 - u) ** 1.6
    const scE = (u: number) => smooth(prog(u, 0.55, 1))
    const RAMP = 16
    const swoop = (
      s: number,
      A: Point,
      E: Point,
      s0: number,
      s1: number,
      rot0: number,
      sc1: number,
      xFrom: number,
      lane: number,
    ): Pose => {
      const u = prog(s, s0, s1)
      const ux = prog(u, xFrom, 1)
      const x = lerp(lerp(A.x, lane, smooth(prog(u, 0, 0.35))), E.x, smooth(ux))
      const lean = 7 * Math.sin(Math.PI * ux) * clamp((E.x - A.x) / 250, -1, 1)
      const rot = rot0 * (1 - smooth(Math.min(1, u / 0.45))) + lean
      return { x, y: lerp(A.y, E.y, yE(u)), rot, sc: lerp(1, sc1, scE(u)), u }
    }
    // When a swoop may start across: once the shard's top has cleared the heading's words.
    const slideFrom = (A: Point, E: Point, h: number, sc1: number) => {
      if (!M.heads) return 0.72
      for (let u = 0.5; u <= 0.9; u += 0.01)
        if (lerp(A.y, E.y, yE(u)) - (h * lerp(1, sc1, scE(u))) / 2 > M.heads.bottom + RAMP + 2)
          return Math.max(0.72, u)
      return 0.9
    }
    // A shard drops off the foot of the screen: it hangs, edging over into a lane clear of the words
    // below it, then falls faster and faster.
    const fall = (
      s: number,
      A: Point,
      s0: number,
      s1: number,
      rot0: number,
      spin: number,
      reach: number,
      lane: number,
    ): Pose | null => {
      const u = prog(s, s0, s1)
      const sy = lerp(A.y - s0, vh + reach + 40, u * u)
      if (sy - reach > vh) return null
      return {
        x: lerp(A.x, lane, smooth(prog(u, 0, 0.35))),
        y: sy + s,
        rot: rot0 + spin * u * u,
        sc: 1,
        u: 0,
      }
    }
    // The lane: right of every protected box the shard would fall past.
    const laneFor = (A: Point, half: number) => {
      let x = A.x
      for (const R of M.protect)
        if (R.bottom > A.y - half && R.left < x + half) x = Math.max(x, R.right + 16 + half)
      return Math.min(x, vw - half * 0.6)
    }
    // On a phone: off the side of the screen along the fan's own row, above the headline.
    const exitSide = (
      s: number,
      A: Point,
      s0: number,
      s1: number,
      side: number,
      rot0: number,
      spin: number,
      w: number,
      h: number,
    ): Pose => {
      const u = prog(s, s0, s1)
      const half = Math.max(w, h) / 2 + 24
      const xEnd = side < 0 ? -half : vw + half
      return {
        x: lerp(A.x, xEnd, eIn2(u)),
        y: A.y - 10 * Math.sin(Math.PI * u),
        rot: rot0 + spin * eIn2(u),
        sc: 1,
        u: 0,
      }
    }
    // Up from the foot of the screen inside the panel's own place, never above its top edge (the
    // piece's highest point as it is turned and sized), so it covers nothing else on the way.
    const rise = (
      s: number,
      t: Slot,
      r0: number,
      r1: number,
      sc0: number,
      sc1: number,
      rot0: number,
      pts: number[][],
      h: number,
    ): Pose => {
      const u = prog(s, r0, r1)
      const e = eOut2(u)
      const sc = lerp(sc0, sc1, e)
      const rot = lerp(rot0, 0, e)
      const r = (rot * Math.PI) / 180
      const reach = -Math.min(...pts.map(([x, y]) => (x * Math.sin(r) + y * Math.cos(r)) * sc))
      const sy = Math.max(lerp(vh + (h * sc0) / 2 + 12, t.cy - r1, e), t.y - s + 4 + reach)
      return { x: t.cx, y: sy + s, rot, sc, u }
    }
    // The safety net wider than a phone: a shard nudged right, smoothly, so it never covers the
    // protected words, from RAMP px before it would touch them.
    const clearX = (q: Pose, w: number, h: number, wt: number) => {
      if (phone || wt <= 0) return q.x
      const r = (q.rot * Math.PI) / 180
      const c = Math.abs(Math.cos(r))
      const sn = Math.abs(Math.sin(r))
      const hw = ((c * w + sn * h) / 2) * q.sc
      const hh = ((sn * w + c * h) / 2) * q.sc
      let x = q.x
      for (const R of M.protect) {
        const gap = Math.abs(q.y - (R.top + R.bottom) / 2) - (hh + (R.bottom - R.top) / 2)
        const k = clamp01((RAMP - gap) / RAMP) * wt
        if (k <= 0 || x - hw > R.right + 16) continue
        const need = R.right + 16 + hw
        if (x < need) x = lerp(x, need, k)
      }
      return x
    }
    // Which side of the screen a phone's shard leaves by: wide panels and the left column by the
    // left, the right column by the right.
    const sideOf = (t: Slot) => (t.w > vw * 0.6 || t.cx < vw / 2 ? -1 : 1)

    // ---------- The flyers ----------
    const { crack: B, out: F } = TIMING[phone ? 'phone' : 'wide']
    const mag = phone ? 14 : 26
    const made: Flyer[] = []
    const add = (el: HTMLElement, ox: number, oy: number, fn: Flyer['fn']) => {
      el.style.transformOrigin = `${ox}px ${oy}px`
      made.push({
        el,
        ox,
        oy,
        fn,
        shown: false,
        tr: '',
        op: -1,
        dst: el.querySelector('[data-dst]'),
        dv: -1,
      })
    }
    // The burst, a star of ink and yellow with its sound, sized to the fan's own box.
    const star = (n: number, ro: number, ri: number) =>
      `polygon(${Array.from({ length: n * 2 }, (_, i) => {
        const r = i % 2 ? ri : ro
        const a = (Math.PI * i) / n - Math.PI / 2
        return `${(50 + r * Math.cos(a)).toFixed(2)}% ${(50 + r * Math.sin(a)).toFixed(2)}%`
      }).join(', ')})`
    const burst = make(
      'div',
      'position:absolute;top:0;left:0;width:300px;height:300px;visibility:hidden;z-index:2',
    )
    burst.dataset.burst = ''
    const ray = 'position:absolute;inset:0;display:grid;place-items:center'
    burst.append(
      make('span', `${ray};background:var(--ink);clip-path:${star(14, 50, 30)}`),
      make('span', `${ray};background:var(--sun);clip-path:${star(14, 43, 25)}`),
      make(
        'span',
        `${ray};color:#fff;font:400 46px/1 var(--display);-webkit-text-stroke:3px var(--ink);paint-order:stroke fill;text-shadow:4px 4px 0 var(--ink);transform:rotate(-10deg)`,
      ),
    )
    burst.lastElementChild!.textContent = 'バキッ!'
    // Its tips at their largest (1.08 times, turned any way) stay inside the fan's own box.
    const m = Math.min(1, Math.min(artBox.w, artBox.h) / (300 * 1.08))
    add(burst, 150, 150, (s) => {
      if (s <= 0.5) return null
      const v = prog(s, 0, B * 1.6)
      if (v >= 1) return null
      const op = v < 0.18 ? v / 0.18 : 1 - smooth((v - 0.18) / 0.82)
      return { ...fan, rot: -12 + 16 * v, sc: m * lerp(0.3, 1.08, eOut3(v)), op, u: 0 }
    })
    let last = B * 1.6

    const roles = new Map<number, (s: number) => number>()
    // Each panel's landing scroll, from which it shows whole.
    const lands = new Map<number, number>()
    const firstRow = T[0].y + T[0].h
    // The first row lands together, once its last panel shows whole and the six have dropped off
    // the screen: a shard on its way down the right, or dropping, never crosses a landed panel.
    const rowL = Math.max(B + F, ...T.filter((t) => t.y < firstRow).map((t) => t.L))
    const dest = assign(cards, panels, free)
    C.forEach((c, k) => {
      const cardImg = cards[k].querySelector('img')
      const src = pictureOf(cardImg)
      const accent = accentOf(cards[k])
      PIECES.forEach((poly, p) => {
        const j = dest[k][p]
        const t = j < 0 ? null : T[j]
        const g = pieceOf(poly, c.w, c.h)
        // The shard: its color's hard shadow, then its picture, and over it the panel's, which it
        // turns into as it lands, if that is another.
        const el = make(
          'div',
          `position:absolute;top:0;left:0;width:${c.w}px;height:${c.h}px;visibility:hidden;z-index:${k === 1 ? 5 : 4}`,
        )
        el.dataset.card = cards[k].dataset.id
        el.dataset.panel = j < 0 ? '' : panels[j].dataset.id
        el.dataset.piece = String(p)
        const piece = make('span', `position:absolute;inset:0;clip-path:${g.clip}`)
        piece.append(face(src, accent))
        const to = j < 0 ? '' : pictureOf(panels[j].querySelector('img'))
        if (j >= 0 && to !== src) {
          const turned = face(to, accentOf(panels[j]), true)
          const had = ready.get(to)
          if (had) turned.firstElementChild!.replaceWith(had)
          ready.delete(to)
          turned.dataset.dst = ''
          turned.style.opacity = '0'
          piece.append(turned)
        }
        el.append(
          make(
            'span',
            `position:absolute;inset:0;background:${accent};clip-path:${g.clip};translate:7px 7px`,
          ),
          piece,
        )
        const o = rotV(g.gx, g.gy, c.rot)
        const A0 = { x: c.x + o.x, y: c.y + o.y }
        const dv = rotV(DIRS[p].x, DIRS[p].y, c.rot)
        const dl = Math.hypot(dv.x, dv.y)
        // Thrown no further than keeps it (its points, turned as it turns), all the way out and
        // with a margin for the throw's overshoot, off the words and buttons it must never cover.
        const hits = (f: number) => {
          const a = c.rot + SPINS[p] * f
          const sh = rotV(7, 7, a)
          const turned = g.pts.map(([x, y]) => rotV(x, y, a))
          const xs = turned.map((q) => A0.x + (dv.x / dl) * mag * f + q.x)
          const ys = turned.map((q) => A0.y + (dv.y / dl) * mag * f + q.y)
          return M.protect.some(
            (R) =>
              Math.max(...xs) + Math.max(0, sh.x) > R.left &&
              Math.min(...xs) + Math.min(0, sh.x) < R.right &&
              Math.max(...ys) + Math.max(0, sh.y) > R.top &&
              Math.min(...ys) + Math.min(0, sh.y) < R.bottom,
          )
        }
        let far = 1
        while (far > 0 && [0.25, 0.5, 0.75, 1, 1.15].some((t) => hits(far * t))) far -= 0.1
        far = Math.max(0, far)
        const d = {
          x: (dv.x / dl) * mag * far,
          y: (dv.y / dl) * mag * far,
        }
        const A1 = { x: A0.x + d.x, y: A0.y + d.y }
        const spin = SPINS[p] * far
        const rot1 = c.rot + spin
        // The card cracks: each piece thrown a little way, turning, eased in so it starts exactly
        // on the card.
        const broken = (s: number): Pose => {
          const b = eOutBack(prog(s, 0, B))
          const q = { x: A0.x + d.x * b, y: A0.y + d.y * b, rot: c.rot + spin * b, sc: 1, u: 0 }
          q.x = clearX(q, g.bw, g.bh, prog(s, 0, B))
          return q
        }
        if (!t) {
          // No panel for it: it fades where it broke.
          el.dataset.path = 'fade'
          add(el, g.ox, g.oy, (s) => {
            if (s <= 0.5) return null
            return { ...broken(s), op: 1 - prog(s, B, B + F / 2) }
          })
          last = Math.max(last, B + F / 2)
          return
        }
        const fit = Math.min((t.h * 0.8) / g.bh, (t.w * 0.8) / g.bw)
        // A shard lands only once its panel's cover is in, and the picture it turns into: till
        // then it waits over its panel, short of landing, the panel unseen, so no panel shows
        // half-loaded. A cover that fails lets it land, on the title's color, and so does one that
        // hasn't come after a second's wait, or once the page passes where the panel lands: the
        // panel then shows its title's color, as a cover still loading does.
        const covers = [
          panels[j].querySelector('img'),
          el.querySelector<HTMLImageElement>('[data-dst] img'),
        ]
        for (const img of covers) if (img) waitFor(img)
        const key = `${panels[j].dataset.id} ${to}`
        const hold = (s: number, s0: number, s1: number) => {
          const short = s0 + 0.8 * (s1 - s0)
          if (s <= short || s >= s1 || covers.every(loaded)) return s
          let since = waits.get(key)
          if (!since) {
            waits.set(key, (since = performance.now()))
            setTimeout(kick, WAIT + 20)
          }
          return performance.now() - since >= WAIT ? s : short
        }
        const turn = (q: Pose, d: number) => (q.dst = loaded(covers[1]) ? d : 0)
        // Wider than a phone, a shard flies straight to a panel in the first row (its top above
        // panel 1's foot), whichever piece it is; one for a panel lower down drops and rises.
        el.dataset.path = !phone && t.y < firstRow ? 'swoop' : 'rise'
        if (el.dataset.path === 'swoop') {
          const L = rowL
          const E = { x: t.cx, y: t.cy }
          const xf = slideFrom(A1, E, g.bh, fit)
          const lane = laneFor(A1, (g.bw / 2) * lerp(1, fit, scE(xf)) * 1.1 + 4)
          const end = B + ARRIVE * (L - B)
          // Coming in across, its middle may reach the panel only after the slam's 84%, where the
          // panel starts to show: the slam (and the shard's fade with it) then starts there, so the
          // panel never shows with its shard off it.
          const fly = (h: number) => {
            const q = swoop(h, A1, E, B, end, rot1, fit, xf, lane)
            q.x = clearX(q, g.bw, g.bh, 1 - prog(q.u, 0.88, 0.96))
            return q
          }
          let over = 1
          for (let v = 1; v >= 0; v -= 0.01) {
            const q = fly(lerp(B, end, v))
            if (q.x < t.x + 4 || q.x > t.x + t.w - 4 || q.y < t.y + 4 || q.y > t.y + t.h - 4) break
            over = v
          }
          const slamFrom = Math.max(0.84, over * ARRIVE)
          const slam = (u: number) =>
            u < slamFrom ? (0.84 * u) / slamFrom : 0.84 + (0.16 * (u - slamFrom)) / (1 - slamFrom)
          add(el, g.ox, g.oy, (s) => {
            if (s <= 0.5) return null
            if (s < B) return broken(s)
            const h = hold(s, B, L)
            const u = prog(h, B, L)
            if (u >= 1) return null
            const q = fly(h)
            q.op = 1 - prog(slam(u), 0.86, ARRIVE)
            turn(q, smooth(prog(u, 0.55, 0.9)))
            return q
          })
          roles.set(j, (s) => (s < B ? 0 : slam(prog(hold(s, B, L), B, L))))
          lands.set(j, L)
          last = Math.max(last, L)
          return
        }
        const side = sideOf(t)
        const R0 = Math.max(t.y - vh, B + F)
        const L = Math.max(t.L, R0 + 140)
        const reach = Math.max(g.bw, g.bh)
        const lane = phone ? 0 : laneFor(A1, reach / 2)
        add(el, g.ox, g.oy, (s) => {
          if (s <= 0.5) return null
          if (s < B) return broken(s)
          if (s < B + F) {
            if (phone) return exitSide(s, A1, B, B + F, side, rot1, side * 40, g.bw, g.bh)
            const q = fall(s, A1, B, B + F, rot1, SPINS[p] * 8, reach, lane)
            if (q) q.x = clearX(q, g.bw, g.bh, 1)
            return q
          }
          if (s <= R0) return null
          const h = hold(s, R0, L)
          const u = prog(h, R0, L)
          if (u >= 1) return null
          const end = R0 + ARRIVE * (L - R0)
          const q = rise(Math.min(h, end), t, R0, end, 0.9, fit, side * 22, g.pts, g.bh)
          turn(q, smooth(prog(u, 0.1, 0.6)))
          q.op = 1 - prog(u, 0.86, ARRIVE)
          return q
        })
        roles.set(j, (s) => (s <= R0 ? 0 : prog(hold(s, R0, L), R0, L)))
        lands.set(j, L)
        last = Math.max(last, L)
      })
    })
    // A panel landed before this plan stays landed from where it landed then (or from where the
    // page is, if that is higher), whatever its new shard would do: only scrolling back up above
    // there takes it back, onto its new path. A panel whose landing has moved later, as a shorter
    // window moves it, thus never fades a pixel above where the page was as it planned again. One
    // laid out anew (the window wider or narrower, a phone turned) lands where its new layout
    // has it, or from where the page is if that is higher: where it landed in the old layout
    // means nothing in the new.
    const now = Math.max(0, scrollY)
    const boxOfSlot = (j: number) => `${T[j].x} ${T[j].y} ${T[j].w} ${T[j].h}`
    const kept = (j: number) => {
      const was = targets.find((target) => target.panel === panels[j])
      if (!was || was.u < 1) return Infinity
      return Math.min(now, was.box === boxOfSlot(j) ? was.L : (lands.get(j) ?? now))
    }
    for (const f of made) {
      const j = panels.findIndex((panel) => panel.dataset.id === f.el.dataset.panel)
      const from = j < 0 ? Infinity : kept(j)
      const fly = f.fn
      if (from < Infinity) f.fn = (s) => (s >= from ? null : fly(s))
    }
    for (const [j, role] of roles) {
      const from = kept(j)
      if (from < Infinity) roles.set(j, (s) => (s >= from ? 1 : role(s)))
    }
    sentinel.style.height = `${Math.ceil(last)}px`
    layer.style.height = `${Math.ceil(gridBox.y + gridBox.h)}px`
    layer.replaceChildren(sentinel, ...made.map((f) => f.el))
    if (begun) begin()
    draw(
      made,
      panels.flatMap((panel, j) => {
        const role = roles.get(j)
        const was = targets.find((target) => target.panel === panel)
        if (!role) {
          if (free(panel)) handBack(panel, (was?.u ?? 0) > 0)
          return []
        }
        if (panel.dataset.land !== 'morph') panel.dataset.land = 'morph'
        return [
          {
            panel,
            role,
            u: was?.u ?? 0,
            L: Math.min(kept(j), lands.get(j)!),
            box: boxOfSlot(j),
            written: '',
          },
        ]
      }),
    )
  }

  /** Puts new flyers and targets in place of the last, handing back the panels no shard takes. */
  function draw(made: Flyer[], taking: Target[]) {
    for (const { panel, u } of targets)
      if (!taking.some((target) => target.panel === panel)) handBack(panel, u > 0)
    if (!made.length) layer.replaceChildren(sentinel)
    flyers = made
    targets = taking
    seen = page().seen
    render()
  }

  // ---------- Drawing a frame: writes only, transform and opacity ----------
  function render() {
    frame = 0
    const s = Math.max(0, scrollY)
    if (s > 0.5 && !begun) begin()
    const broke = s > 0.5 && flyers.length > 0
    if (broke !== shattered) {
      shattered = broke
      art?.toggleAttribute('data-shattered', broke)
    }
    for (const f of flyers) apply(f, f.fn(s))
    for (const target of targets) reveal(target, target.role(s))
  }
  function apply(f: Flyer, q: Pose | null) {
    if (!q || (q.op !== undefined && q.op <= 0.001)) {
      if (f.shown) f.el.style.visibility = 'hidden'
      f.shown = false
      return
    }
    if (!f.shown) f.el.style.visibility = 'visible'
    f.shown = true
    const tr = `translate(${(q.x - f.ox).toFixed(1)}px, ${(q.y - f.oy).toFixed(1)}px) rotate(${q.rot.toFixed(2)}deg) scale(${q.sc.toFixed(4)})`
    if (tr !== f.tr) f.el.style.transform = f.tr = tr
    const op = q.op === undefined ? 1 : Math.round(q.op * 1000) / 1000
    if (op !== f.op) f.el.style.opacity = op >= 1 ? '' : String(op)
    f.op = op
    const dv = Math.round((q.dst ?? 0) * 1000) / 1000
    if (f.dst && dv !== f.dv) f.dst.style.opacity = String((f.dv = dv))
  }
  // A panel lands over the last 16% of its shard's flight, in the slam's own shape (from 1.14 times
  // its size, turned -2.5deg, a small overshoot), with a flash of speed lines.
  function reveal(target: Target, u: number) {
    target.u = u
    let op = '0'
    let tr = 'none'
    let sp = '0'
    if (u >= 1) op = '1'
    else if (u > 0.84) {
      const lt = (u - 0.84) / 0.16
      const a = lt < 0.62 ? eOut2(lt / 0.62) : smooth((lt - 0.62) / 0.38)
      const sc = lt < 0.62 ? lerp(1.14, 0.985, a) : lerp(0.985, 1, a)
      const rot = lt < 0.62 ? lerp(-2.5, 0.3, a) : lerp(0.3, 0, a)
      op = Math.min(1, lt / 0.25).toFixed(3)
      tr = `scale(${sc.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`
      sp = (0.9 * Math.sin(Math.PI * Math.min(1, lt / 0.85))).toFixed(3)
    }
    // Showing under half, it lets the pointer through, so blank space opens no title.
    const pe = Number(op) >= 0.5 ? 'auto' : 'none'
    const written = `${op} ${tr} ${sp} ${pe}`
    if (written === target.written) return
    target.written = written
    const { style } = target.panel
    style.setProperty(PROPS[0], op)
    style.setProperty(PROPS[1], tr)
    style.setProperty(PROPS[2], sp)
    style.setProperty(PROPS[3], pe)
  }

  // The pictures the shards turn into load once the page has scrolled: a visitor who never
  // scrolls never asks for panels' covers lower down. Asked for then, they come in while the
  // shards fly out, before any rises.
  function begin() {
    begun = true
    for (const img of layer.querySelectorAll<HTMLImageElement>('img[data-src]')) {
      img.src = img.dataset.src!
      delete img.dataset.src
    }
  }
  const recheck = safely(() => {
    if (observing && page().seen !== seen) plan()
  })
  // A picture a shard waits for draws a frame as it comes in, past the panels too.
  const kick = () => {
    if (observing && !frame) frame = requestAnimationFrame(paint)
  }
  function waitFor(img: HTMLImageElement) {
    if (loaded(img) && img.hasAttribute('src')) return
    img.addEventListener('load', kick)
    img.addEventListener('error', kick)
    pictures.add(img)
  }

  // ---------- Working, and not ----------
  const paint = safely(render)
  const scrolled = () => {
    if (!frame) frame = requestAnimationFrame(paint)
  }
  // Motion reduced, by the device or the site's switch, or a contrast theme turned on: the page is
  // as it was, at once (the motion gate has shown the panels already).
  const check = safely(() => {
    if (reducedMotion() || forced.matches) end()
  })
  const motion = new MutationObserver(check)
  /** Listens to the scroll while any of the shatter is in sight, and not once it is past. */
  function goLive(on: boolean) {
    if (on === live || ended) return
    live = on
    if (on) addEventListener('scroll', scrolled, { passive: true })
    else {
      removeEventListener('scroll', scrolled)
      cancelAnimationFrame(frame)
    }
    render()
    // The motion gate turning off hides the layer, which the observer can report before the
    // device's own change event comes, so whatever made it go is asked here too.
    check()
  }
  function run() {
    if (ended || observing) return
    observing = true
    // Motion and contrast themes are heard all the while it runs, past the panels too, where the
    // footer's Reduce motion switch is: it ends as either turns on.
    stopMotion = watchDeviceMotion(check)
    forced.addEventListener('change', check)
    motion.observe(document.documentElement, { attributeFilter: ['data-motion'] })
    if (!layer.isConnected) document.body.append(layer)
    plan()
    if (ended) return
    // Only what it is made of, and what sets where that sits: the intro, trending's section and
    // the header. The page below them (the pull, the decades) can change all it likes, past the
    // panels too, and the shatter hears none of it.
    const parts = [
      document.querySelector('.ab-intro'),
      document.getElementById('ab-trending')?.parentElement,
    ].filter((part): part is HTMLElement => Boolean(part))
    for (const part of parts) {
      changes.observe(part, {
        childList: true,
        subtree: true,
        attributeFilter: ['data-land', 'src'],
      })
      sizes.observe(part)
    }
    if (header) sizes.observe(header)
    past.observe(sentinel)
    // The intro's words rise into place as it first shows: measured mid-rise, what a shard keeps
    // clear of is measured again once they have.
    const rising = (document.querySelector('.ab-intro')?.getAnimations({ subtree: true }) ?? [])
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
      .map((animation) => animation.finished)
    if (rising.length)
      void Promise.allSettled(rising).then(
        safely(() => {
          if (observing) plan()
        }),
      )
  }
  function stop() {
    observing = false
    stopMotion()
    forced.removeEventListener('change', check)
    motion.disconnect()
    changes.disconnect()
    sizes.disconnect()
    past.disconnect()
    goLive(false)
  }
  function end(all = false) {
    if (ended) return
    try {
      stop()
    } catch {
      // Ending goes on: the panels are handed back whatever stopping met.
    }
    // Stopping asks about motion (see goLive), which can have ended it already.
    if (ended) return
    ended = true
    // A frame asked for before the end draws nothing after it.
    cancelAnimationFrame(frame)
    frame = 0
    layer.remove()
    art?.removeAttribute('data-shattered')
    for (const panel of document.querySelectorAll<HTMLElement>('.ab-panel[data-land="morph"]'))
      handBack(panel, all || (targets.find((target) => target.panel === panel)?.u ?? 0) > 0)
    flyers = []
    targets = []
    release()
  }
  function release() {
    for (const img of pictures) {
      img.removeEventListener('load', kick)
      img.removeEventListener('error', kick)
    }
    pictures.clear()
    for (const img of panelPictures) img.removeEventListener('load', recheck)
    panelPictures.clear()
  }
  const start = safely(run)
  if (!covered) start()
  return {
    pause: safely((now: boolean) => (now ? stop() : start())),
    end,
    keep: (panel) => {
      const target = targets.find((one) => one.panel === panel)
      if (!target || target.u < 1) return false
      // Its shard has landed, and goes; planned again, no shard flies to it (see assign).
      targets = targets.filter((one) => one !== target)
      flyers = flyers.filter((f) => f.el.dataset.panel !== panel.dataset.id)
      handBack(panel, true)
      return true
    },
  }
}

/**
 * Which panel each piece of each card flies to, as an index into `panels`, only to one that is
 * `free`, or -1 for a piece that fades where it broke. Matched by title id: each card's top piece
 * goes to its own title's panel; its other pieces, card by card, to the panels left, in order; a
 * card whose title has no panel fades all three, and panels left over slam in as usual. The order
 * counts every panel whatever its state, so a panel the visitor has kept (see keep) leaves every
 * other panel the piece it had: the piece meant for the kept one fades (a card whose own panel
 * it is fades its top piece, and sends the others on).
 */
function assign(
  cards: HTMLElement[],
  panels: HTMLElement[],
  free: (panel: HTMLElement) => boolean,
) {
  const own = cards.map(({ dataset }) =>
    panels.findIndex((panel) => panel.dataset.id === dataset.id),
  )
  const rest = panels.flatMap((_, j) => (own.includes(j) ? [] : [j]))
  const dest = own.map((j) => [j, -1, -1])
  for (const p of [1, 2]) own.forEach((j, k) => j >= 0 && (dest[k][p] = rest.shift() ?? -1))
  return dest.map((row) => row.map((j) => (j >= 0 && free(panels[j]) ? j : -1)))
}
