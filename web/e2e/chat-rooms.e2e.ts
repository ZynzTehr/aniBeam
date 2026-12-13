// Chat about it (the Phase 7 plan's PR 2): chat's switch, which in development is the page's own
// dev switch (see lib/chat.ts), the chat scene in the title card's details' place, and the rooms
// an address opens (?ep=, fixed choices 11 and 12, D8 and D9). The page's chat is the file's own
// chat server (see chatServer.ts), so that none of it ever reaches the dev entry a developer runs.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, type Answer } from './browser.ts'
import { ChatServer, DEV_SWITCH } from './chatServer.ts'
import { copyIn } from './recordings.ts'

let server: ChatServer
let browser: Browser
// Every request the page made, from the browser's start (see watchRequests).
let requests: { url: string; error?: string }[]
before(async () => {
  server = await ChatServer.start()
  browser = await Browser.open()
  await server.use(browser)
  requests = await browser.watchRequests()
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

const DESKTOP = { width: 1440, height: 900 }
const FRIEREN = 154587
const at = (path: string) => new URL(path, BASE_URL).href
const where = () => browser.evaluate<string>(`location.pathname + location.search + location.hash`)

// Only Frieren's own answer is recorded (title-154587.json), so a check that has AniList answer
// for another title on its own answers with that title as a list has it, and the status given.
const BEBOP = copyIn('list-12', 1)!
const AKIRA = copyIn('list-12', 47)!
const answerFor =
  (media: Media, status: string) =>
  ({ request }: Answer) =>
    request.query === QUERIES.title && request.variables.id === media.id
      ? { status: 200, body: { data: { Media: { ...media, status } } } }
      : null

// The open chat scene, as a check reads it: the room open (its key), the strip's rooms by their
// names, each pressed or not (its arrows, for a mouse, are hidden from screen readers), and the
// picker's line.
const SCENE = `(() => {
  const scene = document.querySelector('dialog.ab-card[open] .ab-chat-scene')
  const name = (button) => {
    const copy = button.cloneNode(true)
    copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
    return button.getAttribute('aria-label') ?? copy.textContent.trim()
  }
  return scene && {
    room: scene.dataset.room ?? null,
    rooms: [...scene.querySelectorAll('.ab-chat-picker button:not([aria-hidden="true"])')].map((button) => name(button) + (button.getAttribute('aria-pressed') === 'true' ? ' (pressed)' : '')),
    line: scene.querySelector('.ab-chat-pick-first')?.textContent ?? null,
  }
})()`
/**
 * Frieren's rooms in its strip, General and its 28 episodes, the last FIN, with `open` pressed;
 * then JUMP.
 */
const frieren = (open: string | null) => [
  ...[
    'General',
    ...Array.from({ length: 27 }, (_, i) => `Episode ${i + 1}`),
    'Episode 28, last',
  ].map((name) => (name === open ? `${name} (pressed)` : name)),
  'Jump to an episode',
]
const LINE = 'Pick the episode you just watched. Each room talks only up to its episode.'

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
  assert.equal(
    await browser.evaluate(`localStorage.getItem('${DEV_SWITCH}')`),
    server.address,
    "the page's chat isn't the file's own chat server",
  )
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

// Reloads the page and waits for the new one: Page.reload returns before it replaces the old one.
async function reload() {
  await browser.evaluate(`window.__beforeReload = true; true`)
  await browser.send('Page.reload')
  await browser.waitFor(`!window.__beforeReload && document.readyState === 'complete'`)
}

test('/anime/154587?ep=5 opens straight into chat at episode 5, and a reload stays there; an ?ep in no room’s form gives the picker, adding no history', async () => {
  await browser.forget()
  const five = `document.querySelector('.ab-chat-scene[data-room="anime:154587:ep:5"]')`
  await browser.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/154587?ep=5') })
  assert.ok(await browser.waitFor(five, 10_000), 'no chat scene at episode 5')
  const atFive = { room: 'anime:154587:ep:5', rooms: frieren('Episode 5'), line: null }
  assert.deepEqual(await browser.evaluate(SCENE), atFive)
  assert.equal(await where(), '/anime/154587?ep=5')
  await reload()
  assert.ok(await browser.waitFor(five, 10_000), 'reloaded, no chat scene at episode 5')
  assert.deepEqual(await browser.evaluate(SCENE), atFive)
  assert.equal(await where(), '/anime/154587?ep=5')

  // Frieren has 28 episodes: each of these gives the picker, and leaves the address, in its place.
  for (const ep of ['0', '05', '29', 'abc', '1e3']) {
    // The page's history entries, which a visit to the address adds one to, and its fix none.
    const entries = await browser.evaluate<number>(`navigation.entries().length`)
    await browser.load({ ...DESKTOP, reduceMotion: true, url: at(`/anime/154587?ep=${ep}`) })
    assert.ok(
      await browser.waitFor(`document.querySelector('.ab-chat-scene .ab-chat-pick-first')`, 10_000),
      `?ep=${ep}: no picker`,
    )
    assert.deepEqual(
      await browser.evaluate(SCENE),
      { room: null, rooms: frieren(null), line: LINE },
      `?ep=${ep}`,
    )
    assert.equal(await where(), '/anime/154587', `?ep=${ep}`)
    assert.equal(
      await browser.evaluate(`navigation.entries().length`),
      entries + 1,
      `?ep=${ep}: a history entry added`,
    )
  }
})

test('Akira, a movie, opens General straight from Chat about it, with no picker and no picker line', async () => {
  await browser.rewriteAniList(answerFor(AKIRA, 'FINISHED'))
  try {
    await browser.forget()
    await browser.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/47') })
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
    await pressChat()
    assert.deepEqual(await browser.evaluate(SCENE), {
      room: 'anime:47:all',
      rooms: [],
      line: null,
    })
    assert.equal(await where(), '/anime/47?ep=all')
  } finally {
    await browser.rewriteAniList(null)
  }
})

test('Cowboy Bebop, opened from a list, shows General alone with the picker line until its title answers, then a tile for each of its 26 episodes; a picked room replaces the address, and Close still goes Back', async () => {
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  const panel = `document.querySelector('.ab-strip-row:not([aria-hidden]) .ab-strip-panel[href="/anime/1"]')`
  assert.ok(await browser.waitFor(panel, 10_000), 'no Cowboy Bebop in the 1990s')
  const before = await browser.evaluate<number>(`navigation.currentEntry.index`)
  // Its title's answer, which says it has finished, held until the check lets it go.
  await browser.rewriteAniList(answerFor(BEBOP, 'FINISHED'))
  await browser.holdAniList(60_000)
  try {
    await browser.evaluate(`${panel}.click(); true`)
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
    await pressChat()
    assert.deepEqual(await browser.evaluate(SCENE), {
      room: null,
      rooms: ['General'],
      line: LINE,
    })
    assert.equal(await where(), '/anime/1')
    await browser.holdAniList(0)
    assert.ok(
      await browser.waitFor(
        `document.querySelectorAll('.ab-chat-picker button').length === 27`,
        10_000,
      ),
      'no tiles once the title answered',
    )
    assert.deepEqual(await browser.evaluate(SCENE), {
      room: null,
      rooms: [
        'General',
        ...Array.from({ length: 25 }, (_, i) => `Episode ${i + 1}`),
        'Episode 26, last',
      ],
      line: LINE,
    })
  } finally {
    await browser.holdAniList(0)
    await browser.rewriteAniList(null)
  }
  const length = await browser.evaluate<number>(`history.length`)
  await browser.evaluate(
    `document.querySelector('.ab-chat-picker button[aria-label="Episode 26, last"]').click(); true`,
  )
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-scene[data-room="anime:1:ep:26"]')`),
  )
  assert.equal(await where(), '/anime/1?ep=26')
  assert.deepEqual(
    await browser.evaluate(`({ length: history.length, over: history.state?.over ?? null })`),
    { length, over: '/' },
    'picking a room added a history entry, or lost the card’s mark',
  )
  await browser.evaluate(`document.querySelector('dialog[open] .ab-close').click(); true`)
  assert.ok(
    await browser.waitFor(
      `!document.querySelector('dialog.ab-card') && location.pathname === '/'`,
      5000,
    ),
    'Close left the card open',
  )
  assert.equal(await where(), '/')
  assert.equal(
    await browser.evaluate<number>(`navigation.currentEntry.index`),
    before,
    'Close put / in place of the card rather than going Back',
  )
})

test('a title opened under a card at /anime/1?ep=5 leaves /, not /?ep=5, under its own card', async () => {
  // Saved lists, from a visit to /, show while the shared title loads.
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: true })
  assert.ok(await browser.titlesShown())
  await browser.rewriteAniList(answerFor(BEBOP, 'FINISHED'))
  await browser.holdAniList(60_000)
  try {
    await browser.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/1?ep=5') })
    assert.ok(
      await browser.waitFor(`document.querySelectorAll('.ab-grid .ab-link').length >= 9`, 5000),
      'no saved titles showed',
    )
    assert.equal(await browser.evaluate(`document.querySelector('dialog.ab-card')`), null)
    const link = `document.querySelector('.ab-grid .ab-link:not([href="/anime/1"])')`
    const href = await browser.evaluate<string>(`${link}.getAttribute('href')`)
    await browser.evaluate(`${link}.click(); true`)
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card[open]')`, 5000))
    assert.deepEqual(
      await browser.evaluate(
        `({ at: location.pathname + location.search, over: history.state?.over })`,
      ),
      { at: href, over: '/' },
    )
    await browser.evaluate(`document.querySelector('dialog[open] .ab-close').click(); true`)
    assert.ok(
      await browser.waitFor(
        `!document.querySelector('dialog.ab-card') && location.pathname === '/'`,
        5000,
      ),
    )
    assert.equal(await where(), '/')
  } finally {
    await browser.holdAniList(0)
    await browser.rewriteAniList(null)
  }
})

