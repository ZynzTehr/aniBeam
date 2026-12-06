// The error screens (the error-screens PR, the user's picks of 2026-12-06): the crash screen, in
// the page's place should a bug throw while the app draws, and the message for a browser with
// JavaScript off. In development the address ?crash throws on purpose (see main.tsx), which a
// production build leaves out (privacy.test.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { contrast } from '../src/lib/color.ts'
import { BASE_URL, Browser } from './browser.ts'

let browser: Browser
before(async () => {
  browser = await Browser.open()
})
after(() => browser?.close())

// Each check fails on an uncaught exception, or a console error or warning, from the page while it
// ran (see Browser.problems), but for the ones ?crash means to cause: React reports the error it
// caught, which names ?crash's message.
const CRASH = '?crash: the crash screen’s check threw this on purpose'
let problemsBefore = 0
beforeEach(() => {
  problemsBefore = browser.problems.length
})
afterEach(() => {
  const problems = browser.problems.slice(problemsBefore).filter((line) => !line.includes(CRASH))
  assert.deepEqual(problems, [], 'the page reported problems')
})

const PHONE = { width: 390, height: 844, phone: true }
const DESKTOP = { width: 1440, height: 900 }
const at = (path: string) => new URL(path, BASE_URL).href

/** Loads `path` afresh at `size`, with motion reduced, as most checks do. */
async function load(path: string, size: object) {
  await browser.forget()
  await browser.load({ ...size, reduceMotion: true, url: at(path) })
}

// What has focus: its text, or its tag where it has none.
const FOCUS = `(document.activeElement.textContent.trim() || document.activeElement.tagName)`

// "rgb(201, 0, 58)" as "#c9003a", for contrast().
const HEX = `((rgb) => '#' + rgb.match(/\\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join(''))`

test('should a bug throw as the app draws, the crash screen shows in the page’s place, whole in the window, its heading focused, at 390 and 1440 px', async () => {
  for (const size of [PHONE, DESKTOP]) {
    await load('/?crash', size)
    assert.ok(
      await browser.waitFor(`document.querySelector('.ab-crash h1')`, 10_000),
      `no crash screen at ${size.width}px`,
    )
    const screen = await browser.evaluate<{
      heading: string
      focus: string
      app: boolean
      actions: { text: string; tag: string; href: string | null }[]
      card: { left: number; right: number; top: number; bottom: number }
      burst: { left: number; right: number; top: number; bottom: number }
      wide: boolean
      colors: Record<'label' | 'text' | 'card' | 'reload' | 'reloadBack', string>
    }>(`(() => {
      const card = document.querySelector('.ab-crash-card')
      const box = (part) => {
        const { left, right, top, bottom } = part.getBoundingClientRect()
        return { left, right, top, bottom }
      }
      const color = (part, property) => ${HEX}(getComputedStyle(part)[property])
      const label = document.querySelector('.ab-crash-label')
      const reload = document.querySelector('.ab-crash .ab-btn-ink')
      return {
        heading: document.querySelector('.ab-crash h1').textContent,
        focus: ${FOCUS},
        app: Boolean(document.querySelector('.ab-app')),
        actions: [...card.querySelectorAll('button, a')].map((part) => ({
          text: part.textContent.trim(),
          tag: part.tagName,
          href: part.getAttribute('href'),
        })),
        card: box(card),
        burst: box(document.querySelector('.ab-crash-burst')),
        wide: document.documentElement.scrollWidth > innerWidth,
        colors: {
          label: color(label, 'color'),
          text: color(card.querySelector('p:not(.ab-crash-label)'), 'color'),
          card: color(card, 'backgroundColor'),
          reload: color(reload, 'color'),
          reloadBack: color(reload, 'backgroundColor'),
        },
      }
    })()`)
    const { colors } = screen
    const at = `at ${size.width}px`
    assert.equal(screen.heading, 'Whoa. Something broke.', at)
    assert.equal(screen.focus, 'Whoa. Something broke.', `the heading takes focus ${at}`)
    assert.equal(screen.app, false, `the app's page is gone ${at}`)
    assert.deepEqual(
      screen.actions,
      [
        { text: 'Reload', tag: 'BUTTON', href: null },
        { text: 'Go to Discover', tag: 'A', href: '/' },
      ],
      at,
    )
    // The card, and its burst, whole in the window, and nothing wider than it.
    for (const [name, part] of [
      ['card', screen.card],
      ['burst', screen.burst],
    ] as const)
      assert.ok(
        part.left >= 0 && part.top >= 0 && part.right <= size.width && part.bottom <= size.height,
        `the ${name} isn't whole in the window ${at}: ${JSON.stringify(part)}`,
      )
    assert.equal(screen.wide, false, `the page scrolls sideways ${at}`)
    // Its words readable: 4.5:1 or more on the card.
    for (const [name, fore, back] of [
      ['label', colors.label, colors.card],
      ['text', colors.text, colors.card],
      ['Reload', colors.reload, colors.reloadBack],
    ])
      assert.ok(
        contrast(fore, back) >= 4.5,
        `the ${name}, ${fore} on ${back}, is ${contrast(fore, back).toFixed(2)}:1 ${at}`,
      )
  }
})

