import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as shared from '@anibeam/shared'

test('the package exports the room, message and report schemas and the error codes', () => {
  assert.deepEqual(Object.keys(shared).sort(), [
    'ADMIN_ACTIONS',
    'ERROR_CODES',
    'REPORT_REASONS',
    'adminBanSchema',
    'adminRoleSchema',
    'messageReportSchema',
    'messageSendSchema',
    'roomKeySchema',
    'roomPayloadSchema',
  ])
  assert.deepEqual(shared.ERROR_CODES, [
    'invalid',
    'not-found',
    'sign-in-required',
    'bad-token',
    'handle-taken',
    'handle-already-set',
    'too-many-rooms',
    'handle-required',
    'not-joined',
    'rate-limited',
    'too-many-connections',
    'message-blocked',
    'handle-blocked',
    'banned',
    'cannot-report-own',
    'token-expired',
    'forbidden',
    'server-error',
  ])
  assert.equal(shared.roomKeySchema.safeParse('anime:1:all').success, true)
})

test('zod is imported only as zod/mini, which web can tree-shake to what it uses', () => {
  const files = globSync('src/**/*.ts')
  assert.ok(files.length > 0)
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const [, from] of text.matchAll(/(?:from\s+|import\(\s*)['"](zod[^'"]*)['"]/g))
      assert.equal(from, 'zod/mini', file)
  }
})