test('with the dev switch off, /anime/154587?ep=5 shows the details and Soon, keeps ?ep=5, and loads nothing of chat’s', async () => {
  const from = requests.length
  try {
    await browser.forget()
    await browser.load({ ...DESKTOP, reduceMotion: true })
    await browser.evaluate(`localStorage.setItem('${DEV_SWITCH}', 'off'); true`)
    await browser.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/154587?ep=5') })
    assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000))
    assert.deepEqual(await browser.evaluate(ACTIONS), [
      'Open on AniList',
      'Chat about it Soon (disabled)',
      'Watch trailer',
    ])
    assert.equal(
      await browser.evaluate(
        `Boolean(document.querySelector('.ab-chat-scene')) || document.querySelector('dialog.ab-card .ab-sheet-copy').hidden`,
      ),
      false,
      'the details gave way to chat',
    )
    assert.equal(await where(), '/anime/154587?ep=5')
    assert.deepEqual(fromChat(from), [], "the chat's file loaded with chat off")
  } finally {
    await browser.evaluate(`localStorage.removeItem('${DEV_SWITCH}'); true`)
  }
})

test('Forward to the entry a closed trailer left ahead opens no trailer over the chat scene, and the room stays open', async () => {
  // Watch trailer adds a history entry, and the trailer's Close goes Back from it, leaving it ahead
  // (see TitleCard). Forward to it, once chat has taken the details' place, goes Back again: the
  // trailer has no place over chat, and Watch trailer is hidden there. No trailer loads anything:
  // no browser here can reach YouTube (see chromeArgs).
  await openFrieren()
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card[open] button')].find((button) => button.textContent.trim() === 'Watch trailer').focus(); true`,
  )
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-trailer[open]')`, 5000))
  await browser.animationsDone()
  // Focus is on the trailer's Close.
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(
      `!document.querySelector('dialog.ab-trailer') && !('trailer' in (history.state ?? {}))`,
      5000,
    ),
    "the trailer's Close didn't go Back",
  )
  await pressChat()
  await browser.evaluate(`document.querySelector('.ab-chat-general').focus(); true`)
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`location.search === '?ep=all'`, 5000), 'General opened no room')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-tile[data-at="28"]')`, 10_000),
    'episode strip never finished loading',
  )
  // The page as it is: the trailer, the address, where in history it is, focus and the scene.
  const state = `({
    trailer: Boolean(document.querySelector('dialog.ab-trailer')),
    address: location.pathname + location.search,
    at: navigation.currentEntry.index,
    focus: ${FOCUS},
    scene: ${SCENE},
  })`
  const before = await browser.evaluate<{ trailer: boolean; address: string; at: number }>(state)
  assert.deepEqual(
    { trailer: before.trailer, address: before.address },
    { trailer: false, address: `/anime/${FRIEREN}?ep=all` },
  )
  // Forward, then the scene's Back, are two moves the browser makes one after the other, each in
  // its own time, which a busy machine stretches. So the check waits for history to come back to
  // the room's entry and stay there, and meanwhile watches the page: a trailer that showed for a
  // moment, even one closed again by the time the moves end, fails it.
  await browser.evaluate(
    `window.sawTrailer = false; new MutationObserver(() => { if (document.querySelector('dialog.ab-trailer')) window.sawTrailer = true }).observe(document.body, { childList: true, subtree: true }); window.moved = 0; addEventListener('popstate', () => window.moved++); history.forward(); true`,
  )
  assert.ok(await browser.waitFor(`window.moved > 0`, 5000), 'Forward went nowhere')
  assert.ok(
    await browser.waitFor(
      `navigation.currentEntry.index === ${before.at} && location.search === '?ep=all'`,
      5000,
    ),
    "the scene didn't go Back to the room's entry",
  )
  await browser.animationsDone()
  assert.equal(await browser.evaluate(`window.sawTrailer`), false, 'a trailer showed over chat')
  assert.deepEqual(await browser.evaluate(state), before, 'after Forward')
})

