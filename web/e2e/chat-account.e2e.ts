// A sign-in's life in the chat scene (the Phase 7 plan's PR 4, item 4; fixed choices 16 and 17):
// Sign out connects the socket again with no token, so nothing more goes as the user, and the
// composer goes, and so does a sign-out in another tab of the browser; a socket the server ends connects again still signed in, and posts; and while
// Reconnecting shows, the composer waits, its text kept (spec section 3I), and posts once the
// socket is back. Each check signs in with the dev sign-in as a name of its own; none with Google.
// The page's chat is the file's own chat server (see chatServer.ts). Frieren's card is recorded
// (title-154587.json).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser, poll } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
let browser: Browser
// The page's WebSockets to the chat server, from the browser's start: each made, each closed, and
// the first Socket.IO packet each sent to connect (40, then what the session's auth sent).
const made: string[] = []
const closed = new Set<string>()
const connects = new Map<string, string>()
before(async () => {
  server = await ChatServer.start()
  await server.seed(ROOM, 'nao', 'Who else cried?')
  browser = await Browser.open()
  const host = new URL(server.address).host
  browser.onEvent('Network.webSocketCreated', ({ requestId, url }) => {
    if (new URL(url).host === host) made.push(requestId)
  })
  browser.onEvent('Network.webSocketClosed', ({ requestId }) => closed.add(requestId))
  browser.onEvent('Network.webSocketFrameSent', ({ requestId, response }) => {
    const text: string = response.payloadData
    if (made.includes(requestId) && text.startsWith('40') && !connects.has(requestId))
      connects.set(requestId, text)
  })
  await browser.send('Network.enable')
  await server.use(browser)
})
after(async () => {
  try {
    await browser?.close()
  } finally {
    await server?.stop()
  }
})

// Each check fails on an uncaught exception, or a console error or warning, from the page while it
// ran (see Browser.problems).
let problemsBefore = 0
beforeEach(() => {
  problemsBefore = browser.problems.length
})
afterEach(() => {
  assert.deepEqual(browser.problems.slice(problemsBefore), [], 'the page reported problems')
})

const ROOM = 'anime:154587:ep:5'
const DESKTOP = { width: 1440, height: 900 }
const SHEET = `document.querySelector('dialog.ab-chat-signin')`
const BOX = `document.querySelector('#ab-chat-say')`
const POST = `[...document.querySelectorAll('.ab-chat-composer button')].find((button) => button.textContent === 'Post')`
const SAID = `document.querySelector('.ab-chat-said')`
const WHO = `document.querySelector('.ab-chat-who')?.textContent`
const LINE = `document.querySelector('.ab-chat-link p')?.textContent`
const LIVE = `document.querySelector('.ab-chat-room[data-live]') !== null`
// The room's messages as the page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
/** How many times the room shows `body`. */
const shown = (body: string) =>
  browser.evaluate<number>(`${BODIES}.filter((text) => text === ${JSON.stringify(body)}).length`)

