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
// / (index.html) and 404.html itself are still served as themselves. Checked on the live site
// after the merge (2026-12-06): an address under /api gets Vercel's own NOT_FOUND page, not
// 404.html, still with a 404 status, which nothing here can change or check.
const web = fileURLToPath(new URL('../../', import.meta.url))
const config = JSON.parse(readFileSync(`${web}vercel.json`, 'utf8'))

/**
 * A rewrite's source as the regular expression Vercel matches an address's path against. Vercel
 * reads a source with path-to-regexp, strict, as its own code does (sourceToRegex in
 * @vercel/build-utils, read in the Vercel CLI 65.2.0): the whole path, from start to end, with no
 * last slash taken as optional, so each address has its twin with the slash, and with case
 * mattering, so /LIST gets the page not found as /banana does. The live site, checked after the
 * merge (2026-12-06), answers /LIST and /Anime/154587 with a 404, though Vercel's docs say
 * matching ignores case and vercel dev's router adds the i flag. This reads only the
 * simple sources vercel.json holds, plain words, slashes and unnamed groups, which path-to-regexp
 * reads as the regular expression they spell; anything else fails here, to be read by hand.
 */
function sourceToRegExp(source: string) {
  const parts = source.split(/(\([^()]*\))/)
  for (const [index, part] of parts.entries())
    if (index % 2 === 0)
      assert.match(part, /^[\w/-]*$/, `${source}: more than this check can read as Vercel does`)
  return new RegExp(`^${parts.join('')}$`)
}

const rewrites: { source: string; destination: string }[] = config.rewrites
const sources = rewrites.map(({ source }) => sourceToRegExp(source))
/** Which destination Vercel rewrites `address` to, or null when 404.html answers it. */
const destinationOf = (address: string) => {
  const { pathname } = new URL(address, 'https://ani-beam.vercel.app')
  if (pathname === '/') return '/index.html'
  const index = sources.findIndex((source) => source.test(pathname))
  return index >= 0 ? rewrites[index].destination : null
}
/** Whether Vercel gives an address the main app: / as index.html, or a rewrite to /index.html. */
const reachesApp = (address: string) => destinationOf(address) === '/index.html'
/** Whether Vercel gives an address the separate admin desk entry (/admin.html). */
const reachesAdmin = (address: string) => destinationOf(address) === '/admin.html'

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
  '/admin/x',
  '/admins',
  '/index.htm',
]

test('Vercel gives the app only the addresses it knows, /admin to admin.html, and the rest to 404.html', () => {
  // A rewrite with has or missing applies only to some requests (with a header, a cookie, a query
  // or a host), so its address would get the page not found on the rest, which this check can't
  // see: so each rewrite is a source and a destination, nothing more.
  for (const rewrite of rewrites)
    assert.deepEqual(
      Object.keys(rewrite).sort(),
      ['destination', 'source'],
      `${rewrite.source}: a rewrite should have a source and a destination alone`,
    )
  for (const { destination } of rewrites)
    assert.ok(
      destination === '/index.html' || destination === '/admin.html',
      `unexpected destination ${destination}`,
    )
  for (const address of KNOWN) assert.ok(reachesApp(address), `${address} should reach the app`)
  for (const address of ['/admin', '/admin/', '/admin?tab=users'])
    assert.ok(reachesAdmin(address), `${address} should reach /admin.html`)
  for (const address of UNKNOWN)
    assert.equal(destinationOf(address), null, `${address} should get the page not found`)
  // Case matters, as on the live site (see sourceToRegExp).
  for (const address of [
    '/LIST',
    '/List/',
    '/MOOD',
    '/ADMIN',
    '/Admin/',
    '/Anime/154587',
    '/ANIME/154587/',
  ])
    assert.equal(
      destinationOf(address),
      null,
      `${address} should get the page not found, as on the live site`,
    )
  assert.ok(existsSync(`${web}index.html`), 'the rewrites need web/index.html, the app’s page')
  assert.ok(existsSync(`${web}admin.html`), 'the rewrites need web/admin.html, the admin desk page')
})

