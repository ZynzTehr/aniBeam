// The chat card on a phone (the user's pick of 2026-12-08, after the phone-chat mockup): the page
// behind held still while chat shows, as an iPhone scrolls the page as a text box takes focus. The
// page's chat is the file's own chat server (see chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { Browser, type Answer } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { copyIn } from './recordings.ts'

let server: ChatServer
let browser: Browser
// Cowboy Bebop as One Piece is: airing, 1,180 out, so its strip is long, with JUMP and hundreds.
const BEBOP: Media = copyIn('list-12', 1)!
const LONG = {
  status: 'RELEASING',
  episodes: null,
  nextAiringEpisode: { episode: 1181, airingAt: 2e9 },
}
const ROOM = 'anime:1:ep:1178'
const FRIEREN_ROOM = 'anime:154587:ep:5'
before(async () => {
  server = await ChatServer.start()
  // Four short messages from four people, each a panel of one line with its tag.
  for (const [handle, body] of [
    ['mika', 'That fight at the end, I screamed.'],
    ['nao', 'The music in this one is so good.'],
    ['riku', 'Rewatching the last scene again.'],
    ['yuna', 'Same! Can’t wait for 1179.'],
  ])
    await server.seed(ROOM, handle, body)
  for (const handle of ['nao', 'kaito', 'riku']) await server.seed(FRIEREN_ROOM, handle, 'Hi')
  browser = await Browser.open()
  await server.use(browser)
  await browser.rewriteAniList(({ request }: Answer) =>
    request.query === QUERIES.title && request.variables.id === BEBOP.id
      ? { status: 200, body: { data: { Media: { ...BEBOP, ...LONG } } } }
      : null,
  )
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

const PHONE = { width: 390, height: 844, phone: true }
const SCENE = `document.querySelector('dialog.ab-card[open] .ab-chat-scene')`
const SHEET = `document.querySelector('dialog.ab-chat-signin')`
const BOX = `document.querySelector('#ab-chat-say')`
// Two frames, so that what a key press or a resize started has been drawn.
const FRAMES = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`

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

/** Types `text` into the sign-in sheet's box, in place of what is there. */
async function typeInSheet(text: string) {
  const box = `${SHEET}.querySelector('input')`
  await browser.evaluate(`(() => { ${box}.focus(); ${box}.select(); return true })()`)
  await browser.press('Backspace')
  for (const character of text) await browser.send('Input.insertText', { text: character })
}

/**
 * Signs in where the scene shows, with the dev sign-in as `name`, which is also the handle picked,
 * and waits for the composer, the room live.
 */
async function signIn(name: string) {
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
  assert.ok(
    await browser.waitFor(
      `!${SHEET} && ${BOX} && document.querySelector('.ab-chat-room[data-live]')`,
      10_000,
    ),
    'the composer never showed, signed in and live',
  )
}

test('the page behind the chat holds still: as the card opens and chat shows, through the composer’s focus and blur as an iPhone scrolls the page for a text box, and back where it was after Close, after Details, and after Back', async () => {
  await browser.forget()
  await browser.load({ ...PHONE, reduceMotion: true })
  assert.ok(await browser.titlesShown(), 'no titles showed')
  await browser.search('frieren')
  const link = `document.querySelector('.ab-results a[href="/anime/154587"]')`
  assert.ok(await browser.waitFor(link, 10_000), 'no result for Frieren')
  await browser.evaluate(`scrollTo({ top: 1200, behavior: 'instant' }); true`)
  await browser.evaluate(FRAMES)
  // Where the page is: how far it is scrolled, and where its main part's top shows on the screen.
  const PLACE = `({ y: scrollY, main: Math.round(document.querySelector('main').getBoundingClientRect().top), header: document.querySelector('.ab-top').hasAttribute('data-hide') })`
  const MAIN = `Math.round(document.querySelector('main').getBoundingClientRect().top)`
  const start = await browser.evaluate<{ y: number; main: number; header: boolean }>(PLACE)
  assert.equal(start.y, 1200, 'the page didn’t scroll to 1200')
  // As an iPhone does while a text box takes focus, even with the page's overflow hidden: it
  // scrolls the page, by its own reckoning.
  const IPHONE_SCROLL = `(() => { scrollBy({ top: 400, behavior: 'instant' }); document.scrollingElement.scrollTop += 200; return true })()`
  /** Opens Frieren's card from its result, and its chat, in the picker or a room. */
  const openChat = async () => {
    await browser.evaluate(`${link}.click(); true`)
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
    await press('Chat about it')
    assert.ok(await browser.waitFor(SCENE, 10_000), 'Chat about it opened no scene')
    await browser.evaluate(FRAMES)
  }
  const gone = async (how: string) => {
    assert.ok(
      await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000),
      `${how} left the card open`,
    )
    await browser.evaluate(FRAMES)
    await browser.evaluate(FRAMES)
  }

  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  await openChat()
  seen.opened = await browser.evaluate(MAIN)
  want.opened = start.main
  await browser.evaluate(`document.querySelector('.ab-chat-tile[data-at="5"]').click(); true`)
  assert.ok(
    await browser.waitFor(
      `${SCENE}?.dataset.room === '${FRIEREN_ROOM}' && document.querySelector('.ab-chat-room[data-live]')`,
      10_000,
    ),
    'episode 5 never went live',
  )
  await signIn('sora')
  for (let i = 1; i <= 3; i++) {
    await browser.evaluate(`${BOX}.focus(); true`)
    await browser.evaluate(IPHONE_SCROLL)
    await browser.evaluate(FRAMES)
    seen[`focus ${i}`] = await browser.evaluate(MAIN)
    want[`focus ${i}`] = start.main
    await browser.evaluate(`document.activeElement.blur(); true`)
    await browser.evaluate(IPHONE_SCROLL)
    await browser.evaluate(FRAMES)
    seen[`blur ${i}`] = await browser.evaluate(MAIN)
    want[`blur ${i}`] = start.main
  }
  await browser.evaluate(`document.querySelector('dialog.ab-card[open] .ab-close').click(); true`)
  await gone('Close')
  seen['after Close'] = await browser.evaluate(PLACE)
  want['after Close'] = start

  // Details: the card stays, its details back, and the page where it was beneath it.
  await openChat()
  await browser.evaluate(IPHONE_SCROLL)
  await browser.evaluate(`document.querySelector('.ab-chat-bar > .ab-chat-chip').focus(); true`)
  await browser.press('Enter')
  await browser.evaluate(FRAMES)
  seen['after Details'] = await browser.evaluate(`${PLACE}.y`)
  want['after Details'] = start.y
  await browser.evaluate(`document.querySelector('dialog.ab-card[open] .ab-close').click(); true`)
  await gone('Close after Details')
  seen['after Details and Close'] = await browser.evaluate(PLACE)
  want['after Details and Close'] = start

  // Back, as the browser's button: the card goes, and the page is where it was.
  await openChat()
  await browser.evaluate(IPHONE_SCROLL)
  await browser.evaluate(`history.back(); true`)
  await gone('Back')
  seen['after Back'] = await browser.evaluate(PLACE)
  want['after Back'] = start
  assert.deepEqual(seen, want)
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
