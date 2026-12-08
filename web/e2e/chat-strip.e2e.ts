// The episode strip's marks and JUMP (the user's picks of 2026-12-07, after the episode-picker
// mockup's idea A): NEW! on a title still airing's newest episode and SOON on its next, FIN on a
// finished title's last, each heard as part of a name, never as its own words; SOON no button and
// no room; an airing title's strip opening at its newest end; past 26 aired, JUMP and its balloon;
// and past 100, the strip's hundreds. The page's chat is the file's own chat server (see
// chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, type Answer } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { copyIn } from './recordings.ts'

let server: ChatServer
let browser: Browser
// How Cowboy Bebop's own answer comes, as each check stages it: its status, its episodes and its
// next episode's airing. Only Frieren's own answer is recorded (title-154587.json), finished.
const BEBOP: Media = copyIn('list-12', 1)!
type As = Partial<Media> & { status?: string }
const AS: Record<string, As> = {
  finished: { status: 'FINISHED' },
  cancelled: { status: 'CANCELLED' },
  // Airing, 12 of 24 out.
  airing: { status: 'RELEASING', episodes: 24, nextAiringEpisode: { episode: 13, airingAt: 2e9 } },
  // As One Piece: airing, 1,180 out, its count of episodes not known.
  long: {
    status: 'RELEASING',
    episodes: null,
    nextAiringEpisode: { episode: 1181, airingAt: 2e9 },
  },
  // Finished, at 2,800, as the longest-running series are: 28 hundreds.
  longest: { status: 'FINISHED', episodes: 2800 },
  // Finished, at 100 and at 101: one hundred, and two.
  hundred: { status: 'FINISHED', episodes: 100 },
  hundredOne: { status: 'FINISHED', episodes: 101 },
}
let as: As = AS.finished
before(async () => {
  server = await ChatServer.start()
  browser = await Browser.open()
  await server.use(browser)
  await browser.rewriteAniList(({ request }: Answer) =>
    request.query === QUERIES.title && request.variables.id === BEBOP.id
      ? { status: 200, body: { data: { Media: { ...BEBOP, ...as } } } }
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

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844, phone: true }
const at = (path: string) => new URL(path, BASE_URL).href
const SCENE = `document.querySelector('dialog.ab-card[open] .ab-chat-scene')`
// Two frames, so that what a key press started has been drawn.
const FRAMES = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`
// What has focus, by its name: its label, or its text, less any part hidden from screen readers.
const FOCUS = `(() => {
  const part = document.activeElement
  if (part === document.body) return 'the page'
  if (part.labels?.length) return part.labels[0].textContent.trim()
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  return part.getAttribute('aria-label') ?? copy.textContent.replace(/\\s+/g, ' ').trim()
})()`

/** Loads a room's address afresh at `size`, Cowboy Bebop's answer as `how`, until its room shows. */
async function room(path: string, how: As = AS.finished, size: object = PHONE) {
  as = how
  await browser.forget()
  await browser.load({ ...size, reduceMotion: true, url: at(path) })
  assert.ok(
    await browser.waitFor(
      `${SCENE}?.dataset.room && document.querySelector('.ab-chat-tiles .ab-chat-tile') && document.fonts.status === 'loaded'`,
      10_000,
    ),
    `no room with its strip at ${path}`,
  )
}

/**
 * What a screen reader finds in the strip, from the browser's accessibility tree: each button's
 * role and name, and each piece of text not in a button, by its words; and the stickers as drawn,
 * each with the name of the tile it is on.
 */
async function heard() {
  const { nodes } = await browser.send('Accessibility.getFullAXTree')
  type Node = {
    nodeId: string
    parentId?: string
    ignored: boolean
    role?: { value: string }
    name?: { value: string }
  }
  const byId = new Map<string, Node>(nodes.map((node: Node) => [node.nodeId, node]))
  const group = (nodes as Node[]).find(
    (node) => node.role?.value === 'group' && node.name?.value === 'Rooms',
  )
  assert.ok(group, 'no group named Rooms')
  const inGroup = (node: Node) => {
    for (let up = node.parentId; up; up = byId.get(up)?.parentId)
      if (up === group.nodeId) return true
    return false
  }
  const inButton = (node: Node) => {
    for (let up = node.parentId; up; up = byId.get(up)?.parentId)
      if (byId.get(up)?.role?.value === 'button') return true
    return false
  }
  const found = (nodes as Node[]).filter((node) => !node.ignored && inGroup(node))
  return {
    buttons: found
      .filter((node) => node.role?.value === 'button')
      .map((node) => node.name?.value ?? ''),
    texts: found
      .filter((node) => node.role?.value === 'StaticText' && !inButton(node))
      .map((node) => node.name?.value ?? ''),
    stickers: await browser.evaluate<{ on: string; says: string }[]>(
      `[...document.querySelectorAll('.ab-chat-tiles i')].map((sticker) => ({ on: sticker.closest('button')?.getAttribute('aria-label') ?? sticker.parentElement.querySelector('.sr-only')?.textContent, says: sticker.textContent }))`,
    ),
  }
}

test('a title still airing: NEW! on its newest, heard as newest, then its next greyed, SOON, heard as not out yet, no button; its strip opens at its newest end', async () => {
  await room('/anime/1?ep=all', AS.airing)
  const { buttons, texts, stickers } = await heard()
  assert.deepEqual(stickers, [
    { on: 'Episode 12, newest', says: 'NEW!' },
    { on: 'Episode 13, not out yet', says: 'SOON' },
  ])
  assert.deepEqual(buttons, [
    'General',
    ...Array.from({ length: 11 }, (_, i) => `Episode ${i + 1}`),
    'Episode 12, newest',
  ])
  // SOON is heard as its words alone, not as a button; no sticker is heard as its own words.
  assert.deepEqual(texts, ['Episode 13, not out yet'])
  // One SOON, the next episode; none past it, no room for it, and nothing in it to focus.
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const soon = [...document.querySelectorAll('.ab-chat-soon')]
      return { count: soon.length, tag: soon[0].localName, focusable: soon[0].querySelectorAll('button, [tabindex], a, input').length + (soon[0].tabIndex >= 0 ? 1 : 0), last: document.querySelector('.ab-chat-tiles').lastElementChild === soon[0] }
    })()`),
    { count: 1, tag: 'span', focusable: 0, last: true },
  )
  // Opened in General, the strip shows its newest end, NEW! and SOON in view.
  assert.ok(
    await browser.waitFor(
      `(() => { const row = document.querySelector('.ab-chat-tiles'); return row.scrollWidth > row.clientWidth && Math.abs(row.scrollLeft - (row.scrollWidth - row.clientWidth)) <= 1 })()`,
      5000,
    ),
    `the strip isn't at its newest end: ${await browser.evaluate(`document.querySelector('.ab-chat-tiles').scrollLeft`)}`,
  )
  // The arrow keys and End stop at the newest, never at SOON, and the next Tab stop is the room's.
  await browser.evaluate(`document.querySelector('.ab-chat-general').focus(); true`)
  const keys: string[] = []
  for (const key of ['End', 'ArrowRight', 'ArrowLeft', 'ArrowRight'] as const) {
    await browser.press(key)
    keys.push(await browser.evaluate<string>(FOCUS))
  }
  assert.deepEqual(keys, [
    'Episode 12, newest',
    'Episode 12, newest',
    'Episode 11',
    'Episode 12, newest',
  ])
  // The room, empty, has its one button next.
  await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUS), 'Be the first to say something.')
})