// The page turn between rooms (the plan's PR 3 item 5, D11 A): each turn that starts in the open
// scene, by its keyframes' name, and whether its box lies inside the room's and the room's inside
// the scene's, read as it starts. Set before a press: with `hold`, in ms, each turn is paused there
// as it starts, so that it is still playing whatever comes next, however slow the machine. A
// watch set again takes the place of the one before.
const watchTurns = (hold: number | null = null) =>
  browser.evaluate(`(() => {
    const scene = document.querySelector('dialog.ab-card[open] .ab-chat-scene')
    const within = (inner, outer) => {
      const a = inner.getBoundingClientRect()
      const b = outer.getBoundingClientRect()
      return a.top >= b.top && a.left >= b.left && a.bottom <= b.bottom && a.right <= b.right
    }
    window.__turns = []
    scene.removeEventListener('animationstart', window.__watch)
    window.__watch = (event) => {
      if (!event.animationName.startsWith('ab-chat-turn')) return
      const room = scene.querySelector('.ab-chat-room')
      window.__turns.push({ name: event.animationName, inside: within(event.target, room) && within(room, scene) })
      const turn = event.target.getAnimations().find((a) => a.animationName === event.animationName)
      if (${hold} !== null && turn) { turn.pause(); turn.currentTime = ${hold} }
    }
    scene.addEventListener('animationstart', window.__watch)
    return true
  })()`)
