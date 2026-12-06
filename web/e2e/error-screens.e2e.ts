// The error screens (the error-screens PR, the user's picks of 2026-12-06): the crash screen, in
// the page's place should a bug throw while the app draws, the message for a browser with
// JavaScript off, and the page not found. In development the address ?crash throws on purpose
// (see main.tsx), which a production build leaves out (privacy.test.ts).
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

// The three error screens set an apostrophe curly (’), as the app's own words do, so they read as
// one family: a straight one (') in a screen's words fails its check.
const STRAIGHT = "'"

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
      words: string
      focus: string
      app: boolean
      actions: { text: string; tag: string; href: string | null }[]
      card: { left: number; right: number; top: number; bottom: number }
      burst: { left: number; right: number; top: number; bottom: number }
      wide: boolean
      starts: { words: number; buttons: number }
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
        words: card.innerText,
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
        starts: {
          words: card.querySelector('p:not(.ab-crash-label)').getBoundingClientRect().left,
          buttons: reload.getBoundingClientRect().left,
        },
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
    assert.ok(!screen.words.includes(STRAIGHT), `a straight apostrophe in ${screen.words} ${at}`)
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
    // Its buttons start under its words, as drawn, on a phone too.
    assert.ok(
      Math.abs(screen.starts.buttons - screen.starts.words) < 1,
      `the buttons start at ${screen.starts.buttons}px, not under the words at ${screen.starts.words}px, ${at}`,
    )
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

// The app's own addresses are history entries of one page, which the app answers as Back and
// Forward move among them; once it has crashed, nothing is left to answer, so the crash screen loads
// the address they move to afresh. Here ?crash is put in the address of the page already drawn,
// announced as Back and Forward announce a move (popstate), so the app throws where it is.
const CRASH_HERE = `history.replaceState(history.state, '', location.pathname + '?crash'); dispatchEvent(new PopStateEvent('popstate', { state: history.state })); true`
// Loaded afresh: the mark set on the crashed page gone, and the app drawn, not the crash screen.
const AFRESH = `!window.beforeMove && document.readyState === 'complete' && document.querySelector('.ab-app #main') && !document.querySelector('.ab-crash')`
const WHERE = `location.pathname + (document.querySelector('.ab-crash') ? ', the crash screen still shown' : '')`

test('Back from a title that threw, on the crash screen, loads Discover afresh', async () => {
  await load('/', PHONE)
  assert.ok(await browser.titlesShown())
  await browser.evaluate(`document.querySelector('.ab-grid .ab-link').click(); true`)
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`, 5000))
  await browser.evaluate(CRASH_HERE)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-crash h1')`, 10_000), 'no crash')
  assert.match(await browser.evaluate<string>(`location.pathname`), /^\/anime\/\d+$/)
  // A mark on this page, which a fresh load clears.
  await browser.evaluate(`window.beforeMove = true`)
  await browser.evaluate(`history.back(); true`)
  assert.ok(
    await browser.waitFor(`location.pathname === '/' && ${AFRESH}`, 10_000),
    `Back from the crash screen didn't load Discover afresh: ${await browser.evaluate(WHERE)}`,
  )
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('dialog[open]'))`), false)
})

test('Forward from a page that threw, on the crash screen, loads My List afresh', async () => {
  await load('/', DESKTOP)
  await browser.evaluate(`document.querySelector('a[href="/list"]').click(); true`)
  assert.ok(
    await browser.waitFor(
      `location.pathname === '/list' && document.querySelector('.ab-list')`,
      10_000,
    ),
  )
  await browser.evaluate(`history.back(); true`)
  assert.ok(
    await browser.waitFor(
      `location.pathname === '/' && !document.querySelector('.ab-list')`,
      10_000,
    ),
  )
  await browser.evaluate(CRASH_HERE)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-crash h1')`, 10_000), 'no crash')
  await browser.evaluate(`window.beforeMove = true`)
  await browser.evaluate(`history.forward(); true`)
  assert.ok(
    await browser.waitFor(
      `location.pathname === '/list' && ${AFRESH} && document.querySelector('.ab-list')`,
      10_000,
    ),
    `Forward from the crash screen didn't load My List afresh: ${await browser.evaluate(WHERE)}`,
  )
})