test('an airing title opened at an episode shows that episode’s tile, not the newest end', async () => {
  await room('/anime/1?ep=2', AS.airing)
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const row = document.querySelector('.ab-chat-tiles').getBoundingClientRect()
      const tile = document.querySelector('.ab-chat-tile[aria-pressed="true"]').getBoundingClientRect()
      return { name: document.querySelector('.ab-chat-tile[aria-pressed="true"]').getAttribute('aria-label'), inView: tile.left >= row.left && tile.right <= row.right }
    })()`),
    { name: 'Episode 2', inView: true },
  )
})

test('a finished title: FIN on its last, heard as last, with no NEW! and no SOON; a cancelled one has no sticker', async () => {
  for (const [path, how] of [
    ['/anime/154587?ep=5', AS.finished],
    ['/anime/1?ep=5', AS.finished],
  ] as const) {
    await room(path, how)
    const { buttons, texts, stickers } = await heard()
    const last = path.startsWith('/anime/1?') ? 26 : 28
    assert.deepEqual(stickers, [{ on: `Episode ${last}, last`, says: 'FIN' }], path)
    assert.ok(buttons.includes(`Episode ${last}, last`), `${path}: ${buttons.join(', ')}`)
    assert.deepEqual(texts, [], `${path}: words heard outside the tiles`)
    assert.equal(await browser.evaluate(`document.querySelectorAll('.ab-chat-soon').length`), 0)
  }
  await room('/anime/1?ep=5', AS.cancelled)
  const { buttons, stickers } = await heard()
  assert.deepEqual(stickers, [])
  assert.equal(buttons.at(-1), 'Episode 26')
})

// The balloon as it is: whether it is open, JUMP's state, the box's name and the line under it,
// whether the box is marked wrong, and the room open.
const BALLOON = `(() => {
  const balloon = document.querySelector('.ab-chat-picker [role="dialog"]')
  const jump = document.querySelector('.ab-chat-jump')
  const box = balloon?.querySelector('input')
  return {
    open: Boolean(balloon),
    name: balloon && document.getElementById(balloon.getAttribute('aria-labelledby'))?.firstChild.textContent,
    expanded: jump.getAttribute('aria-expanded'),
    controls: jump.getAttribute('aria-controls') === (balloon?.id ?? null),
    box: box?.labels[0].textContent ?? null,
    why: balloon?.querySelector('[role="status"]').textContent ?? null,
    wrong: box?.getAttribute('aria-invalid') ?? null,
    room: ${SCENE}.dataset.room,
  }
})()`
type Balloon = {
  open: boolean
  name: string | null
  expanded: string
  controls: boolean
  box: string | null
  why: string | null
  wrong: string | null
  room: string
}

/** Puts `text` in the box with focus, in place of what is there, as typing does. */
async function type(text: string) {
  await browser.evaluate(`document.activeElement.select(); true`)
  if (text) await browser.send('Input.insertText', { text })
  else await browser.press('Backspace')
}

/** Opens JUMP's balloon with the keyboard, from the open room's tile, and checks its box has focus. */
async function openJump() {
  await browser.evaluate(`document.querySelector('.ab-chat-jump').focus(); true`)
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(
      `document.activeElement === document.querySelector('#ab-chat-number')`,
      5000,
    ),
    `the balloon's box has no focus: ${await browser.evaluate(FOCUS)}`,
  )
}

