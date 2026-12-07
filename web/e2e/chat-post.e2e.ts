// Posting (the Phase 7 plan's PR 4, item 3, fixed choice 20 and D18), and the phase's "done when":
// two Chromes on Frieren's episode 5, one signed in with the dev sign-in and one signed out; the
// signed-in one posts, the signed-out one reads it within a second, and the sender sees it once.
// Then the composer's own rules: Shift and Enter make a line, a 6th message within 10 s waits and
// Post comes back, 500 emoji send and 501 are stopped before sending, and a blocked word keeps the
// text. No check signs in with Google. The pages' chat is the file's own chat server (see
// chatServer.ts); each check signs in as a name of its own, as the limit of 5 messages in 10 s
// counts per user.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
// The Chrome that posts, signed in, and the one that reads, signed out.
let poster: Browser
let reader: Browser
before(async () => {
  server = await ChatServer.start()
  await server.seed(ROOM, 'nao', 'Who else cried?')
  // One after the other: Chromes started at the same moment, beside other files' own, have failed
  // to start here.
  poster = await Browser.open()
  reader = await Browser.open()
  await Promise.all([server.use(poster), server.use(reader)])
})
after(async () => {
  try {
    await Promise.all([poster?.close(), reader?.close()])
  } finally {
    await server?.stop()
  }
})

// Each check fails on an uncaught exception, or a console error or warning, from either page while
// it ran (see Browser.problems).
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

const ROOM = 'anime:154587:ep:5'
const DESKTOP = { width: 1440, height: 900 }
const SHEET = `document.querySelector('dialog.ab-chat-signin')`
const BOX = `document.querySelector('#ab-chat-say')`
const POST = `[...document.querySelectorAll('.ab-chat-composer button')].find((button) => button.textContent === 'Post')`
const SAID = `document.querySelector('.ab-chat-said')`
// The room's messages as a page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
/** How many times `body` shows in the room. */
const shown = (browser: Browser, body: string) =>
  browser.evaluate<number>(`${BODIES}.filter((text) => text === ${JSON.stringify(body)}).length`)

/** Loads Frieren's episode 5 in `browser` afresh, and waits until it is live, its messages in. */
async function room(browser: Browser) {
  await browser.forget()
  await browser.load({
    ...DESKTOP,
    reduceMotion: true,
    url: new URL(`/anime/154587?ep=5`, BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-scene[data-room="${ROOM}"] .ab-chat-room[data-live]') && document.querySelector('.ab-chat-msg')`,
      10_000,
    ),
    'the room never went live with its messages',
  )
}

/** Puts focus on the button named `name` in `within`, and presses Enter. */
async function press(name: string, within = 'dialog.ab-card[open]') {
  const found = await poster.evaluate<boolean>(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((button) => button.textContent.trim() === ${JSON.stringify(name)})
    button?.focus()
    return Boolean(button)
  })()`)
  assert.ok(found, `no ${name} button`)
  await poster.press('Enter')
}

/** Types `text` where focus is, a character at a time, as a keyboard does. */
async function typeHere(text: string) {
  for (const character of text) await poster.send('Input.insertText', { text: character })
}

/** Types `text` into the sheet's box, in place of what is there. */
async function typeInSheet(text: string) {
  const box = `${SHEET}.querySelector('input')`
  await poster.evaluate(`(() => { ${box}.focus(); ${box}.select(); return true })()`)
  await poster.press('Backspace')
  await typeHere(text)
}

/**
 * Opens the room in the poster's Chrome, signs in there with the dev sign-in as `name`, and picks
 * `name` as the handle; waits until the composer shows, its socket signed in, the room live.
 */
async function signedIn(name: string) {
  await room(poster)
  await press('Sign in to post')
  assert.ok(
    await poster.waitFor(
      `[...${SHEET}?.querySelectorAll('button') ?? []].some((button) => button.textContent === 'Continue with Google' && !button.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'Continue never became ready',
  )
  await typeInSheet(name)
  await press('Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(
    await poster.waitFor(`${SHEET}?.querySelector('h3')?.textContent === 'Pick your handle'`, 5000),
    'no handle picker',
  )
  await typeInSheet(name)
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(
      `!${SHEET} && document.querySelector('.ab-chat-who')?.textContent === 'Signed in as ${name}' && ${BOX} && document.querySelector('.ab-chat-room[data-live]')`,
      10_000,
    ),
    'the composer never showed, signed in and live',
  )
  await poster.evaluate(`${BOX}.focus(); true`)
}

/** What the composer shows: its text, its line, and whether Post waits. */
const composer = () =>
  poster.evaluate<{ text: string; said: string; waits: boolean }>(`({
    text: ${BOX}.value,
    said: ${SAID}.textContent,
    waits: ${POST}.getAttribute('aria-disabled') === 'true',
  })`)

/** Posts what is in the box with Enter, and waits for the answer: the box empty, or a line. */
async function enter() {
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(
      `${SAID}.textContent !== 'Sending…' && (${BOX}.value === '' || ${SAID}.textContent !== '')`,
      10_000,
    ),
    'the send was never answered',
  )
}