// The turns now playing in the open scene, by their keyframes' name: asking for them brings the
// page's styles up to date, so one that a press started is there to find.
const PLAYING = `[...document.querySelectorAll('dialog.ab-card[open] .ab-chat-scene *')].flatMap((part) => part.getAnimations()).map((a) => a.animationName).filter((name) => name?.startsWith('ab-chat-'))`
// Two frames, so that an animation a press started has had its start.
const FRAMES = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`

/** Loads Frieren's room for episode 5 afresh, with motion allowed unless `reduce`, until it shows. */
async function openFive(reduce = false) {
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: reduce, url: at('/anime/154587?ep=5') })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('dialog.ab-card.is-landed .ab-chat-scene[data-room="anime:154587:ep:5"]')`,
      10_000,
    ),
    'no chat scene at episode 5',
  )
}

/** Presses the open picker's button `name` with the keyboard, and waits for the room `key`. */
async function pressRoom(name: string, key: string) {
  await browser.evaluate(
    `[...document.querySelectorAll('dialog.ab-card[open] .ab-chat-picker button')].find((button) => (button.getAttribute('aria-label') ?? button.querySelector('b')?.textContent) === ${JSON.stringify(name)}).focus(); true`,
  )
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-scene[data-room="${key}"]')`, 5000),
    `${name} opened no room ${key}`,
  )
}

