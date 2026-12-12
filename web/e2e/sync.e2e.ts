// Cross-device My List sync (Phase 8, PR 2) in real Chromium across two independent browsers
// against a live local ChatServer (dev sign-in, zero Google/Firebase/AniList network traffic).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { QUERIES } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, poll } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { listsOf, POOL_RECORDINGS, recordings } from './recordings.ts'

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844, phone: true }
const NARROW = { width: 320, height: 640, phone: true }
const at = (path: string) => new URL(path, BASE_URL).href

// Recorded titles used to answer QUERIES.list locally with zero AniList traffic.
const RECORDED = new Map(
  [...recordings()]
    .filter(([name]) => !name.startsWith('title-') && !POOL_RECORDINGS.includes(name))
    .flatMap(([, recording]) => Object.values(listsOf(recording)).flat())
    .map((media) => [media.id, media]),
)

type SocketTracker = {
  made: string[]
  closed: Set<string>
  clear: () => void
  openNow: () => number
}

function createTracker(): SocketTracker {
  const made: string[] = []
  const closed = new Set<string>()
  const openNow = () => made.filter((id) => !closed.has(id)).length
  return {
    made,
    closed,
    clear() {
      made.length = 0
      closed.clear()
    },
    openNow,
  }
}

let server: ChatServer
let browserA: Browser
let browserB: Browser
let reqsA: { url: string; error?: string }[] = []
const socketsA = createTracker()
const socketsB = createTracker()

async function wireBrowser(
  browser: Browser,
  tracker: SocketTracker,
): Promise<{ url: string; error?: string }[]> {
  const host = new URL(server.address).host
  browser.onEvent('Network.webSocketCreated', ({ requestId, url }) => {
    if (new URL(url).host === host) tracker.made.push(requestId)
  })
  browser.onEvent('Network.webSocketClosed', ({ requestId }) => tracker.closed.add(requestId))
  const reqs = await browser.watchRequests()
  await browser.watchLayoutShifts()
  // Installed once per browser (persists across navigations via addScriptToEvaluateOnNewDocument).
  await server.use(browser)
  await browser.rewriteAniList(({ request }) => {
    if (request.query !== QUERIES.list) return null
    const ids = Array.isArray(request.variables?.ids) ? (request.variables.ids as number[]) : []
    return {
      status: 200,
      body: { data: { Page: { media: ids.flatMap((id) => RECORDED.get(id) ?? []) } } },
    }
  })
  return reqs
}

before(async () => {
  server = await ChatServer.start()
  browserA = await Browser.open()
  browserB = await Browser.open()
  reqsA = await wireBrowser(browserA, socketsA)
  await wireBrowser(browserB, socketsB)
})

after(async () => {
  try {
    await Promise.allSettled([browserA?.close(), browserB?.close()])
  } finally {
    await server?.stop()
  }
})

let problemsA = 0
let problemsB = 0
beforeEach(() => {
  problemsA = browserA.problems.length
  problemsB = browserB.problems.length
})
afterEach(() => {
  assert.deepEqual(browserA.problems.slice(problemsA), [], 'browser A reported problems')
  assert.deepEqual(browserB.problems.slice(problemsB), [], 'browser B reported problems')
})

async function resetBrowser(browser: Browser) {
  await browser.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  await browser.forget()
  if (browser === browserA) socketsA.clear()
  else if (browser === browserB) socketsB.clear()
}

async function mouseClick(browser: Browser, x: number, y: number) {
  const point = { x, y, button: 'left', clickCount: 1 }
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point })
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point })
}

async function clickButton(browser: Browser, label: string, scope = 'body') {
  const clicked = await browser.evaluate<boolean>(`(() => {
    const named = (button) => {
      const copy = button.cloneNode(true)
      copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
      return button.getAttribute('aria-label') ?? copy.textContent.trim()
    }
    const btn = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find(
      (el) => named(el) === ${JSON.stringify(label)},
    )
    if (!btn) return false
    btn.focus()
    btn.click()
    return true
  })()`)
  assert.ok(clicked, `button "${label}" not found in ${scope}`)
}

