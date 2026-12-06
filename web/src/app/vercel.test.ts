import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isListPath, isMoodPath, titleIdFrom } from '../lib/route.ts'

// Vercel serves web/ (its project's root directory) as files. A typed or shared address such as
// /anime/154587 is no file, so with no rewrite Vercel answers it with 404.html and a 404, and the
// app never runs. So web/vercel.json rewrites each address the app knows to index.html, and only
// those: since the error-screens PR (the user's pick 2B, 2026-12-06) any other address gets the
// page not found, web/public/404.html, with a real 404. `npm run dev` and `vite preview` answer
// every address with index.html themselves, so neither can catch a rule that is missing or too
// wide: only this check can. Vercel looks for a file first, so the built scripts, styles and fonts,
// / (index.html) and 404.html itself are still served as themselves.
const web = fileURLToPath(new URL('../../', import.meta.url))
const config = JSON.parse(readFileSync(`${web}vercel.json`, 'utf8'))

/**
 * A rewrite's source as the regular expression Vercel matches an address's path against. Vercel
 * reads a source with path-to-regexp, strict, as its own code does (sourceToRegex in
 * @vercel/build-utils, read in the Vercel CLI 65.2.0): the whole path, from start to end, with no
 * last slash taken as optional, so each address has its twin with the slash. Its matching ignores
 * case (Vercel's docs say so, and vercel dev's router adds the i flag), so /LIST reaches the app
 * too, which turns it into /, as any address it doesn't know: a known gap. This reads only the
 * simple sources vercel.json holds, plain words, slashes and unnamed groups, which path-to-regexp
 * reads as the regular expression they spell; anything else fails here, to be read by hand.
 */
function sourceToRegExp(source: string) {
  const parts = source.split(/(\([^()]*\))/)
  for (const [index, part] of parts.entries())
    if (index % 2 === 0)
      assert.match(part, /^[\w/-]*$/, `${source}: more than this check can read as Vercel does`)
  return new RegExp(`^${parts.join('')}$`, 'i')
}

const rewrites: { source: string; destination: string }[] = config.rewrites
const sources = rewrites.map(({ source }) => sourceToRegExp(source))
/** Whether Vercel gives an address the app: / as the file index.html, the rest by a rewrite. */
const reachesApp = (address: string) => {
  const { pathname } = new URL(address, 'https://ani-beam.vercel.app')
  return pathname === '/' || sources.some((source) => source.test(pathname))
}

// The addresses a visitor can type or be sent: a title's, with or without a last slash and with a
// chat room's ?ep=, My List's with its tab, and /mood, the spec's address for the mood sliders,
// which the app sends to /#pull. A fragment never reaches Vercel.
const KNOWN = [
  '/',
  '/anime/154587',
  '/anime/154587/',
  '/anime/1?ep=5',
  '/anime/154587?ep=all',
  '/anime/999999999',
  '/list',
  '/list/',
  '/list?tab=want',
  '/mood',
  '/mood/',
  '/#r=abc',
]
// And ones it doesn't know, which get the page not found: no title has id 0, a leading zero or
// letters, or more than 9 digits (see titleIdFrom), and nothing lies under a page's address.
const UNKNOWN = [
  '/banana',
  '/a/b/c',
  '/anime',
  '/anime/',
  '/anime/0',
  '/anime/01',
  '/anime/abc',
  '/anime/1234567890',
  '/anime/1/x',
  '/list/x',
  '/lists',
  '/mood/x',
  '/index.htm',
]

test('Vercel gives the app only the addresses it knows, and answers the rest with 404.html', () => {
  for (const { destination } of rewrites) assert.equal(destination, '/index.html')
  for (const address of KNOWN) assert.ok(reachesApp(address), `${address} should reach the app`)
  for (const address of UNKNOWN)
    assert.ok(!reachesApp(address), `${address} should get the page not found, not the app`)
  // The known gap: Vercel ignores case, the app doesn't (see sourceToRegExp).
  assert.ok(reachesApp('/LIST'), '/LIST reaches the app, which turns it into /')
  assert.ok(existsSync(`${web}index.html`), 'the rewrites need web/index.html, the app’s page')
})