test('past 26 aired, JUMP, a Tab stop after the strip, opens a balloon whose box takes an aired episode’s number, says why it takes no other, and opens the room, its tile focused', async () => {
  for (const size of [PHONE, DESKTOP]) {
    await room('/anime/154587?ep=5', AS.finished, size)
    // The strip's stop, then JUMP, then the room.
    await browser.evaluate(
      `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
    )
    await browser.press('Tab')
    assert.equal(await browser.evaluate(FOCUS), 'Jump to an episode')
    const shut = await browser.evaluate<Balloon>(BALLOON)
    assert.deepEqual(
      { open: shut.open, expanded: shut.expanded },
      { open: false, expanded: 'false' },
    )
    await browser.press('Enter')
    assert.ok(await browser.waitFor(`document.activeElement.id === 'ab-chat-number'`, 5000))
    const opened = {
      open: true,
      name: 'Jump to an episode',
      expanded: 'true',
      controls: true,
      box: 'Episode number, 1 to 28',
      why: '',
      wrong: null,
      room: 'anime:154587:ep:5',
    }
    assert.deepEqual(await browser.evaluate(BALLOON), opened)
    // Nothing typed, 0, past the newest, and not a whole number: each says why, and keeps it open
    // with focus in the box.
    const said: Record<string, unknown> = {}
    for (const text of ['', '0', '29', '2.5', 'abc']) {
      await type(text)
      await browser.press('Enter')
      said[text] = {
        ...(await browser.evaluate<Balloon>(BALLOON)),
        focus: await browser.evaluate(FOCUS),
      }
    }
    const why = (line: string) => ({
      ...opened,
      why: line,
      wrong: 'true',
      focus: 'Episode number, 1 to 28',
    })
    assert.deepEqual(said, {
      '': why('Type an episode number first.'),
      '0': why('Type a number from 1 to 28: those episodes are out.'),
      '29': why('Type a number from 1 to 28: those episodes are out.'),
      '2.5': why('Type a number from 1 to 28: those episodes are out.'),
      abc: why('Type a number from 1 to 28: those episodes are out.'),
    })
    // An aired episode's number, and Go: its room, the balloon closed, focus on its tile.
    await type('12')
    await browser.evaluate(
      `document.querySelector('.ab-chat-picker [role="dialog"] button[type="submit"]').focus(); true`,
    )
    await browser.press('Enter')
    assert.ok(
      await browser.waitFor(`${SCENE}.dataset.room === 'anime:154587:ep:12'`, 5000),
      'Go opened no room 12',
    )
    assert.deepEqual(
      {
        balloon: await browser
          .evaluate<Balloon>(BALLOON)
          .then(({ open, expanded }) => ({ open, expanded })),
        focus: await browser.evaluate(FOCUS),
        pressed: await browser.evaluate(`document.activeElement.getAttribute('aria-pressed')`),
        address: await browser.evaluate(`location.search`),
      },
      {
        balloon: { open: false, expanded: 'false' },
        focus: 'Episode 12',
        pressed: 'true',
        address: '?ep=12',
      },
    )
    // First and Latest, each to its room, its tile focused; 28, the last, in the box too.
    const picked: string[] = []
    for (const name of ['First: Ep 1', 'Latest: Ep 28']) {
      await openJump()
      await browser.evaluate(
        `[...document.querySelectorAll('.ab-chat-picker [role="dialog"] button')].find((button) => button.textContent === ${JSON.stringify(name)}).focus(); true`,
      )
      await browser.press('Enter')
      assert.ok(
        await browser.waitFor(`!document.querySelector('.ab-chat-picker [role="dialog"]')`, 5000),
      )
      picked.push(
        `${await browser.evaluate(`${SCENE}.dataset.room`)} ${await browser.evaluate(FOCUS)}`,
      )
    }
    await openJump()
    await type('28')
    await browser.press('Enter')
    assert.ok(
      await browser.waitFor(`!document.querySelector('.ab-chat-picker [role="dialog"]')`, 5000),
    )
    picked.push(
      `${await browser.evaluate(`${SCENE}.dataset.room`)} ${await browser.evaluate(FOCUS)}`,
    )
    assert.deepEqual(picked, [
      'anime:154587:ep:1 Episode 1',
      'anime:154587:ep:28 Episode 28, last',
      'anime:154587:ep:28 Episode 28, last',
    ])
  }
})

test('Esc closes JUMP’s balloon and gives focus back to JUMP, the card staying open; so does JUMP; a press outside it or focus gone elsewhere closes it too', async () => {
  await room('/anime/154587?ep=5', AS.finished, DESKTOP)
  const shut = async () => ({
    ...(await browser
      .evaluate<Balloon>(BALLOON)
      .then(({ open, expanded }) => ({ open, expanded }))),
    focus: await browser.evaluate(FOCUS),
    card: await browser.evaluate(`Boolean(document.querySelector('dialog.ab-card[open]'))`),
  })
  const seen: Record<string, unknown> = {}
  // Esc, from the box and from Go.
  await openJump()
  await type('7')
  await browser.press('Escape')
  seen['Esc in the box'] = await shut()
  await openJump()
  await browser.press('Tab')
  await browser.press('Escape')
  seen['Esc on Go'] = await shut()
  // JUMP pressed again.
  await openJump()
  await browser.press('Tab', true)
  await browser.press('Enter')
  seen['JUMP again'] = await shut()
  // Tab on past its last button, to the room's next stop (the room is empty: its one button).
  await openJump()
  for (let i = 0; i < 3; i++) await browser.press('Tab')
  assert.equal(await browser.evaluate(FOCUS), 'Latest: Ep 28')
  await browser.press('Tab')
  seen['Tab out'] = await shut()
  // A press on the room, outside the balloon.
  await openJump()
  const { x, y } = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const room = document.querySelector('.ab-chat-room').getBoundingClientRect()
    return { x: room.left + 20, y: room.bottom - 20 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased'])
    await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  seen['a press outside'] = { ...(await shut()), focus: undefined }
  assert.deepEqual(seen, {
    'Esc in the box': { open: false, expanded: 'false', focus: 'Jump to an episode', card: true },
    'Esc on Go': { open: false, expanded: 'false', focus: 'Jump to an episode', card: true },
    'JUMP again': { open: false, expanded: 'false', focus: 'Jump to an episode', card: true },
    'Tab out': {
      open: false,
      expanded: 'false',
      focus: 'Be the first to say something.',
      card: true,
    },
    'a press outside': { open: false, expanded: 'false', focus: undefined, card: true },
  })
  // A press inside the balloon, on its heading, keeps it open.
  await openJump()
  const head = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const { left, top, height } = document.querySelector('#ab-chat-jumping').getBoundingClientRect()
    return { x: left + 4, y: top + height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased'])
    await browser.send('Input.dispatchMouseEvent', { type, ...head, button: 'left', clickCount: 1 })
  assert.equal((await browser.evaluate<Balloon>(BALLOON)).open, true, 'a press inside closed it')
})

test('a title of 26 aired or fewer has no JUMP', async () => {
  await room('/anime/1?ep=5', AS.finished)
  assert.equal(await browser.evaluate(`document.querySelectorAll('.ab-chat-jump').length`), 0)
})

// The strip as it is past 100 aired: the first and last tiles shown, BACK and MORE by their names
// or none, SOON or none, and the open room's tile.
const HUNDRED = `(() => {
  const name = (part) => part?.getAttribute('aria-label') ?? null
  const tiles = [...document.querySelectorAll('.ab-chat-tiles > button:not(.ab-chat-step)')]
  return {
    shown: name(tiles[0]) + ' to ' + name(tiles.at(-1)),
    count: tiles.length,
    back: name(document.querySelector('.ab-chat-tiles > .ab-chat-step:first-child')),
    more: name(document.querySelector('.ab-chat-tiles > .ab-chat-step:last-child')),
    soon: document.querySelector('.ab-chat-soon')?.textContent.replace(/SOON|EP\\d+/g, '').trim() ?? null,
    pressed: name(document.querySelector('.ab-chat-tiles [aria-pressed="true"]')),
  }
})()`

test('past 100 aired, the strip holds one hundred at a time, the open room’s, an airing title’s newest, or the first; BACK and MORE at its ends', async () => {
  const seen: Record<string, unknown> = {}
  for (const [path, how] of [
    ['/anime/1?ep=1152', AS.long],
    ['/anime/1?ep=all', AS.long],
    ['/anime/1?ep=150', AS.long],
    ['/anime/1?ep=100', AS.long],
    ['/anime/1?ep=101', AS.long],
    ['/anime/1?ep=all', AS.hundred],
    ['/anime/1?ep=all', AS.hundredOne],
    ['/anime/1?ep=101', AS.hundredOne],
  ] as const) {
    await room(path, how)
    seen[`${path}, ${how.episodes ?? 1180}`] = await browser.evaluate(HUNDRED)
  }
  assert.deepEqual(seen, {
    '/anime/1?ep=1152, 1180': {
      shown: 'Episode 1101 to Episode 1180, newest',
      count: 80,
      back: 'Back: episodes 1001 to 1100',
      more: null,
      soon: 'Episode 1181, not out yet',
      pressed: 'Episode 1152',
    },
    '/anime/1?ep=all, 1180': {
      shown: 'Episode 1101 to Episode 1180, newest',
      count: 80,
      back: 'Back: episodes 1001 to 1100',
      more: null,
      soon: 'Episode 1181, not out yet',
      pressed: null,
    },
    '/anime/1?ep=150, 1180': {
      shown: 'Episode 101 to Episode 200',
      count: 100,
      back: 'Back: episodes 1 to 100',
      more: 'More: episodes 201 to 300',
      soon: null,
      pressed: 'Episode 150',
    },
    '/anime/1?ep=100, 1180': {
      shown: 'Episode 1 to Episode 100',
      count: 100,
      back: null,
      more: 'More: episodes 101 to 200',
      soon: null,
      pressed: 'Episode 100',
    },
    '/anime/1?ep=101, 1180': {
      shown: 'Episode 101 to Episode 200',
      count: 100,
      back: 'Back: episodes 1 to 100',
      more: 'More: episodes 201 to 300',
      soon: null,
      pressed: 'Episode 101',
    },
    '/anime/1?ep=all, 100': {
      shown: 'Episode 1 to Episode 100, last',
      count: 100,
      back: null,
      more: null,
      soon: null,
      pressed: null,
    },
    '/anime/1?ep=all, 101': {
      shown: 'Episode 1 to Episode 100',
      count: 100,
      back: null,
      more: 'More: episodes 101 to 101',
      soon: null,
      pressed: null,
    },
    '/anime/1?ep=101, 101': {
      shown: 'Episode 101, last to Episode 101, last',
      count: 1,
      back: 'Back: episodes 1 to 100',
      more: null,
      soon: null,
      pressed: 'Episode 101, last',
    },
  })
})

test('MORE and BACK show the next and the last hundred, focus on its first or last tile; the balloon has a button for each hundred, which the strip then shows', async () => {
  await room('/anime/1?ep=150', AS.long)
  const steps: string[] = []
  const note = async (step: string) =>
    steps.push(
      `${step}: ${await browser.evaluate(FOCUS)}; ${(await browser.evaluate<{ shown: string }>(HUNDRED)).shown}`,
    )
  // The arrow keys reach MORE at the strip's end, and BACK at its start, after General.
  await browser.evaluate(
    `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
  )
  await browser.press('End')
  await note('End')
  await browser.press('Enter')
  await note('Enter')
  await browser.press('Home')
  await browser.press('ArrowRight')
  await note('Home, Right')
  await browser.press('Enter')
  await note('Enter')
  assert.deepEqual(steps, [
    'End: More: episodes 201 to 300; Episode 101 to Episode 200',
    'Enter: Episode 201; Episode 201 to Episode 300',
    'Home, Right: Back: episodes 101 to 200; Episode 201 to Episode 300',
    'Enter: Episode 200; Episode 101 to Episode 200',
  ])
  // The room stays as it was, episode 150.
  assert.equal(await browser.evaluate(`${SCENE}.dataset.room`), 'anime:1:ep:150')

  // The balloon's hundreds: one button each, the one shown pressed; the arrow keys move among them.
  await openJump()
  const hundreds = await browser.evaluate<string[]>(
    `[...document.querySelectorAll('.ab-chat-picker [role="dialog"] [role="group"] button')].map((button) => button.getAttribute('aria-label') + (button.getAttribute('aria-pressed') === 'true' ? ' (pressed)' : '') + ' ' + button.textContent)`,
  )
  assert.deepEqual(
    hundreds,
    Array.from({ length: 12 }, (_, i) => {
      const from = i * 100 + 1
      const to = Math.min(1180, i * 100 + 100)
      return `${from}-${to}: episodes ${from} to ${to}${i === 1 ? ' (pressed)' : ''} ${from}-${to}`
    }),
  )
  assert.equal(
    await browser.evaluate(
      `document.querySelector('.ab-chat-picker [role="dialog"] [role="group"]').getAttribute('aria-label')`,
    ),
    'Show a hundred',
  )
  await browser.evaluate(
    `document.querySelector('.ab-chat-picker [role="dialog"] [aria-pressed="true"]').focus(); true`,
  )
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight'] as const)
    await browser.press(key)
  assert.equal(await browser.evaluate(FOCUS), '501-600: episodes 501 to 600')
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(`!document.querySelector('.ab-chat-picker [role="dialog"]')`, 5000),
  )
  assert.deepEqual(
    {
      focus: await browser.evaluate(FOCUS),
      shown: (await browser.evaluate<{ shown: string }>(HUNDRED)).shown,
      room: await browser.evaluate(`${SCENE}.dataset.room`),
    },
    { focus: 'Episode 501', shown: 'Episode 501 to Episode 600', room: 'anime:1:ep:150' },
  )
  // JUMP's box takes the newest, 1180, and not 1181, which isn't out.
  await openJump()
  await type('1181')
  await browser.press('Enter')
  assert.equal(
    (await browser.evaluate<Balloon>(BALLOON)).why,
    'Type a number from 1 to 1180: those episodes are out.',
  )
  await type('1180')
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`${SCENE}.dataset.room === 'anime:1:ep:1180'`, 5000))
  assert.deepEqual(
    {
      focus: await browser.evaluate(FOCUS),
      shown: (await browser.evaluate<{ shown: string }>(HUNDRED)).shown,
    },
    { focus: 'Episode 1180, newest', shown: 'Episode 1101 to Episode 1180, newest' },
  )
})

