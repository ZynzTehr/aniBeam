// A room live over a socket (the Phase 7 plan's PR 3): the chat scene's session, one socket while
// the scene shows, joining the open room one join at a time (features/chat/session.ts), and the
// room's new messages as they come, each once, in id order, with the announcer and "3 new
// messages" (features/chat/RoomHistory.tsx). The page's chat is the file's own chat server (see
// chatServer.ts), whose test route seeds a message as if posted in another tab. Frieren's card is
// recorded (title-154587.json), with its 28 episodes in the long-series picker. Episode 20 holds
// 60 messages, enough to scroll. A second chat server refuses WebSockets (DEMO_TRANSPORTS=polling),
// as a strict network does (the plan's D12).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser, poll } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
let strict: ChatServer
let browser: Browser
// The page's WebSockets to the chat server, from the browser's start: each made, and each closed;
// and what came over them, each frame's text.
const sockets = { made: [] as string[], closed: [] as string[] }
const frames: string[] = []
// The page's polling requests to the chat servers (Socket.IO's transport=polling), by host; and
// its requests for a room's history, by address.
const polls: string[] = []
const pages: string[] = []
// The identifier of the script that points each page at a chat server (see ChatServer.use).
let pointing: string | undefined
before(async () => {
  ;[server, strict] = await Promise.all([
    ChatServer.start(),
    ChatServer.start({ DEMO_TRANSPORTS: 'polling' }),
  ])
  for (let i = 1; i <= 60; i++) await server.seed(ROOM(20), ['nao', 'kaito'][i % 2], `Older ${i}`)
  browser = await Browser.open()
  ;({ identifier: pointing } = await server.use(browser))
  const host = new URL(server.address).host
  browser.onEvent('Network.webSocketCreated', ({ requestId, url }) => {
    if (new URL(url).host === host) sockets.made.push(requestId)
  })
  browser.onEvent('Network.webSocketClosed', ({ requestId }) => {
    if (sockets.made.includes(requestId)) sockets.closed.push(requestId)
  })
  browser.onEvent('Network.webSocketFrameReceived', ({ response }) =>
    frames.push(response.payloadData),
  )
  browser.onEvent('Network.requestWillBeSent', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === '/socket.io/' && url.searchParams.get('transport') === 'polling')
      polls.push(url.host)
    if (url.pathname.startsWith('/rooms/')) pages.push(request.url)
  })
  await browser.send('Network.enable')
})
after(async () => {
  try {
    await browser?.close()
  } finally {
    await Promise.all([server?.stop(), strict?.stop()])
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

const ROOM = (episode: number) => `anime:154587:ep:${episode}`
const DESKTOP = { width: 1440, height: 900 }
const at = (path: string) => new URL(path, BASE_URL).href
/** The page's WebSockets to the chat server still open. */
const open = () => sockets.made.filter((id) => !sockets.closed.includes(id)).length
/** True once the room `key` is open in the scene, and its join answered (data-live). */
const live = (key: string) =>
  `document.querySelector('.ab-chat-scene[data-room="${key}"] .ab-chat-room[data-live]')`

/** Loads Frieren's room for episode `episode` afresh, and waits until it is live. */
async function openLive(episode: number) {
  await browser.forget()
  await browser.load({ ...DESKTOP, reduceMotion: true, url: at(`/anime/154587?ep=${episode}`) })
  assert.ok(
    await browser.waitFor(live(ROOM(episode)), 10_000),
    `episode ${episode} never went live`,
  )
}

const LIST = `document.querySelector('.ab-chat-list:not(.ab-chat-skeleton)')`
// The room's messages as the page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
// What the scene's announcer says.
const HEARD = `document.querySelector('.ab-chat-scene [aria-live="polite"]').textContent`
// "3 new messages", as its words read, or null while it doesn't show.
const NEW = `document.querySelector('.ab-chat-new')?.lastChild.textContent ?? null`
// Whether the list is at its foot.
const AT_FOOT = `${LIST}.scrollTop + ${LIST}.clientHeight >= ${LIST}.scrollHeight - 1`
/** How many times the room shows `body`. */
const shown = (body: string) =>
  browser.evaluate<number>(`${BODIES}.filter((text) => text === ${JSON.stringify(body)}).length`)

/** Waits up to 5 s until the page has `count` WebSockets to the chat server open; says if it did. */
const openComes = (count: number) => poll(async () => open() === count, 5000)

/** Presses the open card's button named `name`, its label or its words, with the keyboard. */
async function press(name: string) {
  await browser.evaluate(`[...document.querySelectorAll('dialog.ab-card[open] button')].find((button) => {
    const copy = button.cloneNode(true)
    copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
    return (button.getAttribute('aria-label') ?? copy.textContent.trim()) === ${JSON.stringify(name)}
  }).focus(); true`)
  await browser.press('Enter')
}

test('the scene keeps one socket however often it draws: ten quick presses of Next open no other, and the last room goes live', async () => {
  await openLive(5)
  assert.ok(await openComes(1), `${open()} sockets open, not 1`)
  const made = sockets.made.length
  // All in one task, so that no join's answer comes between them; React draws after each, as its
  // work waits for the microtasks the awaits let run.
  await browser.evaluate(`(async () => {
    const next = [...document.querySelectorAll('.ab-chat-picker button')].find((button) => button.textContent.trim() === 'Next')
    for (let press = 0; press < 10; press++) {
      next.click()
      await null
    }
    return true
  })()`)
  assert.ok(
    await browser.waitFor(live(ROOM(15)), 10_000),
    'episode 15, pressed last, never went live',
  )
  assert.equal(sockets.made.length, made, 'the presses opened another socket')
  assert.equal(open(), 1)
})

test('a room picked while the socket is connected asks for its history once, as its join is answered', async () => {
  await openLive(25)
  const from = pages.length
  await browser.evaluate(
    `[...document.querySelectorAll('.ab-chat-picker button')].find((button) => button.textContent.trim() === 'Next').click(); true`,
  )
  assert.ok(await browser.waitFor(live(ROOM(26)), 10_000), 'episode 26 never went live')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-room .ab-chat-line button')`, 10_000),
    'the empty room never showed',
  )
  // A message posted now comes behind anything else on its way.
  await server.seed(ROOM(26), 'aki', 'First in 26.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('First in 26.')`, 5000))
  assert.deepEqual(pages.slice(from), [`${server.address}/rooms/${ROOM(26)}/messages`])
})

test('a message posted while the reader watches shows within 1 s, once, and is heard as its sender and its words; a second within 3 s is heard as 2 new messages, as those 3 s end', async () => {
  await server.seed(ROOM(21), 'rei', 'Already here.')
  await openLive(21)
  assert.ok(await browser.waitFor(LIST, 10_000), 'no messages showed')
  const body = 'And that ending!'
  // When the page first shows it, by the page's own clock, which is this computer's.
  await browser.evaluate(`window.__shownAt = null
    new MutationObserver(() => {
      if (window.__shownAt === null && ${BODIES}.includes(${JSON.stringify(body)})) window.__shownAt = Date.now()
    }).observe(document.querySelector('.ab-chat-room'), { childList: true, subtree: true, characterData: true })
    true`)
  const seeded = Date.now()
  await server.seed(ROOM(21), 'aki', body)
  assert.ok(await browser.waitFor(`window.__shownAt`, 5000), 'the message never showed')
  const took = (await browser.evaluate<number>(`window.__shownAt`)) - seeded
  assert.ok(took < 1000, `the message took ${took} ms to show`)
  assert.equal(await browser.evaluate(HEARD), `aki: ${body}`)
  // Once, after another has come behind it.
  await server.seed(ROOM(21), 'rei', 'Right?')
  assert.ok(await browser.waitFor(`${BODIES}.includes('Right?')`, 5000), 'the second never showed')
  assert.equal(await shown(body), 1)
  assert.ok(
    await browser.waitFor(`${HEARD} === '2 new messages'`, 10_000),
    `the announcer says ${JSON.stringify(await browser.evaluate(HEARD))}`,
  )
})

test('ten posted one after another, each as the one before shows, are heard at most once every 3 s, not at each', async () => {
  await openLive(27)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-chat-room .ab-chat-line')`, 10_000))
  // Each time the announcer changes, by the page's clock, and what it says then; and when the
  // tenth message shows.
  await browser.evaluate(`window.__said = []
    window.__tenthAt = null
    new MutationObserver(() => {
      __said.push([performance.now(), document.querySelector('.ab-chat-scene [aria-live="polite"]').textContent])
    }).observe(document.querySelector('.ab-chat-scene [aria-live="polite"]'), { childList: true, subtree: true, characterData: true })
    new MutationObserver(() => {
      if (__tenthAt === null && ${BODIES}.includes('Ten 10')) __tenthAt = performance.now()
    }).observe(document.querySelector('.ab-chat-room'), { childList: true, subtree: true, characterData: true })
    true`)
  for (let i = 1; i <= 10; i++) {
    await server.seed(ROOM(27), 'aki', `Ten ${i}`)
    assert.ok(
      await browser.waitFor(`${BODIES}.includes('Ten ${i}')`, 5000),
      `Ten ${i} never showed`,
    )
  }
  // Heard last as the 3 s the tenth came in end, or at once if it came after 3 s quiet.
  assert.ok(
    await browser.waitFor(`__said.some(([at]) => at >= __tenthAt - 50)`, 10_000),
    'nothing was heard after the tenth came',
  )
  const said = await browser.evaluate<[number, string][]>(`__said`)
  for (let i = 1; i < said.length; i++)
    assert.ok(
      said[i][0] - said[i - 1][0] >= 2_990,
      `heard twice within 3 s: ${JSON.stringify(said.map(([, words]) => words))}`,
    )
  assert.ok(
    said.every(([, words]) => /^(aki: Ten \d+|\d+ new messages)$/.test(words)),
    JSON.stringify(said),
  )
})

test('the same words twice are heard twice: three posted at once, then three more as the first three are heard', async () => {
  await openLive(19)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-chat-room .ab-chat-line')`, 10_000))
  // How many times the announcer has changed.
  await browser.evaluate(`window.__changes = 0
    new MutationObserver(() => __changes++).observe(document.querySelector('.ab-chat-scene [aria-live="polite"]'), { childList: true, subtree: true, characterData: true })
    true`)
  await Promise.all(['A one', 'A two', 'A three'].map((body) => server.seed(ROOM(19), 'aki', body)))
  assert.ok(
    await browser.waitFor(`${HEARD} === '3 new messages'`, 10_000),
    `the announcer says ${JSON.stringify(await browser.evaluate(HEARD))}`,
  )
  const changes = await browser.evaluate<number>(`__changes`)
  await Promise.all(['B one', 'B two', 'B three'].map((body) => server.seed(ROOM(19), 'aki', body)))
  assert.ok(await browser.waitFor(`${BODIES}.length === 6`, 5000), 'the second three never showed')
  assert.ok(
    await browser.waitFor(`__changes > ${changes}`, 10_000),
    'the second “3 new messages” was never said',
  )
  assert.equal(await browser.evaluate(HEARD), '3 new messages')
})

test('three posted at once show in id order, in an empty room; messages in other rooms never show', async () => {
  await openLive(22)
  assert.ok(await browser.waitFor(`document.querySelector('.ab-chat-room .ab-chat-line')`, 10_000))
  await server.seed(ROOM(23), 'mallory', 'Episode 23 here.')
  await server.seed('anime:154587:all', 'mallory', 'General here.')
  await server.seed('anime:1:ep:22', 'mallory', 'Another title here.')
  const three = await Promise.all(
    ['One', 'Two', 'Three'].map((body) => server.seed(ROOM(22), 'aki', body)),
  )
  const inOrder = three.toSorted((a, b) => a.id - b.id).map(({ body }) => body)
  assert.ok(
    await browser.waitFor(`${BODIES}.length === 3`, 5000),
    `not three: ${await browser.evaluate(BODIES)}`,
  )
  assert.deepEqual(await browser.evaluate(BODIES), inOrder)
  // One more behind them, so that anything else on its way has come.
  await server.seed(ROOM(22), 'aki', 'Last.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('Last.')`, 5000))
  assert.deepEqual(await browser.evaluate(BODIES), [...inOrder, 'Last.'])
})

test('at the room’s foot, a new message keeps the list at its foot, with no button', async () => {
  await openLive(20)
  assert.ok(await browser.waitFor(`${BODIES}.includes('Older 60')`, 10_000))
  assert.ok(await browser.evaluate(AT_FOOT), "the list didn't open at its foot")
  await server.seed(ROOM(20), 'aki', 'At the foot.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('At the foot.')`, 5000))
  assert.ok(await browser.evaluate(AT_FOOT), "the list didn't follow the new message down")
  assert.equal(await browser.evaluate(NEW), null)
})

test('scrolled up, three new messages move nothing; “3 new messages” says so, as the announcer does, and takes the reader down', async () => {
  await openLive(20)
  assert.ok(await browser.waitFor(`${BODIES}.includes('Older 60')`, 10_000))
  // Up a little way, as a reader scrolls back: the place of a message in view, as read.
  await browser.evaluate(`${LIST}.scrollTop = ${LIST}.scrollHeight - ${LIST}.clientHeight - 400
    ${LIST}.dispatchEvent(new Event('scroll'))
    true`)
  const place = `({ scrollTop: ${LIST}.scrollTop, top: [...document.querySelectorAll('.ab-chat-msg')].find((panel) => panel.textContent.endsWith(' 50')).getBoundingClientRect().top })`
  const was = await browser.evaluate<{ scrollTop: number; top: number }>(place)
  await Promise.all(['Four', 'Five', 'Six'].map((body) => server.seed(ROOM(20), 'aki', body)))
  assert.ok(
    await browser.waitFor(`${NEW} === '3 new messages'`, 5000),
    `the button says ${await browser.evaluate(NEW)}`,
  )
  assert.deepEqual(await browser.evaluate(place), was, 'the reader’s place moved')
  assert.ok(
    await browser.waitFor(`${HEARD} === '3 new messages'`, 10_000),
    `the announcer says ${JSON.stringify(await browser.evaluate(HEARD))}`,
  )
  await browser.evaluate(`document.querySelector('.ab-chat-new').click(); true`)
  assert.ok(await browser.waitFor(AT_FOOT, 5000), "the button didn't take the reader down")
  assert.equal(await browser.evaluate(NEW), null, 'the button stayed')
  assert.deepEqual((await browser.evaluate<string[]>(BODIES)).slice(-3).toSorted(), [
    'Five',
    'Four',
    'Six',
  ])
})

test('a message come live while the history is on its way shows once as the history comes with it', async () => {
  const body = 'Live before the history.'
  await browser.holdRequests(new RegExp(`^${server.address}/rooms/`))
  try {
    await openLive(24)
    await server.seed(ROOM(24), 'aki', body)
    assert.ok(
      await poll(async () => frames.some((frame) => frame.includes(body)), 5000),
      'the message never came over the socket',
    )
  } finally {
    await browser.holdRequests(null)
  }
  assert.ok(await browser.waitFor(`${BODIES}.includes(${JSON.stringify(body)})`, 10_000))
  await server.seed(ROOM(24), 'rei', 'After it.')
  assert.ok(await browser.waitFor(`${BODIES}.includes('After it.')`, 5000))
  assert.deepEqual(await browser.evaluate(BODIES), [body, 'After it.'])
})

test('Details, Close, Esc and Back each leave the room and close the scene’s socket as it goes', async () => {
  // The plan's PR 3 item 6: a classroom shares one address, which the server lets hold only so
  // many connections (MAX_CONNECTIONS_PER_IP), so a scene that goes must close its socket then,
  // not when the page does, as Chrome's log of the page's WebSockets shows. For Back, the card is
  // opened from Discover, so that it has a history entry of its own for Back to leave; the others
  // open at a room's address.
  // Only the sockets each way out's page made count: one torn down as an earlier page went away
  // can be missing from Chrome's log of closed ones.
  const left: Record<string, unknown> = {}
  for (const how of ['Details', 'Close', 'Esc', 'Back']) {
    const from = sockets.made.length
    const mine = () => sockets.made.slice(from).filter((id) => !sockets.closed.includes(id)).length
    const comes = (count: number) => poll(async () => mine() === count, 5000)
    if (how === 'Back') {
      await browser.forget()
      await browser.load({ ...DESKTOP, reduceMotion: true })
      assert.ok(await browser.titlesShown(), 'no titles showed')
      await browser.search('frieren')
      const link = `document.querySelector('.ab-results a[href="/anime/154587"]')`
      assert.ok(await browser.waitFor(link, 10_000), 'no result for Frieren')
      await browser.evaluate(`${link}.click(); true`)
      assert.ok(
        await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000),
        "Frieren's card didn't open",
      )
      await press('Chat about it')
      assert.ok(
        await browser.waitFor(
          `[...document.querySelectorAll('.ab-chat-picker button')].some((button) => button.textContent.trim() === 'Latest (Ep 28)')`,
          10_000,
        ),
        'no Latest in the picker',
      )
      await press('Latest (Ep 28)')
      assert.ok(await browser.waitFor(live(ROOM(28)), 10_000), 'episode 28 never went live')
    } else await openLive(5)
    assert.ok(await comes(1), `${how}: ${mine()} sockets open, not 1`)
    if (how === 'Details') await press('Details')
    else if (how === 'Close') await press('Close title card')
    else if (how === 'Esc') await browser.press('Escape')
    else await browser.evaluate(`history.back(); true`)
    const gone =
      how === 'Details'
        ? `!document.querySelector('.ab-chat-scene') && !document.querySelector('.ab-sheet-copy').hidden`
        : `!document.querySelector('dialog.ab-card')`
    assert.ok(await browser.waitFor(gone, 5000), `${how} left the scene up`)
    await comes(0)
    left[how] = { open: mine(), page: await browser.evaluate(`location.pathname`) }
  }
  assert.deepEqual(left, {
    Details: { open: 0, page: '/anime/154587' },
    Close: { open: 0, page: '/' },
    Esc: { open: 0, page: '/' },
    Back: { open: 0, page: '/' },
  })
})

test('where WebSockets are allowed, the socket opens one first and never polls', async () => {
  const from = sockets.made.length
  await openLive(25)
  assert.ok(sockets.made.length > from, 'no WebSocket opened')
  assert.deepEqual(
    polls.filter((host) => host === new URL(server.address).host),
    [],
  )
})

test('where the server refuses WebSockets, as a strict network does, the socket polls instead, and a message posted while the reader watches shows, once', async () => {
  await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: pointing })
  ;({ identifier: pointing } = await strict.use(browser))
  try {
    await openLive(26)
    await strict.seed(ROOM(26), 'aki', 'Over polling.')
    assert.ok(
      await browser.waitFor(`${BODIES}.includes('Over polling.')`, 5000),
      'the message never showed',
    )
    assert.equal(await shown('Over polling.'), 1)
    assert.ok(polls.includes(new URL(strict.address).host), 'it never polled')
  } finally {
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: pointing })
    ;({ identifier: pointing } = await server.use(browser))
  }
})

