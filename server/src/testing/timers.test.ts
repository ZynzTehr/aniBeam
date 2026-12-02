import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fakeTimers } from './timers.ts'

test('fake timers run each timer due, earliest first and at its own time, and no other', () => {
  const timers = fakeTimers(1_000)
  const ran: string[] = []
  timers.setTimeout(() => ran.push(`b at ${timers.now()}`), 500)
  timers.setTimeout(() => ran.push(`a at ${timers.now()}`), 200)
  const cleared = timers.setTimeout(() => ran.push('cleared'), 100)
  timers.setTimeout(() => ran.push('later'), 5_000)
  timers.clearTimeout(cleared)
  assert.equal(timers.pending, 3)
  // A late timer: the clock moves, and nothing runs.
  timers.setTo(1_600)
  assert.deepEqual(ran, [])
  timers.runTo(1_600)
  assert.deepEqual(ran, ['a at 1200', 'b at 1500'])
  assert.equal(timers.now(), 1_600)
  assert.equal(timers.pending, 1)
})