// The strip's Tab stops, by name (one, always), and whether the focused tile is whole in the row,
// clear of the fade, and of the mouse's arrow, at an edge with more beyond it (CLEAR px: the
// arrow reaches 32 px into the row with its shadow, the fade 22).
const CLEAR = 32
const STOP = `(() => {
  const named = (part) => part.getAttribute('aria-label') ?? part.querySelector('b').textContent
  const tile = document.activeElement
  const strip = document.querySelector('.ab-chat-tiles')
  const row = strip.getBoundingClientRect()
  const box = tile.getBoundingClientRect()
  return {
    stops: [...document.querySelectorAll('.ab-chat-general, .ab-chat-tiles > *')].filter((part) => part.getAttribute('tabindex') === '0').map(named),
    clear: !strip.contains(tile) || (box.left >= row.left + (strip.hasAttribute('data-back') ? ${CLEAR} : 0) - 0.5 && box.right <= row.right - (strip.hasAttribute('data-on') ? ${CLEAR} : 0) + 0.5),
  }
})()`

/** Watches, from now, for focus ever falling to the page's body, a frame at a time. */
const watchBody = () =>
  browser.evaluate(`(() => {
    window.__body = false
    const look = () => {
      if (document.activeElement === document.body) window.__body = true
      window.__looking = requestAnimationFrame(look)
    }
    cancelAnimationFrame(window.__looking)
    look()
    return true
  })()`)

