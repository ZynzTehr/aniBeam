import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { confirmsWord } from '../../lib/ime.ts'
import { composer, lengthOf, MOST, sends, type Posting } from './composer.ts'
import type { Sent } from './session.ts'
import { refusalLine, WORDS } from './words.ts'

/** Waits for the promises already settled to be heard. */
const settled = () => new Promise((resolve) => setImmediate(resolve))

/**
 * A composer whose sends are held until the check answers each with answer(), noting each body
 * sent, and what it showed last.
 */
function composerWith() {
  const sent: { body: string; spoiler: boolean }[] = []
  const held: ((answer: Sent) => void)[] = []
  const shown: { last: Posting | null } = { last: null }
  let notifications = 0
  const doings = composer(
    (body, spoiler) => {
      sent.push({ body, spoiler })
      return new Promise((resolve) => held.push(resolve))
    },
    (posting) => {
      notifications++
      shown.last = posting
    },
  )
  return {
    doings,
    sent,
    bodies: () => sent.map(({ body }) => body),
    shown: () => shown.last,
    notifications: () => notifications,
    answer: async (answer: Sent) => {
      held.shift()?.(answer)
      await settled()
    },
  }
}

const MESSAGE = {
  message: {
    id: 1,
    roomKey: 'anime:154587:ep:5',
    handle: 'rei',
    body: 'Episode 5 was beautiful',
    spoiler: false,
    createdAt: '2026-12-07T10:00:00.000Z',
  },
}

test('Enter sends; Shift and Enter, any other key, and an Enter that picks an input method’s word (isComposing, or keyCode 229) never do', () => {
  const press = (key: string, more: Partial<Parameters<typeof sends>[0]> = {}) =>
    sends({ key, shiftKey: false, isComposing: false, keyCode: key === 'Enter' ? 13 : 65, ...more })
  assert.equal(press('Enter'), true)
  assert.deepEqual(
    [
      press('Enter', { shiftKey: true }),
      press('Enter', { isComposing: true }),
      press('Enter', { keyCode: 229 }),
      press('Process', { keyCode: 229 }),
      press('a'),
    ],
    [false, false, false, false, false],
  )
  // The same rule as the search box's (lib/ime.ts's confirmsWord), which sends keeps a copy of.
  for (const isComposing of [false, true])
    for (const keyCode of [13, 229])
      assert.equal(
        press('Enter', { isComposing, keyCode }),
        !confirmsWord({ isComposing, keyCode }),
        `isComposing ${isComposing}, keyCode ${keyCode}`,
      )
})

test('the composer counts as the server does, in code points once trimmed: 500 emoji fit, 501 don’t', () => {
  assert.equal(lengthOf('🎉'.repeat(MOST)), 500)
  assert.equal(lengthOf(`  ${'é'.repeat(3)}\n`), 3)
  const { doings, bodies } = composerWith()
  doings.type('🎉'.repeat(501))
  doings.post()
  doings.type('   \n ')
  doings.post()
  assert.deepEqual(bodies(), [], 'a message over 500, or of spaces alone, was sent')
  doings.type('🎉'.repeat(500))
  doings.post()
  assert.deepEqual(bodies(), ['🎉'.repeat(500)])
})

test('a message is sent trimmed, once, saying Sending until the answer; posted, the text goes', async () => {
  const { doings, bodies, shown, answer } = composerWith()
  doings.type('  Episode 5 was beautiful\n')
  doings.post()
  assert.deepEqual(shown(), {
    text: '  Episode 5 was beautiful\n',
    spoiler: false,
    sending: true,
    said: null,
    wait: 0,
    out: false,
  })
  // Pressed again while the first is under way: nothing.
  doings.post()
  assert.deepEqual(bodies(), ['Episode 5 was beautiful'])
  await answer(MESSAGE)
  assert.deepEqual(shown(), {
    text: '',
    spoiler: false,
    sending: false,
    said: null,
    wait: 0,
    out: false,
  })
})

test('a refusal keeps the text, says why, and sends nothing more by itself; a send with no answer, or one to send once more after a sign-in renewed, the same', async () => {
  const { doings, sent, shown, answer } = composerWith()
  for (const said of [
    { error: 'message-blocked' },
    { error: 'banned' },
    { error: 'handle-required' },
    { error: 'no-answer' },
    { error: 'renewed' },
    { error: 'token-expired' },
  ]) {
    doings.type('that ending')
    doings.post()
    await answer(said)
    assert.deepEqual(shown(), {
      text: 'that ending',
      spoiler: false,
      sending: false,
      said,
      wait: 0,
      out: false,
    })
  }
  assert.equal(sent.length, 6, 'a refusal or no answer was sent again')
})

