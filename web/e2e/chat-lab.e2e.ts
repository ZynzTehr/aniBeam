// Draft PR 0 only, never merged: the chat lab at /?proto=chat (Phase 7 plan, PR 0), where the
// plan's open choices are tried in the real title card. These checks hold it to what the plan asks
// of it: its switches, the scene in the real card, and the iPhone's fit. The lab asks AniList's
// API, Google and Firebase for nothing, so neither do these checks.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build, type Rolldown } from 'vite'
import { BASE_URL, Browser, poll } from './browser.ts'

let browser: Browser
// Every request the page made from the browser's start (see watchRequests).
let requests: { url: string; error?: string }[]
before(async () => {
  browser = await Browser.open()
  requests = await browser.watchRequests()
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

const PHONE = { width: 390, height: 844, phone: true }
const DESKTOP = { width: 1440, height: 900, phone: false }
type Screen = { width: number; height: number; phone: boolean }
const at = (path: string) => new URL(path, BASE_URL).href
const LAB = '/?proto=chat'

// The plan's recommendation for each switch, as PR 0 asks the lab to start on.
const RECOMMENDED = {
  d6: 'a',
  d7: 'a',
  d8: 'a',
  d9: 'a',
  d10: 'a',
  d11cover: 'cover',
  d11turn: 'episodes',
  d11speed: '0.6',
  d11widget: 'chat',
  d12: 'a',
  w1: 'a',
  w2: 'a',
  w3: 'a',
}

/** Opens the lab at `query` (after ?proto=chat) on `screen`, with nothing saved from before. */
async function openLab(screen: Screen, { query = '', reduceMotion = true } = {}) {
  await browser.forget()
  await browser.load({ ...screen, reduceMotion, url: at(`${LAB}${query}`) })
}

const HEADING = `document.querySelector('h1')?.textContent.replace(/\\s+/g, ' ').trim() ?? ''`
const where = () => browser.evaluate<string>(`location.pathname + location.search`)
const picksIn = (address: string) =>
  Object.fromEntries(
    Object.keys(RECOMMENDED).map((key) => [key, new URL(address, BASE_URL).searchParams.get(key)]),
  )
// Each switch in the panel: its key, its legend, and the option picked.
const SWITCHES = `[...document.querySelectorAll('.ab-lab-switch')].map((group) => ({ key: group.dataset.switch, legend: group.querySelector('legend').textContent.trim(), picked: group.querySelector('input:checked')?.value ?? null }))`

// Reloads the page and waits for the new one: Page.reload returns before it replaces the old one.
async function reload() {
  await browser.evaluate(`window.__beforeReload = true; true`)
  await browser.send('Page.reload')
  await browser.waitFor(`!window.__beforeReload && document.readyState === 'complete'`)
}

test('the chat lab opens at /?proto=chat, its switches on the plan’s picks, kept in the address', async () => {
  for (const screen of [DESKTOP, PHONE]) {
    await openLab(screen)
    assert.ok(
      await browser.waitFor(`/Chat lab/.test(${HEADING})`, 10_000),
      `at ${screen.width}px, /?proto=chat draws the lab heading, not "${await browser.evaluate(HEADING)}"`,
    )
    assert.deepEqual(
      picksIn(await where()),
      RECOMMENDED,
      `at ${screen.width}px, the address holds every pick, on the plan’s recommendations`,
    )
  }
  await browser.evaluate(`document.querySelector('.ab-lab-bar button').click(); true`)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-lab-panel')?.matches(':modal')`))
  const switches =
    await browser.evaluate<{ key: string; legend: string; picked: string }[]>(SWITCHES)
  assert.deepEqual(
    Object.fromEntries(
      switches.filter(({ key }) => key in RECOMMENDED).map(({ key, picked }) => [key, picked]),
    ),
    RECOMMENDED,
    'each switch starts on the plan’s recommendation',
  )
  for (const decision of ['D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12'])
    assert.ok(
      switches.some(({ legend }) => legend.startsWith(`${decision} `)),
      `the switches include one numbered ${decision}`,
    )
  // A pick goes in the address at once, and a reload keeps it.
  await browser.evaluate(`document.querySelector('input[name="d8"][value="b"]').click(); true`)
  assert.ok(await browser.waitFor(`new URLSearchParams(location.search).get('d8') === 'b'`))
  await reload()
  assert.ok(await browser.waitFor(`/Chat lab/.test(${HEADING})`))
  assert.equal(
    await browser.evaluate(`document.querySelector('input[name="d8"]:checked')?.value`),
    'b',
    'a reload keeps the pick',
  )
})

// AniList's API, Google's hosts and Firebase's (sign-in, from PR 4). Covers still load from
// AniList's image server, as on the site.
const TOLD =
  /^https?:\/\/([^/]*\.)?(graphql\.anilist\.co|google(apis)?\.com|gstatic\.com|firebaseapp\.com|firebaseio\.com|web\.app)(:\d+)?\//

test('the chat lab asks AniList’s API, Google and Firebase for nothing', async () => {
  const before = requests.length
  await openLab(PHONE)
  // Where the lab opens, open a title's card and close it again; the requests are counted either
  // way, so a page that isn't the lab shows what it asked for.
  const opened = await browser.waitFor(`/Chat lab/.test(${HEADING})`, 10_000)
  if (opened) {
    await browser.evaluate(`document.querySelector('.ab-lab-title').click(); true`)
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`))
    // And chat there: open the scene where it has one, pick the latest room, post, and wait for
    // the made-up reply.
    const chat = await browser.evaluate<boolean>(
      `(() => { const button = [...document.querySelectorAll('dialog.ab-card button')].find((button) => button.textContent.trim() === 'Chat about it'); button?.click(); return Boolean(button) })()`,
    )
    if (chat) {
      await browser.evaluate(
        `[...document.querySelectorAll('dialog.ab-card .ab-lab-chip')].find((chip) => chip.textContent.startsWith('Latest')).click(); true`,
      )
      assert.ok(await browser.waitFor(`document.querySelector('#ab-lab-say')`))
      await browser.evaluate(`document.querySelector('#ab-lab-say').focus(); true`)
      await browser.send('Input.insertText', { text: 'Nothing leaves the page' })
      await browser.press('Enter')
      assert.ok(
        await browser.waitFor(
          `document.querySelector('dialog.ab-card .ab-lab-list').textContent.includes('made-up reply')`,
          5_000,
        ),
      )
    }
    await browser.press('Escape')
    assert.ok(await browser.waitFor(`!document.querySelector('dialog.ab-card')`))
  }
  assert.deepEqual(
    requests
      .slice(before)
      .map(({ url }) => url)
      .filter((url) => TOLD.test(url)),
    [],
    'requests to AniList’s API, Google or Firebase',
  )
  assert.ok(opened, `/?proto=chat draws the lab heading, not "${await browser.evaluate(HEADING)}"`)
  assert.equal(
    await browser.evaluate(`document.querySelector('[data-lab="requests"]')?.textContent`),
    '0',
    'the lab’s own counter says 0',
  )
})

// The site's stylesheet on main (7408b11), by its name, which is made from its contents.
const MAIN_CSS = 'assets/index-BHZ9eb8z.css'

test('the production build holds the lab as a file of its own, Firebase in another, and the site’s stylesheet as main’s', async () => {
  const web = fileURLToPath(new URL('../', import.meta.url))
  // Built for production, as Vercel builds the draft's preview: import.meta.env.DEV is false.
  const environment = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  const output = (await build({
    root: web,
    logLevel: 'silent',
    build: { write: false },
  })) as Rolldown.RolldownOutput
  process.env.NODE_ENV = environment
  const chunks = output.output.filter((file) => file.type === 'chunk')
  // What every visit loads: the entry and what it imports, not what it imports only when asked to.
  const loaded = new Set<string>()
  const load = (name: string) => {
    if (loaded.has(name)) return
    loaded.add(name)
    chunks.find((chunk) => chunk.fileName === name)?.imports.forEach(load)
  }
  chunks.filter((chunk) => chunk.isEntry).forEach((chunk) => load(chunk.fileName))
  const lab = chunks.filter((chunk) => chunk.moduleIds.some((id) => id.includes('/src/lab/chat/')))
  const start = lab.filter((chunk) =>
    chunk.moduleIds.some((id) => id.endsWith('/src/lab/chat/ChatLab.tsx')),
  )
  assert.deepEqual(
    start.map((chunk) => ({ everyVisit: loaded.has(chunk.fileName) })),
    [{ everyVisit: false }],
    'the lab is one file of its own in the production build, loaded only at its address',
  )
  // Firebase, for the real Google popup (D2 A), is in a file of its own that only the lab's file
  // asks for, by import(), as the sign-in sheet opens: never with the lab, never every visit.
  const firebase = (chunk: Rolldown.OutputChunk) =>
    chunk.moduleIds.some((id) => /\/node_modules\/@?firebase\//.test(id))
  const signIn = chunks.filter(firebase)
  assert.deepEqual(
    signIn.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      lab: lab.includes(chunk),
      askedForBy: chunks
        .filter((other) => other.dynamicImports.includes(chunk.fileName))
        .map((other) => (start.includes(other) ? 'the lab' : other.fileName)),
      importedBy: chunks
        .filter((other) => other.imports.includes(chunk.fileName))
        .map(({ fileName }) => fileName),
    })),
    [{ everyVisit: false, lab: true, askedForBy: ['the lab'], importedBy: [] }],
    'Firebase is in one file of its own, which only the lab asks for, by import()',
  )
  // socket.io-client is only weighed (scripts/lab-chat-bytes.ts), never built into the site.
  assert.deepEqual(
    chunks.filter((chunk) => chunk.moduleIds.some((id) => id.includes('/socket.io-client/'))),
    [],
    'socket.io-client is in no file of the site',
  )
  assert.deepEqual(
    output.output.filter((file) => file.fileName.endsWith('.css')).map((file) => file.fileName),
    [MAIN_CSS],
    'the site’s one stylesheet keeps main’s name, so its contents are main’s',
  )
})

// ---------- The scene in the real card (PR 0 item 2) ----------

// The lab's titles: Frieren (28 episodes), Cowboy Bebop (26), One Piece (episode 1,181 airing),
// Black Clover (170), The Apothecary Diaries season 3 (episode 4 airing), Akira (a movie) and
// THE ONE PIECE (no format, not yet released).
const FRIEREN = 154587
const BEBOP = 1
const ONE_PIECE = 21
const BLACK_CLOVER = 97940
const APOTHECARY = 195516
const AKIRA = 47
const THE_ONE_PIECE = 171630

const CARD = `document.querySelector('dialog.ab-card[open]')`
const SCENE = `document.querySelector('dialog.ab-card .ab-lab-scene')`
const CHAT_BUTTON = `[...document.querySelectorAll('dialog.ab-card .ab-row-actions button')].find((button) => button.textContent.trim() === 'Chat about it')`
const FOCUSED = `(() => { const at = document.activeElement; return !at || at === document.body ? 'the page' : at.id ? '#' + at.id : at.getAttribute('aria-label') ?? at.textContent.replace(/\\s+/g, ' ').trim() })()`

/** Opens a title's card in the lab at its shared address (&title=), with `query` after it. */
async function openCard(id: number, screen: Screen = PHONE, query = '', reduceMotion = true) {
  await openLab(screen, { query: `&title=${id}${query}`, reduceMotion })
  assert.ok(await browser.waitFor(CARD, 10_000), `the card for ${id} opened`)
  await browser.animationsDone()
}

/** Presses "Chat about it" from the keyboard and waits for the scene. */
async function openChat() {
  assert.ok(
    await browser.evaluate(`Boolean(${CHAT_BUTTON})`),
    'the card offers a live “Chat about it” (main’s is “Chat about it Soon”, disabled)',
  )
  await browser.evaluate(`${CHAT_BUTTON}.focus(); true`)
  await browser.press('Enter')
  assert.ok(await browser.waitFor(SCENE), 'the chat scene opened')
}

/** The open card's name, as Chrome's accessibility tree has it. */
async function cardName() {
  const { result } = await browser.send('Runtime.evaluate', { expression: CARD })
  const { nodes } = await browser.send('Accessibility.getPartialAXTree', {
    objectId: result.objectId,
    fetchRelatives: false,
  })
  return String(nodes[0].name?.value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The picker's buttons and list, as shown. */
const PICKER = `(() => {
  const picker = document.querySelector('dialog.ab-card .ab-lab-picker')
  return picker && {
    buttons: [...picker.querySelectorAll('button')].map((button) => button.textContent.trim()),
    episodes: [...picker.querySelectorAll('select option')].filter((option) => option.value).length,
    box: Boolean(picker.querySelector('input[type="number"]')),
  }
})()`
const LIST_NAME = `document.querySelector('dialog.ab-card .ab-lab-list')?.getAttribute('aria-label') ?? null`
const LINE = `document.querySelector('dialog.ab-card .ab-lab-pick-first')?.textContent ?? null`

test('“Chat about it” swaps the details for the scene, and Details swaps them back, focus and name kept', async () => {
  for (const screen of [PHONE, DESKTOP]) {
    await openCard(FRIEREN, screen)
    const title = 'Frieren: Beyond Journey’s End'
    assert.equal(await cardName(), title, `at ${screen.width}px, the card is named by its title`)
    await openChat()
    assert.deepEqual(
      await browser.evaluate(`(() => {
        const copy = document.querySelector('dialog.ab-card .ab-sheet-copy')
        return { hidden: copy.hidden, inert: copy.inert, heading: document.querySelector('#ab-lab-scene-title')?.textContent.trim() }
      })()`),
      { hidden: true, inert: true, heading: `Chat ${title}` },
      `at ${screen.width}px, the details stay in the card, hidden and inert, under the scene`,
    )
    assert.equal(
      await browser.evaluate(FOCUSED),
      '#ab-lab-scene-title',
      `at ${screen.width}px, focus lands on the scene’s heading`,
    )
    assert.equal(await cardName(), title, `at ${screen.width}px, the card keeps its name in chat`)
    await browser.evaluate(
      `[...document.querySelectorAll('dialog.ab-card .ab-lab-scene button')].find((button) => /Details/.test(button.textContent)).focus(); true`,
    )
    await browser.press('Enter')
    assert.ok(await browser.waitFor(`!${SCENE}`), 'Details closed the scene')
    assert.deepEqual(
      await browser.evaluate(`(() => {
        const copy = document.querySelector('dialog.ab-card .ab-sheet-copy')
        return { hidden: copy.hidden, inert: copy.inert }
      })()`),
      { hidden: false, inert: false },
      `at ${screen.width}px, the details are back`,
    )
    assert.equal(
      await browser.evaluate(FOCUSED),
      'Chat about it',
      `at ${screen.width}px, Details puts focus back on “Chat about it”`,
    )
    assert.equal(await cardName(), title, `at ${screen.width}px, the card keeps its name`)
  }
})

test('the picker follows D8: General alone for a movie, a chip each up to 26 episodes, a list past that', async () => {
  const chips = (aired: number) => [
    'General',
    ...Array.from({ length: aired }, (_, i) => `Ep ${i + 1}`),
  ]
  const long = (aired: number) => ({
    buttons: ['General', `Latest (Ep ${aired})`, 'Previous', 'Next'],
    episodes: aired,
    box: false,
  })
  const expected = [
    { id: FRIEREN, picker: long(28), list: null, line: true },
    { id: BEBOP, picker: { buttons: chips(26), episodes: 0, box: false }, list: null, line: true },
    { id: ONE_PIECE, picker: long(1180), list: null, line: true },
    { id: BLACK_CLOVER, picker: long(170), list: null, line: true },
    {
      id: APOTHECARY,
      picker: { buttons: chips(3), episodes: 0, box: false },
      list: null,
      line: true,
    },
    { id: AKIRA, picker: null, list: 'Messages in General', line: false },
    { id: THE_ONE_PIECE, picker: null, list: 'Messages in General', line: false },
  ]
  for (const { id, picker, list, line } of expected) {
    await openCard(id)
    await openChat()
    assert.deepEqual(
      {
        picker: await browser.evaluate(PICKER),
        list: await browser.evaluate(LIST_NAME),
        line: Boolean(await browser.evaluate(LINE)),
      },
      { picker, list, line },
      `title ${id}: its picker, and the room it opens (D9 A: the picker first, with its line)`,
    )
  }
  // The other two pickers, on One Piece: a chip for every one of its 1,180 rooms, or a number box.
  await openCard(ONE_PIECE, PHONE, '&d8=b')
  await openChat()
  assert.equal(
    (await browser.evaluate<{ buttons: string[] }>(PICKER)).buttons.length,
    1181,
    'D8 B: One Piece draws a chip for General and each of its 1,180 aired episodes',
  )
  await openCard(ONE_PIECE, PHONE, '&d8=c')
  await openChat()
  assert.deepEqual(
    await browser.evaluate(PICKER),
    { buttons: ['General', 'Previous', 'Next'], episodes: 0, box: true },
    'D8 C: a number box with Previous and Next',
  )
  // B and C change only how a series' episodes are picked: a movie has General alone under each.
  for (const d8 of ['b', 'c']) {
    await openCard(AKIRA, PHONE, `&d8=${d8}`)
    await openChat()
    assert.deepEqual(
      { picker: await browser.evaluate(PICKER), list: await browser.evaluate(LIST_NAME) },
      { picker: null, list: 'Messages in General' },
      `D8 ${d8.toUpperCase()}: Akira, a movie, opens General, with no picker`,
    )
  }
})

test('a room’s messages are one Tab stop, and the arrow keys move inside them', async () => {
  await openCard(BEBOP)
  await openChat()
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card .ab-lab-chip')].find((chip) => chip.textContent === 'Ep 5').click(); true`,
  )
  assert.ok(await browser.waitFor(`${LIST_NAME} === 'Messages in Episode 5'`), 'Episode 5 opened')
  assert.equal(
    new URL(await where(), BASE_URL).searchParams.get('ep'),
    '5',
    'the room is in the address',
  )
  // From the picker's one stop (the open room's chip) to the composer: the list, then the box.
  const stops: string[] = []
  await browser.evaluate(
    `document.querySelector('dialog.ab-card .ab-lab-chip[aria-pressed="true"]').focus(); true`,
  )
  for (let i = 0; i < 3; i++) {
    await browser.press('Tab')
    stops.push(await browser.evaluate<string>(FOCUSED))
  }
  assert.deepEqual(
    stops.map((stop) => (stop.startsWith('aki') || stop.length > 40 ? 'a message' : stop)),
    ['Messages in Episode 5', '#ab-lab-say', 'Post'],
    'from the picker, Tab reaches the list, the text box and Post',
  )
  // Into the list: Up from the list goes to the newest message, then up one; Home and End go to
  // the oldest and the newest; Page Up moves by a screen.
  await browser.press('Tab', true)
  await browser.press('Tab', true)
  const at = `(() => { const items = [...document.querySelectorAll('dialog.ab-card .ab-lab-list > li')]; return { at: items.indexOf(document.activeElement), of: items.length } })()`
  type At = { at: number; of: number }
  await browser.press('ArrowUp')
  const newest = await browser.evaluate<At>(at)
  assert.equal(newest.at, newest.of - 1, 'Up from the list goes to the newest message')
  await browser.press('ArrowUp')
  assert.equal((await browser.evaluate<At>(at)).at, newest.of - 2, 'Up again goes up one')
  await browser.press('Home')
  assert.equal((await browser.evaluate<At>(at)).at, 0, 'Home goes to the oldest')
  await browser.press('ArrowDown')
  assert.equal((await browser.evaluate<At>(at)).at, 1, 'Down goes down one')
  await browser.press('End')
  assert.equal((await browser.evaluate<At>(at)).at, newest.of - 1, 'End goes to the newest')
  await browser.press('PageUp')
  assert.ok((await browser.evaluate<At>(at)).at < newest.of - 1, 'Page Up moves up a screen')
  // The focused message is the list's one stop, with its own Report right after it (fixed choice
  // 38): Tab goes to Report, then the text box, and Shift and Tab come back the same way.
  await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUSED), 'Report', 'Tab from a message: its Report')
  await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUSED), '#ab-lab-say', 'Tab from Report: the text box')
  for (let i = 0; i < 3; i++) await browser.press('Tab', true)
  assert.equal(await browser.evaluate(FOCUSED), 'Ep 5', 'Shift and Tab from it: the picker')
  // A message of yours, then the made-up reply, add no stop and move no focus.
  await browser.evaluate(`document.querySelector('#ab-lab-say').focus(); true`)
  await browser.send('Input.insertText', { text: 'See you next episode' })
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(
      `[...document.querySelectorAll('dialog.ab-card .ab-lab-list > li')].at(-1)?.textContent.includes('made-up reply')`,
      5_000,
    ),
    'a made-up reply comes after a message of yours',
  )
  assert.deepEqual(
    await browser.evaluate(
      `({ focused: document.activeElement.id, stops: [...document.querySelectorAll('dialog.ab-card .ab-lab-list, dialog.ab-card .ab-lab-list *')].filter((part) => part.tabIndex >= 0).map((part) => (part.matches('li') ? 'a message' : part.textContent.trim())) })`,
    ),
    { focused: 'ab-lab-say', stops: ['a message', 'Report'] },
    'focus stays in the text box, and the list is still one message’s stop, with its Report',
  )
})