test('after BACK, MORE, a balloon hundred or the arrow keys, the strip has one Tab stop, the tile focus came to; Tab out and back lands on it, and the focused tile is clear of the fades', async () => {
  await room('/anime/1?ep=150', AS.long)
  const seen: Record<string, unknown> = {}
  const note = async (step: string) => {
    const now = await browser.evaluate<{ stops: string[]; clear: boolean }>(STOP)
    const focus = await browser.evaluate<string>(FOCUS)
    // Tab out, to JUMP, and back.
    await browser.press('Tab')
    const out = await browser.evaluate<string>(FOCUS)
    await browser.press('Tab', true)
    seen[step] = { ...now, focus, out, back: await browser.evaluate<string>(FOCUS) }
    // Back where it was, for the next step.
    await browser.evaluate(
      `[...document.querySelectorAll('.ab-chat-tiles > button')].find((tile) => tile.getAttribute('aria-label') === ${JSON.stringify(focus)})?.focus(); true`,
    )
  }
  await browser.evaluate(
    `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
  )
  await browser.press('ArrowLeft')
  await note('ArrowLeft')
  await browser.press('End')
  await browser.press('Enter')
  await note('MORE')
  await browser.press('Home')
  await browser.press('ArrowRight')
  await browser.press('Enter')
  await note('BACK')
  await openJump()
  await browser.evaluate(
    `[...document.querySelectorAll('.ab-chat-picker [role="dialog"] [role="group"] button')][7].focus(); true`,
  )
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(`!document.querySelector('.ab-chat-picker [role="dialog"]')`, 5000),
  )
  await note('a hundred')
  const step = (stop: string, focus: string) => ({
    stops: [stop],
    clear: true,
    focus,
    out: 'Jump to an episode',
    back: stop,
  })
  // The stop follows focus (a roving tabindex): kept on the open room's tile, Tab from a tile
  // before it went on to it, a second stop in the strip.
  assert.deepEqual(seen, {
    ArrowLeft: step('Episode 149', 'Episode 149'),
    MORE: step('Episode 201', 'Episode 201'),
    BACK: step('Episode 200', 'Episode 200'),
    'a hundred': step('Episode 701', 'Episode 701'),
  })
})

test('a room picked in the balloon shows its own hundred, its tile pressed and focused, whatever hundred BACK or MORE showed before, and focus never falls to the page', async () => {
  const seen: Record<string, unknown> = {}
  const state = async () => ({
    room: await browser.evaluate(`${SCENE}.dataset.room`),
    shown: (await browser.evaluate<{ shown: string }>(HUNDRED)).shown,
    pressed: (await browser.evaluate<{ pressed: string | null }>(HUNDRED)).pressed,
    focus: await browser.evaluate(FOCUS),
    body: await browser.evaluate(`window.__body`),
  })
  /** From the open room's tile, End and Enter (MORE) or Home, Right and Enter (BACK). */
  const away = async (way: 'more' | 'back') => {
    await browser.evaluate(
      `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
    )
    if (way === 'more') await browser.press('End')
    else {
      await browser.press('Home')
      await browser.press('ArrowRight')
    }
    await browser.press('Enter')
  }
  /** Picks in the balloon by `how`: a number typed, or First or Latest. */
  const pick = async (how: string) => {
    await openJump()
    if (/^\d+$/.test(how)) {
      await type(how)
      await browser.press('Enter')
    } else {
      await browser.evaluate(
        `[...document.querySelectorAll('.ab-chat-picker [role="dialog"] button')].find((button) => button.textContent === ${JSON.stringify(how)}).focus(); true`,
      )
      await browser.press('Enter')
    }
    assert.ok(
      await browser.waitFor(`!document.querySelector('.ab-chat-picker [role="dialog"]')`, 5000),
    )
    await browser.evaluate(FRAMES)
  }
  // The open room picked again, from another hundred: by its number, First and Latest.
  for (const [path, way, how] of [
    ['/anime/1?ep=5', 'more', '5'],
    ['/anime/1?ep=1', 'more', 'First: Ep 1'],
    ['/anime/1?ep=1180', 'back', 'Latest: Ep 1180'],
  ] as const) {
    await room(path, AS.long)
    await away(way)
    await watchBody()
    await pick(how)
    seen[`${path}, ${way}, ${how}`] = await state()
  }
  // Another room, then the first again: the hundred BACK or MORE showed in it never comes back.
  await room('/anime/1?ep=5', AS.long)
  await away('more')
  await pick('150')
  await watchBody()
  await pick('5')
  seen['/anime/1?ep=5, more, 150, then 5'] = await state()
  const at = (episode: number, shown: string, pressed = `Episode ${episode}`) => ({
    room: `anime:1:ep:${episode}`,
    shown,
    pressed,
    focus: pressed,
    body: false,
  })
  assert.deepEqual(seen, {
    '/anime/1?ep=5, more, 5': at(5, 'Episode 1 to Episode 100'),
    '/anime/1?ep=1, more, First: Ep 1': at(1, 'Episode 1 to Episode 100'),
    '/anime/1?ep=1180, back, Latest: Ep 1180': at(
      1180,
      'Episode 1101 to Episode 1180, newest',
      'Episode 1180, newest',
    ),
    '/anime/1?ep=5, more, 150, then 5': at(5, 'Episode 1 to Episode 100'),
  })
})

