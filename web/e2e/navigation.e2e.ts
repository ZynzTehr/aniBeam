// The page's section links (spec §5): the intro's three buttons, which fly into the header as it
// reaches them, and the header's links, which mark the section the visitor is in.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser } from './browser.ts'

let browser: Browser
before(async () => {
  browser = await Browser.open()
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

const DESKTOP = { width: 1440, height: 900 }

// Each of the intro's buttons, My List too: its label, fill and text color.
const BUTTONS = `[...document.querySelectorAll('.ab-intro-actions > *')].map((b) => {
  const style = getComputedStyle(b)
  return { label: b.textContent.replace(/\\s+/g, ' ').trim(), fill: style.backgroundColor, text: style.color }
})`

/** Moves the mouse to the middle of what `selector` finds, as a visitor pointing at it would. */
async function pointAt(selector: string) {
  const { x, y } = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })()`)
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  return { x, y }
}

test('from 900px the intro has four buttons, the three section links and My List’s, sharing one look, white, each turning ink as it is hovered or pressed; My List’s, last, is a link to /list and a Tab stop, with no Soon tag, that goes there with no new page', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  const white = 'rgb(255, 255, 255)'
  const ink = 'rgb(20, 20, 20)'
  const buttons = await browser.evaluate<{ label: string; fill: string; text: string }[]>(BUTTONS)
  assert.deepEqual(
    buttons.map(({ label }) => label),
    ['See what’s trending', 'Pull a random title', 'Browse by decade', 'My List'],
    'the intro’s buttons, in order',
  )
  assert.deepEqual(
    buttons.map(({ fill, text }) => ({ fill, text })),
    [1, 2, 3, 4].map(() => ({ fill: white, text: ink })),
    'the buttons at rest',
  )
  for (const n of [1, 2, 3, 4]) {
    const button = `.ab-intro-actions .ab-btn:nth-child(${n})`
    await pointAt(button)
    const hovered = await browser.evaluate<{ fill: string; text: string }>(
      `(({ backgroundColor, color }) => ({ fill: backgroundColor, text: color }))(getComputedStyle(document.querySelector('${button}')))`,
    )
    assert.deepEqual(hovered, { fill: ink, text: white }, `button ${n} hovered`)
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 890 })
  }
  // Pressed, as on a touch screen, where nothing is hovered: the page's rule for it. (Pressed with
  // a mouse, a button is hovered too; moved away while held, a link starts being dragged.)
  const pressed = await browser.evaluate<string[]>(`[...document.styleSheets].flatMap((sheet) => {
    try { return [...sheet.cssRules] } catch { return [] }
  }).flatMap(function rules(rule) { return [rule, ...[...(rule.cssRules ?? [])].flatMap(rules)] })
    .filter((rule) => rule.selectorText?.split(',').some((s) => s.trim() === '.ab-intro-actions .ab-btn:active'))
    .map((rule) => rule.style.getPropertyValue('background') + ' / ' + rule.style.color)`)
  assert.deepEqual(pressed, ['var(--ink) / rgb(255, 255, 255)'], 'the rule for a pressed button')
  // My List's: a link to its page, the look of the section links beside it, its edge solid and its
  // shadow hard, at their size, reached by Tab, with nothing left of the Soon item it was. Read
  // once its shadow has come back from the hover above.
  await browser.animationsDone()
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const el = document.querySelector('.ab-intro-actions > :last-child'), style = getComputedStyle(el)
      const other = document.querySelector('.ab-intro-actions a').getBoundingClientRect()
      return {
        link: el.matches('a.ab-btn') ? el.getAttribute('href') : 'no link',
        disabled: el.getAttribute('aria-disabled') ?? 'none',
        tabIndex: el.tabIndex,
        tag: el.querySelector('small')?.textContent ?? 'no tag',
        border: style.borderTopStyle,
        shadow: style.boxShadow,
        height: Math.round(el.getBoundingClientRect().height) + ' of ' + Math.round(other.height),
        soon: document.querySelectorAll('.ab-intro .ab-soon').length,
      }
    })()`),
    {
      link: '/list',
      disabled: 'none',
      tabIndex: 0,
      tag: 'no tag',
      border: 'solid',
      shadow: 'rgb(20, 20, 20) 3px 3px 0px 0px',
      height: '48 of 48',
      soon: 0,
    },
    'My List',
  )
  // A plain click on it goes to My List as the header's does, with no new page, which would take
  // the window's mark with it.
  await browser.evaluate(`window.__stayed = true; true`)
  await clickAt('.ab-intro-actions a[href="/list"]')
  assert.ok(await browser.waitFor(`document.getElementById('ab-list')`, 5000), 'no My List')
  assert.deepEqual(
    await browser.evaluate(
      `({ path: location.pathname, stayed: window.__stayed === true, top: scrollY })`,
    ),
    { path: '/list', stayed: true, top: 0 },
    'the intro’s My List clicked',
  )
})

// The header's link marked as the section the visitor is in, by its address, or '' with none.
const CURRENT = `[...document.querySelectorAll('.ab-nav a[aria-current="location"]')].map((a) => a.getAttribute('href')).join(' ')`
const frames = () =>
  browser.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
  )

test('the header marks the section the visitor is in, one at a time, and none above the first; My List, a page of its own, never on Discover', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  assert.equal(await browser.evaluate(CURRENT), '', 'at the top')
  // The header's My List: unmarked and white, wherever the visitor is on Discover.
  const myList = `(() => { const el = document.querySelector('.ab-nav a[href="/list"]'); return [el.getAttribute('aria-current') ?? 'unmarked', getComputedStyle(el).backgroundColor].join(' ') })()`
  for (const id of ['ab-trending', 'pull', 'decades']) {
    await browser.evaluate(
      `document.getElementById('${id}').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
    )
    await frames()
    assert.equal(await browser.evaluate(CURRENT), `#${id}`, `scrolled to #${id}`)
    assert.equal(await browser.evaluate(myList), 'unmarked rgb(255, 255, 255)', `My List at #${id}`)
  }
  await browser.evaluate(`scrollTo(0, 0); true`)
  await frames()
  assert.equal(await browser.evaluate(CURRENT), '', 'back at the top')
})

test('the current section’s link is yellow and raised, turns ink when hovered, and leaves the header its size', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const size = `(() => { const n = document.querySelector('.ab-nav').getBoundingClientRect(); return [document.querySelector('.ab-top').offsetHeight, n.left, n.top, n.width, n.height].map(Math.round).join(' ') })()`
  const before = await browser.evaluate<string>(size)
  await browser.evaluate(
    `document.getElementById('pull').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  await frames()
  const look = `(({ backgroundColor, color, boxShadow, transform }) => ({ fill: backgroundColor, text: color, shadow: boxShadow, transform }))(getComputedStyle(document.querySelector('.ab-nav a[href="#pull"]')))`
  assert.deepEqual(await browser.evaluate(look), {
    fill: 'rgb(255, 212, 0)',
    text: 'rgb(20, 20, 20)',
    shadow: 'rgb(20, 20, 20) 3px 3px 0px 0px',
    transform: 'matrix(1, 0, 0, 1, -2, -2)',
  })
  assert.equal(await browser.evaluate<string>(size), before, 'the header changed size')
  await pointAt('.ab-nav a[href="#pull"]')
  const hovered = await browser.evaluate<{ fill: string; text: string }>(look)
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 890 })
  assert.deepEqual(
    { fill: hovered.fill, text: hovered.text },
    { fill: 'rgb(20, 20, 20)', text: 'rgb(255, 255, 255)' },
    'hovered',
  )
})

test('from 900px the header’s My List is a link to /list: a plain click goes there with no new page, at its top, marked as the page in yellow, the header its size; AniBeam goes back to the top of Discover the same way, emptying the search', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  // At the end of the page, where the intro's buttons have docked and the header's links show. A
  // new page would take the window's mark with it.
  await scrollAndSettle('document.documentElement.scrollHeight')
  await browser.evaluate(`window.__stayed = true; true`)
  const size = `(() => { const n = document.querySelector('.ab-nav').getBoundingClientRect(); return [document.querySelector('.ab-top').offsetHeight, n.left, n.top, n.width, n.height].map(Math.round).join(' ') })()`
  const header = await browser.evaluate<string>(size)
  const where = `(({ backgroundColor, boxShadow }) => ({
    path: location.pathname,
    stayed: window.__stayed === true,
    page: document.getElementById('ab-list') ? 'My List' : document.querySelector('.ab-intro') ? 'Discover' : 'neither',
    top: scrollY,
    myList: (document.querySelector('.ab-nav a[href="/list"]').getAttribute('aria-current') ?? 'unmarked') + ' ' + backgroundColor + ' ' + boxShadow,
    search: document.querySelector('.ab-search textarea').value,
    header: ${size},
  }))(getComputedStyle(document.querySelector('.ab-nav a[href="/list"]')))`
  const plain = 'unmarked rgb(255, 255, 255) none'
  // Each click, then the mouse moved off, so that nothing is read hovered.
  const click = async (selector: string) => {
    await clickAt(selector)
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 890 })
  }
  await click('.ab-nav a[href="/list"]')
  assert.ok(await browser.waitFor(`document.getElementById('ab-list')`, 5000), 'no My List')
  await frames()
  assert.deepEqual(
    await browser.evaluate(where),
    {
      path: '/list',
      stayed: true,
      page: 'My List',
      top: 0,
      myList: 'page rgb(255, 212, 0) rgb(20, 20, 20) 3px 3px 0px 0px',
      search: '',
      header,
    },
    'My List clicked',
  )
  await click('.ab-logo')
  assert.ok(await browser.waitFor(`document.querySelector('.ab-intro')`, 5000), 'no Discover')
  await frames()
  const discover = {
    path: '/',
    stayed: true,
    page: 'Discover',
    top: 0,
    myList: plain,
    search: '',
    header,
  }
  assert.deepEqual(await browser.evaluate(where), discover, 'AniBeam clicked on My List')
  // Searching, partway down the results: AniBeam empties the search, and the intro comes back.
  await browser.search('frieren')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`, 10_000),
  )
  await scrollAndSettle(400)
  await click('.ab-logo')
  assert.ok(await browser.waitFor(`document.querySelector('.ab-intro')`, 5000), 'no intro')
  await frames()
  assert.deepEqual(await browser.evaluate(where), discover, 'AniBeam clicked while searching')
  // Each click put a new history entry: Back returns to My List.
  await browser.evaluate(`history.back(); true`)
  assert.ok(await browser.waitFor(`document.getElementById('ab-list')`, 5000), 'Back')
  assert.deepEqual(
    await browser.evaluate<{ path: string; stayed: boolean }>(
      `({ path: location.pathname, stayed: window.__stayed === true })`,
    ),
    { path: '/list', stayed: true },
    'Back',
  )
})

test('a click on My List or AniBeam with Ctrl, Cmd, Shift or Alt held is left to the browser, in the header, the intro and the phone menu, and a plain one the page takes', async () => {
  // Clicks `link` with `keys` held, and says whether the page took the click for itself (cancelled
  // what the browser would do) and where it is after. Heard last, on the window, which then
  // cancels the click itself, so the browser opens no tab and leaves no page.
  const clicked = (link: string, keys: object) =>
    browser.evaluate<{ taken: boolean; path: string }>(`(() => {
      let taken
      const hear = (event) => { taken = event.defaultPrevented; event.preventDefault() }
      addEventListener('click', hear, { once: true })
      document.querySelector(${JSON.stringify(link)}).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...${JSON.stringify(keys)} }))
      return { taken, path: location.pathname }
    })()`)
  const held = [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]
  for (const [screen, links] of [
    [DESKTOP, ['.ab-nav a[href="/list"]', '.ab-intro-actions a[href="/list"]', '.ab-logo']],
    [{ width: 390, height: 844, phone: true }, ['.ab-drawer a[href="/list"]', '.ab-logo']],
  ] as const) {
    await browser.load({ ...screen, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    for (const link of links)
      for (const keys of held)
        assert.deepEqual(
          await clicked(link, keys),
          { taken: false, path: '/' },
          `${link} at ${screen.width}px, ${JSON.stringify(keys)}`,
        )
    assert.deepEqual(await clicked(links[0], {}), { taken: true, path: '/list' }, 'a plain click')
    assert.deepEqual(await clicked('.ab-logo', {}), { taken: true, path: '/' }, 'AniBeam, plain')
  }
})

// Where a section link followed from My List landed, read once its heading has focus: the address,
// whether the window's mark stayed (a new page takes it), whether the jump was marked as a
// pointer's (lib/jumps.ts), the heading's top against the header's bottom, the set of links shown,
// and the menu, open or shut.
const FROM_LIST = `(() => {
  const focused = document.activeElement
  const top = focused.getBoundingClientRect().top - document.querySelector('.ab-top').getBoundingClientRect().bottom
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 1
  return {
    address: location.pathname + location.hash,
    stayed: window.__stayed === true,
    focus: focused.id,
    jump: focused.dataset.jump ?? 'unmarked',
    at: top >= 0 && top < 40 ? 'just below the header' : atEnd && top >= 40 ? 'below the header, at the end of the page' : Math.round(top) + 'px below the header',
    links: document.querySelector('.ab-app').dataset.links ?? 'none',
    menu: document.querySelector('.ab-drawer').open ? 'open' : 'shut',
  }
})()`

test('on My List the section links lead to Discover’s sections: a click on one goes there with no new page and jumps to its heading, focused, below the header; on a phone the menu’s do the same, keeping their kana; Back returns to My List', async () => {
  const list = new URL('/list', BASE_URL).href
  const seen: Record<string, unknown> = {}
  for (const id of ['ab-trending', 'pull', 'decades']) {
    await browser.load({ ...DESKTOP, reduceMotion: true, url: list })
    assert.ok(await browser.waitFor(`document.getElementById('ab-list')`, 5000), 'no My List')
    if (id === 'ab-trending')
      assert.deepEqual(
        await browser.evaluate(
          `[...document.querySelectorAll('.ab-nav a')].map((a) => a.getAttribute('href'))`,
        ),
        ['/#ab-trending', '/#pull', '/#decades', '/list'],
        'the header’s links on My List',
      )
    await browser.evaluate(`window.__stayed = true; true`)
    await clickAt(`.ab-nav a[href="/#${id}"]`)
    assert.ok(
      await browser.waitFor(`document.activeElement.id === '${id}'`, 5000),
      `#${id}: the click landed at ${await browser.evaluate(`location.pathname + location.hash`)}`,
    )
    await frames()
    seen[id] = await browser.evaluate(FROM_LIST)
  }
  const landed = (id: string, at = 'just below the header') => ({
    address: `/#${id}`,
    stayed: true,
    focus: id,
    jump: 'pointer',
    at,
    links: 'header',
    menu: 'shut',
  })
  const decades = (seen.decades as { at?: string } | undefined)?.at
  assert.deepEqual(
    seen,
    {
      'ab-trending': landed('ab-trending'),
      pull: landed('pull'),
      // Decades, the last section, may be too near the page's end to come up that far.
      decades: landed('decades', decades?.endsWith('end of the page') ? decades : undefined),
    },
    'a header link clicked on My List',
  )
  // A new history entry: Back returns to My List.
  await browser.evaluate(`history.back(); true`)
  assert.ok(
    await browser.waitFor(`location.pathname === '/list' && document.getElementById('ab-list')`),
    'Back didn’t return to My List',
  )
  // The phone's menu: each link with its kana, and a tap on Pull shuts the menu and lands there.
  await browser.load({ ...PHONE, reduceMotion: true, url: list })
  assert.ok(await browser.waitFor(`document.getElementById('ab-list')`, 5000), 'no My List')
  await browser.evaluate(`window.__stayed = true; true`)
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    await tapOn('.ab-burger')
    assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the menu didn’t open')
    assert.deepEqual(
      await browser.evaluate(
        `[...document.querySelectorAll('.ab-drawer nav a')].map((a) => a.getAttribute('href') + ' ' + a.textContent)`,
      ),
      [
        '/#ab-trending Trendingトレンド',
        '/#pull Pullガチャ',
        '/#decades Decadesネンダイ',
        '/list My Listマイリスト',
      ],
      'the menu’s links on My List',
    )
    await tapOn('.ab-drawer a[href="/#pull"]')
    assert.ok(
      await browser.waitFor(`!(${MENU_OPEN}) && document.activeElement.id === 'pull'`, 5000),
      `the tap on Pull landed at ${await browser.evaluate(`location.pathname + location.hash`)}`,
    )
    await frames()
    // Under 900px neither set of links is drawn, whichever data-links names.
    const tapped = await browser.evaluate<Record<string, unknown>>(FROM_LIST)
    const expected: Record<string, unknown> = landed('pull')
    delete tapped.links
    delete expected.links
    assert.deepEqual(tapped, expected, 'the menu’s Pull tapped on My List')
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
})

test('at the end of the page the last section is current, and while searching, a section once it is well in view', async () => {
  await browser.load({ width: 1440, height: 2560, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`)
  await frames()
  assert.equal(await browser.evaluate(CURRENT), '#decades', 'at the end of the page')
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.search('frieren')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`, 10_000),
  )
  await frames()
  assert.equal(await browser.evaluate(CURRENT), '', 'over the results')
  await browser.evaluate(
    `document.getElementById('ab-trending').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  await frames()
  assert.equal(await browser.evaluate(CURRENT), '#ab-trending', 'scrolled down to trending')
})

// Which set of section links shows (data-links, see lib/sectionNav.ts), and whether each is drawn:
// true or false for all of its items, My List with them, and 'partly' for some of them.
const SHOWN = `(() => {
  const shown = (el) => Boolean(el) && getComputedStyle(el).visibility === 'visible'
  const all = (items) =>
    items.length && items.every(shown) ? true : items.some(shown) ? 'partly' : false
  return {
    links: document.querySelector('.ab-app').dataset.links ?? 'none',
    header: all([...document.querySelectorAll('.ab-top .ab-nav > *')]),
    intro: all([...document.querySelectorAll('.ab-intro-actions > *')]),
  }
})()`
// Where the intro's buttons are laid out on the page, and the header's bottom: a fraction of a
// pixel with text spacing (137.19px, say), which the page compares with as it is.
const GEOMETRY = `(() => {
  let top = 0
  for (let el = document.querySelector('.ab-intro-actions'); el; el = el.offsetParent) top += el.offsetTop
  return { top, bottom: document.querySelector('.ab-top').getBoundingClientRect().bottom }
})()`
// The scroll at which the intro's buttons reach the header's bottom.
const DOCK_AT = `(({ top, bottom }) => top - Math.floor(bottom))(${GEOMETRY})`
const scrollAndSettle = async (y: number | string) => {
  await browser.evaluate(`scrollTo(0, ${y}); true`)
  await frames()
}
const TEXT_SPACING = `(() => {
  const style = document.head.appendChild(document.createElement('style'))
  style.textContent = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }'
  return true
})()`

test('from 900px the header’s links, My List too, wait hidden until the intro’s buttons reach the header, and swap back 200px later', async () => {
  for (const [screen, spacing] of [
    [DESKTOP, false],
    [{ width: 1024, height: 600 }, false],
    [{ width: 960, height: 900 }, true],
  ] as const) {
    const at = `${screen.width}px${spacing ? ', text spacing' : ''}`
    await browser.load({ ...screen, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    if (spacing) {
      await browser.evaluate(TEXT_SPACING)
      await frames()
    }
    assert.deepEqual(
      await browser.evaluate(SHOWN),
      { links: 'intro', header: false, intro: true },
      `${at}, at the top`,
    )
    const dockAt = await browser.evaluate<number>(DOCK_AT)
    await scrollAndSettle(dockAt - 1)
    assert.equal(
      (await browser.evaluate<{ links: string }>(SHOWN)).links,
      'intro',
      `${at}, a pixel short`,
    )
    await scrollAndSettle(dockAt)
    assert.deepEqual(
      await browser.evaluate(SHOWN),
      { links: 'header', header: true, intro: false },
      `${at}, docked`,
    )
    // They swap back once their place is 200px below the header, or, on a screen too short for
    // that, where it is at the top of the page.
    const { top, bottom } = await browser.evaluate<{ top: number; bottom: number }>(GEOMETRY)
    const gap = Math.min(200, top - bottom)
    const undockAt = top - Math.ceil(bottom + gap)
    const links = async () => (await browser.evaluate<{ links: string }>(SHOWN)).links
    if (undockAt < dockAt - 100) {
      await scrollAndSettle(dockAt - 100)
      assert.equal(await links(), 'header', `${at}, 100px back up`)
    }
    if (undockAt > 0) {
      await scrollAndSettle(undockAt + 1)
      assert.equal(await links(), 'header', `${at}, a pixel short of the gap`)
    }
    await scrollAndSettle(Math.max(0, undockAt))
    assert.equal(await links(), 'intro', `${at}, at the gap`)
    await scrollAndSettle(dockAt + 300)
    await scrollAndSettle(0)
    assert.equal(
      (await browser.evaluate<{ links: string }>(SHOWN)).links,
      'intro',
      `${at}, back at the top`,
    )
  }
})

test('swapping the links moves nothing: the header, its links and the intro’s buttons keep their place and size', async () => {
  const boxes = `(() => {
    const box = (el) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight].join(',')
    return [document.querySelector('.ab-top').offsetHeight, getComputedStyle(document.documentElement).getPropertyValue('--top-h'),
      ...[...document.querySelectorAll('.ab-top .ab-nav > *, .ab-intro-actions > *')].map(box)].join(' | ')
  })()`
  for (const [screen, spacing] of [
    [DESKTOP, false],
    [{ width: 960, height: 900 }, true],
  ] as const) {
    await browser.watchLayoutShifts()
    await browser.load({ ...screen, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    await browser.landAll()
    if (spacing) {
      await browser.evaluate(TEXT_SPACING)
      await frames()
    }
    const before = await browser.evaluate<string>(boxes)
    const shiftBefore = (await browser.layoutShift()).value
    const dockAt = await browser.evaluate<number>(DOCK_AT)
    for (const y of [dockAt + 10, 0, dockAt + 10, 0]) {
      await scrollAndSettle(y)
      assert.equal(
        await browser.evaluate<string>(boxes),
        before,
        `${screen.width}px at ${y}: something moved`,
      )
    }
    assert.equal(
      (await browser.layoutShift()).value,
      shiftBefore,
      `${screen.width}px: a layout shift`,
    )
  }
})

test('one set of section links shows at a time, to the mouse, the keyboard and screen readers', async () => {
  // Each link to the three sections that is drawn: hidden ones can't be reached or read.
  const drawn = `[...document.querySelectorAll('a[href="#ab-trending"], a[href="#pull"], a[href="#decades"]')].filter((a) => a.checkVisibility({ visibilityProperty: true })).map((a) => a.getAttribute('href')).sort().join(' ')`
  const all = '#ab-trending #decades #pull'
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  assert.equal(await browser.evaluate(drawn), all, 'at the top')
  await scrollAndSettle(await browser.evaluate<number>(DOCK_AT))
  assert.equal(await browser.evaluate(drawn), all, 'docked')
  await scrollAndSettle(0)
  await browser.search('frieren')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`, 10_000),
  )
  assert.equal(await browser.evaluate(drawn), all, 'while searching')
})