// The page turns running in the open card, by name and length.
const TURNS = `document.querySelector('dialog.ab-card').getAnimations({ subtree: true }).filter((animation) => /^ab-lab-turn/.test(animation.animationName)).map((animation) => animation.animationName + ' ' + animation.effect.getTiming().duration)`

test('a new room turns the page, as long as D11 says, and reduced motion turns none', async () => {
  const pickChip = (name: string) =>
    browser.evaluate(
      `[...document.querySelectorAll('dialog.ab-card .ab-lab-chip')].find((chip) => chip.textContent === ${JSON.stringify(name)}).click(); true`,
    )
  for (const [query, ms] of [
    ['', 600],
    ['&d11speed=0.4', 400],
  ] as const) {
    await openCard(BEBOP, PHONE, query, false)
    await openChat()
    await pickChip('Ep 1')
    assert.deepEqual(await browser.evaluate(TURNS), [], 'the first room picked turns no page')
    await pickChip('Ep 2')
    assert.deepEqual(await browser.evaluate(TURNS), [`ab-lab-turn ${ms}`], 'a later episode')
    await browser.animationsDone()
    await pickChip('General')
    assert.deepEqual(await browser.evaluate(TURNS), [`ab-lab-turn-back ${ms}`], 'General: back')
  }
  await openCard(BEBOP, PHONE, '', true)
  await openChat()
  await pickChip('Ep 1')
  await pickChip('Ep 2')
  assert.ok(await browser.waitFor(`${LIST_NAME} === 'Messages in Episode 2'`))
  assert.deepEqual(await browser.evaluate(TURNS), [], 'reduced motion turns no page')
})