test('JUMP’s balloon fits inside the card on a small phone, all 12 of One Piece’s hundreds in reach', async () => {
  await room('/anime/1?ep=150', AS.long, { width: 360, height: 640, phone: true })
  await openJump()
  // The last hundred, brought into view as the arrow keys reach it.
  await browser.evaluate(
    `document.querySelector('.ab-chat-picker [role="dialog"] [aria-pressed="true"]').focus(); true`,
  )
  await browser.press('End')
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const sheet = document.querySelector('dialog.ab-card[open] .ab-sheet').getBoundingClientRect()
      const inside = (part) => {
        const { left, right, top, bottom } = part.getBoundingClientRect()
        return left >= sheet.left - 0.5 && right <= sheet.right + 0.5 && top >= 0 && bottom <= Math.min(sheet.bottom, innerHeight) + 0.5
      }
      const balloon = document.querySelector('.ab-chat-picker [role="dialog"]')
      const last = document.activeElement
      const group = last.parentElement.getBoundingClientRect()
      const box = last.getBoundingClientRect()
      return {
        balloon: inside(balloon),
        focus: last.getAttribute('aria-label'),
        shown: box.top >= group.top - 0.5 && box.bottom <= group.bottom + 0.5 && inside(last),
      }
    })()`),
    { balloon: true, focus: '1101-1180: episodes 1101 to 1180', shown: true },
  )
})

// Whether the part with focus is whole and in reach: at least 44 px either way, and its focus
// ring (its outline's width and offset around it) inside every box that would cut it off (each
// scrolling or clipping box around it, the card's sheet), clear of the strip's fades and arrows at
// an edge with more beyond it; and whether the card itself is scrolled.
const REACH = `(() => {
  const part = document.activeElement
  const style = getComputedStyle(part)
  const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
  const box = part.getBoundingClientRect()
  const cut = []
  const sheet = document.querySelector('dialog.ab-card[open] .ab-sheet')
  for (let up = part.parentElement; up && up !== document.body; up = up.parentElement) {
    const over = getComputedStyle(up)
    if (up !== sheet && over.overflowX === 'visible' && over.overflowY === 'visible') continue
    const edge = up.getBoundingClientRect()
    const back = up.hasAttribute('data-back') ? ${CLEAR} : 0
    const on = up.hasAttribute('data-on') ? ${CLEAR} : 0
    if (box.left - ring < edge.left + back - 0.5 || box.right + ring > edge.right - on + 0.5 || box.top - ring < edge.top - 0.5 || box.bottom + ring > edge.bottom + 0.5)
      cut.push(up.className || up.localName)
  }
  return {
    size: part.offsetWidth >= 44 && part.offsetHeight >= 44 ? 'at least 44' : part.offsetWidth + ' x ' + part.offsetHeight,
    ring: style.outlineStyle + ' ' + style.outlineWidth,
    cut,
    cardScrolled: document.querySelector('dialog.ab-card[open]').scrollTop,
  }
})()`

test('on a 360 px phone a four-digit tile, BACK, MORE, JUMP and each of the balloon’s buttons is 44 px or more, its focus ring whole', async () => {
  await room('/anime/1?ep=1050', AS.long, { width: 360, height: 640, phone: true })
  const seen: Record<string, unknown> = {}
  const note = async () => {
    await browser.evaluate(FRAMES)
    seen[await browser.evaluate<string>(FOCUS)] = await browser.evaluate(REACH)
  }
  await browser.evaluate(
    `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
  )
  await browser.press('ArrowRight')
  await note()
  await browser.press('End')
  await note()
  await browser.press('Home')
  await browser.press('ArrowRight')
  await note()
  await browser.press('ArrowRight')
  await note()
  await browser.press('Tab')
  await note()
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`document.activeElement.id === 'ab-chat-number'`, 5000))
  for (let i = 0; i < 4; i++) {
    await browser.press('Tab')
    await note()
  }
  const whole = { size: 'at least 44', ring: 'solid 4px', cut: [], cardScrolled: 0 }
  assert.deepEqual(seen, {
    'Episode 1051': whole,
    'More: episodes 1101 to 1180': whole,
    'Back: episodes 901 to 1000': whole,
    'Episode 1001': whole,
    'Jump to an episode': whole,
    Go: whole,
    'First: Ep 1': whole,
    'Latest: Ep 1180': whole,
    '1001-1100: episodes 1001 to 1100': whole,
  })
})

test('past 12 hundreds, as at 2,800 episodes, the balloon stays inside the card on a 360 px phone, its hundreds scrolling: each one in reach by the arrow keys, the card never scrolled', async () => {
  await room('/anime/1?ep=2750', AS.longest, { width: 360, height: 640, phone: true })
  await openJump()
  const inside = `(() => {
    const sheet = document.querySelector('dialog.ab-card[open] .ab-sheet').getBoundingClientRect()
    const { left, right, top, bottom } = document.querySelector('.ab-chat-picker [role="dialog"]').getBoundingClientRect()
    return left >= sheet.left - 0.5 && right <= sheet.right + 0.5 && top >= 0 && bottom <= Math.min(sheet.bottom, innerHeight) + 0.5
  })()`
  assert.equal(await browser.evaluate(inside), true, 'the balloon reaches past the card')
  // Into the hundreds by Tab, at the one shown, then along them to the first and on to the last.
  for (let i = 0; i < 4; i++) await browser.press('Tab')
  const seen: string[] = []
  const note = async () => {
    await browser.evaluate(FRAMES)
    const { cut, cardScrolled } = await browser.evaluate<{ cut: string[]; cardScrolled: number }>(
      REACH,
    )
    const name = await browser.evaluate<string>(FOCUS)
    seen.push(
      cut.length || cardScrolled
        ? `${name}: cut by ${cut.join(', ')}, the card scrolled ${cardScrolled}`
        : name,
    )
  }
  await note()
  await browser.press('Home')
  await note()
  for (let i = 1; i < 28; i++) {
    await browser.press('ArrowRight')
    await note()
  }
  assert.deepEqual(seen, [
    '2701-2800: episodes 2701 to 2800',
    ...Array.from(
      { length: 28 },
      (_, i) => `${i * 100 + 1}-${i * 100 + 100}: episodes ${i * 100 + 1} to ${i * 100 + 100}`,
    ),
  ])
  assert.equal(await browser.evaluate(inside), true, 'the balloon reaches past the card')
})