test('while searching, the header’s links show, and clearing the search at the top brings the intro’s buttons back with nothing moved', async () => {
  await browser.watchLayoutShifts()
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.search('frieren')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`, 10_000),
  )
  assert.deepEqual(
    await browser.evaluate(SHOWN),
    { links: 'header', header: true, intro: false },
    'while searching',
  )
  const shift = (await browser.layoutShift()).value
  await browser.search('')
  assert.ok(await browser.waitFor(`document.querySelector('.ab-intro-actions')`, 5000))
  await frames()
  assert.deepEqual(
    await browser.evaluate(SHOWN),
    { links: 'intro', header: false, intro: true },
    'cleared',
  )
  assert.ok(
    (await browser.layoutShift()).value - shift < 0.01,
    'clearing the search moved the page',
  )
})

test('a reload partway down the page shows the header’s links from the first frame drawn there', async () => {
  // Each frame's scroll and set, from the page's first moment.
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__frames = []; (function record() { const app = document.querySelector('.ab-app'); window.__frames.push([scrollY, app ? app.dataset.links ?? 'none' : 'no app']); if (window.__frames.length < 120) requestAnimationFrame(record) })()`,
  })
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  const dockAt = await browser.evaluate<number>(DOCK_AT)
  await scrollAndSettle(dockAt + 600)
  await browser.evaluate(`window.__beforeReload = true; true`)
  await browser.send('Page.reload')
  await browser.waitFor(`!window.__beforeReload && window.__frames.length >= 60`, 10_000)
  const recorded = await browser.evaluate<[number, string][]>(`window.__frames`)
  assert.ok(
    recorded.some(([y]) => y >= dockAt + 10),
    'no frame was drawn partway down: the reload didn’t restore the scroll in time',
  )
  const wrong = recorded.filter(([y, links]) => y >= dockAt + 10 && links !== 'header')
  assert.deepEqual(wrong, [], 'frames past the buttons without the header’s links')
})

test('a link that has focus never hides: the set holding it stays until focus leaves', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  const dockAt = await browser.evaluate<number>(DOCK_AT)
  // An intro button with focus, scrolled past the header.
  await browser.evaluate(
    `document.querySelector('.ab-intro-actions a[href="#pull"]').focus({ preventScroll: true }); true`,
  )
  await scrollAndSettle(dockAt + 300)
  assert.deepEqual(
    await browser.evaluate(SHOWN),
    { links: 'intro', header: false, intro: true },
    'an intro button focused',
  )
  await browser.evaluate(`document.activeElement.blur(); true`)
  await frames()
  assert.equal((await browser.evaluate<{ links: string }>(SHOWN)).links, 'header', 'once it left')
  // A header link with focus, scrolled back to the top.
  await browser.evaluate(
    `document.querySelector('.ab-nav a[href="#pull"]').focus({ preventScroll: true }); true`,
  )
  await scrollAndSettle(0)
  assert.deepEqual(
    await browser.evaluate(SHOWN),
    { links: 'header', header: true, intro: false },
    'a header link focused',
  )
  await browser.evaluate(`document.activeElement.blur(); true`)
  await frames()
  assert.equal((await browser.evaluate<{ links: string }>(SHOWN)).links, 'intro', 'once it left')
})

test('under 900px neither the header’s section links nor the intro’s buttons are drawn, at the top, at the end or while searching; the header keeps its size', async () => {
  // The menu holds the links there (see the phone menu's checks below). The intro's buttons stay
  // in the page, for the dock from 900px.
  const drawn = `({
    header: document.querySelector('.ab-top .ab-nav').checkVisibility(),
    intro: document.querySelector('.ab-intro-actions')?.checkVisibility() ?? 'no intro',
  })`
  const header = `(() => { const top = document.querySelector('.ab-top'); return [top.offsetHeight, getComputedStyle(top).position].join(' ') })()`
  for (const screen of [
    { width: 390, height: 844, phone: true },
    { width: 768, height: 1024, phone: true },
    { width: 860, height: 900 },
  ]) {
    await browser.load({ ...screen, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    assert.deepEqual(
      await browser.evaluate(drawn),
      { header: false, intro: false },
      `${screen.width}px, at the top`,
    )
    assert.ok(
      await browser.evaluate(
        `Boolean(document.querySelector('.ab-intro-actions a[href="#pull"]'))`,
      ),
      `${screen.width}px: the intro’s buttons left the page`,
    )
    const atTop = await browser.evaluate<string>(header)
    await scrollAndSettle('document.documentElement.scrollHeight')
    assert.deepEqual(
      await browser.evaluate(drawn),
      { header: false, intro: false },
      `${screen.width}px, at the end`,
    )
    await scrollAndSettle(0)
    await browser.search('frieren')
    assert.ok(
      await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`, 10_000),
    )
    assert.deepEqual(
      await browser.evaluate(drawn),
      { header: false, intro: 'no intro' },
      `${screen.width}px, searching`,
    )
    assert.equal(
      await browser.evaluate<string>(header),
      atTop,
      `${screen.width}px: the header changed`,
    )
    assert.equal(
      atTop,
      '78 sticky',
      `${screen.width}px: the header isn’t one row that stays on the screen`,
    )
  }
})

test('in the gallery, which has no intro, the header’s links all show', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true, url: new URL('/?gallery', BASE_URL).href })
  assert.ok(await browser.waitFor(`document.querySelector('.ab-top .ab-nav a')`, 10_000))
  assert.equal(
    await browser.evaluate(
      `[...document.querySelectorAll('.ab-top .ab-nav a')].every((a) => getComputedStyle(a).visibility === 'visible')`,
    ),
    true,
  )
})

// Pauses the flight's animations, so that a check sees the page end it, not its own landing.
const PAUSE_FLIGHT = `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight')).forEach((a) => a.pause()); true`
// What is left of a flight, paused or not: its animations and its copies.
const FLIGHT_LEFT = `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight')).length + document.querySelectorAll('.ab-flight-chip').length`
// The flight's animations under way: where each runs, its timing, and what its keyframes change.
const FLIGHT_NOW = `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight') && a.playState === 'running').map((a) => {
  const t = a.effect.getTiming()
  return { on: a.effect.target.className, duration: t.duration, delay: t.delay, easing: t.easing,
    changes: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p))))].join(',') }
})`

// How the intro's four buttons are laid out: how many sit in each row, whether two rows' buttons
// line up in columns, which buttons touch a cover of the fan (each cover's box on the screen, which
// holds the whole tilted cover, so this errs on the safe side), whether the fan is beside the
// intro's text (its left edge past the end of every line of it), the headline's size, and whether
// anything runs off the screen.
const INTRO_LAYOUT = `(() => {
  const buttons = [...document.querySelectorAll('.ab-intro-actions > *')].map((el) => el.getBoundingClientRect())
  const tops = [...new Set(buttons.map((b) => Math.round(b.top)))]
  const covers = [...document.querySelectorAll('.ab-intro-cover')].map((el) => el.getBoundingClientRect())
  let textEnd = 0
  for (const el of document.querySelectorAll('.ab-intro-kicker, .ab-intro-title, .ab-intro-lede')) {
    const range = document.createRange()
    range.selectNodeContents(el)
    for (const line of range.getClientRects()) textEnd = Math.max(textEnd, line.right)
  }
  return {
    rows: tops.map((top) => buttons.filter((b) => Math.round(b.top) === top).length).join(' + '),
    columns: tops.length === 2 && Math.abs(buttons[2].left - buttons[0].left) < 1 && Math.abs(buttons[3].left - buttons[1].left) < 1,
    touching: buttons.flatMap((b, i) => covers.some((c) => b.left < c.right && c.left < b.right && b.top < c.bottom && c.top < b.bottom) ? [i + 1] : []),
    beside: Math.min(...covers.map((c) => c.left)) > textEnd,
    headline: parseFloat(getComputedStyle(document.querySelector('.ab-intro-title')).fontSize),
    offScreen: buttons.some((b) => b.left < 0 || b.right > innerWidth) || document.documentElement.scrollWidth > innerWidth,
  }
})()`

test('from 1100px the intro’s four buttons sit in one row, and from 900 to 1099px in two rows of two lined up in columns, never three and one; none touches the cover fan, still beside the text, the headline keeps its size, and nothing runs off the screen', async () => {
  for (const [width, rows] of [
    [900, '2 + 2'],
    [1000, '2 + 2'],
    [1099, '2 + 2'],
    [1100, '4'],
    [1280, '4'],
    [1366, '4'],
    [1440, '4'],
    [1920, '4'],
  ] as const) {
    for (const height of [900, 768]) {
      await browser.load({ width, height, reduceMotion: true })
      assert.ok(await browser.titlesShown())
      const layout = await browser.evaluate<{
        rows: string
        columns: boolean
        touching: number[]
        beside: boolean
        headline: number
        offScreen: boolean
      }>(INTRO_LAYOUT)
      assert.deepEqual(
        {
          ...layout,
          headline: Math.abs(layout.headline - Math.min(92, Math.max(42, width * 0.062))) < 0.01,
        },
        {
          rows,
          columns: rows === '2 + 2',
          touching: [],
          beside: true,
          headline: true,
          offScreen: false,
        },
        `${width}x${height}: the intro's buttons in the wrong rows, out of line, over the covers or off the screen, or the headline resized`,
      )
    }
  }
  // With WCAG's widened text spacing too, the rows may wrap, but never run off the screen or
  // under the covers.
  for (const width of [900, 1100, 1366]) {
    await browser.load({ width, height: 900, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    await browser.evaluate(TEXT_SPACING)
    await frames()
    const { touching, offScreen } = await browser.evaluate<{
      touching: number[]
      offScreen: boolean
    }>(INTRO_LAYOUT)
    assert.deepEqual(
      { touching, offScreen },
      { touching: [], offScreen: false },
      `${width}px with text spacing`,
    )
  }
})

test('with motion allowed, the intro’s four buttons fly into the header as a scroll brings it to them, and back down, landing in place', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  const dockAt = await browser.evaluate<number>(DOCK_AT)
  // Where each copy is drawn to land, against where the link it lands as is: My List's too.
  const landing = `[...document.querySelectorAll('.ab-flight-chip')].map((chip, i) => {
    const link = document.querySelectorAll('.ab-top .ab-nav > *')[i]
    const to = link.getBoundingClientRect(), offset = getComputedStyle(document.querySelector('.ab-flight')).position === 'absolute' ? [scrollX, scrollY] : [0, 0]
    return [parseFloat(chip.style.left) - offset[0] - to.left, parseFloat(chip.style.top) - offset[1] - to.top, parseFloat(chip.style.width) - to.width].map((d) => Math.abs(d) < 1)
  }).flat().every(Boolean)`
  await browser.evaluate(`scrollTo(0, ${dockAt}); true`)
  await frames()
  const mid = await browser.evaluate<{
    links: string
    hidden: boolean
    inert: boolean
    current: boolean
  }>(`({
    links: document.querySelector('.ab-app').dataset.links,
    hidden: document.querySelector('.ab-flight').getAttribute('aria-hidden') === 'true',
    inert: document.querySelector('.ab-flight').inert,
    current: document.querySelector('.ab-flight-chip .ab-flight-pill').classList.contains('is-current'),
  })`)
  assert.deepEqual(mid, { links: 'none', hidden: true, inert: true, current: true }, 'mid-flight')
  assert.equal(
    await browser.evaluate(`document.querySelectorAll('.ab-flight-chip').length`),
    4,
    'the copies flying up',
  )
  assert.equal(await browser.evaluate(landing), true, 'the copies don’t land on the header’s links')
  const flying =
    await browser.evaluate<
      { on: string; duration: number; delay: number; easing: string; changes: string }[]
    >(FLIGHT_NOW)
  assert.deepEqual(
    [
      ...new Set(
        flying
          .filter((a) => a.on === 'ab-flight-chip')
          .map((a) => `${a.duration} ${a.delay} ${a.easing}`),
      ),
    ],
    [
      '420 0 cubic-bezier(0.2, 1.35, 0.35, 1)',
      '420 45 cubic-bezier(0.2, 1.35, 0.35, 1)',
      '420 90 cubic-bezier(0.2, 1.35, 0.35, 1)',
      '420 135 cubic-bezier(0.2, 1.35, 0.35, 1)',
    ],
  )
  // Transforms and opacity, and the clip that keeps the labels inside the pill, on their box only.
  assert.deepEqual([...new Set(flying.map((a) => a.changes))].sort(), [
    'clipPath',
    'opacity',
    'transform',
  ])
  assert.deepEqual(
    [...new Set(flying.filter((a) => a.changes === 'clipPath').map((a) => a.on))],
    ['ab-flight-text'],
  )
  await browser.animationsDone()
  await frames()
  assert.deepEqual(
    await browser.evaluate(SHOWN),
    { links: 'header', header: true, intro: false },
    'landed',
  )
  assert.equal(await browser.evaluate(`document.querySelectorAll('.ab-flight-chip').length`), 0)
  // And back down, onto the intro's buttons, drawn on the page.
  const { top, bottom } = await browser.evaluate<{ top: number; bottom: number }>(GEOMETRY)
  await browser.evaluate(
    `scrollTo(0, ${top - Math.ceil(bottom + Math.min(200, top - bottom))}); true`,
  )
  await frames()
  const back = `[...document.querySelectorAll('.ab-flight-chip')].map((chip, i) => {
    const to = document.querySelectorAll('.ab-intro-actions > *')[i].getBoundingClientRect()
    return Math.abs(parseFloat(chip.style.left) - scrollX - to.left) < 1 && Math.abs(parseFloat(chip.style.top) - scrollY - to.top) < 1
  })`
  assert.deepEqual(
    await browser.evaluate(back),
    [true, true, true, true],
    'the copies don’t land on the intro’s buttons',
  )
  await browser.animationsDone()
  await frames()
  assert.deepEqual(
    await browser.evaluate(SHOWN),
    { links: 'intro', header: false, intro: true },
    'back down',
  )
})

test('from each layout of the intro’s buttons, two rows of two or one row, the four copies start on the buttons and land on the header’s links, and back down', async () => {
  // Each copy at the start of its flight (all paused there) against where it leaves, and where it
  // is drawn to land against where it lands: within a pixel, as [start, landing] for each copy.
  const placed = (leaves: string, lands: string) => `(() => {
    const animations = document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight'))
    for (const a of animations) { a.pause(); a.currentTime = 0 }
    const offset = getComputedStyle(document.querySelector('.ab-flight')).position === 'absolute' ? [scrollX, scrollY] : [0, 0]
    const near = (a, b) => ['left', 'top', 'width', 'height'].every((side) => Math.abs(a[side] - b[side]) < 1)
    return [...document.querySelectorAll('.ab-flight-chip')].map((chip, i) => {
      const from = document.querySelectorAll('${leaves}')[i].getBoundingClientRect()
      const to = document.querySelectorAll('${lands}')[i].getBoundingClientRect()
      const drawn = { left: parseFloat(chip.style.left) - offset[0], top: parseFloat(chip.style.top) - offset[1], width: parseFloat(chip.style.width), height: parseFloat(chip.style.height) }
      return (near(chip.querySelector('.ab-flight-pill').getBoundingClientRect(), from) ? 'starts' : 'starts off') + ', ' + (near(drawn, to) ? 'lands' : 'lands off')
    })
  })()`
  const play = `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight')).forEach((a) => a.play()); true`
  const firstFrame = (y: number) =>
    browser.evaluate(
      `new Promise((resolve) => { scrollTo(0, ${y}); requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))) })`,
    )
  const fine = ['starts, lands', 'starts, lands', 'starts, lands', 'starts, lands']
  for (const width of [1000, 1100, 1366]) {
    await browser.load({ width, height: 900 })
    assert.ok(await browser.titlesShown())
    await browser.landAll()
    await browser.animationsDone()
    await firstFrame(await browser.evaluate<number>(DOCK_AT))
    assert.deepEqual(
      await browser.evaluate(placed('.ab-intro-actions > *', '.ab-top .ab-nav > *')),
      fine,
      `${width}px, docking: a copy doesn't start on its button or land on its link`,
    )
    await browser.evaluate(play)
    await browser.animationsDone()
    await frames()
    assert.deepEqual(
      await browser.evaluate(SHOWN),
      { links: 'header', header: true, intro: false },
      `${width}px, docked`,
    )
    const { top, bottom } = await browser.evaluate<{ top: number; bottom: number }>(GEOMETRY)
    await firstFrame(top - Math.ceil(bottom + Math.min(200, top - bottom)))
    assert.deepEqual(
      await browser.evaluate(placed('.ab-top .ab-nav > *', '.ab-intro-actions > *')),
      fine,
      `${width}px, undocking: a copy doesn't start on its link or land on its button`,
    )
    await browser.evaluate(play)
    await browser.animationsDone()
    await frames()
    assert.deepEqual(
      await browser.evaluate(SHOWN),
      { links: 'intro', header: false, intro: true },
      `${width}px, back down`,
    )
  }
})

test('under reduced motion, from the device or the site’s switch, the sets swap at once, with no flight', async () => {
  for (const how of ['device', 'switch']) {
    await browser.load({ ...DESKTOP, reduceMotion: how === 'device' })
    assert.ok(await browser.titlesShown())
    await browser.landAll()
    if (how === 'switch')
      await browser.evaluate(`document.getElementById('reduce-motion').click(); true`)
    try {
      await browser.animationsDone()
      await browser.evaluate(`scrollTo(0, ${await browser.evaluate<number>(DOCK_AT)}); true`)
      await frames()
      assert.deepEqual(await browser.evaluate(FLIGHT_NOW), [], `${how}: a flight`)
      assert.equal(
        (await browser.evaluate<{ links: string }>(SHOWN)).links,
        'header',
        `${how}: not swapped`,
      )
    } finally {
      // The switch's choice is saved for later visits: off again for the checks after this one,
      // whatever happened.
      if (how === 'switch')
        await browser.evaluate(`document.getElementById('reduce-motion').click(); true`)
    }
  }
})

test('a flight cut short by the switch to reduce motion, or by Tab, lands at once', async () => {
  for (const how of ['switch', 'Tab']) {
    await browser.load(DESKTOP)
    assert.ok(await browser.titlesShown())
    await browser.landAll()
    await browser.animationsDone()
    await browser.evaluate(`scrollTo(0, ${await browser.evaluate<number>(DOCK_AT)}); true`)
    await frames()
    assert.ok(
      (await browser.evaluate<unknown[]>(FLIGHT_NOW)).length > 0,
      `${how}: no flight to cut short`,
    )
    if (how === 'switch')
      await browser.evaluate(`document.documentElement.dataset.motion = 'reduce'; true`)
    else await browser.press('Tab')
    await frames()
    assert.deepEqual(await browser.evaluate(FLIGHT_NOW), [], `${how}: still flying`)
    // Landed: a set shows again, the one the page is at (Tab to the skip link scrolls to the top).
    assert.notEqual(
      (await browser.evaluate<{ links: string }>(SHOWN)).links,
      'none',
      `${how}: not landed`,
    )
  }
})

test('a jump by an intro button swaps the sets at once, with no flight', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.animationsDone()
  await browser.evaluate(
    `document.querySelector('.ab-intro-actions a[href="#pull"]').click(); true`,
  )
  assert.ok(await browser.waitFor(`location.hash === '#pull'`, 5000))
  await frames()
  assert.deepEqual(await browser.evaluate(FLIGHT_NOW), [], 'a flight')
  assert.equal((await browser.evaluate<{ links: string }>(SHOWN)).links, 'header')
  assert.equal(await browser.evaluate(CURRENT), '#pull')
})

// From now on, each set of links the page shows (data-links, or none) as it changes, and whether a
// flight starts (see lib/sectionNav.ts), read by SEEN, with the scroll.
const WATCH_SETS = `(() => {
  window.__seen = { sets: [], flew: false }
  window.__watch?.disconnect()
  window.__watch = new MutationObserver(() => {
    const set = document.querySelector('.ab-app').dataset.links ?? 'none'
    if (window.__seen.sets.at(-1) !== set) window.__seen.sets.push(set)
    if (document.querySelector('.ab-flight')?.hasAttribute('data-flying')) window.__seen.flew = true
  })
  window.__watch.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-links', 'data-flying'] })
  return true
})()`
const SEEN = `({ top: scrollY, ...window.__seen })`

test('AniBeam, clicked or pressed with Enter while the intro’s buttons are docked, goes to the top with the sets swapped at once, with no flight, as a jump does', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  for (const how of ['a click', 'Enter'] as const) {
    await browser.evaluate(
      `document.getElementById('decades').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
    )
    await frames()
    assert.equal((await browser.evaluate<{ links: string }>(SHOWN)).links, 'header', how)
    await browser.evaluate(WATCH_SETS)
    if (how === 'a click') {
      // Pressed and let go a few frames apart, as a hand does: the focus the press gives AniBeam
      // is no longer new as the page scrolls, so the page can't take its scroll for focus's.
      const { x, y } = await middleOf('.ab-logo')
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      const press = { x, y, button: 'left', clickCount: 1 }
      await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...press })
      await frames()
      await frames()
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...press })
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 890 })
    } else {
      // Enter on AniBeam, focused a moment before: no focus moves as the page goes to its top.
      await browser.evaluate(`document.querySelector('.ab-logo').focus(); true`)
      await frames()
      await browser.press('Enter')
    }
    // Longer than a flight lasts.
    await sleep(700)
    assert.deepEqual(
      await browser.evaluate(SEEN),
      { top: 0, sets: ['intro'], flew: false },
      `AniBeam by ${how}`,
    )
  }
})

test('AniBeam clicked while searching brings the intro back in the next frame, the results gone with the search', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.search('frieren')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`, 10_000),
  )
  assert.deepEqual(
    await browser.evaluate(`(async () => {
      document.querySelector('.ab-logo').click()
      await new Promise(requestAnimationFrame)
      return {
        search: document.querySelector('.ab-search textarea').value,
        intro: Boolean(document.querySelector('.ab-intro-actions')),
        results: Boolean(document.querySelector('.ab-results')),
      }
    })()`),
    { search: '', intro: true, results: false },
    'a frame after AniBeam was clicked',
  )
})

test('each flying copy’s shadow fades to the look it lands on, My List’s as a plain link’s does, no copy of it lands yellow, and a dock starts below the header, not over it', async () => {
  // Twice: as the page is, where Trending is the section the visitor is in by the time the
  // buttons dock, and with the sections pushed far down, so that none is yet.
  for (const pushed of [false, true]) {
    const at = pushed ? 'no section reached' : 'Trending reached'
    await browser.load(DESKTOP)
    assert.ok(await browser.titlesShown())
    await browser.landAll()
    await browser.animationsDone()
    if (pushed) {
      await browser.evaluate(
        `document.head.appendChild(document.createElement('style')).textContent = '.ab-intro { margin-bottom: 3000px }'; true`,
      )
      await frames()
    }
    const dockAt = await browser.evaluate<number>(DOCK_AT)
    // Scrolled 30px past the line: the buttons are partly under the header as the flight starts.
    await browser.evaluate(`scrollTo(0, ${dockAt + 30}); true`)
    await frames()
    const flight = `(() => {
      const bottom = document.querySelector('.ab-top').getBoundingClientRect().bottom
      return [...document.querySelectorAll('.ab-flight-chip')].map((chip) => {
        const fade = chip.querySelector('.ab-flight-shadow').getAnimations().find((a) => a.effect.getKeyframes()[0].opacity !== undefined)
        const move = chip.getAnimations()[0].effect.getKeyframes()[0].transform
        const dy = parseFloat(/translate\\([^,]+,\\s*([-\\d.]+)px/.exec(move)[1])
        const top = parseFloat(chip.style.top), height = parseFloat(chip.style.height)
        return {
          shadow: fade.effect.getKeyframes().map((k) => Number(k.opacity)).join(' to '),
          current: chip.querySelector('.ab-flight-pill').classList.contains('is-current'),
          // Where the copy starts: its landing box moved by the first keyframe, its start height
          // the button's (a 48px button lands as a 44px link).
          startsBelow: top + height / 2 + dy - document.querySelector('.ab-intro-actions a').offsetHeight / 2 >= bottom - 0.5,
        }
      })
    })()`
    const docking =
      await browser.evaluate<{ shadow: string; current: boolean; startsBelow: boolean }[]>(flight)
    assert.equal(docking.length, 4, `${at}: not four copies flying up`)
    assert.deepEqual(
      docking.map(({ shadow, current }) => `${current ? 'current' : 'plain'}: ${shadow}`),
      [
        pushed ? 'plain: 1 to 0' : 'current: 1 to 1',
        'plain: 1 to 0',
        'plain: 1 to 0',
        'plain: 1 to 0',
      ],
      `${at}, docking`,
    )
    assert.deepEqual(
      docking.map(({ startsBelow }) => startsBelow),
      [true, true, true, true],
      `${at}: a copy started over the header`,
    )
    await browser.animationsDone()
    const { top, bottom } = await browser.evaluate<{ top: number; bottom: number }>(GEOMETRY)
    await browser.evaluate(
      `scrollTo(0, ${top - Math.ceil(bottom + Math.min(200, top - bottom))}); true`,
    )
    await frames()
    const undocking = await browser.evaluate<{ shadow: string }[]>(flight)
    assert.deepEqual(
      undocking.map(({ shadow }) => shadow),
      [pushed ? '0 to 1' : '1 to 1', '0 to 1', '0 to 1', '0 to 1'],
      `${at}, undocking`,
    )
  }
})

test('a change of width lands a flight under way at once, and a change of height alone doesn’t', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  await browser.evaluate(`scrollTo(0, ${await browser.evaluate<number>(DOCK_AT)}); true`)
  await frames()
  assert.ok((await browser.evaluate<unknown[]>(FLIGHT_NOW)).length > 0, 'no flight')
  // Paused, so that only the page can end it, not its own landing.
  await browser.evaluate(PAUSE_FLIGHT)
  // A browser's toolbar hiding as the page scrolls: only the height changes.
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 840,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await frames()
  assert.ok((await browser.evaluate<number>(FLIGHT_LEFT)) > 0, 'a change of height landed it')
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 800,
    height: 840,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await frames()
  assert.equal(await browser.evaluate(FLIGHT_LEFT), 0, 'narrowed, it is still flying')
  assert.notEqual(
    (await browser.evaluate<{ links: string }>(SHOWN)).links,
    'none',
    'narrowed, no set shows',
  )
})

test('in contrast themes the current section’s link, and My List’s on My List, take the theme’s selection colors, and the focus ring the theme’s text color', async () => {
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'forced-colors', value: 'active' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  })
  try {
    await browser.evaluate(
      `document.getElementById('pull').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
    )
    await frames()
    // The theme's colors, as the page resolves them.
    const colors = `(() => {
      const probe = document.body.appendChild(document.createElement('div'))
      probe.style.cssText = 'forced-color-adjust: none; background: Highlight; color: CanvasText'
      const { backgroundColor, color } = getComputedStyle(probe)
      probe.remove()
      const style = (sel) => getComputedStyle(document.querySelector(sel))
      return {
        highlight: backgroundColor,
        text: color,
        current: style('.ab-nav a[aria-current="location"]').backgroundColor,
        other: style('.ab-nav a[href="#decades"]').backgroundColor,
      }
    })()`
    const seen = await browser.evaluate<{
      highlight: string
      text: string
      current: string
      other: string
    }>(colors)
    assert.equal(seen.current, seen.highlight, 'the current link’s fill')
    assert.notEqual(seen.other, seen.highlight, 'another link’s fill')
    // Reached from the keyboard: Shift+Tab from the Decades link.
    await browser.evaluate(`document.querySelector('.ab-nav a[href="#decades"]').focus(); true`)
    await browser.press('Tab', true)
    const ring = await browser.evaluate<{ name: string; outline: string }>(
      `({ name: document.activeElement.textContent, outline: getComputedStyle(document.activeElement).outlineColor })`,
    )
    assert.deepEqual(ring, { name: 'Pull', outline: seen.text }, 'its focus ring')
    // On My List, its link, marked as the page on screen.
    await browser.evaluate(`document.querySelector('.ab-nav a[href="/list"]').click(); true`)
    assert.ok(await browser.waitFor(`document.getElementById('ab-list')`, 5000), 'no My List')
    await frames()
    assert.equal(
      await browser.evaluate(
        `getComputedStyle(document.querySelector('.ab-nav a[aria-current="page"]')).backgroundColor`,
      ),
      seen.highlight,
      'My List’s fill on My List',
    )
  } finally {
    await browser.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'none' }],
    })
  }
})

test('a tap or click on a section link focuses its heading with no ring, even where the link takes no focus, and Enter with its ring', async () => {
  // Safari, and every browser on an iPhone, doesn't focus a link as it is tapped or clicked, and so
  // counts the heading's focus as the keyboard's; Chrome focuses the link, which hides the ring by
  // itself. So the click here is made as Safari makes it: the link's focus on mousedown cancelled.
  const safari = `document.addEventListener('mousedown', (e) => { if (e.target.closest('a')) e.preventDefault() }, true); true`
  // What has focus, and whether its ring shows: drawn behind it, or in contrast themes its outline.
  const ring = `(() => {
    const focused = document.activeElement
    return { id: focused.id, ring: focused.matches(':focus-visible') && getComputedStyle(focused, '::before').content !== 'none', outline: getComputedStyle(focused).outlineStyle }
  })()`
  for (const contrast of [false, true]) {
    await browser.load({ ...DESKTOP, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    await browser.landAll()
    if (contrast)
      await browser.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'forced-colors', value: 'active' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      })
    try {
      await browser.evaluate(safari)
      const { x, y } = await pointAt('.ab-intro-actions a[href="#decades"]')
      for (const type of ['mousePressed', 'mouseReleased'])
        await browser.send('Input.dispatchMouseEvent', {
          type,
          x,
          y,
          button: 'left',
          clickCount: 1,
        })
      await frames()
      const seen = await browser.evaluate<{ id: string; ring: boolean; outline: string }>(ring)
      assert.deepEqual(
        contrast ? { id: seen.id, outline: seen.outline } : { id: seen.id, ring: seen.ring },
        contrast ? { id: 'decades', outline: 'none' } : { id: 'decades', ring: false },
        contrast ? 'clicked, in a contrast theme' : 'clicked',
      )
    } finally {
      await browser.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'none' }],
      })
    }
  }
  // From the keyboard: Enter on the intro's Pull button.
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.evaluate(
    `document.querySelector('.ab-intro-actions a[href="#pull"]').focus(); true`,
  )
  await browser.press('Enter')
  await frames()
  const keyed = await browser.evaluate<{ id: string; ring: boolean }>(ring)
  assert.deepEqual({ id: keyed.id, ring: keyed.ring }, { id: 'pull', ring: true }, 'Enter')
})

test('a search with no matches links its line to the mood sliders: a click, Enter or a tap on a phone lands on the Pull heading, focused, below the header, with no new page', async () => {
  // Spec §3E's link to Mood, which is Discover's pull machine, below the results on the same page.
  // It is followed as the header's Pull is (see App's go): a new history entry, no new page (the
  // window's mark stays), and a jump that focuses the heading, marked as a pointer's after a click
  // or a tap, with its ring after Enter.
  const link = `.ab-results .ab-note a`
  const line = `(() => {
    const note = document.querySelector('.ab-results .ab-note'), link = note?.querySelector('a')
    return link && { line: note.textContent, link: link.textContent, href: link.getAttribute('href') }
  })()`
  const landed = (jump: string) => ({
    address: '/#pull',
    stayed: true,
    focus: 'pull',
    jump,
    at: 'just below the header',
    links: 'header',
    menu: 'shut',
  })
  const seen: Record<string, unknown> = {}
  for (const how of ['click', 'Enter', 'tap'] as const) {
    if (how === 'tap')
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    try {
      await browser.load({ ...(how === 'tap' ? PHONE : DESKTOP), reduceMotion: true })
      assert.ok(await browser.titlesShown())
      await browser.search('zzqqxx')
      assert.ok(await browser.waitFor(`document.querySelector('${link}')`), `${how}: no link`)
      assert.deepEqual(
        await browser.evaluate(line),
        {
          line: 'No titles found. Try the mood sliders.',
          link: 'Try the mood sliders',
          href: '/#pull',
        },
        `${how}: the results' line`,
      )
      await browser.evaluate(`window.__stayed = true; true`)
      let tappedAt = ''
      if (how === 'click') await clickAt(link)
      else if (how === 'Enter') {
        await browser.evaluate(`document.querySelector('${link}').focus(); true`)
        await browser.press('Enter')
      } else {
        await frames()
        const pos = await middleOf(link)
        tappedAt = await browser.evaluate<string>(
          `(() => { const el = document.elementFromPoint(${pos.x}, ${pos.y}); return ' (' + Math.round(${pos.x}) + ',' + Math.round(${pos.y}) + ' hit ' + (el ? el.tagName + '.' + el.className : 'null') + ', scrollY=' + scrollY + ')' })()`,
        )
        await tap(pos.x, pos.y)
      }
      assert.ok(
        await browser.waitFor(`document.activeElement.id === 'pull'`, 5000),
        `${how}: landed at ${await browser.evaluate(`location.pathname + location.hash + ' active=' + (document.activeElement?.tagName ?? '') + '#' + (document.activeElement?.id ?? '')`)}${tappedAt}`,
      )
      await frames()
      const at = await browser.evaluate<Record<string, unknown>>(FROM_LIST)
      // Under 900px neither set of links is drawn, whichever data-links names.
      if (how === 'tap') delete at.links
      seen[how] = at
    } finally {
      if (how === 'tap')
        await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    }
  }
  const tapped: Record<string, unknown> = landed('pointer')
  delete tapped.links
  assert.deepEqual(
    seen,
    { click: landed('pointer'), Enter: landed('unmarked'), tap: tapped },
    'the link to the mood sliders followed',
  )
})

test('the intro’s buttons are the landmark named Sections, read only while they show, and the header’s links are Site, read only once the buttons have docked, each with My List’s link to /list last; on a phone the menu’s are Sections, My List’s link there too', async () => {
  const landmarks = async () => {
    const { nodes } = await browser.send('Accessibility.getFullAXTree')
    return (nodes as { ignored: boolean; role?: { value: string }; name?: { value: string } }[])
      .filter((n) => !n.ignored && n.role?.value === 'navigation')
      .map((n) => n.name?.value)
      .sort()
  }
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  // One set is read at a time: the header's waits unread, My List too, while the intro's shows.
  assert.deepEqual(await landmarks(), ['Sections'], 'at the top')
  await scrollAndSettle(await browser.evaluate<number>(DOCK_AT))
  assert.deepEqual(await landmarks(), ['Site'], 'docked')
  // The last of each set: the intro's, the header's and the menu's, its kana left out.
  assert.deepEqual(
    await browser.evaluate(
      `(() => { ${TEXT}; return ['.ab-intro nav[aria-label="Sections"]', '.ab-top nav[aria-label="Site"]', '.ab-drawer nav[aria-label="Sections"]'].map((nav) => (({ last }) => last ? text(last) + (last.matches('a[href="/list"]') ? ', a link to /list' : last.matches('.ab-soon[aria-disabled="true"]') ? ', to come' : '') : 'none')({ last: document.querySelector(nav + ' > :last-child') })) })()`,
    ),
    ['My List, a link to /list', 'My List, a link to /list', 'My List, a link to /list'],
    'My List in each',
  )
  // On a phone the links are in the menu: none is read until it opens, and then only its own,
  // inside the menu, the page behind it shut away.
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await scrollAndSettle('document.documentElement.scrollHeight')
  assert.deepEqual(await landmarks(), [], 'a phone, at the end')
  await openMenuByKey()
  assert.deepEqual(await landmarks(), ['Sections'], 'a phone, the menu open')
  assert.ok(
    await browser.evaluate(
      `Boolean(document.querySelector('dialog.ab-drawer[open] nav[aria-label="Sections"]'))`,
    ),
    'the menu’s Sections aren’t inside the open menu',
  )
})

test('mid-flight both sets hide, each copy starts where it leaves, its labels cross the right way, only a dock lands yellow, and My List’s copy, in the others’ look, keeps its one label steady', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  const dockAt = await browser.evaluate<number>(DOCK_AT)
  // Each copy: its labels' opacity at start and end, in the order the copy holds them (the
  // button's, then the link's, or 'steady' for a label that stays), whether it is held at its start
  // during its stagger, and its pill's edge and fill, and its labels' text and color: My List's
  // alike at both ends, so one label.
  const copies = `(() => ({
    layer: getComputedStyle(document.querySelector('.ab-flight')).position,
    hidden: [...document.querySelectorAll('.ab-top .ab-nav > *, .ab-intro-actions > *')].every((el) => getComputedStyle(el).visibility === 'hidden'),
    copies: [...document.querySelectorAll('.ab-flight-chip')].map((chip) => ({
      labels: [...chip.querySelectorAll('.ab-flight-label')].map((label) => label.getAnimations()[0]?.effect.getKeyframes().map((k) => Number(k.opacity)).filter((o, i, all) => i === 0 || i === all.length - 1).join(' to ') ?? 'steady'),
      held: getComputedStyle(chip).transform !== 'none',
      yellow: chip.querySelector('.ab-flight-pill').classList.contains('is-current'),
      look: (({ borderTopStyle, backgroundColor }) => borderTopStyle + ' ' + backgroundColor)(getComputedStyle(chip.querySelector('.ab-flight-pill'))) + ' | ' +
        [...chip.querySelectorAll('.ab-flight-label')].map((label) => label.textContent.replace(/\\s+/g, ' ').trim() + ' ' + getComputedStyle(label).color).join(' / '),
    })),
  }))()`
  // My List's copy, as the others are: a solid white pill, its one label in ink.
  const LIST_COPY = 'solid rgb(255, 255, 255) | My List rgb(20, 20, 20)'
  // The first frame after the scroll, read in the page with the flight paused there, so no time
  // passes between: the third copy's 90ms stagger hasn't run out, so it must wait at its start.
  const firstFrame = (y: number) =>
    browser.evaluate(
      `new Promise((resolve) => { scrollTo(0, ${y}); requestAnimationFrame(() => requestAnimationFrame(() => { ${PAUSE_FLIGHT}; resolve(true) })) })`,
    )
  await firstFrame(dockAt)
  const dock = await browser.evaluate<{
    layer: string
    hidden: boolean
    copies: { labels: string[]; held: boolean; yellow: boolean; look: string }[]
  }>(copies)
  assert.deepEqual(
    {
      layer: dock.layer,
      hidden: dock.hidden,
      labels: dock.copies.map((c) => c.labels.join(', ')),
      held: dock.copies.map((c) => c.held),
      yellow: dock.copies.map((c) => c.yellow),
      myList: dock.copies[3]?.look,
    },
    {
      layer: 'fixed',
      hidden: true,
      labels: ['1 to 0, 0 to 1', '1 to 0, 0 to 1', '1 to 0, 0 to 1', 'steady'],
      held: [true, true, true, true],
      yellow: [true, false, false, false],
      myList: LIST_COPY,
    },
    'docking',
  )
  // Let the paused flight go, and land.
  await browser.evaluate(
    `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight')).forEach((a) => a.play()); true`,
  )
  await browser.animationsDone()
  await frames()
  const { top, bottom } = await browser.evaluate<{ top: number; bottom: number }>(GEOMETRY)
  await firstFrame(top - Math.ceil(bottom + Math.min(200, top - bottom)))
  const undock = await browser.evaluate<{
    layer: string
    hidden: boolean
    copies: { labels: string[]; yellow: boolean; look: string }[]
  }>(copies)
  assert.deepEqual(
    {
      layer: undock.layer,
      hidden: undock.hidden,
      labels: undock.copies.map((c) => c.labels.join(', ')),
      yellow: undock.copies.map((c) => c.yellow),
      myList: undock.copies[3]?.look,
    },
    {
      layer: 'absolute',
      hidden: true,
      labels: ['0 to 1, 1 to 0', '0 to 1, 1 to 0', '0 to 1, 1 to 0', 'steady'],
      yellow: [false, false, false, false],
      myList: LIST_COPY,
    },
    'undocking',
  )
})