// The app knows /, /list, /mood and a title's address (route.ts), and turns any other into /
// (App). Over every path made of these words, one to three deep, with and without a last slash,
// Vercel must give the app the same ones: a rewrite too wide sends an address the app doesn't
// know to it, which turns it into / with a 200; one too narrow, a link the app makes to a 404.
const WORDS = ['anime', 'list', 'mood', 'x', '0', '1', '01', '154587', '999999999', '1000000000']

test('the addresses Vercel gives the app are the ones the app knows', () => {
  let paths = ['']
  const all = new Set(['/'])
  for (let depth = 1; depth <= 3; depth++) {
    paths = paths.flatMap((path) => WORDS.map((word) => `${path}/${word}`))
    for (const path of paths) all.add(path).add(`${path}/`)
  }
  const disagree = [...all].filter(
    (path) =>
      reachesApp(path) !==
      (path === '/' || isListPath(path) || isMoodPath(path) || titleIdFrom(path) !== null),
  )
  assert.ok(all.size > 2000, `only ${all.size} paths`)
  assert.deepEqual(
    disagree.slice(0, 12),
    [],
    `Vercel and the app disagree on ${disagree.length} addresses, these first`,
  )
})

test('Vercel changes no address on the way: no redirect, clean URLs or trailing-slash rule', () => {
  // A trailing-slash or clean-URL rule would redirect /anime/154587/ before the rewrite runs.
  assert.deepEqual(Object.keys(config), ['rewrites'])
})

// The page not found (the user's pick 2B): Vercel serves web/public/404.html, copied to the site as
// it is, for any address no file and no rewrite answers. It runs no JavaScript, so it costs a
// normal visit nothing, and carries its own copy of the site's look, held here to index.css.
function readNotFound() {
  assert.ok(
    existsSync(`${web}public/404.html`),
    'there should be a page not found, public/404.html',
  )
  return readFileSync(`${web}public/404.html`, 'utf8')
}
const indexCss = readFileSync(`${web}src/styles/index.css`, 'utf8')

test('the page not found runs no script and links to Discover and My List', () => {
  const notFound = readNotFound()
  assert.doesNotMatch(notFound, /<script\b/i, 'the page not found should run no script')
  assert.doesNotMatch(notFound, /\son[a-z]+\s*=|javascript:/i, 'nor a script in an attribute')
  assert.match(notFound, /<h1>Page not found\.<\/h1>/)
  assert.deepEqual(
    [...notFound.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].map(([, href]) => href),
    ['/', '/list'],
  )
})

test('the page not found draws in the site’s colors and fonts', () => {
  const notFound = readNotFound()
  // A custom property's value as a :root { } in this text declares it.
  const token = (text: string, name: string) =>
    new RegExp(`:root\\s*{[^}]*?--${name}:\\s*([^;]+);`).exec(text)?.[1].trim()
  for (const name of ['paper', 'ink', 'hot', 'hot-text']) {
    assert.ok(token(indexCss, name), `index.css should declare --${name}`)
    assert.equal(token(notFound, name), token(indexCss, name), `--${name}`)
  }
  // Its @font-face rules are index.css's own, and each file they and the preloads name is there.
  const fontFaces = (text: string) =>
    [...text.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, rule]) =>
      rule.replace(/\s+/g, ' ').trim(),
    )
  assert.equal(fontFaces(indexCss).length, 3)
  assert.deepEqual(fontFaces(notFound), fontFaces(indexCss))
  const files = [...notFound.matchAll(/(?:url\(')?(\/fonts\/[^')"]+)/g)].map(([, path]) => path)
  assert.equal(files.length, 6, 'three @font-face rules and three preloads')
  for (const path of files) assert.ok(existsSync(`${web}public${path}`), `no ${path} in web/public`)
})