test('in a contrast theme the hundred shown is outlined and underlined among the balloon’s hundreds, as the open tile is', async () => {
  await room('/anime/1?ep=150', AS.long, DESKTOP)
  await openJump()
  await browser.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value: 'reduce' },
      { name: 'forced-colors', value: 'active' },
    ],
  })
  try {
    const looks = await browser.evaluate<{ pressed: boolean; border: string; line: string }[]>(
      `[...document.querySelectorAll('.ab-chat-picker [role="dialog"] [role="group"] button')].map((button) => ({ pressed: button.getAttribute('aria-pressed') === 'true', border: getComputedStyle(button).borderTopColor, line: getComputedStyle(button).textDecorationLine }))`,
    )
    const pressed = looks.filter((look) => look.pressed)
    const others = looks.filter((look) => !look.pressed)
    assert.deepEqual(
      {
        pressed: pressed.length,
        line: pressed[0]?.line,
        border: others.every(({ border }) => border !== pressed[0]?.border),
        others: [...new Set(others.map(({ line }) => line))],
      },
      { pressed: 1, line: 'underline', border: true, others: ['none'] },
    )
  } finally {
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'forced-colors', value: 'none' },
      ],
    })
  }
})

test('an airing title opened at a middle episode on a phone scrolls its row to that tile, clear of the fades', async () => {
  await room('/anime/1?ep=8', AS.airing)
  assert.deepEqual(
    await browser.evaluate(`(() => {
      const strip = document.querySelector('.ab-chat-tiles')
      const row = strip.getBoundingClientRect()
      const tile = strip.querySelector('[aria-pressed="true"]')
      const box = tile.getBoundingClientRect()
      return {
        name: tile.getAttribute('aria-label'),
        scrolled: strip.scrollLeft > 0,
        clear: box.left >= row.left + (strip.hasAttribute('data-back') ? ${CLEAR} : 0) && box.right <= row.right - (strip.hasAttribute('data-on') ? ${CLEAR} : 0),
      }
    })()`),
    { name: 'Episode 8', scrolled: true, clear: true },
  )
})

// Each sticker drawn: what it says, whether its box is whole inside the row's (its scroller cuts
// off what passes its edge), and whether a press at its middle finds it, nothing over it.
const STICKERS_SHOWN = `[...document.querySelectorAll('.ab-chat-tiles i')].map((sticker) => {
  const row = sticker.closest('.ab-chat-tiles').getBoundingClientRect()
  const { left, right, top, bottom } = sticker.getBoundingClientRect()
  const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
  return {
    says: sticker.textContent,
    whole: left >= row.left - 0.5 && right <= row.right + 0.5 && top >= row.top - 0.5 && bottom <= row.bottom + 0.5,
    seen: Boolean(hit && sticker.contains(hit)),
  }
})`

test('NEW!, SOON and FIN show whole inside the row, never cut off by it nor covered, by touch and with a mouse', async () => {
  const seen: Record<string, unknown> = {}
  for (const touch of [true, false]) {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 5 })
    try {
      for (const [path, how] of [
        ['/anime/1?ep=all', AS.airing],
        ['/anime/1?ep=12', AS.airing],
        ['/anime/154587?ep=28', AS.finished],
        ['/anime/154587?ep=all', AS.finished],
      ] as const) {
        await room(path, how)
        // To the newest end, where the stickers are.
        await browser.evaluate(
          `(() => { const strip = document.querySelector('.ab-chat-tiles'); strip.scrollLeft = strip.scrollWidth; return true })()`,
        )
        await browser.evaluate(FRAMES)
        seen[`${path} ${touch ? 'by touch' : 'with a mouse'}`] =
          await browser.evaluate(STICKERS_SHOWN)
      }
    } finally {
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    }
  }
  const whole = (...says: string[]) => says.map((word) => ({ says: word, whole: true, seen: true }))
  assert.deepEqual(seen, {
    '/anime/1?ep=all by touch': whole('NEW!', 'SOON'),
    '/anime/1?ep=12 by touch': whole('NEW!', 'SOON'),
    '/anime/154587?ep=28 by touch': whole('FIN'),
    '/anime/154587?ep=all by touch': whole('FIN'),
    '/anime/1?ep=all with a mouse': whole('NEW!', 'SOON'),
    '/anime/1?ep=12 with a mouse': whole('NEW!', 'SOON'),
    '/anime/154587?ep=28 with a mouse': whole('FIN'),
    '/anime/154587?ep=all with a mouse': whole('FIN'),
  })
})

// On a phone, by touch: the episode tiles whole in the row, each box inside it, clear of a fade
// at an edge with more beyond it (22 px).
const WHOLE = `(() => {
  const strip = document.querySelector('.ab-chat-tiles')
  const row = strip.getBoundingClientRect()
  const back = strip.hasAttribute('data-back') ? 22 : 0
  const on = strip.hasAttribute('data-on') ? 22 : 0
  return [...strip.querySelectorAll('.ab-chat-tile[aria-label^="Episode"]')].filter((tile) => {
    const { left, right } = tile.getBoundingClientRect()
    return left >= row.left + back - 0.5 && right <= row.right - on + 0.5
  }).length
})()`

test('on a 390 px phone, by touch, how many episode tiles show whole: two-digit, three-digit and four-digit numbers', async () => {
  const seen: Record<string, number> = {}
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    for (const [path, how] of [
      ['/anime/154587?ep=5', AS.finished],
      ['/anime/154587?ep=28', AS.finished],
      ['/anime/154587?ep=all', AS.finished],
      ['/anime/1?ep=150', AS.long],
      ['/anime/1?ep=1150', AS.long],
    ] as const) {
      await room(path, how)
      await browser.evaluate(FRAMES)
      seen[path] = await browser.evaluate<number>(WHOLE)
    }
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
  // Fewer than five whole, the fades taking a part of the tiles at an edge with more beyond it,
  // and three- and four-digit tiles wider (measured in review round 1, 2026-12-07, and reported:
  // the strip was not redesigned for it). Held at what holds, as the least each must show; five
  // show at least in half (chat-scene.e2e.ts) for Frieren's two-digit tiles.
  const least = {
    '/anime/154587?ep=5': 3,
    '/anime/154587?ep=28': 4,
    '/anime/154587?ep=all': 4,
    '/anime/1?ep=150': 2,
    '/anime/1?ep=1150': 3,
  }
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(seen).map(([path, count]) => [
        path,
        count >= least[path as keyof typeof least],
      ]),
    ),
    Object.fromEntries(Object.keys(least).map((path) => [path, true])),
    JSON.stringify(seen),
  )
})