test('My List flies by its address: the intro’s link to /list docks into the header’s and back, last, its one label steady, and no copy has the Soon look', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  // The copies, by their labels, each marked if it has the Soon look.
  const copies = `[...document.querySelectorAll('.ab-flight-chip')].map((chip) => [...chip.querySelectorAll('.ab-flight-label')].map((label) => label.textContent).join(' / ') + (chip.querySelector('.is-soon') ? ' (Soon)' : ''))`
  const firstFrame = (y: number) =>
    browser.evaluate(
      `new Promise((resolve) => { scrollTo(0, ${y}); requestAnimationFrame(() => requestAnimationFrame(() => { ${PAUSE_FLIGHT}; resolve(true) })) })`,
    )
  // Each holds the button's label, then the link's, both ways; My List's reads the same at both.
  const expected = [
    'See what’s trending / Trending',
    'Pull a random title / Pull',
    'Browse by decade / Decades',
    'My List',
  ]
  await firstFrame(await browser.evaluate<number>(DOCK_AT))
  assert.deepEqual(await browser.evaluate<string[]>(copies), expected, 'docking')
  await browser.evaluate(
    `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight')).forEach((a) => a.play()); true`,
  )
  await browser.animationsDone()
  await frames()
  const { top, bottom } = await browser.evaluate<{ top: number; bottom: number }>(GEOMETRY)
  await firstFrame(top - Math.ceil(bottom + Math.min(200, top - bottom)))
  assert.deepEqual(await browser.evaluate<string[]>(copies), expected, 'undocking')
})

test('throughout a flight of the four copies each one’s label sits on its middle, shows only inside its pill, crosses with the other without a pile-up, or, reading the same at both ends as My List’s does, stays at full strength; and one landed early holds its look', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  // The paused flight stepped 20ms at a time from its start to just before the last copy lands
  // (all in one go in the page, so it can't land and go between steps), each step measured: what
  // shows of a label (its box, cut to its clip if it has one) must lie on the copy's middle and
  // within its pill, the labels' strengths add up to one at most, a copy whose ends read the same
  // (My List's) shows its label at full strength throughout, with nothing to cross to, and a copy
  // past its own end shows the shadow it lands with.
  const stepped = `(() => {
    const animations = document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight'))
    const end = Math.max(...animations.map((a) => a.effect.getComputedTiming().endTime))
    const problems = []
    const insetOf = (clip, box) => {
      if (!clip.startsWith('inset(')) return box
      const v = clip.slice(6).split(' round')[0].replace(')', '').trim().split(/\\s+/).map(parseFloat)
      const [t, r = t, b = t, l = r] = v
      return { left: box.left + l, right: box.right - r, top: box.top + t, bottom: box.bottom - b }
    }
    for (let t = 0; t < end; t += 20) {
      for (const a of animations) a.currentTime = t
      document.querySelectorAll('.ab-flight-chip').forEach((chip, i) => {
        const pill = chip.querySelector('.ab-flight-pill').getBoundingClientRect()
        const middle = pill.left + pill.width / 2
        const clipper = chip.querySelector('.ab-flight-text')
        const clip = clipper ? insetOf(getComputedStyle(clipper).clipPath, clipper.getBoundingClientRect()) : null
        let strength = 0, strongest = 0
        const labels = [...chip.querySelectorAll('.ab-flight-label')]
        for (const label of labels) {
          const opacity = Number(getComputedStyle(label).opacity)
          strength += opacity
          strongest = Math.max(strongest, opacity)
          if (opacity < 0.02) continue
          const box = label.getBoundingClientRect()
          const off = box.left + box.width / 2 - middle
          if (Math.abs(off) > 1.5) problems.push('t=' + t + ' copy ' + i + ': "' + label.textContent + '" ' + off.toFixed(1) + 'px off its middle')
          const left = clip ? Math.max(box.left, clip.left) : box.left
          const right = clip ? Math.min(box.right, clip.right) : box.right
          if (right > left && (left < pill.left - 0.5 || right > pill.right + 0.5)) problems.push('t=' + t + ' copy ' + i + ': "' + label.textContent + '" shows outside its pill')
        }
        if (strength > 1.02) problems.push('t=' + t + ' copy ' + i + ': labels at ' + strength.toFixed(2) + ' together')
        const texts = new Set(labels.map((label) => label.textContent.replace(/\\s+/g, ' ').trim()))
        if (texts.size === 1 && strongest < 0.98) problems.push('t=' + t + ' copy ' + i + ': "' + [...texts][0] + '" reads the same at both ends, yet shows at ' + strongest.toFixed(2) + ' at most')
        const shadow = chip.querySelector('.ab-flight-shadow')
        const fade = animations.find((a) => a.effect.target === shadow && a.effect.getKeyframes().some((k) => 'opacity' in k))
        const { endTime } = fade.effect.getComputedTiming()
        const last = Number(fade.effect.getKeyframes().at(-1).opacity)
        if (t >= endTime && Math.abs(Number(getComputedStyle(shadow).opacity) - last) > 0.02) problems.push('t=' + t + ' copy ' + i + ': landed, its shadow at ' + getComputedStyle(shadow).opacity + ', not ' + last)
      })
    }
    return problems
  })()`
  const firstFrame = (y: number) =>
    browser.evaluate(
      `new Promise((resolve) => { scrollTo(0, ${y}); requestAnimationFrame(() => requestAnimationFrame(() => { ${PAUSE_FLIGHT}; resolve(true) })) })`,
    )
  const copies = `document.querySelectorAll('.ab-flight-chip').length`
  await firstFrame(await browser.evaluate<number>(DOCK_AT))
  assert.equal(await browser.evaluate(copies), 4, 'not four copies docking')
  assert.deepEqual(await browser.evaluate<string[]>(stepped), [], 'docking')
  await browser.evaluate(
    `document.getAnimations().filter((a) => a.effect?.target?.closest?.('.ab-flight')).forEach((a) => a.play()); true`,
  )
  await browser.animationsDone()
  await frames()
  const { top, bottom } = await browser.evaluate<{ top: number; bottom: number }>(GEOMETRY)
  await firstFrame(top - Math.ceil(bottom + Math.min(200, top - bottom)))
  assert.equal(await browser.evaluate(copies), 4, 'not four copies undocking')
  assert.deepEqual(await browser.evaluate<string[]>(stepped), [], 'undocking')
})

