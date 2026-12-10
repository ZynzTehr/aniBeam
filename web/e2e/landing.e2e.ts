// The scroll slam: parts of the page that land once, as they scroll into view (see
// src/lib/landing.ts and the Landing section of components.css). Spec §3J and DESIGN.md.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { LANDING_PARTS, LANDING_RATIO, LINGER_MS } from '../src/lib/landing.ts'
import { Browser } from './browser.ts'

let browser: Browser
before(async () => {
  browser = await Browser.open()
})
after(() => browser?.close())

// Each check fails on an uncaught exception, or a console error or warning, from the page while it
// ran (see Browser.problems).
let problemsBefore = 0
beforeEach(async (t) => {
  problemsBefore = browser.problems.length
  // These look at the slam on trending's panels, which the home page's shatter takes while it runs
  // (see src/features/shatter): they look at the page without it, its file failing to load.
  await browser.allowShatter(!WITHOUT_SHATTER.has(t.name))
})
afterEach(() => {
  assert.deepEqual(browser.problems.slice(problemsBefore), [], 'the page reported problems')
})

const WITHOUT_SHATTER = new Set([
  'a part below the first screen waits, see-through, and lands as 15% of it shows, with its slam played once',
  'a panel the hero’s shatter takes is left out of the slam, and handed back waiting, lands as it shows',
  'the splash panel is done once its slam has played, while its cover still drifts on screen',
  'a landed panel shows its cover, with no ink block left over it',
  'scrolling down, up and down again replays nothing, and neither does a moved panel',
  'no part’s box moves while it lands, and scrolling the whole page shifts it less than 0.1',
])

const PARTS = `[...document.querySelectorAll(${JSON.stringify(LANDING_PARTS)})]`
// The keyframes of a slam, and of the page's load-time entrances, which a part must not play at
// load as well.
const ENTRANCES = ['ab-ink', 'ab-settle', 'ab-pop', 'ab-boom']
const SLAMS = [...ENTRANCES, 'ab-panel-slam', 'ab-machine-drop']

/** Each part as its place, how it stands, how much of it shows (0 to 1) and how see-through. */
const STATES = `(() => {
  // As an IntersectionObserver sees it: the part of it inside the screen, and a card inside its
  // row, which scrolls sideways and clips what lies past its edges.
  const seen = (el) => {
    const r = el.getBoundingClientRect()
    const row = el.closest('.ab-strip-row')?.getBoundingClientRect()
    const [top, bottom] = [Math.max(r.top, 0, row?.top ?? 0), Math.min(r.bottom, innerHeight, row?.bottom ?? Infinity)]
    const [left, right] = [Math.max(r.left, 0, row?.left ?? 0), Math.min(r.right, innerWidth, row?.right ?? Infinity)]
    const shown = Math.max(0, bottom - top) * Math.max(0, right - left)
    return r.width && r.height ? shown / (r.width * r.height) : 0
  }
  // What a part shows itself with: a panel or the machine itself, the card in a list item, a
  // heading's sound effect.
  const face = (el) => (el.matches('.ab-strip-item') ? el.firstElementChild : el.matches('.ab-sfx') ? el.lastElementChild : el)
  const name = (el) =>
    el.matches('.ab-sfx') ? 'heading "' + el.firstChild.textContent.trim() + '"'
    : el.matches('.ab-machine') ? 'the machine'
    : (el.matches('.ab-strip-item') ? 'card ' : 'panel ') + ([...el.parentElement.children].indexOf(el) + 1)
  return ${PARTS}.map((el) => ({
    name: name(el),
    land: el.dataset.land,
    shown: Math.round(seen(el) * 100) / 100,
    ratio: seen(el),
    opacity: Number(getComputedStyle(face(el)).opacity),
    moving: el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && ${JSON.stringify(SLAMS)}.includes(a.animationName)).length,
  }))
})()`
type PartState = {
  name: string
  land: string
  shown: number
  ratio: number
  opacity: number
  moving: number
}
const partStates = () => browser.evaluate<PartState[]>(STATES)

const frames = () =>
  browser.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
  )

/**
 * Waits, frame by frame, up to `ms`, for no part 15% or more on screen to be waiting, and returns
 * the ones still waiting then.
 */
const waitingAfter = (ms: number) =>
  browser.evaluate<PartState[]>(`new Promise((resolve) => {
    const since = performance.now()
    const look = () => {
      const waiting = ${STATES}.filter((p) => p.land === 'wait' && p.ratio >= ${LANDING_RATIO - 0.001})
      if (!waiting.length || performance.now() - since > ${ms}) resolve(waiting)
      else requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })`)

/**
 * Scrolls down the whole page in 150px steps (or up, from the foot), giving each step up to
 * `settle` ms for the parts that came into view to start landing, then calling `each`.
 */
async function scrollDown({
  up = false,
  settle = 200,
  each,
}: { up?: boolean; settle?: number; each?: (y: number) => Promise<unknown> } = {}) {
  const end = await browser.evaluate<number>('document.documentElement.scrollHeight - innerHeight')
  const steps: number[] = []
  for (let y = 0; y < end; y += 150) steps.push(y)
  steps.push(end)
  for (const y of up ? steps.reverse() : steps) {
    await browser.evaluate(`scrollTo(0, ${y}); true`)
    if (settle) await waitingAfter(settle)
    await each?.(y)
  }
}

