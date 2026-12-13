import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Keeps documentation of runtime web env settings (VITE_*) aligned with README.md without coupling
// tests to historical phase prose or exact byte-budget table cells.
const root = fileURLToPath(new URL('../../../', import.meta.url))
const readme = readFileSync(`${root}README.md`, 'utf8')

function walkWebSource(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkWebSource(full))
    else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    )
      files.push(full)
  }
  return files
}

function webViteEnvNames() {
  const found = new Set<string>()
  for (const file of walkWebSource(`${root}web/src`)) {
    const code = readFileSync(file, 'utf8').replace(
      /\/\*[\s\S]*?\*\/|\/\/.*$|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/gm,
      ' ',
    )
    for (const match of code.matchAll(/\bimport\.meta\.env\.(VITE_[A-Z0-9_]+)\b/g))
      found.add(match[1])
  }
  return found
}

function missingWebSettings(text: string, names: Iterable<string>) {
  return [...new Set(names)]
    .toSorted()
    .filter((name) => !new RegExp(`(?<![A-Z0-9_])${name}(?![A-Z0-9_])`).test(text))
}

test('every import.meta.env.VITE_* setting in web/src is named in the README', () => {
  const names = webViteEnvNames()
  assert.ok(names.size >= 5, `expected at least 5 VITE_ settings, found ${[...names]}`)
  assert.deepEqual(
    missingWebSettings(readme, names),
    [],
    'VITE_ settings read in web/src missing from README.md',
  )
  const withoutAppId = readme.replace(/(?<![A-Z0-9_])VITE_FIREBASE_APP_ID(?![A-Z0-9_])/g, 'REMOVED')
  assert.deepEqual(missingWebSettings(withoutAppId, names), ['VITE_FIREBASE_APP_ID'])
})