test('focus moved mid-flight by a script lands the flight first', async () => {
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  await browser.evaluate(`scrollTo(0, ${await browser.evaluate<number>(DOCK_AT)}); true`)
  await frames()
  assert.ok((await browser.evaluate<unknown[]>(FLIGHT_NOW)).length > 0, 'no flight')
  // Paused, so that only the page can end it, not its own landing.
  await browser.evaluate(PAUSE_FLIGHT)
  await browser.evaluate(`document.querySelector('.ab-search textarea').focus(); true`)
  await frames()
  assert.equal(await browser.evaluate(FLIGHT_LEFT), 0, 'still flying')
  assert.notEqual((await browser.evaluate<{ links: string }>(SHOWN)).links, 'none')
})

// ---------- Phones: one header row, and the menu that holds the section links ----------

const PHONE = { width: 390, height: 844, phone: true }

/** The middle of what `selector` finds, on the screen; a check fails if nothing matches. */
async function middleOf(selector: string) {
  const at = await browser.evaluate<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    const box = el.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })()`)
  if (!at) assert.fail(`nothing on the page is ${selector}`)
  return at
}

/** Clicks the middle of what `selector` finds with the mouse, as a visitor would. */
async function clickAt(selector: string) {
  const { x, y } = await middleOf(selector)
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  for (const type of ['mousePressed', 'mouseReleased'])
    await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
}

/** A finger's tap at a point on the screen (with touch emulation on). */
async function tap(x: number, y: number) {
  await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
const tapOn = async (selector: string) => {
  const { x, y } = await middleOf(selector)
  await tap(x, y)
}

const MENU_OPEN = `document.querySelector('.ab-drawer')?.open === true`
// Shut, and the menu button says so.
const MENU_SHUT = `!document.querySelector('.ab-drawer').open && document.querySelector('.ab-burger').getAttribute('aria-expanded') === 'false'`

/** Opens the phone menu with a click on its button, at the top of the page, and waits for it. */
async function openMenuByClick() {
  await clickAt('.ab-burger')
  assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the menu didn’t open')
}

/**
 * Opens the phone menu from the keyboard, wherever the page is: down the page a phone's header
 * can be hidden up the screen, where a click can't reach its button.
 */
async function openMenuByKey() {
  await browser.evaluate(
    `document.querySelector('.ab-burger').focus({ preventScroll: true }); true`,
  )
  await browser.press('Enter')
  assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the menu didn’t open')
}

// The text of what has focus, or of `el`, without what is drawn and not read (katakana).
const TEXT = `const text = (el) => { const copy = el.cloneNode(true); copy.querySelectorAll('[aria-hidden="true"], rt').forEach((n) => n.remove()); return copy.textContent.replace(/\\s+/g, ' ').trim() }`

test('from 320 to 899px the header is one 78px row: the menu button and AniBeam at the left, the search bubble at the right gutter, saying Search titles where it fits whole and Search where it doesn’t, with WCAG text spacing too, nothing overlapping or scrolling sideways', async () => {
  const row = `(() => {
    const box = (sel) => {
      const el = document.querySelector(sel)
      if (!el || !el.checkVisibility()) return null
      const { left, right, top, bottom } = el.getBoundingClientRect()
      return { left, right, top, bottom }
    }
    const top = document.querySelector('.ab-top')
    const input = document.querySelector('.ab-search textarea')
    const style = getComputedStyle(input)
    // The width of a text in the box's font, at the spacing a reader may have widened.
    const measure = document.createElement('canvas').getContext('2d')
    measure.font = style.font
    measure.letterSpacing = style.letterSpacing
    measure.wordSpacing = style.wordSpacing
    const width = (text) => measure.measureText(text).width
    return {
      height: top.offsetHeight,
      gutter: parseFloat(getComputedStyle(top).paddingLeft),
      header: box('.ab-top'),
      burger: box('.ab-burger'),
      logo: box('.ab-logo'),
      bubble: box('.ab-bubble-field'),
      placeholder: input.placeholder,
      // Room for the placeholder in the box, against the placeholder's width in the box's font.
      room: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - width(input.placeholder),
      // The room the logo leaves the search, and the bubble Search titles needs at rest: its
      // border, padding and 18px of air, 52px in all, around the text (components.css).
      slot: document.querySelector('.ab-search').getBoundingClientRect().width,
      whole: width('Search titles') + 52,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })()`
  type Box = { left: number; right: number; top: number; bottom: number }
  const searchName = async () => {
    const { nodes } = await browser.send('Accessibility.getFullAXTree')
    return (
      (nodes as { ignored: boolean; role?: { value: string }; name?: { value: string } }[])
        // A textarea, so it can wrap on a phone: a text box of more than one line.
        .filter((n) => !n.ignored && n.role?.value === 'textbox')
        .map((n) => n.name?.value)
    )
  }
  const problems: string[] = []
  // And with WCAG 1.4.12's text spacing, where at 360 and 375px the room beside the logo no
  // longer holds Search titles, the box's only visible label: it was cut to Search.
  for (const [width, spacing] of [
    ...[320, 359, 360, 375, 390, 414, 430, 768, 899].map((width) => [width, false] as const),
    ...[320, 360, 375].map((width) => [width, true] as const),
  ]) {
    await browser.load({ width, height: 844, phone: width < 768, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    if (spacing) {
      await browser.evaluate(TEXT_SPACING)
      await twoFrames()
      await twoFrames()
    }
    const seen = await browser.evaluate<{
      height: number
      gutter: number
      header: Box
      burger: Box | null
      logo: Box
      bubble: Box
      placeholder: string
      room: number
      slot: number
      whole: number
      sideways: number
    }>(row)
    const at = `${width}px${spacing ? ', text spacing' : ''}`
    const { header, burger, logo, bubble, gutter } = seen
    if (seen.height !== 78) problems.push(`${at}: the header is ${seen.height}px tall, not one row`)
    if (!burger) {
      problems.push(`${at}: no menu button is drawn`)
      continue
    }
    if (Math.abs(burger.left - gutter) > 0.5)
      problems.push(
        `${at}: the menu button starts at ${burger.left}px, not at the ${gutter}px gutter`,
      )
    if (logo.left < burger.right + 4 || logo.left > burger.right + 12)
      problems.push(`${at}: AniBeam starts ${logo.left - burger.right}px after the menu button`)
    if (bubble.left < logo.right + 8)
      problems.push(`${at}: the search bubble starts ${bubble.left - logo.right}px after AniBeam`)
    if (Math.abs(bubble.right - (header.right - gutter)) > 0.5)
      problems.push(`${at}: the search bubble ends at ${bubble.right}px, not at the right gutter`)
    for (const [name, box] of [
      ['the menu button', burger],
      ['AniBeam', logo],
      ['the search bubble', bubble],
    ] as const)
      if (box.top < header.top || box.bottom > header.bottom - 4)
        problems.push(`${at}: ${name} sticks out of the header’s row`)
    // Search titles wherever the room holds its bubble, and Search only where it doesn't.
    const fits = seen.slot >= seen.whole
    const placeholder = fits ? 'Search titles' : 'Search'
    if (seen.placeholder !== placeholder)
      problems.push(
        `${at}: the box says "${seen.placeholder}", not "${placeholder}", with ${Math.round(seen.slot)}px beside AniBeam for the ${Math.round(seen.whole)}px Search titles needs`,
      )
    if (seen.room < 0) problems.push(`${at}: the placeholder is cut by ${-seen.room}px`)
    const names = await searchName()
    if (names.join() !== 'Search titles')
      problems.push(`${at}: the search box is read as ${JSON.stringify(names)}`)
    if (seen.sideways > 0) problems.push(`${at}: the page scrolls ${seen.sideways}px sideways`)
  }
  // From 900px the header keeps its links, and has no menu button.
  for (const width of [900, 1440]) {
    await browser.load({ width, height: 900, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    if (await browser.evaluate(`Boolean(document.querySelector('.ab-burger')?.checkVisibility())`))
      problems.push(`${width}px: the menu button is drawn`)
  }
  assert.deepEqual(problems, [], 'the phone header’s row')
})

test('below 320px, as on a phone zoomed to 125% or more, the search takes a row of its own under the menu button and AniBeam, showing its whole placeholder, with WCAG text spacing too; nothing overlaps, the header publishes its height, and nothing shifts as it loads, as a long title is typed, or as the screen turns across 320px', async () => {
  // Safari's page zoom narrows the page: a 375pt iPhone at 125% is 300px wide, a 390pt one at
  // 150% is 260px. Beside the menu button and AniBeam the bubble then had 99px and 59px, and
  // cut its placeholder, the box's only visible label, to "Searc" and "Se".
  await browser.watchLayoutShifts()
  type Box = { left: number; right: number; top: number; bottom: number }
  const look = `(() => {
    const box = (sel) => {
      const { left, right, top, bottom } = document.querySelector(sel).getBoundingClientRect()
      return { left, right, top, bottom }
    }
    const top = document.querySelector('.ab-top')
    const input = ${BOX}
    const style = getComputedStyle(input)
    const measure = document.createElement('canvas').getContext('2d')
    measure.font = style.font
    measure.letterSpacing = style.letterSpacing
    measure.wordSpacing = style.wordSpacing
    return {
      height: top.offsetHeight,
      topH: document.documentElement.style.getPropertyValue('--top-h'),
      gutter: parseFloat(getComputedStyle(top).paddingLeft),
      header: box('.ab-top'),
      burger: box('.ab-burger'),
      logo: box('.ab-logo'),
      bubble: box('.ab-bubble-field'),
      main: Math.round(document.querySelector('#main').getBoundingClientRect().top),
      placeholder: input.placeholder,
      room: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - measure.measureText(input.placeholder).width,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })()`
  type Look = {
    height: number
    topH: string
    gutter: number
    header: Box
    burger: Box
    logo: Box
    bubble: Box
    main: number
    placeholder: string
    room: number
    sideways: number
  }
  const problems: string[] = []
  for (const [width, spacing] of [
    [319, false],
    [300, false],
    [260, false],
    [300, true],
    [260, true],
  ] as const) {
    await browser.load({ width, height: 640, phone: true, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    const at = `${width}px${spacing ? ', text spacing' : ''}`
    if (spacing) {
      await browser.evaluate(TEXT_SPACING)
      await twoFrames()
      await twoFrames()
    } else {
      const shift = await browser.layoutShift()
      if (shift.value > 0)
        problems.push(
          `${at}: the page shifted ${shift.value} as it loaded: ${JSON.stringify(shift)}`,
        )
    }
    const seen = await browser.evaluate<Look>(look)
    const { header, burger, logo, bubble, gutter } = seen
    const firstRow = Math.max(burger.bottom, logo.bottom)
    if (bubble.top < firstRow + 4)
      problems.push(
        `${at}: the search bubble starts ${bubble.top - firstRow}px below the menu button and AniBeam, not on a row of its own`,
      )
    if (Math.abs(bubble.left - gutter) > 0.5)
      problems.push(
        `${at}: the search bubble starts at ${bubble.left}px, not at the ${gutter}px gutter`,
      )
    if (bubble.right > width - gutter + 0.5)
      problems.push(`${at}: the search bubble ends at ${bubble.right}px, past the right gutter`)
    if (logo.left < burger.right + 4 || logo.right > width - gutter)
      problems.push(
        `${at}: AniBeam runs from ${logo.left} to ${logo.right}px, over the menu button or the gutter`,
      )
    for (const [name, box] of [
      ['the menu button', burger],
      ['AniBeam', logo],
      ['the search bubble', bubble],
    ] as const)
      if (box.top < header.top || box.bottom > header.bottom - 4)
        problems.push(`${at}: ${name} sticks out of the header`)
    if (seen.placeholder !== 'Search titles')
      problems.push(`${at}: the box says "${seen.placeholder}", not "Search titles"`)
    if (seen.room < 0) problems.push(`${at}: the placeholder is cut by ${-seen.room}px`)
    if (seen.topH !== `${seen.height}px`)
      problems.push(
        `${at}: the header is ${seen.height}px tall, but publishes --top-h ${seen.topH}`,
      )
    if (seen.sideways > 0) problems.push(`${at}: the page scrolls ${seen.sideways}px sideways`)
    // The bubble still hangs over the page as it grows: the header and the page hold still.
    if (spacing) continue
    await browser.evaluate(`${BOX}.focus(); true`)
    await browser.send('Input.insertText', { text: LONG_TITLE })
    await twoFrames()
    const typed = await browser.evaluate<Look>(look)
    if (typed.height !== seen.height || typed.topH !== seen.topH || typed.main !== seen.main)
      problems.push(
        `${at}: typing a long title moved the header from ${seen.height} to ${typed.height}px (--top-h ${typed.topH}) and the page from ${seen.main} to ${typed.main}px`,
      )
    await browser.evaluate(`${BOX}.blur(); true`)
  }
  // Turned, the header takes its one row again at once, saying Search, and back its second.
  await browser.load({ width: 300, height: 640, phone: true, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  const shift = (await browser.layoutShift()).value
  for (const [width, rows, placeholder] of [
    [340, 'one 78px row', 'Search'],
    [300, 'two rows', 'Search titles'],
  ] as const) {
    await browser.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 640,
      deviceScaleFactor: 2,
      mobile: true,
    })
    await twoFrames()
    // The header hears the new width a frame or more later on a busy machine. One that never
    // takes its rows, or keeps the other placeholder, still fails, once the wait ends.
    await browser.waitFor(
      `(() => { const seen = ${look}; return (${width} < 320 ? seen.height > 78 : seen.height === 78) && seen.topH === seen.height + 'px' && seen.placeholder === '${placeholder}' })()`,
      5000,
    )
    const seen = await browser.evaluate<Look>(look)
    const tall = width < 320 ? seen.height > 78 : seen.height === 78
    if (!tall || seen.topH !== `${seen.height}px` || seen.placeholder !== placeholder)
      problems.push(
        `turned to ${width}px: the header is ${seen.height}px tall (--top-h ${seen.topH}) and says "${seen.placeholder}", not ${rows} saying "${placeholder}"`,
      )
  }
  const turned = (await browser.layoutShift()).value - shift
  if (turned > 0) problems.push(`the page shifted ${turned} as the screen turned`)
  assert.deepEqual(problems, [], 'the narrowest header')
})

test('on a phone the menu button opens the menu, a modal panel from the left with the three section links and My List last, each with its kana, focus on the first link and the page held still', async () => {
  await browser.watchLayoutShifts()
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const button = `(() => {
    const b = document.querySelector('.ab-burger')
    return b && { name: b.getAttribute('aria-label'), expanded: b.getAttribute('aria-expanded'), controls: b.getAttribute('aria-controls'), popup: b.getAttribute('aria-haspopup') }
  })()`
  assert.deepEqual(
    await browser.evaluate(button),
    { name: 'Menu', expanded: 'false', controls: 'ab-menu', popup: 'dialog' },
    'the menu button, shut',
  )
  const shift = (await browser.layoutShift()).value
  await openMenuByClick()
  assert.equal(
    (await browser.evaluate<{ expanded: string }>(button)).expanded,
    'true',
    'the menu button, open',
  )
  const menu = await browser.evaluate(`(() => {
    ${TEXT}
    const dialog = document.querySelector('.ab-drawer')
    const panel = dialog.getBoundingClientRect()
    return {
      id: dialog.id,
      modal: dialog.matches(':modal'),
      left: Math.round(dialog.querySelector('.ab-drawer-page').getBoundingClientRect().left),
      right: Math.round(panel.right),
      top: Math.round(panel.top),
      height: Math.round(panel.height),
      items: [...dialog.querySelectorAll('nav > *')].map((el) => text(el) + (el.matches('a[href]') ? ' to ' + el.getAttribute('href') : el.getAttribute('aria-disabled') === 'true' ? ' (disabled)' : '')),
      kana: [...dialog.querySelectorAll('nav > *')].map((el) => el.querySelector('[aria-hidden="true"]')?.textContent ?? 'none'),
      edges: [...dialog.querySelectorAll('nav > *')].map((el) => getComputedStyle(el).borderTopStyle),
      focus: text(document.activeElement),
      ring: document.activeElement.matches(':focus-visible'),
      locked: getComputedStyle(document.body).overflow,
    }
  })()`)
  assert.deepEqual(menu, {
    id: 'ab-menu',
    modal: true,
    left: 0,
    right: 320,
    top: 0,
    height: 844,
    items: ['Trending to #ab-trending', 'Pull to #pull', 'Decades to #decades', 'My List to /list'],
    kana: ['トレンド', 'ガチャ', 'ネンダイ', 'マイリスト'],
    edges: ['solid', 'solid', 'solid', 'solid'],
    focus: 'Trending',
    ring: false,
    locked: 'hidden',
  })
  const { nodes } = await browser.send('Accessibility.getFullAXTree')
  const dialogs = (
    nodes as { ignored: boolean; role?: { value: string }; name?: { value: string } }[]
  )
    .filter((n) => !n.ignored && n.role?.value === 'dialog')
    .map((n) => n.name?.value)
  assert.deepEqual(dialogs, ['Menu'], 'the menu, as screen readers name it')
  // A wheel and a finger's scroll over the dimmed page leave the page where it was.
  await browser.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: 370,
    y: 500,
    deltaX: 0,
    deltaY: 400,
  })
  await browser.send('Input.synthesizeScrollGesture', {
    x: 370,
    y: 700,
    yDistance: -400,
    speed: 2000,
    gestureSourceType: 'default',
  })
  await frames()
  assert.equal(await browser.evaluate('scrollY'), 0, 'the page scrolled under the menu')
  await browser.press('Escape')
  assert.ok(await browser.waitFor(MENU_SHUT, 2000), 'Esc left the menu open')
  assert.equal((await browser.layoutShift()).value, shift, 'the menu moved the page')
})

test('on a phone the menu shuts on its X, on a tap on the dimmed page and on Esc, handing focus back to the menu button, with no ring after a tap, and the page where it was, partway down it', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    const seen: Record<string, unknown> = {}
    for (const how of ['its X', 'a tap on the dimmed page', 'Esc']) {
      // Partway down the page, its header back on a scroll up: a lock that put the page back at
      // its top as the menu shut would throw the visitor there.
      await headerBackAt(1200)
      await tapOn('.ab-burger')
      assert.ok(await browser.waitFor(MENU_OPEN, 2000), `${how}: the menu didn’t open`)
      if (how === 'its X') await tapOn('.ab-drawer .ab-close')
      else if (how === 'Esc') await browser.press('Escape')
      else await tap(375, 600)
      await browser.waitFor(MENU_SHUT, 2000)
      await frames()
      seen[how] = await browser.evaluate(`({
        open: document.querySelector('.ab-drawer').open,
        expanded: document.querySelector('.ab-burger').getAttribute('aria-expanded'),
        focus: document.activeElement.getAttribute('aria-label'),
        ring: document.activeElement.matches(':focus-visible'),
        y: scrollY,
        locked: getComputedStyle(document.body).overflow === 'hidden',
      })`)
    }
    const shut = {
      open: false,
      expanded: 'false',
      focus: 'Menu',
      ring: false,
      y: 1200,
      locked: false,
    }
    assert.deepEqual(
      seen,
      {
        'its X': shut,
        'a tap on the dimmed page': shut,
        // A key shut it: the button shows its ring, for the keyboard.
        Esc: { ...shut, ring: true },
      },
      'the menu shut, but not as it should, or not with the page where it was',
    )
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
})

test('a tap on a menu link, made as Safari makes it, shuts the menu and lands its section 96px down, its heading focused and marked as a pointer’s jump, with no ring; Enter on one keeps the ring, unmarked', async () => {
  // Safari, and every browser on an iPhone, doesn't focus a link as it is tapped, and so counts
  // the heading's focus as the keyboard's; Chrome focuses the link, which hides the ring by
  // itself. So each tap here is made as Safari makes it: the link's focus on mousedown cancelled.
  const safari = `document.addEventListener('mousedown', (e) => { if (e.target.closest('a')) e.preventDefault() }, true); true`
  // What has focus, whether its ring shows (drawn behind a heading), whether lib/jumps.ts marked
  // its jump as a pointer's, and where the heading is.
  const landed = `(() => {
    const focused = document.activeElement
    const top = Math.round(focused.getBoundingClientRect().top)
    const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 1
    return {
      open: document.querySelector('.ab-drawer').open,
      focus: focused.id,
      ring: focused.matches(':focus-visible') && getComputedStyle(focused, '::before').content !== 'none',
      jump: focused.dataset.jump ?? 'unmarked',
      at: top === 96 ? '96px down' : atEnd && top > 96 ? '96px down or lower, at the end of the page' : top + 'px down',
      hash: location.hash,
    }
  })()`
  const seen: Record<string, unknown> = {}
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    for (const id of ['ab-trending', 'pull', 'decades']) {
      await browser.load({ ...PHONE, reduceMotion: true })
      assert.ok(await browser.titlesShown())
      await browser.landAll()
      await browser.evaluate(safari)
      await tapOn('.ab-burger')
      assert.ok(await browser.waitFor(MENU_OPEN, 2000), `#${id}: the menu didn’t open`)
      await tapOn(`.ab-drawer a[href="#${id}"]`)
      await browser.waitFor(`!(${MENU_OPEN}) && document.activeElement.id === '${id}'`, 2000)
      await frames()
      seen[id] = await browser.evaluate(landed)
    }
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
  const tapped = (id: string, at = '96px down') => ({
    open: false,
    focus: id,
    ring: false,
    jump: 'pointer',
    at,
    hash: `#${id}`,
  })
  const decades = (seen.decades as { at?: string } | undefined)?.at
  assert.deepEqual(
    seen,
    {
      'ab-trending': tapped('ab-trending'),
      pull: tapped('pull'),
      // Decades, the last section, may be too near the page's end to come up that far.
      decades: tapped('decades', decades?.startsWith('96px down') ? decades : '96px down'),
    },
    'a tapped menu link landed its section wrong, or showed its heading’s ring',
  )
  // From the keyboard: Enter on the menu button opens it on its first link, with its ring, and
  // Enter on Pull jumps there, the heading with its ring.
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.evaluate(`document.querySelector('.ab-burger').focus(); true`)
  await browser.press('Enter')
  assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'Enter didn’t open the menu')
  assert.deepEqual(
    await browser.evaluate(
      `(() => { ${TEXT}; return { focus: text(document.activeElement), ring: document.activeElement.matches(':focus-visible') } })()`,
    ),
    { focus: 'Trending', ring: true },
    'opened with Enter',
  )
  await browser.press('Tab')
  await browser.press('Enter')
  await browser.waitFor(`!(${MENU_OPEN}) && document.activeElement.id === 'pull'`, 2000)
  await frames()
  const keyed = await browser.evaluate<{
    focus: string
    ring: boolean
    jump: string
    open: boolean
  }>(landed)
  assert.deepEqual(
    { open: keyed.open, focus: keyed.focus, ring: keyed.ring, jump: keyed.jump },
    { open: false, focus: 'pull', ring: true, jump: 'unmarked' },
    'Enter on Pull',
  )
})

