// Chat about it (the Phase 7 plan's PR 2): chat's switch, which in development is the page's own
// dev switch (see lib/chat.ts), and the chat scene in the title card's details' place. No check
// here reaches a chat server: the scene asks one for nothing yet.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { Browser } from './browser.ts'

let browser: Browser
// Every request the page made, from the browser's start (see watchRequests).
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

const DESKTOP = { width: 1440, height: 900 }
const FRIEREN = 154587

// The dev switch (see lib/chat.ts): an address, or off. The page reads it as it loads.
const DEV_SWITCH = 'anibeam:chat:dev'

// The chat's own file, as the dev server serves it: its code and what it alone imports.
const fromChat = (from: number) =>
  requests.slice(from).filter(({ url }) => new URL(url).pathname.startsWith('/src/features/chat/'))

// The open card's actions, each with (disabled) if it is, and the intro's line.
const ACTIONS = `[...document.querySelectorAll('dialog.ab-card[open] .ab-row-actions > *')].map((part) => part.textContent.replace(/\\s+/g, ' ').trim() + (part.disabled ? ' (disabled)' : ''))`
const LEDE = `document.querySelector('.ab-intro-lede').textContent.replace(/\\s+/g, ' ').trim()`
// What has focus, by its name: its label, or its text, less any part hidden from screen readers.
const FOCUS = `(() => {
  const part = document.activeElement
  if (part === document.body) return 'the page'
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  return part.getAttribute('aria-label') ?? copy.textContent.replace(/\\s+/g, ' ').trim()
})()`

/**
 * Loads Discover afresh, with the dev switch set as `chat` says, and opens Frieren from a search.
 * Returns the intro's line, as it was before the search took the intro's place.
 */
async function openFrieren(chat: string | null = null) {
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: true })
  if (chat !== null) {
    await browser.evaluate(`localStorage.setItem('${DEV_SWITCH}', '${chat}'); true`)
    await browser.load({ ...DESKTOP, reduceMotion: true })
  }
  assert.ok(await browser.titlesShown(), 'no titles showed')
  const lede = await browser.evaluate<string>(LEDE)
  await browser.search('frieren')
  const link = `document.querySelector('.ab-results a[href="/anime/${FRIEREN}"]')`
  assert.ok(await browser.waitFor(link, 10_000), 'no result for Frieren')
  await browser.evaluate(`${link}.click(); true`)
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000),
    "Frieren's card didn't open",
  )
  return lede
}

/** Presses the open card's Chat about it with the keyboard, and waits for the chat scene. */
async function pressChat() {
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card[open] button')].find((button) => button.textContent.trim() === 'Chat about it').focus(); true`,
  )
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-card[open] .ab-chat-scene')`, 10_000),
    'Chat about it opened no chat scene',
  )
}

test('in development Chat about it is live, and loads the chat scene’s own file only as it is pressed; the scene takes the details’ place, and Details brings them back', async () => {
  const from = requests.length
  const lede = await openFrieren()
  assert.deepEqual(await browser.evaluate(ACTIONS), [
    'Open on AniList',
    'Chat about it',
    'Watch trailer',
  ])
  assert.match(lede, /decades\. Then chat with other fans/)
  assert.deepEqual(fromChat(from), [], "the chat's file loaded before Chat about it was pressed")

  await pressChat()
  // The details stay in the card, out of sight and out of reach, so the dialog keeps its name.
  const scene = `({
    details: (({ hidden, inert }) => ({ hidden, inert }))(document.querySelector('dialog.ab-card[open] .ab-sheet-copy')),
    name: document.getElementById(document.querySelector('dialog.ab-card[open]').getAttribute('aria-labelledby'))?.textContent.replace(/\\s+/g, ' ').trim(),
    heading: document.querySelector('.ab-chat-scene h2')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
    focus: ${FOCUS},
  })`
  assert.ok(await browser.waitFor(`document.activeElement.id === 'ab-chat-title'`, 5000))
  assert.deepEqual(await browser.evaluate(scene), {
    details: { hidden: true, inert: true },
    name: 'Frieren: Beyond Journey’s End',
    heading: 'Chat Frieren: Beyond Journey’s End',
    focus: 'Chat Frieren: Beyond Journey’s End',
  })
  assert.ok(
    fromChat(from).some(({ url }) => url.includes('/src/features/chat/ChatScene.tsx')),
    "pressed, Chat about it didn't load the chat's file",
  )

  await browser.press('Tab', true)
  assert.equal(await browser.evaluate(FOCUS), 'Details')
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(`!document.querySelector('.ab-chat-scene')`, 5000),
    'Details left the scene up',
  )
  assert.deepEqual(await browser.evaluate(scene), {
    details: { hidden: false, inert: false },
    name: 'Frieren: Beyond Journey’s End',
    heading: null,
    focus: 'Chat about it',
  })
})

test('with the dev switch off, the card says Chat about it Soon, disabled, and the intro says chat is coming, as a build with no chat address does', async () => {
  const from = requests.length
  try {
    const lede = await openFrieren('off')
    assert.deepEqual(await browser.evaluate(ACTIONS), [
      'Open on AniList',
      'Chat about it Soon (disabled)',
      'Watch trailer',
    ])
    assert.match(lede, /decades\. Coming soon: chat with other fans/)
    assert.deepEqual(fromChat(from), [], "the chat's file loaded with chat off")
  } finally {
    await browser.evaluate(`localStorage.removeItem('${DEV_SWITCH}'); true`)
  }
})
