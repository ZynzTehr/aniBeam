// Posting (the Phase 7 plan's PR 4, item 3, fixed choice 20 and D18), and the phase's "done when":
// two Chromes on Frieren's episode 5, one signed in with the dev sign-in and one signed out; the
// signed-in one posts, the signed-out one reads it within a second, and the sender sees it once.
// Then the composer's own rules: Shift and Enter make a line, a 6th message within 10 s waits and
// Post comes back, 500 emoji send and 501 are stopped before sending, a blocked word keeps the
// text, and an input method's Enter picks its word and sends nothing. Then the iPhone fit (item 5): on a phone, the card following the room the keyboard leaves
// while the text box has focus, and the text box and Post inside the room's width. And core flow 3 by keyboard alone (item 8), from a title's page to
// a posted message read in the signed-out window. No check signs in with Google. The pages' chat
// is the file's own chat server (see chatServer.ts); each check signs in as a name of its own, as
// the limit of 5 messages in 10 s counts per user.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, type Answer } from './browser.ts'
import { ChatServer } from './chatServer.ts'
import { copyIn } from './recordings.ts'

let server: ChatServer
// The Chrome that posts, signed in, and the one that reads, signed out.
let poster: Browser
let reader: Browser
before(async () => {
  server = await ChatServer.start()
  await server.seed(ROOM, 'nao', 'Who else cried?')
  await server.seed(BEBOP_ROOM, 'nao', 'See you, space cowboy.')
  // One after the other: Chromes started at the same moment, beside other files' own, have failed
  // to start here.
  poster = await Browser.open()
  reader = await Browser.open()
  await Promise.all([server.use(poster), server.use(reader)])
  // Only Frieren's own answer is recorded (title-154587.json), so Cowboy Bebop's, asked for at its
  // address, is its list's copy, with the status the room rules need.
  await poster.rewriteAniList(({ request }: Answer) =>
    request.query === QUERIES.title && request.variables.id === BEBOP.id
      ? { status: 200, body: { data: { Media: { ...BEBOP, status: 'FINISHED' } } } }
      : null,
  )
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
const BEBOP: Media = copyIn('list-12', 1)!
const BEBOP_ROOM = 'anime:1:ep:5'
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844, phone: true }
const SHEET = `document.querySelector('dialog.ab-chat-signin')`
const BOX = `document.querySelector('#ab-chat-say')`
const POST = `[...document.querySelectorAll('.ab-chat-composer button')].find((button) => button.textContent === 'Post')`
const SAID = `document.querySelector('.ab-chat-said')`
// The room's messages as a page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`
/** How many times `body` shows in the room. */
const shown = (browser: Browser, body: string) =>
  browser.evaluate<number>(`${BODIES}.filter((text) => text === ${JSON.stringify(body)}).length`)

/**
 * Loads Frieren's episode 5 in `browser` afresh, or the room at `path`, its key `key`, at `size`,
 * and waits until it is live, its messages in.
 */
async function room(
  browser: Browser,
  path = '/anime/154587?ep=5',
  key = ROOM,
  size: object = DESKTOP,
) {
  await browser.forget()
  await browser.load({ ...size, reduceMotion: true, url: new URL(path, BASE_URL).href })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-scene[data-room="${key}"] .ab-chat-room[data-live]') && document.querySelector('.ab-chat-msg')`,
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
 * Opens the room in the poster's Chrome, or the one room() opens with `where`, signs in there with
 * the dev sign-in as `name`, and picks `name` as the handle; waits until the composer shows, its
 * socket signed in, the room live.
 */
async function signedIn(name: string, ...where: [string?, string?, object?]) {
  await room(poster, ...where)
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

test('Enter while an input method is composing a word picks the word and sends nothing, as does the Enter Safari sends as it ends one (keyCode 229); a plain Enter then posts once', async () => {
  await signedIn('ren')
  const before = await poster.evaluate<number>(`${BODIES}.length`)
  /** Presses Enter as an input method's own: its key alone, with no line of its own to type. */
  const imeEnter = async (keyCode: number) => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await poster.send('Input.dispatchKeyEvent', {
        type,
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: keyCode,
      })
  }
  // しん, still being composed, as a Japanese input method shows it: Enter is the input method's,
  // and Chrome marks it composing.
  await poster.send('Input.imeSetComposition', { text: 'しん', selectionStart: 2, selectionEnd: 2 })
  await imeEnter(13)
  const composing = await composer()
  // The word picked, then the Enter Safari sends after it, as keyCode 229, composing no more.
  await poster.send('Input.insertText', { text: '新' })
  await imeEnter(229)
  const safari = await composer()
  // A plain Enter posts the word, once.
  await enter()
  assert.deepEqual(
    { composing, safari, after: await composer() },
    {
      composing: { text: 'しん', said: '', waits: false },
      safari: { text: '新', said: '', waits: false },
      after: { text: '', said: '', waits: true },
    },
    'an input method’s Enter sent the message',
  )
  assert.deepEqual(
    (await poster.evaluate<string[]>(BODIES)).slice(before),
    ['新'],
    'not one message, the word picked',
  )
})

test('on a phone, while the composer has focus, the card follows the part of the page the keyboard leaves, 390 × 508, with the composer and the picker in view, for Cowboy Bebop’s chips and Frieren’s long-series picker; Android’s keyboard fit is set only while chat is open', async (t) => {
  const VIEWPORT = `document.querySelector('meta[name=viewport]').content`
  // The page's own, as index.html has it.
  const first = 'width=device-width, initial-scale=1.0'
  const fits: Record<string, unknown> = {}
  const whole: Record<string, unknown> = {}
  // An iPhone's home bar, 34 px at the screen's foot, which the foot keeps clear of, but not while
  // the keyboard covers it.
  await poster.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34 } })
  t.after(() => poster.send('Emulation.setSafeAreaInsetsOverride', { insets: {} }))
  const FOOT = `getComputedStyle(document.querySelector('.ab-chat-foot')).paddingBottom`
  for (const [name, path, key] of [
    ['yui', '/anime/1?ep=5', BEBOP_ROOM],
    ['emi', '/anime/154587?ep=5', ROOM],
  ] as const) {
    await signedIn(name, path, key, PHONE)
    const where = `${path} at 390 × 508`
    const open = await poster.evaluate<string>(VIEWPORT)
    // The keyboard opens over the lower part of the screen: here the window shrinks with it, as
    // Chrome can't shrink only the visual viewport, which the card follows (fit.ts).
    await poster.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 508,
      deviceScaleFactor: 2,
      mobile: true,
    })
    const followed = await poster.waitFor(
      `document.querySelector('dialog.ab-card[open]').style.height === '508px'`,
      5000,
    )
    const measured = await poster.evaluate<Record<string, unknown>>(`(() => {
        const card = document.querySelector('dialog.ab-card[open]')
        const top = visualViewport.offsetTop
        const bottom = top + visualViewport.height
        const inView = (selector) => {
          const box = document.querySelector(selector).getBoundingClientRect()
          return box.top >= top && box.bottom <= bottom && box.height > 0
        }
        return {
          box: inView('#ab-chat-say'),
          post: inView('.ab-chat-post'),
          picker: inView('.ab-chat-picker'),
          list: inView('.ab-chat-list'),
          foot: ${FOOT},
        }
      })()`)
    fits[where] = { open, followed, ...measured }
    whole[where] = {
      open: `${first}, interactive-widget=resizes-content`,
      followed: true,
      box: true,
      post: true,
      picker: true,
      list: true,
      foot: '12px',
    }
    // Focus leaves the text box, as the keyboard closes: the card is the window's size again, a
    // frame later (fit.ts), so that a press which took focus lands where it was aimed.
    await poster.press('Tab', true)
    await poster.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    })
    await poster.evaluate(
      'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
    )
    fits[`${path}, the text box left`] = await poster.evaluate(`(() => {
      const card = document.querySelector('dialog.ab-card[open]')
      return [card.style.top, card.style.height, ${FOOT}]
    })()`)
    whole[`${path}, the text box left`] = ['', '', '46px']
    // Closed, the card leaves the page's viewport setting as it found it.
    await poster.press('Escape')
    assert.ok(await poster.waitFor(`!document.querySelector('dialog.ab-card')`), 'the card stayed')
    fits[`${path}, closed`] = await poster.evaluate(VIEWPORT)
    whole[`${path}, closed`] = first
  }
  assert.deepEqual(fits, whole)
})

