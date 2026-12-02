import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// No secrets in the repo (fixed choice 35). The one secret is the database's address, which holds
// its password, so no file git tracks may hold a database address with a password in it:
// postgres:// or postgresql://, a user, a :, a password and an @. Two kinds are allowed, and only
// these: a password that is a ${...} template, filled in as the code runs, as the tests' own
// throwaway Postgres's (db/cluster.ts), and the word PASSWORD in a .env.example file, which stands
// for the real one. An address with no password, as the tests' postgres://nobody@127.0.0.1:1/none,
// holds nothing to hide. The real address lives in the host's secret settings and in your own
// server/.env.migrate, which git ignores.

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** A database address with a password, which is the first group. */
const ADDRESS = /postgres(?:ql)?:\/\/[^\s:@/]*:([^\s@/]*)@/gi

/** A password the code fills in as it runs: ${...}, as in a template string. */
const TEMPLATE = /^\$\{[^{}]+\}$/

/** The word a .env.example's sample address has in place of the password. */
const PLACEHOLDER = 'PASSWORD'

/**
 * The addresses with a password in `text`, the content of the file at `file` (a path from the
 * repo's root), that are not one of the two allowed kinds, each as `file:line: address`.
 */
function leaks(file: string, text: string) {
  const found: string[] = []
  const example = path.basename(file) === '.env.example'
  for (const [index, line] of text.split('\n').entries())
    for (const [address, password] of line.matchAll(ADDRESS))
      if (!TEMPLATE.test(password) && !(example && password === PLACEHOLDER))
        found.push(`${file}:${index + 1}: ${address}`)
  return found
}

/** Every file git tracks, by its path from the repo's root, with its text. */
function tracked() {
  const names = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
  // A file deleted but not yet committed, or a link, has no text of its own to read.
  return names
    .filter((name) => lstatSync(path.join(ROOT, name), { throwIfNoEntry: false })?.isFile())
    .map((name) => ({ name, text: readFileSync(path.join(ROOT, name), 'utf8') }))
}

// The test's own addresses are put together as it runs, so that this file holds none.
const at = '@'

test('no file git tracks holds a database address with a password, but the two allowed kinds', () => {
  const files = tracked()
  const names = files.map((file) => file.name)
  for (const name of ['README.md', 'server/.env.example', 'server/src/db/cluster.ts'])
    assert.ok(names.includes(name), `${name} not read`)
  assert.deepEqual(
    files.flatMap(({ name, text }) => leaks(name, text)),
    [],
  )
  // Both kinds are there, so neither is allowed for nothing.
  const allowed = files.flatMap(({ name, text }) =>
    [...text.matchAll(ADDRESS)].map(([, password]) => `${name}: ${password}`),
  )
  assert.ok(allowed.includes('server/src/db/cluster.ts: ${password}'), allowed.join('\n'))
  assert.ok(allowed.includes(`server/.env.example: ${PLACEHOLDER}`), allowed.join('\n'))
})

test('a password is found in either scheme, in any file, and only the two kinds pass', () => {
  const caught = (file: string, line: string) => leaks(file, `first line\n${line}\n`)
  for (const [file, line] of [
    ['README.md', `postgres://a:b${at}host/db`],
    ['README.md', `See postgresql://anibeam:s3cret${at}ep-x.neon.tech/neondb?sslmode=require.`],
    ['README.md', `POSTGRES://a:b${at}host/db`],
    [
      'server/src/db/cluster.ts',
      `url: \`postgres://postgres:hunter2${at}127.0.0.1:5432/postgres\``,
    ],
    ['server/src/db/cluster.ts', `url: \`postgres://postgres:\${a}\${b}${at}127.0.0.1/postgres\``],
    ['README.md', `MIGRATE_DATABASE_URL=postgres://anibeam:${PLACEHOLDER}${at}host/anibeam`],
    ['server/.env.example', `DATABASE_URL=postgres://anibeam:hunter2${at}host/anibeam`],
    ['server/.env.example.bak', `DATABASE_URL=postgres://anibeam:${PLACEHOLDER}${at}host/x`],
    ['server/.env', `DATABASE_URL=postgres://anibeam:${PLACEHOLDER.toLowerCase()}${at}host/x`],
    ['web/src/x.ts', `const url = 'postgres://:b${at}host/db'`],
  ])
    assert.equal(caught(file, line).length, 1, `${file}: ${line}`)
  assert.deepEqual(caught('README.md', `postgres://a:b${at}host/db`), [
    `README.md:2: postgres://a:b${at}`,
  ])
  for (const [file, line] of [
    ['server/src/db/cluster.ts', `url: \`postgres://postgres:\${password}${at}127.0.0.1:5432/x\``],
    ['server/.env.example', `DATABASE_URL=postgres://anibeam:${PLACEHOLDER}${at}host/anibeam`],
    ['web/.env.example', `# postgresql://anibeam:${PLACEHOLDER}${at}host/anibeam`],
    ['server/src/app.test.ts', `'postgres://nobody${at}127.0.0.1:1/none'`],
    ['README.md', 'postgres:// or postgresql://, a user, a :, a password and an @'],
  ])
    assert.deepEqual(caught(file, line), [], `${file}: ${line}`)
})