test('Back from a room closes the card (D10 A), or goes to the details with D10 C', async () => {
  for (const [d10, after] of [
    ['a', 'closed'],
    ['c', 'details'],
  ] as const) {
    await openLab(PHONE, { query: `&d10=${d10}` })
    await browser.evaluate(
      `[...document.querySelectorAll('.ab-lab-title')].find((button) => /Cowboy Bebop/.test(button.textContent)).click(); true`,
    )
    assert.ok(await browser.waitFor(CARD))
    await openChat()
    for (const chip of ['Ep 3', 'Ep 4'])
      await browser.evaluate(
        `[...document.querySelectorAll('dialog.ab-card .ab-lab-chip')].find((chip) => chip.textContent === ${JSON.stringify(chip)}).click(); true`,
      )
    assert.ok(await browser.waitFor(`${LIST_NAME} === 'Messages in Episode 4'`))
    await browser.evaluate(`history.back(); true`)
    assert.ok(
      await browser.waitFor(
        after === 'closed'
          ? `!document.querySelector('dialog.ab-card') && !new URLSearchParams(location.search).has('title')`
          : `${CARD} && !${SCENE} && !new URLSearchParams(location.search).has('ep')`,
      ),
      `D10 ${d10.toUpperCase()}: Back from a room ${after === 'closed' ? 'closes the card' : 'shows the details'}`,
    )
  }
})

// ---------- The iPhone fit (PR 0 item 3) ----------

// A stand-in for the visual viewport an iPhone's keyboard leaves (Chromium can show no iPhone
// keyboard): 508px tall, 24px down the page, as the probe measured. `resize` moves it, as the
// keyboard does.
const STAND_IN = `(() => {
  const viewport = Object.assign(new EventTarget(), { width: innerWidth, height: 508, offsetTop: 24, offsetLeft: 0, pageTop: 24, pageLeft: 0, scale: 1 })
  window.__standIn = viewport
  window.__move = (height, offsetTop) => { Object.assign(viewport, { height, offsetTop, pageTop: offsetTop }); viewport.dispatchEvent(new Event('resize')) }
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => viewport })
  return true
})()`

// What the fit shows: the card's box, and, inside the stand-in's 508px from 24px down, the
// composer, the picker and how many messages show whole.
const FIT = `(() => {
  const card = document.querySelector('dialog.ab-card')
  const { top, height } = card.getBoundingClientRect()
  const viewport = window.visualViewport
  const from = viewport.offsetTop, to = viewport.offsetTop + viewport.height
  const inside = (box, within = { top: from, bottom: to }) => box.top >= Math.max(from, within.top) - 0.5 && box.bottom <= Math.min(to, within.bottom) + 0.5
  const list = card.querySelector('.ab-lab-list').getBoundingClientRect()
  const composer = card.querySelector('.ab-lab-composer')
  return {
    top: Math.round(top),
    height: Math.round(height),
    composer: inside(composer.getBoundingClientRect()),
    picker: inside(card.querySelector('.ab-lab-picker').getBoundingClientRect()),
    messages: [...card.querySelectorAll('.ab-lab-list > li')].filter((item) => inside(item.getBoundingClientRect(), list)).length >= 4,
    locked: getComputedStyle(document.body).overflow === 'hidden' && scrollY === 0,
    padding: getComputedStyle(composer).paddingBottom,
  }
})()`