test('on a phone, 390 and 320 wide, the text box and Post stay inside the room’s width, even as Safari draws an empty text box, wider than Chrome', async () => {
  const sides: Record<string, unknown> = {}
  const inside: Record<string, unknown> = {}
  for (const [name, width] of [
    ['ray', 390],
    ['sol', 320],
  ] as const) {
    await signedIn(name, undefined, undefined, { ...PHONE, width })
    // Safari's empty text box is wider than Chrome's (seen on an iPhone, 393 wide): 40 columns
    // here, as wide as it, or wider.
    await poster.evaluate(`${BOX}.cols = 40; true`)
    sides[`${width} wide`] = await poster.evaluate(`(() => {
      const foot = document.querySelector('.ab-chat-foot').getBoundingClientRect()
      const within = (part) => {
        const box = part.getBoundingClientRect()
        return box.left >= foot.left && box.right <= foot.right
      }
      return { box: within(${BOX}), post: within(${POST}) }
    })()`)
    inside[`${width} wide`] = { box: true, post: true }
  }
  assert.deepEqual(sides, inside)
})

// What has focus, by its name: its label's words, its own name, or its text, less any part hidden
// from screen readers.
const FOCUS = `(() => {
  const part = document.activeElement
  if (part === document.body) return 'the page'
  if (part.labels?.length) {
    const label = part.labels[0].cloneNode(true)
    label.querySelectorAll('input, select, textarea').forEach((field) => field.remove())
    return label.textContent.trim()
  }
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  return part.getAttribute('aria-label') ?? copy.textContent.replace(/\\s+/g, ' ').trim()
})()`

