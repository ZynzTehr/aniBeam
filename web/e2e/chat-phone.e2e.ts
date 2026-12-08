// The chat card on a short screen (the user's pick of 2026-12-08, the phone-chat mockup's idea A,
// Fold, with idea C's row for the keyboard held sideways): the card is a size container, so its
// rules see the height fit.ts gives it while a text box has focus, which is how an iPhone's
// keyboard shows here (Chrome shrinks the whole window for it, as chat-post.e2e.ts's fit check
// does). Under 520 px the bar slims; held sideways, the bar and the strip share one row; with the
// keyboard up sideways, the room's tile starts the composer's row; and JUMP's balloon stays inside
// the card. Then the page behind, held still while chat shows, and the backdrop painted around the
// card. The page's chat is the file's own chat server (see chatServer.ts).
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { QUERIES, type Media } from '../src/features/anime/queries.ts'
import { BASE_URL, Browser, type Answer } from './browser.ts'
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

// The open card, the dialog.
const CARD = `document.querySelector('dialog.ab-card[open]')`

// Helpers the page's checks share, defined once per question: a part's name; whether it shows
// whole, inside the card and the window, and takes a press at its middle; its box.
const PARTS = `(() => {
  const card = ${CARD}
  const c = card.getBoundingClientRect()
  const view = { left: Math.max(c.left, 0), right: Math.min(c.right, innerWidth), top: Math.max(c.top, 0), bottom: Math.min(c.bottom, innerHeight) }
  const name = (part) => {
    const copy = part.cloneNode(true)
    copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
    return part.getAttribute('aria-label') ?? (part.labels?.[0]?.textContent.trim() || copy.textContent.replace(/\\s+/g, ' ').trim())
  }
  const drawn = (part) => {
    if (!part) return false
    const box = part.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  }
  const shows = (part) => {
    if (!drawn(part)) return false
    const box = part.getBoundingClientRect()
    if (box.left < view.left - 0.5 || box.right > view.right + 0.5 || box.top < view.top - 0.5 || box.bottom > view.bottom + 0.5) return false
    const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
    return Boolean(hit && part.contains(hit))
  }
  // The room's messages that show whole, each with its tag, inside the list's own box.
  const whole = () => {
    const list = document.querySelector('.ab-chat-list')
    if (!list) return []
    const l = list.getBoundingClientRect()
    const top = l.top + list.clientTop
    const bottom = top + list.clientHeight
    return [...list.querySelectorAll('.ab-chat-msg')].filter((message) => {
      const box = message.getBoundingClientRect()
      const tag = message.querySelector('.ab-chat-tag').getBoundingClientRect()
      return Math.min(box.top, tag.height > 1 ? tag.top : box.top) >= top - 0.5 && box.bottom <= bottom + 0.5 && box.bottom <= view.bottom + 0.5
    }).map((message) => message.querySelector('.ab-chat-text').textContent)
  }
  // Every button and text box drawn in the card, by name, less than 44 px either way.
  const small = () => [...card.querySelectorAll('button, textarea, input')].filter(drawn).filter((part) => {
    const box = part.getBoundingClientRect()
    return box.width < 44 - 0.5 || box.height < 44 - 0.5
  }).map(name)
  return { card, view, name, drawn, shows, whole, small }
})()`

// The focused part's ring, whether it shows whole: the outline drawn, at least 3 px, inside the
// window and every box around it that cuts off what passes its edge (the row's scroller clear of a
// fade at an edge with more beyond it, as chat-scene.e2e.ts's RING has it).
const RING = `(() => {
  const part = document.activeElement
  const style = getComputedStyle(part)
  const width = parseFloat(style.outlineWidth)
  const reach = width + parseFloat(style.outlineOffset)
  const box = part.getBoundingClientRect()
  const ring = { left: box.left - reach, right: box.right + reach, top: box.top - reach, bottom: box.bottom + reach }
  let whole = style.outlineStyle !== 'none' && width >= 3 && ring.left >= -0.5 && ring.top >= -0.5 && ring.right <= innerWidth + 0.5 && ring.bottom <= innerHeight + 0.5
  for (let up = part.parentElement; up && up !== document.body; up = up.parentElement) {
    const around = getComputedStyle(up)
    if (around.overflowX === 'visible' && around.overflowY === 'visible') continue
    const b = up.getBoundingClientRect()
    const fade = (edge) => (up.matches('.ab-chat-tiles') && up.hasAttribute(edge) ? 32 : 0)
    const left = b.left + up.clientLeft + fade('data-back')
    const top = b.top + up.clientTop
    const right = b.left + up.clientLeft + up.clientWidth - fade('data-on')
    const bottom = top + up.clientHeight
    if (ring.left < left - 0.5 || ring.right > right + 0.5 || ring.top < top - 0.5 || ring.bottom > bottom + 0.5) whole = false
  }
  return whole
})()`