test('with the keyboard up, the card fits the visual viewport: composer, picker and 4 messages in view', async (t) => {
  // An iPhone's home bar, 34px of safe area at the screen's foot, which the composer's padding
  // keeps clear of: 12px and that, so 46px, until the keyboard covers that edge.
  await browser.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { bottom: 34, bottomMax: 34 },
  })
  t.after(() => browser.send('Emulation.setSafeAreaInsetsOverride', { insets: {} }))
  for (const [id, room] of [
    [BEBOP, 'Ep 5'],
    [FRIEREN, 'Latest (Ep 28)'],
  ] as const) {
    await openCard(id)
    await openChat()
    await browser.evaluate(
      `[...document.querySelectorAll('dialog.ab-card .ab-lab-chip')].find((chip) => chip.textContent === ${JSON.stringify(room)}).click(); true`,
    )
    assert.ok(await browser.waitFor(`document.querySelector('#ab-lab-say')`), `${room} opened`)
    await browser.evaluate(STAND_IN)
    await browser.evaluate(`document.querySelector('#ab-lab-say').focus(); true`)
    assert.ok(
      await browser.waitFor(
        `(({ top, height }) => Math.round(top) === 24 && Math.round(height) === 508)(document.querySelector('dialog.ab-card').getBoundingClientRect())`,
        5_000,
      ),
      `title ${id}: the card takes the visual viewport’s offset and height, not ${JSON.stringify(await browser.evaluate(FIT))}`,
    )
    assert.deepEqual(
      await browser.evaluate(FIT),
      {
        top: 24,
        height: 508,
        composer: true,
        picker: true,
        messages: true,
        locked: true,
        padding: '12px',
      },
      `title ${id}, ${room}: at 390x508, the composer, the picker and 4 messages are in view, the page stays locked, and the safe-area padding goes`,
    )
    assert.ok(
      await browser.waitFor(
        `/VV 508 @ 24 · card 508 · composer in view/.test(document.querySelector('[data-lab="readout"]')?.textContent)`,
      ),
      `the corner readout says so, not "${await browser.evaluate(`document.querySelector('[data-lab="readout"]')?.textContent`)}"`,
    )
    // The keyboard moves, as it does on a rotation: the card follows.
    await browser.evaluate(`window.__move(400, 0); true`)
    assert.ok(
      await browser.waitFor(
        `(({ top, height }) => Math.round(top) === 0 && Math.round(height) === 400)(document.querySelector('dialog.ab-card').getBoundingClientRect())`,
        5_000,
      ),
      `title ${id}: the card follows the visual viewport as it resizes`,
    )
    // The composer loses focus: the card is the screen's again, and the padding is back.
    await browser.evaluate(`document.querySelector('dialog.ab-card .ab-lab-list').focus(); true`)
    assert.deepEqual(
      await browser.evaluate(`(() => {
        const card = document.querySelector('dialog.ab-card')
        return { height: Math.round(card.getBoundingClientRect().height), inline: card.style.top + card.style.height, padding: getComputedStyle(card.querySelector('.ab-lab-composer')).paddingBottom }
      })()`),
      { height: 844, inline: '', padding: '46px' },
      `title ${id}: with the composer left, the card fills the screen again`,
    )
  }
  // With the fit off, to compare, the card keeps the screen's height.
  await openCard(BEBOP, PHONE, '&fit=off&ep=5')
  assert.ok(await browser.waitFor(`document.querySelector('#ab-lab-say')`))
  await browser.evaluate(STAND_IN)
  await browser.evaluate(`document.querySelector('#ab-lab-say').focus(); true`)
  await browser.evaluate(
    `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`,
  )
  assert.equal(
    (await browser.evaluate<{ height: number }>(FIT)).height,
    844,
    'with the fit off, the card stays the screen’s height',
  )
})

// Every target in the scene and the sign-in sheet that is under 44px either way (DESIGN.md's least
// on a phone). A message's Report is 24px to see, so it counts by where a tap lands: 21px above
// and below its middle must still reach it. Only Reports of messages well inside the list are
// tried that way, as the list clips the rest, and none under the open sign-in sheet.
const SMALL = `(() => {
  const list = document.querySelector('dialog.ab-card .ab-lab-list')?.getBoundingClientRect()
  const inside = (box) => list && box.top >= list.top + 12 && box.bottom <= list.bottom - 12
  return [...document.querySelectorAll('dialog.ab-card .ab-lab-scene :is(button, select, input, textarea), .ab-lab-signin[open] :is(button, input)')]
    .filter((target) => target.getBoundingClientRect().width > 0)
    .flatMap((target) => {
      const box = target.getBoundingClientRect()
      let height = box.height
      if (target.matches('.ab-lab-msg-head .ab-lab-msg-report')) {
        if (!inside(target.closest('li').getBoundingClientRect()) || document.querySelector('.ab-lab-signin[open]')) return []
        const x = box.left + box.width / 2, y = box.top + box.height / 2
        if ([y - 21, y + 21].every((at) => target.contains(document.elementFromPoint(x, at)))) height = 44
      }
      return box.width < 44 || height < 44 ? [target.textContent.trim() + ' ' + Math.round(box.width) + 'x' + Math.round(height)] : []
    })
    .filter((target, i, all) => all.indexOf(target) === i)
})()`

test('on a phone, every target in the scene and the sheet is 44px to tap, with the keyboard up too', async () => {
  for (const [id, query] of [
    [BEBOP, '&ep=5'],
    [BEBOP, '&ep=5&state=report'],
    [BEBOP, '&ep=5&state=spoiler'],
    [BEBOP, '&ep=5&state=spoiler&d11cover=bar'],
    [BEBOP, '&ep=5&state=waking'],
    [BEBOP, '&ep=5&state=offline'],
    [BEBOP, '&ep=5&state=room-200'],
    [BEBOP, '&ep=5&state=sheet'],
    [BEBOP, '&ep=5&state=handle'],
    [FRIEREN, '&ep=28'],
    [ONE_PIECE, '&ep=5&d8=c'],
  ] as const) {
    await openCard(id, PHONE, query)
    assert.ok(await browser.waitFor(SCENE), `title ${id}${query}: the scene shows`)
    await browser.animationsDone()
    assert.deepEqual(await browser.evaluate(SMALL), [], `title ${id}${query}: targets under 44px`)
  }
  // With the keyboard up, where the scene tightens: the chips and the long-series picker too.
  for (const [id, ep] of [
    [BEBOP, 5],
    [FRIEREN, 28],
  ] as const) {
    await openCard(id, PHONE, `&ep=${ep}`)
    assert.ok(await browser.waitFor(`document.querySelector('#ab-lab-say')`))
    await browser.evaluate(STAND_IN)
    await browser.evaluate(`document.querySelector('#ab-lab-say').focus(); true`)
    assert.ok(
      await browser.waitFor(
        `Math.round(document.querySelector('dialog.ab-card').getBoundingClientRect().height) === 508`,
        5_000,
      ),
    )
    assert.deepEqual(
      await browser.evaluate(SMALL),
      [],
      `title ${id}, keyboard up: targets under 44px`,
    )
  }
})

test('the corner readout is no live region, so its changes are never read out', async () => {
  await openCard(BEBOP, PHONE, '&ep=5')
  assert.ok(await browser.waitFor(`document.querySelector('[data-lab="readout"]')?.textContent`))
  const { result } = await browser.send('Runtime.evaluate', {
    expression: `document.querySelector('[data-lab="readout"]')`,
  })
  const { nodes } = await browser.send('Accessibility.getPartialAXTree', {
    objectId: result.objectId,
    fetchRelatives: false,
  })
  const { role, properties = [] } = nodes[0] as {
    role: { value: string }
    properties?: { name: string; value: { value: unknown } }[]
  }
  assert.deepEqual(
    {
      status: role.value === 'status',
      live: properties.find(({ name }) => name === 'live')?.value.value ?? 'off',
    },
    { status: false, live: 'off' },
    'the readout, as Chrome’s accessibility tree has it',
  )
})

test('the sign-in sheet hands focus back: to “Sign in to post” as it closes, to the line saying who once saved', async () => {
  const SIGN_IN = `[...document.querySelectorAll('dialog.ab-card .ab-lab-scene button')].find((button) => button.textContent.trim() === 'Sign in to post')`
  const SHEET = `document.querySelector('.ab-lab-signin[open]')`
  const pressIn = (name: string) =>
    browser.evaluate(
      `[...${SHEET}.querySelectorAll('button')].find((button) => button.textContent.trim() === ${JSON.stringify(name)}).focus(); true`,
    )
  await openCard(BEBOP, PHONE, '&ep=5&state=signed-out')
  // Closed by Esc, then by Cancel (fixed choice 39): the card stays, focus on the button.
  for (const how of ['Esc', 'Cancel']) {
    await browser.evaluate(`${SIGN_IN}.focus(); true`)
    await browser.press('Enter')
    assert.ok(await browser.waitFor(SHEET), `${how}: the sheet opened`)
    if (how === 'Cancel') await pressIn('Cancel')
    await browser.press(how === 'Esc' ? 'Escape' : 'Enter')
    assert.ok(await browser.waitFor(`!${SHEET}`), `${how}: the sheet closed`)
    // Its close event comes a moment after it shuts, and focus with it.
    await browser.waitFor(`${FOCUSED} === 'Sign in to post'`)
    assert.deepEqual(
      {
        card: await browser.evaluate(`Boolean(${CARD})`),
        focused: await browser.evaluate(FOCUSED),
      },
      { card: true, focused: 'Sign in to post' },
      `${how} closes the sheet, not the card, and puts focus back on “Sign in to post”`,
    )
  }
  // On to the handle and saved: focus on the line that says who is posting, never the text box.
  await browser.evaluate(`${SIGN_IN}.focus(); true`)
  await browser.press('Enter')
  assert.ok(await browser.waitFor(SHEET))
  await pressIn('Continue with Google')
  await browser.press('Enter')
  // The handle step takes focus on its heading, then the field is tapped.
  assert.ok(await browser.waitFor(`document.activeElement?.id === 'ab-lab-signin-title'`))
  await browser.evaluate(`document.querySelector('#ab-lab-handle').focus(); true`)
  await browser.send('Input.insertText', { text: 'new_fan_1' })
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`!${SHEET}`), 'Save closed the sheet')
  assert.ok(
    await browser.waitFor(`document.activeElement?.id === 'ab-lab-who'`),
    `Save puts focus on the line saying who, not ${await browser.evaluate(FOCUSED)}`,
  )
  assert.equal(
    await browser.evaluate(`document.activeElement.textContent`),
    'Signed in as new_fan_1',
    'and it says the handle saved',
  )
})