test('done when: the signed-in Chrome posts in Frieren’s episode 5, the signed-out one reads it within a second, and the sender sees it once, never read out by its own announcer', async (t) => {
  await Promise.all([signedIn('rei'), room(reader)])
  // Each page notes when the message came into its list; the poster, when Enter was pressed.
  const BODY = 'Episode 5 was beautiful'
  const watch = `(() => {
    window.abSeen = []
    new MutationObserver(() => {
      for (const text of document.querySelectorAll('.ab-chat-msg .ab-chat-text'))
        if (text.textContent === ${JSON.stringify(BODY)} && !text.dataset.abSeen) {
          text.dataset.abSeen = '1'
          window.abSeen.push(Date.now())
        }
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
    return true
  })()`
  await Promise.all([poster.evaluate(watch), reader.evaluate(watch)])
  await poster.evaluate(
    `${BOX}.addEventListener('keydown', (event) => { if (event.key === 'Enter') window.abSent ??= Date.now() }, true); true`,
  )
  await typeHere(BODY)
  await enter()
  assert.deepEqual(await composer(), { text: '', said: '', waits: true }, 'the box wasn’t cleared')
  assert.ok(await reader.waitFor(`window.abSeen.length > 0`, 5000), 'the reader never saw it')
  const sent = await poster.evaluate<number>('window.abSent')
  const [seen] = await reader.evaluate<number[]>('window.abSeen')
  assert.ok(seen - sent <= 1000, `the reader saw it ${seen - sent} ms after Enter, not within 1 s`)
  t.diagnostic(`the reader saw it ${seen - sent} ms after Enter`)

  // The sender sees it once, as its own, and its announcer doesn't read it back.
  assert.deepEqual(
    {
      poster: await shown(poster, BODY),
      own: await poster.evaluate(
        `document.querySelector('.ab-chat-msg:last-child').hasAttribute('data-own')`,
      ),
      reader: await shown(reader, BODY),
      heard: await poster.evaluate(
        `document.querySelector('.ab-chat-scene [aria-live="polite"]').textContent`,
      ),
    },
    { poster: 1, own: true, reader: 1, heard: '' },
  )
  assert.equal(
    await poster.evaluate(`document.activeElement === ${BOX}`),
    true,
    'focus left the text box',
  )

  // Shift and Enter make a new line; Enter sends both lines as one message.
  await typeHere('line one')
  await poster.press('Enter', true)
  await typeHere('line two')
  assert.equal((await composer()).text, 'line one\nline two')
  await enter()
  assert.ok(
    await reader.waitFor(`${BODIES}.includes('line one\\nline two')`, 5000),
    'the two lines never came as one message',
  )
  assert.equal(await shown(poster, 'line one\nline two'), 1)
})

test('a 6th message within 10 s shows the wait, the text kept, and Post comes back once it is over', async () => {
  await signedIn('kai')
  for (const count of ['one', 'two', 'three', 'four', 'five']) {
    await typeHere(count)
    await enter()
    assert.equal((await composer()).said, '', `${count} didn’t post`)
  }
  await typeHere('six')
  await enter()
  const waiting = await composer()
  assert.match(waiting.said, /^Slow down: you can post again in (\d+) s\./)
  assert.deepEqual({ text: waiting.text, waits: waiting.waits }, { text: 'six', waits: true })
  // Enter while it waits sends nothing.
  await poster.press('Enter')
  assert.equal(await shown(poster, 'six'), 0)
  assert.ok(
    await poster.waitFor(
      `${SAID}.textContent === '' && ${POST}.getAttribute('aria-disabled') === null`,
      12_000,
    ),
    'Post never came back',
  )
  await enter()
  assert.deepEqual(await composer(), { text: '', said: '', waits: true })
  assert.equal(await shown(poster, 'six'), 1)
})

test('500 emoji send and 501 are stopped before sending, the count saying so from 450', async () => {
  await signedIn('mio')
  await poster.send('Input.insertText', { text: '🎉'.repeat(449) })
  assert.equal(await poster.evaluate(`document.querySelector('.ab-chat-count')`), null)
  await poster.send('Input.insertText', { text: '🎉🎉' })
  const count = `document.querySelector('.ab-chat-count')`
  assert.deepEqual(
    await poster.evaluate(`[${count}.textContent, ${count}.hasAttribute('data-over')]`),
    ['451 / 500', false],
  )
  await poster.send('Input.insertText', { text: '🎉'.repeat(50) })
  assert.deepEqual(
    await poster.evaluate(
      `[${count}.textContent, ${count}.hasAttribute('data-over'), ${POST}.getAttribute('aria-disabled')]`,
    ),
    ['501 / 500', true, 'true'],
  )
  await poster.press('Enter')
  assert.deepEqual(
    await composer(),
    { text: '🎉'.repeat(501), said: '', waits: true },
    '501 were sent',
  )
  await poster.press('Backspace')
  assert.equal(await poster.evaluate(`${count}.textContent`), '500 / 500')
  await enter()
  assert.equal((await composer()).said, '', '500 emoji didn’t post')
  assert.equal(await shown(poster, '🎉'.repeat(500)), 1)
})

test('a blocked word says so in words, keeps the text, and posts nothing', async () => {
  await signedIn('sora')
  const before = await poster.evaluate<number>(`document.querySelectorAll('.ab-chat-msg').length`)
  await typeHere('what the fuck was that ending')
  await enter()
  assert.deepEqual(await composer(), {
    text: 'what the fuck was that ending',
    said: 'That message has a word chat doesn’t allow. Nothing was posted.',
    waits: false,
  })
  assert.equal(
    await poster.evaluate(`document.querySelectorAll('.ab-chat-msg').length`),
    before,
    'something was posted',
  )
})
