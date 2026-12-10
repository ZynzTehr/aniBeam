import assert from 'node:assert/strict'
import { test } from 'node:test'
// Web's own copy of the report reasons, which never imports this package (fixed choice 23).
import { REPORT_REASONS as WEB_REASONS } from '../../web/src/features/chat/report.ts'
import { REPORT_REASONS } from './report.ts'

test('web’s chat lists the exact same report reasons as shared’s schema, in order', () => {
  assert.deepEqual([...WEB_REASONS], [...REPORT_REASONS])
})