test('from the crash screen’s heading, Tab goes to Reload, then Go to Discover; Reload loads the page again at its address', async () => {
  await load('/?crash', DESKTOP)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-crash h1')`, 10_000))
  await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUS), 'Reload')
  await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUS), 'Go to Discover')
  // A mark on this page, which a reload clears.
  await browser.evaluate(`window.beforeReload = true`)
  await browser.press('Tab', true)
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(
      `!window.beforeReload && document.readyState === 'complete' && document.querySelector('.ab-crash h1')`,
      10_000,
    ),
    "Reload didn't load the page again",
  )
  assert.equal(await browser.evaluate(`location.pathname + location.search`), '/?crash')
})

test('Go to Discover leaves the crash screen for Discover, drawn afresh', async () => {
  await load('/?crash', PHONE)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-crash h1')`, 10_000))
  await browser.evaluate(`document.querySelector('.ab-crash a').click(); true`)
  assert.ok(
    await browser.waitFor(
      `location.pathname === '/' && !location.search && document.querySelector('.ab-app #main') && !document.querySelector('.ab-crash')`,
      10_000,
    ),
    "Go to Discover didn't open Discover",
  )
})

// With JavaScript off, index.html's <noscript> says so (the user's pick 3, 2026-12-06), in place of
// an empty page. The dev server's page brings its stylesheet in by JavaScript, so here the words
// show unstyled; a built page links the site's stylesheet, whose rules for them privacy.test.ts
// checks.
const NEEDS = 'AniBeam needs JavaScript.'
const TURN_ON = "Turn JavaScript on in your browser's settings, then reload this page."

test('with JavaScript off, the page says AniBeam needs it and how to turn it on; with it on, never, at 390 and 1440 px', async () => {
  for (const size of [PHONE, DESKTOP]) {
    await load('/', size)
    const shown = await browser.evaluate<string>('document.body.innerText')
    for (const words of [NEEDS, TURN_ON])
      assert.ok(!shown.includes(words), `"${words}" shows with JavaScript on at ${size.width}px`)
    await browser.forget()
    await browser.send('Emulation.setScriptExecutionDisabled', { value: true })
    try {
      // Browser.load waits for the app's #main, which never comes with JavaScript off, so this
      // loads the page at the same size and waits for it alone.
      await browser.send('Page.navigate', { url: at('/') })
      assert.ok(
        await browser.waitFor(
          `location.href === ${JSON.stringify(at('/'))} && document.readyState === 'complete'`,
          10_000,
        ),
        `the page didn't load with JavaScript off at ${size.width}px`,
      )
      const page = await browser.evaluate<{ heading: string | null; text: string }>(`({
        heading: document.querySelector('noscript h1')?.textContent ?? null,
        text: document.body.innerText,
      })`)
      assert.equal(page.heading, NEEDS, `with JavaScript off at ${size.width}px`)
      assert.ok(
        page.text.includes(TURN_ON),
        `with JavaScript off at ${size.width}px, the page doesn't say how to turn it on: ${JSON.stringify(page.text)}`,
      )
    } finally {
      await browser.send('Emulation.setScriptExecutionDisabled', { value: false })
    }
  }
})