test('a tap on the menu’s My List shuts the menu and lands on /list with no new page, at its top, the page free; there the menu marks My List as the page, in yellow with its thick edge, and opens on it', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  // Partway down Discover, its header back on a scroll up. A new page would take the window's mark
  // with it.
  await headerBackAt(1200)
  await browser.evaluate(`window.__stayed = true; true`)
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    await tapOn('.ab-burger')
    assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the menu didn’t open')
    await tapOn('.ab-drawer a[href="/list"]')
    assert.ok(
      await browser.waitFor(`document.getElementById('ab-list')`, 5000),
      'the tap didn’t land on My List',
    )
    await frames()
    assert.deepEqual(
      await browser.evaluate(`({
        path: location.pathname,
        stayed: window.__stayed === true,
        open: document.querySelector('.ab-drawer').open,
        expanded: document.querySelector('.ab-burger').getAttribute('aria-expanded'),
        locked: getComputedStyle(document.body).overflow === 'hidden',
        top: scrollY,
      })`),
      { path: '/list', stayed: true, open: false, expanded: 'false', locked: false, top: 0 },
      'the tap on My List',
    )
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
  await openMenuByKey()
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const current = [...document.querySelectorAll('.ab-drawer a[aria-current]')]
      return {
        current: current.map((a) => a.getAttribute('href') + ' ' + a.getAttribute('aria-current')),
        fill: current[0] && getComputedStyle(current[0]).backgroundColor,
        edge: current[0] && getComputedStyle(current[0]).borderLeftWidth,
        others: [...document.querySelectorAll('.ab-drawer nav a:not([aria-current])')].map((a) => getComputedStyle(a).backgroundColor),
        focus: document.activeElement.getAttribute('href'),
      }
    })()`),
    {
      current: ['/list page'],
      fill: 'rgb(255, 212, 0)',
      edge: '12px',
      others: ['rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'],
      focus: '/list',
    },
    'the menu on My List',
  )
  await browser.press('Escape')
  assert.ok(await browser.waitFor(MENU_SHUT, 2000), 'Esc left the menu open')
})

test('the menu marks the section the visitor is in, in yellow, and opens on its link', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.evaluate(
    `document.getElementById('pull').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  await frames()
  await openMenuByKey()
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const current = [...document.querySelectorAll('.ab-drawer a[aria-current="location"]')]
      return {
        current: current.map((a) => a.getAttribute('href')),
        fill: current[0] && getComputedStyle(current[0]).backgroundColor,
        others: [...document.querySelectorAll('.ab-drawer nav a:not([aria-current])')].map((a) => getComputedStyle(a).backgroundColor),
        focus: document.activeElement.getAttribute('href'),
      }
    })()`),
    {
      current: ['#pull'],
      fill: 'rgb(255, 212, 0)',
      others: ['rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'],
      focus: '#pull',
    },
  )
})

test('with motion allowed the menu slides in from the left and back out; under reduced motion, the device’s or the site’s, it fades in and out in 150 ms without moving', async () => {
  // The menu's own transitions under way, of what moves it or fades it.
  const moving = `document.querySelector('.ab-drawer').getAnimations().filter((a) => ['transform', 'opacity'].includes(a.transitionProperty)).map((a) => a.transitionProperty + ' ' + a.effect.getTiming().duration).sort().join(', ')`
  const seen: Record<string, unknown> = {}
  for (const motion of ['allowed', 'reduced on the device', 'reduced on the site']) {
    await browser.load({ ...PHONE, reduceMotion: motion === 'reduced on the device' })
    assert.ok(await browser.titlesShown())
    if (motion === 'reduced on the site')
      await browser.evaluate(`document.documentElement.dataset.motion = 'reduce'; true`)
    await browser.animationsDone()
    await clickAt('.ab-burger')
    const opening = await browser.evaluate<string>(moving)
    await browser.waitFor(`document.querySelector('.ab-drawer').getAnimations().length === 0`, 2000)
    await browser.press('Escape')
    const closing = await browser.evaluate<string>(moving)
    await browser.waitFor(`document.querySelector('.ab-drawer').getAnimations().length === 0`, 2000)
    seen[motion] = { opening, closing }
  }
  const still = { opening: 'opacity 150', closing: 'opacity 150' }
  assert.deepEqual(seen, {
    allowed: { opening: 'transform 320', closing: 'transform 200' },
    'reduced on the device': still,
    'reduced on the site': still,
  })
})

test('in contrast themes the menu button and the menu keep their edges, and the menu marks the current link in the theme’s selection colors', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.evaluate(
    `document.getElementById('pull').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  await frames()
  await browser.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'forced-colors', value: 'active' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  })
  try {
    await frames()
    const burger = await browser.evaluate<string>(
      `getComputedStyle(document.querySelector('.ab-burger')).borderTopStyle`,
    )
    await openMenuByKey()
    const seen = await browser.evaluate(`(() => {
      const probe = document.body.appendChild(document.createElement('div'))
      probe.style.cssText = 'forced-color-adjust: none; background: Highlight'
      const highlight = getComputedStyle(probe).backgroundColor
      probe.remove()
      const dialog = document.querySelector('.ab-drawer')
      const style = (sel) => getComputedStyle(dialog.querySelector(sel))
      return {
        edge: getComputedStyle(dialog).borderRightStyle,
        current: style('a[aria-current="location"]').backgroundColor === highlight,
        other: style('a[href="#decades"]').backgroundColor === highlight,
        links: [...dialog.querySelectorAll('nav > *')].map((el) => getComputedStyle(el).borderTopStyle),
        burst: getComputedStyle(dialog.querySelector('.ab-drawer-page'), '::after').content,
      }
    })()`)
    assert.deepEqual(
      { burger, ...(seen as object) },
      {
        burger: 'solid',
        edge: 'solid',
        current: true,
        other: false,
        links: ['solid', 'solid', 'solid', 'solid'],
        burst: 'none',
      },
    )
  } finally {
    await browser.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'none' }],
    })
  }
})

test('the menu shuts as the page widens to 900px, on Back, and as the address goes to a section', async () => {
  const shut = `({ open: document.querySelector('.ab-drawer').open, locked: getComputedStyle(document.body).overflow === 'hidden', expanded: document.querySelector('.ab-burger').getAttribute('aria-expanded') })`
  const seen: Record<string, unknown> = {}
  // Widened: the menu button is gone, so focus goes to the logo.
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await openMenuByClick()
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1024,
    height: 844,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await browser.waitFor(MENU_SHUT, 2000)
  seen.widened = {
    ...(await browser.evaluate<object>(shut)),
    focus: await browser.evaluate(`document.activeElement.className`),
  }
  // Back.
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.evaluate(`history.pushState(history.state, '', location.href); true`)
  await openMenuByClick()
  await browser.evaluate(`history.back(); true`)
  await browser.waitFor(MENU_SHUT, 2000)
  seen.back = await browser.evaluate(shut)
  // A change of address to a section.
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await openMenuByClick()
  await browser.evaluate(`location.hash = '#decades'; true`)
  await browser.waitFor(MENU_SHUT, 2000)
  seen.address = await browser.evaluate(shut)
  const closed = { open: false, locked: false, expanded: 'false' }
  assert.deepEqual(seen, {
    widened: { ...closed, focus: 'ab-logo' },
    back: closed,
    address: closed,
  })
})

// ---------- Phones: the menu's swipes ----------

/**
 * A finger's swipe through `path` ([x, y, ms] each: where it touches down, then each move), lifted
 * `hold` ms after the last. Each touch is stamped with its time, so the page reads the same speed
 * however fast the browser takes them: the last stamped now, the rest before it. `mid` runs at the
 * middle move, with the finger still down.
 */
async function swipe(path: [number, number, number][], { hold = 0, mid = async () => {} } = {}) {
  const end = path[path.length - 1][2] + hold
  const base = Date.now() / 1000 - end / 1000
  const point = ([x, y]: [number, number, number]) => [{ x, y }]
  await browser.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: point(path[0]),
    timestamp: base + path[0][2] / 1000,
  })
  for (let i = 1; i < path.length; i++) {
    await browser.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: point(path[i]),
      timestamp: base + path[i][2] / 1000,
    })
    if (i === Math.ceil((path.length - 1) / 2)) await mid()
  }
  await browser.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: base + end / 1000,
  })
}

/** A straight swipe from (x, y), `dx` across and `dy` down over `ms`, in `steps` even moves. */
const line = (x: number, y: number, dx: number, dy: number, ms: number, steps = 8) =>
  Array.from(
    { length: steps + 1 },
    (_, i) =>
      [x + (dx * i) / steps, y + (dy * i) / steps, (ms * i) / steps] as [number, number, number],
  )

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Turns on touch for the check, and off again after it, whatever happens. */
async function withTouch(check: () => Promise<void>) {
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    await check()
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
}

// The menu's state, what has focus and whether it shows its ring.
const MENU_STATE = `(() => {
  ${TEXT}
  return {
    open: document.querySelector('.ab-drawer').open,
    expanded: document.querySelector('.ab-burger').getAttribute('aria-expanded'),
    focus: document.activeElement === document.body ? 'the page' : document.activeElement.getAttribute('aria-label') ?? text(document.activeElement),
    ring: document.activeElement.matches(':focus-visible'),
  }
})()`
// How far across the menu's panel is drawn from where it rests, in whole pixels.
const PANEL_SHIFT = `Math.round(new DOMMatrix(getComputedStyle(document.querySelector('.ab-drawer')).transform).e)`

test('on a phone a rightward swipe that starts on the header row opens the menu, from the menu button, AniBeam or the air beside the search, far and slow or short and quick', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const header = await browser.evaluate<{
    y: number
    air: number
    logo: number
    burger: number
  }>(`(() => {
    const box = (sel) => document.querySelector(sel).getBoundingClientRect()
    const top = box('.ab-top')
    return {
      y: top.top + 39,
      air: (box('.ab-logo').right + box('.ab-bubble-field').left) / 2,
      logo: box('.ab-logo').left + box('.ab-logo').width / 2,
      burger: box('.ab-burger').left + box('.ab-burger').width / 2,
    }
  })()`)
  const { y } = header
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    for (const [how, path] of [
      ['80px from the menu button, slowly', line(header.burger, y, 80, 0, 400)],
      ['80px from AniBeam, slowly', line(header.logo, y, 80, 0, 400)],
      ['80px from the air beside the search, slowly', line(header.air, y, 80, 0, 400)],
      ['a quick 30px flick from AniBeam', line(header.logo, y, 30, 0, 45, 3)],
    ] as const) {
      await swipe([...path])
      await browser.waitFor(MENU_OPEN, 1000)
      await frames()
      seen[how] = await browser.evaluate(MENU_STATE)
      await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
      await browser.waitFor(MENU_SHUT, 1000)
      // Past the 500 ms in which a click is taken for the swipe's own.
      await sleep(550)
    }
  })
  // Opened by a finger: on the first link, with no ring.
  const opened = { open: true, expanded: 'true', focus: 'Trending', ring: false }
  assert.deepEqual(seen, {
    '80px from the menu button, slowly': opened,
    '80px from AniBeam, slowly': opened,
    '80px from the air beside the search, slowly': opened,
    'a quick 30px flick from AniBeam': opened,
  })
})

test('a swipe on the header row never opens the menu from the screen’s left edge, the search bubble, a short slow drag, a slant, a drag up the screen (which scrolls the page), with a mouse, or from 900px', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const at = await browser.evaluate<{ logo: number; bubble: number }>(`(() => {
    const box = (sel) => document.querySelector(sel).getBoundingClientRect()
    return { logo: box('.ab-logo').left + box('.ab-logo').width / 2, bubble: box('.ab-bubble-field').left + 20 }
  })()`)
  // The header's row leaves sideways drags to the page's script, and up and down drags and pinch
  // zoom to the browser; so does the menu.
  const touch = await browser.evaluate(
    `['.ab-top', '.ab-drawer'].map((sel) => getComputedStyle(document.querySelector(sel)).touchAction)`,
  )
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    for (const [how, path] of [
      ['from 12px in', line(12, 39, 100, 0, 300)],
      ['from 22px in', line(22, 39, 100, 0, 300)],
      ['from the search bubble', line(at.bubble, 39, 100, 0, 300)],
      ['a slow 30px drag', line(at.logo, 39, 30, 0, 600)],
      ['a slant, 60px across and 40px down', line(at.logo, 20, 60, 40, 200)],
      ['a drag up the screen', line(at.logo, 70, 10, -60, 200)],
    ] as const) {
      await scrollAndSettle(0)
      await swipe([...path])
      await sleep(300)
      seen[how] = {
        open: await browser.evaluate(MENU_OPEN),
        scrolled: (await browser.evaluate<number>('scrollY')) > 0,
      }
      await browser.evaluate(
        `document.querySelector('.ab-drawer').close(); document.activeElement.blur(); true`,
      )
    }
  })
  // A mouse drag across the air beside the search, as a laptop with a narrow window might make.
  // (From the air, not AniBeam: a mouse drags a link away, as a link to drop somewhere.)
  await scrollAndSettle(0)
  const air = await browser.evaluate<number>(
    `(document.querySelector('.ab-logo').getBoundingClientRect().right + document.querySelector('.ab-bubble-field').getBoundingClientRect().left) / 2`,
  )
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: air, y: 39 })
  await browser.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: air,
    y: 39,
    button: 'left',
    clickCount: 1,
  })
  for (let i = 1; i <= 8; i++)
    await browser.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: air + i * 10,
      y: 39,
      button: 'left',
      buttons: 1,
    })
  await browser.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: air + 80,
    y: 39,
    button: 'left',
    clickCount: 1,
  })
  await sleep(300)
  seen['with a mouse'] = { open: await browser.evaluate(MENU_OPEN), scrolled: false }
  // From 900px, where the header holds the links and no menu button.
  await browser.load({ width: 1024, height: 768, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await withTouch(async () => {
    await swipe(line(200, 40, 120, 0, 300))
    await sleep(300)
  })
  seen['at 1024px'] = { open: await browser.evaluate(MENU_OPEN), scrolled: false }
  const still = { open: false, scrolled: false }
  assert.deepEqual(
    { touch, ...seen },
    {
      touch: ['pan-y pinch-zoom', 'pan-y pinch-zoom'],
      'from 12px in': still,
      'from 22px in': still,
      'from the search bubble': still,
      'a slow 30px drag': still,
      'a slant, 60px across and 40px down': still,
      'a drag up the screen': { open: false, scrolled: true },
      'with a mouse': still,
      'at 1024px': still,
    },
  )
})

/**
 * Scrolls what `selector` finds to the middle of a phone's screen and gives a point on it to swipe
 * from: below the header, 40px or more in from the left edge, with room for a 120px swipe right,
 * where a touch lands on it (`bare`: on it and on nothing inside it, as on empty paper).
 */