async function typeInto(browser: Browser, selector: string, text: string) {
  await browser.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    input.focus()
    input.select()
    return true
  })()`)
  await browser.press('Backspace')
  for (const ch of text) await browser.send('Input.insertText', { text: ch })
}

async function signInViaSyncStrip(browser: Browser, devName: string) {
  assert.ok(
    await browser.waitFor(
      `[...document.querySelectorAll('.ab-sync-bar button')].some((b) => b.textContent.trim() === 'Sync with Google')`,
      10_000,
    ),
    'Sync with Google button never appeared',
  )
  await clickButton(browser, 'Sync with Google', '.ab-sync-bar')
  const dlg = `document.querySelector('dialog.ab-sync-dialog[open]')`
  assert.ok(
    await browser.waitFor(
      `${dlg} && [...${dlg}.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Continue with Google' && !b.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'SyncDialog never opened with Continue with Google ready',
  )
  await typeInto(browser, 'dialog.ab-sync-dialog input', devName)
  await clickButton(browser, 'Continue with Google', 'dialog.ab-sync-dialog')
  assert.ok(
    await browser.waitFor(
      `!document.querySelector('dialog.ab-sync-dialog[open]') && document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'SYNCED LIVE'`,
      10_000,
    ),
    `sync never reached SYNCED LIVE for ${devName}`,
  )
}