test('with the keyboard up, the handle picker keeps to the screen it leaves: its field, hint and Save', async () => {
  await openCard(BEBOP, PHONE, '&ep=5&state=handle')
  assert.ok(await browser.waitFor(`document.querySelector('.ab-lab-signin[open] #ab-lab-handle')`))
  await browser.evaluate(STAND_IN)
  // Tapping the field brings up the keyboard: 508px left, from 24px down.
  await browser.evaluate(
    `document.activeElement?.blur(); document.querySelector('#ab-lab-handle').focus(); true`,
  )
  const PARTS = `(() => {
    const inView = (part) => { const box = part.getBoundingClientRect(); return box.top >= 24 - 0.5 && box.bottom <= 24 + 508 + 0.5 }
    const sheet = document.querySelector('.ab-lab-signin[open]')
    const save = [...sheet.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Save handle')
    return { sheet: inView(sheet), field: inView(sheet.querySelector('#ab-lab-handle')), hint: inView(sheet.querySelector('#ab-lab-handle-hint')), save: inView(save) }
  })()`
  const all = { sheet: true, field: true, hint: true, save: true }
  assert.ok(
    await browser.waitFor(
      `JSON.stringify(${PARTS}) === ${JSON.stringify(JSON.stringify(all))}`,
      5_000,
    ),
    `the sheet, its field, its hint and Save are in the 508px the keyboard leaves, not ${JSON.stringify(await browser.evaluate(PARTS))}`,
  )
  // The keyboard goes as the field loses focus: the sheet is back at the screen's foot.
  await browser.evaluate(
    `document.querySelector('.ab-lab-signin[open] h3').setAttribute('tabindex', '-1'); document.querySelector('.ab-lab-signin[open] h3').focus(); true`,
  )
  assert.ok(
    await browser.waitFor(
      `(() => { const sheet = document.querySelector('.ab-lab-signin[open]'); return !sheet.style.top && !sheet.style.bottom && Math.round(innerHeight - sheet.getBoundingClientRect().bottom) === 8 })()`,
    ),
    'with the field left, the sheet is at the screen’s foot again',
  )
})

test('on its side, an iPhone’s sensor housing covers nothing of the card: sheet, close and corner', async (t) => {
  // An iPhone in landscape: 47px of safe area at each side (the housing is on one; the page is
  // padded alike on both), and 21px at the foot.
  await browser.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { left: 47, leftMax: 47, right: 47, rightMax: 47, bottom: 21, bottomMax: 21 },
  })
  t.after(() => browser.send('Emulation.setSafeAreaInsetsOverride', { insets: {} }))
  const LANDSCAPE = { width: 844, height: 390, phone: true }
  const CLEAR = `(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect()
    const sides = (part) => ({ left: Math.round(part.left), right: Math.round(innerWidth - part.right) })
    return { sheet: sides(box('dialog.ab-card .ab-sheet')), close: sides(box('dialog.ab-card .ab-close')), corner: sides(box('dialog.ab-card .ab-lab-corner')) }
  })()`
  for (const query of ['', '&ep=5']) {
    await openCard(BEBOP, LANDSCAPE, query)
    if (query) assert.ok(await browser.waitFor(SCENE), 'the scene shows')
    const clear = await browser.evaluate<Record<string, { left: number; right: number }>>(CLEAR)
    assert.deepEqual(
      Object.entries(clear)
        .filter(([part, { left, right }]) => left < 47 || (part !== 'corner' && right < 47))
        .map(([part, sides]) => `${part} ${JSON.stringify(sides)}`),
      [],
      `${query ? 'chat' : 'details'}: the parts within 47px of a side`,
    )
  }
})

test('Android’s keyboard fit (D11) is set only while chat shows, or always, or never', async () => {
  const WIDGET = `/interactive-widget=resizes-content/.test(document.querySelector('meta[name="viewport"]').content)`
  for (const [d11widget, page, chat, details] of [
    ['chat', false, true, false],
    ['always', true, true, true],
    ['never', false, false, false],
  ] as const) {
    await openLab(PHONE, { query: `&d11widget=${d11widget}` })
    assert.equal(await browser.evaluate(WIDGET), page, `${d11widget}: on the lab's page`)
    await browser.evaluate(
      `[...document.querySelectorAll('.ab-lab-title')].find((button) => /Cowboy Bebop/.test(button.textContent)).click(); true`,
    )
    assert.ok(await browser.waitFor(CARD))
    await openChat()
    assert.equal(await browser.evaluate(WIDGET), chat, `${d11widget}: with chat open`)
    await browser.evaluate(
      `[...document.querySelectorAll('dialog.ab-card .ab-lab-scene button')].find((button) => /Details/.test(button.textContent)).click(); true`,
    )
    assert.ok(await browser.waitFor(`!${SCENE}`))
    assert.equal(await browser.evaluate(WIDGET), details, `${d11widget}: back on the details`)
  }
})

// ---------- Every state, with its words (PR 0 item 4) ----------

// Each state the plan lists, and words of its own that show it is drawn.
const STATES: [string, string][] = [
  ['ready', 'Signed in as rei'],
  ['loading', 'Loading messages…'],
  ['empty', 'Nothing in Episode 5 yet'],
  ['picker', 'Pick the episode you just watched'],
  ['signed-out', 'You’re reading as a guest.'],
  ['sheet', 'Continue with Google'],
  ['handle', 'Pick your handle'],
  ['handle-taken', 'Someone has that handle. Try another.'],
  ['handle-blocked', 'That handle has a word chat doesn’t allow.'],
  ['handle-chars', 'Use 3 to 20 letters, numbers or _'],
  ['waking', 'Waking up the chat. This can take up to a minute.'],
  ['unreachable', 'Chat can’t be reached right now.'],
  ['offline', 'You’re offline.'],
  ['reconnecting', 'Reconnecting…'],
  ['signin-again', 'Sign in again to post'],
  ['rate-limited', 'Slow down: you can post again in'],
  ['blocked-word', 'That message has a word chat doesn’t allow.'],
  ['banned', 'This account can’t post. You can still read.'],
  ['no-answer', 'This may not have posted.'],
  ['long', 'Long one, sorry.'],
  ['emoji', '🌸✨😭🔥🍙🌸✨😭🔥🍙'],
  ['rtl', 'الحلقة كانت رائعة'],
  ['spoiler', 'Spoiler. Tap to show'],
  ['report', 'Report for:'],
  ['hidden', 'A message here was hidden after reports.'],
  ['announcer', 'Screen readers hear:'],
  ['room-200', 'Show earlier messages'],
  ['room-50', 'Messages in Episode 5'],
]

// Whether the card shows or names words: in its text, or in a name a screen reader hears.
const SAYS = `((words) => { const card = document.querySelector('dialog.ab-card'); return card.innerText.includes(words) || [...card.querySelectorAll('[aria-label]')].some((part) => part.getAttribute('aria-label').includes(words)) })`

/** Picks a state from the Switches panel's list, as a pick there does, and waits for it. */
async function pickState(state: string, words: string) {
  assert.ok(
    await browser.evaluate(`(() => {
      const select = document.querySelector('.ab-lab-panel select[name="state"]')
      if (!select) return false
      select.value = ${JSON.stringify(state)}
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return select.value === ${JSON.stringify(state)}
    })()`),
    `the Switches panel offers the state “${state}”`,
  )
  assert.ok(
    await browser.waitFor(
      `document.querySelector('dialog.ab-card .ab-lab-scene')?.dataset.labState === ${JSON.stringify(state)} && ${SAYS}(${JSON.stringify(words)})`,
      5_000,
    ),
    `the state “${state}” draws, with “${words}”, not "${await browser.evaluate(`document.querySelector('dialog.ab-card .ab-lab-scene')?.innerText.replace(/\\s+/g, ' ').slice(0, 300) ?? 'no scene'`)}"`,
  )
}