// The app knows /, /list, /mood and a title's address (route.ts), and /admin reaches admin.html.
// Over every path made of these words, one to three deep, with and without a last slash,
// Vercel must match exactly: a rewrite too wide sends an unknown address to an app page with 200.
const WORDS = [
  'anime',
  'list',
  'mood',
  'admin',
  'x',
  '0',
  '1',
  '01',
  '154587',
  '999999999',
  '1000000000',
]

test('the addresses Vercel gives the app and admin desk are the exact ones they know', () => {
  let paths = ['']
  const all = new Set(['/'])
  for (let depth = 1; depth <= 3; depth++) {
    paths = paths.flatMap((path) => WORDS.map((word) => `${path}/${word}`))
    for (const path of paths) all.add(path).add(`${path}/`)
  }
  const expectedDestination = (path: string) =>
    path === '/' || isListPath(path) || isMoodPath(path) || titleIdFrom(path) !== null
      ? '/index.html'
      : path === '/admin' || path === '/admin/'
        ? '/admin.html'
        : null
  const disagree = [...all].filter((path) => destinationOf(path) !== expectedDestination(path))
  assert.ok(all.size > 2000, `only ${all.size} paths`)
  assert.deepEqual(
    disagree.slice(0, 12),
    [],
    `Vercel and the app disagree on ${disagree.length} addresses, these first`,
  )
})

test('Vercel changes no address on the way and sets baseline security headers', () => {
  // A trailing-slash or clean-URL rule would redirect /anime/154587/ before the rewrite runs, so
  // vercel.json holds only rewrites and security headers.
  assert.deepEqual(Object.keys(config).sort(), ['headers', 'rewrites'])
  const rules = config.headers as Array<{
    source: string
    headers: Array<{ key: string; value: string }>
  }>
  assert.equal(rules.length, 1)
  assert.equal(rules[0].source, '/(.*)')
  const map = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]))
  assert.equal(map['X-Content-Type-Options'], 'nosniff')
  assert.equal(map['X-Frame-Options'], 'DENY')
  assert.equal(map['Referrer-Policy'], 'strict-origin-when-cross-origin')
  assert.ok(map['Permissions-Policy'])
  assert.match(map['Content-Security-Policy'] ?? '', /frame-ancestors 'none'/)
  assert.match(map['Content-Security-Policy'] ?? '', /default-src 'self'/)
})

// The page not found (the user's pick 2B): Vercel serves web/public/404.html, copied to the site as
// it is, for any address no file and no rewrite answers. It runs no JavaScript, so it costs a
// normal visit nothing, and carries its own copy of the site's look, held here to the site's own
// stylesheets: its tokens and fonts to index.css, its paper, card and buttons to the rules of the
// same names there and in components.css.
function readNotFound() {
  assert.ok(
    existsSync(`${web}public/404.html`),
    'there should be a page not found, public/404.html',
  )
  return readFileSync(`${web}public/404.html`, 'utf8')
}
const indexCss = readFileSync(`${web}src/styles/index.css`, 'utf8')
const componentsCss = readFileSync(`${web}src/components/components.css`, 'utf8')
// Tailwind's base, which the site's pages have from Tailwind (index.css imports it).
const preflightCss = readFileSync(
  fileURLToPath(import.meta.resolve('tailwindcss/preflight.css')),
  'utf8',
)

type Rule = { selectors: string[]; declarations: Map<string, string> }

/**
 * A stylesheet's plain rules, in order, each with its selectors and its declarations, its values
 * with their spaces made alike. Those inside @layer count, as index.css's body rule is one; those
 * inside any other at-rule (@media, @font-face, @keyframes and the like) are left out, as the page
 * not found copies none of them but the @font-face rules, held on their own.
 */
