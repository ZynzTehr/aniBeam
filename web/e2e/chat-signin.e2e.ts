// The sign-in (the Phase 7 plan's PR 4, item 1, and fixed choices 21, 22, 39 and 40): "Sign in to
// post" opens the sign-in sheet, a modal <dialog> inside the card, and only then loads the
// sign-in's own file, here the dev sign-in's (npm run dev); Esc and Cancel close the sheet and not
// the card, focus back on Sign in to post; a file that fails to load says so, with Try again; a
// name signs in, and nothing of the sign-in is kept but chat's flag; closed signed in before the
// chat server said who it is, Sign in to post stays, to ask again. No check signs in with Google,
// and none asks Google or Firebase for anything. The page's chat is the file's own chat server
// (see chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { BASE_URL, Browser, poll, signInHost } from './browser.ts'
import { ChatServer } from './chatServer.ts'

let server: ChatServer
let browser: Browser
// Every request the page made, from the browser's start (see watchRequests).
let requests: { url: string; error?: string }[]
before(async () => {
  server = await ChatServer.start()
  // aki has a handle, so no one else can pick it.
  for (const handle of ['nao', 'kaito', 'aki']) await server.seed(ROOM, handle, `Hi from ${handle}`)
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
// ran (see Browser.problems), and on any request to Google or Firebase.
let problemsBefore = 0
beforeEach(() => {
  problemsBefore = browser.problems.length
})
afterEach(() => {
  assert.deepEqual(browser.problems.slice(problemsBefore), [], 'the page reported problems')
  assert.deepEqual(
    requests.filter(({ url }) => signInHost(url)).map(({ url }) => url),
    [],
    'the page asked Google or Firebase for something',
  )
})

const ROOM = 'anime:154587:ep:5'
const DESKTOP = { width: 1440, height: 900 }
// The sign-in's own files, as the dev server serves them (with ?t= for one changed since it
// started): the dev sign-in's, which npm run dev loads, and Firebase's, which it never does.
const DEV_FILE = /\/src\/features\/signin\/dev\.ts(\?t=\d+)?$/
const FIREBASE_FILE = /\/src\/features\/signin\/firebase\.ts|\/firebase_auth\.js|\/firebase_app\.js/
const SHEET = `document.querySelector('dialog.ab-chat-signin')`
// Whether the sheet's line says something other than that the sign-in is getting ready.
const SAID = `!['', 'Getting sign-in ready…'].includes(${SHEET}?.querySelector('[role="status"]')?.textContent ?? '')`
const CONTINUE = `[...${SHEET}?.querySelectorAll('button') ?? []].find((button) => button.textContent === 'Continue with Google')`

// What has focus, by its name: its label, or its text, less any part hidden from screen readers.
const FOCUS = `(() => {
  const part = document.activeElement
  if (part === document.body) return 'the page'
  const copy = part.cloneNode(true)
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  return part.getAttribute('aria-label') ?? copy.textContent.replace(/\\s+/g, ' ').trim()
})()`

/** Loads Frieren's episode 5 afresh, and waits for its scene, in the room, its messages in. */
async function room(size: { width: number; height: number; phone?: boolean } = DESKTOP) {
  await browser.forget()
  await browser.load({
    ...size,
    reduceMotion: true,
    url: new URL(`/anime/154587?ep=5`, BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('dialog.ab-card[open] .ab-chat-scene')?.dataset.room && document.querySelector('.ab-chat-msg')`,
      10_000,
    ),
    'no room with messages',
  )
}

/** Puts focus on the card's button named `name`, in `within`, and presses Enter. */
async function press(name: string, within = 'dialog.ab-card[open]') {
  const found = await browser.evaluate<boolean>(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((button) => button.textContent.trim() === ${JSON.stringify(name)})
    button?.focus()
    return Boolean(button)
  })()`)
  assert.ok(found, `no ${name} button`)
  await browser.press('Enter')
}

/** What the sheet shows, and the card under it. */
const shown = () =>
  browser.evaluate<{
    open: boolean
    modal: boolean
    inCard: boolean
    focus: string
    focusInSheet: boolean
    line: string
    card: boolean
  }>(`(() => {
    const sheet = ${SHEET}
    return {
      open: Boolean(sheet?.open),
      modal: Boolean(sheet?.matches(':modal')),
      inCard: Boolean(sheet?.closest('dialog.ab-card')),
      focus: ${FOCUS},
      focusInSheet: Boolean(sheet?.contains(document.activeElement)),
      line: sheet?.querySelector('[role="status"]')?.textContent ?? '',
      card: Boolean(document.querySelector('dialog.ab-card[open] .ab-chat-scene')),
    }
  })()`)

/** Waits for the sheet's Continue to be ready: the sign-in's file loaded. */
const ready = () =>
  browser.waitFor(`${CONTINUE} && !${CONTINUE}.hasAttribute('aria-disabled')`, 10_000)

/** Types `text` into the sheet's box, in place of what is there. */
async function type(text: string) {
  const box = `${SHEET}.querySelector('input')`
  await browser.evaluate(`(() => { ${box}.focus(); ${box}.select(); return true })()`)
  await browser.press('Backspace')
  for (const character of text) await browser.send('Input.insertText', { text: character })
}

// The handle picker, the sheet's second step: its heading, and its line under the box.
const PICKING = `${SHEET}?.querySelector('h3')?.textContent === 'Pick your handle'`
const HANDLE_LINE = `${SHEET}.querySelector('#ab-chat-handle-line').textContent`

/** Signs in with the dev sign-in as `name`, from Sign in to post, and waits for the handle picker. */
async function signIn(name: string) {
  await press('Sign in to post')
  assert.ok(await ready(), 'Continue never became ready')
  await type(name)
  await press('Continue with Google', 'dialog.ab-chat-signin')
  assert.ok(await browser.waitFor(PICKING, 5000), `signed in as ${name}, no handle picker`)
}

test('Sign in to post loads the sign-in’s file only as it opens the sheet, a modal dialog in the card that takes focus; Esc and Cancel close it and not the card, focus back on Sign in to post', async () => {
  const from = requests.length
  await room()
  const asked = (file: RegExp) => requests.slice(from).filter(({ url }) => file.test(url)).length
  assert.equal(asked(DEV_FILE), 0, 'the sign-in’s file loaded before Sign in to post')

  await press('Sign in to post')
  assert.ok(await browser.waitFor(`${SHEET}?.open`, 5000), 'Sign in to post opened no sheet')
  assert.deepEqual(
    { ...(await shown()), line: undefined },
    {
      open: true,
      modal: true,
      inCard: true,
      focus: 'Sign in to post',
      focusInSheet: true,
      line: undefined,
      card: true,
    },
    'the sheet should be a modal dialog in the card, its heading taking focus',
  )
  assert.ok(await ready(), 'Continue never became ready')
  assert.equal(asked(DEV_FILE), 1, 'the sheet didn’t load the dev sign-in’s file, once')
  assert.equal(asked(FIREBASE_FILE), 0, 'npm run dev loaded Firebase')
  assert.equal((await shown()).line, '', 'the sheet says something with nothing wrong')

  // Tab and Shift+Tab reach nothing behind the sheet while it shows: past its last stop Chrome
  // hands focus to its own controls, which the page sees as no element of its own.
  const behind = `document.activeElement && document.activeElement !== document.body && !${SHEET}.contains(document.activeElement)`
  for (const shift of [false, true])
    for (let i = 0; i < 6; i++) {
      await browser.press('Tab', shift)
      assert.equal(
        await browser.evaluate(behind),
        false,
        `Tab${shift ? ' with Shift' : ''} reached ${await browser.evaluate(FOCUS)}, behind the sheet`,
      )
    }

  // Esc closes the sheet, and not the card, and focus goes back to Sign in to post.
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'Esc didn’t close the sheet')
  assert.deepEqual(
    { card: (await shown()).card, focus: (await shown()).focus },
    { card: true, focus: 'Sign in to post' },
    'Esc should close the sheet alone, and give focus back to Sign in to post',
  )

  // So does Cancel. The file is loaded already, so the sheet is ready at once.
  await press('Sign in to post')
  assert.ok(await ready(), 'the sheet didn’t open again ready')
  await press('Cancel', 'dialog.ab-chat-signin')
  assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'Cancel didn’t close the sheet')
  assert.deepEqual(
    { card: (await shown()).card, focus: (await shown()).focus },
    { card: true, focus: 'Sign in to post' },
    'Cancel should close the sheet alone, and give focus back to Sign in to post',
  )
  assert.equal(asked(DEV_FILE), 1, 'the sign-in’s file loaded again')
})

// A modal dialog centres itself with margin: auto, which the site's reset (margin: 0 on every
// element) takes away, so the sheet must set it again: else it sits in the window's top left
// corner, over the card's title on a wide screen and against the edges on a phone.
test('the sheet sits in the middle of the window, on a phone and on a wide screen', async () => {
  for (const size of [{ width: 390, height: 844, phone: true }, DESKTOP]) {
    await room(size)
    await press('Sign in to post')
    assert.ok(await browser.waitFor(`${SHEET}?.open`, 5000), 'Sign in to post opened no sheet')
    const off = await browser.evaluate<{ x: number; y: number }>(`(() => {
      const box = ${SHEET}.getBoundingClientRect()
      return {
        x: Math.round(box.left - (innerWidth - box.right)),
        y: Math.round(box.top - (innerHeight - box.bottom)),
      }
    })()`)
    // Its room on the left and on the right, and above and below, differ by a pixel at most.
    assert.ok(
      Math.abs(off.x) <= 1 && Math.abs(off.y) <= 1,
      `at ${size.width}px the sheet is off centre by ${off.x}px across and ${off.y}px down`,
    )
    await browser.press('Escape')
    assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'Esc didn’t close the sheet')
  }
})

test('the handle picker shows its rule before anything is typed, and says why a handle can’t be had: taken, a blocked word, not by the rule; closed before one is picked, Pick your handle opens it again', async () => {
  await room()
  await signIn('mio')
  assert.equal(await browser.evaluate(HANDLE_LINE), '3 to 20 letters, numbers or _')
  const lines: string[] = []
  for (const handle of ['aki', 'AKI', 'fuck_you', 'ab', 'mio chan']) {
    // Typing again puts the rule back in the refusal's place.
    await type(handle)
    assert.equal(await browser.evaluate(HANDLE_LINE), '3 to 20 letters, numbers or _')
    await press('Save handle', 'dialog.ab-chat-signin')
    assert.ok(
      await browser.waitFor(
        `${SHEET}.querySelector('input[aria-invalid="true"]') && ${HANDLE_LINE} !== '3 to 20 letters, numbers or _'`,
        5000,
      ),
      `picking ${handle} said nothing`,
    )
    lines.push(await browser.evaluate<string>(HANDLE_LINE))
  }
  assert.deepEqual(lines, [
    'Someone has that handle. Try another.',
    'Someone has that handle. Try another.',
    'That handle has a word chat doesn’t allow. Try another.',
    'Use 3 to 20 letters, numbers or _, with no spaces.',
    'Use 3 to 20 letters, numbers or _, with no spaces.',
  ])
  // Closed with no handle: still signed in, and the foot says to pick one.
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'Esc didn’t close the sheet')
  assert.deepEqual(
    {
      focus: (await shown()).focus,
      button: await browser.evaluate(`document.querySelector('.ab-chat-sign-in')?.textContent`),
    },
    { focus: 'Pick your handle to post.', button: 'Pick your handle' },
  )
  await press('Pick your handle')
  assert.ok(await browser.waitFor(PICKING, 5000), 'Pick your handle opened no handle picker')
  await type('mio')
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'picking a handle didn’t close the sheet')
  assert.ok(
    await browser.waitFor(`document.activeElement?.textContent === 'Signed in as mio'`, 5000),
    'the line didn’t say who is signed in',
  )
  assert.equal(await browser.evaluate(`document.querySelector('.ab-chat-sign-in')`), null)
})