/** Loads Frieren's episode 5 afresh, and waits until it is live, its messages in. */
async function room() {
  await browser.forget()
  await browser.load({
    ...DESKTOP,
    reduceMotion: true,
    url: new URL(`/anime/154587?ep=5`, BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(`${LIVE} && document.querySelector('.ab-chat-msg')`, 10_000),
    'the room never went live with its messages',
  )
}

/** Puts focus on the button named `name` in `within`, and presses Enter. */
async function press(name: string, within = 'dialog.ab-card[open]') {
  const found = await browser.evaluate<boolean>(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((button) => button.textContent.trim() === ${JSON.stringify(name)})
    button?.focus()
    return Boolean(button)
  })()`)
  assert.ok(found, `no ${name} button`)
  await browser.press('Enter')
}

/** Types `text` where focus is, a character at a time, as a keyboard does. */
async function typeHere(text: string) {
  for (const character of text) await browser.send('Input.insertText', { text: character })
}

/** Types `text` into the sheet's box, in place of what is there. */
async function typeInSheet(text: string) {
  const box = `${SHEET}.querySelector('input')`
  await browser.evaluate(`(() => { ${box}.focus(); ${box}.select(); return true })()`)
  await browser.press('Backspace')
  await typeHere(text)
}

/**
 * Opens the room afresh, signs in with the dev sign-in as `name`, and picks `name` as the handle;
 * waits until the guest socket is replaced by one carrying a token, the composer shows, and the
 * room is live on that signed-in socket, then puts focus in the composer.
 */
async function signedIn(name: string) {
  const from = made.length
  await room()
  await press('Sign in to post')
  assert.ok(
    await browser.waitFor(
      `[...${SHEET}?.querySelectorAll('button') ?? []].some((button) => button.textContent === 'Continue with Google' && !button.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'Continue never became ready',
  )
  await typeInSheet(name)
  await press('Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(
    await browser.waitFor(
      `${SHEET}?.querySelector('h3')?.textContent === 'Pick your handle'`,
      5000,
    ),
    'no handle picker',
  )
  await typeInSheet(name)
  await browser.press('Enter')
  // Wait for session.renew() to close the guest socket and open the signed-in socket with a token
  // before checking LIVE; otherwise LIVE can match the old guest socket right before renew() drops
  // it, leaving 0 sockets on the server when the test calls server.drop().
  assert.ok(
    await poll(
      async () => JSON.stringify(openSockets(from)) === JSON.stringify([{ token: true }]),
      10_000,
    ),
    `the signed-in socket never replaced the guest socket: ${JSON.stringify(openSockets(from))}`,
  )
  assert.ok(
    await browser.waitFor(
      `!${SHEET} && ${WHO} === 'Signed in as ${name}' && ${BOX} && ${LIVE}`,
      10_000,
    ),
    'the composer never showed, signed in and live',
  )
  await browser.evaluate(`${BOX}.focus(); true`)
}

/** Posts what is in the box with Enter, and waits for the answer: the box empty, or a line. */
async function enter() {
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(
      `${SAID}.textContent !== 'Sending…' && (${BOX}.value === '' || ${SAID}.textContent !== '')`,
      10_000,
    ),
    'the send was never answered',
  )
}

/**
 * The page's WebSockets to the chat server made since `from` were, still open, each with whether
 * it connected with a token.
 */
const openSockets = (from: number) =>
  made
    .slice(from)
    .filter((id) => !closed.has(id))
    .map((id) => ({ token: connects.get(id)?.includes('"token"') ?? null }))

/**
 * Takes the page offline, as a network gone would, so that the socket can't connect again, or
 * brings it back. Chrome's offline holds back WebSockets as it does requests.
 */
const offline = (off: boolean) =>
  browser.send('Network.emulateNetworkConditions', {
    offline: off,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })

test('Sign out connects the socket again with no token, the composer goes, and focus goes to Sign in to post', async () => {
  const from = made.length
  await signedIn('rin')
  assert.deepEqual(
    openSockets(from),
    [{ token: true }],
    `the signed-in socket sent no token: ${JSON.stringify(openSockets(from))}`,
  )
  const signedInSockets = made.slice(from).filter((id) => connects.get(id)?.includes('"token"'))
  assert.equal(
    await browser.evaluate(`localStorage.getItem('anibeam:chat:signed-in')`),
    '1',
    'chat never noted the sign-in',
  )
  // What the dev sign-in tells the browser's other tabs, as Firebase signs out every tab.
  await browser.evaluate(
    `window.abTabs = []; new BroadcastChannel('anibeam:dev-sign-in').onmessage = ({ data }) => abTabs.push(data); true`,
  )
  await press('Sign out')
  assert.ok(
    await browser.waitFor(
      `${WHO} === 'You’re reading as a guest.' && !${BOX} && document.activeElement?.textContent === 'Sign in to post'`,
      5000,
    ),
    `after Sign out the foot says ${JSON.stringify(await browser.evaluate(WHO))}, focus on ${JSON.stringify(await browser.evaluate('document.activeElement?.textContent'))}`,
  )
  // Every socket that sent the token has closed, and the one open now sent none.
  assert.ok(
    await poll(
      async () =>
        signedInSockets.every((id) => closed.has(id)) &&
        JSON.stringify(openSockets(from)) === JSON.stringify([{ token: false }]),
      5000,
    ),
    `after Sign out: ${JSON.stringify({ open: openSockets(from), signedInStillOpen: signedInSockets.filter((id) => !closed.has(id)).length })}`,
  )
  assert.ok(await browser.waitFor(LIVE, 5000), 'the room never went live again, signed out')
  assert.ok(
    await browser.waitFor(`abTabs.includes('rin')`, 5000),
    'the other tabs were never told rin signed out',
  )
  assert.equal(
    await browser.evaluate(`document.querySelector('.ab-chat-out')`),
    null,
    'Sign out still shows',
  )
  assert.equal(
    await browser.evaluate(`localStorage.getItem('anibeam:chat:signed-in')`),
    null,
    'chat still notes a sign-in',
  )
  // Still reading: a message from someone else comes.
  await server.seed(ROOM, 'aki', 'After rin signed out.')
  assert.ok(
    await browser.waitFor(`${BODIES}.includes('After rin signed out.')`, 5000),
    'the room stopped reading',
  )
})