test('signed-out guests on / and /list see LOCAL ONLY with 0 CLS and make zero requests to the sync server or Google/Firebase', async () => {
  await resetBrowser(browserA)
  const from = reqsA.length

  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/') })
  assert.ok(await browserA.waitFor(`document.getElementById('ab-trending')`, 10_000))
  await sleep(400)

  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  assert.ok(
    await browserA.waitFor(`document.querySelector('.ab-sync-bar')`, 10_000),
    'Top Sync Strip did not render on /list',
  )
  await sleep(400)
  const cls = (await browserA.layoutShift()).value
  assert.equal(cls, 0, `expected 0 CLS on /list, got ${cls}`)

  const strip = await browserA.evaluate<{
    badge: string
    button: string
    foot: string
  }>(`({
    badge: document.querySelector('.ab-sync-badge')?.textContent?.trim() ?? '',
    button: document.querySelector('.ab-sync-bar button')?.textContent?.trim() ?? '',
    foot: document.querySelector('.ab-list-foot')?.textContent?.trim() ?? '',
  })`)
  assert.equal(strip.badge, 'LOCAL ONLY')
  assert.equal(strip.button, 'Sync with Google')
  assert.match(strip.foot, /Saved in this browser only\./)

  const recent = reqsA.slice(from)
  const serverHits = recent.filter(({ url }) => url.startsWith(server.address))
  const googleHits = recent.filter(({ url }) =>
    /(googleapis\.com|firebase|gstatic\.com|accounts\.google\.com)/i.test(url),
  )
  // Matches both raw source and Vite's pre-bundled /node_modules/.vite/deps/socket__io-client.js.
  const syncModuleHits = recent.filter(({ url }) =>
    /features\/sync\/sync\.ts|socket[._]+io-client/i.test(url),
  )
  assert.deepEqual(serverHits, [], 'signed-out guest must never contact the sync server')
  assert.deepEqual(googleHits, [], 'signed-out guest must never contact Google or Firebase')
  assert.deepEqual(syncModuleHits, [], 'signed-out guest must never load sync engine or socket.io')
  assert.deepEqual(socketsA.made, [], 'signed-out guest must open zero sync sockets')

  // Stale auth hint on reload (dev sign-in signed out) must clear back to LOCAL ONLY, never freeze on SYNCING!
  await browserA.evaluate(`localStorage.setItem('anibeam:chat:signed-in', '1'); true`)
  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'LOCAL ONLY' && localStorage.getItem('anibeam:chat:signed-in') === null`,
      10_000,
    ),
    'stale signed-in hint did not settle cleanly back to LOCAL ONLY on reload',
  )
})

test('two browsers signed in as the same account sync live on /list (preserving active Undo slots) and live on / cover stamps', async () => {
  await resetBrowser(browserA)
  await resetBrowser(browserB)

  // Read two distinct recorded trending titles on Discover.
  await browserB.load({ ...DESKTOP, reduceMotion: true, url: at('/') })
  assert.ok(
    await browserB.waitFor(
      `document.querySelectorAll('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link').length >= 2`,
      10_000,
    ),
    'Discover trending panels did not render',
  )
  const trendingIds = await browserB.evaluate<number[]>(`(() => {
    return [...document.querySelectorAll('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link')]
      .map((a) => /^\\/anime\\/(\\d+)$/.exec(a.getAttribute('href') ?? '')?.[1])
      .filter(Boolean)
      .map(Number)
      .filter((id) => id !== 154587)
  })()`)
  const extraId = trendingIds[0]
  assert.ok(extraId > 0, 'failed to find a non-Frieren trending title id on /')

  // Seed Device A locally with Frieren (154587) before signing in.
  const initialLocal = {
    '154587': { status: 'SAVED', favorite: false, updatedAt: Date.now() - 5000 },
  }
  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  await browserA.evaluate(
    `localStorage.setItem('anibeam:list:v1', ${JSON.stringify(JSON.stringify(initialLocal))}); true`,
  )
  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })

  // Verify SyncDialog validation error, inner padding click (stays open), backdrop click (closes),
  // and post-sign-in focus on non-destructive status container (NEVER destructive Sign out!).
  await clickButton(browserA, 'Sync with Google', '.ab-sync-bar')
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('dialog.ab-sync-dialog[open]') && document.activeElement?.id === 'ab-sync-dialog-title'`,
      10_000,
    ),
    'SyncDialog did not focus heading on open',
  )
  // Clicking inside the dialog body's padding must NOT close the dialog.
  const bodyPoint = await browserA.evaluate<{ x: number; y: number }>(`(() => {
    const r = document.querySelector('.ab-sync-dialog-body').getBoundingClientRect()
    return { x: Math.round(r.left + 6), y: Math.round(r.top + 6) }
  })()`)
  await mouseClick(browserA, bodyPoint.x, bodyPoint.y)
  assert.equal(
    await browserA.evaluate<boolean>(
      `Boolean(document.querySelector('dialog.ab-sync-dialog[open]'))`,
    ),
    true,
    'clicking interior padding of SyncDialog must NOT close it',
  )
  // Dragging from inside the dialog out to the backdrop must NOT close the dialog.
  await browserA.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...bodyPoint })
  await browserA.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...bodyPoint,
    button: 'left',
    clickCount: 1,
  })
  await browserA.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 8, buttons: 1 })
  await browserA.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 8,
    y: 8,
    button: 'left',
    clickCount: 1,
  })
  assert.equal(
    await browserA.evaluate<boolean>(
      `Boolean(document.querySelector('dialog.ab-sync-dialog[open]'))`,
    ),
    true,
    'dragging from inside SyncDialog to backdrop must NOT close it',
  )
  // Invalid dev name displays validation status error without closing.
  await typeInto(browserA, 'dialog.ab-sync-dialog input', 'bad name!')
  await clickButton(browserA, 'Continue with Google', 'dialog.ab-sync-dialog')
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('#ab-sync-dialog-status')?.textContent?.includes('1 to 20')`,
      5_000,
    ),
    'invalid dev name error did not appear in persistent status region',
  )
  // Clicking true backdrop outside the dialog closes it and restores focus to Sync with Google.
  await mouseClick(browserA, 8, 8)
  assert.ok(
    await browserA.waitFor(
      `!document.querySelector('dialog.ab-sync-dialog[open]') && document.activeElement?.textContent?.trim() === 'Sync with Google'`,
      5_000,
    ),
    'backdrop click did not close SyncDialog and restore focus',
  )

  await signInViaSyncStrip(browserA, 'sync_live_user')
  const postSignInFocus = await browserA.evaluate<{ cls: string; text: string }>(`({
    cls: document.activeElement?.className ?? '',
    text: document.activeElement?.textContent?.trim() ?? '',
  })`)
  assert.equal(
    postSignInFocus.cls,
    'ab-sync-left',
    `post-sign-in focus must land on non-destructive status container, got ${JSON.stringify(postSignInFocus)}`,
  )

  // Device B starts empty on /list and signs in as the same user (no chat handle required).
  await browserB.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('.ab-list-empty')?.textContent?.includes('Nothing saved yet.')`,
      10_000,
    ),
  )
  await signInViaSyncStrip(browserB, 'sync_live_user')
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('.ab-list-tabs')?.textContent?.includes('Saved 1') && document.querySelector('a.ab-strip-panel[href="/anime/154587"]') !== null`,
      10_000,
    ),
    'Device B did not render synced Frieren cover on /list',
  )

  // Device B removes Frieren locally -> active Undo slot shows on Device B's /list.
  await browserB.evaluate(
    `document.querySelector('a.ab-strip-panel[href="/anime/154587"]')?.click(); true`,
  )
  assert.ok(await browserB.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
  await clickButton(browserB, 'Save', 'dialog.ab-card[open]')
  await browserB.press('Escape')
  assert.ok(
    await browserB.waitFor(`document.querySelector('[data-undo="154587"]') !== null`, 10_000),
    'Undo slot did not appear on Device B after local removal',
  )

  // While Device B's Undo slot is active on /list, Device A adds an unrelated title (`extraId`)!
  await browserA.evaluate(`document.querySelector('header a[href="/"]')?.click(); true`)
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link[href="/anime/${extraId}"]') !== null`,
      10_000,
    ),
  )
  await browserA.evaluate(
    `document.querySelector('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link[href="/anime/${extraId}"]')?.click(); true`,
  )
  assert.ok(await browserA.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
  await clickButton(browserA, 'Save', 'dialog.ab-card[open]')

  // Device B on /list receives the new title LIVE in DOM AND preserves Frieren's active Undo slot!
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('a.ab-strip-panel[href="/anime/${extraId}"]') !== null && document.querySelector('[data-undo="154587"]') !== null`,
      10_000,
    ),
    'live remote addition on /list failed to render or wiped active local Undo slot',
  )

  // Clicking Undo restores Frieren and syncs back live to Device A!
  await browserB.evaluate(`document.querySelector('[data-undo="154587"]')?.click(); true`)
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('a.ab-strip-panel[href="/anime/154587"]') !== null && document.querySelector('.ab-list-tabs')?.textContent?.includes('Saved 2')`,
      10_000,
    ),
  )
  assert.ok(
    await browserA.waitFor(
      `(() => {
        const entry = JSON.parse(localStorage.getItem('anibeam:list:v1') || '{}')['154587']
        return entry?.status === 'SAVED' && !entry?.deleted
      })()`,
      10_000,
    ),
    'Device B Undo restore of Frieren did not sync live back to Device A',
  )

  // Verify live remote deletion on /list clears a previously-Undone item cleanly (no ghost Undo slot!).
  await browserA.evaluate(`document.querySelector('header a[href="/list"]')?.click(); true`)
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('a.ab-strip-panel[href="/anime/154587"]') !== null`,
      10_000,
    ),
  )
  await browserA.evaluate(
    `document.querySelector('a.ab-strip-panel[href="/anime/154587"]')?.click(); true`,
  )
  assert.ok(await browserA.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
  await clickButton(browserA, 'Save', 'dialog.ab-card[open]')
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('a.ab-strip-panel[href="/anime/154587"]') === null && document.querySelector('[data-undo="154587"]') === null`,
      10_000,
    ),
    'remote deletion on /list left a ghost cover or ghost Undo slot on Device B',
  )
  // Re-open Discover card for extraId on Device A for live cover-stamp checks on Device B's /.
  await browserA.press('Escape')
  assert.ok(await browserA.waitFor(`!document.querySelector('dialog.ab-card[open]')`, 10_000))
  await browserA.evaluate(`document.querySelector('header a[href="/"]')?.click(); true`)
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link[href="/anime/${extraId}"]') !== null`,
      10_000,
    ),
  )
  await browserA.evaluate(
    `document.querySelector('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link[href="/anime/${extraId}"]')?.click(); true`,
  )
  assert.ok(await browserA.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))

  // Now navigate Device B to / (Discover) and verify live cover stamp updates without reload!
  await browserB.evaluate(`document.querySelector('header a[href="/"]')?.click(); true`)
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link[href="/anime/${extraId}"] .ab-stamp')?.textContent?.trim() === 'SAVED'`,
      10_000,
    ),
  )
  // Device A switches extraId to WANT -> Device B cover stamp updates LIVE to WANT!
  await clickButton(browserA, 'Want to try', 'dialog.ab-card[open]')
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link[href="/anime/${extraId}"] .ab-stamp')?.textContent?.trim() === 'WANT'`,
      10_000,
    ),
    'Device B home page cover stamp did not update live to WANT',
  )
  // Device A removes extraId -> Device B cover stamp clears LIVE!
  await clickButton(browserA, 'Want to try', 'dialog.ab-card[open]')
  assert.ok(
    await browserB.waitFor(
      `(() => {
        const link = document.querySelector('section[aria-labelledby="ab-trending"] .ab-panel a.ab-link[href="/anime/${extraId}"]')
        return link !== null && link.querySelector('.ab-stamp') === null
      })()`,
      10_000,
    ),
    'Device B home page cover stamp did not clear live on removal',
  )
})