async function pointOn(selector: string, bare = false) {
  const at = await browser.evaluate<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    el.scrollIntoView({ block: 'center' })
    const box = el.getBoundingClientRect()
    for (let y = Math.max(box.top + 10, 120); y < Math.min(box.bottom - 10, innerHeight - 20); y += 10)
      for (let x = Math.max(box.left + 10, 40); x <= Math.min(box.right - 10, innerWidth - 140); x += 10) {
        const hit = document.elementFromPoint(x, y)
        if (${bare} ? hit === el : el.contains(hit)) return { x, y }
      }
    return null
  })()`)
  if (!at) assert.fail(`nothing on the screen is ${selector} to swipe from`)
  await frames()
  return at
}

const STRIP_ROW = '.ab-strip-row:not(.ab-strip-grid)'

test('on a phone a clearly sideways swipe to the right anywhere on the page opens the menu: on a trending panel, the pull machine, the decades’ heading or the intro’s empty paper, far and slow or short and quick, and no title card opens; on a mood slider it moves the slider instead', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    for (const [how, selector, bare, dx, ms, steps] of [
      ['100px on a trending panel, slowly', '.ab-page .ab-panel:nth-child(2)', false, 100, 400, 8],
      [
        'a quick 30px flick on a trending panel',
        '.ab-page .ab-panel:nth-child(3)',
        false,
        30,
        45,
        3,
      ],
      ['100px on the pull machine', '.ab-machine', false, 100, 400, 8],
      ['100px on the decades’ heading', '#decades', false, 100, 400, 8],
      ['100px on the intro’s empty paper', '.ab-intro', true, 100, 400, 8],
    ] as const) {
      const { x, y } = await pointOn(selector, bare)
      await swipe(line(x, y, dx, 0, ms, steps))
      await browser.waitFor(MENU_OPEN, 1000)
      await frames()
      const { open, expanded, ring } = await browser.evaluate<Record<string, unknown>>(MENU_STATE)
      seen[how] = {
        open,
        expanded,
        ring,
        card: await browser.evaluate(`Boolean(document.querySelector('.ab-card[open]'))`),
      }
      await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
      await browser.waitFor(MENU_SHUT, 1000)
      // Past the 500 ms in which a click is taken for the swipe's own.
      await sleep(550)
    }
    // A drag along a mood slider, from its middle stop (no preference), moves the slider a stop
    // or more, and the menu stays shut: lib/swipe.ts leaves range inputs to the browser.
    const energy = `document.querySelector('.ab-pull input[type="range"]')`
    const at = await browser.evaluate<{ x: number; y: number }>(`(() => {
      const input = ${energy}
      input.scrollIntoView({ block: 'center' })
      const r = input.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })()`)
    await frames()
    await swipe(line(at.x, at.y, 100, 0, 400, 8))
    await sleep(550)
    seen['100px along a mood slider'] = {
      open: await browser.evaluate(MENU_OPEN),
      moved: await browser.evaluate(`Number(${energy}.value) > 0`),
    }
    await browser.evaluate(`document.querySelector('.ab-reset').click(); true`)
  })
  // Opened by a finger, so with no ring.
  const opened = { open: true, expanded: 'true', ring: false, card: false }
  assert.deepEqual(seen, {
    '100px along a mood slider': { open: false, moved: true },
    '100px on a trending panel, slowly': opened,
    'a quick 30px flick on a trending panel': opened,
    '100px on the pull machine': opened,
    '100px on the decades’ heading': opened,
    '100px on the intro’s empty paper': opened,
  })
})

test('a swipe on the page never opens the menu from the decade strip, which it scrolls, the screen’s left 24px, a slant, a drag up the screen or a scroll whose first move hooks right, which scroll the page, with text selected before or during it, across the open title card, with a second finger down, in a pinch, on a pinch-zoomed page panned to its edge, or from 900px; one the system cancels leaves the bars upright', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const seen: Record<string, unknown> = {}
  // Whether a case opened the menu, which is then shut again, so it can't hide the next case.
  const opened = async () => {
    const open = await browser.evaluate<boolean>(MENU_OPEN)
    if (open) {
      await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
      await sleep(550)
    }
    return open
  }
  await withTouch(async () => {
    // The decade strip, scrolled along first, so a swipe right has somewhere to take it back.
    await browser.evaluate(`document.querySelector('${STRIP_ROW}').scrollLeft = 400; true`)
    await sleep(300)
    const strip = await pointOn(STRIP_ROW)
    const along = `document.querySelector('${STRIP_ROW}').scrollLeft`
    const before = await browser.evaluate<number>(along)
    const onStrip = await browser.evaluate<boolean>(
      `document.querySelector('${STRIP_ROW}').contains(document.elementFromPoint(${strip.x}, ${strip.y}))`,
    )
    await swipe(line(strip.x, strip.y, 120, 0, 400), { hold: 200 })
    await sleep(500)
    seen['120px right on the decade strip'] = {
      'from the strip': onStrip,
      open: await opened(),
      'scrolled the strip back': (await browser.evaluate<number>(along)) < before,
    }
    // On the trending panels' page.
    const panel = await pointOn('.ab-page .ab-panel:nth-child(2)')
    for (const [how, path] of [
      ['from 12px in', line(12, panel.y, 100, 0, 300)],
      ['from 22px in', line(22, panel.y, 100, 0, 300)],
      ['a slant, 60px across and 40px down', line(panel.x, panel.y, 60, 40, 200)],
    ] as const) {
      await swipe([...path])
      await sleep(300)
      seen[how] = { open: await opened() }
    }
    // With text selected, a drag may be moving the selection's ends: it is the browser's.
    await browser.evaluate(
      `getSelection().selectAllChildren(document.querySelector('.ab-page h2')); true`,
    )
    await swipe(line(panel.x, panel.y, 100, 0, 300))
    await sleep(300)
    seen['with text selected'] = { open: await opened() }
    await browser.evaluate(`getSelection().removeAllRanges(); true`)
    const y = await browser.evaluate<number>('scrollY')
    await swipe(line(panel.x, panel.y, 40, -200, 300), { hold: 200 })
    await sleep(300)
    seen['a drag up the screen, 40px across'] = {
      open: await opened(),
      'scrolled the page': (await browser.evaluate<number>('scrollY')) > y,
    }
    // A scroll whose first move hooks right, as a thumb's can, past the 10px that decide a
    // swipe's way (and Chrome's own slop, inside which it holds moves back, as iOS doesn't), then
    // goes up the screen still drifting right: it scrolls the page, and the drift never opens it.
    const hooked: [string, [number, number][]][] = [
      [
        'a scroll hooking 18px right, then 300px up drifting 36px right',
        [[18, -2], ...Array.from({ length: 10 }, () => [3.6, -30] as [number, number])],
      ],
      [
        'a scroll drifting 20px right, then 250px up drifting 40px right',
        [
          [4, 0],
          [4, -1],
          [4, -1],
          [4, -1],
          [4, -1],
          ...Array.from({ length: 10 }, () => [4, -25] as [number, number]),
        ],
      ],
    ]
    for (const [how, moves] of hooked) {
      const from = await pointOn('.ab-page .ab-panel:nth-child(2)')
      const path: [number, number, number][] = [[from.x, Math.max(from.y, 400), 0]]
      for (const [dx, dy] of moves) {
        const [x0, y0, t0] = path[path.length - 1]
        path.push([x0 + dx, y0 + dy, t0 + 30])
      }
      const before = await browser.evaluate<number>('scrollY')
      await swipe(path, { hold: 200 })
      await sleep(300)
      seen[how] = {
        open: await opened(),
        'scrolled the page': (await browser.evaluate<number>('scrollY')) > before,
      }
    }
    // Text selected while the finger is down, as a long press selects a word, the drag then
    // moving the selection's end: the browser's, so the swipe ends there.
    const press = await pointOn('.ab-page .ab-panel:nth-child(2)')
    await swipe(
      [
        [press.x, press.y, 0],
        [press.x + 4, press.y, 100],
        [press.x + 100, press.y, 300],
      ],
      {
        hold: 100,
        mid: async () => {
          await browser.evaluate(
            `getSelection().selectAllChildren(document.querySelector('.ab-page h2')); true`,
          )
        },
      },
    )
    await sleep(300)
    seen['text selected mid-swipe, as by a long press'] = { open: await opened() }
    await browser.evaluate(`getSelection().removeAllRanges(); true`)
    // A swipe the system takes, as iOS's Back or an alert does, cancelled 30px across, short of
    // the 48px that open the menu: the bars, leaning into it, stand upright again.
    const cancelAt = await pointOn('.ab-page .ab-panel:nth-child(2)')
    const finger = (dx: number) => [{ id: 1, x: cancelAt.x + dx, y: cancelAt.y }]
    const pull = `document.querySelector('.ab-top').style.getPropertyValue('--pull')`
    await touches([
      ['touchStart', finger(0), 0],
      ['touchMove', finger(15), 80],
      ['touchMove', finger(30), 160],
    ])
    const leaning = await browser.evaluate<string>(pull)
    await touches([['touchCancel', [], 0]])
    await sleep(300)
    seen['a swipe the system cancels, 30px across'] = {
      leaning,
      open: await opened(),
      pull: await browser.evaluate(pull),
    }
    // The title card, opened by a tap on a panel: a swipe across it is the card's.
    await tapOn('.ab-page .ab-panel:nth-child(2) .ab-link')
    assert.ok(
      await browser.waitFor(`Boolean(document.querySelector('.ab-card[open]'))`, 2000),
      'the title card didn’t open',
    )
    await swipe(line(60, 400, 120, 0, 300))
    await sleep(300)
    seen['across the title card'] = {
      open: await opened(),
      card: await browser.evaluate(`Boolean(document.querySelector('.ab-card[open]'))`),
    }
    await browser.evaluate(`document.querySelector('.ab-card[open]')?.close(); true`)
    await sleep(550)
    // A second finger laid down mid-swipe and held: with two fingers down, a move of either is a
    // pinch, the browser's zoom, even with the other still, so the swipe ends.
    const held = await pointOn('.ab-page .ab-panel:nth-child(2)')
    const first = (dx: number) => ({ id: 1, x: held.x + dx, y: held.y })
    const thumb = { id: 2, x: 330, y: 100 }
    await touches([
      ['touchStart', [first(0)], 0],
      ['touchMove', [first(10)], 80],
      ['touchMove', [first(20)], 160],
      ['touchMove', [first(30)], 240],
      ['touchStart', [first(30), thumb], 300],
      ['touchMove', [first(60), thumb], 380],
      ['touchMove', [first(90), thumb], 460],
      ['touchEnd', [], 560],
    ])
    await sleep(400)
    seen['a second finger laid down mid-swipe and held'] = {
      open: await opened(),
      pull: await browser.evaluate(pull),
    }
    await pinch(0.2)
    await sleep(300)
    // A pinch whose first finger goes 100px right, the second 100px left: the browser's zoom.
    const pinchAt = await pointOn('.ab-page .ab-panel:nth-child(2)')
    const fingers = (i: number) => [
      { id: 1, x: 200 + i * 12.5, y: pinchAt.y },
      { id: 2, x: 150 - i * 12.5, y: pinchAt.y },
    ]
    await touches([
      ['touchStart', fingers(0).slice(0, 1), 0],
      ['touchStart', fingers(0), 30],
      ...Array.from(
        { length: 8 },
        (_, i) => ['touchMove', fingers(i + 1), 60 + i * 30] as [string, Finger[], number],
      ),
      ['touchEnd', [], 330],
    ])
    await sleep(400)
    seen['a pinch, its first finger going right'] = { open: await opened() }
    await pinch(0.2)
    await sleep(300)
    // Pinch-zoomed in, a sideways drag pans the page instead. Panned first to the zoomed view's
    // left edge, where a drag right has no more to pan, so the finger goes on across the screen
    // and only the zoomed rule keeps the menu shut, then and as it pans.
    await pointOn('.ab-page .ab-panel:nth-child(2)')
    await pinch(2.5)
    const left = () => browser.evaluate<number>('Math.round(visualViewport.offsetLeft)')
    let panning = false
    for (let i = 0; i < 6 && (await left()) > 0; i++) {
      await swipe(line(60, 400, 250, 0, 600), { hold: 200 })
      await sleep(300)
      panning = (await opened()) || panning
    }
    const edge = await left()
    await swipe(line(60, 400, 120, 0, 600), { hold: 200 })
    await sleep(400)
    seen['zoomed in'] = { 'at its left edge': edge === 0, open: (await opened()) || panning }
    await pinch(0.4)
  })
  // From 900px, where the header holds the links and there is no menu.
  await browser.load({ width: 1024, height: 768, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await withTouch(async () => {
    await swipe(line(200, 500, 120, 0, 300))
    await sleep(300)
  })
  seen['at 1024px'] = { open: await opened() }
  const still = { open: false }
  assert.deepEqual(seen, {
    '120px right on the decade strip': {
      'from the strip': true,
      open: false,
      'scrolled the strip back': true,
    },
    'from 12px in': still,
    'from 22px in': still,
    'a slant, 60px across and 40px down': still,
    'with text selected': still,
    'a drag up the screen, 40px across': { open: false, 'scrolled the page': true },
    'a scroll hooking 18px right, then 300px up drifting 36px right': {
      open: false,
      'scrolled the page': true,
    },
    'a scroll drifting 20px right, then 250px up drifting 40px right': {
      open: false,
      'scrolled the page': true,
    },
    'text selected mid-swipe, as by a long press': still,
    'a swipe the system cancels, 30px across': { leaning: '0.625', open: false, pull: '' },
    'across the title card': { open: false, card: true },
    'a second finger laid down mid-swipe and held': { open: false, pull: '' },
    'a pinch, its first finger going right': still,
    'zoomed in': { 'at its left edge': true, open: false },
    'at 1024px': still,
  })
})

test('a click straight after the swipe that opened the menu, where the finger lifted, does nothing, on the header, the open menu’s link or the dimmed page; a tap a moment later works as ever', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const logo = await browser.evaluate<number>(
    `(({ left, width }) => left + width / 2)(document.querySelector('.ab-logo').getBoundingClientRect())`,
  )
  await browser.evaluate(`window.__beforeClick = true`)
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    await swipe(line(logo, 39, 80, 0, 160))
    // Stands in for a click a browser may send where the finger lifted (Chrome sends none after a
    // finger that moved, so a check can't make one): on AniBeam, a link to the page's top.
    await browser.evaluate(`document.querySelector('.ab-logo').click(); true`)
    await sleep(300)
    seen.straight = {
      open: await browser.evaluate(MENU_OPEN),
      samePage: await browser.evaluate(`window.__beforeClick === true`),
    }
    await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
    await sleep(600)
    await tapOn('.ab-burger')
    seen.later = { open: await browser.waitFor(MENU_OPEN, 1000) }
    await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
    await sleep(600)
    // From a trending panel, the finger lifting over the open menu: a click on its first link,
    // and one on the dimmed page beside it, each do nothing, the menu's own handlers included,
    // which would shut it (and the link jump).
    const panel = await pointOn('.ab-page .ab-panel:nth-child(2)')
    const address = await browser.evaluate<string>('location.href')
    await swipe(line(panel.x, panel.y, 80, 0, 160))
    await browser.evaluate(`(() => {
      const click = (el, x, y) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
      const link = document.querySelector('.ab-drawer nav a')
      const box = link.getBoundingClientRect()
      click(link, box.left + 10, box.top + 10)
      click(document.querySelector('.ab-drawer'), innerWidth - 10, 400)
      return true
    })()`)
    await sleep(300)
    seen['from a panel, then on the menu’s link and the dimmed page'] = {
      open: await browser.evaluate(MENU_OPEN),
      sameAddress: (await browser.evaluate<string>('location.href')) === address,
    }
  })
  assert.deepEqual(seen, {
    straight: { open: true, samePage: true },
    later: { open: true },
    'from a panel, then on the menu’s link and the dimmed page': { open: true, sameAddress: true },
  })
})

test('dragging the open menu left moves it with the finger, and only a little to the right; a short slow drag springs back, and past 30% of its width or on a quick flick it shuts, focus going back to the menu button with no ring', async () => {
  await browser.load(PHONE)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  const seen: Record<string, unknown> = {}
  const open = async () => {
    await tapOn('.ab-burger')
    assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the menu didn’t open')
    await browser.waitFor(`document.querySelector('.ab-drawer').getAnimations().length === 0`, 2000)
  }
  const settle = () =>
    browser.waitFor(`document.querySelector('.ab-drawer').getAnimations().length === 0`, 2000)
  await withTouch(async () => {
    // First, on the page as it loaded: opened by a swipe on the header, not a tap, then dragged
    // shut. No tap anywhere yet, and still no ring on the menu button.
    const logo = await browser.evaluate<number>(
      `(({ left, width }) => left + width / 2)(document.querySelector('.ab-logo').getBoundingClientRect())`,
    )
    await swipe(line(logo, 39, 80, 0, 400))
    assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the swipe didn’t open the menu')
    await settle()
    await swipe(line(250, 400, -120, 0, 800))
    await browser.waitFor(MENU_SHUT, 2000)
    await settle()
    await frames()
    seen['swiped open, dragged shut'] = await browser.evaluate(MENU_STATE)
    // Past the 500 ms in which a click is taken for the swipe's own.
    await sleep(550)
    await open()
    // Sampled halfway: 40px left of 80, then 50px right of 100.
    let left = 0
    let right = 0
    await swipe(line(250, 400, -80, 0, 800), {
      mid: async () => {
        await frames()
        left = await browser.evaluate<number>(PANEL_SHIFT)
      },
    })
    await settle()
    await swipe(line(150, 400, 100, 0, 400), {
      mid: async () => {
        await frames()
        right = await browser.evaluate<number>(PANEL_SHIFT)
      },
    })
    await settle()
    seen.following = {
      left,
      right: right > 0 && right < 30 ? 'a little' : right,
      open: await browser.evaluate(MENU_OPEN),
    }
    // 40px over 600 ms, let go: back where it rests.
    await swipe(line(250, 400, -40, 0, 600))
    await settle()
    seen['a short slow drag'] = {
      open: await browser.evaluate(MENU_OPEN),
      shift: await browser.evaluate(PANEL_SHIFT),
      drag: await browser.evaluate(
        `document.querySelector('.ab-drawer').style.getPropertyValue('--drag')`,
      ),
    }
    // Up and down in the panel: it stays.
    await swipe(line(200, 600, 5, -200, 300))
    await settle()
    seen['a drag up and down'] = { open: await browser.evaluate(MENU_OPEN) }
    // 120px of its 320 over 800 ms, and 60px in 60 ms.
    for (const [how, path] of [
      ['past 30%, slowly', line(250, 400, -120, 0, 800)],
      ['a quick 60px flick', line(250, 400, -60, 0, 60, 4)],
    ] as const) {
      await swipe([...path])
      await browser.waitFor(MENU_SHUT, 2000)
      await settle()
      await frames()
      seen[how] = await browser.evaluate(MENU_STATE)
      await open()
    }
    await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
  })
  const shut = { open: false, expanded: 'false', focus: 'Menu', ring: false }
  assert.deepEqual(seen, {
    following: { left: -40, right: 'a little', open: true },
    'a short slow drag': { open: true, shift: 0, drag: '' },
    'a drag up and down': { open: true },
    'past 30%, slowly': shut,
    'a quick 60px flick': shut,
    'swiped open, dragged shut': shut,
  })
})

test('under reduced motion, the device’s or the site’s, the menu doesn’t follow the finger, but a swipe on the header still opens it and a drag left still shuts it', async () => {
  const seen: Record<string, unknown> = {}
  for (const motion of ['reduced on the device', 'reduced on the site']) {
    await browser.load({ ...PHONE, reduceMotion: motion === 'reduced on the device' })
    assert.ok(await browser.titlesShown())
    if (motion === 'reduced on the site')
      await browser.evaluate(`document.documentElement.dataset.motion = 'reduce'; true`)
    await browser.landAll()
    const logo = await browser.evaluate<number>(
      `(({ left, width }) => left + width / 2)(document.querySelector('.ab-logo').getBoundingClientRect())`,
    )
    await withTouch(async () => {
      await swipe(line(logo, 39, 80, 0, 400))
      const opened = await browser.waitFor(MENU_OPEN, 1000)
      await browser.waitFor(
        `document.querySelector('.ab-drawer').getAnimations().length === 0`,
        2000,
      )
      let shift: unknown = null
      await swipe(line(250, 400, -150, 0, 800), {
        mid: async () => {
          await frames()
          shift = await browser.evaluate(PANEL_SHIFT)
        },
      })
      const shut = await browser.waitFor(MENU_SHUT, 2000)
      await frames()
      // Swiped open and dragged shut, no tap anywhere: focus back on Menu, with no ring.
      const { focus, ring } = await browser.evaluate<{ focus: string; ring: boolean }>(MENU_STATE)
      seen[motion] = { opened, shift, shut, focus, ring }
    })
  }
  const still = { opened: true, shift: 0, shut: true, focus: 'Menu', ring: false }
  assert.deepEqual(seen, { 'reduced on the device': still, 'reduced on the site': still })
})

type Finger = { id: number; x: number; y: number }

/**
 * Two fingers' touches in turn: each step its kind, the fingers down after it (for a lift, the
 * finger lifted, or none for all of them) and its time in ms, stamped as swipe() stamps them, so
 * the page reads the same speeds.
 */
async function touches(steps: [string, Finger[], number][]) {
  const base = Date.now() / 1000 - steps[steps.length - 1][2] / 1000
  for (const [type, touchPoints, ms] of steps)
    await browser.send('Input.dispatchTouchEvent', {
      type,
      touchPoints,
      timestamp: base + ms / 1000,
    })
}

/** The first finger from (x, y), `dx` across in 8 moves 80 ms apart, the last at 640 ms. */
const firstFinger = (x: number, y: number, dx: number): [string, Finger[], number][] =>
  Array.from({ length: 9 }, (_, i) => [
    i ? 'touchMove' : 'touchStart',
    [{ id: 1, x: x + (dx * i) / 8, y }],
    i * 80,
  ])

test('a second finger laid on the open menu as the first drags it changes nothing: the panel springs back or shuts as the first finger leaves it, whichever lifts first; on the header, a tap of a second finger mid-swipe leaves the swipe to open the menu, the bars upright after', async () => {
  await browser.load(PHONE)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  const settled = () =>
    browser.waitFor(`document.querySelector('.ab-drawer').getAnimations().length === 0`, 2000)
  const drawer = `(() => {
    const dialog = document.querySelector('.ab-drawer')
    return {
      open: dialog.open,
      shift: ${PANEL_SHIFT},
      dragging: dialog.classList.contains('is-dragging'),
      drag: dialog.style.getPropertyValue('--drag'),
    }
  })()`
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    for (const [how, dx, firstUp] of [
      ['72px left, the second finger lifted first', -72, false],
      ['72px left, the first finger lifted first', -72, true],
      ['150px left, the second finger lifted first', -150, false],
      ['150px left, the first finger lifted first', -150, true],
    ] as const) {
      if (!(await browser.evaluate(MENU_OPEN))) {
        await sleep(550)
        await tapOn('.ab-burger')
        assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the menu didn’t open')
      }
      await settled()
      // The first finger drags, the second touches down lower on the panel and both stay still
      // (so no pinch), then one lifts, and the other 200 ms later: no speed left, so only how
      // far the first finger went decides.
      const first = { id: 1, x: 250 + dx, y: 400 }
      const second = { id: 2, x: 200, y: 600 }
      await touches([
        ...firstFinger(250, 400, dx),
        ['touchStart', [first, second], 700],
        ['touchEnd', [firstUp ? first : second], 800],
        ['touchEnd', [], 1000],
      ])
      await settled()
      await frames()
      seen[how] = await browser.evaluate(drawer)
    }
    if (await browser.evaluate(MENU_OPEN))
      await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
    await browser.waitFor(MENU_SHUT, 2000)
    await sleep(550)
    // On the header: the first finger goes 30px right from AniBeam, short of the 48px that
    // opens the menu, a second taps the air beside the search, then the first goes on to 80px.
    const { logo, air } = await browser.evaluate<{ logo: number; air: number }>(`(() => {
      const box = (sel) => document.querySelector(sel).getBoundingClientRect()
      return { logo: box('.ab-logo').left + box('.ab-logo').width / 2, air: (box('.ab-logo').right + box('.ab-bubble-field').left) / 2 }
    })()`)
    const at = (dx: number) => [{ id: 1, x: logo + dx, y: 39 }]
    await touches([
      ['touchStart', at(0), 0],
      ['touchMove', at(10), 80],
      ['touchMove', at(20), 160],
      ['touchMove', at(30), 240],
      ['touchStart', [...at(30), { id: 2, x: air, y: 39 }], 300],
      ['touchEnd', [{ id: 2, x: air, y: 39 }], 360],
      ['touchMove', at(55), 440],
      ['touchMove', at(80), 520],
      ['touchEnd', [], 560],
    ])
    await browser.waitFor(MENU_OPEN, 1000)
    seen['a swipe on the header, a second finger tapping mid-way'] = {
      open: await browser.evaluate(MENU_OPEN),
      pull: await browser.evaluate(
        `document.querySelector('.ab-top').style.getPropertyValue('--pull')`,
      ),
    }
    await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
  })
  const back = { open: true, shift: 0, dragging: false, drag: '' }
  const shut = { open: false, shift: 0, dragging: false, drag: '' }
  assert.deepEqual(
    seen,
    {
      '72px left, the second finger lifted first': back,
      '72px left, the first finger lifted first': back,
      '150px left, the second finger lifted first': shut,
      '150px left, the first finger lifted first': shut,
      'a swipe on the header, a second finger tapping mid-way': { open: true, pull: '' },
    },
    'a second finger left the menu stuck partway, or took the swipe from the first',
  )
})

/**
 * Pinches the page by `scale` about the middle of what the screen shows, as two fingers would.
 * Zoomed in, Chrome takes a touch's place, and a pinch's, in CSS px from the zoomed screen's
 * corner, so the checks below place them by the page less that corner.
 */
async function pinch(scale: number) {
  const { x, y } = await browser.evaluate<{ x: number; y: number }>(
    `({ x: visualViewport.width / 2, y: visualViewport.height / 2 })`,
  )
  await browser.send('Input.synthesizePinchGesture', {
    x,
    y,
    scaleFactor: scale,
    gestureSourceType: 'default',
  })
  await sleep(300)
}

// The zoomed page: its scale, and how far across and down the screen's corner is on the page.
const VIEW = `(({ scale, offsetLeft, offsetTop }) => ({ scale: Math.round(scale * 100) / 100, left: Math.round(offsetLeft), top: Math.round(offsetTop) }))(visualViewport)`

test('pinch-zoomed in on a phone, a finger’s sideways drag pans the page from the header and inside the open menu, which neither opens nor shuts by a swipe; the menu button and Esc still work, and pinched back out the swipes come back', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const touchAction = `['.ab-top', '.ab-drawer'].map((sel) => getComputedStyle(document.querySelector(sel)).touchAction)`
  const view = () => browser.evaluate<{ scale: number; left: number; top: number }>(VIEW)
  // A slow drag of 100px across, held still before it lifts, so it doesn't fling, and how far
  // across it panned the page: 100px, give or take the few that Chrome waits for before a pan
  // starts, counts as 100.
  const across = async (x: number, y: number, dx: number) => {
    const before = await view()
    await swipe(line(x, y, dx, 0, 600), { hold: 200 })
    await sleep(400)
    const panned = (await view()).left - before.left
    return Math.abs(Math.abs(panned) - 100) <= 10 ? Math.sign(panned) * 100 : panned
  }
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    await pinch(2.5)
    // To the page's top left corner, by drags below the header, so the header is in view, 2.5
    // times its size, from the menu button to the middle of AniBeam.
    await swipe(line(78, 20, 0, 300, 600), { hold: 200 })
    await swipe(line(10, 200, 140, 0, 600), { hold: 200 })
    await sleep(400)
    seen.zoomed = { ...(await view()), touch: await browser.evaluate(touchAction) }
    // On AniBeam, 100px left, then 100px back right, as far as a swipe that opens the menu.
    seen['a drag left on the header'] = { panned: await across(120, 39, -100) }
    seen['a drag right on the header'] = {
      panned: await across(40, 39, 100),
      open: await browser.evaluate(MENU_OPEN),
    }
    if (await browser.evaluate(MENU_OPEN))
      await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
    await sleep(550)
    // The menu button, tapped where it shows on the zoomed screen.
    const burger = await browser.evaluate<{ x: number; y: number }>(`(() => {
      const box = document.querySelector('.ab-burger').getBoundingClientRect()
      return { x: box.left + box.width / 2 - visualViewport.offsetLeft, y: box.top + box.height / 2 - visualViewport.offsetTop }
    })()`)
    await tap(burger.x, burger.y)
    seen['the menu button'] = { open: await browser.waitFor(MENU_OPEN, 2000) }
    // Across the panel: 100px right (the menu, focusing its first link, has brought it into
    // view, well right of the page's edge), then 100px left, slowly, past the 30% of its 320px
    // that shuts the menu.
    seen['a drag right in the menu'] = {
      panned: await across(40, 250, 100),
      open: await browser.evaluate(MENU_OPEN),
    }
    seen['a drag left in the menu'] = {
      panned: await across(140, 250, -100),
      open: await browser.evaluate(MENU_OPEN),
    }
    await browser.press('Escape')
    seen.Esc = { shut: await browser.waitFor(MENU_SHUT, 2000) }
    // Pinched back out, the header's row and the menu take sideways drags as theirs again.
    await pinch(0.4)
    await sleep(550)
    const logo = await browser.evaluate<number>(
      `(({ left, width }) => left + width / 2)(document.querySelector('.ab-logo').getBoundingClientRect())`,
    )
    await swipe(line(logo, 39, 80, 0, 400))
    seen['pinched back out'] = {
      scale: (await view()).scale,
      touch: await browser.evaluate(touchAction),
      'a swipe opens the menu': await browser.waitFor(MENU_OPEN, 2000),
    }
    await browser.evaluate(`document.querySelector('.ab-drawer').close(); true`)
  })
  assert.deepEqual(
    seen,
    {
      zoomed: { scale: 2.5, left: 0, top: 0, touch: ['auto', 'auto'] },
      'a drag left on the header': { panned: 100 },
      'a drag right on the header': { panned: -100, open: false },
      'the menu button': { open: true },
      'a drag right in the menu': { panned: -100, open: true },
      'a drag left in the menu': { panned: 100, open: true },
      Esc: { shut: true },
      'pinched back out': {
        scale: 1,
        touch: ['pan-y pinch-zoom', 'pan-y pinch-zoom'],
        'a swipe opens the menu': true,
      },
    },
    'zoomed in, a sideways drag on the header or the menu didn’t pan the page, or swiped the menu',
  )
})

// ---------- Phones: the header hides on a scroll down, and comes back on a scroll up ----------

// The header: whether the page has it hidden, where it is drawn on the screen, and the scroll.
const TOP = `(() => {
  const top = document.querySelector('.ab-top')
  const box = top.getBoundingClientRect()
  return { hidden: top.hasAttribute('data-hide'), top: Math.round(box.top), y: Math.round(scrollY) }
})()`
type Top = { hidden: boolean; top: number; y: number }
// Shown at the top of the screen, or hidden up it, as a word for a check's message.
const where = ({ hidden, top }: Top) =>
  `${hidden ? 'hidden' : 'shown'}, drawn at ${top === 0 ? 'the top' : top === -78 ? 'up out of sight' : `${top}px`}`

/**
 * Scrolls a phone to `y` from 60px below it, so its header shows there, as a visitor's scroll up
 * brings it back.
 */
async function headerBackAt(y: number) {
  await scrollAndSettle(y + 60)
  await scrollAndSettle(y)
}

test('on a phone the header stays on the screen: it hides once the page has gone 12px down from its highest point, comes back once it has gone 8px up from its lowest, and shows near the top; from 900px it never hides', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  assert.equal(
    await browser.evaluate(`getComputedStyle(document.querySelector('.ab-top')).position`),
    'sticky',
    'the header doesn’t stay at the top of the screen',
  )
  const seen: Record<string, string> = {}
  for (const [step, y] of [
    ['at the top', 0],
    ['70px down, within its own height', 70],
    ['far down', 1000],
    ['7px up', 993],
    ['8px up', 992],
    ['11px down from there', 1003],
    ['12px down', 1004],
    ['further down', 1500],
    ['8px up again', 1492],
    ['hidden again, further down', 1600],
    ['back near the top, 60px down, from hidden', 60],
  ] as const) {
    await scrollAndSettle(y)
    seen[step] = where(await browser.evaluate<Top>(TOP))
  }
  const shown = where({ hidden: false, top: 0, y: 0 })
  const hidden = where({ hidden: true, top: -78, y: 0 })
  assert.deepEqual(seen, {
    'at the top': shown,
    '70px down, within its own height': shown,
    'far down': hidden,
    '7px up': hidden,
    '8px up': shown,
    '11px down from there': shown,
    '12px down': hidden,
    'further down': hidden,
    '8px up again': shown,
    'hidden again, further down': hidden,
    'back near the top, 60px down, from hidden': shown,
  })
  await browser.load({ width: 900, height: 900, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  for (const y of [2000, 1990, 3000]) await scrollAndSettle(y)
  assert.equal(where(await browser.evaluate<Top>(TOP)), shown, '900px, scrolled down')
})

test('with motion allowed the phone header slides up in 0.2s and back down in 0.28s, easing out; under reduced motion, the device’s or the site’s, it hides and comes back at once; nothing on the page moves', async () => {
  // The header's own transitions under way: what each moves, how long and how it eases.
  const sliding = `document.querySelector('.ab-top').getAnimations().map((a) => a.transitionProperty + ' ' + a.effect.getTiming().duration + ' ' + a.effect.getTiming().easing).join(', ')`
  const seen: Record<string, unknown> = {}
  for (const motion of ['allowed', 'reduced on the device', 'reduced on the site']) {
    await browser.watchLayoutShifts()
    await browser.load({ ...PHONE, reduceMotion: motion === 'reduced on the device' })
    assert.ok(await browser.titlesShown())
    if (motion === 'reduced on the site')
      await browser.evaluate(`document.documentElement.dataset.motion = 'reduce'; true`)
    await browser.landAll()
    await browser.animationsDone()
    const before = (await browser.layoutShift()).value
    await scrollAndSettle(1000)
    const hiding = await browser.evaluate<string>(sliding)
    await browser.animationsDone()
    const hidden = where(await browser.evaluate<Top>(TOP))
    await scrollAndSettle(980)
    const showing = await browser.evaluate<string>(sliding)
    await browser.animationsDone()
    const shown = where(await browser.evaluate<Top>(TOP))
    const shift = (await browser.layoutShift()).value - before
    seen[motion] = { hiding, hidden, showing, shown, moved: shift < 0.01 ? 'nothing' : shift }
  }
  const at = {
    hidden: where({ hidden: true, top: -78, y: 0 }),
    shown: where({ hidden: false, top: 0, y: 0 }),
    moved: 'nothing',
  }
  assert.deepEqual(seen, {
    allowed: {
      ...at,
      hiding: 'transform 200 cubic-bezier(0.4, 0, 1, 1)',
      showing: 'transform 280 cubic-bezier(0.2, 0.9, 0.3, 1)',
    },
    'reduced on the device': { ...at, hiding: '', showing: '' },
    'reduced on the site': { ...at, hiding: '', showing: '' },
  })
})

test('on a phone, Shift+Tab back up into the hidden header shows it at once, with the page where it was, and focus with its ring in it keeps it on the screen', async () => {
  // With motion allowed: a header still sliding down as focus reached it had the browser scroll
  // the page up to it.
  await browser.load(PHONE)
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.animationsDone()
  await scrollAndSettle(1600)
  await browser.animationsDone()
  assert.equal(where(await browser.evaluate<Top>(TOP)), where({ hidden: true, top: -78, y: 0 }))
  // From the page's first stop, at its top, out of sight: back one is the search box.
  assert.ok(
    await browser.evaluate(`(() => {
      const first = [...document.querySelectorAll('main :is(a[href], button, input, [tabindex="0"])')].find((el) => el.checkVisibility())
      first.focus({ preventScroll: true })
      return document.activeElement === first && scrollY === 1600
    })()`),
    'focus didn’t go to the page’s first stop, or the page moved',
  )
  const seen: Record<string, unknown> = {}
  const look = async () => {
    const top = await browser.evaluate<Top>(TOP)
    return {
      focus: await browser.evaluate<string>(
        `document.activeElement.getAttribute('aria-label') ?? document.activeElement.placeholder ?? document.activeElement.className`,
      ),
      header: where(top),
      y: top.y,
    }
  }
  await browser.press('Tab', true)
  // In the same frame, before the page would have scrolled: the header is in place.
  seen['Shift+Tab, at once'] = await browser.evaluate(`({
    top: Math.round(document.querySelector('.ab-top').getBoundingClientRect().top),
    y: Math.round(scrollY),
  })`)
  await frames()
  seen['Shift+Tab onto the search box'] = await look()
  await browser.press('Tab', true)
  await frames()
  seen['Shift+Tab onto AniBeam'] = await look()
  await browser.evaluate(`scrollBy(0, 400); true`)
  await frames()
  seen['then 400px down'] = await look()
  const shown = where({ hidden: false, top: 0, y: 0 })
  assert.deepEqual(seen, {
    'Shift+Tab, at once': { top: 0, y: 1600 },
    'Shift+Tab onto the search box': { focus: 'Search titles', header: shown, y: 1600 },
    'Shift+Tab onto AniBeam': { focus: 'ab-logo', header: shown, y: 1600 },
    'then 400px down': { focus: 'ab-logo', header: shown, y: 2000 },
  })
})

test('on a phone the header hides on the next scroll down after the menu shuts by its X, a tap on the dimmed page or a swipe, focus back on the menu button with no ring; after Esc, whose ring shows, it stays', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    for (const how of ['its X', 'a tap on the dimmed page', 'a swipe to the left', 'Esc']) {
      await scrollAndSettle(0)
      await sleep(550)
      await tapOn('.ab-burger')
      assert.ok(await browser.waitFor(MENU_OPEN, 2000), `${how}: the menu didn’t open`)
      if (how === 'its X') await tapOn('.ab-drawer .ab-close')
      else if (how === 'Esc') await browser.press('Escape')
      else if (how === 'a swipe to the left') await swipe(line(250, 400, -150, 0, 300))
      else await tap(375, 600)
      assert.ok(await browser.waitFor(MENU_SHUT, 2000), `${how}: the menu didn’t shut`)
      await frames()
      // A finger's scroll down the page.
      await browser.send('Input.synthesizeScrollGesture', {
        x: 195,
        y: 700,
        yDistance: -700,
        speed: 1200,
        gestureSourceType: 'default',
      })
      await frames()
      const { focus, ring } = await browser.evaluate<{ focus: string; ring: boolean }>(MENU_STATE)
      const top = await browser.evaluate<Top>(TOP)
      seen[how] = { focus, ring, header: where(top), scrolled: top.y > 500 }
    }
  })
  const after = {
    focus: 'Menu',
    ring: false,
    header: where({ hidden: true, top: -78, y: 0 }),
    scrolled: true,
  }
  assert.deepEqual(seen, {
    'its X': after,
    'a tap on the dimmed page': after,
    'a swipe to the left': after,
    Esc: { ...after, ring: true, header: where({ hidden: false, top: 0, y: 0 }) },
  })
})

test('on a phone a scroll that a move of focus makes leaves the header as it is: Tab down keeps it shown, Shift+Tab up keeps it hidden, and a menu link’s jump lands its heading 18px below it', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const panels = await browser.evaluate<number>(
    `document.querySelectorAll('.ab-grid .ab-link').length`,
  )
  const panel = (i: number) => `document.querySelectorAll('.ab-grid .ab-link')[${i}]`
  const seen: Record<string, unknown> = {}
  // Shown near the page's top, focus on the last trending panel but one, out of sight below: Tab
  // to the last brings it up from below.
  await headerBackAt(200)
  await browser.evaluate(`${panel(panels - 2)}.focus({ preventScroll: true }); true`)
  await browser.press('Tab')
  await frames()
  let top = await browser.evaluate<Top>(TOP)
  seen['Tab down the page'] = { header: where(top), scrolled: top.y > 600 ? 'down' : top.y }
  // Hidden, far down, focus on the last panel: Shift+Tab to the one before brings it down from
  // above.
  await scrollAndSettle(`${panel(panels - 1)}.getBoundingClientRect().top + scrollY + 1200`)
  await browser.evaluate(`${panel(panels - 1)}.focus({ preventScroll: true }); true`)
  const from = (await browser.evaluate<Top>(TOP)).y
  await browser.press('Tab', true)
  await frames()
  top = await browser.evaluate<Top>(TOP)
  seen['Shift+Tab up the page'] = {
    header: where(top),
    scrolled: top.y < from - 600 ? 'up' : top.y - from,
  }
  // Shown near the top, the menu's Pull jumps down the page: the header stays, Pull under it.
  await browser.evaluate(`document.activeElement.blur(); true`)
  await headerBackAt(200)
  await withTouch(async () => {
    await sleep(550)
    await tapOn('.ab-burger')
    assert.ok(await browser.waitFor(MENU_OPEN, 2000), 'the menu didn’t open')
    await tapOn('.ab-drawer a[href="#pull"]')
    await browser.waitFor(`!(${MENU_OPEN}) && document.activeElement.id === 'pull'`, 2000)
  })
  await frames()
  top = await browser.evaluate<Top>(TOP)
  seen['the menu’s Pull'] = {
    header: where(top),
    pull: await browser.evaluate(
      `Math.round(document.getElementById('pull').getBoundingClientRect().top - document.querySelector('.ab-top').getBoundingClientRect().bottom) + 'px below the header'`,
    ),
  }
  const shown = where({ hidden: false, top: 0, y: 0 })
  assert.deepEqual(seen, {
    'Tab down the page': { header: shown, scrolled: 'down' },
    'Shift+Tab up the page': { header: where({ hidden: true, top: -78, y: 0 }), scrolled: 'up' },
    'the menu’s Pull': { header: shown, pull: '18px below the header' },
  })
})

// A trending panel on a phone, placed `top` px below the screen's top with the header shown.
async function panelUnderHeader(top: number) {
  const panel = `document.querySelectorAll('.ab-grid .ab-link')[4]`
  await browser.evaluate(`${panel}.scrollIntoView({ block: 'start', behavior: 'instant' }); true`)
  await frames()
  await headerBackAt(
    await browser.evaluate<number>(`scrollY + ${panel}.getBoundingClientRect().top - ${top}`),
  )
  return panel
}

test('on a phone the header never covers a focus ring: it goes up as focus with its ring comes under it, and waits to come back while one is there; a tap’s focus, with no ring, leaves it be', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const header = async () => where(await browser.evaluate<Top>(TOP))
  const shown = where({ hidden: false, top: 0, y: 0 })
  const hidden = where({ hidden: true, top: -78, y: 0 })
  const seen: Record<string, unknown> = {}
  // Focus with its ring moved by a script, with no scroll, onto a panel just below the header with
  // its ring (7px out) under it, and onto one well under it.
  for (const top of [83, 20]) {
    await browser.evaluate(`document.activeElement.blur(); true`)
    const panel = await panelUnderHeader(top)
    const before = await header()
    await browser.evaluate(`${panel}.focus({ preventScroll: true, focusVisible: true }); true`)
    await frames()
    seen[`focus ${top}px down`] = {
      before,
      ring: await browser.evaluate(`document.activeElement.matches(':focus-visible')`),
      after: await header(),
    }
  }
  // Hidden, with that ring near the top: 20px up and it waits; once the panel is well down, back.
  const y = (await browser.evaluate<Top>(TOP)).y
  await scrollAndSettle(y - 20)
  seen['20px up, the ring near the top'] = await header()
  await scrollAndSettle(y - 300)
  seen['300px up, the ring well down'] = await header()
  // A tap on a panel's part below the header: focus with no ring, and the header stays.
  await browser.evaluate(`document.activeElement.blur(); true`)
  const panel = await panelUnderHeader(30)
  const point = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const box = ${panel}.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + 80 }
  })()`)
  const press = { x: point.x, y: point.y, button: 'left', clickCount: 1 }
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...press })
  await frames()
  seen['a tap 30px down'] = {
    ring: await browser.evaluate(`document.activeElement.matches(':focus-visible')`),
    header: await header(),
  }
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...press })
  await browser.waitFor(`document.querySelector('.ab-card[open]')`, 2000)
  await browser.evaluate(`document.querySelector('.ab-card[open]')?.close(); true`)
  assert.deepEqual(seen, {
    'focus 83px down': { before: shown, ring: true, after: hidden },
    'focus 20px down': { before: shown, ring: true, after: hidden },
    '20px up, the ring near the top': hidden,
    '300px up, the ring well down': shown,
    'a tap 30px down': { ring: false, header: shown },
  })
})