// What reaches past the screen's sides: the page, the card, and any part of the scene or the sign-in
// sheet, but for the chips inside their own row, which scrolls sideways.
const FITS = `(() => {
  const width = innerWidth
  const card = document.querySelector('dialog.ab-card')
  const outside = [...document.querySelectorAll('dialog.ab-card .ab-lab-scene *, dialog.ab-card .ab-lab-corner *, .ab-lab-signin[open] *')]
    .filter((part) => !part.closest('.ab-lab-chips, .sr-only'))
    .filter((part) => { const box = part.getBoundingClientRect(); return box.width > 0 && (box.left < -0.5 || box.right > width + 0.5) })
    .map((part) => part.className || part.tagName.toLowerCase())
  return { page: document.documentElement.scrollWidth <= width, card: card.scrollWidth <= card.clientWidth, outside }
})()`

test('every state draws at 360, 390, 768 and 1440 px, with and without a banner, with no page-wide scroll, and switching states moves nothing', async () => {
  await browser.watchLayoutShifts()
  for (const width of [360, 390, 768, 1440])
    for (const banner of ['on', 'off']) {
      const screen = { width, height: width < 768 ? 844 : 900, phone: width < 768 }
      await openCard(BEBOP, screen, `&ep=5&banner=${banner}`)
      const at = `at ${width}px, banner ${banner}`
      assert.ok(await browser.waitFor(SCENE), `${at}: the scene shows`)
      const before = await browser.evaluate<number>(
        `(window.__takeLayoutShifts(), window.__layoutShifts.length)`,
      )
      for (const [state, words] of STATES) {
        await pickState(state, words)
        assert.deepEqual(
          await browser.evaluate(FITS),
          { page: true, card: true, outside: [] },
          `${at}, ${state}: nothing reaches past the screen’s sides`,
        )
      }
      assert.deepEqual(
        await browser.evaluate(
          `(window.__takeLayoutShifts(), window.__layoutShifts.slice(${before}).flatMap((shift) => shift.moved))`,
        ),
        [],
        `${at}: switching through every state moves nothing (layout shift 0)`,
      )
    }
})

test('the picker alone (D9 A) on a title with General only opens General, as D9 A has it', async () => {
  const GENERAL = `(${LIST_NAME}) === 'Messages in General' && !(${LINE}) && Boolean(document.querySelector('#ab-lab-say'))`
  for (const id of [AKIRA, THE_ONE_PIECE]) {
    // Picked on its card's details, and from a link.
    await openCard(id)
    await pickState('picker', 'Messages in General')
    assert.ok(
      await browser.waitFor(GENERAL),
      `title ${id}, picked: General, with its messages and the composer, not "${await browser.evaluate(LINE)}"`,
    )
    await openCard(id, PHONE, '&state=picker')
    assert.ok(await browser.waitFor(GENERAL), `title ${id}, from a link: General`)
  }
})

test('the scene fits at 280 px, in every state, and the width switch shows it on a laptop', async () => {
  const NARROW = { width: 280, height: 640, phone: true }
  // The parts that must show, top to bottom, inside the card's height.
  const SHOWS = `(() => {
    const parts = ['.ab-lab-scene-bar', '.ab-lab-picker', '.ab-lab-room', '.ab-lab-composer'].map((part) => document.querySelector('dialog.ab-card ' + part)?.getBoundingClientRect())
    return parts.every((box) => box && box.top >= 0 && box.bottom <= innerHeight + 0.5) && parts[2].height >= 100
  })()`
  await openCard(BEBOP, NARROW, '&ep=5')
  for (const [state, words] of STATES) {
    await pickState(state, words)
    assert.deepEqual(
      await browser.evaluate(FITS),
      { page: true, card: true, outside: [] },
      `at 280px, ${state}: nothing reaches past the screen’s sides`,
    )
  }
  for (const [id, room] of [
    [BEBOP, 5],
    [FRIEREN, 28],
  ] as const) {
    await openCard(id, NARROW, `&ep=${room}`)
    assert.ok(
      await browser.evaluate(SHOWS),
      `title ${id} at 280px: the bar, picker, room and composer show`,
    )
    assert.deepEqual(
      await browser.evaluate(FITS),
      { page: true, card: true, outside: [] },
      `title ${id} at 280px`,
    )
  }
  // On a laptop, the width switch puts the lab in a frame 280px wide, its scene the same.
  await openLab(DESKTOP, { query: `&width=280&title=${BEBOP}&ep=5` })
  const FRAME = `document.querySelector('iframe.ab-lab-frame')?.contentWindow`
  assert.ok(
    await browser.waitFor(
      `${FRAME}?.document.querySelector('dialog.ab-card .ab-lab-scene')`,
      10_000,
    ),
    'the width switch shows the lab in a frame',
  )
  assert.equal(await browser.evaluate(`${FRAME}.innerWidth`), 280, 'the frame is 280px wide')
  assert.deepEqual(
    await browser.evaluate(`${FRAME}.eval(${JSON.stringify(FITS)})`),
    { page: true, card: true, outside: [] },
    'in the 280px frame, nothing reaches past its sides',
  )
})

test('Waking up and Rate limited count down however they are opened: a link, the bare lab, or the details', async () => {
  // What each state shows while its count runs: the waking line with its seconds, or the rate
  // limit's band with Post held.
  const SHOWS = {
    waking: `(() => {
      const count = document.querySelector('dialog.ab-card .ab-lab-count')?.textContent ?? ''
      return ${SAYS}('Waking up the chat.') && parseInt(count) > 50
    })()`,
    'rate-limited': `${SAYS}('Slow down: you can post again in') && [...document.querySelectorAll('dialog.ab-card button')].find((button) => button.textContent.trim() === 'Post')?.disabled === true`,
  }
  const STATE = `document.querySelector('dialog.ab-card .ab-lab-scene')?.dataset.labState`
  const ADDRESS = `new URLSearchParams(location.search).get('state')`
  const said = () =>
    browser.evaluate<string>(
      `document.querySelector('dialog.ab-card .ab-lab-scene')?.innerText.replace(/\\s+/g, ' ').slice(0, 200) ?? 'no scene'`,
    )
  for (const [state, shows] of Object.entries(SHOWS)) {
    const pick = () =>
      browser.evaluate(`(() => {
        const select = document.querySelector('.ab-lab-panel select[name="state"]')
        select.value = ${JSON.stringify(state)}
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    const ways: [string, () => Promise<unknown>][] = [
      ['from a link', () => openCard(BEBOP, PHONE, `&ep=5&state=${state}`)],
      [
        'picked on the bare lab',
        async () => {
          await openLab(PHONE)
          assert.ok(await browser.waitFor(`/Chat lab/.test(${HEADING})`, 10_000))
          await pick()
        },
      ],
      [
        'picked on a card’s details',
        async () => {
          await openCard(BEBOP)
          await pick()
        },
      ],
    ]
    for (const [way, open] of ways) {
      await open()
      assert.ok(
        await browser.waitFor(`${STATE} === ${JSON.stringify(state)} && ${shows}`, 5_000),
        `${state}, ${way}: the scene shows it counting down, not state ${await browser.evaluate(STATE)}, "${await said()}"`,
      )
      assert.equal(await browser.evaluate(ADDRESS), state, `${state}, ${way}: the address keeps it`)
    }
  }
})

test('a rate limit’s band is heard once, as it starts, while its seconds tick on screen', async () => {
  await openCard(BEBOP, PHONE, '&ep=5&state=rate-limited')
  const BAND = `document.querySelector('dialog.ab-card .ab-lab-band[role="status"]')`
  assert.ok(await browser.waitFor(BAND), 'the band shows')
  // Each change inside the band, but for those inside a part screen readers never hear.
  await browser.evaluate(`(() => {
    window.__heardChanges = []
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const part = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement
        if (!part.closest('[aria-hidden="true"]')) window.__heardChanges.push(part.outerHTML.slice(0, 120))
      }
    }).observe(${BAND}, { subtree: true, childList: true, characterData: true })
    return true
  })()`)
  const read = `(() => {
    const band = ${BAND}
    const copy = band.cloneNode(true)
    copy.querySelectorAll('[aria-hidden="true"]').forEach((part) => part.remove())
    return { heard: copy.textContent, shown: (band.querySelector('[aria-hidden="true"]') ?? band).textContent }
  })()`
  const first = await browser.evaluate<{ heard: string; shown: string }>(read)
  assert.equal(first.heard, 'Slow down: you can post again in 4 s.', 'heard as the limit starts')
  assert.ok(
    await browser.waitFor(`${read}.shown.includes(' 2 s.')`, 5_000),
    'the seconds tick on screen',
  )
  assert.deepEqual(
    {
      heard: (await browser.evaluate<{ heard: string }>(read)).heard,
      changes: await browser.evaluate(`window.__heardChanges`),
    },
    { heard: first.heard, changes: [] },
    'what screen readers hear stays as it began, so the status is read once',
  )
})

test('the list at the foot words every code the server answers, and times read as D18 writes them', async () => {
  // The codes, from the one list the server answers with (shared/src/errors.ts), read as text: web/
  // imports nothing of shared/ yet.
  const source = readFileSync(new URL('../../shared/src/errors.ts', import.meta.url), 'utf8')
  const list = source.slice(source.indexOf('ERROR_CODES = ['), source.indexOf('] as const'))
  const codes = [...list.matchAll(/^\s*'([a-z-]+)',$/gm)].map(([, code]) => code)
  assert.ok(codes.length >= 16, `the server's codes, read: ${codes.join(', ')}`)
  await openLab(DESKTOP)
  assert.ok(await browser.waitFor(`/Chat lab/.test(${HEADING})`, 10_000))
  const foot = await browser.evaluate<{ codes: string[]; text: string }>(`(() => {
    const words = document.querySelector('#ab-lab-words-title').closest('section')
    return { codes: [...words.querySelectorAll('[data-code]')].map((row) => row.dataset.code), text: words.innerText }
  })()`)
  assert.deepEqual(
    [...foot.codes].sort(),
    [...codes].sort(),
    'the foot has a line for each code in shared/src/errors.ts (fixed choice 24)',
  )
  for (const words of [
    'Chat can’t be reached right now. Try again',
    'Sending…',
    'Signed in again. Send it once more.',
  ])
    assert.ok(foot.text.includes(words), `the foot lists “${words}”`)
  // A room of 200 reaches back weeks: its times are minutes, hours, then a date, never "1 d", and
  // screen readers hear each as its full date and time.
  await openCard(BEBOP, PHONE, '&ep=5&state=room-200')
  const times = await browser.evaluate<{ shown: string; heard: string }[]>(
    `[...document.querySelectorAll('dialog.ab-card .ab-lab-list time')].map((time) => ({ shown: time.querySelector('[aria-hidden="true"]')?.textContent ?? time.textContent, heard: time.querySelector('.sr-only')?.textContent ?? '' }))`,
  )
  const kinds = new Set(
    times.map(({ shown }) =>
      /^\d+ min$/.test(shown)
        ? 'min'
        : /^\d+ h$/.test(shown)
          ? 'h'
          : /^\d+ d$/.test(shown)
            ? 'd'
            : /\p{L}/u.test(shown) && /\d/.test(shown)
              ? 'date'
              : shown,
    ),
  )
  assert.deepEqual([...kinds].sort(), ['date', 'h', 'min'], 'times as minutes, hours, then a date')
  assert.ok(
    times.every(({ heard }) => /\d{4}/.test(heard) && /\d:\d\d/.test(heard)),
    `screen readers hear each time as its full date and time, as “${times[0]?.heard}”`,
  )
})