// The chat server's GET /me, which the sheet asks once signed in (not POST /me/handle).
const ME = /\/me$/
// The scene's foot: its line, its buttons, and whether the composer shows.
const FOOT = `({
  who: document.querySelector('.ab-chat-who')?.textContent,
  buttons: [...document.querySelectorAll('.ab-chat-foot button')].map((button) => button.textContent),
  composer: Boolean(document.querySelector('#ab-chat-say')),
})`

test('closed signed in before GET /me answers, or after it failed, the foot keeps Sign in to post, which asks for the account again and goes on to pick a handle', async () => {
  await room()
  await press('Sign in to post')
  assert.ok(await ready(), 'Continue never became ready')
  await type('yui')
  // GET /me fails, as with the chat server out of reach: Cancel closes the sheet, signed in.
  await browser.failRequests(ME)
  try {
    await press('Continue with Google', 'dialog.ab-chat-signin')
    assert.ok(await browser.waitFor(SAID, 5000), 'a failed GET /me said nothing')
    assert.equal((await shown()).line, 'Chat can’t be reached right now.')
  } finally {
    await browser.failRequests(null)
  }
  await press('Cancel', 'dialog.ab-chat-signin')
  assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'Cancel didn’t close the sheet')
  const stuck = {
    who: 'You’re signed in.',
    buttons: ['Sign in to post', 'Sign out'],
    composer: false,
  }
  assert.deepEqual(await browser.evaluate(FOOT), stuck, 'signed in, no way on')
  // Again with GET /me held, as a chat server slow to wake holds it: Esc closes the sheet while it
  // waits, and the answer that comes after counts for nothing.
  const from = requests.length
  await browser.holdRequests(ME)
  try {
    await press('Sign in to post')
    assert.ok(
      await poll(async () => requests.slice(from).some(({ url }) => ME.test(url)), 5000),
      'the sheet never asked for the account',
    )
    await browser.press('Escape')
    assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'Esc didn’t close the sheet')
  } finally {
    await browser.holdRequests(null)
  }
  assert.deepEqual(await browser.evaluate(FOOT), stuck, 'signed in, no way on')
  // Sign in to post asks for the account once more, and goes on to pick a handle, then post.
  await press('Sign in to post')
  assert.ok(await browser.waitFor(PICKING, 5000), 'Sign in to post opened no handle picker')
  await type('yui')
  await browser.press('Enter')
  assert.ok(
    await browser.waitFor(`!${SHEET} && document.querySelector('#ab-chat-say')`, 5000),
    'the composer never showed',
  )
  assert.deepEqual(await browser.evaluate(FOOT), {
    who: 'Signed in as yui',
    buttons: ['Spoiler', 'Post', 'Sign out'],
    composer: true,
  })
})