// The tab, the history entry and a screen reader's name for the page say what the crash screen
// does, not the page that threw: index.html's title, or a title card's own.
const CRASHED = 'Something broke · AniBeam'
const PAGE = "AniBeam · What's hot in anime"

test('the crash screen names the page “Something broke · AniBeam”, on a visit that starts there and over a title card’s name', async () => {
  await load('/?crash', DESKTOP)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-crash h1')`, 10_000), 'no crash')
  assert.equal(await browser.evaluate(`document.title`), CRASHED, 'on a visit that starts there')
  await load('/', DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.evaluate(`document.querySelector('.ab-grid .ab-link').click(); true`)
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`, 5000))
  assert.ok(await browser.waitFor(`document.title !== ${JSON.stringify(PAGE)}`, 5000))
  await browser.evaluate(CRASH_HERE)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-crash h1')`, 10_000), 'no crash')
  assert.equal(await browser.evaluate(`document.title`), CRASHED, 'over a title card’s name')
})

// With JavaScript off, index.html's <noscript> says so (the user's pick 3, 2026-12-06), in place of
// an empty page. The dev server's page brings its stylesheet in by JavaScript, so here the words
// show unstyled; a built page links the site's stylesheet, whose rules for them privacy.test.ts
// checks.
const NEEDS = 'AniBeam needs JavaScript.'
const TURN_ON = 'Turn JavaScript on in your browser’s settings, then reload this page.'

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
      assert.ok(
        !page.text.includes(STRAIGHT),
        `a straight apostrophe in ${page.text} at ${size.width}px`,
      )
    } finally {
      await browser.send('Emulation.setScriptExecutionDisabled', { value: false })
    }
  }
})

// The page not found (the user's pick 2B, 2026-12-06): public/404.html, a page of its own with no
// script, which Vercel serves with a 404 for any address the app doesn't know (vercel.json, held to
// the app's addresses by vercel.test.ts). The dev server sends every address to the app, so here
// it is loaded at its own address, as Vite serves public files as they are. Its <main> is #main,
// as the crash screen's is, so load() can wait for it.
const WRONG_ADDRESS =
  'That address isn’t part of AniBeam. It may have been mistyped, or the link may be old.'
const FONTS = [
  'dela-gothic-one-400.woff2',
  'm-plus-rounded-1c-700.woff2',
  'm-plus-rounded-1c-800.woff2',
]

