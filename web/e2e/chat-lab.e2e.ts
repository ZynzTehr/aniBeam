// Draft PR 0 only, never merged: the chat lab at /?proto=chat (Phase 7 plan, PR 0), where the
// plan's open choices are tried in the real title card. These checks hold it to what the plan asks
// of it: its switches, the scene in the real card, and the iPhone's fit. The lab asks AniList's
// API, Google and Firebase for nothing, so neither do these checks.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build, type Rolldown } from 'vite'
import { BASE_URL, Browser } from './browser.ts'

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

test('the production build holds the lab as a file of its own, and the site’s stylesheet as main’s', async () => {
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
  assert.deepEqual(
    lab.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      start: chunk.moduleIds.some((id) => id.endsWith('/src/lab/chat/ChatLab.tsx')),
    })),
    [{ everyVisit: false, start: true }],
    'the lab is one file of its own in the production build, loaded only at its address',
  )
  assert.deepEqual(
    output.output.filter((file) => file.fileName.endsWith('.css')).map((file) => file.fileName),
    [MAIN_CSS],
    'the site’s one stylesheet keeps main’s name, so its contents are main’s',
  )
})
