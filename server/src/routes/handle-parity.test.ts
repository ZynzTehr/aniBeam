// Web's copy of the handle rule against the server's (the Phase 7 plan's fixed choice 23, and PR
// 4, item 2): web never imports the server's code, nor the server web's, as its build would take
// in a file outside src/, so this reads web's file as text: the rule, and the words the handle
// picker shows for it before anything is typed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HANDLE } from './me.ts'

const WEB = readFileSync(
  new URL('../../../web/src/features/chat/handle.ts', import.meta.url),
  'utf8',
)

test('web’s handle rule is the server’s, and its words say the server’s lengths', () => {
  const rule = /^export const HANDLE = \/(.+)\/([a-z]*)$/m.exec(WEB)
  assert.ok(rule, 'no HANDLE in web’s handle.ts')
  assert.deepEqual(
    { source: rule[1], flags: rule[2] },
    {
      source: HANDLE.source,
      flags: HANDLE.flags,
    },
  )
  const words = /^export const HANDLE_RULE = '(.+)'$/m.exec(WEB)
  assert.ok(words, 'no HANDLE_RULE in web’s handle.ts')
  const [, least, most] = /\{(\d+),(\d+)\}/.exec(HANDLE.source) ?? []
  assert.equal(words[1], `${least} to ${most} letters, numbers or _`)
})