/** Resolves once no part is landing: each has played its slam, or never began it. */
const landed = () => browser.waitFor(`!document.querySelector('[data-land="go"]')`, 5_000)

test('a part below the first screen waits, see-through, and lands as 15% of it shows, with its slam played once', async () => {
  // The slam itself: each part's own slam (a panel's, a card's pop, the machine's drop, a heading's
  // boom) starts once, as the part lands, not at load.
  const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__slams = new Map()
      addEventListener('animationstart', (event) => {
        const { animationName: slam, target } = event
        const own = slam === 'ab-panel-slam' || slam === 'ab-machine-drop' ? target
          : (slam === 'ab-pop' && target.matches('.ab-strip-item > .ab-strip-panel')) || (slam === 'ab-boom' && target.matches('.ab-sfx > span')) ? target.parentElement
          : null
        if (own) window.__slams.set(own, (window.__slams.get(own) ?? 0) + 1)
      }, true)`,
  })
  await browser.load()
  assert.ok(await browser.titlesShown())
  await frames()
  const atLoad = (await partStates()).filter((p) => p.shown === 0)
  const notWaiting = atLoad.filter((p) => p.land !== 'wait' || p.opacity !== 0 || p.moving)
  // Down the whole page in 150px steps: nothing 15% or more on screen may still wait 200ms later.
  const waiting: string[] = []
  await scrollDown({
    settle: 0,
    each: async (y) => {
      for (const p of await waitingAfter(200)) waiting.push(`${y}px: ${p.name} (${p.shown})`)
    },
  })
  assert.ok(await landed(), 'parts still landing 5s later')
  // Every part that landed shows in full, still; the rest are cards past a row's edge, out of
  // view, still waiting to be scrolled to.
  const states = await partStates()
  const unlanded = states.filter(
    (p) =>
      (p.land === 'done' && (p.opacity !== 1 || p.moving)) ||
      (p.land !== 'done' && !(p.land === 'wait' && p.name.startsWith('card') && p.shown === 0)),
  )
  const slams = await browser.evaluate<number[]>(
    `${PARTS}.map((part) => window.__slams.get(part) ?? 0)`,
  )
  // And once done, a part keeps no place among those it landed with.
  const placed = await browser.evaluate<string[]>(
    `${PARTS}.filter((part) => part.dataset.land === 'done' && part.style.getPropertyValue('--k')).map((part) => part.className)`,
  )
  await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  assert.ok(atLoad.length >= 6, `only ${atLoad.length} parts below the first screen to check`)
  assert.deepEqual(
    { notWaiting, waiting, unlanded, slams, placed },
    {
      notWaiting: [],
      waiting: [],
      unlanded: [],
      slams: states.map((p) => (p.land === 'done' ? 1 : 0)),
      placed: [],
    },
  )
})

test('a decade card past its row’s edge waits until scrolled to, then lands, and none on screen waits', async () => {
  // The cards that came into view with the strip land with it; the rest wait past the row's edge,
  // and land as the row is scrolled sideways to them, in 150px steps.
  await browser.load()
  assert.ok(await browser.titlesShown())
  await browser.evaluate(
    `document.getElementById('decades').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  await waitingAfter(200)
  // Once what landed has played: a load-time entrance can hold a card see-through for a while too.
  await browser.animationsDone()
  const cards = async () => (await partStates()).filter((p) => p.name.startsWith('card'))
  const pastEdge = (await cards()).filter((p) => p.shown === 0)
  const notWaiting = pastEdge.filter((p) => p.land !== 'wait' || p.opacity !== 0)
  const waiting: string[] = []
  const end = await browser.evaluate<number>(
    `(() => { const row = document.querySelector('.ab-strip-row:not([aria-hidden])'); return row.scrollWidth - row.clientWidth })()`,
  )
  for (let x = 0; x <= end + 150; x += 150) {
    await browser.evaluate(
      `document.querySelector('.ab-strip-row:not([aria-hidden])').scrollTo({ left: ${x}, behavior: 'instant' }); true`,
    )
    for (const p of await waitingAfter(200)) waiting.push(`${x}px along: ${p.name} (${p.shown})`)
  }
  assert.ok(await landed(), 'cards still landing 5s later')
  const unlanded = (await cards()).filter((p) => p.land !== 'done' || p.opacity !== 1)
  assert.ok(pastEdge.length >= 5, `only ${pastEdge.length} cards past the row's edge to check`)
  assert.deepEqual({ notWaiting, waiting, unlanded }, { notWaiting: [], waiting: [], unlanded: [] })
})