test('signed out in another tab of this browser, the socket connects again with no token, the composer goes, and focus in it goes to Sign in to post', async () => {
  const from = made.length
  await signedIn('sou')
  assert.deepEqual(
    openSockets(from),
    [{ token: true }],
    `the signed-in socket sent no token: ${JSON.stringify(openSockets(from))}`,
  )
  const signedInSockets = made.slice(from).filter((id) => connects.get(id)?.includes('"token"'))
  // Another tab signs sou out: the dev sign-in tells this one, as Firebase tells every tab of the
  // browser. Focus is in the composer.
  await browser.evaluate(`new BroadcastChannel('anibeam:dev-sign-in').postMessage('sou'); true`)
  assert.ok(
    await browser.waitFor(
      `${WHO} === 'You’re reading as a guest.' && !${BOX} && document.activeElement?.textContent === 'Sign in to post'`,
      5000,
    ),
    `signed out in another tab, the foot says ${JSON.stringify(await browser.evaluate(WHO))}, focus on ${JSON.stringify(await browser.evaluate('document.activeElement?.textContent'))}`,
  )
  assert.ok(
    await poll(
      async () =>
        signedInSockets.every((id) => closed.has(id)) &&
        JSON.stringify(openSockets(from)) === JSON.stringify([{ token: false }]),
      5000,
    ),
    `signed out in another tab: ${JSON.stringify({ open: openSockets(from), signedInStillOpen: signedInSockets.filter((id) => !closed.has(id)).length })}`,
  )
  assert.ok(await browser.waitFor(LIVE, 5000), 'the room never went live again, signed out')
  assert.equal(
    await browser.evaluate(`localStorage.getItem('anibeam:chat:signed-in')`),
    null,
    'chat still notes a sign-in',
  )
})

test('a socket the server ends while signed in connects again still signed in, and posts', async () => {
  const from = made.length
  await signedIn('kei')
  const before = made.slice(from).filter((id) => !closed.has(id))
  assert.equal(
    before.length,
    1,
    `expected 1 open socket before drop: ${JSON.stringify(openSockets(from))}`,
  )
  assert.ok((await server.drop('server')) >= 1, 'no socket to drop')
  // session.ts reconnects with 0 ms delay on io server disconnect, so data-live can return before
  // waitFor() polls !(LIVE); check that the ended socket closed and a new signed-in one replaced it.
  assert.ok(
    await poll(
      async () =>
        before.every((id) => closed.has(id)) &&
        JSON.stringify(openSockets(from)) === JSON.stringify([{ token: true }]),
      5000,
    ),
    `the room never replaced its ended socket signed in: ${JSON.stringify(openSockets(from))}`,
  )
  assert.ok(await browser.waitFor(LIVE, 5000), 'it never joined again')
  assert.equal(await browser.evaluate(WHO), 'Signed in as kei')
  await browser.evaluate(`${BOX}.focus(); true`)
  await typeHere('Still kei after the server ended it.')
  await enter()
  assert.deepEqual(
    await browser.evaluate(`[${BOX}.value, ${SAID}.textContent]`),
    ['', ''],
    'it didn’t post',
  )
  assert.equal(await shown('Still kei after the server ended it.'), 1)
})