test('a sign-in file that fails to load says so in the sheet, with Try again, which loads it', async () => {
  await room()
  await browser.failRequests(DEV_FILE)
  try {
    await press('Sign in to post')
    assert.ok(await browser.waitFor(SAID, 10_000), 'the sheet never said the file failed')
    const failed = await shown()
    assert.deepEqual(
      {
        line: failed.line,
        open: failed.open,
        continue: await browser.evaluate(`Boolean(${CONTINUE})`),
      },
      { line: 'Sign-in couldn’t load. Try again.', open: true, continue: false },
    )
  } finally {
    await browser.failRequests(null)
  }
  await press('Try again', 'dialog.ab-chat-signin')
  assert.ok(await ready(), 'Try again didn’t load the sign-in’s file')
  assert.deepEqual(
    { line: (await shown()).line, focusInSheet: (await shown()).focusInSheet },
    { line: '', focusInSheet: true },
  )
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!${SHEET}`, 5000))
})

test('the dev sign-in: a name signs in, a free handle is picked, the sheet closes and the line says so with focus; nothing of it is kept but chat’s flag, which reads it back as chat opens again', async () => {
  const from = requests.length
  await room()
  await press('Sign in to post')
  assert.ok(await ready(), 'Continue never became ready')
  // The name is the dev sign-in's: one the dev entry can't take is refused in the sheet.
  await type('no spaces')
  await browser.press('Enter')
  assert.ok(await browser.waitFor(SAID, 5000), 'a bad name said nothing')
  assert.equal((await shown()).line, 'Dev sign-in: a name of 1 to 20 letters, numbers or _.')
  await type('rei')
  await press('Continue with Google', 'dialog.ab-chat-signin')
  // Signed in, with no handle yet: the sheet goes on to pick one, focus on its heading.
  assert.ok(await browser.waitFor(PICKING, 5000), 'no handle picker')
  assert.equal((await shown()).focus, 'Pick your handle')
  await type('rei')
  await browser.press('Enter')
  assert.ok(await browser.waitFor(`!${SHEET}`, 5000), 'picking a handle didn’t close the sheet')
  assert.ok(
    await browser.waitFor(`document.activeElement?.textContent === 'Signed in as rei'`, 5000),
    'focus didn’t go to the line that says who is signed in',
  )
  assert.equal(
    await browser.evaluate(`[...document.querySelectorAll('.ab-chat-sign-in')].length`),
    0,
    'Sign in to post is still there',
  )
  // The token (dev:rei) is in no address the page asked for and none of its storage: chat keeps
  // only that this browser signed in.
  const kept = await browser.evaluate<Record<string, string>>(
    `Object.fromEntries([localStorage, sessionStorage].flatMap((store) => Object.entries(store)))`,
  )
  assert.equal(kept['anibeam:chat:signed-in'], '1')
  assert.deepEqual(
    [
      ...Object.entries(kept).filter(([key, value]) => `${key}${value}`.includes('dev:rei')),
      ...requests.slice(from).filter(({ url }) => url.includes('dev:') || url.includes('dev%3A')),
      ...(/dev(:|%3A)/i.test(await browser.evaluate<string>('location.href'))
        ? ['the address']
        : []),
    ],
    [],
    'the token is kept or sent where it mustn’t be',
  )

  // Opened again, chat reads the sign-in back at once: the dev sign-in lasts this page alone, so
  // after a reload it finds none, forgets the flag, and offers Sign in to post again.
  const before = requests.length
  await browser.load({
    ...DESKTOP,
    reduceMotion: true,
    url: new URL(`/anime/154587?ep=5`, BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-sign-in') && localStorage.getItem('anibeam:chat:signed-in') === null`,
      10_000,
    ),
    'chat didn’t read the sign-in back, and forget the flag',
  )
  assert.equal(
    requests.slice(before).filter(({ url }) => DEV_FILE.test(url)).length,
    1,
    'chat didn’t load the sign-in’s file as it opened for a browser that had signed in',
  )
})