test('content arriving above the visitor while a part slams in leaves the visitor’s place', async () => {
  // Chrome keeps what the visitor looks at in place as content arrives above it, by scrolling the
  // page as much (scroll anchoring), as when a search's late answer takes the intro's place. A part
  // mid-slam must not stop that: the pull machine's drop did, and the page jumped by what arrived.
  // So the screen is scrolled to start 50px into the machine, where Chrome takes what to keep in
  // place, and while it lands, 300px arrive at the top of the page: the page must scroll by just
  // that.
  await browser.load()
  assert.ok(await browser.titlesShown())
  const moved = await browser.evaluate<string>(`new Promise((resolve) => {
    const machine = document.querySelector('.ab-machine')
    scrollTo({ top: machine.getBoundingClientRect().top + scrollY + 50, behavior: 'instant' })
    const frame = () => new Promise((next) => requestAnimationFrame(next))
    ;(async () => {
      for (let i = 0; i < 10 && machine.dataset.land !== 'go'; i++) await frame()
      if (machine.dataset.land !== 'go') return resolve('the machine never landed: ' + machine.dataset.land)
      await frame()
      const before = scrollY
      document.querySelector('main').prepend(Object.assign(document.createElement('div'), { style: 'height: 300px' }))
      await frame()
      await frame()
      resolve('scrolled ' + Math.round(scrollY - before) + 'px for 300px arriving above, the machine ' + machine.dataset.land)
    })()
  })`)
  assert.equal(moved, 'scrolled 300px for 300px arriving above, the machine go')
})