function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: Rule[] = []
  let at = 0
  while (at < text.length) {
    const open = text.indexOf('{', at)
    if (open < 0) break
    // The selectors, or the at-rule, before the block, past any statement such as @import before it.
    const prelude = text
      .slice(at, open)
      .replace(/^[\s\S]*;/, '')
      .trim()
    // The block's end, past any blocks inside it.
    let depth = 1
    let end = open + 1
    for (; depth > 0 && end < text.length; end++)
      depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0
    const body = text.slice(open + 1, end - 1)
    if (prelude.startsWith('@layer')) rules.push(...rulesOf(body))
    else if (!prelude.startsWith('@')) {
      const declarations = new Map<string, string>()
      for (const declaration of body.split(';')) {
        const colon = declaration.indexOf(':')
        if (colon < 0) continue
        const value = declaration.slice(colon + 1).replace(/\s+/g, ' ')
        declarations.set(
          declaration.slice(0, colon).trim(),
          value.replace(/\( /g, '(').replace(/ \)/g, ')').trim(),
        )
      }
      rules.push({ selectors: prelude.split(',').map((selector) => selector.trim()), declarations })
    }
    at = end
  }
  return rules
}

const notFoundRules = () => rulesOf(/<style>([\s\S]*?)<\/style>/.exec(readNotFound())?.[1] ?? '')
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

// The checks below read the page's look from its one <style> block, its rules outside any at-rule
// and its @font-face rules. So its look is all there: no other <style> block, no stylesheet linked,
// no style attribute, and no @media or other at-rule, whose rules those checks would never read.
test('the page not found’s look is all in its one <style> block, with no at-rule but its fonts', () => {
  const notFound = readNotFound()
  assert.deepEqual(
    [...notFound.matchAll(/<style\b[^>]*>/gi)].map(([tag]) => tag),
    ['<style>'],
    'the page not found should have one <style> block, with nothing on its tag',
  )
  assert.deepEqual(
    [...notFound.matchAll(/<link\b[^>]*\srel="([^"]*)"/gi)].map(([, rel]) => rel),
    ['icon', 'preload', 'preload', 'preload'],
    'the page not found should link its icon and preload its fonts, and link no stylesheet',
  )
  assert.equal(
    [...notFound.matchAll(/<link\b/gi)].length,
    4,
    'each <link> of the page not found has a rel',
  )
  assert.doesNotMatch(notFound, /\sstyle\s*=/i, 'the page not found should have no style attribute')
  const css = (/<style>([\s\S]*?)<\/style>/.exec(notFound)?.[1] ?? '').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  assert.deepEqual(
    [...css.matchAll(/@[\w-]+/g)].map(([name]) => name),
    ['@font-face', '@font-face', '@font-face'],
    'the page not found’s CSS should have no at-rule but its three @font-face rules',
  )
})