test('a room left and opened again by the browser’s Back shows its own hundred, never the one MORE showed in it before', async () => {
  await room('/anime/1?ep=5', AS.long)
  await browser.evaluate(
    `document.querySelector('.ab-chat-tile[aria-pressed="true"]').focus(); true`,
  )
  await browser.press('End')
  await browser.press('Enter')
  assert.equal(
    (await browser.evaluate<{ shown: string }>(HUNDRED)).shown,
    'Episode 101 to Episode 200',
  )
  // Episode 150 at an entry of its own, as a link to it would add, and Back to episode 5.
  await browser.evaluate(
    `history.pushState(history.state, '', '/anime/1?ep=150'); dispatchEvent(new PopStateEvent('popstate', { state: history.state })); true`,
  )
  assert.ok(await browser.waitFor(`${SCENE}.dataset.room === 'anime:1:ep:150'`, 5000))
  await browser.evaluate(`history.back(); true`)
  assert.ok(await browser.waitFor(`${SCENE}.dataset.room === 'anime:1:ep:5'`, 5000))
  await browser.evaluate(FRAMES)
  const { shown, pressed } = await browser.evaluate<{ shown: string; pressed: string | null }>(
    HUNDRED,
  )
  assert.deepEqual({ shown, pressed }, { shown: 'Episode 1 to Episode 100', pressed: 'Episode 5' })
})

// JUMP's balloon as drawn: whether it is inside the card's sheet and the window; each of its
// buttons and its box under 44 px; each label wider than its button; each button whose middle is in
// view (in its scroller, for a hundred) with something else over it; whether the hundreds'
// scroller draws an edge at its top and its foot, so that a row it cuts reads as scrolled, not as
// one button over another; and whether the card is scrolled.
const BALLOON_DRAWN = `(() => {
  const balloon = document.querySelector('.ab-chat-picker [role="dialog"]')
  const sheet = document.querySelector('dialog.ab-card[open] .ab-sheet').getBoundingClientRect()
  const box = balloon.getBoundingClientRect()
  const group = balloon.querySelector('[role="group"]')
  const view = group.getBoundingClientRect()
  const parts = [...balloon.querySelectorAll('button, input')]
  const name = (part) => part.getAttribute('aria-label') ?? part.textContent ?? part.id
  const style = getComputedStyle(group)
  return {
    inside: box.left >= sheet.left - 0.5 && box.right <= sheet.right + 0.5 && box.top >= 0 && box.bottom <= Math.min(sheet.bottom, innerHeight) + 0.5,
    small: parts.filter((part) => part.offsetWidth < 44 || part.offsetHeight < 44).map(name),
    cut: parts.filter((part) => part.scrollWidth > part.clientWidth).map(name),
    covered: parts.filter((part) => {
      const { left, right, top, bottom } = part.getBoundingClientRect()
      const x = (left + right) / 2, y = (top + bottom) / 2
      if (group.contains(part) && (y < view.top || y > view.bottom)) return false
      const hit = document.elementFromPoint(x, y)
      return !(hit && part.contains(hit))
    }).map(name),
    edges: parseFloat(style.borderTopWidth) >= 2 && parseFloat(style.borderBottomWidth) >= 2 && style.borderTopStyle !== 'none' && style.borderBottomStyle !== 'none',
    cardScrolled: document.querySelector('dialog.ab-card[open]').scrollTop,
  }
})()`

test('JUMP’s balloon fits and reads cleanly at 320, 360, 390 and 1440 px: inside the card, each label inside its button, nothing over a button, 44 px, an edge to the hundreds’ scroller, and every focus ring whole', async () => {
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const size of [
    { width: 320, height: 568, phone: true },
    { width: 320, height: 720, phone: true },
    { width: 360, height: 640, phone: true },
    { width: 390, height: 844, phone: true },
    DESKTOP,
  ]) {
    const where = `${size.width} x ${size.height}`
    // The hundred shown the last, as at One Piece's newest, its hundreds scrolled to their foot.
    await room('/anime/1?ep=1152', AS.long, size)
    await openJump()
    await browser.evaluate(FRAMES)
    seen[where] = await browser.evaluate(BALLOON_DRAWN)
    want[where] = { inside: true, small: [], cut: [], covered: [], edges: true, cardScrolled: 0 }
    // Every focus ring in the balloon whole: by Tab to the hundreds, then along them.
    const rings: string[] = []
    const note = async () => {
      await browser.evaluate(FRAMES)
      const { cut, cardScrolled } = await browser.evaluate<{ cut: string[]; cardScrolled: number }>(
        REACH,
      )
      if (cut.length || cardScrolled)
        rings.push(
          `${await browser.evaluate(FOCUS)}: cut by ${cut.join(', ')}, the card scrolled ${cardScrolled}`,
        )
    }
    for (let i = 0; i < 4; i++) {
      await browser.press('Tab')
      await note()
    }
    await browser.press('Home')
    await note()
    for (let i = 1; i < 12; i++) {
      await browser.press('ArrowRight')
      await note()
    }
    seen[`${where}, rings`] = rings
    want[`${where}, rings`] = []
  }
  assert.deepEqual(seen, want)
})

test('JUMP’s box, Go and every hundred stay inside the balloon, and the balloon inside the card, at 320, 360, 390 and 430 px, even as Safari draws an empty box wider than Chrome', async () => {
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const size of [
    { width: 320, height: 568, phone: true },
    { width: 360, height: 640, phone: true },
    { width: 390, height: 844, phone: true },
    { width: 430, height: 932, phone: true },
  ]) {
    await room('/anime/1?ep=150', AS.long, size)
    await openJump()
    // Safari's empty text box is wider than Chrome's (seen on an iPhone, 430 wide, as in #58): a
    // box of 40 characters stands in for it.
    await browser.evaluate(`document.querySelector('#ab-chat-number').size = 40; true`)
    await browser.evaluate(FRAMES)
    seen[`${size.width} x ${size.height}`] = await browser.evaluate(`(() => {
      // The balloon's content box, inside its inked border and its padding: its parts lie within it,
      // never spilling onto either. And the balloon within the strip's group, the card's content.
      const balloon = document.querySelector('.ab-chat-picker [role="dialog"]')
      const border = balloon.getBoundingClientRect()
      const style = getComputedStyle(balloon)
      const inset = (side) => parseFloat(style['border' + side + 'Width']) + parseFloat(style['padding' + side])
      const content = { left: border.left + inset('Left'), right: border.right - inset('Right') }
      const picker = document.querySelector('.ab-chat-picker').getBoundingClientRect()
      const within = (box, outer) => box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5
      return {
        balloon: within(border, picker),
        out: [...balloon.querySelectorAll('input, button')].filter((part) => !within(part.getBoundingClientRect(), content)).map((part) => part.getAttribute('aria-label') ?? part.textContent ?? part.id),
      }
    })()`)
    want[`${size.width} x ${size.height}`] = { balloon: true, out: [] }
  }
  assert.deepEqual(seen, want)
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