test('a part peeking in by less than 15% lands once it has stayed in view a moment, and one passed over doesn’t', async () => {
  // A part that shows by a sliver, then leaves the screen at once, still waits: from the top of the
  // page, a waiting part below the screen shows by 8% for two frames. But at rest with the decades
  // at the top of a 1440x900 screen, the row's last card in view peeks in by about a tenth: it
  // shows the row goes on sideways, so it lands once it has stayed 0.2s (LINGER_MS).
  await browser.load()
  assert.ok(await browser.titlesShown())
  const passed = await browser.evaluate<string>(`new Promise((resolve) => {
    const frame = () => new Promise((next) => requestAnimationFrame(next))
    const part = ${PARTS}.find((el) => el.dataset.land === 'wait' && el.getBoundingClientRect().top > innerHeight)
    if (!part) return resolve('no waiting part below the screen')
    ;(async () => {
      const at = scrollY
      scrollTo({ top: part.getBoundingClientRect().top + scrollY - innerHeight + part.offsetHeight * 0.08, behavior: 'instant' })
      await frame()
      await frame()
      scrollTo({ top: at, behavior: 'instant' })
      await new Promise((next) => setTimeout(next, 500))
      resolve(part.dataset.land)
    })()
  })`)
  await browser.evaluate(
    `document.getElementById('decades').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  await frames()
  const peeking = (await partStates()).filter((p) => p.shown > 0 && p.shown < 0.15)
  await sleep(LINGER_MS + 100)
  assert.ok(await landed(), 'parts still landing 5s later')
  const after = await partStates()
  const stayed = peeking.map((p) => {
    const now = after.find((q) => q.name === p.name)
    return `${p.name}: ${now?.land}, opacity ${now?.opacity}`
  })
  assert.ok(peeking.length > 0, 'no part peeking in at the screen’s edge to check')
  assert.deepEqual(
    { passed, stayed },
    { passed: 'wait', stayed: peeking.map((p) => `${p.name}: done, opacity 1`) },
  )
})

test('a heading reached by a header link or an intro button booms as it takes focus', async () => {
  // Section headings take focus only from these links (they are out of the Tab order): a jump to
  // one lands it as if seen, so its sound effect booms there, rather than at once, as Tab lands
  // what it reaches. The header's links wait hidden while the intro's buttons are on the screen
  // (see lib/sectionNav.ts), so they are followed while searching, where results take the intro's
  // place, and the sections below them haven't landed yet.
  const booms: Record<string, string> = {}
  for (const [from, label] of [
    ['.ab-nav a', 'Trending'],
    ['.ab-nav a', 'Pull'],
    ['.ab-nav a', 'Decades'],
    ['.ab-intro-actions a', 'Browse by decade'],
  ]) {
    await browser.load()
    assert.ok(await browser.titlesShown())
    if (from === '.ab-nav a') {
      await browser.search('frieren')
      assert.ok(
        await browser.waitFor(
          `document.querySelector('.ab-results .ab-strip-panel[href]')`,
          10_000,
        ),
      )
    }
    await browser.evaluate(`(() => {
      window.__booms = []
      addEventListener('animationstart', (event) => {
        if (event.animationName === 'ab-boom' && event.target.matches('.ab-sfx > span')) window.__booms.push(event.target.parentElement.id)
      }, true)
      ;[...document.querySelectorAll(${JSON.stringify(from)})].find((link) => link.textContent.trim() === ${JSON.stringify(label)}).focus()
      return true
    })()`)
    await browser.press('Enter')
    // The boom starts as the heading lands, a frame or more after the jump, later on a cold page.
    await browser.waitFor(`window.__booms.includes(document.activeElement.id)`, 2_000)
    booms[label] = await browser.evaluate<string>(
      `(document.activeElement.matches('.ab-sfx') ? '#' + document.activeElement.id : 'focus elsewhere') + ', ' + (window.__booms.includes(document.activeElement.id) ? 'boomed' : 'no boom')`,
    )
  }
  assert.deepEqual(booms, {
    Trending: '#ab-trending, boomed',
    Pull: '#pull, boomed',
    Decades: '#decades, boomed',
    'Browse by decade': '#decades, boomed',
  })
})

test('a part coming down from above lands as it shows below the header, on a phone too', async () => {
  // The header stays on screen: what is under it isn't seen. So scrolled up from the foot of the
  // page, 10px a frame, each part must land once 15% of it shows below the header, not while it
  // is still under it, where a heading's boom would play unseen. At rest at the foot, a part
  // peeking in by less lands after a moment, but it too must show below the header. On a phone
  // the header comes back as the page scrolls up, and a part that lands with much more than 15%
  // of it showing below it landed late.
  // And at 960px with widened text spacing, put on once the page has loaded: the header takes a
  // second row, 137px, and what lands must follow its new height. Letters 0.2em apart, more than
  // WCAG 1.4.12's least (0.12em), at which the header has kept one row since My List became a
  // link.
  const SPACING = `(async () => {
    const style = document.head.appendChild(document.createElement('style'))
    style.textContent = '* { line-height: 1.5 !important; letter-spacing: 0.2em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }'
    const header = document.querySelector('.ab-top')
    for (let agreed = 0; agreed < 5; ) {
      await new Promise(requestAnimationFrame)
      const published = getComputedStyle(document.documentElement).getPropertyValue('--top-h')
      agreed = published === header.offsetHeight + 'px' ? agreed + 1 : 0
    }
    return header.offsetHeight
  })()`
  const early: string[] = []
  for (const { spacing, ...screen } of [
    { width: 1440, height: 900, spacing: false },
    { width: 960, height: 900, spacing: true },
    { width: 390, height: 844, phone: true, spacing: false },
  ]) {
    await browser.load(screen)
    assert.ok(await browser.titlesShown())
    if (spacing)
      assert.ok((await browser.evaluate<number>(SPACING)) > 100, 'the header took no second row')
    early.push(
      ...(await browser.evaluate<string[]>(`new Promise((resolve) => {
    const frame = () => new Promise((next) => requestAnimationFrame(next))
    const header = document.querySelector('.ab-top')
    const early = []
    let scrolling = false
    new MutationObserver((records) => {
      for (const { target } of records) {
        if (target.dataset.land !== 'go') continue
        // Where its layout puts it: its slam's opening transform moves its box as it lands.
        let top = -scrollY
        for (let el = target; el; el = el.offsetParent) top += el.offsetTop
        const height = target.offsetHeight, under = header.getBoundingClientRect().bottom
        // What shows of it below the header, or the screen's top while a phone's header is hidden.
        const below = Math.max(0, Math.min(top + height, innerHeight) - Math.max(top, under, 0)) / height
        // Late: more than 15% showing, give or take the 40px four frames scroll while the
        // observer's report is on its way.
        if (scrolling && below * height > 0.15 * height + 40) early.push(target.className.split(' ')[0] + (target.id ? '#' + target.id : '') + ' landed late, ' + Math.round(below * 100) + '% of it showing')
        if (scrolling ? below < 0.14 : below <= 0) early.push(target.className.split(' ')[0] + (target.id ? '#' + target.id : '') + ' landed ' + Math.round(below * 100) + '% below the header' + (scrolling ? '' : ', at rest'))
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-land'] })
    ;(async () => {
      scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
      for (let i = 0; i < 20; i++) await frame()
      scrolling = true
      while (scrollY > 0) {
        scrollTo({ top: scrollY - 10, behavior: 'instant' })
        await frame()
      }
      resolve(early.map((line) => innerWidth + 'px: ' + line))
    })()
  })`)),
    )
  }
  assert.deepEqual(early, [], 'parts that landed under the header')
})

test('on a slow scroll a part lands at 15%, not as a sliver: slivers land only at rest', async () => {
  // Scrolled down 2px a frame (about 120px a second, a reading pace), the pull machine comes up
  // from the screen's foot: it must land once 15% of it shows, as a sliver's wait starts over
  // while the page moves. Landing as a sliver, it dropped in with 4% of it on screen.
  await browser.load()
  assert.ok(await browser.titlesShown())
  const landedAt = await browser.evaluate<string>(`new Promise((resolve) => {
    const frame = () => new Promise((next) => requestAnimationFrame(next))
    const machine = document.querySelector('.ab-machine')
    let top = -scrollY
    for (let el = machine; el; el = el.offsetParent) top += el.offsetTop
    scrollTo({ top: top + scrollY - innerHeight - 20, behavior: 'instant' })
    ;(async () => {
      for (let i = 0; i < 10; i++) await frame()
      for (let i = 0; i < 400 && machine.dataset.land === 'wait'; i++) {
        scrollTo({ top: scrollY + 2, behavior: 'instant' })
        await frame()
      }
      let at = -scrollY
      for (let el = machine; el; el = el.offsetParent) at += el.offsetTop
      const shown = Math.max(0, innerHeight - at) / machine.offsetHeight
      resolve(machine.dataset.land + ' with ' + Math.round(shown * 100) + '% showing')
    })()
  })`)
  const percent = Number(/(\d+)% showing/.exec(landedAt)?.[1])
  assert.ok(
    !landedAt.startsWith('wait') && percent >= 14 && percent <= 25,
    `the machine: ${landedAt}`,
  )
})

test('after the header grows, scrolling down still lands every part as it shows below it', async () => {
  // At 960px, widened text spacing put on after load gives the header a second row (letters 0.2em
  // apart, more than WCAG 1.4.12's least, at which it keeps one row since My List became a link):
  // the landing watches again from below its new height, every part still waiting included. So
  // scrolled down in 100px steps, with nothing else changing on the page, no part showing 15% or
  // more below the header may still wait 300ms later.
  await browser.load({ width: 960, height: 900 })
  assert.ok(await browser.titlesShown())
  const grew = await browser.evaluate<number>(`(async () => {
    const style = document.head.appendChild(document.createElement('style'))
    style.textContent = '* { line-height: 1.5 !important; letter-spacing: 0.2em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }'
    const header = document.querySelector('.ab-top')
    for (let agreed = 0; agreed < 5; ) {
      await new Promise(requestAnimationFrame)
      agreed = getComputedStyle(document.documentElement).getPropertyValue('--top-h') === header.offsetHeight + 'px' ? agreed + 1 : 0
    }
    return header.offsetHeight
  })()`)
  const stuck = await browser.evaluate<string[]>(`new Promise((resolve) => {
    const header = document.querySelector('.ab-top'), stuck = []
    // What shows of it below the header, inside the screen, and a card inside its row, which
    // clips what lies past its edges.
    const shownBelow = (el) => {
      const box = el.getBoundingClientRect(), under = header.getBoundingClientRect().bottom
      const row = el.closest('.ab-strip-row')?.getBoundingClientRect()
      const high = Math.max(0, Math.min(box.bottom, innerHeight, row?.bottom ?? Infinity) - Math.max(box.top, under, row?.top ?? 0))
      const wide = Math.max(0, Math.min(box.right, innerWidth, row?.right ?? Infinity) - Math.max(box.left, 0, row?.left ?? 0))
      return (high * wide) / (box.width * box.height)
    }
    ;(async () => {
      const end = document.documentElement.scrollHeight - innerHeight
      for (let y = 0; y <= end; y += 100) {
        scrollTo({ top: y, behavior: 'instant' })
        await new Promise((next) => setTimeout(next, 300))
        for (const part of document.querySelectorAll(${JSON.stringify(LANDING_PARTS)}))
          if (part.dataset.land === 'wait' && shownBelow(part) >= 0.15) stuck.push(y + 'px: ' + (part.id || part.className.split(' ')[0]))
      }
      resolve([...new Set(stuck)])
    })()
  })`)
  assert.ok(grew > 100, 'the header took no second row')
  assert.deepEqual(stuck, [], 'parts still waiting with 15% or more below the header')
})

test('48 Tabs straight after load never meet a part waiting or mid-slam, on a desktop or a phone', async () => {
  // Keyboard focus lands a part at once: whole, still and in place, however soon the visitor
  // Tabs, and whether the part was waiting or already landing (see landing.ts). PR 7's Tab walk
  // looks at each stop once the page has settled; this one starts at once.
  const met: string[] = []
  for (const screen of [
    { width: 1440, height: 900 },
    { width: 390, height: 844, phone: true },
  ]) {
    await browser.load(screen)
    assert.ok(await browser.titlesShown())
    await browser.evaluate('document.activeElement.blur(); scrollTo(0, 0); true')
    let reached = 0
    for (let i = 1; i <= 48; i++) {
      await browser.press('Tab')
      const part = await browser.evaluate<PartState | null>(
        `(() => { const part = document.activeElement.closest('[data-land]'); return part && ${STATES}[${PARTS}.indexOf(part)] })()`,
      )
      if (!part) continue
      reached++
      if (part.land !== 'done' || part.opacity !== 1 || part.moving)
        met.push(
          `${screen.width}px, Tab ${i}: ${part.name}, ${part.land}, opacity ${part.opacity}${part.moving ? ', moving' : ''}`,
        )
    }
    assert.ok(reached >= 20, `${screen.width}px: Tab reached only ${reached} parts`)
  }
  assert.deepEqual(met, [], 'parts Tab met waiting, see-through or mid-slam')
})

test('printed, every part shows, whether it has landed or not', async () => {
  // Waiting is for the screen: a printed page has no scrolling to land a part by.
  await browser.load()
  assert.ok(await browser.titlesShown())
  const motion = [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
  let printed: PartState[] = []
  try {
    await browser.send('Emulation.setEmulatedMedia', { media: 'print', features: motion })
    await frames()
    printed = await partStates()
  } finally {
    await browser.send('Emulation.setEmulatedMedia', { media: '', features: motion })
  }
  const waiting = printed.filter((p) => p.land === 'wait')
  assert.ok(waiting.length >= 6, `only ${waiting.length} parts waiting to print`)
  assert.deepEqual(
    printed.filter((p) => p.opacity !== 1).map((p) => `${p.name}: ${p.land}, opacity ${p.opacity}`),
    [],
    'parts missing from the printed page',
  )
})

test('a panel the hero’s shatter takes is left out of the slam, and handed back waiting, lands as it shows', async () => {
  // The shatter (see src/features/shatter) takes trending's panels, data-land="morph", and shows
  // each as its shard comes in: scrolled into view or focused, the slam leaves it be. Handed back
  // waiting, as the shatter does with a panel no shard reached, it lands as it shows, even handed
  // back in view, where the observer already watching it has no threshold left to cross.
  await browser.load()
  assert.ok(await browser.titlesShown())
  const panel = (n: number) =>
    `document.querySelectorAll('.ab-grid:not([aria-hidden]) > .ab-panel')[${n - 1}]`
  await browser.evaluate(
    `scrollTo(0, 0); ${panel(2)}.dataset.land = 'morph'; ${panel(5)}.dataset.land = 'morph'; true`,
  )
  await frames()
  await browser.evaluate(`${panel(5)}.scrollIntoView({ block: 'center' }); true`)
  // Proof the slam has seen what is in view: another panel there has landed.
  assert.ok(
    await browser.waitFor(
      `[...document.querySelectorAll('.ab-grid:not([aria-hidden]) > .ab-panel')].some((li, i) => i !== 4 && li.dataset.land === 'done' && li.getBoundingClientRect().top < innerHeight && li.getBoundingClientRect().bottom > 0)`,
      5_000,
    ),
    'nothing in view landed',
  )
  const seen = await browser.evaluate<string>(`${panel(5)}.dataset.land`)
  await browser.evaluate(`${panel(2)}.querySelector('.ab-link').focus(); true`)
  const focused = await browser.evaluate<string>(`${panel(2)}.dataset.land`)
  await browser.evaluate(`${panel(5)}.dataset.land = 'wait'; true`)
  const handedBack = await browser.waitFor(`${panel(5)}.dataset.land === 'done'`, 3_000)
  assert.deepEqual(
    { seen, focused, handedBack },
    { seen: 'morph', focused: 'morph', handedBack: true },
  )
})

test('cards landing together, even far along their row, show in full one after another, 60ms apart', async () => {
  // A card's pop starts its place among those landing with it (--k) steps of 60ms after the first:
  // not by how far along the row it is, which left the last cards blank for nearly two seconds. So
  // the decade's row jumps to its end, and each card that lands there must show in full within its
  // pop (0.6s), its place's delay and 0.3s more.
  await browser.load()
  assert.ok(await browser.titlesShown())
  await browser.evaluate(
    `document.getElementById('decades').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  assert.ok(await landed(), 'cards still landing 5s later')
  const { slow, timed } = await browser.evaluate<{
    slow: string[]
    timed: number
  }>(`new Promise((resolve) => {
    const row = document.querySelector('.ab-strip-row:not([aria-hidden])')
    const went = new Map(), slow = []
    let timed = 0
    new MutationObserver((records) => {
      for (const { target } of records)
        if (target.dataset.land === 'go') timed++, went.set(target, { at: performance.now(), k: Number(target.style.getPropertyValue('--k') || 0) })
    }).observe(row, { subtree: true, attributes: true, attributeFilter: ['data-land'] })
    row.scrollTo({ left: row.scrollWidth, behavior: 'instant' })
    const since = performance.now()
    requestAnimationFrame(function look() {
      for (const [card, { at, k }] of went) {
        if (Number(getComputedStyle(card.firstElementChild).opacity) === 1) { went.delete(card); continue }
        const allowed = 600 + k * 60 + 300
        if (performance.now() - at > allowed) { slow.push('card ' + ([...row.children].indexOf(card) + 1) + ' (place ' + k + ') not in full ' + allowed + 'ms after landing'); went.delete(card) }
      }
      if (performance.now() - since > 3000) resolve({ slow, timed })
      else requestAnimationFrame(look)
    })
  })`)
  assert.ok(timed >= 3, `only ${timed} cards landed at the row's end`)
  assert.deepEqual(slow, [], 'cards that took too long to show')
})

test('the splash panel is done once its slam has played, while its cover still drifts on screen', async () => {
  // The splash cover drifts as the page scrolls (a scroll-driven animation, which ends only once
  // scrolled through): a part is done once its slam's own animations, on the page's clock, end.
  // Waiting on the drift too, the splash stayed landing for as long as it was on screen.
  await browser.load()
  assert.ok(await browser.titlesShown())
  await browser.evaluate(
    `document.getElementById('ab-trending').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
  )
  await sleep(2000)
  const splash = await browser.evaluate<string>(`(() => {
    const splash = document.querySelector('.ab-grid:not([aria-hidden]) > .ab-splash'), box = splash.getBoundingClientRect()
    return splash.dataset.land + (box.bottom > 0 && box.top < innerHeight ? ', on screen' : ', off screen')
  })()`)
  assert.equal(splash, 'done, on screen')
})

test('a landed panel shows its cover, with no ink block left over it', async () => {
  // The ink block covers a panel only while it lands, then wipes off: left on, every landed panel
  // turned solid ink. So once the page has been scrolled through, each landed panel's ink block
  // (its ::after) must be gone.
  await browser.load()
  assert.ok(await browser.titlesShown())
  await scrollDown()
  assert.ok(await landed(), 'parts still landing 5s later')
  const inked = await browser.evaluate<string[]>(
    `[...document.querySelectorAll('.ab-grid:not([aria-hidden]) > .ab-panel[data-land="done"]')].flatMap((panel, i) => getComputedStyle(panel, '::after').content === 'none' ? [] : ['panel ' + (i + 1) + ': ink block ' + getComputedStyle(panel, '::after').backgroundColor])`,
  )
  const panels = await browser.evaluate<number>(
    `document.querySelectorAll('.ab-grid:not([aria-hidden]) > .ab-panel[data-land="done"]').length`,
  )
  assert.equal(panels, 9, 'not every trending panel landed')
  assert.deepEqual(inked, [], 'landed panels with their ink block still over them')
})

test('every part is marked before the browser first draws it, and plays no load-time entrance', async () => {
  // Frame by frame from the page's first moment, through a slow first visit (the empty panels
  // giving way to the titles), a reload halfway down the page, a decade picked and a search:
  // no frame may draw a part not yet marked, which would show it, then hide it, then land it.
  const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__unmarked = new Set()
      requestAnimationFrame(function look() {
        for (const part of document.querySelectorAll(${JSON.stringify(LANDING_PARTS)}))
          if (!part.dataset.land) window.__unmarked.add(location.search + ' ' + (part.id || part.className.split(' ')[0]))
        requestAnimationFrame(look)
      })`,
  })
  const unmarked: string[] = []
  const take = async () =>
    unmarked.push(...(await browser.evaluate<string[]>('[...window.__unmarked]')))
  let entering: string[] = []
  try {
    await browser.forget()
    await browser.holdAniList(2500)
    try {
      await browser.load()
      assert.ok(await browser.titlesShown())
    } finally {
      await browser.holdAniList(0)
    }
    await frames()
    entering = await browser.evaluate<string[]>(
      `${PARTS}.filter((el) => el.dataset.land !== 'go' && el.getAnimations({ subtree: true }).some((a) => ${JSON.stringify(ENTRANCES)}.includes(a.animationName))).map((el) => el.className)`,
    )
    // A decade picked, then a search.
    const first = `document.querySelector('[aria-labelledby="decades"] .ab-strip-row:not([aria-hidden]) .ab-strip-title')?.textContent`
    const nineties = await browser.evaluate<string>(first)
    await browser.evaluate(`document.querySelector('.ab-eras input[value="1980s"]').click(); true`)
    assert.ok(
      await browser.waitFor(`${first} !== ${JSON.stringify(nineties)}`),
      'the 1980s never came',
    )
    await browser.search('frieren')
    assert.ok(await browser.waitFor(`document.querySelector('.ab-results .ab-strip-panel[href]')`))
    await frames()
    await take()
    // Reloaded halfway down, where the browser puts the visitor back before anything is marked.
    await browser.search('')
    await browser.evaluate(
      `document.getElementById('pull').scrollIntoView({ block: 'start', behavior: 'instant' }); true`,
    )
    // Page.reload returns before the new page replaces the old one, which would answer at once,
    // and the next look would meet the page mid-replacement: so the old one is marked.
    await browser.evaluate(`window.__beforeReload = true; true`)
    await browser.send('Page.reload', {})
    await browser.waitFor(
      `!window.__beforeReload && document.readyState === 'complete' && document.querySelector('#main')`,
      30_000,
    )
    assert.ok(await browser.titlesShown())
    await frames()
    await take()
  } finally {
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  }
  assert.deepEqual({ unmarked: [...new Set(unmarked)], entering }, { unmarked: [], entering: [] })
})

test('the empty panels and cards that hold the titles’ place never wait or land', async () => {
  // A slow first visit: while the titles are on their way, the empty panels and cards are
  // scrolled to, top to bottom. None may be a part (they are hidden from screen readers, in an
  // aria-hidden row), and each shows as it is: caught up in the landing, they waited, then slammed
  // in, and the titles slammed in over them a second time.
  await browser.forget()
  await browser.holdAniList(4000)
  let wrong: string[] = []
  try {
    await browser.load()
    const end = await browser.evaluate<number>(
      'document.documentElement.scrollHeight - innerHeight',
    )
    for (let y = 0; y <= end + 150; y += 300) {
      await browser.evaluate(`scrollTo(0, ${Math.min(y, end)}); true`)
      await frames()
      wrong.push(
        ...(await browser.evaluate<
          string[]
        >(`[...document.querySelectorAll('[aria-hidden="true"] .ab-skeleton-fill')].flatMap((fill) => {
          const card = fill.closest('li'), shown = fill.closest('.ab-strip-panel') ?? card
          const marked = card.dataset.land ?? card.querySelector('[data-land]')?.dataset.land
          const see = Number(getComputedStyle(shown).opacity)
          return marked || see !== 1 ? [(card.closest('.ab-strip') ? 'an empty card' : 'an empty panel') + (marked ? ', ' + marked : '') + ', opacity ' + see] : []
        })`)),
      )
    }
    const skeletons = await browser.evaluate<number>(
      `document.querySelectorAll('[aria-hidden="true"] .ab-skeleton-fill').length`,
    )
    assert.ok(skeletons >= 9, `only ${skeletons} empty panels and cards while the titles were held`)
  } finally {
    await browser.holdAniList(0)
  }
  wrong = [...new Set(wrong)]
  assert.deepEqual(wrong, [], 'empty panels or cards caught up in the landing')
})

test('scrolling down, up and down again replays nothing, and neither does a moved panel', async () => {
  await browser.load()
  assert.ok(await browser.titlesShown())
  await scrollDown()
  assert.ok(await landed(), 'parts still landing 5s later')
  // From here on, note any slam that starts again on a part that has landed, or a part that leaves
  // done (cards past a row's edge still wait, unseen).
  await browser.evaluate(`(() => {
    window.__replays = []
    const slams = ${JSON.stringify(SLAMS)}
    const landed = new Set(document.querySelectorAll('[data-land="done"]'))
    window.__watched = landed.size
    document.addEventListener('animationstart', (event) => {
      if (slams.includes(event.animationName) && landed.has(event.target.closest('[data-land]'))) window.__replays.push(event.animationName + ' on ' + event.target.className)
    }, true)
    new MutationObserver((records) => {
      for (const { target, oldValue } of records)
        if (oldValue === 'done' && target.dataset.land !== 'done') window.__replays.push('back to ' + target.dataset.land)
    }).observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-land'] })
    return true
  })()`)
  await scrollDown({ up: true })
  await scrollDown()
  // React reorders keyed panels by moving them, as a refresh does, which restarts any animation.
  await browser.evaluate(`(() => {
    const grid = document.querySelector('.ab-grid:not([aria-hidden])')
    grid.prepend(grid.lastElementChild)
    return true
  })()`)
  await frames()
  await sleep(300)
  assert.ok(
    (await browser.evaluate<number>('window.__watched')) >= 20,
    'few parts had landed to watch',
  )
  assert.deepEqual(await browser.evaluate('window.__replays'), [], 'slams that played again')
})

test('reduced motion, from the device or the site’s switch, hides nothing and moves nothing', async () => {
  const still = `${STATES}.filter((p) => p.opacity !== 1 || p.moving).map((p) => p.name + ': ' + p.land + ', opacity ' + p.opacity)`
  // The device asks from the start: every part shows, all the way down.
  await browser.load({ reduceMotion: true })
  assert.ok(await browser.titlesShown())
  const device: string[] = []
  await scrollDown({
    each: async (y) =>
      device.push(...(await browser.evaluate<string[]>(still)).map((p) => `${y}px: ${p}`)),
  })
  // The site's switch, turned on mid-slam: whatever was waiting or landing shows, still.
  await browser.load()
  assert.ok(await browser.titlesShown())
  let site: string[] = []
  try {
    await browser.evaluate(`document.getElementById('ab-trending').scrollIntoView(); true`)
    await sleep(150)
    assert.ok(
      await browser.evaluate<boolean>(`Boolean(document.querySelector('[data-land="go"]'))`),
      'nothing was landing as the switch was turned on',
    )
    await browser.evaluate(`document.getElementById('reduce-motion').click(); true`)
    await frames()
    site = await browser.evaluate<string[]>(still)
  } finally {
    await browser.evaluate(
      `localStorage.removeItem('anibeam:motion'); delete document.documentElement.dataset.motion; true`,
    )
  }
  assert.deepEqual({ device, site }, { device: [], site: [] })
})

test('no part’s box moves while it lands, and scrolling the whole page shifts it less than 0.1', async (t) => {
  // A slam may move only transform and opacity, which leave the layout alone. Chrome's layout
  // shifts can't show that by themselves: they skip the few pixels a smooth animation moves a
  // frame. So, frame by frame, each landing part's own box must stay where it was laid out:
  // offsetTop and the rest ignore transforms.
  const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__shifts = []
      new PerformanceObserver((list) => window.__shifts.push(...list.getEntries())).observe({ type: 'layout-shift', buffered: true })
      window.__moved = []
      window.__seen = new Set()
      const boxes = new WeakMap()
      const box = (el) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight].join(' ')
      requestAnimationFrame(function look() {
        for (const part of document.querySelectorAll('[data-land="go"]')) {
          const now = box(part), then = boxes.get(part)
          if (then && then !== now) window.__moved.push(part.className + ': ' + then + ' to ' + now)
          boxes.set(part, now)
          window.__seen.add(part)
        }
        requestAnimationFrame(look)
      })`,
  })
  try {
    await browser.load()
    assert.ok(await browser.titlesShown())
    await scrollDown()
    await landed()
    // Every shift added up, from the start of the load: stricter than CLS's busiest window.
    const { shifted, moved, seen } = await browser.evaluate<{
      shifted: number
      moved: string[]
      seen: number
    }>(
      '({ shifted: window.__shifts.reduce((sum, shift) => sum + shift.value, 0), moved: [...new Set(window.__moved)].slice(0, 6), seen: window.__seen.size })',
    )
    t.diagnostic(`layout shift while scrolling: ${shifted.toFixed(4)}`)
    assert.ok(seen >= 20, `only ${seen} parts watched as they landed`)
    assert.deepEqual(moved, [], 'parts whose box moved while they landed')
    assert.ok(shifted < 0.1, `the page shifted ${shifted.toFixed(4)}`)
  } finally {
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  }
})

test('on a phone nothing overflows sideways, even mid-slam', async () => {
  await browser.load({ width: 390, height: 844, phone: true })
  assert.ok(await browser.titlesShown())
  const wide: string[] = []
  // The widest the page gets, frame by frame, for 300ms after each step, while the parts that
  // came into view slam in (from 1.14 times their size).
  await scrollDown({
    settle: 0,
    each: async (y) => {
      const width = await browser.evaluate<number>(`new Promise((resolve) => {
        let widest = 0
        const since = performance.now()
        const look = () => {
          widest = Math.max(widest, document.documentElement.scrollWidth)
          if (performance.now() - since > 300) resolve(widest)
          else requestAnimationFrame(look)
        }
        requestAnimationFrame(look)
      })`)
      if (width > 390) wide.push(`${y}px: ${width}px wide`)
    },
  })
  assert.deepEqual(wide, [], 'the page wider than the phone')
})