test('core flow 3 by keyboard alone: from Frieren’s Detail, Tab to Chat about it, pick episode 5, read the newest message with the arrow keys, sign in, pick a handle and post with Enter, each step’s focus in sight; the message comes in the signed-out window', async (t) => {
  const BODY = 'Posted by keyboard alone'
  // The newest message in the room as the flow opens it, and the reader there, signed out.
  const newest = await server.seed(ROOM, 'nao', 'The newest, read by the arrow keys')
  await room(reader)
  await poster.forget()
  await poster.load({
    ...DESKTOP,
    reduceMotion: true,
    url: new URL('/anime/154587', BASE_URL).href,
  })
  assert.ok(
    await poster.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000),
    'no card at /anime/154587',
  )
  // Every step from here is a key: no click, and no focus moved by the check itself.
  const steps: string[] = []
  /** Notes what has focus, failing the step if it hasn't the card's focus ring around it. */
  const note = async (step: string) => {
    const { name, ring } = await poster.evaluate<{ name: string; ring: string }>(`(() => {
      const part = document.activeElement
      // The room's list draws its ring on the room, over its messages (chat.css's ::after).
      const style = part.matches?.('.ab-chat-list')
        ? getComputedStyle(part.parentElement, '::after')
        : getComputedStyle(part)
      // The card's ring: a solid line 3 or 4 px wide in the site's hot pink.
      const probe = document.body.appendChild(document.createElement('i'))
      probe.style.color = 'var(--hot)'
      const hot = getComputedStyle(probe).color
      probe.remove()
      return {
        name: ${FOCUS},
        ring: part === document.body
          ? 'the page'
          : !part.matches(':focus-visible')
            ? 'no :focus-visible'
            : style.outlineStyle !== 'solid' || parseFloat(style.outlineWidth) < 3 || style.outlineColor !== hot
              ? \`not the card's ring: \${style.outlineStyle} \${style.outlineWidth} \${style.outlineColor}\`
              : 'shown',
      }
    })()`)
    steps.push(`${step}: ${name}`)
    assert.equal(ring, 'shown', `${step}: focus on ${name} shows ${ring}`)
    return name
  }
  /** Presses Tab until focus is on `name`, within `most` presses. */
  const tabTo = async (name: string, most = 30) => {
    for (let i = 0; i < most; i++) {
      await poster.press('Tab')
      if ((await note(`Tab`)) === name) return
    }
    assert.fail(`${most} presses of Tab never reached ${name}: ${steps.join(', ')}`)
  }
  /** Types `text` where focus is, a key at a time. */
  const keys = async (text: string) => {
    for (const character of text) await poster.send('Input.insertText', { text: character })
  }

  await tabTo('Chat about it')
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(
      `document.activeElement === document.querySelector('.ab-chat-title')`,
      10_000,
    ),
    'Chat about it opened no scene with focus on its heading',
  )
  await note('Enter')
  // The strip is one stop, at General before a room is picked: the arrow keys go along it to
  // episode 5, and Enter picks it.
  await tabTo('General', 10)
  for (let i = 0; i < 5; i++) {
    await poster.press('ArrowRight')
    await note('ArrowRight')
  }
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(
      `document.querySelector('.ab-chat-scene[data-room="${ROOM}"] .ab-chat-room[data-live]') && document.querySelector('.ab-chat-msg')`,
      10_000,
    ),
    'episode 5 never opened',
  )
  await note('Enter')
  await tabTo('Messages in Episode 5', 3)
  // End goes to the newest message; Up to the one before, and Down back to the newest.
  await poster.press('End')
  const read = await note('End')
  assert.ok(read.includes(newest.body), `End read ${read}, not the newest message`)
  await poster.press('ArrowUp')
  assert.ok(!(await note('ArrowUp')).includes(newest.body), 'Up stayed on the newest message')
  await poster.press('ArrowDown')
  assert.equal(await note('ArrowDown'), read, 'Down didn’t come back to the newest message')

  await tabTo('Sign in to post', 3)
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(
      `[...${SHEET}?.querySelectorAll('button') ?? []].some((button) => button.textContent === 'Continue with Google' && !button.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'Continue never became ready',
  )
  await note('Enter')
  await tabTo('Dev sign-in name', 3)
  await keys('ken')
  await tabTo('Continue with Google', 3)
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(`${SHEET}?.querySelector('h3')?.textContent === 'Pick your handle'`, 5000),
    'no handle picker',
  )
  await note('Enter')
  await tabTo('Handle', 3)
  await keys('ken')
  await tabTo('Save handle', 3)
  await poster.press('Enter')
  assert.ok(
    await poster.waitFor(
      `!${SHEET} && document.activeElement?.textContent === 'Signed in as ken' && ${BOX}`,
      10_000,
    ),
    'the sheet never closed signed in, focus on the line that says so',
  )
  await note('Enter')
  await tabTo('Message', 3)
  await keys(BODY)
  await poster.press('Enter')
  assert.ok(
    await reader.waitFor(`${BODIES}.includes(${JSON.stringify(BODY)})`, 5000),
    'the signed-out window never got the message',
  )
  // The poster's own copy comes with the server's answer to the send, which can reach it after
  // the reader has the message: so it waits for the box to clear, as the answer does, first.
  assert.ok(await poster.waitFor(`${BOX}.value === ''`, 5000), 'the send was never answered')
  assert.equal(await shown(poster, BODY), 1)
  t.diagnostic(steps.join(' → '))
})