test('the page not found shows its card, whole in the window, with Go to Discover and My List, in the site’s fonts, at 390 and 1440 px', async () => {
  for (const size of [PHONE, DESKTOP]) {
    await load('/404.html', size)
    assert.equal(
      await browser.evaluate(
        `document.querySelector('#main .ab-crash-card h1')?.textContent ?? null`,
      ),
      'Page not found.',
      `no page not found at /404.html at ${size.width}px`,
    )
    const page = await browser.evaluate<{
      scripts: number
      words: string
      links: { text: string; href: string | null; height: number }[]
      card: { left: number; right: number; top: number; bottom: number }
      wide: boolean
      starts: { words: number; buttons: number }
      colors: Record<'label' | 'text' | 'card' | 'ink' | 'inkBack' | 'plain' | 'plainBack', string>
      asked: string[]
      fonts: string[]
    }>(`(() => {
      const card = document.querySelector('.ab-crash-card')
      const { left, right, top, bottom } = card.getBoundingClientRect()
      const color = (part, property) => ${HEX}(getComputedStyle(part)[property])
      const [ink, plain] = card.querySelectorAll('a')
      return {
        scripts: document.scripts.length,
        words: card.innerText,
        links: [...document.querySelectorAll('a')].map((link) => ({
          text: link.textContent.trim(),
          href: link.getAttribute('href'),
          height: link.getBoundingClientRect().height,
        })),
        card: { left, right, top, bottom },
        wide: document.documentElement.scrollWidth > innerWidth,
        starts: {
          words: card.querySelector('p:not(.ab-crash-label)').getBoundingClientRect().left,
          buttons: ink.getBoundingClientRect().left,
        },
        colors: {
          label: color(card.querySelector('.ab-crash-label'), 'color'),
          text: color(card.querySelector('p:not(.ab-crash-label)'), 'color'),
          card: color(card, 'backgroundColor'),
          ink: color(ink, 'color'),
          inkBack: color(ink, 'backgroundColor'),
          plain: color(plain, 'color'),
          plainBack: color(plain, 'backgroundColor'),
        },
        asked: performance.getEntriesByType('resource').map((entry) => entry.name.split('/').pop()),
        fonts: [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family.replaceAll('"', '') + ' ' + font.weight),
      }
    })()`)
    const { colors } = page
    const at = `at ${size.width}px`
    assert.equal(page.scripts, 0, `the page not found runs no script ${at}`)
    assert.ok(page.words.includes(WRONG_ADDRESS), `the page not found says ${page.words} ${at}`)
    assert.ok(!page.words.includes(STRAIGHT), `a straight apostrophe in ${page.words} ${at}`)
    assert.deepEqual(
      page.links.map(({ text, href }) => ({ text, href })),
      [
        { text: 'Go to Discover', href: '/' },
        { text: 'My List', href: '/list' },
      ],
      at,
    )
    for (const link of page.links)
      assert.ok(link.height >= 48, `${link.text} is ${link.height}px tall, under 48px, ${at}`)
    const { card } = page
    assert.ok(
      card.left >= 0 && card.top >= 0 && card.right <= size.width && card.bottom <= size.height,
      `the card isn't whole in the window ${at}: ${JSON.stringify(card)}`,
    )
    assert.equal(page.wide, false, `the page scrolls sideways ${at}`)
    // Its buttons start under its words, as the crash screen's do.
    assert.ok(
      Math.abs(page.starts.buttons - page.starts.words) < 1,
      `the buttons start at ${page.starts.buttons}px, not under the words at ${page.starts.words}px, ${at}`,
    )
    for (const [name, fore, back] of [
      ['label', colors.label, colors.card],
      ['text', colors.text, colors.card],
      ['Go to Discover', colors.ink, colors.inkBack],
      ['My List', colors.plain, colors.plainBack],
    ])
      assert.ok(
        contrast(fore, back) >= 4.5,
        `the ${name}, ${fore} on ${back}, is ${contrast(fore, back).toFixed(2)}:1 ${at}`,
      )
    // The site's fonts, asked for and loaded.
    for (const file of FONTS) assert.ok(page.asked.includes(file), `${file} wasn't asked for ${at}`)
    assert.deepEqual(
      page.fonts.sort(),
      ['Dela Gothic One 400', 'M PLUS Rounded 1c 700', 'M PLUS Rounded 1c 800'],
      `the fonts loaded ${at}`,
    )
  }
})

test('on the page not found, Tab goes to Go to Discover, then My List, each with the site’s 4px ring; a pointer over one deepens its shadow', async () => {
  await load('/404.html', DESKTOP)
  const ring = `(() => {
    const style = getComputedStyle(document.activeElement)
    return [document.activeElement.textContent.trim(), document.activeElement.matches(':focus-visible'), style.outlineStyle, style.outlineWidth, style.outlineColor, style.outlineOffset].join(' ')
  })()`
  await browser.press('Tab')
  assert.equal(await browser.evaluate(ring), 'Go to Discover true solid 4px rgb(255, 45, 85) 3px')
  await browser.press('Tab')
  assert.equal(await browser.evaluate(ring), 'My List true solid 4px rgb(255, 45, 85) 3px')
  // As the site's buttons do: 3px of ink shadow, 6px under a pointer.
  const shadow = `getComputedStyle(document.querySelector('a[href="/list"]')).boxShadow`
  assert.equal(await browser.evaluate(shadow), 'rgb(20, 20, 20) 3px 3px 0px 0px')
  const at = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const { left, top, width, height } = document.querySelector('a[href="/list"]').getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2 }
  })()`)
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
  assert.ok(
    await browser.waitFor(`${shadow} === 'rgb(20, 20, 20) 6px 6px 0px 0px'`, 5_000),
    `under a pointer, My List's shadow is ${await browser.evaluate(shadow)}`,
  )
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 })
})