test('with motion allowed, each room picked plays one page turn inside the room, on to a later episode and back to General, and a message come mid-turn starts no other; focus stays on the button pressed; closed mid-turn, the card closes as its way back ends', async () => {
  await openFive()
  await watchTurns()
  const steps: { name: string; turns: unknown; focus: string }[] = []
  for (const [name, key] of [
    ['Episode 6', 'anime:154587:ep:6'],
    ['General', 'anime:154587:all'],
  ]) {
    const from = await browser.evaluate<number>(`window.__turns.length`)
    await pressRoom(name, key)
    assert.ok(
      await browser.waitFor(
        `window.__turns.length > ${from} && ${PLAYING}.length === 0 && !document.querySelector('.ab-chat-turn')`,
        5000,
      ),
      `${name}: no turn played and ended`,
    )
    await browser.evaluate(FRAMES)
    steps.push({
      name,
      turns: await browser.evaluate(`window.__turns.slice(${from})`),
      focus: await browser.evaluate<string>(FOCUS),
    })
  }
  assert.deepEqual(steps, [
    { name: 'Episode 6', turns: [{ name: 'ab-chat-turn', inside: true }], focus: 'Episode 6' },
    { name: 'General', turns: [{ name: 'ab-chat-turn-back', inside: true }], focus: 'General' },
  ])

  // Mid-turn, held, Esc: the card plays its way back and closes as the wipe's way back ends, as it
  // does with no turn, never waiting for the turn. When it should end is read as it ends (closing
  // the dialog cancels it, and a cancelled animation forgets its start), against the moment the
  // dialog loses [open].
  await watchTurns(300)
  await pressRoom('Episode 28, last', 'anime:154587:ep:28')
  assert.ok(await browser.waitFor(`window.__turns.length === 1`, 5000), 'Episode 28 played no turn')
  // The room's join answered, and a message come meanwhile, each redraw the scene (the announcer
  // speaks the message): the turn plays on, the same one, never started again.
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-scene[data-room="anime:154587:ep:28"] .ab-chat-room[data-live]')`,
      5000,
    ),
    'episode 28 never went live',
  )
  await server.seed('anime:154587:ep:28', 'aki', 'Mid-turn.')
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-scene [aria-live="polite"]').textContent === 'aki: Mid-turn.'`,
      5000,
    ),
    'the message posted mid-turn was never heard',
  )
  await browser.evaluate(FRAMES)
  assert.deepEqual(
    {
      turns: await browser.evaluate(`window.__turns.length`),
      playing: await browser.evaluate(PLAYING),
    },
    { turns: 1, playing: ['ab-chat-turn'] },
  )
  await browser.evaluate(`(() => {
    const card = document.querySelector('dialog.ab-card')
    window.__wipeEnd = null
    window.__late = null
    card.querySelector('.ab-wipe').addEventListener('animationend', (event) => {
      const wipe = event.target.getAnimations().find((a) => a.animationName === 'ab-wipe-back')
      if (!wipe || wipe.startTime === null) return
      const { delay, duration } = wipe.effect.getTiming()
      window.__wipeEnd = wipe.startTime + delay + duration
    })
    const closing = new MutationObserver(() => {
      if (card.open) return
      closing.disconnect()
      if (window.__wipeEnd !== null) window.__late = performance.now() - window.__wipeEnd
    })
    closing.observe(card, { attributes: true, attributeFilter: ['open'] })
    return true
  })()`)
  await browser.press('Escape')
  assert.ok(
    await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000),
    'the title card did not close',
  )
  const late = await browser.evaluate<number | null>(`window.__late`)
  assert.ok(late !== null, 'the card closed before the wipe’s way back ended')
  assert.ok(
    late >= -20 && late <= 50,
    `closed ${Math.round(late)} ms after the wipe's way back ended, not as it ended`,
  )
})