test('two different accounts stay isolated on the same sync server (standalone)', async () => {
  await resetBrowser(browserA)
  await resetBrowser(browserB)
  // Seed account A directly via server API so this test is 100% standalone.
  const seedRes = await fetch(`${server.address}/me/list/sync`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer dev:sync_iso_a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      items: { '154587': { status: 'SAVED', favorite: true, updatedAt: Date.now() } },
    }),
  })
  assert.equal(seedRes.status, 200)

  await browserB.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  await signInViaSyncStrip(browserB, 'sync_iso_b')
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('.ab-list-empty')?.textContent?.includes('Nothing saved yet.')`,
      10_000,
    ),
    'second account should not see first account titles',
  )
  const stored = await browserB.evaluate<string>(`localStorage.getItem('anibeam:list:v1') || '{}'`)
  assert.equal(Object.keys(JSON.parse(stored) as Record<string, unknown>).length, 0)
})

test('offline edits show OFFLINE, send zero POSTs while offline, persist locally, and merge live on reconnect', async () => {
  await resetBrowser(browserA)
  await resetBrowser(browserB)

  const seed = { '154587': { status: 'SAVED', favorite: false, updatedAt: Date.now() - 4000 } }
  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  await browserA.evaluate(
    `localStorage.setItem('anibeam:list:v1', ${JSON.stringify(JSON.stringify(seed))}); true`,
  )
  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  await signInViaSyncStrip(browserA, 'sync_offline_user')
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('a.ab-strip-panel[href="/anime/154587"]') !== null`,
      10_000,
    ),
  )

  await browserB.load({ ...DESKTOP, reduceMotion: true, url: at('/list') })
  await signInViaSyncStrip(browserB, 'sync_offline_user')
  assert.ok(
    await browserB.waitFor(
      `document.querySelector('.ab-list-tabs')?.textContent?.includes('Saved 1')`,
      10_000,
    ),
  )

  // Take Device A offline -> Top Sync Strip switches to OFFLINE + Try again.
  await browserA.send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'OFFLINE' && [...document.querySelectorAll('.ab-sync-bar button')].some((b) => b.textContent.trim() === 'Try again')`,
      10_000,
    ),
  )

  const reqsBeforeOfflineEdit = reqsA.length
  await browserA.evaluate(
    `document.querySelector('a.ab-strip-panel[href="/anime/154587"]')?.click(); true`,
  )
  assert.ok(await browserA.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
  await clickButton(browserA, 'Favorite', 'dialog.ab-card[open]')
  await browserA.press('Escape')
  assert.ok(await browserA.waitFor(`!document.querySelector('dialog.ab-card[open]')`, 10_000))
  await sleep(450)

  // Zero POST /me/list/sync sent while offline; saved locally on A, not yet on B.
  const offlineSyncPosts = reqsA
    .slice(reqsBeforeOfflineEdit)
    .filter(({ url }) => url === `${server.address}/me/list/sync`)
  assert.deepEqual(offlineSyncPosts, [], 'must not attempt POST /me/list/sync while offline')
  assert.equal(
    await browserA.evaluate<boolean>(
      `JSON.parse(localStorage.getItem('anibeam:list:v1') || '{}')['154587']?.favorite === true`,
    ),
    true,
  )
  assert.equal(
    await browserB.evaluate<boolean>(
      `JSON.parse(localStorage.getItem('anibeam:list:v1') || '{}')['154587']?.favorite === true`,
    ),
    false,
  )

  // Bring Device A back online -> recovers to SYNCED LIVE and pushes live to Device B!
  await browserA.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'SYNCED LIVE'`,
      10_000,
    ),
  )
  assert.ok(
    await browserB.waitFor(
      `JSON.parse(localStorage.getItem('anibeam:list:v1') || '{}')['154587']?.favorite === true`,
      10_000,
    ),
  )
})