/** The Tab stops from the open room's chip to the text box, a message read as one. */
async function stopsToComposer() {
  await browser.evaluate(
    `document.querySelector('dialog.ab-card .ab-lab-chip[aria-pressed="true"]').focus(); true`,
  )
  const stops: string[] = []
  for (let i = 0; i < 60 && stops.at(-1) !== '#ab-lab-say'; i++) {
    await browser.press('Tab')
    stops.push(
      await browser.evaluate<string>(
        `document.activeElement.matches('.ab-lab-msg') ? 'a message' : ${FOCUSED}`,
      ),
    )
  }
  return stops
}

test('in a room of 50, the Tab stops from the picker to the composer are those of a room of 3', async () => {
  // The Apothecary Diaries' newest episode, Episode 3, aired hours ago: 3 messages.
  await openCard(APOTHECARY)
  await openChat()
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card .ab-lab-chip')].find((chip) => chip.textContent === 'Ep 3').click(); true`,
  )
  const MESSAGES = `document.querySelectorAll('dialog.ab-card .ab-lab-list > li.ab-lab-msg').length`
  assert.ok(await browser.waitFor(`${MESSAGES} === 3`), 'Episode 3 holds 3 messages')
  const three = await stopsToComposer()
  await pickState('room-50', 'Messages in Episode 3')
  assert.ok(await browser.waitFor(`${MESSAGES} === 50`), 'the room holds 50 messages')
  assert.equal(
    await browser.evaluate(`document.querySelectorAll('dialog.ab-card .ab-lab-msg-report').length`),
    50,
    'each of the 50 has its Report',
  )
  const fifty = await stopsToComposer()
  assert.deepEqual(fifty, three, 'a room of 50 has the stops of a room of 3')
  assert.deepEqual(three, ['Messages in Episode 3', '#ab-lab-say'], 'the list, then the text box')
  // Inside: the focused message, then its own Report, then the text box; the other 49 Reports
  // wait out of the Tab order.
  await browser.evaluate(`document.querySelector('dialog.ab-card .ab-lab-list').focus(); true`)
  await browser.press('ArrowUp')
  await browser.press('ArrowUp')
  const walk = ['a message']
  for (let i = 0; i < 2; i++) {
    await browser.press('Tab')
    walk.push(await browser.evaluate<string>(FOCUSED))
  }
  assert.deepEqual(
    walk,
    ['a message', 'Report', '#ab-lab-say'],
    'a message, its Report, the text box',
  )
  assert.equal(
    await browser.evaluate(
      `[...document.querySelectorAll('dialog.ab-card .ab-lab-list, dialog.ab-card .ab-lab-list *')].filter((part) => part.tabIndex >= 0).length`,
    ),
    2,
    'of the list, only the focused message and its Report are Tab stops',
  )
})

test('in a room of 200, “Show earlier messages” walks back to the oldest, focus staying in the list', async () => {
  await openCard(BEBOP, PHONE, '&ep=5&state=room-200')
  const SHOWN = `document.querySelectorAll('dialog.ab-card .ab-lab-list > li.ab-lab-msg:not(.ab-lab-earlier)').length`
  assert.ok(await browser.waitFor(`${SHOWN} === 50`), 'the newest 50 show')
  // To the list's top by the keyboard: Home, then Tab to the item's button.
  await browser.evaluate(`document.querySelector('dialog.ab-card .ab-lab-list').focus(); true`)
  await browser.press('Home')
  await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUSED), 'Show earlier messages', 'Home, Tab: the button')
  for (const shown of [100, 150]) {
    await browser.press('Enter')
    assert.ok(await browser.waitFor(`${SHOWN} === ${shown}`), `${shown} show`)
    assert.equal(
      await browser.evaluate(FOCUSED),
      'Show earlier messages',
      `with ${shown} shown, focus stays on the button, now at the top again`,
    )
  }
  // The last press: the button goes, and focus moves to the newest of the 50 that came (the 50th
  // of 200), in view inside the list, which is still one Tab stop.
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`${SHOWN} === 200`), 'all 200 show')
  assert.ok(
    await browser.waitFor(`document.activeElement.dataset.id === '1-5-49'`),
    `the last press puts focus on the newest of those that came, not on ${await browser.evaluate(`document.activeElement === document.body ? 'the page' : document.activeElement.dataset.id ?? document.activeElement.tagName`)}`,
  )
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const list = document.querySelector('dialog.ab-card .ab-lab-list')
      const at = document.activeElement.getBoundingClientRect(), box = list.getBoundingClientRect()
      return { inView: at.top >= box.top - 0.5 && at.bottom <= box.bottom + 0.5, earlier: Boolean(list.querySelector('.ab-lab-earlier')), stops: [...list.querySelectorAll('*')].filter((part) => part.tabIndex >= 0).length + (list.tabIndex >= 0 ? 1 : 0) }
    })()`),
    { inView: true, earlier: false, stops: 2 },
    'the focused message is in view, the button gone, and the list one message’s stops (it and its Report)',
  )
  // And Home goes on to the oldest.
  await browser.press('Home')
  assert.equal(
    await browser.evaluate(`document.activeElement.dataset.id`),
    '1-5-0',
    'Home: the oldest of all 200',
  )
})

// What a screen reader hears of a part of the page, roughly: its text, but for what is
// aria-hidden, and a part's aria-label in place of its own text.
const HEARD = `((root) => {
  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent
    if (node.nodeType !== Node.ELEMENT_NODE || node.getAttribute('aria-hidden') === 'true') return ''
    if (node.hasAttribute('aria-label')) return ' ' + node.getAttribute('aria-label') + ' '
    return ' ' + [...node.childNodes].map(walk).join('') + ' '
  }
  return walk(root).replace(/\\s+/g, ' ').trim()
})`

// A spoiler's words, which the page holds only once Show is pressed (fixed choice 18).
const SPOILER = 'The captain was the one sending the letters all along.'
const HOLDS_SPOILER = `document.documentElement.outerHTML.includes(${JSON.stringify(SPOILER)})`

test('a spoiler’s words are not in the page until Show, under either look, and the announcer never reads them', async () => {
  for (const [look, show] of [
    ['cover', 'Spoiler. Tap to show'],
    ['bar', 'Show'],
  ] as const) {
    await openCard(BEBOP, PHONE, `&ep=5&state=spoiler&d11cover=${look}`)
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card .ab-lab-list')`))
    assert.equal(
      await browser.evaluate(HOLDS_SPOILER),
      false,
      `D11 ${look}: the spoiler’s words are not in the page before Show`,
    )
    assert.ok(
      await browser.evaluate(
        `[...document.querySelectorAll('dialog.ab-card .ab-lab-list button')].some((button) => button.textContent.trim() === ${JSON.stringify(show)})`,
      ),
      `D11 ${look}: the spoiler offers “${show}”`,
    )
    // Heard as one item (fixed choice 38): "aki posted a spoiler", its full time, then its buttons.
    const heard = await browser.evaluate<string>(
      `${HEARD}([...document.querySelectorAll('dialog.ab-card .ab-lab-list > li')].at(-1))`,
    )
    assert.match(
      heard,
      new RegExp(
        `^aki posted a spoiler, .*\\d{4}.*\\d:\\d\\d.* Report ${look === 'cover' ? 'Spoiler\\. Tap to show' : 'Show spoiler'}$`,
      ),
      `D11 ${look}: the covered spoiler is heard as posted, with its time`,
    )
    assert.equal(
      heard.match(/\baki\b/g)?.length,
      1,
      `D11 ${look}: its handle is heard once, not again as the head shows it: "${heard}"`,
    )
    await browser.evaluate(
      `[...document.querySelectorAll('dialog.ab-card .ab-lab-list button')].find((button) => button.textContent.trim() === ${JSON.stringify(show)}).click(); true`,
    )
    assert.ok(await browser.waitFor(HOLDS_SPOILER), `D11 ${look}: Show puts the words on the page`)
    assert.ok(
      await browser.waitFor(`document.activeElement.matches('.ab-lab-msg')`),
      `D11 ${look}: focus stays on the message`,
    )
  }
  // A spoiler arriving is read as posted, never its words.
  await openCard(BEBOP, PHONE, '&ep=5&state=announcer')
  const LIVE = `document.querySelector('dialog.ab-card [aria-live="polite"]')?.textContent`
  assert.ok(await browser.waitFor(`${LIVE} === 'mio: And that ending!'`, 5_000), 'one message')
  assert.ok(await browser.waitFor(`${LIVE} === 'aki posted a spoiler'`, 8_000), 'then the spoiler')
  assert.equal(await browser.evaluate(HOLDS_SPOILER), false, 'its words are not in the page')
})

