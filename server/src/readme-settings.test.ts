import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Every setting the chat server's code reads must be named in the README (the Phase 7 plan's PR 5,
// item 3), so a setting added to the server can never ship undocumented. Lives in server/ so
// Vercel's web-only build never assumes server/ is on disk.
const root = fileURLToPath(new URL('../../', import.meta.url))
const srcDir = join(root, 'server/src')
const readme = readFileSync(join(root, 'README.md'), 'utf8')

// PATH (server/src/db/cluster.ts) is the one OS variable the server reads to find Postgres binaries,
// not a setting of AniBeam's own.
const SKIP = new Set(['PATH'])

function walkSource(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === 'testing') continue
      files.push(...walkSource(join(dir, entry.name)))
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      files.push(join(dir, entry.name))
    }
  }
  return files
}

// Single-pass strip of comments and string/template literals so `/*` inside a string or line
// comment cannot mis-strip real code, and error text mentioning a setting cannot false-match.
function stripCommentsAndStrings(code: string) {
  return code.replace(
    /\/\*[\s\S]*?\*\/|\/\/.*$|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/gm,
    ' ',
  )
}

function matchesIn(code: string, pattern: RegExp): string[] {
  return [...stripCommentsAndStrings(code).matchAll(pattern)].map((match) => match[1])
}

/** Names from `settings` that do not appear as whole tokens in `text`. */
function missingFrom(text: string, settings: Iterable<string>) {
  return [...new Set(settings)]
    .toSorted()
    .filter((name) => !new RegExp(`(?<![A-Z0-9_])${name}(?![A-Z0-9_])`).test(text))
}

function serverProcessEnvNames() {
  const found = new Set<string>()
  for (const file of walkSource(srcDir)) {
    for (const name of matchesIn(
      readFileSync(file, 'utf8'),
      /\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g,
    ))
      if (!SKIP.has(name)) found.add(name)
  }
  return found
}

function configAndDevEnvNames() {
  const found = new Set<string>()
  for (const rel of ['config.ts', 'dev/settings.ts']) {
    const code = readFileSync(join(srcDir, rel), 'utf8')
    for (const name of matchesIn(code, /\benv\.([A-Z][A-Z0-9_]*)\b/g)) found.add(name)
  }
  const migrate = readFileSync(join(srcDir, 'db/migrate-file.ts'), 'utf8')
  for (const name of matchesIn(migrate, /\bparseEnv\([^)]*\)\.([A-Z][A-Z0-9_]*)\b/g))
    found.add(name)
  return found
}

test('every process.env setting in server/src (outside tests and testing/, except PATH) is named in the README', () => {
  const names = serverProcessEnvNames()
  assert.ok(names.size >= 3, `expected at least 3 process.env settings, found ${[...names]}`)
  assert.deepEqual(
    missingFrom(readme, names),
    [],
    'process.env settings read in server/src missing from README.md',
  )
})

test('every env setting in server/src/config.ts, dev/settings.ts, and db/migrate-file.ts is named in the README', () => {
  const names = configAndDevEnvNames()
  assert.ok(names.size >= 10, `expected at least 10 config/dev settings, found ${[...names]}`)
  assert.deepEqual(
    missingFrom(readme, names),
    [],
    'config/dev/migrate settings read in server/src missing from README.md',
  )
})

test('missingFrom catches a dropped setting of each kind without false partial matches', () => {
  const without = (name: string) =>
    readme.replace(new RegExp(`(?<![A-Z0-9_])${name}(?![A-Z0-9_])`, 'g'), 'REMOVED_SETTING')
  assert.deepEqual(missingFrom(without('PORT'), serverProcessEnvNames()), ['PORT'])
  assert.deepEqual(missingFrom(without('MAX_CONNECTIONS_PER_IP'), configAndDevEnvNames()), [
    'MAX_CONNECTIONS_PER_IP',
  ])
  assert.deepEqual(missingFrom(without('DEMO_WEB_ORIGIN'), configAndDevEnvNames()), [
    'DEMO_WEB_ORIGIN',
  ])
  assert.deepEqual(missingFrom(without('MIGRATE_DATABASE_URL'), configAndDevEnvNames()), [
    'MIGRATE_DATABASE_URL',
  ])
  // Removing FIREBASE_PROJECT_ID must fail even while VITE_FIREBASE_PROJECT_ID stays present.
  assert.deepEqual(missingFrom('Only VITE_FIREBASE_PROJECT_ID is here.', ['FIREBASE_PROJECT_ID']), [
    'FIREBASE_PROJECT_ID',
  ])
})