test('on a phone the heading a tapped link focused, its ring hidden, neither pushes the header up nor keeps it away, though an iPhone counts its focus as the keyboard’s', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const header = async () => where(await browser.evaluate<Top>(TOP))
  const heading = `document.getElementById('pull')`
  // The header shown and Pull's heading 96px down, where a tapped link lands it. Then the heading
  // focused as an iPhone leaves it after the tap: the browser counts the focus as the keyboard's
  // (:focus-visible), and lib/jumps.ts has marked it as a pointer's, so its ring is hidden.
  await headerBackAt(
    await browser.evaluate<number>(`scrollY + ${heading}.getBoundingClientRect().top - 96`),
  )
  await browser.evaluate(
    `${heading}.dataset.jump = 'pointer'; ${heading}.focus({ preventScroll: true, focusVisible: true }); true`,
  )
  await frames()
  const seen: Record<string, unknown> = {
    'focused 96px down': {
      focus: await browser.evaluate(`document.activeElement.id`),
      'counted as the keyboard’s': await browser.evaluate(
        `document.activeElement.matches(':focus-visible')`,
      ),
      ring: await browser.evaluate(
        `getComputedStyle(document.activeElement, '::before').content !== 'none'`,
      ),
      header: await header(),
    },
  }
  const y = (await browser.evaluate<Top>(TOP)).y
  // 10px down, short of the 12px that hides it, the heading 86px down: where a ring would be
  // under the header.
  await scrollAndSettle(y + 10)
  seen['10px down, the heading under the header'] = await header()
  // On down past the heading, and back up until it is 36px down, well under the header.
  await scrollAndSettle(y + 600)
  seen['far down, past the heading'] = await header()
  await scrollAndSettle(y + 60)
  seen['back up, the heading 36px down'] = await header()
  seen['focus after'] = await browser.evaluate(
    `document.activeElement.id + ' ' + document.activeElement.dataset.jump`,
  )
  const shown = where({ hidden: false, top: 0, y: 0 })
  assert.deepEqual(
    seen,
    {
      'focused 96px down': {
        focus: 'pull',
        'counted as the keyboard’s': true,
        ring: false,
        header: shown,
      },
      '10px down, the heading under the header': shown,
      'far down, past the heading': where({ hidden: true, top: -78, y: 0 }),
      'back up, the heading 36px down': shown,
      'focus after': 'pull pointer',
    },
    'a heading with its ring hidden moved the header as a ring would',
  )
})

test('on a phone, a part that shows only under the header, back on a scroll up, waits to land until it shows below it', async () => {
  // The pull machine, scrolled up into view with the header coming back: most of what shows of
  // it is under the header, and less than the 15% a part needs below it. The scroll slam counts
  // the header as covering the top while it shows (lib/landing.ts).
  await browser.load(PHONE)
  assert.ok(await browser.titlesShown())
  const { top, height } = await browser.evaluate<{ top: number; height: number }>(`(() => {
    const machine = document.querySelector('.ab-machine')
    let top = 0
    for (let el = machine; el; el = el.offsetParent) top += el.offsetTop
    return { top, height: machine.offsetHeight }
  })()`)
  assert.equal(await browser.evaluate(`document.querySelector('.ab-machine').dataset.land`), 'wait')
  // Below the header, 10px short of 15% of it; above, under the header, 78px more.
  const below = Math.floor(height * 0.15) - 10
  const y = top - (78 + below - height)
  await browser.evaluate(`scrollTo(0, ${y + 80}); true`)
  await browser.evaluate(`new Promise((resolve) => requestAnimationFrame(() => resolve(true)))`)
  await browser.evaluate(`scrollTo(0, ${y}); true`)
  await frames()
  const now = await browser.evaluate<{ hidden: boolean; land: string }>(
    `({ hidden: document.querySelector('.ab-top').hasAttribute('data-hide'), land: document.querySelector('.ab-machine').dataset.land })`,
  )
  assert.deepEqual(now, { hidden: false, land: 'wait' }, 'it landed under the header')
})

// ---------- Phones: the search bubble grows a row at a time as what is typed wraps ----------

// A title recorded as a search, long enough to wrap onto 4 rows at 390px and 8 at 320px.
const LONG_TITLE = 'The Laid-Off Cheat-Granting Mage Enjoys a Second Lease on Life'
// The search box, as a script finds it.
const BOX = `document.querySelector('.ab-search textarea')`
// The search bubble and its box, and what must hold still around them: the header's height and
// the --top-h it publishes, where the page and the intro's title start, and any sideways scroll.
// The box's rows are its scrolled height in rows of 20px (a phone's box has no padding of its
// own, and a pixel more than its rows; see components.css).
const BUBBLE = `(() => {
  const box = ${BOX}
  if (!box) return null
  const field = document.querySelector('.ab-bubble-field').getBoundingClientRect()
  return {
    bubble: Math.round(field.height),
    bottom: Math.round(field.bottom),
    rows: Math.floor(box.scrollHeight / 20),
    scrolled: box.scrollTop,
    showing: box.clientHeight,
    overflow: getComputedStyle(box).overflowY,
    value: box.value,
    focused: document.activeElement === box,
    header: document.querySelector('.ab-top').offsetHeight,
    topH: getComputedStyle(document.documentElement).getPropertyValue('--top-h'),
    main: Math.round(document.querySelector('main').getBoundingClientRect().top),
    title: Math.round(document.querySelector('.ab-intro-title')?.getBoundingClientRect().top ?? -1),
    sideways: document.documentElement.scrollWidth - innerWidth,
  }
})()`
type Bubble = {
  bubble: number
  bottom: number
  rows: number
  scrolled: number
  showing: number
  overflow: string
  value: string
  focused: boolean
  header: number
  topH: string
  main: number
  title: number
  sideways: number
}
/** The bubble's state, failing the check if there is no search box to measure. */
async function bubbleNow(on: Browser = browser) {
  const seen = await on.evaluate<Bubble | null>(BUBBLE)
  if (!seen) assert.fail(`nothing on the page is .ab-search textarea`)
  return seen
}
const twoFrames = (on: Browser = browser) =>
  on.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
  )

/**
 * Three animation frames: frame 1 lets ResizeObserver fire after the first rAF and queue
 * sectionNav's evaluate() for frame 2; frame 2's own rAF runs before evaluate() clears settle;
 * frame 3 resolves strictly after evaluate() has cleared settle.
 */
const threeFrames = (on: Browser = browser) =>
  on.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))',
  )

/**
 * Waits for a fresh search naming `word` to finish loading (past its skeleton cards) and settle
 * past sectionNav's ResizeObserver + evaluate() pass, so a scroll down right after is never
 * absorbed as a layout-change settle.
 */