test('same-tab Chat sign-in activates Sync without reload, 1-socket discipline holds at episode picker, Sync now reconciles and pushes local updates, and Sign out keeps local list', async () => {
  await resetBrowser(browserA)
  await browserA.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/154587') })
  assert.ok(await browserA.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))

  // Sign in through Chat (NOT Sync!) in the same tab.
  await clickButton(browserA, 'Chat about it', 'dialog.ab-card[open]')
  assert.ok(
    await browserA.waitFor(`document.querySelector('.ab-chat-scene .ab-chat-picker')`, 10_000),
  )
  await clickButton(browserA, 'General', '.ab-chat-picker')
  assert.ok(await browserA.waitFor(`document.querySelector('.ab-chat-sign-in') !== null`, 10_000))
  await clickButton(browserA, 'Sign in to post', '.ab-chat-scene')
  assert.ok(
    await browserA.waitFor(
      `[...document.querySelectorAll('dialog.ab-chat-signin button')].some((b) => b.textContent.trim() === 'Continue with Google' && !b.hasAttribute('aria-disabled'))`,
      10_000,
    ),
  )
  await typeInto(browserA, 'dialog.ab-chat-signin input', 'sync_chat_user')
  await clickButton(browserA, 'Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('dialog.ab-chat-signin h3')?.textContent?.trim() === 'Pick your handle'`,
      10_000,
    ),
  )
  await typeInto(browserA, 'dialog.ab-chat-signin input', 'sync_chat_user')
  await browserA.press('Enter')
  assert.ok(
    await browserA.waitFor(
      `!document.querySelector('dialog.ab-chat-signin') && document.querySelector('.ab-chat-who')?.textContent?.includes('sync_chat_user')`,
      10_000,
    ),
  )

  // Close title card and SPA-navigate to /list (NO reload!) -> Sync MUST already be SYNCED LIVE!
  await browserA.press('Escape')
  assert.ok(await browserA.waitFor(`!document.querySelector('dialog.ab-card[open]')`, 10_000))
  await browserA.evaluate(`document.querySelector('header a[href="/list"]')?.click(); true`)
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'SYNCED LIVE'`,
      10_000,
    ),
    'same-tab Chat sign-in did not automatically activate Sync on /list',
  )
  assert.ok(
    await poll(async () => socketsA.openNow() === 1, 5_000),
    `expected exactly 1 open Sync socket on /list, got ${socketsA.openNow()}`,
  )

  // First confirm live socket push from server (title 21) lands on /list, THEN seed Frieren
  // directly into localStorage (same-tab setItem fires no storage event, so browserA still shows
  // Saved 1 and does not auto-push 154587 yet) and click Sync now to prove Sync now executes
  // GET /me/list + POST /me/list/sync, updates the store to Saved 2, pushes 154587 to the server,
  // and transfers focus cleanly to .ab-sync-left without racing socket delivery!
  const serverWrite = await fetch(`${server.address}/me/list/sync`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer dev:sync_chat_user',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      items: { '21': { status: 'SAVED', favorite: false, updatedAt: Date.now() + 100 } },
    }),
  })
  assert.equal(serverWrite.status, 200)
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('a.ab-strip-panel[href="/anime/21"]') !== null && Boolean(document.querySelector('.ab-list-tabs')?.textContent?.includes('Saved 1'))`,
      10_000,
    ),
    'live server write of title 21 did not render on /list',
  )
  await browserA.evaluate(
    `(() => {
      const cur = JSON.parse(localStorage.getItem('anibeam:list:v1') || '{}')
      cur['154587'] = { status: 'SAVED', favorite: true, updatedAt: Date.now() + 500 }
      localStorage.setItem('anibeam:list:v1', JSON.stringify(cur))
      return true
    })()`,
  )
  assert.equal(
    await browserA.evaluate<boolean>(
      `Boolean(document.querySelector('.ab-list-tabs')?.textContent?.includes('Saved 1'))`,
    ),
    true,
    'same-tab localStorage seed must not update React before Sync now reconciles',
  )
  const reqsBeforeSyncNow = reqsA.length
  await clickButton(browserA, 'Sync now', '.ab-sync-bar')
  assert.ok(
    await poll(async () => {
      const urls = reqsA.slice(reqsBeforeSyncNow).map(({ url }) => url)
      if (!urls.includes(`${server.address}/me/list`)) return false
      if (!urls.includes(`${server.address}/me/list/sync`)) return false
      return await browserA.evaluate<boolean>(
        `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'SYNCED LIVE' && Boolean(document.querySelector('.ab-list-tabs')?.textContent?.includes('Saved 2')) && document.activeElement?.className === 'ab-sync-left'`,
      )
    }, 10_000),
    'Sync now did not execute GET /me/list + POST /me/list/sync, update store to Saved 2, return to SYNCED LIVE, and focus .ab-sync-left',
  )
  const serverAfterSyncNow = (await (
    await fetch(`${server.address}/me/list`, {
      headers: { Authorization: 'Bearer dev:sync_chat_user' },
    })
  ).json()) as { items?: Record<string, { status?: string; favorite?: boolean }> }
  assert.equal(serverAfterSyncNow.items?.['154587']?.status, 'SAVED')
  assert.equal(serverAfterSyncNow.items?.['154587']?.favorite, true)

  // Now test 1-socket classroom discipline at BOTH episode picker AND active room!
  await browserA.evaluate(
    `document.querySelector('a.ab-strip-panel[href="/anime/21"]')?.click(); true`,
  )
  assert.ok(await browserA.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
  await clickButton(browserA, 'Chat about it', 'dialog.ab-card[open]')
  assert.ok(
    await browserA.waitFor(`document.querySelector('.ab-chat-scene .ab-chat-picker')`, 10_000),
  )
  // Right at the episode picker (no ?ep= yet!): Sync paused its socket so steady-state open sockets === 1!
  assert.ok(
    await poll(async () => socketsA.openNow() === 1, 5_000),
    `expected exactly 1 open socket at episode picker, got ${socketsA.openNow()}`,
  )
  await sleep(300)
  assert.equal(socketsA.openNow(), 1, 'steady-state socket count at episode picker must stay 1')
  await clickButton(browserA, 'General', '.ab-chat-picker')
  assert.ok(
    await browserA.waitFor(`document.querySelector('.ab-chat-room[data-live]') !== null`, 10_000),
  )
  await sleep(300)
  assert.equal(socketsA.openNow(), 1, 'expected exactly 1 open socket in live chat room')

  // Close chat card back to /list -> Sync reconnects (1 open socket) AND runs a reconcile fetch.
  const reqBeforeClose = reqsA.length
  await browserA.press('Escape')
  assert.ok(await browserA.waitFor(`!document.querySelector('dialog.ab-card[open]')`, 10_000))
  assert.ok(
    await poll(
      async () =>
        socketsA.openNow() === 1 &&
        reqsA.slice(reqBeforeClose).some(({ url }) => url === `${server.address}/me/list`),
      5_000,
    ),
    'Sync did not reconnect its socket and reconcile after closing Chat',
  )

  // Cross-tab storage sign-out (while Sign out has keyboard focus) resets to LOCAL ONLY and moves
  // focus to Sync with Google (never document.body); cross-tab storage sign-in (while Sync with
  // Google has focus) re-boots Sync to SYNCED LIVE and moves focus to .ab-sync-left (never Sign out)!
  await browserA.evaluate(`(() => {
    const btn = [...document.querySelectorAll('.ab-sync-bar button')].find((b) => b.textContent.trim() === 'Sign out')
    btn.focus()
    localStorage.removeItem('anibeam:chat:signed-in')
    window.dispatchEvent(new StorageEvent('storage', { key: 'anibeam:chat:signed-in', newValue: null }))
    return true
  })()`)
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'LOCAL ONLY' && document.activeElement?.textContent?.trim() === 'Sync with Google'`,
      5_000,
    ),
    'cross-tab storage sign-out did not settle to LOCAL ONLY with focus on Sync with Google',
  )
  await browserA.evaluate(`(() => {
    localStorage.setItem('anibeam:chat:signed-in', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'anibeam:chat:signed-in', newValue: '1' }))
    return true
  })()`)
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'SYNCED LIVE' && document.activeElement?.className === 'ab-sync-left'`,
      10_000,
    ),
    'cross-tab storage sign-in did not re-boot Sync with focus on .ab-sync-left',
  )

  // Sign out returns to LOCAL ONLY, focuses Sync with Google, and keeps local My List intact.
  await clickButton(browserA, 'Sign out', '.ab-sync-bar')
  assert.ok(
    await browserA.waitFor(
      `document.querySelector('.ab-sync-badge')?.textContent?.trim() === 'LOCAL ONLY' && document.activeElement?.textContent?.trim() === 'Sync with Google'`,
      5_000,
    ),
  )
  const postSignOut = await browserA.evaluate<{
    hint: string | null
    hasFrieren: boolean
    foot: string
  }>(`({
    hint: localStorage.getItem('anibeam:chat:signed-in'),
    hasFrieren: Boolean(JSON.parse(localStorage.getItem('anibeam:list:v1') || '{}')['154587']),
    foot: document.querySelector('.ab-list-foot')?.textContent?.trim() ?? '',
  })`)
  assert.equal(postSignOut.hint, null)
  assert.equal(postSignOut.hasFrieren, true, 'Sign out must keep local My List intact')
  assert.match(postSignOut.foot, /Saved in this browser only\./)
})