test('while the socket is out, as Reconnecting shows, the text stays as it is and nothing sends; back, Post sends it', async () => {
  const { doings, bodies, shown, answer } = composerWith()
  doings.type('half a tho')
  doings.out(true)
  doings.type('half a thought')
  doings.post()
  assert.deepEqual(bodies(), [], 'it sent while the socket was out')
  assert.deepEqual(shown(), {
    text: 'half a tho',
    spoiler: false,
    sending: false,
    said: null,
    wait: 0,
    out: true,
  })
  doings.out(false)
  doings.type('half a thought')
  doings.post()
  assert.deepEqual(bodies(), ['half a thought'])
  await answer(MESSAGE)
  assert.deepEqual(shown(), {
    text: '',
    spoiler: false,
    sending: false,
    said: null,
    wait: 0,
    out: false,
  })
})

test('the Spoiler toggle sends spoiler: true, toggles off while idle, resets once posted, stays on after a refusal, and waits while sending or out', async () => {
  const { doings, sent, shown, notifications, answer } = composerWith()
  doings.type('The phantom Himmel scene')
  doings.spoiler(true)
  assert.equal(shown()?.spoiler, true)
  const before = notifications()
  doings.spoiler(true)
  assert.equal(notifications(), before, 'idempotent spoiler(true) re-notified')
  doings.spoiler(false)
  assert.equal(shown()?.spoiler, false)
  doings.spoiler(true)
  assert.equal(shown()?.spoiler, true)
  // Refused: both text and spoiler stay.
  doings.post()
  assert.deepEqual(sent, [{ body: 'The phantom Himmel scene', spoiler: true }])
  // Locked while sending.
  doings.spoiler(false)
  assert.equal(shown()?.spoiler, true)
  await answer({ error: 'message-blocked' })
  assert.equal(shown()?.spoiler, true)
  // Locked while out.
  doings.out(true)
  doings.spoiler(false)
  assert.equal(shown()?.spoiler, true)
  doings.out(false)
  // Posted cleanly: retry still sends spoiler: true, then resets to false with the text.
  doings.post()
  assert.deepEqual(sent[1], { body: 'The phantom Himmel scene', spoiler: true })
  await answer({ message: { ...MESSAGE.message, spoiler: true } })
  assert.deepEqual(shown(), {
    text: '',
    spoiler: false,
    sending: false,
    said: null,
    wait: 0,
    out: false,
  })
})

test('a send refused token-expired, once chat has signed in again, says to send it once more; one whose sign-in it couldn’t renew, to sign in again', () => {
  assert.deepEqual(
    [
      refusalLine({ error: 'renewed' }, WORDS.postWait),
      refusalLine({ error: 'token-expired' }, WORDS.postWait),
    ],
    ['Signed in again. Send it once more.', 'Your sign-in ended. Sign in again to post.'],
  )
})

/** A clock the check moves, for the limit's count. */
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  return (ms: number) => t.mock.timers.tick(ms)
}

test('a limit’s refusal counts its seconds down, Post waiting until 0, then sends again', async (t) => {
  const tick = clock(t)
  const { doings, bodies, shown, answer } = composerWith()
  doings.type('sixth')
  doings.post()
  await answer({ error: 'rate-limited', retryAfterMs: 4_200 })
  assert.deepEqual(shown(), {
    text: 'sixth',
    spoiler: false,
    sending: false,
    said: { error: 'rate-limited', retryAfterMs: 4_200 },
    wait: 5,
    out: false,
  })
  const waits: (number | undefined)[] = []
  for (let second = 0; second < 5; second++) {
    doings.post()
    tick(1000)
    waits.push(shown()?.wait)
  }
  assert.deepEqual(waits, [4, 3, 2, 1, 0])
  assert.equal(shown()?.said, null, 'the limit’s line stayed once its wait was over')
  assert.deepEqual(bodies(), ['sixth'], 'Post sent while the limit had seconds left')
  doings.post()
  assert.deepEqual(bodies(), ['sixth', 'sixth'])
  await answer(MESSAGE)
  doings.stop()
})