/** Sizes the window, as a phone turned or its keyboard opening does here, and waits for it drawn. */
async function resize(width: number, height: number) {
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: true,
  })
  await browser.waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 5000)
  await browser.evaluate(FRAMES)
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

/** Loads the long title's episode 1178 afresh at `size`, until its room shows its messages. */
async function room(width: number, height: number) {
  await browser.forget()
  await browser.load({
    width,
    height,
    phone: true,
    reduceMotion: true,
    url: new URL('/anime/1?ep=1178', BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(
      `${SCENE}?.dataset.room === '${ROOM}' && document.querySelector('.ab-chat-room[data-live] .ab-chat-msg') && document.fonts.status === 'loaded'`,
      10_000,
    ),
    'the room never went live with its messages',
  )
}

/** The names of the parts Tab reaches from ✕ in the card, with whether each one's ring shows whole. */
async function rings(stops: number) {
  await browser.evaluate(`document.querySelector('dialog.ab-card[open] .ab-close').focus(); true`)
  const seen: Record<string, boolean> = {}
  for (let i = 0; i < stops; i++) {
    await browser.evaluate(FRAMES)
    const name = await browser.evaluate<string>(`${PARTS}.name(document.activeElement)`)
    seen[name] = await browser.evaluate<boolean>(RING)
    await browser.press('Tab')
  }
  return seen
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

test('while chat shows, the card’s backdrop is painted, opaque, in the title’s color, so the page never shows between the card’s foot and the keyboard; with motion allowed, the card’s way back still shows the page', async () => {
  const BACKDROP = `(() => {
    const card = ${CARD}
    const probe = document.createElement('i')
    probe.style.color = getComputedStyle(card).getPropertyValue('--anime-accent')
    card.append(probe)
    const accent = getComputedStyle(probe).color
    probe.remove()
    const color = getComputedStyle(card, '::backdrop').backgroundColor
    return { opaque: !/rgba\\(.*, 0(\\.\\d+)?\\)$/.test(color) && color !== 'transparent', accent: color === accent }
  })()`
  await room(PHONE.width, PHONE.height)
  const seen: Record<string, unknown> = {}
  seen['reduced motion'] = await browser.evaluate(BACKDROP)
  // With motion allowed: painted once the card has landed, and not as it goes back.
  await browser.forget()
  await browser.load({
    ...PHONE,
    reduceMotion: false,
    url: new URL('/anime/1?ep=1178', BASE_URL).href,
  })
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed') && ${SCENE}`, 10_000),
    'no landed card with chat',
  )
  seen.motion = await browser.evaluate(BACKDROP)
  await browser.evaluate(`document.querySelector('dialog.ab-card[open] .ab-close').click(); true`)
  assert.ok(await browser.waitFor(`document.querySelector('dialog.ab-card.is-leaving')`, 5000))
  seen['going back'] = await browser.evaluate(
    `getComputedStyle(${CARD}, '::backdrop').backgroundColor`,
  )
  assert.deepEqual(seen, {
    'reduced motion': { opaque: true, accent: true },
    motion: { opaque: true, accent: true },
    'going back': 'rgba(20, 20, 20, 0.35)',
  })
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).

test('upright under 520 px, as with the keyboard up, the bar slims: Details a round ← button 44 px wide, still named Details, the title on one line; Signed in as and Sign out fold away while the composer has focus, and Sign out is the next Tab stop after Post, and shows again as the keyboard goes', async () => {
  await room(430, 932)
  await signIn('hana')
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [width, height] of [
    [430, 486],
    [390, 508],
  ]) {
    await browser.evaluate(`${BOX}.focus(); true`)
    await resize(width, height)
    const where = `${width} × ${height}, typing`
    // The card follows the room the keyboard leaves (fit.ts), and the bar sees it.
    assert.ok(
      await browser.waitFor(`${CARD}.style.height === '${height}px'`, 5000),
      `the card never followed the keyboard at ${where}`,
    )
    await browser.evaluate(FRAMES)
    const { nodes } = await browser.send('Accessibility.getFullAXTree')
    const named = (nodes as { role?: { value: string }; name?: { value: string } }[])
      .filter((node) => node.role?.value === 'button')
      .map((node) => node.name?.value)
    seen[where] = {
      ...(await browser.evaluate<Record<string, unknown>>(`(() => {
        const { shows, drawn, whole } = ${PARTS}
        const details = document.querySelector('.ab-chat-bar > .ab-chat-chip')
        const d = details.getBoundingClientRect()
        const title = document.querySelector('.ab-chat-title')
        return {
          round: Math.abs(d.width - 44) <= 1 && Math.abs(d.height - 44) <= 1 && getComputedStyle(details).borderRadius !== '0px',
          details: shows(details),
          oneLine: title.getBoundingClientRect().height < 32,
          who: drawn(document.querySelector('.ab-chat-who')),
          signOut: drawn(document.querySelector('.ab-chat-out')),
          messages: whole().length >= 2,
          composer: shows(${BOX}),
          post: shows(document.querySelector('.ab-chat-post')),
          close: shows(document.querySelector('dialog.ab-card[open] .ab-close')),
        }
      })()`)),
      named: named.includes('Details'),
    }
    want[where] = {
      round: true,
      details: true,
      oneLine: true,
      who: false,
      signOut: false,
      messages: true,
      composer: true,
      post: true,
      close: true,
      named: true,
    }
    // Tab from the composer: Post, then Sign out, which shows as focus leaves the text box.
    const tabbed: string[] = []
    for (let i = 0; i < 2; i++) {
      await browser.press('Tab')
      await browser.evaluate(FRAMES)
      tabbed.push(
        await browser.evaluate<string>(
          `(() => { const { name, shows } = ${PARTS}; return name(document.activeElement) + (shows(document.activeElement) ? '' : ', hidden') })()`,
        ),
      )
    }
    seen[`${where}, Tab twice`] = tabbed
    want[`${where}, Tab twice`] = ['Post', 'Sign out']
    // The keyboard goes: the card is the window's height again, and the line shows.
    await resize(430, 932)
    seen[`${where}, keyboard down`] = await browser.evaluate(
      `(() => { const { shows } = ${PARTS}; return { who: shows(document.querySelector('.ab-chat-who')), signOut: shows(document.querySelector('.ab-chat-out')) } })()`,
    )
    want[`${where}, keyboard down`] = { who: true, signOut: true }
  }
  assert.deepEqual(seen, want)
})

test('held sideways, at 932 × 430, 844 × 390 and 932 × 330, the bar and the strip share one row with ✕ at its end; the room shows two whole messages or more; the composer, Post, Sign out and ✕ show inside the card and take a press; every target is 44 px or more, and every focus ring shows whole', async () => {
  await room(932, 430)
  await signIn('tomo')
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [width, height] of [
    [932, 430],
    [844, 390],
    [932, 330],
  ]) {
    await resize(width, height)
    const where = `${width} × ${height}`
    const measured = await browser.evaluate<Record<string, unknown>>(`(() => {
      const { shows, whole, small } = ${PARTS}
      const box = (selector) => document.querySelector(selector).getBoundingClientRect()
      const bar = box('.ab-chat-bar')
      const strip = box('.ab-chat-picker')
      const jump = box('.ab-chat-jump')
      const close = box('dialog.ab-card[open] .ab-close')
      const messages = whole()
      return {
        oneRow: strip.top < bar.bottom && bar.top < strip.bottom && strip.left >= bar.right - 0.5,
        closeAtItsEnd: close.left >= jump.right - 0.5 && close.top < strip.bottom && strip.top < close.bottom,
        close: shows(document.querySelector('dialog.ab-card[open] .ab-close')),
        twoOrMore: messages.length >= 2,
        newest: messages.at(-1) ?? null,
        composer: shows(${BOX}),
        post: shows(document.querySelector('.ab-chat-post')),
        signOut: shows(document.querySelector('.ab-chat-out')),
        small: small(),
      }
    })()`)
    seen[where] = { ...measured, rings: await rings(8) }
    want[where] = {
      oneRow: true,
      closeAtItsEnd: true,
      close: true,
      twoOrMore: true,
      newest: 'Same! Can’t wait for 1179.',
      composer: true,
      post: true,
      signOut: true,
      small: [],
      rings: {
        'Close title card': true,
        Details: true,
        'Episode 1178': true,
        'Jump to an episode': true,
        'Messages in Episode 1178': true,
        Message: true,
        Post: true,
        'Sign out': true,
      },
    }
  }
  assert.deepEqual(seen, want)
})

test('sideways with the keyboard up, 160 px in view at 932 and 844 wide: the bar and the strip hide, the open room’s tile, no button, starts the composer’s row, the room shows its newest message whole, ✕, the composer and Post show and take a press, at 44 px or more, their rings whole; as the keyboard goes, the row of bar and strip comes back; ✕ closes the card', async () => {
  await room(932, 430)
  await signIn('kenji')
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const width of [932, 844]) {
    await resize(width, 430)
    await browser.evaluate(`${BOX}.focus(); true`)
    for (const character of 'That last panel though')
      await browser.send('Input.insertText', { text: character })
    await resize(width, 160)
    const where = `${width} × 160, typing`
    assert.ok(
      await browser.waitFor(`${CARD}.style.height === '160px'`, 5000),
      `the card never followed the keyboard at ${where}`,
    )
    await browser.evaluate(FRAMES)
    seen[where] = await browser.evaluate<Record<string, unknown>>(`(() => {
      const { shows, drawn, whole, small } = ${PARTS}
      const tile = document.querySelector('.ab-chat-here')
      const t = tile?.getBoundingClientRect()
      const box = ${BOX}.getBoundingClientRect()
      const foot = document.querySelector('.ab-chat-foot').getBoundingClientRect()
      const messages = whole()
      return {
        bar: drawn(document.querySelector('.ab-chat-bar')),
        strip: drawn(document.querySelector('.ab-chat-picker')),
        tile: shows(tile),
        heard: tile?.querySelector('.sr-only')?.textContent ?? null,
        drawn: tile ? [...tile.querySelectorAll('[aria-hidden="true"]')].map((part) => part.textContent).join(' ') : null,
        button: tile ? tile.matches('button, [role="button"], [tabindex]') || Boolean(tile.querySelector('button, [tabindex]')) : null,
        // Its place in the row, not its tilt's box: first in the foot, before the text box.
        startsTheRow: Boolean(t && tile.offsetParent === document.querySelector('.ab-chat-foot') && tile.offsetLeft <= 1 && tile.offsetLeft + tile.offsetWidth <= ${BOX}.offsetLeft + ${BOX}.closest('form').offsetLeft && t.top < box.bottom && box.top < t.bottom),
        newest: messages.at(-1) ?? null,
        close: shows(document.querySelector('dialog.ab-card[open] .ab-close')),
        composer: shows(${BOX}),
        post: shows(document.querySelector('.ab-chat-post')),
        small: small(),
      }
    })()`)
    want[where] = {
      bar: false,
      strip: false,
      tile: true,
      heard: 'Episode 1178',
      drawn: 'EP 1178',
      button: false,
      startsTheRow: true,
      newest: 'Same! Can’t wait for 1179.',
      close: true,
      composer: true,
      post: true,
      small: [],
    }
    // The rings of the text box and Post, then ✕'s.
    const ringed: Record<string, boolean> = {}
    for (const part of [BOX, `document.querySelector('.ab-chat-post')`]) {
      await browser.evaluate(`${BOX}.focus(); true`)
      if (part !== BOX) await browser.press('Tab')
      await browser.evaluate(FRAMES)
      ringed[await browser.evaluate<string>(`${PARTS}.name(document.activeElement)`)] =
        await browser.evaluate<boolean>(RING)
    }
    await browser.evaluate(`document.querySelector('dialog.ab-card[open] .ab-close').focus(); true`)
    await browser.evaluate(FRAMES)
    ringed['Close title card'] = await browser.evaluate<boolean>(RING)
    seen[`${where}, rings`] = ringed
    want[`${where}, rings`] = { Message: true, Post: true, 'Close title card': true }
    // The keyboard goes: the row of bar and strip again, and no tile in the composer's row.
    await browser.evaluate(`document.activeElement.blur(); true`)
    await resize(width, 430)
    seen[`${width} × 430, keyboard down`] = await browser.evaluate(`(() => {
      const { drawn } = ${PARTS}
      const bar = document.querySelector('.ab-chat-bar').getBoundingClientRect()
      const strip = document.querySelector('.ab-chat-picker').getBoundingClientRect()
      return { oneRow: strip.top < bar.bottom && bar.top < strip.bottom, tile: drawn(document.querySelector('.ab-chat-here')) }
    })()`)
    want[`${width} × 430, keyboard down`] = { oneRow: true, tile: false }
  }
  assert.deepEqual(seen, want)
  // ✕ takes a real press at 160 px, keyboard up: the card closes.
  await browser.evaluate(`${BOX}.focus(); true`)
  await resize(932, 160)
  await browser.waitFor(`${CARD}.style.height === '160px'`, 5000)
  const at = await browser.evaluate<{ x: number; y: number }>(`(() => {
    const { left, right, top, bottom } = document.querySelector('dialog.ab-card[open] .ab-close').getBoundingClientRect()
    return { x: (left + right) / 2, y: (top + bottom) / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased'])
    await browser.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  assert.ok(
    await browser.waitFor(`!document.querySelector('dialog.ab-card')`, 5000),
    '✕ took no press at 160 px',
  )
})

test('JUMP’s balloon stays inside the card, ✕ showing and taking a press beside it: sideways at 932 × 430 and 844 × 390, under the row of bar and strip, its box, Go, First and Latest on the left and its hundreds on the right; upright with the number pad up, capped to the room, its hundreds scrolling; sideways with the pad up, as short as 160 px; and its box fits the card above the pad, as the composer does', async () => {
  const seen: Record<string, unknown> = {}
  const want: Record<string, unknown> = {}
  for (const [width, height, typing] of [
    [932, 430, null],
    [844, 390, null],
    [430, 932, 486],
    [390, 844, 508],
    [932, 430, 160],
  ] as const) {
    await room(width, height)
    await browser.evaluate(`document.querySelector('.ab-chat-jump').click(); true`)
    assert.ok(
      await browser.waitFor(`document.activeElement?.id === 'ab-chat-number'`, 5000),
      'the balloon’s box took no focus',
    )
    if (typing) {
      await resize(width, typing)
      seen[`${width} × ${typing}, the card follows`] = await browser.waitFor(
        `${CARD}.style.height === '${typing}px'`,
        5000,
      )
      want[`${width} × ${typing}, the card follows`] = true
    }
    await browser.evaluate(FRAMES)
    const where = `${width} × ${typing ?? height}${typing ? ', number pad up' : ''}`
    seen[where] = await browser.evaluate(`(() => {
      const { shows, name } = ${PARTS}
      const balloon = document.querySelector('#ab-chat-jump')
      const sheet = document.querySelector('dialog.ab-card[open] .ab-sheet')
      const s = sheet.getBoundingClientRect()
      const inner = { left: s.left + sheet.clientLeft, right: s.left + sheet.clientLeft + sheet.clientWidth, top: s.top + sheet.clientTop, bottom: s.top + sheet.clientTop + sheet.clientHeight }
      const b = balloon.getBoundingClientRect()
      const group = balloon.querySelector('[role="group"]')
      const scrolled = () => ${CARD}.scrollTop + document.scrollingElement.scrollTop
      const before = scrolled()
      const parts = [balloon.querySelector('input'), ...balloon.querySelectorAll('form button, div:not([role]) > button')]
      const hidden = parts.filter((part) => !shows(part)).map(name)
      // Each hundred, brought into view by scrolling its group alone.
      const unreached = [...group.querySelectorAll('button')].filter((button) => {
        group.scrollTop += button.getBoundingClientRect().top - group.getBoundingClientRect().top - 6
        const box = button.getBoundingClientRect()
        const view = group.getBoundingClientRect()
        return !(box.top >= view.top - 0.5 && box.bottom <= view.bottom + 0.5 && shows(button))
      }).map(name)
      group.scrollTop = 0
      const form = balloon.querySelector('form').getBoundingClientRect()
      const g = group.getBoundingClientRect()
      const jump = document.querySelector('.ab-chat-jump').getBoundingClientRect()
      return {
        inside: b.left >= inner.left - 0.5 && b.right <= inner.right + 0.5 && b.top >= Math.max(inner.top, 0) - 0.5 && b.bottom <= Math.min(inner.bottom, innerHeight) + 0.5,
        hidden,
        unreached,
        scrolled: before + scrolled(),
        close: shows(document.querySelector('dialog.ab-card[open] .ab-close')),
        sideBySide: g.left >= form.right - 0.5 && g.top < form.bottom,
        underTheRow: b.top >= jump.bottom - 0.5,
        hundredsScroll: group.scrollHeight > group.clientHeight + 1,
      }
    })()`)
    const sideways = width > height && !typing
    want[where] = {
      inside: true,
      hidden: [],
      unreached: [],
      scrolled: 0,
      close: true,
      // Sideways, the box's column and the hundreds' side by side, under the row; upright with
      // the pad up, the hundreds under the box, scrolling; sideways with the pad up, over it all.
      sideBySide: width > height,
      underTheRow: sideways || (width < height && Boolean(typing)),
      hundredsScroll: !sideways,
    }
  }
  assert.deepEqual(seen, want)
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