test('Top Sync Strip (signed-out AND signed-in 2-button) and SyncDialog fit 320px, 390px, and 1440px with 0 overflow and 44px mobile targets', async () => {
  for (const screen of [DESKTOP, PHONE, NARROW]) {
    await resetBrowser(browserA)
    await browserA.load({ ...screen, reduceMotion: true, url: at('/list') })
    assert.ok(await browserA.waitFor(`document.querySelector('.ab-sync-bar')`, 10_000))

    const checkLayout = async (phase: 'signed-out' | 'signed-in') => {
      const layout = await browserA.evaluate<{
        overflow: boolean
        belowTabs: boolean
        aboveOrder: boolean
        btnCount: number
        minBtnHeight: number
      }>(`(() => {
        const tabs = document.querySelector('.ab-list-tabs').getBoundingClientRect()
        const bar = document.querySelector('.ab-sync-bar').getBoundingClientRect()
        const order = document.querySelector('.ab-list-order').getBoundingClientRect()
        const heights = [...document.querySelectorAll('.ab-sync-bar button')].map((b) => b.getBoundingClientRect().height)
        return {
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          belowTabs: bar.top >= tabs.bottom - 1,
          aboveOrder: bar.bottom <= order.top + 1,
          btnCount: heights.length,
          minBtnHeight: heights.length > 0 ? Math.min(...heights) : 0,
        }
      })()`)
      assert.equal(layout.overflow, false, `${screen.width}px (${phase}): horizontal overflow`)
      assert.equal(layout.belowTabs, true, `${screen.width}px (${phase}): SyncStrip under tabs`)
      assert.equal(layout.aboveOrder, true, `${screen.width}px (${phase}): SyncStrip above Order`)
      assert.equal(
        layout.btnCount,
        phase === 'signed-in' ? 2 : 1,
        `${screen.width}px (${phase}): unexpected action button count`,
      )
      if (screen.width <= 480) {
        assert.ok(
          layout.minBtnHeight >= 44,
          `${screen.width}px (${phase}): button height ${layout.minBtnHeight}px < 44px`,
        )
      }
    }

    await checkLayout('signed-out')

    // Open SyncDialog and check viewport fit at 320px / 390px / 1440px.
    await clickButton(browserA, 'Sync with Google', '.ab-sync-bar')
    assert.ok(
      await browserA.waitFor(`document.querySelector('dialog.ab-sync-dialog[open]')`, 10_000),
    )
    const dlgFits = await browserA.evaluate<boolean>(`(() => {
      const rect = document.querySelector('dialog.ab-sync-dialog').getBoundingClientRect()
      return rect.left >= 0 && rect.right <= window.innerWidth && document.documentElement.scrollWidth <= window.innerWidth
    })()`)
    assert.equal(dlgFits, true, `${screen.width}px: SyncDialog overflows viewport`)
    await browserA.press('Escape')
    assert.ok(
      await browserA.waitFor(`!document.querySelector('dialog.ab-sync-dialog[open]')`, 5_000),
    )

    // Sign in and re-check the 2-button SYNCED LIVE strip at this viewport width!
    await signInViaSyncStrip(browserA, `layout_${screen.width}`)
    await checkLayout('signed-in')
  }
})

// Last: verify the local server never hit any rate limit or connection limit during this file.
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
