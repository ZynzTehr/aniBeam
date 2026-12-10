// Spoilers, reports, message:hidden, Tab-stop invariants, and the responsive Spoiler toggle
// (the Phase 7 plan's PR 5, items 1 and 2; fixed choices 18, 20, 26 and 38; user mockup sign-off
// 2026-12-10). Uses two Chromes (poster and reader) against the file's own chat server on a free
// port, with dev sign-in only (never Google).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser, poll } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
let poster: Browser
let reader: Browser

// Track poster's WebSockets so signedIn() waits until session.renew() replaces the guest socket
// with a token-bearing socket before returning.
const made: string[] = []
const closed = new Set<string>()
const connects = new Map<string, string>()

before(async () => {
  server = await ChatServer.start()
  poster = await Browser.open()
  reader = await Browser.open()
  const host = new URL(server.address).host
  poster.onEvent('Network.webSocketCreated', ({ requestId, url }) => {
    if (new URL(url).host === host) made.push(requestId)
  })
  poster.onEvent('Network.webSocketClosed', ({ requestId }) => closed.add(requestId))
  poster.onEvent('Network.webSocketFrameSent', ({ requestId, response }) => {
    const text: string = response.payloadData
    if (made.includes(requestId) && text.startsWith('40') && !connects.has(requestId))
      connects.set(requestId, text)
  })
  await Promise.all([poster.send('Network.enable'), reader.send('Network.enable')])
  await Promise.all([server.use(poster), server.use(reader)])
})

after(async () => {
  try {
    await Promise.all([poster?.close(), reader?.close()])
  } finally {
    await server?.stop()
  }
})

const problemsBefore = { poster: 0, reader: 0 }
beforeEach(() => {
  problemsBefore.poster = poster.problems.length
  problemsBefore.reader = reader.problems.length
})
afterEach(() => {
  assert.deepEqual(
    [
      ...poster.problems.slice(problemsBefore.poster),
      ...reader.problems.slice(problemsBefore.reader),
    ],
    [],
    'a page reported problems',
  )
})

const ROOM = (ep: number) => `anime:154587:ep:${ep}`
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844, phone: true }
const SHEET = `document.querySelector('dialog.ab-chat-signin')`
const BOX = `document.querySelector('#ab-chat-say')`
const POST = `document.querySelector('.ab-chat-post')`
const SPOILER_BTN = `document.querySelector('.ab-chat-spoiler-toggle')`
const WHO = `document.querySelector('.ab-chat-who')?.textContent`
const LIVE = `document.querySelector('.ab-chat-room[data-live]') !== null`
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
const ANNOUNCER = `document.querySelector('.ab-chat-scene [aria-live="polite"]')?.textContent ?? ''`

const openSockets = (from: number) =>
  made
    .slice(from)
    .filter((id) => !closed.has(id))
    .map((id) => ({ token: connects.get(id)?.includes('"token"') ?? null }))

/** Loads Frieren episode `ep` afresh on `on` and waits until the room is live. */
async function openRoom(on: Browser, ep: number, size: object = DESKTOP, expectMessage = true) {
  await on.forget()
  await on.load({
    ...size,
    reduceMotion: true,
    url: new URL(`/anime/154587?ep=${ep}`, BASE_URL).href,
  })
  assert.ok(
    await on.waitFor(
      `${LIVE}${expectMessage ? " && document.querySelector('.ab-chat-msg')" : ''}`,
      10_000,
    ),
    `episode ${ep} never went live`,
  )
}

/** Focuses button named `name` inside `within` and presses Enter. */
async function press(on: Browser, name: string, within = 'dialog.ab-card[open]') {
  const found = await on.evaluate<boolean>(`(() => {
    const labelOf = (b) => {
      const aria = b.getAttribute('aria-label')
      if (aria) return aria.trim()
      const copy = b.cloneNode(true)
      copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove())
      return copy.textContent.replace(/\\s+/g, ' ').trim()
    }
    const button = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find(
      (b) => labelOf(b) === ${JSON.stringify(name)},
    )
    button?.focus()
    return Boolean(button)
  })()`)
  assert.ok(found, `no ${name} button`)
  await on.press('Enter')
}

async function typeHere(on: Browser, text: string) {
  for (const ch of text) await on.send('Input.insertText', { text: ch })
}

async function typeInSheet(on: Browser, text: string) {
  const box = `${SHEET}.querySelector('input')`
  await on.evaluate(`(() => { ${box}.focus(); ${box}.select(); return true })()`)
  await on.press('Backspace')
  await typeHere(on, text)
}