test('while Reconnecting shows, the text box and Post wait, the text kept; once back, both work and a send goes through', async () => {
  await signedIn('ume')
  await typeHere('half a tho')
  // A mark on this page, which a reload would take away.
  await browser.evaluate(`window.abSamePage = true`)
  // Drop before going offline: ChatServer listens on 127.0.0.1, where engine.io-client's window
  // offline listener closes the open socket right away, so going offline first raced server.drop().
  assert.ok((await server.drop('transport')) >= 1, 'no socket to drop')
  await offline(true)
  try {
    assert.ok(
      await browser.waitFor(`${LINE} === 'Reconnecting…'`, 5000),
      `the line says ${JSON.stringify(await browser.evaluate(LINE))}`,
    )
    assert.deepEqual(
      await browser.evaluate(`({
        box: ${BOX}.getAttribute('aria-disabled'),
        readOnly: ${BOX}.readOnly,
        post: ${POST}.getAttribute('aria-disabled'),
        focused: document.activeElement === ${BOX},
      })`),
      { box: 'true', readOnly: true, post: 'true', focused: true },
      'the composer didn’t wait while Reconnecting showed',
    )
    // Typing and Enter do nothing meanwhile.
    await typeHere('ught')
    await browser.press('Enter')
    assert.deepEqual(await browser.evaluate(`[${BOX}.value, ${SAID}.textContent]`), [
      'half a tho',
      '',
    ])
  } finally {
    await offline(false)
  }
  // socket.io-client tries again by itself, at most 5 s apart.
  assert.ok(await browser.waitFor(`${LIVE} && ${LINE} === ''`, 15_000), 'it never connected again')
  assert.equal(await browser.evaluate('window.abSamePage'), true, 'the page reloaded')
  assert.deepEqual(
    await browser.evaluate(`({
      box: ${BOX}.getAttribute('aria-disabled'),
      readOnly: ${BOX}.readOnly,
      post: ${POST}.getAttribute('aria-disabled'),
      text: ${BOX}.value,
    })`),
    { box: null, readOnly: false, post: null, text: 'half a tho' },
    'the composer still waits',
  )
  await browser.evaluate(`${BOX}.focus(); true`)
  await typeHere('ught')
  await enter()
  assert.deepEqual(await browser.evaluate(`[${BOX}.value, ${SAID}.textContent]`), ['', ''])
  assert.equal(await shown('half a thought'), 1)
})

test('banned through the dev route, a send from a tab signed in before is refused in words, the text kept; signed in afresh, the composer’s place says the account can’t post', async () => {
  const BANNED = 'This account can’t post. You can still read.'
  await signedIn('ren')
  assert.equal(await server.ban('ren'), 1)
  // The tab signed in before the ban still has its composer: its send is refused banned.
  await typeHere('Can I still post?')
  await enter()
  assert.deepEqual(await browser.evaluate(`[${BOX}.value, ${SAID}.textContent]`), [
    'Can I still post?',
    BANNED,
  ])
  assert.equal(await shown('Can I still post?'), 0, 'a banned account posted')
  // Chat opened afresh and signed in again: GET /me says banned, and the line takes the composer's
  // place; the handle and Sign out stay.
  await room()
  await press('Sign in to post')
  assert.ok(
    await browser.waitFor(
      `[...${SHEET}?.querySelectorAll('button') ?? []].some((button) => button.textContent === 'Continue with Google' && !button.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'Continue never became ready',
  )
  await typeInSheet('ren')
  await press('Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(
    await browser.waitFor(`!${SHEET} && ${WHO} === 'Signed in as ren'`, 10_000),
    'the sheet never closed signed in',
  )
  assert.deepEqual(
    await browser.evaluate(`({
      banned: document.querySelector('.ab-chat-foot .ab-chat-banned')?.textContent ?? null,
      box: ${BOX} !== null,
      signOut: document.querySelector('.ab-chat-out')?.textContent ?? null,
    })`),
    { banned: BANNED, box: false, signOut: 'Sign out' },
  )
})

test('the file’s chat server refused nothing for its limits', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
