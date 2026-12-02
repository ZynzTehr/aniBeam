import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// No secrets in the repo (fixed choice 35). The one secret is the database's password, so no file
// git tracks, or would add, may hold it. It comes in three forms: in a database address,
// postgres:// or postgresql:// with a user, a :, the password and an @; in one with ?password= or
// &password= after it, as some of Neon's forms write it (a JDBC address holds postgresql:// too);
// and as the value of PGPASSWORD, Postgres's own setting. A file not added yet is read too, so
// that it is checked before the commit that adds it, not after. Two kinds are allowed, and only
// these: a password that is a ${...} template, filled in as the code runs, as the tests' own
// throwaway Postgres's (db/cluster.ts), and the word PASSWORD in a .env.example file, which stands
// for the real one. An address with no password, as the tests' postgres://nobody@127.0.0.1:1/none,
// holds nothing to hide. The real address lives in the host's secret settings and in your own
// server/.env.migrate, which git ignores.

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** A database address with a password, which is the first group. */
const ADDRESS = /postgres(?:ql)?:\/\/[^\s:@/]*:([^\s@/]*)@/gi

/**
 * The password's other two forms, each the first group: after the address's ?, and Postgres's
 * own setting. The = is written [=], so that the pattern doesn't find itself in this file.
 */
const OTHERS = [
  /postgres(?:ql)?:\/\/[^\s?]*\?\S*?\bpassword[=]([^&\s'"`]*)/gi,
  /\bPGPASSWORD[=]([^\s'"`]+)/g,
]

/** A password the code fills in as it runs: ${...}, as in a template string. */
const TEMPLATE = /^\$\{[^{}]+\}$/

/** The word a .env.example's sample address has in place of the password. */
const PLACEHOLDER = 'PASSWORD'

/**
 * The passwords, in any of their forms, in `text`, the content of the file at `file` (a path from
 * the repo's root), that are not one of the two allowed kinds, each as `file:line: what held it`.
 */
function leaks(file: string, text: string) {
  const found: string[] = []
  const example = path.basename(file) === '.env.example'
  for (const [index, line] of text.split('\n').entries())
    for (const [held, password] of [ADDRESS, ...OTHERS].flatMap((form) => [...line.matchAll(form)]))
      if (!TEMPLATE.test(password) && !(example && password === PLACEHOLDER))
        found.push(`${file}:${index + 1}: ${held}`)
  return found
}

/**
 * Every file of the repo at `root` that git tracks, or would add: one not added yet that no
 * .gitignore leaves out. Each by its path from the root, with its text. The files git ignores,
 * such as server/.env and server/.env.migrate, are never read, nor .codex/, a local tool's folder
 * that isn't the project's.
 */
function files(root: string) {
  const names = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.', ':!.codex'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean)
  // A file deleted but not yet committed, or a link, has no text of its own to read.
  return names
    .filter((name) => lstatSync(path.join(root, name), { throwIfNoEntry: false })?.isFile())
    .map((name) => ({ name, text: readFileSync(path.join(root, name), 'utf8') }))
}

/**
 * Whether `root` is the top folder of a git repository. A copy of the repo made without its .git
 * folder, as design-research/tools/plant/mkcopy.sh makes for trying a change, isn't, and has no
 * list of files to read.
 */
function isRepo(root: string) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return realpathSync(top.trim()) === realpathSync(root)
  } catch {
    return false
  }
}

// The test's own addresses are put together as it runs, so that this file holds none.
const at = '@'
const pass = 'password='
const pg = 'PGPASSWORD='

test("no file git tracks or would add holds the database's password, but the two allowed kinds", (t) => {
  if (!isRepo(ROOT)) {
    t.skip(`${ROOT} isn't a git repository, as a copy made without its .git isn't`)
    return
  }
  const found = files(ROOT)
  const names = found.map((file) => file.name)
  for (const name of ['README.md', 'server/.env.example', 'server/src/db/cluster.ts'])
    assert.ok(names.includes(name), `${name} not read`)
  assert.deepEqual(
    found.flatMap(({ name, text }) => leaks(name, text)),
    [],
  )
  // Both kinds are there, so neither is allowed for nothing.
  const allowed = found.flatMap(({ name, text }) =>
    [...text.matchAll(ADDRESS)].map(([, password]) => `${name}: ${password}`),
  )
  assert.ok(allowed.includes('server/src/db/cluster.ts: ${password}'), allowed.join('\n'))
  assert.ok(allowed.includes(`server/.env.example: ${PLACEHOLDER}`), allowed.join('\n'))
})

test('a password is found in any of its forms, in either scheme, in any file, and only the two kinds pass', () => {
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
    ['README.md', `postgresql://ep-x.neon.tech/neondb?user=neondb_owner&${pass}npg_AbC123`],
    ['README.md', `jdbc:postgresql://ep-x.neon.tech/neondb?${pass}npg_AbC123&user=u`],
    ['notes.sh', `export ${pg}npg_AbC123 && psql`],
    ['server/.env.example', `${pg}hunter2`],
    ['server/.env.example', `postgres://ep-x.neon.tech/db?${pass}hunter2`],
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
    ['server/.env.example', `# ${pg}${PLACEHOLDER}`],
    ['server/.env.example', `postgres://ep-x.neon.tech/db?user=u&${pass}${PLACEHOLDER}`],
    ['server/src/db/cluster.ts', `env: { ${pg}\${password} }`],
    ['README.md', 'postgres://ep-x.neon.tech/neondb?sslmode=require&sslpassword'],
    ['README.md', `${pg} is Postgres's own setting, and PGPASSWORD alone names it`],
  ])
    assert.deepEqual(caught(file, line), [], `${file}: ${line}`)
})

test('a file not added yet is read, and one git ignores, or under .codex/, is not', (t) => {
  // A repository of the test's own, so that nothing is written into this one.
  const root = mkdtempSync(path.join(tmpdir(), 'anibeam-secrets-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '--quiet'], { cwd: root })
  const leak = `postgres://anibeam:s3cret${at}ep-x.neon.tech/neondb`
  writeFileSync(path.join(root, '.gitignore'), '.env\n')
  writeFileSync(path.join(root, 'notes.md'), `first line\n${leak}\n`)
  writeFileSync(path.join(root, '.env'), `DATABASE_URL=${leak}\n`)
  mkdirSync(path.join(root, '.codex'))
  writeFileSync(path.join(root, '.codex', 'notes.md'), `${leak}\n`)
  const found = files(root)
  assert.deepEqual(found.map((file) => file.name).sort(), ['.gitignore', 'notes.md'])
  assert.deepEqual(
    found.flatMap(({ name, text }) => leaks(name, text)),
    [`notes.md:2: postgres://anibeam:s3cret${at}`],
  )
})

test("a folder that isn't a git repository's top is told apart, so that a copy skips the check", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'anibeam-secrets-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.equal(isRepo(root), false)
  execFileSync('git', ['init', '--quiet'], { cwd: root })
  assert.equal(isRepo(root), true)
  mkdirSync(path.join(root, 'server'))
  assert.equal(isRepo(path.join(root, 'server')), false)
})