// ---------- The real Google popup (PR 0 item 6, D2 A) ----------

// Firebase's files, as the dev server serves them (/node_modules/.vite/deps/firebase_auth.js), and
// Google's and Firebase's addresses.
const FIREBASE_FILE = /firebase/i
const GOOGLE_OR_FIREBASE =
  /^[a-z]+:\/\/([^/]*\.)?(google(apis)?\.com|gstatic\.com|firebaseapp\.com|firebaseio\.com|web\.app)(:\d+)?\//

test('the real Google sign-in loads Firebase only as the sign-in sheet opens, and reaches nothing', async (t) => {
  // Google's hosts are unreachable already (browser.ts); Firebase's are blocked here too, so even a
  // request that went out would reach nothing. Nothing here presses "Try Google sign-in".
  await browser.send('Network.setBlockedURLs', {
    urls: [
      '*firebaseapp.com*',
      '*firebaseio.com*',
      '*.web.app*',
      '*googleapis.com*',
      '*google.com*',
    ],
  })
  t.after(() => browser.send('Network.setBlockedURLs', { urls: [] }))

  // With no settings in the build, the switch says so and can't be picked.
  await openLab(PHONE, { query: '&firebase=none&popup=google' })
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const input = document.querySelector('.ab-lab-panel input[name="popup"][value="google"]')
      return { disabled: input?.disabled, says: input?.closest('label').textContent.includes('isn’t set up on this build'), picked: new URLSearchParams(location.search).get('popup') }
    })()`),
    { disabled: true, says: true, picked: 'made-up' },
    'with no Firebase settings, the switch says it isn’t set up on this build',
  )

  // With settings (made-up ones, which reach nothing), switched on, signed out.
  const start = requests.length
  await openCard(BEBOP, PHONE, '&ep=5&state=signed-out&popup=google&firebase=stand-in')
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card .ab-lab-list')`))
  // The scene in use: another room, and the details and back.
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card .ab-lab-chip')].find((chip) => chip.textContent === 'Ep 6').click(); true`,
  )
  assert.ok(await browser.waitFor(`${LIST_NAME} === 'Messages in Episode 6'`), 'Episode 6 opened')
  const made = () => requests.slice(start).map(({ url, error }) => ({ url, error }))
  assert.deepEqual(
    made()
      .map(({ url }) => url)
      .filter((url) => FIREBASE_FILE.test(new URL(url).pathname) || GOOGLE_OR_FIREBASE.test(url)),
    [],
    'until the sheet opens: no Firebase file, and no Google or Firebase address',
  )
  const before = requests.length
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card button')].find((button) => button.textContent.trim() === 'Sign in to post').click(); true`,
  )
  assert.ok(
    await browser.waitFor(
      `[...document.querySelectorAll('.ab-lab-signin[open] button')].some((button) => button.textContent.trim() === 'Try Google sign-in' && !button.disabled)`,
      15_000,
    ),
    'the sheet loads Firebase and offers “Try Google sign-in”',
  )
  assert.ok(
    requests.slice(before).some(({ url }) => FIREBASE_FILE.test(new URL(url).pathname)),
    'Firebase’s file came as the sheet opened',
  )
  assert.deepEqual(
    made().filter(({ url, error }) => GOOGLE_OR_FIREBASE.test(url) && !error),
    [],
    'no request reached Google or Firebase',
  )
  assert.equal(
    await browser.evaluate(SHEET_SAYS),
    'Firebase is ready. Since this sheet opened, nothing has gone to Google or Firebase.',
    'on a computer, the sheet says nothing has gone to Google or Firebase',
  )
})

// The sheet's line, as it reads.
const SHEET_SAYS = `(document.querySelector('.ab-lab-signin[open] [role="status"]')?.textContent ?? '')`
// Safari on an iPhone, as Firebase reads the browser from its user agent.
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'

test('on an iPhone, the sheet says what Firebase asked of Google as it opened, and nothing went before', async (t) => {
  // As above: nothing can reach Google or Firebase, and nothing presses "Try Google sign-in". With
  // an iPhone's Safari, Firebase starts its popup resolver early, loading Google's script as the
  // sheet opens, so the sheet's line counts what went rather than promising nothing did.
  await browser.send('Network.setBlockedURLs', {
    urls: [
      '*firebaseapp.com*',
      '*firebaseio.com*',
      '*.web.app*',
      '*googleapis.com*',
      '*google.com*',
      '*gstatic.com*',
    ],
  })
  await browser.send('Emulation.setUserAgentOverride', { userAgent: IPHONE_SAFARI })
  t.after(async () => {
    await browser.send('Emulation.setUserAgentOverride', { userAgent: '' })
    await browser.send('Network.setBlockedURLs', { urls: [] })
  })

  const start = requests.length
  await openCard(BEBOP, PHONE, '&ep=5&state=signed-out&popup=google&firebase=stand-in')
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card .ab-lab-list')`))
  assert.equal(await browser.evaluate(`navigator.userAgent`), IPHONE_SAFARI, 'an iPhone’s Safari')
  const outside = (from: number) =>
    requests
      .slice(from)
      .map(({ url }) => url)
      .filter((url) => FIREBASE_FILE.test(new URL(url).pathname) || GOOGLE_OR_FIREBASE.test(url))
  assert.deepEqual(
    outside(start),
    [],
    'on an iPhone, until the sheet opens: no Firebase file, and no Google or Firebase address',
  )

  const opened = requests.length
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card button')].find((button) => button.textContent.trim() === 'Sign in to post').click(); true`,
  )
  assert.ok(
    await browser.waitFor(
      `[...document.querySelectorAll('.ab-lab-signin[open] button')].some((button) => button.textContent.trim() === 'Try Google sign-in' && !button.disabled)`,
      15_000,
    ),
    'the sheet loads Firebase and offers “Try Google sign-in”',
  )
  // Each request Firebase made, once Chrome has said it failed (blocked, its errorText can be empty).
  const asked = () => requests.slice(opened).filter(({ url }) => GOOGLE_OR_FIREBASE.test(url))
  assert.ok(
    await poll(
      async () => asked().length > 0 && asked().every(({ error }) => error !== undefined),
      5_000,
    ),
    `as the sheet opened, Firebase asked Google or Firebase, and reached nothing: ${JSON.stringify(asked())}`,
  )
  assert.ok(
    asked().some(({ url }) => url.startsWith('https://apis.google.com/js/api.js')),
    'Firebase asked for Google’s sign-in script',
  )
  // The page counts what it sees a moment after Chrome does, so the line is waited for.
  const READY = `Firebase is ready. Since this sheet opened, it has made ${asked().length} ${asked().length === 1 ? 'request' : 'requests'} to Google or Firebase: on an iPhone, in Safari and on other phones, it loads Google’s sign-in script as it starts. You are not signed in.`
  assert.ok(
    await browser.waitFor(`${SHEET_SAYS} === ${JSON.stringify(READY)}`, 5_000),
    `the sheet’s words match what was requested: ${JSON.stringify(await browser.evaluate(SHEET_SAYS))}, not ${JSON.stringify(READY)}`,
  )
})
