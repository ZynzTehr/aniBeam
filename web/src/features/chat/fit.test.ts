import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { followKeyboard, keepInView } from './fit.ts'

// The iPhone fit (fit.ts), driven by stand-ins for the browser's parts: the visual viewport, which
// an iPhone's keyboard shrinks and scrolls, its frame callbacks, the window, and the card. That it
// starts as the composer takes focus and stops as it loses it, in a browser, is
// e2e/chat-post.e2e.ts's.

/**
 * Stand-ins for the browser's parts fit.ts reads, for the time of the check: the visual viewport,
 * which says which listeners it has, frame callbacks run by frame(), the window, whose resize never
 * comes, as on an iPhone, and a card that keeps what fit.ts sets on it.
 */
function browser(t: TestContext) {
  // Every listener, a set of them for each kind of event, so that one left behind shows.
  const listening = new Map<string, Set<() => void>>()
  const heard = (type: string) => listening.get(type) ?? listening.set(type, new Set()).get(type)!
  const tell = (type: string) => [...heard(type)].forEach((listener) => listener())
  const viewport = {
    height: 844,
    offsetTop: 0,
    scale: 1,
    addEventListener: (type: string, listener: () => void) => heard(type).add(listener),
    removeEventListener: (type: string, listener: () => void) => heard(type).delete(listener),
    /** Changes as the keyboard does, and says so as the browser would. */
    move(height: number, offsetTop: number) {
      Object.assign(viewport, { height, offsetTop })
      tell('resize')
      tell('scroll')
    },
    /** Scrolls, the part in view as tall as it was, as the page under it does. */
    scroll(offsetTop: number) {
      viewport.offsetTop = offsetTop
      tell('scroll')
    },
    /** Zooms, as a pinch does. */
    zoom(scale: number, height: number, offsetTop: number) {
      Object.assign(viewport, { scale, height, offsetTop })
      tell('resize')
      tell('scroll')
    },
  }
  const frames = new Map<number, () => void>()
  let made = 0
  const parts = {
    visualViewport: viewport,
    requestAnimationFrame: (run: () => void) => {
      frames.set(++made, run)
      return made
    },
    cancelAnimationFrame: (frame: number) => frames.delete(frame),
    // The window's own resize, which an iPhone never sends as the keyboard opens.
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const was = Object.fromEntries(
    Object.keys(parts).map((key) => [key, Reflect.get(globalThis, key)]),
  )
  for (const [key, part] of Object.entries(parts)) Reflect.set(globalThis, key, part)
  t.after(() => {
    for (const [key, part] of Object.entries(was)) Reflect.set(globalThis, key, part)
  })

  const set = new Map<string, string>()
  const keep = (name: string, value: string) => (value ? set.set(name, value) : set.delete(name))
  const card = {
    style: {
      set top(value: string) {
        keep('top', value)
      },
      set height(value: string) {
        keep('height', value)
      },
    },
  }
  return {
    card: card as unknown as HTMLElement,
    viewport,
    /** What the card has of fit.ts's: its top and height. */
    shown: () => Object.fromEntries(set),
    /** What listens to the visual viewport: each kind of event, once for each listener. */
    listening: () => [...listening].flatMap(([type, set]) => [...set].map(() => type)).sort(),
    /** Runs the frame callbacks asked for so far, or the first \`count\` of them; says how many. */
    frame: (count = Infinity) => {
      const run = [...frames].slice(0, count)
      run.forEach(([id]) => frames.delete(id))
      run.forEach(([, callback]) => callback())
      return run.length
    },
  }
}

test('the card takes the visual viewport’s height and offset at once, then again once a frame as the keyboard opens and the page scrolls under it', (t) => {
  const page = browser(t)
  const stop = followKeyboard(page.card)
  assert.deepEqual(page.listening(), ['resize', 'scroll'])
  assert.equal(page.frame(), 1)
  assert.deepEqual(page.shown(), { top: '0px', height: '844px' })
  // The keyboard opens: an iPhone shrinks the visual viewport, and scrolls it, but not the window.
  page.viewport.move(508, 0)
  page.viewport.move(508, 120)
  assert.equal(page.frame(), 1, 'more than one frame for one change')
  assert.deepEqual(page.shown(), { top: '120px', height: '508px' })
  // Stopped, as every follow is: fit.ts counts the text boxes it follows, which the scene's rest
  // heeds.
  stop()
})

test('stopped with no scene showing, the card takes the window’s height again a frame later, a frame asked for to follow never comes, and nothing listens on', (t) => {
  const page = browser(t)
  const stop = followKeyboard(page.card)
  page.frame()
  page.viewport.move(508, 120)
  stop()
  // Not at once: a press that took focus from the text box lands where it was aimed.
  assert.deepEqual(page.shown(), { top: '0px', height: '844px' })
  assert.equal(page.frame(), 1, 'not one frame, the card’s return')
  assert.deepEqual(page.shown(), {})
  assert.deepEqual(page.listening(), [])
  page.viewport.move(844, 0)
  assert.equal(page.frame(), 0)
  assert.deepEqual(page.shown(), {})
})

test('at rest while the scene shows, the card takes the part in view’s offset and height while it stays scrolled at the page’s scale, as iOS 26 can leave it once the keyboard has closed, and the window’s height as it scrolls back', (t) => {
  const page = browser(t)
  const stop = keepInView(page.card)
  assert.deepEqual(page.listening(), ['resize', 'scroll'])
  assert.equal(page.frame(), 1)
  assert.deepEqual(page.shown(), {})
  page.viewport.move(844, 120)
  page.frame()
  assert.deepEqual(page.shown(), { top: '120px', height: '844px' })
  // A scroll alone brings it back.
  page.viewport.scroll(0)
  page.frame()
  assert.deepEqual(page.shown(), {})
  stop()
  assert.deepEqual(page.listening(), [])
})

test('at rest, a pinch-zoom is left alone, the card where it was; and while a text box is followed, the follow alone moves the card', (t) => {
  const page = browser(t)
  const rest = keepInView(page.card)
  page.frame()
  // From a card fitted to a part in view left scrolled, so that left alone and cleared differ.
  page.viewport.move(844, 120)
  page.frame()
  page.viewport.zoom(2, 422, 300)
  page.frame()
  assert.deepEqual(page.shown(), { top: '120px', height: '844px' }, 'a zoom moved the card')
  page.viewport.zoom(1, 844, 0)
  page.frame()
  assert.deepEqual(page.shown(), {})
  const stop = followKeyboard(page.card)
  page.viewport.move(508, 120)
  page.frame()
  assert.deepEqual(page.shown(), { top: '120px', height: '508px' })
  assert.deepEqual(page.listening(), ['resize', 'resize', 'scroll', 'scroll'])
  stop()
  page.viewport.move(844, 0)
  page.frame()
  assert.deepEqual(page.shown(), {})
  rest()
})

test('while a text box is followed, the scene’s rest leaves the card to the follow, whichever of them listened first', (t) => {
  const page = browser(t)
  // The follow first, the rest after it, so the rest's frame comes last: it must still keep out.
  const stop = followKeyboard(page.card)
  const rest = keepInView(page.card)
  page.viewport.move(508, 0)
  page.frame()
  assert.deepEqual(page.shown(), { top: '0px', height: '508px' })
  stop()
  rest()
})

test('a text box that loses focus hands the card to the scene’s rest a frame later: left scrolled, the card stays with the part in view; zoomed, it takes the window’s height', (t) => {
  const page = browser(t)
  const rest = keepInView(page.card)
  page.frame()
  let stop = followKeyboard(page.card)
  page.viewport.move(844, 120)
  page.frame()
  stop()
  page.frame()
  assert.deepEqual(page.shown(), { top: '120px', height: '844px' })
  page.viewport.scroll(0)
  page.frame()
  stop = followKeyboard(page.card)
  page.viewport.zoom(2, 422, 300)
  page.frame()
  stop()
  page.frame()
  assert.deepEqual(page.shown(), {})
  rest()
})

test('the scene gone, after a text box’s hand-over ran and while a frame the rest asked for waits, that frame never comes', (t) => {
  const page = browser(t)
  const rest = keepInView(page.card)
  page.frame()
  const stop = followKeyboard(page.card)
  page.frame()
  // The hand-over's frame, then the rest's own, asked for as the keyboard closes still scrolled.
  stop()
  page.viewport.move(844, 120)
  page.frame(1)
  rest()
  assert.equal(page.frame(), 0, 'the rest’s frame came after the scene went')
  assert.deepEqual(page.shown(), {})
})

test('the scene gone, its rest gives the card the window’s height, a frame asked for never comes, nothing listens on, and a text box that loses focus later gives the window’s height too', (t) => {
  const page = browser(t)
  const rest = keepInView(page.card)
  page.frame()
  const stop = followKeyboard(page.card)
  page.viewport.move(508, 120)
  page.frame()
  rest()
  stop()
  page.viewport.move(844, 120)
  page.frame()
  assert.deepEqual(page.shown(), {})
  assert.deepEqual(page.listening(), [])
})

test('every focus chat moves by code asks the browser not to scroll for it, so an iPhone never scrolls the page under the card', () => {
  const folder = new URL('./', import.meta.url)
  const moves = readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name) && !name.endsWith('.test.ts'))
    .flatMap((name) =>
      readFileSync(new URL(name, folder), 'utf8')
        .split('\n')
        .flatMap((line, i) => (/\.focus\(/.test(line) ? [`${name}:${i + 1}: ${line.trim()}`] : [])),
    )
  assert.ok(moves.length >= 8, `only ${moves.length} focus moves found`)
  assert.deepEqual(
    moves.filter((move) => !move.includes('.focus({ preventScroll: true })')),
    [],
  )
})
