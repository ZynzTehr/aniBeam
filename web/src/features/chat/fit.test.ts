import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { followKeyboard } from './fit.ts'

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
  const listening = new Map<string, () => void>()
  const viewport = {
    height: 844,
    offsetTop: 0,
    addEventListener: (type: string, listener: () => void) => listening.set(type, listener),
    removeEventListener: (type: string, listener: () => void) => {
      if (listening.get(type) === listener) listening.delete(type)
    },
    /** Changes as the keyboard does, and says so as the browser would. */
    move(height: number, offsetTop: number) {
      Object.assign(viewport, { height, offsetTop })
      listening.get('resize')?.()
      listening.get('scroll')?.()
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
    /** What listens to the visual viewport. */
    listening: () => [...listening.keys()].sort(),
    /** Runs the frame callbacks asked for so far; says how many. */
    frame: () => {
      const run = [...frames.values()]
      frames.clear()
      run.forEach((callback) => callback())
      return run.length
    },
  }
}

test('the card takes the visual viewport’s height and offset at once, then again once a frame as the keyboard opens and the page scrolls under it', (t) => {
  const page = browser(t)
  followKeyboard(page.card)
  assert.deepEqual(page.listening(), ['resize', 'scroll'])
  assert.equal(page.frame(), 1)
  assert.deepEqual(page.shown(), { top: '0px', height: '844px' })
  // The keyboard opens: an iPhone shrinks the visual viewport, and scrolls it, but not the window.
  page.viewport.move(508, 0)
  page.viewport.move(508, 120)
  assert.equal(page.frame(), 1, 'more than one frame for one change')
  assert.deepEqual(page.shown(), { top: '120px', height: '508px' })
})

test('stopped, the card takes the window’s height again a frame later, a frame asked for to follow never comes, and only a wait for the next resize listens on, which ends there', (t) => {
  const page = browser(t)
  const stop = followKeyboard(page.card)
  page.frame()
  page.viewport.move(508, 120)
  stop()
  // Not at once: a press that took focus from the text box lands where it was aimed.
  assert.deepEqual(page.shown(), { top: '0px', height: '844px' })
  assert.equal(page.frame(), 1, 'not one frame, the card’s return')
  assert.deepEqual(page.shown(), {})
  assert.deepEqual(page.listening(), ['resize'])
  // The keyboard closes, the part in view back at the page's top: nothing more to do.
  page.viewport.move(844, 0)
  assert.equal(page.frame(), 0)
  assert.deepEqual(page.shown(), {})
  assert.deepEqual(page.listening(), [])
})

test('the keyboard closed with the part in view still scrolled, as iOS 26 can leave it (WebKit bug 297779), the card takes its offset and height once more, and nothing listens on', (t) => {
  const page = browser(t)
  const stop = followKeyboard(page.card)
  page.frame()
  page.viewport.move(508, 120)
  stop()
  page.frame()
  page.viewport.move(844, 120)
  assert.deepEqual(page.shown(), { top: '120px', height: '844px' })
  assert.deepEqual(page.listening(), [])
  page.viewport.move(844, 0)
  assert.equal(page.frame(), 0)
  assert.deepEqual(page.shown(), { top: '120px', height: '844px' })
})

test('the card’s return is put off for the frame it waits for if the keyboard closes first, still scrolled; and the wait ends, nothing listening, as its own stop is called, as when the text box goes or takes focus again', (t) => {
  const page = browser(t)
  const stop = followKeyboard(page.card)
  page.frame()
  page.viewport.move(508, 120)
  stop()
  page.viewport.move(844, 120)
  assert.equal(page.frame(), 0, 'the card’s return came after all')
  assert.deepEqual(page.shown(), { top: '120px', height: '844px' })

  const again = followKeyboard(page.card)
  page.frame()
  const wait = again()
  assert.deepEqual(page.listening(), ['resize'])
  wait()
  assert.deepEqual(page.listening(), [])
  page.frame()
  page.viewport.move(844, 120)
  assert.deepEqual(page.shown(), {})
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