test('with two classmates already connected from the same address, the reader’s socket is let in too and goes live, and the server refuses none', async () => {
  // A class shares one address, and so do the chat checks, which all connect from 127.0.0.1: the
  // dev entry allows each address more connections than any check holds at once (fixed choice
  // 26), so a cap set too low, as DEMO_MAX_CONNECTIONS=2 would be, fails here, naming how many
  // it refused, rather than as a room that never goes live by chance. The two others are
  // connections held from here (ChatServer.hold), which the server counts as it does the page's.
  const held = [await server.hold(), await server.hold()]
  try {
    await browser.forget()
    await browser.load({ ...DESKTOP, reduceMotion: true, url: at('/anime/154587?ep=27') })
    const wentLive = await browser.waitFor(live(ROOM(27)), 10_000)
    assert.deepEqual(
      { wentLive, ...(await server.counts()) },
      { wentLive: true, refusedConnections: 0, refusedRequests: 0 },
      'the reader’s socket was refused beside two others from the same address',
    )
    await server.seed(ROOM(27), 'aki', 'Hi, class.')
    assert.ok(
      await browser.waitFor(`${BODIES}.includes('Hi, class.')`, 5000),
      'the message never showed',
    )
  } finally {
    for (const release of held) await release()
  }
})

// Last: the file's chat servers refused nothing for their limits, so that a limit hit by chance
// names itself here (fixed choice 26).
test('the chat servers refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
  assert.deepEqual(await strict.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
