import assert from 'node:assert/strict'
import { test } from 'node:test'
// Web's own word map, which never imports this package (the Phase 7 plan's fixed choice 23): its
// file imports nothing but a type, so it is read here as it is.
import { REFUSALS } from '../../web/src/features/chat/words.ts'
import { ERROR_CODES } from './errors.ts'

test('web’s chat has words for every error code the server answers with, and for no other', () => {
  assert.deepEqual(Object.keys(REFUSALS).toSorted(), [...ERROR_CODES].toSorted())
})

test('each code’s words say what happened in words, never the code itself', () => {
  assert.deepEqual(
    Object.entries(REFUSALS)
      .filter(([code, words]) => words.trim() === '' || words.includes(code))
      .map(([code]) => code),
    [],
  )
})