/** Signs `poster` in on Frieren episode `ep` as `name` and waits for the token socket + LIVE. */
async function signedIn(ep: number, name: string, size: object = DESKTOP, expectMessage = true) {
  const from = made.length
  await openRoom(poster, ep, size, expectMessage)
  await press(poster, 'Sign in to post')
  assert.ok(
    await poster.waitFor(
      `[...${SHEET}?.querySelectorAll('button') ?? []].some((b) => b.textContent === 'Continue with Google' && !b.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'Continue never became ready',
  )
  await typeInSheet(poster, name)
  await press(poster, 'Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(
    await poster.waitFor(`${SHEET}?.querySelector('h3')?.textContent === 'Pick your handle'`, 5000),
    'no handle picker',
  )
  await typeInSheet(poster, name)
  await poster.press('Enter')
  assert.ok(
    await poll(
      async () => JSON.stringify(openSockets(from)) === JSON.stringify([{ token: true }]),
      10_000,
    ),
    `signed-in socket never replaced guest socket: ${JSON.stringify(openSockets(from))}`,
  )
  assert.ok(
    await poster.waitFor(
      `!${SHEET} && ${WHO} === 'Signed in as ${name}' && ${BOX} && ${LIVE}`,
      10_000,
    ),
    'the composer never showed, signed in and live',
  )
}

/** Checks whether `needle` appears anywhere in Chrome's Accessibility Tree on `on`. */
async function axContains(on: Browser, needle: string): Promise<boolean> {
  const { nodes } = await on.send('Accessibility.getFullAXTree')
  return JSON.stringify(nodes).includes(needle)
}

const FOCUS_NAME = `(() => {
  const part = document.activeElement
  if (!part || part === document.body) return 'the page'
  if (part.matches('.ab-chat-msg')) return 'msg:' + part.dataset.id
  if (part.matches('.ab-chat-earlier')) return 'earlier'
  const label = part.getAttribute('aria-label')
  if (label) return label.trim()
  if (part.labels?.length) {
    const copy = part.labels[0].cloneNode(true)
    copy.querySelectorAll('input, select, textarea').forEach((n) => n.remove())
    return copy.textContent.trim()
  }
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove())
  return copy.textContent.replace(/\\s+/g, ' ').trim()
})()`

test('spoilers: composer toggle sends a covered spoiler hidden from DOM and accessibility tree until Show, announcer says who posted a spoiler, focus stays on the message on Show, and leaving the room covers it again', async () => {
  const SECRET = 'Secret phantom Himmel twist 9012'
  await server.seed(ROOM(5), 'nao', 'Episode 5 starts slow.')
  await openRoom(reader, 5, PHONE)
  await signedIn(5, 'aki', DESKTOP)

  // Toggle Spoiler on in the composer and post.
  assert.equal(
    await poster.evaluate(`${SPOILER_BTN}?.getAttribute('aria-pressed')`),
    'false',
    'Spoiler toggle did not start unpressed',
  )
  await poster.evaluate(`${SPOILER_BTN}.click(); true`)
  assert.deepEqual(
    await poster.evaluate(`({
      pressed: ${SPOILER_BTN}.getAttribute('aria-pressed'),
      placeholder: ${BOX}.placeholder,
      marked: ${BOX}.hasAttribute('data-spoiler'),
    })`),
    { pressed: 'true', placeholder: 'Spoiler about Episode 5', marked: true },
  )
  await poster.evaluate(`${BOX}.focus(); true`)
  await typeHere(poster, SECRET)
  await poster.press('Enter')
  assert.ok(await poster.waitFor(`${BOX}.value === ''`, 5000), 'spoiler message never sent')
  // Spoiler toggle resets after posting.
  assert.equal(
    await poster.evaluate(`${SPOILER_BTN}.getAttribute('aria-pressed')`),
    'false',
    'Spoiler toggle stayed on after posting',
  )

  // Wait for the covered spoiler panel to arrive in BOTH reader's and poster's windows.
  for (const [label, on] of [
    ['reader', reader],
    ['poster', poster],
  ] as const) {
    assert.ok(
      await on.waitFor(`document.querySelector('.ab-chat-cover') !== null`, 5000),
      `${label}: never saw the spoiler cover`,
    )
  }

  // Positive control for AX tree lookup before asserting non-leakage.
  assert.equal(
    await axContains(reader, 'Episode 5 starts slow.'),
    true,
    'positive control failed: normal message missing from AX tree',
  )

  // Before Show: words must NOT exist in textContent, innerHTML, or Chrome's AX tree (fixed choice 18).
  for (const [label, on] of [
    ['reader', reader],
    ['poster', poster],
  ] as const) {
    const leaked = await on.evaluate<{ text: boolean; html: boolean }>(
      `({ text: document.body.textContent.includes(${JSON.stringify(SECRET)}), html: document.documentElement.innerHTML.includes(${JSON.stringify(SECRET)}) })`,
    )
    assert.deepEqual(leaked, { text: false, html: false }, `${label}: spoiler words leaked in DOM`)
    assert.equal(await axContains(on, SECRET), false, `${label}: spoiler words leaked in AX tree`)
  }

  // Covered spoiler screen-reader metadata announces "<handle> posted a spoiler, ..." while hiding
  // visual tag duplicates via aria-hidden.
  const srTag = await reader.evaluate<{
    sr: string
    bHidden: string | null
    timeHidden: string | null
  }>(`(() => {
    const msg = [...document.querySelectorAll('.ab-chat-msg')].at(-1)
    const tag = msg.querySelector('.ab-chat-tag')
    return {
      sr: tag.querySelector('.sr-only')?.textContent ?? '',
      bHidden: tag.querySelector('b')?.getAttribute('aria-hidden'),
      timeHidden: tag.querySelector('time')?.getAttribute('aria-hidden'),
    }
  })()`)
  assert.ok(srTag.sr.startsWith('aki posted a spoiler, '), `unexpected spoiler SR tag: ${srTag.sr}`)
  assert.equal(srTag.bHidden, 'true')
  assert.equal(srTag.timeHidden, 'true')

  // Polite live announcer read only "<handle> posted a spoiler", never the spoiler's words.
  assert.ok(
    await reader.waitFor(`${ANNOUNCER} === 'aki posted a spoiler'`, 5000),
    `announcer said ${JSON.stringify(await reader.evaluate(ANNOUNCER))}`,
  )

  // Cover geometry: >= 44 px tall, dark screentone, and >= 10 px clear gap from 44x44 ... button.
  const layout = await reader.evaluate<{
    coverHeight: number
    bg: string
    moreW: number
    moreH: number
    gap: number
  }>(`(() => {
    const msg = [...document.querySelectorAll('.ab-chat-msg')].at(-1)
    const cover = msg.querySelector('.ab-chat-cover')
    const more = msg.querySelector('.ab-chat-more')
    const cb = cover.getBoundingClientRect()
    const mb = more.getBoundingClientRect()
    return {
      coverHeight: cb.height,
      bg: getComputedStyle(cover).backgroundColor,
      moreW: mb.width,
      moreH: mb.height,
      gap: mb.left - cb.right,
    }
  })()`)
  assert.ok(layout.coverHeight >= 43.5, `cover too short: ${layout.coverHeight}`)
  assert.equal(layout.bg, 'rgb(24, 24, 24)', `unexpected cover background: ${layout.bg}`)
  assert.ok(
    layout.moreW >= 43.5 && layout.moreH >= 43.5,
    `... button < 44px: ${JSON.stringify(layout)}`,
  )
  assert.ok(layout.gap >= 9.5, `gap between cover and ... < 10px: ${layout.gap}`)

  // Reveal via keyboard: words appear in DOM and AX tree with SPOILER badge, and focus stays on <li>.
  const spoilerId = await reader.evaluate<string>(
    `[...document.querySelectorAll('.ab-chat-msg')].at(-1).dataset.id`,
  )
  await reader.evaluate(`document.querySelector('.ab-chat-cover').focus(); true`)
  await reader.press('Enter')
  assert.ok(
    await reader.waitFor(`document.body.textContent.includes(${JSON.stringify(SECRET)})`, 5000),
    'spoiler words never showed after pressing Show',
  )
  assert.equal(await axContains(reader, SECRET), true, 'revealed spoiler missing from AX tree')
  assert.equal(
    await reader.evaluate<string>(FOCUS_NAME),
    `msg:${spoilerId}`,
    'focus did not stay on the message after revealing spoiler',
  )
  assert.equal(
    await reader.evaluate<string>(`document.querySelector('.ab-chat-spoiler-tag')?.textContent`),
    'Spoiler',
    'revealed spoiler missing SPOILER tag',
  )

  // Leaving the room and returning covers the spoiler again.
  await press(reader, 'General')
  assert.ok(
    await reader.waitFor(
      `document.querySelector('.ab-chat-scene')?.dataset.room === 'anime:154587:all'`,
      5000,
    ),
    'never switched to General',
  )
  await press(reader, 'Episode 5')
  assert.ok(
    await reader.waitFor(`document.querySelector('.ab-chat-cover') !== null`, 10_000),
    'spoiler was not covered again after returning to room',
  )
  assert.equal(
    await reader.evaluate<boolean>(`document.body.textContent.includes(${JSON.stringify(SECRET)})`),
    false,
    'spoiler stayed uncovered after returning to room',
  )
})

test('reports: own messages have no Report; guests tapping ... see Sign in; 3 distinct reporters hide a message live in a 4th window without a reload, re-tag consecutive messages, and reload leaves it out', async () => {
  const LEAK = 'Unmarked ending leak to hide 4411'
  const FOLLOW = 'Sorry about that message.'
  const SPOILER_HIDE = 'Revealed spoiler to hide live 5522'
  await server.seed(ROOM(6), 'nao', LEAK)
  await server.seed(ROOM(6), 'nao', FOLLOW)
  await server.seed(ROOM(6), 'nao', SPOILER_HIDE, true)
  await openRoom(reader, 6, PHONE)

  // Precondition: nao's second message IS grouped with data-same before message 0 is hidden.
  assert.equal(
    await reader.evaluate<boolean>(
      `document.querySelectorAll('.ab-chat-msg')[1].hasAttribute('data-same')`,
    ),
    true,
    'precondition failed: consecutive message from nao did not start with data-same',
  )

  // Guest tapping ... sees "Sign in to post or report." + Sign in button (dialog) + Cancel.
  // Esc on SignInSheet returns focus to the triggering Sign in button; Esc on reasons closes only
  // the inline row and returns focus to ... (card stays open).
  await reader.evaluate(`document.querySelector('.ab-chat-msg .ab-chat-more').click(); true`)
  assert.ok(
    await reader.waitFor(
      `document.querySelector('.ab-chat-reasons')?.textContent.includes('Sign in to post or report.')`,
      5000,
    ),
    'guest did not see sign-in prompt on Report',
  )
  await press(reader, 'Sign in', '.ab-chat-reasons')
  assert.ok(
    await reader.waitFor(`${SHEET}?.open`, 5000),
    'Sign in from report row never opened sheet',
  )
  await reader.press('Escape')
  assert.ok(await reader.waitFor(`!${SHEET}`, 5000), 'sheet did not close on Esc')
  assert.equal(
    await reader.evaluate<string>(FOCUS_NAME),
    'Sign in',
    'closing SignInSheet did not return focus to Report row Sign in button',
  )
  await reader.press('Escape')
  assert.equal(
    await reader.evaluate<boolean>(`Boolean(document.querySelector('.ab-chat-reasons'))`),
    false,
    'Esc did not close guest report row',
  )
  assert.equal(
    await reader.evaluate<boolean>(`Boolean(document.querySelector('dialog.ab-card[open]'))`),
    true,
    'Esc on report row closed the whole title card',
  )
  assert.equal(
    await reader.evaluate<string>(FOCUS_NAME),
    'Report nao’s message',
    'Esc on report row did not return focus to ... button',
  )

  // Reveal nao's spoiler in reader so we also prove hiding a revealed spoiler removes its words.
  await reader.evaluate(`document.querySelector('.ab-chat-cover').click(); true`)
  assert.ok(
    await reader.waitFor(
      `document.body.textContent.includes(${JSON.stringify(SPOILER_HIDE)})`,
      5000,
    ),
  )

  // Reporter 1 (sato): posts own message and verifies own message renders with data-own and NO Report.
  await signedIn(6, 'sato', DESKTOP)
  await poster.evaluate(`${BOX}.focus(); true`)
  await typeHere(poster, 'My own reply.')
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(
      `${BOX}.value === '' && [...document.querySelectorAll('.ab-chat-msg[data-own] .ab-chat-text')].some((t) => t.textContent === 'My own reply.')`,
      5000,
    ),
    'own message never rendered with data-own',
  )
  assert.equal(
    await poster.evaluate<boolean>(
      `Boolean(document.querySelector('.ab-chat-msg[data-own] .ab-chat-more'))`,
    ),
    false,
    'own message offered a Report button',
  )

  // Open ... on nao's first message: check all 4 reasons + Cancel are >= 44px, test Cancel focus return.
  const firstId = await poster.evaluate<string>(`document.querySelector('.ab-chat-msg').dataset.id`)
  await poster.evaluate(`document.querySelector('.ab-chat-msg .ab-chat-more').click(); true`)
  assert.ok(
    await poster.waitFor(`document.querySelectorAll('.ab-chat-reasons button').length === 5`, 5000),
  )
  const reasonCheck = await poster.evaluate<{ names: string[]; small: string[] }>(`(() => {
    const btns = [...document.querySelectorAll('.ab-chat-reasons button')]
    return {
      names: btns.map((b) => b.textContent.trim()),
      small: btns.filter((b) => { const r = b.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5 }).map((b) => b.textContent.trim()),
    }
  })()`)
  assert.deepEqual(reasonCheck, {
    names: ['Spoiler', 'Abuse', 'Spam', 'Other', 'Cancel'],
    small: [],
  })
  await press(poster, 'Cancel', '.ab-chat-reasons')
  assert.equal(
    await poster.evaluate<boolean>(`Boolean(document.querySelector('.ab-chat-reasons'))`),
    false,
    'Cancel did not close signed-in report row',
  )
  assert.equal(
    await poster.evaluate<string>(FOCUS_NAME),
    'Report nao’s message',
    'Cancel did not return focus to ... button',
  )

  // Focus nao's first message's ... button inside reader BEFORE the 3rd report lands, to verify
  // live message:hidden rescues focus onto <li data-hidden> rather than dropping to body.
  await reader.evaluate(`document.querySelector('.ab-chat-msg .ab-chat-more').focus(); true`)

  // Reporter 1 reports message 0 (LEAK) and message 2 (SPOILER_HIDE).
  for (const idx of [0, 2]) {
    await poster.evaluate(
      `document.querySelectorAll('.ab-chat-msg')[${idx}].querySelector('.ab-chat-more').click(); true`,
    )
    assert.ok(await poster.waitFor(`Boolean(document.querySelector('.ab-chat-reasons'))`, 5000))
    await press(poster, 'Spoiler', '.ab-chat-reasons')
    assert.ok(
      await poster.waitFor(
        `document.querySelectorAll('.ab-chat-msg')[${idx}].querySelector('.ab-chat-reported')?.textContent === 'Reported. Thank you.'`,
        5000,
      ),
      `reporter 1 never saw confirmation on msg ${idx}`,
    )
  }
  assert.equal(
    await poster.evaluate(FOCUS_NAME),
    `msg:${await poster.evaluate<string>(`document.querySelectorAll('.ab-chat-msg')[2].dataset.id`)}`,
  )

  // Reporter 2 (rei) reports both messages.
  await signedIn(6, 'rei', DESKTOP)
  for (const idx of [0, 2]) {
    await poster.evaluate(
      `document.querySelectorAll('.ab-chat-msg')[${idx}].querySelector('.ab-chat-more').click(); true`,
    )
    assert.ok(await poster.waitFor(`Boolean(document.querySelector('.ab-chat-reasons'))`, 5000))
    await press(poster, 'Abuse', '.ab-chat-reasons')
    assert.ok(
      await poster.waitFor(
        `document.querySelectorAll('.ab-chat-msg')[${idx}].querySelector('.ab-chat-reported')?.textContent === 'Reported. Thank you.'`,
        5000,
      ),
      `reporter 2 never saw confirmation on msg ${idx}`,
    )
  }

  // Reporter 3 (sora) reports both -> triggers message:hidden live in reader (4th viewer) & poster.
  await signedIn(6, 'sora', DESKTOP)
  for (const idx of [0, 2]) {
    await poster.evaluate(
      `document.querySelectorAll('.ab-chat-msg')[${idx}].querySelector('.ab-chat-more').click(); true`,
    )
    assert.ok(await poster.waitFor(`Boolean(document.querySelector('.ab-chat-reasons'))`, 5000))
    await press(poster, 'Spam', '.ab-chat-reasons')
    assert.ok(
      await poster.waitFor(
        `document.querySelectorAll('.ab-chat-msg')[${idx}].hasAttribute('data-hidden')`,
        5000,
      ),
      `3rd report did not hide msg ${idx}`,
    )
  }

  for (const [label, on] of [
    ['reader (4th window)', reader],
    ['poster (3rd reporter)', poster],
  ] as const) {
    assert.ok(
      await on.waitFor(
        `document.querySelectorAll('.ab-chat-msg[data-hidden]').length === 2 && [...document.querySelectorAll('.ab-chat-msg[data-hidden]')].every((el) => el.textContent === 'A message here was hidden after reports.')`,
        5000,
      ),
      `${label}: hidden placeholders never replaced both messages live`,
    )
    assert.equal(
      await on.evaluate<boolean>(
        `document.body.textContent.includes(${JSON.stringify(LEAK)}) || document.body.textContent.includes(${JSON.stringify(SPOILER_HIDE)})`,
      ),
      false,
      `${label}: hidden message or revealed spoiler words stayed in DOM`,
    )
    assert.equal(
      await on.evaluate<boolean>(
        `Boolean(document.querySelector('.ab-chat-msg[data-hidden] .ab-chat-more'))`,
      ),
      false,
      `${label}: hidden message kept a Report button`,
    )
  }

  // Live hide rescued reader's focus onto message 0's hidden <li>, and blurring + receiving a new
  // message does NOT steal focus back to that hidden <li>.
  assert.equal(
    await reader.evaluate<string>(FOCUS_NAME),
    `msg:${firstId}`,
    'live message:hidden dropped reader focus instead of keeping it on hidden <li>',
  )
  await reader.evaluate(`document.activeElement.blur(); true`)
  await server.seed(ROOM(6), 'nao', 'After hide arrival.')
  assert.ok(await reader.waitFor(`${BODIES}.includes('After hide arrival.')`, 5000))
  assert.equal(
    await reader.evaluate<string>(FOCUS_NAME),
    'the page',
    'incoming message stole focus back to previously hidden <li>',
  )

  // nao's second consecutive message must now show nao's tag (not marked data-same).
  assert.equal(
    await reader.evaluate<boolean>(
      `document.querySelectorAll('.ab-chat-msg')[1].hasAttribute('data-same')`,
    ),
    false,
    'message after hidden panel stayed data-same without a visible sender tag',
  )

  // Banned user tapping ... sees banned refusal and Cancel only (no reason buttons).
  await server.ban('sora')
  await openRoom(poster, 6, DESKTOP)
  await press(poster, 'Sign in to post')
  assert.ok(
    await poster.waitFor(
      `[...${SHEET}?.querySelectorAll('button') ?? []].some((b) => b.textContent === 'Continue with Google' && !b.hasAttribute('aria-disabled'))`,
      10_000,
    ),
  )
  await typeInSheet(poster, 'sora')
  await press(poster, 'Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(
    await poster.waitFor(
      `!${SHEET} && Boolean(document.querySelector('.ab-chat-banned')) && ${LIVE}`,
      10_000,
    ),
    'banned user never saw banned notice after sign-in',
  )
  await poster.evaluate(`document.querySelector('.ab-chat-msg .ab-chat-more').click(); true`)
  assert.ok(
    await poster.waitFor(
      `document.querySelector('.ab-chat-reasons')?.textContent.includes('This account can’t post.')`,
      5000,
    ),
    'banned user did not see banned notice in Report row',
  )
  assert.deepEqual(
    await poster.evaluate<string[]>(
      `[...document.querySelectorAll('.ab-chat-reasons button')].map((b) => b.textContent.trim())`,
    ),
    ['Cancel'],
  )

  // Reloading leaves both hidden messages out completely.
  await openRoom(reader, 6, PHONE)
  const afterReload = await reader.evaluate<{ bodies: string[]; hidden: number }>(
    `({ bodies: ${BODIES}, hidden: document.querySelectorAll('.ab-chat-msg[data-hidden]').length })`,
  )
  assert.equal(afterReload.hidden, 0, 'hidden placeholder stayed after reload')
  assert.equal(afterReload.bodies.includes(LEAK), false, 'hidden message returned after reload')
  assert.equal(
    afterReload.bodies.includes(SPOILER_HIDE),
    false,
    'hidden spoiler returned after reload',
  )
  assert.ok(afterReload.bodies.includes(FOLLOW), 'non-hidden message went missing after reload')
})

test('report rate limit shows seconds in words, and a message hidden while offline disappears on reconnect', async () => {
  const TARGET = 'Hidden while reader was offline 7788'
  await server.seed(ROOM(7), 'nao', TARGET)
  for (let i = 1; i <= 11; i++) await server.seed(ROOM(7), 'nao', `Report target ${i}`)

  // Clear poster from previous test so server.drop('transport') drops ONLY reader's socket.
  await poster.forget()
  await openRoom(reader, 7, DESKTOP)
  assert.ok(await reader.waitFor(`${BODIES}.includes(${JSON.stringify(TARGET)})`, 5000))

  // Drop reader's socket and take reader offline while 3 users hide TARGET.
  assert.equal(await server.drop('transport'), 1, 'expected exactly reader socket to drop')
  await reader.send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  try {
    assert.ok(
      await reader.waitFor(
        `document.querySelector('.ab-chat-link p')?.textContent === 'Reconnecting…'`,
        5000,
      ),
      `reader never showed Reconnecting (line=${JSON.stringify(await reader.evaluate(`document.querySelector('.ab-chat-link p')?.textContent`))}, live=${await reader.evaluate(LIVE)})`,
    )
    assert.equal(await reader.evaluate(LIVE), false, 'reader stayed live while offline')
    // mika reports TARGET (#1) + 10 more -> hits 10/min report rate limit on the 11th!
    await signedIn(7, 'mika', DESKTOP)
    for (let i = 0; i < 10; i++) {
      await poster.evaluate(
        `document.querySelectorAll('.ab-chat-msg')[${i}].querySelector('.ab-chat-more').click(); true`,
      )
      assert.ok(await poster.waitFor(`Boolean(document.querySelector('.ab-chat-reasons'))`, 5000))
      await press(poster, 'Other', '.ab-chat-reasons')
      assert.ok(
        await poster.waitFor(
          `document.querySelectorAll('.ab-chat-msg')[${i}].querySelector('.ab-chat-reported')?.textContent === 'Reported. Thank you.'`,
          5000,
        ),
        `report ${i + 1} did not confirm`,
      )
    }
    // 11th report triggers rate-limited wording with seconds and data-err.
    await poster.evaluate(
      `document.querySelectorAll('.ab-chat-msg')[10].querySelector('.ab-chat-more').click(); true`,
    )
    assert.ok(await poster.waitFor(`Boolean(document.querySelector('.ab-chat-reasons'))`, 5000))
    await press(poster, 'Other', '.ab-chat-reasons')
    assert.ok(
      await poster.waitFor(
        `/Slow down: you can report again in \\d+ s\\./.test(document.querySelectorAll('.ab-chat-msg')[10].querySelector('.ab-chat-reported')?.textContent ?? '')`,
        5000,
      ),
      `11th report said ${JSON.stringify(await poster.evaluate(`document.querySelectorAll('.ab-chat-msg')[10].querySelector('.ab-chat-reported')?.textContent`))}`,
    )
    assert.equal(
      await poster.evaluate<boolean>(
        `document.querySelectorAll('.ab-chat-msg')[10].querySelector('.ab-chat-reported').hasAttribute('data-err')`,
      ),
      true,
      'rate-limit refusal missing data-err styling',
    )

    // 2 more reporters hide TARGET while reader is still offline.
    for (const user of ['kiri', 'yuu']) {
      await signedIn(7, user, DESKTOP)
      await poster.evaluate(
        `document.querySelectorAll('.ab-chat-msg')[0].querySelector('.ab-chat-more').click(); true`,
      )
      assert.ok(await poster.waitFor(`Boolean(document.querySelector('.ab-chat-reasons'))`, 5000))
      await press(poster, 'Spam', '.ab-chat-reasons')
      if (user === 'kiri')
        assert.ok(
          await poster.waitFor(
            `document.querySelectorAll('.ab-chat-msg')[0].querySelector('.ab-chat-reported')?.textContent === 'Reported. Thank you.'`,
            5000,
          ),
        )
      else
        assert.ok(
          await poster.waitFor(
            `document.querySelector('.ab-chat-msg[data-hidden]') !== null`,
            5000,
          ),
          '3rd report did not hide TARGET',
        )
    }
    // Reader must still be offline (with TARGET still visible in DOM) before coming back online.
    assert.equal(await reader.evaluate(LIVE), false, 'reader reconnected prematurely while offline')
    assert.ok(
      await reader.evaluate<boolean>(`${BODIES}.includes(${JSON.stringify(TARGET)})`),
      'reader lost TARGET before coming back online',
    )
  } finally {
    await reader.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })
  }

  // Reader comes back online: reconnect catch-up prunes TARGET while keeping all 11 remaining msgs.
  assert.ok(
    await reader.waitFor(
      `${LIVE} && !${BODIES}.includes(${JSON.stringify(TARGET)}) && ${BODIES}.length === 11`,
      15_000,
    ),
    'message hidden while offline stayed or other messages vanished after reconnect',
  )
  assert.equal(
    await reader.evaluate<number>(`document.querySelectorAll('.ab-chat-msg[data-hidden]').length`),
    0,
  )
})

test('Tab stops from picker to composer stay identical in a room of 3 and of 50 with Report and spoilers, grow by 0 when 10 messages arrive, and arrowing to a message then Tab reaches Show and Report', async () => {
  await server.seed(ROOM(8), 'nao', 'Small room 1')
  await server.seed(ROOM(8), 'aki', 'Small spoiler', true)
  await server.seed(ROOM(8), 'rei', 'Small room 3')

  for (let i = 1; i <= 50; i++)
    await server.seed(ROOM(9), i % 2 === 0 ? 'aki' : 'nao', `Big room ${i}`, i % 10 === 0)

  const walkToComposer = async () => {
    await poster.evaluate(`document.querySelector('dialog[open] .ab-close').focus(); true`)
    const stops = [await poster.evaluate<string>(FOCUS_NAME)]
    while (stops.length < 25 && stops.at(-1) !== 'Message') {
      await poster.press('Tab')
      stops.push(await poster.evaluate<string>(FOCUS_NAME))
    }
    return stops.map((s) => s.replace(/Episode \d+/, 'Episode N'))
  }

  await signedIn(8, 'ren', DESKTOP)
  const stops3 = await walkToComposer()
  assert.deepEqual(stops3.slice(-2), ['Messages in Episode N', 'Message'])

  // Switch to Ep 9 (50 messages with spoilers + Report on every message), waiting for join LIVE
  // as well as all 50 messages before seeding live arrivals.
  await press(poster, 'Episode 9')
  assert.ok(
    await poster.waitFor(
      `document.querySelector('.ab-chat-scene[data-room="anime:154587:ep:9"] .ab-chat-room[data-live]') !== null && document.querySelectorAll('.ab-chat-msg').length === 50`,
      10_000,
    ),
    'Ep 9 never went live with 50 messages',
  )
  const stops50 = await walkToComposer()
  assert.deepEqual(stops50, stops3, 'room of 50 added Tab stops compared to room of 3')

  // 10 more live messages arrive (including a spoiler): Tab stops still do not grow.
  for (let i = 51; i <= 60; i++) await server.seed(ROOM(9), 'nao', `Live arrival ${i}`, i === 60)
  assert.ok(
    await poster.waitFor(`document.querySelectorAll('.ab-chat-msg').length === 60`, 5000),
    '10 live arrivals never showed',
  )
  const stops60 = await walkToComposer()
  assert.deepEqual(stops60, stops3, '10 new live arrivals added Tab stops')

  // Arrow to the newest message (id 60, a spoiler from nao), then Tab reaches Show, Report,
  // composer Message, Spoiler, Post, Sign out.
  await poster.evaluate(`document.querySelector('.ab-chat-list').focus(); true`)
  await poster.press('End')
  const seq: string[] = []
  for (let i = 0; i < 6; i++) {
    await poster.press('Tab')
    seq.push(await poster.evaluate<string>(FOCUS_NAME))
  }
  assert.deepEqual(seq, [
    'Spoiler. Tap to show',
    'Report nao’s message',
    'Message',
    'Spoiler',
    'Post',
    'Sign out',
  ])
})

test('responsive Spoiler toggle fits desktop, portrait 390 and 320 (Safari cols=40), portrait keyboard-up, landscape keyboard-up, and forced-colors', async () => {
  await server.seed(ROOM(10), 'nao', 'Layout check message.')
  await server.seed(ROOM(10), 'aki', 'Layout spoiler check.', true)

  // Desktop 1440: Spoiler inline beside Post.
  await signedIn(10, 'hana', DESKTOP)
  const desk = await poster.evaluate<{
    sameRow: boolean
    w: number
    h: number
    inside: boolean
  }>(`(() => {
    const f = document.querySelector('.ab-chat-foot').getBoundingClientRect()
    const s = ${SPOILER_BTN}.getBoundingClientRect()
    const p = ${POST}.getBoundingClientRect()
    return {
      sameRow: Math.abs(s.top - p.top) < 4,
      w: s.width,
      h: s.height,
      inside: s.left >= f.left - 0.5 && s.right <= f.right + 0.5,
    }
  })()`)
  assert.ok(desk.sameRow && desk.w >= 43.5 && desk.h >= 43.5 && desk.inside, JSON.stringify(desk))

  // Portrait 390 and 320 at rest (even with Safari cols=40 and a 20-char handle): Spoiler up in
  // the foot bar above the composer, >= 44px tall, not overlapping Sign out or the composer, and
  // textarea + Post inside foot.
  for (const [user, width] of [
    ['twenty_char_handle_1', 390],
    ['twenty_char_handle_2', 320],
  ] as const) {
    await signedIn(10, user, { ...PHONE, width })
    await poster.evaluate(`${BOX}.cols = 40; true`)
    const port = await poster.evaluate<{
      aboveBox: boolean
      noOverlapOut: boolean
      w: number
      h: number
      boxWidth: number
      boxBeforePost: boolean
      boxIn: boolean
      postIn: boolean
      spIn: boolean
    }>(`(() => {
      const f = document.querySelector('.ab-chat-foot').getBoundingClientRect()
      const b = ${BOX}.getBoundingClientRect()
      const p = ${POST}.getBoundingClientRect()
      const s = ${SPOILER_BTN}.getBoundingClientRect()
      const o = document.querySelector('.ab-chat-out').getBoundingClientRect()
      return {
        aboveBox: s.top < b.top,
        noOverlapOut: s.right <= o.left + 1,
        w: s.width,
        h: s.height,
        boxWidth: b.width,
        boxBeforePost: b.right <= p.left + 1,
        boxIn: b.left >= f.left - 0.5 && b.right <= f.right + 0.5,
        postIn: p.left >= f.left - 0.5 && p.right <= f.right + 0.5,
        spIn: s.left >= f.left - 0.5 && s.right <= f.right + 0.5,
      }
    })()`)
    assert.deepEqual(
      {
        aboveBox: port.aboveBox,
        noOverlapOut: port.noOverlapOut,
        size: port.w >= 43.5 && port.h >= 43.5,
        boxWide: port.boxWidth >= 140,
        boxBeforePost: port.boxBeforePost,
        boxIn: port.boxIn,
        postIn: port.postIn,
        spIn: port.spIn,
      },
      {
        aboveBox: true,
        noOverlapOut: true,
        size: true,
        boxWide: true,
        boxBeforePost: true,
        boxIn: true,
        postIn: true,
        spIn: true,
      },
      `${width}px portrait: ${JSON.stringify(port)}`,
    )
  }

  // Portrait 390x508, narrow portrait 320x508 (with 455-char count shown!), and landscape 667x224
  // keyboard-up: textarea, Spoiler, and Post all fit inside foot with >= 44px targets, no overlap,
  // and mouse-tapping Spoiler flips aria-pressed while keeping focus in textarea (WebKit 229895).
  await poster.evaluate(`${BOX}.focus(); true`)
  await poster.send('Input.insertText', { text: 'a'.repeat(455) })
  for (const [label, size] of [
    ['portrait 390 keyboard', { width: 390, height: 508 }],
    ['portrait 320 keyboard + count', { width: 320, height: 508 }],
    ['landscape 667 keyboard', { width: 667, height: 224 }],
  ] as const) {
    await poster.send('Emulation.setDeviceMetricsOverride', {
      width: size.width,
      height: size.height,
      deviceScaleFactor: 2,
      mobile: true,
    })
    await poster.evaluate(`${BOX}.focus(); true`)
    await poster.evaluate(
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
    )
    const kb = await poster.evaluate<{
      sameRow: boolean
      clearOfRoom: boolean
      spW: number
      spH: number
      postW: number
      postH: number
      boxW: number
      hasCount: boolean
      countInOrder: boolean
      allInside: boolean
      noOverlap: boolean
    }>(`(() => {
      const f = document.querySelector('.ab-chat-foot').getBoundingClientRect()
      const room = document.querySelector('.ab-chat-room').getBoundingClientRect()
      const b = ${BOX}.getBoundingClientRect()
      const c = document.querySelector('#ab-chat-count')?.getBoundingClientRect()
      const s = ${SPOILER_BTN}.getBoundingClientRect()
      const p = ${POST}.getBoundingClientRect()
      return {
        sameRow: Math.abs(s.top - p.top) < 4,
        clearOfRoom: s.top >= room.bottom - 1,
        spW: s.width,
        spH: s.height,
        postW: p.width,
        postH: p.height,
        boxW: b.width,
        hasCount: Boolean(c && c.width > 0),
        countInOrder: Boolean(
          c &&
            c.left >= f.left - 0.5 &&
            c.right <= f.right + 0.5 &&
            b.right <= c.left + 1 &&
            c.right <= s.left + 1,
        ),
        allInside:
          b.left >= f.left - 0.5 &&
          b.right <= f.right + 0.5 &&
          s.left >= f.left - 0.5 &&
          s.right <= f.right + 0.5 &&
          p.left >= f.left - 0.5 &&
          p.right <= f.right + 0.5,
        noOverlap: b.right <= s.left + 1 && s.right <= p.left + 1,
      }
    })()`)
    assert.ok(
      kb.sameRow &&
        kb.clearOfRoom &&
        kb.spW >= 43.5 &&
        kb.spH >= 43.5 &&
        kb.postW >= 43.5 &&
        kb.postH >= 43.5 &&
        kb.boxW >= 50 &&
        kb.hasCount &&
        kb.countInOrder &&
        kb.allInside &&
        kb.noOverlap,
      `${label}: ${JSON.stringify(kb)}`,
    )
    // Mouse tap on Spoiler MUST flip aria-pressed AND keep focus in textarea (WebKit 229895).
    const beforePressed = await poster.evaluate<string>(
      `${SPOILER_BTN}.getAttribute('aria-pressed')`,
    )
    const pt = await poster.evaluate<{ x: number; y: number }>(
      `(() => { const r = ${SPOILER_BTN}.getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 } })()`,
    )
    for (const type of ['mousePressed', 'mouseReleased'])
      await poster.send('Input.dispatchMouseEvent', { type, ...pt, button: 'left', clickCount: 1 })
    const afterTap = await poster.evaluate<{ pressed: string; inBox: boolean }>(
      `({ pressed: ${SPOILER_BTN}.getAttribute('aria-pressed'), inBox: document.activeElement === ${BOX} })`,
    )
    assert.equal(
      afterTap.pressed,
      beforePressed === 'true' ? 'false' : 'true',
      `${label}: mouse tap on Spoiler did not toggle aria-pressed`,
    )
    assert.equal(afterTap.inBox, true, `${label}: tapping Spoiler stole focus from textarea`)
  }

  // Short narrow card (<= 459px x <= 240px): both textarea focus (#ab-chat-say:focus 48px vs 44px)
  // and Spoiler button focus (:focus-within) keep Spoiler inline at 44px matching Post.
  await poster.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 224,
    deviceScaleFactor: 2,
    mobile: true,
  })
  for (const [subLabel, focusTarget] of [
    ['textarea focus', BOX],
    ['Spoiler focus-within', SPOILER_BTN],
  ] as const) {
    await poster.evaluate(`${focusTarget}.focus(); true`)
    await poster.evaluate(
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
    )
    const shortNarrow = await poster.evaluate<{
      sameRow: boolean
      sameHeight: boolean
      spH: number
    }>(`(() => {
      const s = ${SPOILER_BTN}.getBoundingClientRect()
      const p = ${POST}.getBoundingClientRect()
      return {
        sameRow: Math.abs(s.top - p.top) < 2,
        sameHeight: Math.abs(s.height - p.height) < 2,
        spH: s.height,
      }
    })()`)
    assert.ok(
      shortNarrow.sameRow &&
        shortNarrow.sameHeight &&
        shortNarrow.spH >= 43.5 &&
        shortNarrow.spH <= 46,
      `390x224 ${subLabel}: ${JSON.stringify(shortNarrow)}`,
    )
  }

  // Forced colors (pointer moved off button so :hover cannot mask border; checked across portrait
  // keyboard-up, landscape keyboard-up, and portrait rest, with pressed vs unpressed contrast).
  await poster.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 })
  await poster.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'forced-colors', value: 'active' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  })
  try {
    for (const [label, size, mode] of [
      ['portrait keyboard forced-colors', { width: 390, height: 508 }, 'focus'],
      ['landscape keyboard forced-colors', { width: 667, height: 224 }, 'focus'],
      ['portrait rest forced-colors', { width: 390, height: 844 }, 'blur'],
    ] as const) {
      await poster.send('Emulation.setDeviceMetricsOverride', {
        width: size.width,
        height: size.height,
        deviceScaleFactor: 2,
        mobile: true,
      })
      if (mode === 'blur') await poster.evaluate(`document.activeElement.blur(); true`)
      else await poster.evaluate(`${BOX}.focus(); true`)
      // Measure unpressed border first, then toggle pressed and verify Highlight border + underline.
      if ((await poster.evaluate(`${SPOILER_BTN}.getAttribute('aria-pressed')`)) === 'true')
        await poster.evaluate(`${SPOILER_BTN}.click(); true`)
      await poster.evaluate(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
      )
      const unpressedBorder = await poster.evaluate<string>(
        `getComputedStyle(${mode === 'blur' ? "document.querySelector('.ab-chat-spoiler-chip')" : SPOILER_BTN}).borderTopColor`,
      )
      await poster.evaluate(`${SPOILER_BTN}.click(); true`)
      await poster.evaluate(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
      )
      const fc = await poster.evaluate<{
        coverBorder: string
        toggleDeco: string
        borderColor: string
        highlight: string
        chipBg: string
      }>(`(() => {
        const probe = document.createElement('i')
        probe.style.forcedColorAdjust = 'none'
        probe.style.color = 'Highlight'
        document.body.append(probe)
        const highlight = getComputedStyle(probe).color
        probe.remove()
        const chip = document.querySelector('.ab-chat-spoiler-chip')
        const target = ${mode === 'blur'} ? chip : ${SPOILER_BTN}
        return {
          coverBorder: getComputedStyle(document.querySelector('.ab-chat-cover')).borderTopWidth,
          toggleDeco: getComputedStyle(${SPOILER_BTN}).textDecorationLine,
          borderColor: getComputedStyle(target).borderTopColor,
          highlight,
          chipBg: getComputedStyle(chip).backgroundColor,
        }
      })()`)
      assert.notEqual(fc.coverBorder, '0px', `${label}: spoiler cover lost border in forced-colors`)
      assert.ok(
        fc.toggleDeco.includes('underline'),
        `${label}: pressed toggle not underlined in forced-colors: ${fc.toggleDeco}`,
      )
      assert.equal(
        fc.borderColor,
        fc.highlight,
        `${label}: pressed toggle border did not match Highlight in forced-colors`,
      )
      assert.notEqual(
        fc.borderColor,
        unpressedBorder,
        `${label}: pressed toggle border matched unpressed border in forced-colors`,
      )
      if (mode === 'focus') {
        assert.match(
          fc.chipBg,
          /^rgba\([^,]+,\s*[^,]+,\s*[^,]+,\s*0\)$/,
          `${label}: pressed inline chip painted an opaque background in forced-colors: ${fc.chipBg}`,
        )
      }
    }
  } finally {
    await poster.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'forced-colors', value: 'none' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    })
  }
})

test('the file’s chat server refused nothing for its limits', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
