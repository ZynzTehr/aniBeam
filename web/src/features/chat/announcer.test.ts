import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { announcer, SEVERAL_MS } from './announcer.ts'
import type { Message } from './history.ts'

/** A message of id `id`, from `handle`, a spoiler if `spoiler`. */
const message = (id: number, handle = 'aki', spoiler = false): Message => ({
  id,
  roomKey: 'anime:1:ep:5',
  handle,
  body: `message ${id}`,
  spoiler,
  createdAt: '2026-12-07T10:00:00.000Z',
})

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
afterEach(() => mock.timers.reset())

/**
 * An announcer, and what it said, each with when, in ms from its start; `at` moves time on to then,
 * 500 ms at a time, so that what it says as a wait ends is noted at that wait's end.
 */
function listening() {
  let now = 0
  const said: [number, string][] = []
  const heard = announcer((words) => said.push([now, words]))
  const at = (ms: number) => {
    while (now < ms) {
      now += 500
      mock.timers.tick(500)
    }
  }
  return { heard, said, at }
}

test('one message is said at once as its sender and its words, a spoiler as its sender alone; one after 3 s quiet, at once too', () => {
  const { heard, said, at } = listening()
  heard.heard(message(1))
  at(SEVERAL_MS)
  heard.heard(message(2, 'rei', true))
  at(4 * SEVERAL_MS)
  assert.deepEqual(said, [
    [0, 'aki: message 1'],
    [SEVERAL_MS, 'rei posted a spoiler'],
  ])
})

test('several within 3 s: the first at once, then as how many came in those 3 s', () => {
  const { heard, said, at } = listening()
  heard.heard(message(1))
  heard.heard(message(2))
  at(1_000)
  heard.heard(message(3, 'rei'))
  at(4 * SEVERAL_MS)
  assert.deepEqual(said, [
    [0, 'aki: message 1'],
    [SEVERAL_MS, '3 new messages'],
  ])
})

test('ten messages 1 s apart are heard every 3 s, each count of its own 3 s, not at each message', () => {
  const { heard, said, at } = listening()
  for (let i = 0; i < 10; i++) {
    at(i * 1_000 + 500)
    heard.heard(message(i + 1))
  }
  at(60_000)
  assert.deepEqual(said, [
    [500, 'aki: message 1'],
    [3_500, '3 new messages'],
    [6_500, '3 new messages'],
    [9_500, '3 new messages'],
    [12_500, 'aki: message 10'],
  ])
  for (let i = 1; i < said.length; i++)
    assert.ok(said[i][0] - said[i - 1][0] >= SEVERAL_MS, 'said twice within 3 s')
})

test('stopped, it says nothing more', () => {
  const { heard, said, at } = listening()
  heard.heard(message(1))
  heard.heard(message(2))
  heard.stop()
  at(4 * SEVERAL_MS)
  assert.deepEqual(said, [[0, 'aki: message 1']])
})

test('hide(id) drops hidden messages during the 3 s window cleanly across single, multiple, and first-window cases', () => {
  // Cooldown window: single buffered message hidden -> silence.
  {
    const { heard, said, at } = listening()
    heard.heard(message(1))
    heard.heard(message(2))
    at(SEVERAL_MS)
    heard.heard(message(3))
    heard.hide(3)
    at(4 * SEVERAL_MS)
    assert.deepEqual(said, [
      [0, 'aki: message 1'],
      [SEVERAL_MS, '2 new messages'],
    ])
  }
  // Cooldown window: hide last of 2 buffered -> speaks the remaining first one, never crashes.
  {
    const { heard, said, at } = listening()
    heard.heard(message(1))
    heard.heard(message(2))
    at(SEVERAL_MS)
    heard.heard(message(3))
    heard.heard(message(4))
    heard.hide(4)
    at(4 * SEVERAL_MS)
    assert.deepEqual(said, [
      [0, 'aki: message 1'],
      [SEVERAL_MS, '2 new messages'],
      [2 * SEVERAL_MS, 'aki: message 3'],
    ])
  }
  // Cooldown window: hide first of 2 buffered -> speaks the remaining second; hide both -> silence.
  {
    const { heard, said, at } = listening()
    heard.heard(message(1))
    heard.heard(message(2))
    at(SEVERAL_MS)
    heard.heard(message(3))
    heard.heard(message(4))
    heard.hide(3)
    at(2 * SEVERAL_MS)
    heard.heard(message(5))
    heard.heard(message(6))
    heard.hide(6)
    heard.hide(5)
    at(4 * SEVERAL_MS)
    assert.deepEqual(said, [
      [0, 'aki: message 1'],
      [SEVERAL_MS, '2 new messages'],
      [2 * SEVERAL_MS, 'aki: message 4'],
    ])
  }
  // Initial window: hiding already-spoken first message does not swallow a second message.
  {
    const { heard, said, at } = listening()
    heard.heard(message(1))
    heard.hide(1)
    heard.heard(message(2))
    at(2 * SEVERAL_MS)
    assert.deepEqual(said, [
      [0, 'aki: message 1'],
      [SEVERAL_MS, 'aki: message 2'],
    ])
  }
})