test('the page not found draws in the site’s colors and fonts', () => {
  const notFound = readNotFound()
  // Each token its :root declares has index.css's value, whichever it copies.
  const root = (rules: Rule[]) =>
    Object.fromEntries(
      rules
        .filter((rule) => rule.selectors.includes(':root'))
        .flatMap((rule) => [...rule.declarations]),
    )
  const site = root(rulesOf(indexCss))
  const copied = root(notFoundRules())
  for (const name of ['--paper', '--ink', '--hot', '--hot-text', '--border', '--display', '--body'])
    assert.ok(name in copied, `the page not found should declare ${name}`)
  for (const [name, value] of Object.entries(copied))
    assert.equal(value, site[name], `${name}: the page not found's, then index.css's`)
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

// What the page not found leaves out of a rule of the site's on purpose, or adds, each with its
// reason and, for what it adds, its value.
const LEFT_OUT: Record<string, string[]> = {
  // The speed lines: it is on the site's plain paper, as the page for JavaScript off is.
  '.ab-crash': ['background'],
  // A place for the crash screen's burst, which it has none of.
  '.ab-crash-card': ['position'],
}
const ADDED: Record<string, Record<string, string>> = {
  // Tailwind's base (its preflight.css) takes every element's margin away on the site's pages.
  body: { margin: '0' },
}
// And the rules it has from Tailwind's base, which the site has from Tailwind, not from its own
// stylesheets: these values, each of them preflight.css's own (checked below), and no other.
const BORDER_BOX = { 'box-sizing': 'border-box' }
const TAILWIND_BASE: Record<string, Record<string, string>> = {
  '*': BORDER_BOX,
  '::before': BORDER_BOX,
  '::after': BORDER_BOX,
  html: { 'line-height': '1.5', '-webkit-text-size-adjust': '100%' },
}

test('the page not found’s paper, card and buttons are the site’s own rules, as they are now', () => {
  const site = [...rulesOf(indexCss), ...rulesOf(componentsCss)]
  const tokens = Object.fromEntries(
    site
      .filter((rule) => rule.selectors.includes(':root'))
      .flatMap((rule) => [...rule.declarations]),
  )
  const rules = notFoundRules()
  const copiedTokens = new Set(
    rules
      .filter((rule) => rule.selectors.includes(':root'))
      .flatMap((rule) => [...rule.declarations.keys()]),
  )
  // A token the page not found doesn't declare, such as --text-label, as its value, which it copies.
  const resolved = (value: string) =>
    value.replace(/var\((--[\w-]+)\)/g, (whole, name: string) =>
      copiedTokens.has(name) ? whole : (tokens[name] ?? whole),
    )
  // Each value it takes from Tailwind's base is preflight.css's own.
  const preflight = rulesOf(preflightCss)
  for (const [selector, declarations] of Object.entries(TAILWIND_BASE))
    for (const [property, value] of Object.entries(declarations))
      assert.ok(
        preflight.some(
          (rule) => rule.selectors.includes(selector) && rule.declarations.get(property) === value,
        ),
        `${selector} { ${property}: ${value} } is not Tailwind's base`,
      )
  const held = []
  for (const rule of rules)
    for (const selector of rule.selectors) {
      if (selector === ':root') continue
      // The site's declarations for this selector, as its rules of that name give them, in order,
      // or Tailwind's base's.
      const theirs = new Map<string, string>(Object.entries(TAILWIND_BASE[selector] ?? {}))
      for (const siteRule of site.filter((siteRule) => siteRule.selectors.includes(selector)))
        for (const [property, value] of siteRule.declarations) theirs.set(property, resolved(value))
      assert.ok(
        theirs.size > 0,
        `the site has no rule for ${selector}, which the page not found copies`,
      )
      for (const property of LEFT_OUT[selector] ?? []) theirs.delete(property)
      for (const [property, value] of Object.entries(ADDED[selector] ?? {}))
        theirs.set(property, value)
      assert.deepEqual(
        Object.fromEntries(rule.declarations),
        Object.fromEntries(theirs),
        `${selector}: the page not found's, then the site's`,
      )
      held.push(selector)
    }
  // Its rules are these and only these, each once and in this order, so none drops out unseen, as
  // the card's words would lose their margins and the label its color if theirs did, and none comes
  // in unseen: a rule the page doesn't copy from the site has no site's rule to be held to.
  assert.deepEqual(
    held,
    [
      '*',
      '::before',
      '::after',
      'html',
      'body',
      '.ab-crash',
      '.ab-crash-card',
      '.ab-crash-card h1',
      '.ab-crash-card p',
      '.ab-crash-card .ab-crash-label',
      '.ab-row-actions',
      '.ab-btn',
      '.ab-btn:hover',
      '.ab-btn-ink',
      '.ab-btn:focus-visible',
    ],
    'the rules the page not found holds to the site’s',
  )
})