async function searchedFor(word: string, message: string) {
  assert.ok(
    await browser.waitFor(
      `document.querySelector('#results')?.textContent.includes(${JSON.stringify(word)}) && !document.querySelector('.ab-results .ab-strip-wait') && document.querySelector('.ab-results .ab-strip-panel[href]')`,
    ),
    message,
  )
  await threeFrames()
}

test('on a phone the search bubble grows down over the page a row at a time as a long title is typed, keystroke by keystroke, up to three rows, then scrolls a whole row at a time; the header stays one 78px row and nothing else moves', async () => {
  // Under reduced motion, so each row's height is there as soon as the row is. The search's 300
  // ms wait after each keystroke is held off in a browser of the check's own, so no search starts
  // mid-title, however slowly a busy machine types: one would take the intro off the page. (A
  // stopped clock can't do it: Chrome then draws frames, and reports sizes, only now and then.)
  // AniList is blocked there too, so nothing is asked of it.
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ]) {
    const own = await Browser.open()
    try {
      await own.blockAniList()
      await own.load({ width, height, phone: true, reduceMotion: true })
      await own.animationsDone()
      // From here on, what moves on the page, outside the search bubble: a pseudo-element (the
      // bubble's tail) by the element it is drawn on.
      await own.evaluate(`(() => {
        const wait = window.setTimeout
        window.setTimeout = (run, ms, ...rest) => (ms === 300 ? 0 : wait(run, ms, ...rest))
        window.__moved = []
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            for (const { node, previousRect, currentRect } of entry.sources) {
              const el = node?.nodeType === 1 && !node.nodeName.startsWith('::') ? node : node?.parentElement
              if (!el?.closest('.ab-search'))
                window.__moved.push((el?.className || node?.nodeName) + ': ' + Math.round(previousRect.top) + ' → ' + Math.round(currentRect.top) + 'px')
            }
        }).observe({ type: 'layout-shift' })
        ${BOX}?.focus()
        return true
      })()`)
      const start = await bubbleNow(own)
      const problems: string[] = []
      const heights = new Set<number>()
      let most = 0
      for (let i = 0; i < LONG_TITLE.length; i++) {
        await own.send('Input.insertText', { text: LONG_TITLE[i] })
        await twoFrames(own)
        const now = await bubbleNow(own)
        const at = `${width}px, "${LONG_TITLE.slice(0, i + 1)}"`
        heights.add(now.bubble)
        most = Math.max(most, now.rows)
        if (now.bubble !== 30 + 20 * Math.min(now.rows, 3))
          problems.push(`${at}: ${now.rows} rows, but the bubble is ${now.bubble}px tall`)
        if (now.header !== 78 || now.topH !== '78px')
          problems.push(`${at}: the header is ${now.header}px tall, --top-h ${now.topH}`)
        if (now.main !== start.main || now.title !== start.title)
          problems.push(
            `${at}: the page moved, its top ${start.main} → ${now.main}px, the intro’s title ${start.title} → ${now.title}px`,
          )
        if (now.sideways > 0) problems.push(`${at}: the page scrolls ${now.sideways}px sideways`)
        // Up to three rows the text holds still as the bubble grows, and a finger's scroll on the
        // box is the page's. Past three, the box scrolls, showing the last three rows whole.
        if (now.rows <= 3 && (now.scrolled !== 0 || now.overflow !== 'hidden'))
          problems.push(`${at}: the box is scrolled ${now.scrolled}px, overflow ${now.overflow}`)
        if (
          now.rows > 3 &&
          (now.scrolled % 20 !== 0 || now.scrolled < 20 * (now.rows - 3) || now.overflow !== 'auto')
        )
          problems.push(
            `${at}: ${now.rows} rows, the box scrolled ${now.scrolled}px, overflow ${now.overflow}`,
          )
      }
      await twoFrames(own)
      const moved = await own.evaluate<string[]>('window.__moved')
      assert.deepEqual(problems, [], `${width}px: as the title was typed`)
      assert.deepEqual(moved, [], `${width}px: something on the page moved as the bubble grew`)
      assert.deepEqual(
        [...heights].sort(),
        [50, 70, 90],
        `${width}px: the bubble wasn’t 50, 70 and 90px tall, one to three rows`,
      )
      assert.ok(most > 3, `${width}px: the title took only ${most} rows`)
    } finally {
      await own.close()
    }
  }
})

test('on a phone Enter adds no new line and on a touch screen puts the keyboard away; as focus leaves, the bubble folds back to one row showing the first; pasted line breaks become spaces; Esc empties the box', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  const seen: Record<string, unknown> = {}
  await withTouch(async () => {
    await browser.search(LONG_TITLE)
    assert.ok(
      await browser.waitFor(`document.querySelector('#results')?.textContent.includes('Laid-Off')`),
      'the long title was never searched',
    )
    await twoFrames()
    const typed = await bubbleNow()
    seen.typed = {
      bubble: typed.bubble,
      rows: typed.rows > 3 ? 'more than 3' : typed.rows,
      focused: typed.focused,
    }
    // The phone keyboard's Search key is an Enter.
    await browser.press('Enter')
    await twoFrames()
    const entered = await bubbleNow()
    seen.entered = {
      bubble: entered.bubble,
      scrolled: entered.scrolled,
      overflow: entered.overflow,
      focused: entered.focused,
      value: entered.value,
    }
  })
  // With a mouse, Enter leaves focus in the box, and still adds no new line.
  await browser.evaluate(`${BOX}.focus(); true`)
  await browser.press('Enter')
  await twoFrames()
  const mouse = await bubbleNow()
  seen.mouse = { focused: mouse.focused, value: mouse.value }
  // A paste of two lines.
  await browser.evaluate(`${BOX}.select(); true`)
  await browser.send('Input.insertText', { text: 'one\npiece' })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('#results')?.textContent.includes('“one piece”')`,
    ),
    'the pasted search never showed its results',
  )
  seen.pasted = (await bubbleNow()).value
  // A paste of line breaks over the space in the middle: they become the space again, and the
  // caret stays where the paste left it, after them, not at the end.
  await browser.evaluate(`${BOX}.setSelectionRange(3, 4); true`)
  await browser.send('Input.insertText', { text: '\n\n' })
  await twoFrames()
  seen.pastedInside = await browser.evaluate(
    `({ value: ${BOX}.value, caret: ${BOX}.selectionStart + ' to ' + ${BOX}.selectionEnd })`,
  )
  await browser.press('Escape')
  seen.escaped = (await bubbleNow()).value
  assert.deepEqual(seen, {
    typed: { bubble: 90, rows: 'more than 3', focused: true },
    entered: { bubble: 50, scrolled: 0, overflow: 'hidden', focused: false, value: LONG_TITLE },
    mouse: { focused: true, value: LONG_TITLE },
    pasted: 'one piece',
    pastedInside: { value: 'one piece', caret: '4 to 4' },
    escaped: '',
  })
})

test('on a phone, with a long title in the box and focus gone, the header hiding up the screen takes the whole bubble with it', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  await browser.search(LONG_TITLE)
  await searchedFor('Laid-Off', 'the long title was never searched')
  await browser.evaluate(`${BOX}.blur(); true`)
  await twoFrames()
  await scrollAndSettle(1000)
  const { hidden } = await browser.evaluate<Top>(TOP)
  const { bubble, bottom } = await bubbleNow()
  // Its tail hangs 14px below it.
  assert.deepEqual(
    { hidden, bubble, showing: bottom + 14 > 0 },
    { hidden: true, bubble: 50, showing: false },
    'the hidden header left part of the bubble on the screen',
  )
})

test('on a touch screen, putting the keyboard away without its Search key, as Android’s Back does, takes focus from the search box, so the bubble folds to one row and the header hides on a scroll down; not mid-conversion, nor with a mouse', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.landAll()
  // A phone's keyboard coming up takes the bottom of the screen from the page, and going away
  // gives it back.
  const screen = (height: number) =>
    browser.send('Emulation.setDeviceMetricsOverride', {
      width: PHONE.width,
      height,
      deviceScaleFactor: 2,
      mobile: true,
    })
  const keyboard = async (up: boolean) => {
    const height = up ? 480 : PHONE.height
    await screen(height)
    assert.ok(
      await browser.waitFor(
        `window.innerHeight === ${height} && Math.round(window.visualViewport.height) === ${height}`,
      ),
      `the screen never reached ${height}px`,
    )
    // Changing the screen height triggers window resize and main's ResizeObserver; wait past
    // sectionNav's settle pass before scrolling down.
    await threeFrames()
  }
  const seen: Record<string, unknown> = {}
  try {
    await withTouch(async () => {
      await browser.search(LONG_TITLE)
      await searchedFor('Laid-Off', 'the long title was never searched')
      await keyboard(true)
      const up = await bubbleNow()
      seen['the keyboard up'] = { focused: up.focused, rows: up.bubble > 50 ? 'more than one' : 1 }
      await keyboard(false)
      const away = await bubbleNow()
      seen['the keyboard put away'] = { focused: away.focused, bubble: away.bubble }
      await scrollAndSettle(1000)
      seen['then a scroll down'] = where(await browser.evaluate<Top>(TOP))
      // Put away while an input method is still converting a word: the word is the input
      // method's, and the box keeps focus.
      await scrollAndSettle(0)
      await browser.evaluate(`${BOX}.focus(); true`)
      await keyboard(true)
      await browser.send('Input.imeSetComposition', {
        text: 'しん',
        selectionStart: 2,
        selectionEnd: 2,
      })
      await keyboard(false)
      seen['put away mid-conversion'] = (await bubbleNow()).focused
      await browser.send('Input.insertText', { text: 'しん' })
      // Empty the box right away (bypassing the 300 ms search debounce) so the combined
      // LONG_TITLE + 'しん' string never fires an unrecorded AniList search during the mouse check.
      await browser.press('Escape')
    })
    // A window on a laptop made shorter and taller again, with a mouse: focus stays.
    await browser.evaluate(`${BOX}.focus(); true`)
    await keyboard(true)
    await keyboard(false)
    seen['a mouse, the window shorter and taller'] = (await bubbleNow()).focused
  } finally {
    await screen(PHONE.height)
  }
  assert.deepEqual(
    seen,
    {
      'the keyboard up': { focused: true, rows: 'more than one' },
      'the keyboard put away': { focused: false, bubble: 50 },
      'then a scroll down': where({ hidden: true, top: -78, y: 0 }),
      'put away mid-conversion': true,
      'a mouse, the window shorter and taller': true,
    },
    'putting the keyboard away left the box as it was',
  )
})

test('on a phone a finger’s scroll that starts on the search bubble scrolls the page, empty or holding a word', async () => {
  const seen: Record<string, number> = {}
  for (const width of [320, 390]) {
    await browser.load({ width, height: 700, phone: true, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    await withTouch(async () => {
      for (const word of ['', 'naruto']) {
        if (word) {
          await browser.search(word)
          await searchedFor('“naruto”', 'naruto was never searched')
          await browser.evaluate(`${BOX}.blur(); true`)
        }
        await scrollAndSettle(0)
        const { x, y } = await middleOf('.ab-bubble-field')
        await swipe(line(x, y, 0, -250, 300))
        await sleep(400)
        seen[`${width}px, ${word || 'empty'}`] =
          (await browser.evaluate<number>('scrollY')) > 150 ? 1 : 0
      }
    })
  }
  assert.deepEqual(
    seen,
    { '320px, empty': 1, '320px, naruto': 1, '390px, empty': 1, '390px, naruto': 1 },
    'a scroll that started on the bubble left the page where it was (1 is scrolled)',
  )
})

test('with motion allowed the search bubble eases to its new rows in 0.3s; under reduced motion, the device’s or the site’s, it takes them at once', async () => {
  // The bubble's height transitions under way: how long each takes.
  const growing = `document.querySelector('.ab-bubble-field').getAnimations().filter((a) => a.transitionProperty === 'height').map((a) => a.effect.getTiming().duration).join()`
  const seen: Record<string, unknown> = {}
  for (const motion of ['allowed', 'reduced on the device', 'reduced on the site']) {
    await browser.load({ ...PHONE, reduceMotion: motion === 'reduced on the device' })
    assert.ok(await browser.titlesShown())
    if (motion === 'reduced on the site')
      await browser.evaluate(`document.documentElement.dataset.motion = 'reduce'; true`)
    await browser.evaluate(`${BOX}?.focus(); true`)
    await browser.animationsDone()
    await browser.send('Input.insertText', { text: LONG_TITLE })
    await twoFrames()
    const during = await browser.evaluate<string>(growing)
    const grown = (await bubbleNow()).bubble
    await browser.animationsDone()
    seen[motion] = { during, grown: motion === 'allowed' ? grown < 90 : grown === 90 }
    await browser.evaluate(`${BOX}.blur(); true`)
  }
  assert.deepEqual(seen, {
    allowed: { during: '300', grown: true },
    'reduced on the device': { during: '', grown: true },
    'reduced on the site': { during: '', grown: true },
  })
})

test('from 900px the search keeps to one line as before, and while it holds a query a Clear search button at its end, no Tab stop, empties it and keeps focus in the box; Esc empties it too', async () => {
  const STATE = `(() => {
    const box = ${BOX}, field = document.querySelector('.ab-bubble-field').getBoundingClientRect()
    const clear = document.querySelector('.ab-clear')
    const drawn = clear?.checkVisibility() ? clear.getBoundingClientRect() : null
    const style = getComputedStyle(box)
    // Where the text ends on the screen, the caret after it: its width in the box's font, from
    // the box's padding, less how far the box has scrolled sideways to keep the caret in view.
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
    const left = box.getBoundingClientRect().left + box.clientLeft
    const end = left + parseFloat(style.paddingLeft) + pen.measureText(box.value).width - box.scrollLeft
    // Where the text starts showing: as far in as the box's padding less its sideways scroll,
    // but never left of the box, which cuts it there; how far that is inside the bubble's 3px
    // border.
    const starts = Math.max(left, left + parseFloat(style.paddingLeft) - box.scrollLeft)
    return {
      bubble: Math.round(field.height),
      header: document.querySelector('.ab-top').offsetHeight,
      oneLine: box.scrollHeight <= box.clientHeight,
      textInset: Math.round(starts - field.left - 3),
      clear: drawn && {
        size: Math.round(drawn.width) + 'x' + Math.round(drawn.height),
        name: clear.getAttribute('aria-label'),
        tabStop: clear.tabIndex >= 0,
        inside: drawn.right <= field.right - 3 && drawn.left >= field.left,
        textEnds: end <= drawn.left ? 'before it' : 'under it, ' + Math.round(end - drawn.left) + 'px past its left edge',
      },
      value: box.value,
      focused: document.activeElement === box,
    }
  })()`
  // Far past the 566px the bubble stops at, so the box scrolls sideways to keep the caret, at
  // the end of its last word, in view.
  const long =
    'a very long search that keeps going and going past the width of the bubble and the screen '
      .repeat(2)
      .trim()
  const seen: Record<string, unknown> = {}
  for (const width of [900, 1440]) {
    await browser.load({ width, height: 900, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    seen[`${width}px at rest`] = await browser.evaluate(STATE)
    await browser.search(long)
    assert.ok(
      await browser.waitFor(
        `document.querySelector('#results')?.textContent.includes('keeps going')`,
      ),
      'the long search never showed its results',
    )
    seen[`${width}px holding a long query`] = await browser.evaluate(STATE)
    // As focus leaves, the box shows the query's start again, as the search input did.
    await browser.evaluate(`${BOX}.blur(); true`)
    seen[`${width}px, focus gone`] = await browser.evaluate(
      `${BOX}.scrollLeft === 0 ? 'its start' : 'scrolled ' + Math.round(${BOX}.scrollLeft) + 'px along'`,
    )
    await browser.evaluate(`${BOX}.focus(); true`)
    // Where focus is with the button held down, before the click's own refocus could hide a
    // press that took it from the box (and blurred the box) for a moment.
    const { x, y } = await middleOf('.ab-clear')
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await browser.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
    seen[`${width}px, the button held down`] = await browser.evaluate(
      `document.activeElement === ${BOX} ? 'focus in the box' : 'focus on ' + document.activeElement.outerHTML.slice(0, 40)`,
    )
    await browser.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
    await twoFrames()
    seen[`${width}px cleared`] = await browser.evaluate(STATE)
    await browser.search('naruto')
    await browser.press('Tab')
    seen[`${width}px, Tab from the box`] = await browser.evaluate(
      `document.activeElement.matches('.ab-clear') ? 'to the clear button' : 'on past it'`,
    )
    await browser.evaluate(`${BOX}.focus(); true`)
    await browser.press('Escape')
    seen[`${width}px, Esc`] = await browser.evaluate(`${BOX}.value`)
  }
  // A paste with motion allowed: the bubble springs past its new width and back, and the box,
  // made narrower again as it settles, must still show the caret at the end, short of the button.
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown())
  await browser.animationsDone()
  await browser.evaluate(`${BOX}.focus(); true`)
  await browser.animationsDone()
  await browser.send('Input.insertText', { text: long })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('#results')?.textContent.includes('keeps going')`,
    ),
    'the pasted search never showed its results',
  )
  await browser.animationsDone()
  await twoFrames()
  seen['1440px, pasted as the bubble springs'] = (
    await browser.evaluate<{ clear: { textEnds: string } | null }>(STATE)
  ).clear?.textEnds
  const rest = {
    bubble: 50,
    header: 78,
    oneLine: true,
    textInset: 18,
    clear: null,
    value: '',
    focused: false,
  }
  const holding = {
    bubble: 50,
    header: 78,
    oneLine: true,
    textInset: 18,
    clear: {
      size: '24x24',
      name: 'Clear search',
      tabStop: false,
      inside: true,
      textEnds: 'before it',
    },
    value: long,
    focused: true,
  }
  const cleared = { ...rest, focused: true }
  assert.deepEqual(
    seen,
    {
      '900px at rest': rest,
      '900px holding a long query': holding,
      '900px, focus gone': 'its start',
      '900px, the button held down': 'focus in the box',
      '900px cleared': cleared,
      '900px, Tab from the box': 'on past it',
      '900px, Esc': '',
      '1440px at rest': rest,
      '1440px holding a long query': holding,
      '1440px, focus gone': 'its start',
      '1440px, the button held down': 'focus in the box',
      '1440px cleared': cleared,
      '1440px, Tab from the box': 'on past it',
      '1440px, Esc': '',
      '1440px, pasted as the bubble springs': 'before it',
    },
    'the desktop search box at each step',
  )
})

test('the search is a search landmark that holds the box, and the box is named Search titles alone, empty or holding a query, on a phone and from 900px', async () => {
  // The box is a textarea, so that a phone's can wrap: read as a text box, not a search box. The
  // landmark around it tells a screen reader it is the search. Its Clear search button, from
  // 900px, sits beside the box's label, not in it, so it doesn't add its name to the box's.
  type Node = {
    nodeId: string
    ignored: boolean
    role?: { value: string }
    name?: { value: string }
    childIds?: string[]
  }
  const search = async () => {
    const { nodes } = (await browser.send('Accessibility.getFullAXTree')) as { nodes: Node[] }
    const byId = new Map(nodes.map((n) => [n.nodeId, n]))
    const inside = (n: Node): Node[] =>
      (n.childIds ?? []).flatMap((id) => {
        const child = byId.get(id)
        return child ? [child, ...inside(child)] : []
      })
    const boxes = (list: Node[]) =>
      list.filter((n) => !n.ignored && n.role?.value === 'textbox').map((n) => n.name?.value)
    const landmarks = nodes.filter((n) => !n.ignored && n.role?.value === 'search')
    return {
      landmarks: landmarks.length,
      inLandmark: landmarks.flatMap((n) => boxes(inside(n))),
      boxes: boxes(nodes),
    }
  }
  const seen: Record<string, unknown> = {}
  for (const [at, size] of [
    ['a phone', PHONE],
    ['1440px', DESKTOP],
  ] as const) {
    await browser.load({ ...size, reduceMotion: true })
    assert.ok(await browser.titlesShown())
    seen[`${at}, empty`] = await search()
    await browser.search('naruto')
    assert.ok(
      await browser.waitFor(`document.querySelector('#results')?.textContent.includes('“naruto”')`),
      'naruto was never searched',
    )
    seen[`${at}, holding naruto`] = await search()
  }
  const one = { landmarks: 1, inLandmark: ['Search titles'], boxes: ['Search titles'] }
  assert.deepEqual(
    seen,
    {
      'a phone, empty': one,
      'a phone, holding naruto': one,
      '1440px, empty': one,
      '1440px, holding naruto': one,
    },
    'the search landmark, the boxes inside it, and every text box on the page, by name',
  )
})

test('the search box asks a phone’s keyboard not to capitalise or correct what is typed, so a title in romaji is searched as typed', async () => {
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  assert.deepEqual(
    await browser.evaluate(
      `(({ autocapitalize, spellcheck }, box) => ({ autocapitalize, autocorrect: box.getAttribute('autocorrect'), spellcheck }))(${BOX}, ${BOX})`,
    ),
    { autocapitalize: 'none', autocorrect: 'off', spellcheck: false },
    'what the box tells a touch keyboard',
  )
})

test('the search box’s text is 16px wherever a touch keyboard is likely, under 900px and on a touch screen of any width, so iOS never zooms the page as it takes focus; with a mouse from 900px it keeps the header’s 15px', async () => {
  // The box, and the copies that measure its text for the bubble's width and rows (SearchBubble),
  // which must keep to the same size; and the room the bubble at rest leaves its placeholder.
  const SIZES = `(() => {
    const box = ${BOX}, style = getComputedStyle(box)
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
    return {
      sizes: [...new Set([box, ...document.querySelectorAll('.ab-search-rows, .ab-search-mirror')].map((el) => getComputedStyle(el).fontSize))].join(),
      placeholderWhole: box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) >= pen.measureText(box.placeholder).width,
    }
  })()`
  const seen: Record<string, unknown> = {}
  // An iPhone Plus or Pro Max held sideways is 926 to 956px wide: wide enough for the desktop
  // header, under a finger.
  await browser.load({ width: 932, height: 430, phone: true, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await withTouch(async () => {
    await twoFrames()
    seen['932px, a touch screen'] = await browser.evaluate(SIZES)
  })
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await withTouch(async () => {
    await twoFrames()
    seen['a phone'] = await browser.evaluate(SIZES)
  })
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  seen['1440px, a mouse'] = await browser.evaluate(SIZES)
  assert.deepEqual(
    seen,
    {
      '932px, a touch screen': { sizes: '16px', placeholderWhole: true },
      'a phone': { sizes: '16px', placeholderWhole: true },
      '1440px, a mouse': { sizes: '15px', placeholderWhole: true },
    },
    'the text sizes of the box and its measuring copies, and whether the placeholder shows whole',
  )
})