test('with reduced motion, by the device’s setting or the site’s, picking a room plays no page turn, and focus stays on the button pressed', async () => {
  const seen: Record<string, unknown> = {}
  for (const how of ['device', 'site']) {
    await openFive(how === 'device')
    if (how === 'site') {
      // The site's switch, kept in the page's storage, which the page reads as it starts.
      await browser.evaluate(`localStorage.setItem('anibeam:motion', 'reduce'); true`)
      await browser.load({ ...DESKTOP, url: at('/anime/154587?ep=5') })
      assert.ok(
        await browser.waitFor(
          `document.documentElement.dataset.motion === 'reduce' && document.querySelector('dialog.ab-card.is-landed .ab-chat-scene[data-room="anime:154587:ep:5"]')`,
          10_000,
        ),
        'no chat scene at episode 5 with the site’s switch on',
      )
    }
    await watchTurns()
    await pressRoom('Episode 6', 'anime:154587:ep:6')
    const playing = await browser.evaluate(PLAYING)
    await browser.evaluate(FRAMES)
    seen[how] = {
      playing,
      turns: await browser.evaluate(`window.__turns`),
      focus: await browser.evaluate<string>(FOCUS),
    }
  }
  const none = { playing: [], turns: [], focus: 'Episode 6' }
  assert.deepEqual(seen, { device: none, site: none })
})

test('with motion allowed, a card closed mid-turn before it has landed turns its own opening around, not the turn, and closes on time', async () => {
  // Closed before it has finished opening, the card turns its opening around from where it got to,
  // at twice its speed (see TitleCard's leave()). The page turn is the chat scene's own, named
  // ab-chat-, which the card leaves out (the plan's fixed choice 9): counted in, the card went back
  // from as far as the turn had got, closing late, and played the turn backwards as it went. Here
  // the opening is held at 100 ms as the card opens, and the turn at 500 ms as it starts, so the
  // card closes about 50 ms after Esc, never the 250 ms the turn's way back would take.
  await browser.forget()
  await browser.load(DESKTOP)
  assert.ok(await browser.titlesShown(), 'no titles showed')
  await browser.search('frieren')
  const link = `document.querySelector('.ab-results a[href="/anime/${FRIEREN}"]')`
  assert.ok(await browser.waitFor(link, 10_000), 'no result for Frieren')
  await browser.evaluate(`(() => {
    window.__held = false
    const watch = new MutationObserver(() => {
      const card = document.querySelector('dialog.ab-card[open]')
      if (!card) return
      watch.disconnect()
      for (const a of card.getAnimations({ subtree: true }))
        if (a instanceof CSSAnimation) { a.pause(); a.currentTime = 100 }
      window.__held = true
    })
    watch.observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true })
    ${link}.focus()
    return true
  })()`)
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`window.__held`, 10_000), "Frieren's card didn't open")
  await pressChat()
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-picker button[aria-label="Episode 28, last"]')`,
      10_000,
    ),
    'no Episode 28 in the picker',
  )
  await pressRoom('General', 'anime:154587:all')
  await watchTurns(500)
  await pressRoom('Episode 28, last', 'anime:154587:ep:28')
  assert.ok(await browser.waitFor(`window.__turns.length === 1`, 5000), 'Episode 28 played no turn')
  assert.equal(
    await browser.evaluate(`document.querySelector('dialog.ab-card.is-landed') === null`),
    true,
    'the card landed while held',
  )
  await browser.evaluate(`(() => {
    const card = document.querySelector('dialog.ab-card')
    window.__escAt = null
    window.__closedAt = null
    window.__turnRate = null
    addEventListener('keydown', () => {
      window.__escAt = performance.now()
      requestAnimationFrame(() => {
        window.__turnRate = document.querySelector('.ab-chat-turn')?.getAnimations()[0]?.playbackRate ?? null
      })
    }, { capture: true, once: true })
    const closing = new MutationObserver(() => {
      if (card.open) return
      closing.disconnect()
      window.__closedAt = performance.now()
    })
    closing.observe(card, { attributes: true, attributeFilter: ['open'] })
    return true
  })()`)
  await browser.press('Escape')
  assert.ok(
    await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000),
    'the title card did not close',
  )
  const { took, turnRate } = await browser.evaluate<{ took: number; turnRate: number | null }>(
    `({ took: window.__closedAt - window.__escAt, turnRate: window.__turnRate })`,
  )
  const off: string[] = []
  // 100 ms of opening, undone at twice the speed: about 50 ms, give or take a few frames.
  if (!(took >= 25 && took <= 150))
    off.push(`closed ${Math.round(took)} ms after Esc, not about 50 ms`)
  if (turnRate !== 1)
    off.push(`the turn played at ${turnRate} as the card closed, not on as it was`)
  assert.deepEqual(off, [])
})

// Last: the file's chat server refused nothing for its limits, which every check here shares, so
// that a limit hit by chance names itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
