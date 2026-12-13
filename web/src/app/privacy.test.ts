import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, matchesGlob, relative, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants } from 'node:zlib'
import ts from 'typescript'
import { build, type Rolldown } from 'vite'

const web = fileURLToPath(new URL('../../', import.meta.url))
// Vite names a file by its full path, or by its path from web/, with any ?query after it.
const fromWeb = (path: string) => relative(web, resolve(web, path))
// In upper case too: macOS finds '../E2E/…', and Vite keeps the case it was asked for.
const inE2e = (path: string) => /^e2e\//i.test(fromWeb(path))

// Stand-ins for the chat's settings (see scripts/chat-env.ts): an https:// address and the four
// Firebase settings, as a build with chat on has them. The address is no shorter than the chat
// server's real one, so that a build weighed here is no lighter than Vercel's.
const CHAT_ADDRESS = 'https://stand-in-chat.example.test'
const CHAT_ON = {
  VITE_CHAT_API_URL: CHAT_ADDRESS,
  VITE_FIREBASE_API_KEY: 'stand-in-api-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'stand-in.example.test',
  VITE_FIREBASE_PROJECT_ID: 'stand-in-project',
  VITE_FIREBASE_APP_ID: 'stand-in-app-id',
}

// The production bundle, built in memory for the checks below, fresh each run (web/dist can be
// missing or out of date): twice (the plan's fixed choice 3). Chat is in a build only with its
// address set as it builds (see lib/chat.ts), so `output` is built with the stand-ins above, as
// the site ships once chat is live: it is the build weighed, and read for development-only code.
// `chatOff` is built with no chat settings, as the site ships until then. Each build reads its
// settings from a folder of its own, and none from this process, never from web/.env, .env.local
// or .env.production.local, which Vite would otherwise read: what is weighed is what Vercel ships,
// whatever a developer keeps there.
let output: Rolldown.RolldownOutput['output']
let chatOff: Rolldown.RolldownOutput['output']
let adminOutput: Rolldown.RolldownOutput['output']
let adminOff: Rolldown.RolldownOutput['output']
const settings: string[] = []
before(
  async () => {
    // Vite keeps a NODE_ENV that is already set, and builds for production only if it is
    // "production". Under NODE_ENV=test or development, import.meta.env.DEV would be true and
    // main.tsx would let the prototype in, so the font check would fail for a font load that
    // never ships.
    process.env.NODE_ENV = 'production'
    for (const name of Object.keys(process.env))
      if (name.startsWith('VITE_')) delete process.env[name]
    const builtWith = async (chat: Record<string, string>, configFile?: string) => {
      const folder = mkdtempSync(join(tmpdir(), 'anibeam-settings-'))
      settings.push(folder)
      writeFileSync(
        join(folder, '.env'),
        Object.entries(chat)
          .map(([name, value]) => `${name}=${value}`)
          .join('\n'),
      )
      const built = (await build({
        root: web,
        ...(configFile && { configFile }),
        envDir: folder,
        logLevel: 'silent',
        build: {
          write: false,
          // Vite writes a file under 4 KB into the code or CSS that names it, as a data: URL that
          // keeps no trace of where it came from, and some recordings are that small. Here a file
          // from e2e/ stays a file of its own instead, so the check for e2e/ below can name it. A
          // name ending in ?inline still gets a data: URL, as it asks for one. The app's own files
          // are inlined as Vite does by default.
          assetsInlineLimit: (file) => (inE2e(file) ? false : undefined),
        },
      })) as Rolldown.RolldownOutput
      return built.output
    }
    const adminConfig = join(web, 'vite.admin.config.ts')
    output = await builtWith(CHAT_ON)
    chatOff = await builtWith({})
    adminOutput = await builtWith(CHAT_ON, adminConfig)
    adminOff = await builtWith({}, adminConfig)
  },
  { timeout: 60_000 },
)
after(() => {
  for (const folder of settings) rmSync(folder, { recursive: true, force: true })
})

// The chat's own files: its code, loaded only as "Chat about it" is pressed (see lib/chat.ts),
// and its stylesheet, which comes with it (features/chat/chat.css).
const CHAT = 'src/features/chat/'
const fromChat = (id: string) => fromWeb(id).startsWith(CHAT)
const chatChunks = (built: Rolldown.RolldownOutput['output']) =>
  built.filter(
    (file): file is Rolldown.OutputChunk => file.type === 'chunk' && file.moduleIds.some(fromChat),
  )
// The sign-in's own file (the plan's PR 4, item 1): Firebase and the code that starts it, which
// chat's file loads as "Sign in to post" opens its sheet (see features/chat/account.ts). Firebase's
// packages are named firebase and @firebase/*.
const SIGN_IN = 'src/features/signin/'
const SIGN_IN_FILE = 'src/features/signin/firebase.ts'
const fromSignIn = (id: string) =>
  fromWeb(id).startsWith(SIGN_IN) || /[/\\]node_modules[/\\](firebase|@firebase)[/\\]/.test(id)
const signInChunks = (built: Rolldown.RolldownOutput['output']) =>
  built.filter(
    (file): file is Rolldown.OutputChunk =>
      file.type === 'chunk' && file.moduleIds.some(fromSignIn),
  )
// Phase 8 cross-device My List sync: its pure-JS engine chunk (features/sync/sync.ts), its
// stylesheet loader (features/sync/sheet.ts -> sync.css), and socket.io-client shared lazily
// between chat and sync (never in everyVisit and never in chatOff).
const SYNC_FILE = 'src/features/sync/sync.ts'
const SYNC_SHEET_FILE = 'src/features/sync/sheet.ts'
const syncChunks = (built: Rolldown.RolldownOutput['output']) =>
  built.filter(
    (file): file is Rolldown.OutputChunk =>
      file.type === 'chunk' && file.moduleIds.map(fromWeb).includes(SYNC_FILE),
  )
const syncSheetChunks = (built: Rolldown.RolldownOutput['output']) =>
  built.filter(
    (file): file is Rolldown.OutputChunk =>
      file.type === 'chunk' && file.moduleIds.map(fromWeb).includes(SYNC_SHEET_FILE),
  )
const fromSocket = (id: string) =>
  /[/\\]node_modules[/\\](socket\.io-|engine\.io-|@socket\.io)[/\\]/.test(id)
const socketChunks = (built: Rolldown.RolldownOutput['output']) =>
  built.filter(
    (file): file is Rolldown.OutputChunk =>
      file.type === 'chunk' && file.moduleIds.some(fromSocket),
  )
// A stylesheet a chunk brings in, which Vite notes on the chunk: as Vite brings one in, or by its
// name, as the chat's file does its own (see features/chat/chat.ts).
const cssOf = (chunk: Rolldown.OutputChunk) => [
  ...(chunk.viteMetadata?.importedCss ?? []),
  ...[...(chunk.viteMetadata?.importedAssets ?? [])].filter((name) => name.endsWith('.css')),
]

// The fonts are self-hosted so visitors' browsers never contact Google. This checks every file
// in the build, whatever folder its code came from. The development-only prototypes do load
// Google Fonts, so this fails if a change ever lets them into production.
test('the production build never loads anything from Google Fonts', () => {
  assert.ok(
    output.some((file) => file.fileName === 'index.html'),
    'index.html is not in the build',
  )
  for (const file of output) {
    const text = file.type === 'chunk' ? file.code : Buffer.from(file.source).toString('utf8')
    assert.doesNotMatch(
      text,
      /fonts\.(googleapis|gstatic)\.com/,
      `${file.fileName} loads Google Fonts`,
    )
  }
})

// e2e/anilist/ holds AniList's answers, recorded for the browser checks and never to be shipped.
// dependencies.test.ts reads src for a path into e2e/ and names the line, but text can't show all
// that the build takes in: an alias set in vite.config.ts, a stylesheet's url(), index.html, a
// line that opens with a comment. So this reads what the build was made from, as Vite's own
// resolver found it: the modules in each chunk of code, and the original of every other file.
test('the production build holds nothing from e2e/, which must stay out of the app', () => {
  const sources = output.flatMap((file) =>
    (file.type === 'chunk' ? file.moduleIds : file.originalFileNames).map((id) => ({
      file: file.fileName,
      source: fromWeb(id),
    })),
  )
  // So that a broken reading can't pass by finding nothing, it must find the app's entry among
  // the modules, and the page as index.html's original.
  assert.ok(
    sources.some(({ source }) => source === 'src/main.tsx') &&
      sources.some(({ file, source }) => file === 'index.html' && source === 'index.html'),
    "this reading misses the build's src/main.tsx or index.html",
  )
  assert.deepEqual(
    sources.filter(({ source }) => inE2e(source)).map(({ file, source }) => `${file}: ${source}`),
    [],
    'these files in the production build were made from e2e/, which must stay out of the app',
  )
})

// Development-only code: the Phase 2 design prototypes in src/prototype, the component gallery in
// src/gallery, GSAP's ScrollTrigger, which only the draft scroll prototype used, chat's dev
// switch (see lib/chat.ts), and the dev sign-in (features/signin/dev.ts, and the sheet's field for
// its name, which says Dev sign-in, both left out with import.meta.env.DEV false). main.tsx opens the prototypes and the gallery by address, inside
// import.meta.env.DEV, which a production build reads as false, so the pages, their files and the
// address checks are all left out, as is the dev switch. This reads the build, with chat on, for
// any trace of them: a file made from their folders (a stylesheet of theirs would join the app's
// own, under its name), a file named like one, the prototypes' switcher label, the gallery's
// heading, ScrollTrigger's name, the dev switch's key in storage or its address for the dev entry
// (npm run demo:chat), the error ?crash throws for the crash screen's checks (see main.tsx), or a
// check of the address for one: the word
// gallery anywhere (nothing that ships holds it), or variant as a word of its own, quoted or in
// ?variant=, as a check names it (React DOM's font-variant and fontVariant hold it inside a word).
// A stylesheet of theirs brought in by a CSS @import leaves no trace among the files the build was
// made from, so the production stylesheet is also read for a class that only their stylesheets
// name.
const DEVELOPMENT_ONLY = {
  folders: /^src\/(gallery|prototype)\/|^src\/features\/signin\/dev\./i,
  names: /gallery|prototype|variant/i,
  markers: [
    'Design prototype switcher',
    'AniBeam component gallery',
    'ScrollTrigger',
    'anibeam:chat:dev',
    '127.0.0.1:3001',
    'Dev sign-in',
    'Local test account name',
    'ab-adm-dev-name',
    'the crash screen’s check',
  ],
  addresses: /gallery|(?<![\w-])variant(?![\w-])/gi,
}

// The class names in a stylesheet's selectors, unescaped, as Tailwind writes md:flex as .md\:flex.
// Comments, strings and url()s go first, as they can hold a dot (an SVG's www.w3.org, say), and
// only the text before each block's brace is read.
const classesIn = (css: string) => {
  // In one pass, so that a comment's mark inside a string, or a string's inside a comment, is read
  // as part of what holds it.
  const code = css.replace(/\/\*[\s\S]*?\*\/|url\([^)]*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '')
  const selectors = [...code.matchAll(/([^{};]*)\{/g)].map(([, selector]) => selector)
  return new Set(
    selectors.flatMap((selector) =>
      [...selector.matchAll(/\.(-?(?:[_a-zA-Z]|\\.)(?:[\w-]|\\.)*)/g)].map(([, name]) =>
        name.replace(/\\(.)/g, '$1'),
      ),
    ),
  )
}

test('the production build holds no development-only code', () => {
  // So that a reading that misses can't pass, the pattern must find checks of the address however
  // they are written, and pass over React DOM's words.
  for (const check of [
    'new URLSearchParams(location.search).has(`variant`)',
    "location.search.includes('gallery')",
    'new URLSearchParams(location.search).get("variant")',
    "location.search.startsWith('?variant=')",
    '/[?&]variant=/.test(location.search)',
  ])
    assert.equal(check.match(DEVELOPMENT_ONLY.addresses)?.length, 1, `the pattern misses ${check}`)
  for (const word of ['font-variant-numeric', 'fontVariant', 'fontVariantCaps'])
    assert.equal(word.match(DEVELOPMENT_ONLY.addresses), null, `the pattern takes ${word}`)
  // The classes only the development-only stylesheets name: theirs, less any a shipped one names.
  const stylesheets = readdirSync(join(web, 'src'), { encoding: 'utf8', recursive: true })
    .map((path) => join('src', path))
    .filter((path) => path.endsWith('.css'))
  const named = (development: boolean) =>
    stylesheets
      .filter((path) => DEVELOPMENT_ONLY.folders.test(path) === development)
      .flatMap((path) => [...classesIn(readFileSync(join(web, path), 'utf8'))])
  const shippedClasses = new Set(named(false))
  const developmentClasses = new Set(named(true).filter((name) => !shippedClasses.has(name)))
  assert.ok(
    developmentClasses.has('gal-part') && developmentClasses.has('proto-switcher'),
    "this reading misses the gallery's or the prototypes' classes",
  )
  const traces = output.flatMap((file) => {
    const text = file.type === 'chunk' ? file.code : Buffer.from(file.source).toString('utf8')
    return [
      ...(file.type === 'chunk' ? file.moduleIds : file.originalFileNames)
        .map(fromWeb)
        .filter((source) => DEVELOPMENT_ONLY.folders.test(source))
        .map((source) => `${file.fileName}, made from ${source}`),
      ...(DEVELOPMENT_ONLY.names.test(file.fileName) ? [`${file.fileName}, by its name`] : []),
      ...DEVELOPMENT_ONLY.markers
        .filter((marker) => text.includes(marker))
        .map((marker) => `${file.fileName}: "${marker}"`),
      ...[...text.matchAll(DEVELOPMENT_ONLY.addresses)].map(
        ([found]) => `${file.fileName}: ${found}`,
      ),
      ...(file.fileName.endsWith('.css') ? [...classesIn(text)] : [])
        .filter((name) => developmentClasses.has(name))
        .map((name) => `${file.fileName}: .${name}, a development-only class`),
    ]
  })
  assert.deepEqual(
    traces,
    [],
    'the production build holds these traces of development-only code (should a shipped feature ever say "gallery", narrow that word here)',
  )
})

// web/public is copied into the production site as it is, outside the build read above, so a file
// a development page left there would ship unseen. None may be named like one.
test('nothing in web/public is named like a development-only page', () => {
  const files = readdirSync(join(web, 'public'), { encoding: 'utf8', recursive: true })
  // So that a reading that misses can't pass, it must find the fonts.
  assert.ok(
    files.some((path) => path.endsWith('.woff2')),
    "this reading misses web/public's fonts",
  )
  assert.deepEqual(
    files.filter((path) => DEVELOPMENT_ONLY.names.test(path)).map((path) => join('public', path)),
    [],
    'these files in web/public are named like development-only pages, and would ship',
  )
})

// Tailwind makes a utility of any word that names one in the files it reads, even in a comment, so
// styles/index.css has it read only the app's own code. These are canaries: utilities named only
// in files it mustn't read, in the tests (such as this comment's italic and underline), the
// prototypes, the gallery, the scripts and the chat's code, which has a stylesheet of its own, so
// the site's stays as it is whatever the chat's code says. A rule for any of them in the
// production stylesheet means Tailwind read where it shouldn't. Its rule for sr-only, which the
// app uses, shows it still reads the app.
const CANARIES = {
  italic: 'src/app/privacy.test.ts',
  underline: 'src/app/privacy.test.ts',
  overline: 'src/prototype/Prototype.tsx',
  capitalize: 'src/gallery/Gallery.tsx',
  'line-through': 'scripts/refresh-samples.ts',
  grayscale: 'src/features/chat/ChatScene.tsx',
  'subpixel-antialiased': 'src/features/signin/firebase.ts',
  'slashed-zero': 'src/features/sync/SyncDialog.tsx',
  'diagonal-fractions': 'src/admin/main.ts',
}

// The production stylesheet, as text: the site's own, which every visit loads, without chat's or
// sync's stylesheets, which load only with chat or My List.
const productionCss = () => {
  const lazyCss = new Set([...chatChunks(output), ...syncSheetChunks(output)].flatMap(cssOf))
  return output
    .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
    .filter((file) => !lazyCss.has(file.fileName))
    .map((file) => (file.type === 'asset' ? Buffer.from(file.source).toString('utf8') : ''))
    .join('\n')
}

test("the production stylesheet is made from the app's own code, not its tests or development pages", () => {
  const css = productionCss()
  const ruled = (utility: string) => new RegExp(`\\.${utility}\\{`).test(css)
  assert.ok(
    ruled('sr-only'),
    'the production stylesheet has no rule for sr-only, which the app uses',
  )
  // A canary taken out of its file would pass without proving anything.
  for (const [utility, file] of Object.entries(CANARIES))
    assert.match(readFileSync(join(web, file), 'utf8'), new RegExp(`\\b${utility}\\b`), file)
  assert.deepEqual(
    Object.entries(CANARIES)
      .filter(([utility]) => ruled(utility))
      .map(([utility, file]) => `.${utility}, named in ${file}`),
    [],
    "the production stylesheet has rules for words found only in files Tailwind mustn't read",
  )
})

// The site's own stylesheet, which every visit loads, held by its SHA-256, which changes only with
// a reason written here. At first it was byte for byte as main built it before chat (b433f3b) (the
// plan's fixed choice 6): chat's look lives in chat's own stylesheet, and Tailwind never reads
// chat's code, so no chat PR of Phase 7 changes a byte of it, whether the build has chat or not. A
// later change to the site's own look puts the new file's SHA-256 here, with its reason.
// Then the crash screen (the error-screens PR, the user's pick 1B, 2026-12-06), in the site's own
// stylesheet, as it must show when the app itself has gone: its comic panel, speed lines and
// burst (.ab-crash and its parts in components.css).
// Then the message for a browser with JavaScript off (the user's pick 3, 2026-12-06): the same
// card on the site's plain paper, .ab-crash-plain, for index.html's <noscript>. Its words in
// index.html, which Tailwind reads, add no utility: with the old stylesheet's rules, the build
// with them gives the old SHA-256.
// Then the crash screen's buttons starting under its words, as drawn, on a phone too, where the
// phone's rule for every row of buttons centred them (.ab-crash-card .ab-row-actions).
// Then the home page's shatter (the user's pick of 2026-12-08): its layer hidden but for a screen
// with motion allowed and no contrast theme, the fan's cards giving way to their shards, and the
// panels it takes shown by its custom properties (the Shatter section of components.css).
// Then the review's round 1: a panel the shatter shows under half lets the pointer through; then
// trending's sound effect, ドン!, drawn over the shards.
// Then round 2: that sound effect over the shards with its heading focused too, the heading then
// a stacking context of its own (#ab-trending:focus-visible). The CSS 13,390 B, within its line.
// Then Linux CI modal stability: body:has(.ab-card[open]:not(.is-closing), .ab-drawer[open])
// releases the scroll lock as a title card begins fading out so classic 15–17px Windows/Linux
// scrollbars return while the card is still opaque rather than jumping the revealed page at the
// end. The CSS 13,409 B, still within its 13,450 B line.
const SITE_CSS = '7468be1002f3821e6b9c0240dc619dc21ade6d3eb27f973b8647104d6207e5dc'

test("the site's own stylesheet is the one SITE_CSS's SHA-256 names, with chat on and off", () => {
  const sha256 = (built: Rolldown.RolldownOutput['output']) => {
    const lazyCss = new Set([...chatChunks(built), ...syncSheetChunks(built)].flatMap(cssOf))
    return built
      .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
      .filter((file) => !lazyCss.has(file.fileName))
      .map((file) =>
        file.type === 'asset' ? createHash('sha256').update(file.source).digest('hex') : '',
      )
  }
  assert.deepEqual(
    { on: sha256(output), off: sha256(chatOff) },
    { on: [SITE_CSS], off: [SITE_CSS] },
  )
})

// No test is a .tsx file yet, so none can hold a canary for that half of index.css's skipped tests.
// So its @source not lines are read as Tailwind reads them, outside comments, from the stylesheet's
// own folder, and must skip a test of either kind anywhere in src.
test('Tailwind skips every test in src, .ts and .tsx alike', () => {
  const stylesheet = join(web, 'src/styles/index.css')
  const skipped = [
    ...readFileSync(stylesheet, 'utf8')
      // Comments go, strings stay, in one pass: '../**/*.test.ts' holds a /**/ of its own.
      .replace(/\/\*[\s\S]*?\*\/|("[^"]*"|'[^']*')/g, (_, string?: string) => string ?? '')
      .matchAll(/@source\s+not\s+(["'])(.+?)\1/g),
  ].map(([, , glob]) => fromWeb(resolve(dirname(stylesheet), glob)))
  const tests = ['src/app/a.test.ts', 'src/features/mood/a.test.tsx', 'src/b.test.tsx']
  assert.deepEqual(
    tests.filter((test) => !skipped.some((glob) => matchesGlob(test, glob))),
    [],
    `Tailwind reads these tests: index.css skips only ${skipped.join(', ')}`,
  )
})

// Every class in a className of the app's own code, with the file that sets it. TypeScript's
// parser reads the markup, so a word in a comment or the page's text doesn't count.
function classNamesInApp() {
  const used = new Map<string, string>()
  const scripts = readdirSync(join(web, 'src'), { encoding: 'utf8', recursive: true })
    .map((path) => join('src', path))
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
    .filter((path) => !DEVELOPMENT_ONLY.folders.test(path))
  for (const file of scripts) {
    const source = ts.createSourceFile(
      file,
      readFileSync(join(web, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    )
    // Every string in a className's value, such as both of loading ? 'ab-a is-b' : 'ab-a'.
    const read = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
        for (const name of node.text.split(/\s+/)) if (name) used.set(name, file)
      node.forEachChild(read)
    }
    source.forEachChild(function visit(node) {
      if (ts.isJsxAttribute(node) && node.name.getText(source) === 'className' && node.initializer)
        read(node.initializer)
      node.forEachChild(visit)
    })
  }
  // So that a reading that misses can't pass, it must find the app's own classes and sr-only.
  assert.ok(used.has('ab-panel') && used.has('sr-only'), "this reading misses the app's classes")
  return used
}

// The other way round: Tailwind told to read too little would leave out the rule of a class the
// app uses, without a word. So every class the app's markup sets, but for its own ab- and is-
// classes, must have its rule in the production stylesheet.
test('every Tailwind class the app uses has its rule in the production stylesheet', () => {
  const ruled = classesIn(productionCss())
  assert.deepEqual(
    [...classNamesInApp()]
      .filter(([name]) => !/^(ab|is)-/.test(name) && !ruled.has(name))
      .map(([name, file]) => `${name}, in ${file}`),
    [],
    'the production stylesheet has no rule for these Tailwind classes: Tailwind skips their files',
  )
})

// Classes the markup sets that no rule styles, on purpose: the trending page's empty panels, which
// the gallery's checks count, and the title card's text column, a plain block.
const UNSTYLED = ['ab-skeleton', 'ab-sheet-copy']

// And the app's own classes: a misspelt one, such as ab-slider-header for ab-slider-head, styles
// nothing, without a word. Each must have a rule in the app's stylesheets (all of src's but the
// development-only pages'), as written, not as built: a component's own stylesheet ships only with
// it. A class made in code, as ab-${rarity.key} is, reads as its start, ab-, and is passed over.
test("every one of the app's own classes in its markup has a rule in its stylesheets", () => {
  const styled = new Set(
    readdirSync(join(web, 'src'), { encoding: 'utf8', recursive: true })
      .map((path) => join('src', path))
      .filter((path) => path.endsWith('.css') && !DEVELOPMENT_ONLY.folders.test(path))
      .flatMap((path) => [...classesIn(readFileSync(join(web, path), 'utf8'))]),
  )
  const used = classNamesInApp()
  // The list of unstyled classes must stay true, so that it can't hide one.
  for (const name of UNSTYLED) {
    assert.ok(used.has(name), `${name} is no longer used: take it off the list`)
    assert.ok(!styled.has(name), `${name} has a rule now: take it off the list`)
  }
  assert.deepEqual(
    [...used]
      .filter(([name]) => /^(ab|is)-/.test(name) && !name.endsWith('-'))
      .filter(([name]) => !styled.has(name) && !UNSTYLED.includes(name))
      .map(([name, file]) => `${name}, in ${file}`),
    [],
    "these classes in the app's markup have no rule in its stylesheets: misspelt?",
  )
})

// With JavaScript off the app can't draw, so index.html says so in a <noscript> (the user's pick 3,
// 2026-12-06), in the crash screen's card on the site's plain paper (.ab-crash-plain), in the body
// before #root, outside what React draws. The dev server brings the stylesheet in by JavaScript,
// so error-screens.e2e.ts sees the words unstyled; a built page links the site's stylesheet, which
// a browser loads with JavaScript off too. So each class the <noscript> names must have a rule
// there, or a misspelt one would leave its words in the browser's own plain look, without a word;
// and the plain paper's rule must come after the crash screen's speed lines, to take their place.
test('with JavaScript off, the built page says AniBeam needs it, in the card the site’s stylesheet it links draws', () => {
  const page = output.find((file) => file.fileName === 'index.html')
  const html = page?.type === 'asset' ? Buffer.from(page.source).toString('utf8') : ''
  const noscripts = [...html.matchAll(/<noscript>([\s\S]*?)<\/noscript>/g)]
  assert.equal(noscripts.length, 1, 'the built page should have one <noscript>')
  const [{ 0: whole, 1: inside, index }] = noscripts
  assert.ok(
    html.indexOf('<body>') < index && index + whole.length <= html.indexOf('<div id="root">'),
    'the <noscript> should be in the body, before #root',
  )
  assert.match(inside, /<h1>AniBeam needs JavaScript\.<\/h1>/)
  // The page links the site's own stylesheet, and only it: chat's and sync's load lazily.
  const lazyCss = new Set([...chatChunks(output), ...syncSheetChunks(output)].flatMap(cssOf))
  const site = output
    .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
    .filter((file) => !lazyCss.has(file.fileName))
    .map((file) => `/${file.fileName}`)
  const linked = [...html.matchAll(/<link\b[^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => /\srel="stylesheet"/.test(tag))
    .map((tag) => /\shref="([^"]*)"/.exec(tag)?.[1])
  assert.deepEqual(linked, site, "the built page should link the site's stylesheet")
  const named = [...inside.matchAll(/\sclass="([^"]*)"/g)].flatMap(([, names]) =>
    names.split(/\s+/).filter(Boolean),
  )
  assert.ok(
    named.includes('ab-crash-card') && named.includes('ab-crash-plain'),
    `the <noscript> should draw the crash screen's card on plain paper: ${named.join(' ')}`,
  )
  const css = productionCss()
  const ruled = classesIn(css)
  assert.deepEqual(
    named.filter((name) => !ruled.has(name)),
    [],
    "these classes in the <noscript> have no rule in the site's stylesheet: misspelt?",
  )
  assert.ok(
    css.indexOf('.ab-crash{') < css.indexOf('.ab-crash-plain{'),
    'the plain paper’s rule should come after the speed lines’, to take their place',
  )
})

// The bundle's weight, as each PR reports it: every file brotli-compressed at quality 11. Each part
// must stay within its budget, its size rounded up to the next 500 bytes (on 2026-10-15: the JS
// every visit loads, 78,154 B; the CSS, 8,291 B, once Tailwind read only the app's own code; the
// JS loaded only when needed, the samples for when AniList can't be reached, 3,337 B; and every
// other file the build makes, index.html and any a module imports, such as an image, 342 B). A
// change that needs more raises its number here and says why. The CSS rose to 8,502 B with the
// layout and keyboard work (the status tags, the room kept for focus rings, the title card's own
// ring in two tones), then past 9,000 B with the page's section links (the header's links waiting
// hidden, the current section in yellow: 9,016 B), and past 9,500 B with a phone's one-row header
// and its menu (the hamburger, the manga-panel menu and its slide: 10,013 B), and past 10,500 B
// with the title card's banner band (the band, its phone strip, the sheet's padding around it:
// 10,546 B; with its impact frame, drawn again for contrast themes, and the close button's white
// line over it, 10,642 B), and past 11,000 B with the card's status line (why AniList holds up a
// newer answer for a title opened at its address, with Try again, stuck to the screen's foot:
// 11,016 B; the synopsis and the tags had brought it to 10,934 B), so its budget is 11,500 B. The
// JS every visit loads passed 78,500 B with the scroll slam's landing (lib/landing.ts, 78,954 B
// with its follow-ups), then 79,000 B with the request for one title on its own (titleQuery, for
// title addresses: 79,019 B), 79,500 B with opening a title at its address (lib/route.ts, the note
// in place of a card: 79,519 B), 80,000 B with the title addresses' review fixes (the note's
// fade-out among them: 80,043 B), 80,500 B with the section links (lib/sectionNav.ts, docking the
// intro's buttons: 80,741 B), 81,000 B with a phone's bar of them (81,118 B, since taken out),
// 81,500 B with the buttons' flight into the header and back (82,032 B), 82,500 B with the phone's
// menu in the bar's place (MenuDrawer, the hamburger: 82,508 B), 83,000 B with its swipes
// (lib/swipe.ts, a swipe across the header to open it and a drag that it follows to shut it:
// 83,262 B), and 83,500 B with a phone's header hiding as the page scrolls down and coming back as
// it scrolls up (topAfter in lib/sectionNav.ts, and the landing observer following it: 83,529 B),
// and 84,000 B with the phone header no longer moved by a heading whose ring a tap hid (in
// lib/sectionNav.ts: 84,044 B; with the search box losing focus as a touch keyboard is put away,
// keyboardAfter in lib/searchBox.ts, 84,262 B), and 84,500 B with the swipe that opens the menu
// from anywhere on a phone's page, not the header alone (touch events on the document, opensFrom
// and rowScrolls in lib/swipe.ts keeping it off the search, a dialog and the decade strip, off
// selected text and a pinch: 84,720 B), and 85,000 B with the title card's synopsis (TitleDetails,
// its Read more measured again as the text changes size, and synopsis.ts, which reads AniList's
// markup into plain text: 85,844 B), and 86,000 B with its tags (tagsOf in the card, the spoiler
// tags behind their button: 86,020 B; with the card's status line and its Try again, 86,148 B), and
// 86,500 B with the synopsis's entities by name, HTML's whole Latin-1 set and its typographic marks
// (Nausicaä's ä showed as "&auml;": 86,667 B), and 87,000 B with the 30-day cache (keptFor, the
// saved copy bringing back each answer only while it is kept, and each save waiting for the page
// to draw what just arrived: 87,087 B), and 87,500 B with the trailer (trailerOf and embedOf,
// Watch trailer and its dialog, and the history entry that lets Back close it: 87,645 B; its
// styles brought the CSS to 11,466 B, still within its budget), 88,000 B with My List in the
// title card (features/list/store.ts, the list kept in localStorage, merged title by title with
// another tab's copy and saved again after a storage event, and ListControls, Save, Want to try
// and Favorite with their line for a screen reader, which empties once another tab changes what
// the buttons show: 89,274 B; their row, its pair and its pressed look, in a contrast theme too,
// and the pair's hovered or focused button drawn over a pressed one, took the CSS past 11,500 B,
// to 11,668 B (the 11,647 B first written here was 21 B short), so the CSS's budget is now
// 12,000 B; the user agreed to the raises My List needs), 89,500 B; then 90,000 B with My List's
// page at /list (QUERIES.list and listQuery, its titles in one request, kept 30 days with their
// gcTime, the address kept with Discover's requests off there, and My List under a card opened over
// it: 89,744 B), and 91,000 B with the page itself (features/list/view.ts and ListPage: its tabs
// and Favorites only as links that change the address, each view's titles taken as it opens, empty
// cards holding the places of titles still to come, the copies other answers hold shown at once,
// the empty states and notes: 90,549 B; their styles brought the CSS to 11,824 B, still within its
// budget), and 91,500 B with its states (90,840 B with the Undo before them: the titles AniList's
// answer leaves out, holding their places, with Remove them, a failed answer leaving out none, the
// samples filling in while AniList is out of reach, and offline: 91,172 B; their styles brought the
// CSS to 11,849 B); then My List's page became a file of its own (features/list/page.ts), which
// left the JS every visit loads at 90,164 B with what loads it and the line in its place should it
// fail, so its budget was 90,500 B. The header's My List becoming a link to /list, marked current
// there, which it and AniBeam reach with no new page on a plain click, took it to 90,539 B for a
// while (its yellow, shared with the current section's link, left the CSS at 11,878 B). With the
// phone menu's My List a link too, and the intro's, the Soon look My List's flying copy had went
// from the CSS, which came down to 11,830 B; with the section links on My List leading to
// Discover's sections, AniBeam's jump to the top and My List's heading taking focus as its links
// are followed, the JS every visit loads is 90,440 B, and 90,468 B (CSS 11,839 B) with the search
// bubble measured before its first frame, so its budget stayed 90,500 B; then 91,000 B with Read
// more and Show less moving the synopsis's height smoothly, its fade sliding with it, a second
// press turning it back from where it is, the button kept in view as it moves (the user asked for
// it not to jolt open: 90,661 B; the fade's taller mask left the CSS at 11,856 B), 90,873 B with
// the reader's place kept as it opens, a text that reflows as it opens growing on to its new
// height, and the fade moved by its prefixed name too, and 90,864 B with a pointer's press opening
// it where the reader is and a key's bringing its focused button into view once it has opened;
// then 91,500 B with Discover's pull skipping the titles on My List and the last 30 pulled
// (features/mood/roll.ts, rollNext and pullNext, and the machine reading My List: 91,183 B, then
// 91,217 B, 353 B more, once an empty roll also says more titles are needed, needMore), a raise
// shown to the user in Phase 5's pull request and waiting for their OK. The README's
// "Byte budgets now" table gives the same budgets, and readme.test.ts holds it to them. My List's
// page itself, ListPage and features/list/view.ts, is 2,322 B (2,329 B as the main file it imports
// takes a new name with each change to it), so its own budget is 2,500 B (the user agreed to about
// 3,000 B, the plan's D18); the grid's covers kept their focus rings on a phone's screen with a
// wider scroll margin (11,866 B of CSS, before the Soon look went). The JS loaded only when needed
// rose to 14,028 B when the samples began to carry each title's synopsis, running time and the tags
// its card shows, as the lists' titles do, so that a sample's card opens on them with no request
// (the user agreed to about 15 KB more, gzipped), so its budget is 14,500 B. The mood scoring
// (features/mood/scoring.ts, score.ts and the mood map) is a file of its own, loaded once the
// browser is idle after the page has drawn, never before it draws: 910 B, so its budget is 1,500 B
// (the user agreed to that budget, Phase 5's D5). Its loader, which tries again after a failure,
// and the idle preload took the JS every visit loads from 91,217 B to 91,344 B, within its budget.
// A decade's mood pool took it to 91,375 B: its query's text in QUERIES, which the saved copy's
// reading keeps whole (restored, in queryClient.ts), though nothing asks for a pool yet; the mood
// map's tags the pool keeps, MOOD_TAGS, took the mood scoring to 955 B. Then 91,600 B with a
// decade's page going in one request with its pool when both ask at once (together, decadeWithPool
// and the page's query reading the pool's key: 91,558 B, 183 B more, a raise shown to the user in
// PR 3a, as the plan's D5 lets the budget rise in measured steps); then 91,700 B with the saved
// copy keeping only the 3 newest decades' mood pools (newestPools, in queryClient.ts: 91,641 B).
// The page deciding that by itself, from a pool said to be wanted (wantPool, in place of together),
// took it back to 91,542 B. Then 92,300 B with the three mood sliders in place of the vibe chips
// on Discover's machine (PullMachine with MoodSlider, a tap on a track setting its stop, Reset
// moods, the sliders ranking the titles through the mood scoring, and the sliders, the last pulls
// and the pulled title kept for the visit in features/mood/session.ts, less the vibes and pullNext:
// 92,203 B, 661 B more), and the CSS 12,400 B, as MoodSlider.css now ships with every visit (the
// slider's look, less the vibe chips' rules: 12,324 B, 468 B more); raises the plan's D5 lets come
// in measured steps. Then 92,900 B with the machine following the decade below it and asking for
// its mood pool only once wanted (the pool's query and its cut, poolOf, now in the code every
// visit loads, the wanted rule kept per decade for the visit, and the decade's page told to ask
// for the pool with it: 92,789 B, 586 B more). Then 93,400 B with the machine's top 3 under the
// pulled title, each with its cover, rarity sticker and Why line (features/mood/Matches.tsx), the
// "Most popular in the 1990s" heading, the dome in the best matches' colors, and a refresh of the
// pool held while the matches are on screen (features/mood/heldPool.ts): 93,284 B, 495 B more;
// and the CSS 12,500 B for the matches' fixed slots (12,481 B, 157 B more). Raises the plan's D5
// lets come in measured steps. Then 93,550 B with the machine's line over the matches ("Filling
// the machine…", the outage's samples, offline with no titles, AniList busy, and the mood scoring
// that didn't load, with Try again), the last decade's matches kept while a new one's pool is on
// its way, and the sliders off offline: 93,459 B, 175 B more; and the CSS 12,550 B for the line's
// room of two lines (12,501 B, 20 B more). Then 93,700 B with the review's fixes: the status line
// that says each pull also saying what holds the machine up (never the sliders' words), one sample
// title said as one, the line no longer "Filling the machine…" while nothing can come, the matches
// ranked, pulled and headed by the decade their titles come from (popularHeading), a pool that
// failed with the mood scoring asked for again once it loads, and a pool cut from a shared answer
// dated from when that request was sent: 93,643 B, 175 B more; the CSS still within 12,550 B with
// the line's room of three lines on a phone and Reset moods' border for contrast themes (12,506 B).
// Then 93,800 B with the same code: the top matches moved 1rem down, clear of the pulled title's
// rays, renamed the CSS file and so My List's page, whose new name in the import alone took the
// JS from 93,643 B to 93,711 B (its bytes uncompressed the same); the CSS 12,530 B. Then 93,900 B
// with the gacha's rolls (PR 4): the machine's words turned to "roll" (93,691 B), then a roll that
// skips another season of a show rolled in the last 30, the show found through the pool's seasons
// one to the next, and the line "Every match has come up once. Repeats start now." once only the
// last rolls are left: 93,892 B, 201 B more. Then the CSS 12,700 B for the roll's flip (F1, the
// user's pick): the card's two faces, its back in AniBeam's screentone with a ? stamp, turning in
// 3D after the capsule drops and pops open, timed from flip.ts: 12,697 B, 167 B more (the JS
// 93,810 B, within its budget). Then the CSS 12,800 B for the glow on the card's back before it
// turns, in the rarity's color, with motion allowed only: 12,776 B, 79 B more; and the JS 94,050
// B with no change to its code: the CSS file's new name renamed My List's page (ListPage-*.js),
// and that name in the import alone took the JS from 93,810 B to 94,014 B, its bytes uncompressed
// the same.
// Then 94,200 B with the rolled card in full (the plan's A10 and A11): the title's My List row
// (ListControls, already in the code every visit loads, its line given an id of its own), Details
// and Roll again, whose focus a roll from it hands to the new card's, the Why line and the rarity's
// rule: 94,141 B, 141 B more than 94,000 B; and the CSS 12,850 B for the card's text keeping one
// size from roll to roll and its rays fitted to its poster beside the text: 12,836 B, 62 B more.
// Then 94,500 B with page 3 and the end states (the plan's A12): the pool's page 3, its query's
// text in QUERIES (about 150 B on its own), asked for once by a roll made with fewer than 10 of the
// pool's titles left to come up, its titles added to the pool's; the saved copy keeping a page 3
// only with its pool; the line saying "Only N titles left to roll in this decade." and, with a card
// rolled, that everything is on My List; and each roll saying the line as it left it, kept with
// that roll: 94,439 B, 298 B more. The gacha (PR 4) in all: the JS every visit loads from 93,711 B
// to 94,439 B, 728 B more, about 200 B of it a renamed file in an import (the plan said 600 to 800
// B), and the CSS from 12,530 B to 12,836 B, 306 B more (the plan said 400 to 550 B).
// Then 94,600 B with the review's fix for page 3 on its way: no line, nor any roll, says repeats
// start or how few are left until it lands or fails, AniList's 429 on it shows the busy line, and
// a page 3 that failed with the mood scoring is asked for again once it loads: 94,550 B, 111 B
// more. Then the CSS 12,900 B for the review's fix to a first roll from 821 to 1170px, where the
// rolled card stacks beside the machine: its row keeps the card's room from the start, and the
// machine tops it, so the lever and what is under the card stay put: 12,869 B, 33 B more. And the
// JS 94,521 B, 29 B fewer, with no change to what it does: the rarity's rule moved into moods.ts.
// Then 94,700 B with Phase 5's wrap-up (PR 5): a search with no matches linking its line to the
// mood sliders, on Discover's pull machine, through App's go (Strip's action slot, the link and
// its words: 94,577 B, 73 B more; the CSS 12,897 B for the link's underline, within its budget),
// then /mood landing there, replaced by /#pull with a jump to the Pull heading (the plan's D6,
// about 60 B): 94,650 B, 73 B more.
// Then 94,900 B with the stamps on listed covers (Phase 4's PR 4, item 1, the user's picks in the
// stamps lab, #42): components/Stamp.tsx, reading its own title's entry, with its words, and the
// stamp on trending's panels and on the decade strip's and search's cards: 94,856 B, 206 B more;
// and the CSS 13,050 B for its folder tab, out of a caption's or a title box's top ink line, 13px
// on trending from 900px: 13,000 B, 103 B more. Then the CSS 13,005 B, within its budget, for the
// tab stepping right of the rank number on a phone's full-width panels; the JS 94,785 B, the same
// code, only My List's page file renamed in an import. Then the stamp on the top matches, at the
// cover's foot, its words before the name's period: the JS 94,712 B and the CSS 13,013 B, within
// their budgets (brotli packs the JS 73 B smaller with it). Then My List's view handed to its
// covers' stamps, which leave out what it says: the JS 94,805 B, 93 B more, within its budget.
// Then a match's rarity, its stamp's words and its period in one span, so no period stands alone
// in its name: the JS 94,868 B, 63 B more, within its budget.
// Then Phase 7's chat (its plan's D17, which the user agreed to: the JS every visit loads may rise
// to 95,150 B at most, in measured steps, and chat's own files get lines of their own). From here
// the bundle weighed is the one with chat on, built with stand-ins for its settings, as the site
// ships once chat is live (see before() above). Chat's code is a file of its own, loaded as "Chat
// about it" is pressed, with its stylesheet beside it, so neither counts with what every visit
// loads: the chat, 21,000 B (socket.io-client alone, 11,669 B as the lab measured it, plus the
// scene, its list, the picker and the session, about 5,500 to 8,000 B, a guess), and the chat's
// CSS, 3,000 B (the scene, the list, the page turn and the sign-in sheet, 1,800 to 2,600 B, a
// guess), while the site's own CSS stays byte for byte as it was. Then 95,050 B for the JS every
// visit loads with chat's switch (lib/chat.ts), the title card's live "Chat about it", the import()
// of the chat's file with its stylesheet's name, and the scene in the details' place, the intro's
// line following the switch: 95,037 B, 169 B more (the build with no chat address, as the site
// ships until chat is live, is 95,034 B, with the switch's other side); the chat 455 B, and its
// CSS 380 B. A change to the chat's file alone renames it, and in trials the new name in the
// import moved the JS every visit loads by as much as 150 B, its bytes uncompressed the same.
// Then 95,150 B, the most D17 allows, with the address's chat room (?ep=, episodeFrom and
// withoutEpisode in lib/route.ts), the card opening straight into chat at one, and a title opened
// under it leaving the room behind (App's open), and the intro's line one string each way:
// 95,098 B, 61 B more (the build with no chat address 95,016 B); in trials of eight names for the
// chat's file, 94,985 to 95,239 B, 95,101 B on average. The chat 1,690 B with the room rules and
// the picker, and its CSS 507 B. Then the scene's frame (the room, the composer's place, the
// picker's pinned General and its row of chips), its stylesheet brought in by the chat's own file,
// no longer by a list of Vite's in the code every visit loads (see features/chat/chat.ts), and the
// line under Chat about it when chat fails to load: 95,126 B (the build with no chat address 94,998
// B); in trials of eight names for the chat's file, 94,984 to 95,150 B, 95,080 B on average, where
// Vite's list put them at 95,112 to 95,266 B. The chat 2,218 B, and its CSS 1,038 B. Then a
// room's history (chat's own store, its panels and its lines): 95,037 B, its code all in the
// chat's file but its name; over eight names, 95,033 to 95,178 B, 95,091 B on average, so a new
// name for the chat's file alone can take it past its budget. The chat 4,403 B, its CSS 1,396 B.
// Then the room's list as one Tab stop, its keys moving among its messages: 95,018 B; over eight
// names, 95,055 to 95,110 B, 95,083 B on average. The chat 4,859 B, its CSS 1,410 B.
// Then Try again reloading the page when the chat's file fails again while the browser is online,
// as in a tab opened before a new version of the site (fixed choice 40, see TitleCard): 95,099 B,
// 40 B more with both names written alike (95,020 to 95,060 B).
// Then the chat server's address read in the chat's own file alone (features/chat/address.ts),
// where the code every visit loads kept it too, weighing its length on every visit: with the real
// address's length it weighed 95,162 B, 95,128 B with both names written alike, more than this
// check saw with a shorter stand-in. The stand-in is now as long as the real address, and neither
// is in that code: 95,149 B, 95,070 B with both names written alike, whatever the address.
// Then the build with no chat address, as the site ships until chat is live, weighed here too,
// against the same line: it weighed 95,169 B, over it, with the title card's parts for chat in it
// (its failure line, the scene's place, the ?ep effect), which nothing there could show. Each asks
// the chat's address first now, which the build folds: 94,789 B with chat off, and with chat on
// byte for byte as it was.
// Then the scene making room for the card's AniList line (chat.css), a new name for the chat's
// file and its CSS: 95,063 B, 95,070 B with both names written alike. The chat's CSS 1,399 B.
// Then the room's Try again handing focus on, never to the page: 95,090 B, 95,070 B with both
// names written alike. The chat 4,967 B, its CSS 1,403 B.
// Then Forward to a closed trailer's entry going Back again while the chat scene shows, so no
// trailer opens over it, isTrailer now one of lib/route.ts's names the chat's file imports:
// 95,062 B, 95,067 B with both names written alike. The chat 5,006 B.
// That is PR 2's measure, which D17 sets the budget at: 95,062 B, the build with no chat address
// 94,789 B. The budget stays 95,150 B, the most D17 allows, rather than the measure, as the measure
// moves with two hashed names in the code every visit loads: the chat's file's, and My List's
// page's, which follows the entry's own. Over twelve names for the chat's file, this code (as at
// b148781) weighed 94,956 to 95,187 B, two of the twelve past 95,150 B; with both names written
// alike, 95,067 B each time. So a change to the chat's file alone can take this line past 95,150 B
// with no real growth, which needs the user's word, as any raise does.
// Then the picker keeping the open room's chip in view as its row's width changes, and no arrows on
// a touch screen, all in the chat's file and its CSS: 95,140 B by the file's new name alone, 10 B
// under the line, and 95,067 B still with both names written alike. The chat 5,001 B, its CSS
// 1,420 B.
// So the user chose (2026-12-06) to weigh the code every visit loads with each hashed file name
// in it written alike (see namesAlike): 95,067 B, which only a change to that code moves, and its
// budget set by it, as D17 says, at 95,100 B, 50 B under D17's most. The build with no chat address
// weighs 94,875 B the same way. A file as it ships can weigh about 120 B more or less than this
// says, by its names alone, which no change to the code can help.
// Then the crash screen (the error-screens PR, the user's pick 1B, 2026-12-06): an error boundary
// around the app, with its panel's words, Reload and Go to Discover, which every visit must carry,
// as it shows when the rest has failed: 95,409 B, 342 B more, so 95,450 B; with no chat address
// 95,108 B. Its look, in the site's stylesheet: 13,269 B, 256 B more, so 13,300 B. Both need the
// user's word.
// Then the message for a browser with JavaScript off (the user's pick 3, 2026-12-06): index.html's
// <noscript>, weighed in every other file, 456 B, 103 B more, within its 500 B; and its one rule
// in the site's stylesheet, which Brotli packs, rule and all, into 13,247 B, 22 B less than before.
// No budget moves.
// Then Back and Forward on the crash screen loading the address they move to afresh, as nothing is
// left to answer them once the app has gone (CrashScreen): 95,373 B, 36 B less, as Brotli packs
// the code with it; with no chat address 95,168 B, 60 B more. Every other file 473 B, 17 B more,
// by the entry's new hashed name in index.html alone. No budget moves.
// Then the crash screen's own title, "Something broke · AniBeam": 95,235 B, 138 B less, as Brotli
// packs the code with it; with no chat address 95,170 B, 2 B more. Every other file 455 B, by the
// entry's new name. No budget moves.
// Then the crash screen's buttons starting under its words on a phone too, where the phone's rule
// centred them (.ab-crash-card .ab-row-actions): the CSS 13,256 B, 9 B more, within its 13,300 B,
// again the first 50 B step over it, as the crash screen's raise set it.
// Then the review's fixes, which change none of the code the build holds: the JS 95,235 B, with no
// chat address 95,170 B, so its budget comes down to 95,250 B, the first 50 B step over it (the
// crash screen's raise set 95,450 B over 95,409 B, and Brotli has packed its code smaller since).
// That is 150 B over main's 95,100 B, and needs the user's word. The CSS 13,256 B, within its
// 13,300 B, its step already. Every other file 456 B, 1 B more than at the crash screen's title,
// by the new hashed names in index.html alone. Every other line as it was.
// Then the fix for a trailer that showed for a moment over chat on Forward (TitleCard asks
// whether the scene shows): the JS 95,246 B, 11 B more, within its 95,250 B, which the user
// approved with the error screens; with no chat address 95,170 B, as before, as the build folds
// the fix away there. Only 4 B are left, so the next raise is due with Phase 7's PR 3. My List's
// page 2,348 B, the chat 5,001 B and every other file 455 B move by their hashed names alone.
// Then Phase 7's PR 3, the chat's socket (socket.io-client 4.8.4, in the chat's file alone): the
// chat 16,763 B, within its 21,000 B. But the JS every visit loads grew 117 B, to 95,363 B, with
// none of the chat's code in it: socket.io-client's manager.js imports socket.io-parser as a
// namespace (import * as) and uses that as a value, so the build makes it an object with a helper
// of Rolldown's own, which lives in the code every visit loads, where the build keeps its helpers
// for every file (a trial with that import written as named ones weighed 95,246 B, as before). So
// 95,400 B, the first 50 B step over it, which needs the user's word. With no chat address
// 95,170 B, as before. My List's page 2,342 B and every other file 456 B by their names alone.
// Then the room's live messages, the announcer and "3 new messages", in the chat's file and its
// CSS alone: the JS every visit loads 95,363 B, as before. The chat 17,246 B, its CSS 1,447 B.
// Then the page turn between rooms, in the chat's file and its CSS alone: the JS every visit loads
// 95,363 B, as before. The chat 17,957 B, its CSS 1,688 B.
// Then the card's opening and closing leaving out chat's animations (TitleCard's playing), so a card
// closed mid-turn before it has landed neither waits for the turn nor turns it around: 95,407 B,
// 44 B more, so 95,450 B, the first 50 B step over it, which needs the user's word. Weighed four
// ways (the test written into each list, or as a regular expression, or by the scene the
// animation plays in, or in the closing's list alone), none weighed less. With no chat address
// 95,265 B or less.
// Then the chat's line set at its measure (the plan's PR 3, item 8), now that socket.io-client is
// in the chat's file: 17,957 B, so 18,000 B, the first 50 B step over it. PR 2 had left the line at
// the 21,000 B D17 allows the chat at most, which kept 3,000 B no one had asked for. Any change to a
// line needs the user's word. The built site's browser check (e2e/chat-built.e2e.ts) adds no code.
// Then the review's fixes to PR 3, in the chat's file alone: Show earlier messages bringing back
// what came while the socket was out, past a page, 17,997 B; then a failed catch-up page asked for
// again, 18,048 B, so 18,050 B, the first 50 B step over it, which needs the user's word. The JS
// every visit loads 95,407 B, as before. Then a room whose first page failed read again as its
// join is answered, focus handed on: 18,056 B, so 18,100 B, which needs the user's word too.
// Then one request for a room's history where two were, the room waiting for its join with the
// socket connected: 18,128 B, so 18,150 B, which needs the user's word too. Then the announcer
// heard at most once every 3 s (announcer.ts): 18,214 B, so 18,250 B, which needs it too. Then
// the same words heard twice, and presses through the Reconnecting pill: the chat 18,238 B, its CSS
// 1,691 B. Every other file, index.html alone, weighed 454 to 468 B over these builds, by the
// hashed names it holds alone: 455 B at the last. The JS every visit loads 95,407 B throughout.
// Then Phase 7's PR 4, the sign-in (item 1): Firebase 12.19.0's app and auth with Google's popup,
// in a file of its own that the chat's file loads as "Sign in to post" opens its sheet, never in
// the chat's file nor the code every visit loads (D17 A allows it 25,264 B at most, the lab's
// 24,528 B plus 3%): 24,699 B, so 24,700 B, the first 50 B step over it, a new line, which needs
// the user's word. The chat's file grew with the sheet (its dialog, its lines for each way a
// sign-in fails, the dev sign-in's loader, and the line once signed in): 19,405 B, so 19,450 B,
// which needs it too. Its CSS 1,852 B, within its 3,000 B. The JS every visit loads 95,259 B, as
// Brotli packs it, with chat off 95,216 B; every other file 454 B.
// Then the handle picker (the plan's PR 4, item 2), the sheet's second step, in the chat's file
// alone: GET /me as chat opens for a browser signed in before, POST /me/handle, the handle rule
// and its words, and each refusal in words. The chat 20,228 B, 823 B more, so 20,250 B, the first
// 50 B step over it, within the 21,000 B D17 allows the chat at most, which needs the user's word.
// Its CSS 1,868 B. The JS every visit loads 95,259 B, as before; every other file 453 B.
// Then the composer and posting (the plan's PR 4, item 3): the text box, its count, Enter and its
// guard for an input method, Sending, each refusal in words, the limit's countdown, the send over
// the socket with its 10 s wait, the socket connecting again as someone signs in, and your own
// messages in red. The chat 21,173 B, 945 B more, so 21,200 B, the first 50 B step over it. That is
// 200 B past the 21,000 B D17 allows the chat at most, which needs the user's word. Its CSS
// 2,045 B, within its 3,000 B. The JS every visit loads 95,259 B, as before; every other file 457 B.
// Then a sign-in's life (the plan's PR 4, item 4): Sign out, the socket connecting again with a
// fresh token once the server ends it or refuses a send token-expired, "Signed in again. Send it
// once more.", and the composer waiting while Reconnecting shows. The chat 21,422 B, 249 B more,
// so 21,450 B, the first 50 B step over it, 450 B past the 21,000 B D17 allows the chat at most,
// which needs the user's word. Its CSS 2,098 B. The JS every visit loads 95,259 B, as before;
// every other file 458 B. Then a banned account's line in the composer's place (item 6): the chat
// 21,424 B, within its line, its CSS 2,122 B; every other file 454 B.
// Then the iPhone fit (item 5): while the text box has focus, the card follows the visual viewport,
// which an iPhone's keyboard shrinks (fit.ts), and Android's keyboard fit is set while chat is
// open. The chat 21,619 B, 195 B more, so 21,650 B, the first 50 B step over it, 650 B past the
// 21,000 B D17 allows the chat at most, which needs the user's word. Its CSS 2,135 B. The JS
// every visit loads 95,259 B, as before; every other file 456 B.
// Then the review's fixes to PR 4: a token that comes after Sign out sent on no connection, the
// chat 21,640 B; Sign in to post kept while GET /me has not answered, 21,647 B; and a sign-in
// ended in another tab, or dropped by Firebase, signing this tab out too (Firebase's
// onAuthStateChanged, heard by the scene): the chat 21,696 B, so 21,700 B, the first 50 B step
// over it, 700 B past the 21,000 B D17 allows the chat at most, and the sign-in 24,720 B, so
// 24,750 B, within the 25,264 B D17 A allows it, both of which need the user's word. The JS every
// visit loads 95,259 B, as before.
// Then the sign-in sheet centred in the window (margin: auto in chat.css): the chat 21,700 B by
// the hashed name of its stylesheet alone, its whole line, so 21,750 B, the first 50 B step over
// it, 750 B past the 21,000 B D17 allows the chat at most, which needs the user's word. Its CSS
// 2,136 B. The JS every visit loads 95,259 B, 148 B under main's 95,407 B with the same code: the
// file differs only in its list of exports at its end, one more for the sign-in's file, which
// Brotli packs the whole file around. My List's page 2,342 B, every other file 450 B.
// Then the episode strip, the user's pick of 2026-12-07 (the episode-picker mockup's idea A), which
// the user OK'd raising the chat's line for, to its measure: one strip of inked tiles in place of
// the chips and the long-series picker, the chat 21,569 B, 131 B fewer, its CSS 2,330 B; then its
// stickers, NEW!, FIN and SOON, and an airing title's strip opening at its newest end: the chat
// 21,790 B, 221 B more, so 21,800 B, the first 50 B step over it, 800 B past the 21,000 B D17
// allows the chat at most. Its CSS 2,400 B. The JS every visit loads 95,259 B, as before.
// Then JUMP, past 26 aired, and its speech balloon (a box for an episode's number, which says why
// it takes nothing else, First, Latest, and a button for each hundred), and past 100 the strip's
// hundreds, one at a time, with BACK and MORE: the chat 22,907 B, 1,117 B more, so 22,950 B, the
// first 50 B step over it, the line the user OK'd for the strip, 1,950 B past the 21,000 B D17
// allows the chat at most. Its CSS 2,692 B, within its 3,000 B. The JS every visit loads 95,259 B,
// as before, and with chat off 95,216 B.
// Then the review's fixes to the strip (the hundred and Tab stop kept to the room open, the
// balloon's hundreds scrolling, names that start with the words shown, the arrows clear of focus
// rings and of focus): the chat 22,948 B, 41 B more, within its line, as the review asked, two
// pieces of code that could never act taken out for it. Its CSS 2,713 B.
// Then the chat's file weighed with its hashed names written alike, as the JS every visit loads
// is (see namesAlike), the user's pick on 2026-12-08: its stylesheet's name, which any change to
// its CSS changes, moved it by as much as 50 B with no change to its code. The chat 22,905 B,
// weighed so (22,940 B as it ships today), within its 22,950 B line, kept as it was. Its CSS
// 2,758 B. Then the strip's last commit (6446ffe: the JUMP form's min-width, and the hundreds'
// scrollbar hidden) brought its CSS to 2,766 B, which the README's table said, with no step here.
// Then the chat on a phone, the user's pick of 2026-12-08 (the phone-chat mockup's idea A, Fold,
// with idea C's row for the keyboard held sideways), which the user OK'd raising the chat's lines
// for, to their measure rounded up to the next 50 B, the JS every visit loads unchanged: first the
// page behind held still while chat shows, as an iPhone scrolls the page as a text box takes
// focus, in the chat's own file. The chat 22,982 B, 77 B more, so 23,000 B. The JS every visit
// loads 95,259 B, as before.
// Then the card's backdrop painted in the title's color while chat shows, so the page never shows
// between the card and the keyboard: the chat's CSS 2,832 B, 66 B more, within its 3,000 B.
// Then the card a size container, so the chat's CSS sees the height fit.ts gives it, and under
// 520 px the bar slimmed, the tiles shorter, and who is reading folded away while the composer has
// focus: the chat's CSS 2,969 B, 137 B more, within its 3,000 B.
// Then, held sideways, the bar and the strip in one row with ✕ at its end, so the room shows two
// messages or more at 330 px in view: the chat's CSS 3,068 B, 99 B more, so 3,100 B, the first
// 50 B step over it.
// Then, with the keyboard up sideways (idea C's row), the bar and the strip giving way to the room
// and the open room's tile, no button, starting the composer's row: the chat 23,099 B, 117 B more,
// so 23,100 B, and its CSS 3,203 B, 135 B more, so 3,250 B, each the first 50 B step over it.
// The JS every visit loads 95,259 B, as before.
// Then JUMP's balloon inside a short card (upright with the number pad up, capped to the room, its
// hundreds scrolling; sideways, its hundreds beside its box under the row; with the pad up
// sideways, over the bar and the strip, clear of ✕), and its number box fitting the card above the
// pad as the composer does (fit.ts's useFit, which both now share): the chat 23,143 B, 44 B more,
// so 23,150 B, and its CSS 3,374 B, 171 B more, so 3,400 B, each the first 50 B step over it. The
// JS every visit loads 95,259 B, as before, and with chat off 95,216 B. Over the change, the chat
// 22,905 to 23,143 B (238 B), its CSS 2,766 to 3,374 B (608 B), the JS every visit loads unmoved.
// Then the review's fixes to it, round 1: the page put back as the card closes, before the browser
// draws again, and said to be resized, so a phone's header stays as it was, and the closed card no
// longer drawn until it goes (chat.css): the chat 23,179 B, 36 B more, so 23,200 B, the first 50 B
// step over it; its CSS 3,379 B, within its 3,400 B. The JS every visit loads 95,259 B, as before.
// Then a press on Post leaving focus in the text box (Safari's tap took it, WebKit bug 229895), the
// card's return to the window's height a frame after the text box loses focus (so a tap on ✕ while
// typing lands on ✕), and, as the keyboard closes with the part in view still scrolled (iOS 26,
// WebKit bug 297779), the card taking that offset once, in fit.ts: the chat 23,232 B, 53 B more,
// so 23,250 B, the first 50 B step over it. The JS every visit loads 95,259 B, as before.
// Then Details' word in a span of its own, out of sight under 520 px, its name still (font-size: 0
// left its name to Chrome's say), the room's tile 44 px tall, outlined in a contrast theme, and
// the foot's 6 px holding while the text box has focus: the chat 23,245 B and its CSS 3,394 B,
// within their lines.
// Then JUMP's balloon covering the bar and the strip on a card too short for it under the strip,
// upright to 390 px and sideways to 256 px, First, Latest and every hundred in reach: the chat's
// CSS 3,436 B, 42 B more, so 3,450 B, the first 50 B step over it. Over the change and its first
// review, the chat 22,905 to 23,245 B (340 B), its CSS 2,766 to 3,436 B (670 B), and the JS every
// visit loads 95,259 B throughout, with chat off 95,216 B.
// Then the review's round 2: in place of the text box's one wait for the keyboard to close, the
// scene's own rest (fit.ts's keepInView), for as long as the scene shows, which keeps the card
// with the part of the page in view while an iPhone leaves it scrolled at scale 1, whatever took
// focus from the text box, lets go as it scrolls back, and leaves a pinch-zoom alone: the chat
// 23,362 B, 117 B more, so 23,400 B, the first 50 B step over it. The JS every visit loads
// 95,259 B, as before.
// Then the room's focus ring drawn over its messages, on the room's ::after (on the list, a
// scroller, its messages' name tags covered it), and very short cards' thin margins whatever their
// width, so JUMP's balloon keeps off the sheet's border: the chat's CSS 3,458 B, 22 B more, so
// 3,500 B, the first 50 B step over it. Over the change and both its reviews, the chat 22,905 to
// 23,362 B (457 B), its CSS 2,766 to 3,458 B (692 B), the JS every visit loads 95,259 B
// throughout.
// Then round 3: the line over the room's foot drawn over the room's focus ring, and the rest's
// waiting frame forgotten only in its own callback: the chat 23,347 B and its CSS 3,457 B, within
// their lines.
// Then the home page's shatter, the user's pick of 2026-12-08 (the home-morph mockup's idea B), for
// which the user OK'd raising each line it passes to its measure rounded up to the next 50 B, and a
// line of its own for its file at its measure rounded up the same way. First the slam leaving out
// the panels the shatter takes (lib/landing.ts's "morph"), with a part handed back watched afresh:
// the JS every visit loads 95,448 B, 189 B more, within its 95,450 B. Then the shatter itself, in a
// file of its own (features/shatter/shatter.ts) that a loader every visit holds (load.ts) loads
// once the page has loaded and the browser is idle, where the intro shows, never for reduced motion,
// a contrast theme or a Tab, with each fan card and trending panel marked with its title's id: the
// JS every visit loads 95,716 B, 268 B more, so 95,750 B (the loader's call alone weighed 109 B;
// with chat off 95,542 B). Its file 4,821 B, so a line of 4,850 B. Its rules in the site's
// stylesheet, in the motion gate, on a screen, with no contrast theme: the CSS 13,362 B, 106 B more,
// so 13,400 B. The shards' own look is written in its code, so it has no stylesheet of its own.
// Then its cards matched to the panels by title id (a card whose title has no panel fading its
// shards): its file 4,887 B, 66 B more, so 4,900 B, the first 50 B step over it.
// Then the covers its shards turn into asked for only once the page scrolls, and a shard waiting
// over its panel until the panel's cover has come: its file 5,121 B, 234 B more, so 5,150 B.
// Then a shard's face with no picture holding no <img>, and a picture that fails hidden, as every
// cover is: its file 5,128 B, within its line.
// Then the review's round 1 (the coordinator's go-ahead for raises to each measure, rounded up to
// the next 50 B): first, shards that fly straight to every panel in the first row, which lands
// together, and a rising shard kept below its panel's top as it turns: 5,223 B, 95 B more, so
// 5,250 B.
// Then a panel landed before the shatter plans again staying landed from where the page is down,
// and one no shard takes any more handed back whole: 5,323 B, 100 B more, so 5,350 B.
// Then a shard's wait for its panel's cover ended after a second, or as the page passes where the
// panel lands: 5,382 B, 59 B more, so 5,400 B.
// Then focus that isn't Tab's, on a panel the shatter holds, ending it as Tab does, heard by the
// loader (load.ts): the JS every visit loads 95,686 B, as Brotli packs it, within its 95,750 B;
// with chat off 95,428 B.
// Then a panel the shatter shows under half letting the pointer through (--shatter-pe): its file
// 5,404 B, 22 B more, so 5,450 B; the CSS 13,369 B, 7 B more, within its 13,400 B.
// Then each shard arriving over its panel's middle by 95% of its flight, and faded by then: its
// file 5,444 B, within its line.
// Then trending's sound effect, ドン!, drawn over the shards (#ab-trending > span at z-index 11 in
// the shatter's motion gate): the CSS 13,408 B, 39 B more, so 13,450 B (was 13,400 B).
// Then whatever goes wrong inside the shatter leaving the page as it is without it, every panel
// whole: its file 5,490 B, 46 B more, so 5,500 B. (A guard in the loader too weighed 123 B more
// on every visit, so the shatter's own file guards all it does to the page, and the loader none.)
// Then each plan letting go of the last plan's shards' pictures: its file 5,554 B, 64 B more, so
// 5,600 B.
// Then planning again only for a change to the cards, the panels or whether it holds one, not as
// the slam lands the panels it handed back: 5,525 B, within its line.
// Then a frame it asked for before it ends drawing nothing after: 5,532 B, within its line.
// Then planned again once a panel's picture comes in changed (its banner swapped in from 900px):
// 5,600 B, its line exactly.
// Then Tab heard wherever the visitor is (My List too), as the README says, not only while the
// intro shows: the loader's listener at its file's top. The JS every visit loads 95,762 B, 76 B
// more, so 95,800 B (was 95,750 B); with chat off 95,608 B.
// Then motion and contrast themes heard all the while the shatter runs, past the panels too: its
// file 5,565 B, as Brotli packs it, within its line.
// Then its observers watching only the intro, trending's section and the header, so the page below
// changing calls none of them back: 5,590 B, within its line.
// Then the burst sized to the fan's box by its tips at their largest: 5,585 B, within its line.
// Then each piece thrown as the cards crack no further than keeps it off the intro's words and
// buttons all the way out (at 1100px a bottom piece crossed a button): 5,712 B, 127 B more, so
// 5,750 B (was 5,600 B).
// Then focus on a panel landed whole keeping that one shown for good, the shatter going on, where
// any focus on a panel it held ended it: its file 5,754 B, 42 B more, so 5,800 B (was 5,750 B).
// The loader's part of it brings the JS every visit loads to 95,790 B, within its line.
// Then a shard planned again while it waits for its panel's cover waiting out the same second,
// and taking over the picture it turns into if that is in: its file 5,829 B, 75 B more, so
// 5,850 B (was 5,800 B).
// Then each plan letting go of every picture the last listened to (a panel's the page replaced
// too), and a panel landed before a plan kept landed down to where it landed then: 5,844 B,
// within its line.
// Then a first-row panel's slam starting only where its shard, coming in across, is over it,
// so it never shows with its shard off it (the wide splash panel at 1440px did): 5,940 B, 96 B
// more, so 5,950 B (was 5,850 B).
// Then round 3: a panel kept by focus leaving every other panel its own piece: 5,939 B.
// Then a panel landed before the page is laid out anew (the window wider or narrower, a phone
// turned) landing where the new layout has it, not where it landed in the old: 6,009 B, 70 B
// more, so 6,050 B (was 5,950 B).
// Then Phase 7's PR 5 (the user's mockup sign-off of 2026-12-10, allowing raises to the chat's
// lines to their measure rounded up to the next 50 B, the JS every visit loads and site CSS
// unchanged): first the core logic for spoilers and reports (composer spoiler flag, session
// report() and message:hidden, roomStore hide() with no-resurrection, report reasons copy and
// approved words): the chat 23,720 B, 373 B more, so 23,750 B. Then the UI for spoilers,
// inline report reasons, hidden placeholders, and the responsive Spoiler toggle: the chat
// 24,716 B (996 B more, so 24,750 B) and the chat's CSS 3,958 B (501 B more, so 4,000 B).
// Then Round 1 to Round 3 review fixes (queued announcer hide(), Safari SignInSheet focus guard,
// synchronous double-submit guard, Esc closing inline report row, persistent role="status",
// transition-only hide focus recovery, stale reporting guard, :where() forced-colors cascade fix,
// and 320px keyboard-up fit with count): the chat 24,973 B (257 B more, so 25,000 B) and the
// chat's CSS 4,040 B (82 B more, so 4,050 B). The JS every visit loads and site CSS are unchanged.
// Then Phase 7.5 PR 2 (the user's mockup sign-off of 2026-12-10, approving a dedicated budget line
// for the separate /admin entry built via vite.admin.config.ts while keeping normal visitors'
// every-visit JS and site CSS untouched at +0 B): the admin page (admin.html + admin-*.js with
// Firebase auth bundled for zero waterfall, plus Round 1-3 audit fixes: persistent status/alert
// live regions, full authSeq/tabSeq/historySeq guards, entity-scoped busy keys, getToken network
// classification, 429 Retry-After parsing, WCAG 2.5.3 Label in Name, landmark/aria-describedby
// semantics, and full focus recovery after moderation actions) is 34,563 B, so 34,600 B; the
// admin page's CSS (adding 320px/390px overflow wrapping, disabled hover guards, and complete
// forced-colors rules) is 2,108 B, so 2,150 B. All 10 existing site budgets and SITE_CSS SHA-256
// are completely unchanged.
// Then sign-in ad-blocker detection (user-requested follow-up on 2026-12-11 after an ad-blocker
// preventWindowOpen scriptlet returned a fake { closed: false } object and left /admin hanging on
// "Signing in..."): guards window.open during Google popup sign-in so decoy objects/iframes,
// noop undefined stubs, and throwing abort-on-property-read getters abort cleanly as 'blocker'
// instead of hanging Firebase's poll loop (preserving _self/_parent/_top, descriptor flags, and
// active-wrapper safety), classifies online auth/network-request-failed as 'unreachable' with
// ad-blocker guidance, and updates blocked/blocker wording in both chat SignInSheet and /admin
// (plus focus retention and persistent alert announcements on /admin): the chat 25,030 B (57 B
// more, so 25,050 B), the sign-in 25,110 B (390 B more, so 25,150 B, still within D17 A's
// 25,264 B ceiling), and the admin page 35,155 B (592 B more, so 35,200 B). The JS every visit
// loads (95,790 B), site CSS (13,390 B, SITE_CSS SHA-256), chat CSS (4,040 B), and admin CSS
// (2,108 B) are completely unchanged (+0 B).
// Then Phase 8 PR 2 (cross-device My List sync UI, user sign-off 2026-12-11, Option A Top Sync
// Strip on /list + handle-free SyncDialog + pure-JS lazy sync engine + lazy sync.css + Round 1 to
// Round 4 review hardening): `SITE_CSS` (13,390 B, identical SHA-256), chat CSS (4,040 B), sign-in
// (25,110 B), samples (14,350 B), mood scoring (955 B), and /admin + /admin CSS are all unchanged
// (+0 B). Because both chat and sync import socket.io-client, Rolldown extracts socket.io-client
// into one shared lazy chunk (11,574 B, budget 11,650 B; chat drops from 25,030 B to 13,767 B,
// budget 13,850 B) and hoists its 381 B rolldown-runtime helper out of index.js into everyVisit,
// taking every-visit JS from 95,790 B to 96,549 B (budget 96,600 B; chat-off is 95,709 B). My
// List's lazy page is 4,967 B (budget 5,000 B), the lazy sync engine + stylesheet loader are
// 3,688 B (budget 3,700 B), and sync.css is 882 B (budget 900 B).
// Then Linux CI skeleton fix (removing className="ab-strip-item" from Strip.tsx waiting
// skeleton <li> so empty cards never run ab-pop; raw JS shrinks 30 B, Brotli-11 shifts +65 B
// to 96,614 B, user sign-off 2026-12-12): every-visit JS budget raised to 96,650 B.
// The fonts in web/public are copied as they are, outside the build, so this doesn't weigh them.
const BUDGET = {
  'the JS every visit loads': 96_650,
  'the CSS': 13_450,
  'the JS loaded only when needed': 14_500,
  'My List’s page': 5_000,
  'the mood scoring': 1_500,
  'the chat': 13_850,
  'the chat’s CSS': 4_050,
  'the socket client': 11_650,
  'the sync': 3_700,
  'the sync’s CSS': 900,
  'the sign-in': 25_150,
  'the shatter': 6_050,
  'the admin page': 35_200,
  'the admin page’s CSS': 2_150,
  'every other file': 500,
}

// My List's page, a file of its own (see features/list/page.ts), weighed apart from the samples.
const LIST_PAGE = 'src/features/list/ListPage.tsx'

// The intro's shatter, a file of its own (see features/shatter/load.ts), loaded once the page has
// loaded, where the intro shows.
const SHATTER = 'src/features/shatter/shatter.ts'

// The mood scoring, a file of its own (see features/mood/loadScoring.ts): scoring.ts and the
// scoring it hands Discover's machine by import(), score.ts and the mood map, weighed apart too.
const MOOD_SCORING = [
  'src/features/mood/scoring.ts',
  'src/features/mood/score.ts',
  'src/features/mood/moodMap.ts',
]

const brotli = (content: string | Uint8Array) =>
  brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length

// Every visit loads the entry and what it imports, but not what it imports only when asked to
// (import()), as it does the samples: these chunks.
function everyVisit(built: Rolldown.RolldownOutput['output']) {
  const chunks = built.filter((file) => file.type === 'chunk')
  const loaded = new Set<string>()
  const load = (name: string) => {
    if (loaded.has(name)) return
    loaded.add(name)
    chunks.find((chunk) => chunk.fileName === name)?.imports.forEach(load)
  }
  chunks.filter((chunk) => chunk.isEntry).forEach((chunk) => load(chunk.fileName))
  return chunks.filter((chunk) => loaded.has(chunk.fileName))
}

// The code with each hashed name the build gave a file written with zeros for its hash, as
// chat-00000000.js. The code every visit loads names two files it loads later, the chat's and My
// List's page (whose name follows the entry's own), and brotli packs one name better than another:
// over twelve names for the chat's file the same code weighed 94,956 to 95,187 B, and 95,067 B each
// time written this way. So that line is weighed this way, and moves only as its code does. The
// chat's file names its stylesheet, whose name changes with any change to its CSS: two CSS rules
// alone moved it from 22,940 to 22,989 B, the same code, and written this way it weighed 22,905 B
// both times. So the chat's line is weighed this way too (the user's pick, 2026-12-08).
function namesAlike(code: string, built: Rolldown.RolldownOutput['output']) {
  let alike = code
  for (const { fileName } of built) {
    const name = fileName.slice(fileName.lastIndexOf('/') + 1)
    alike = alike.replaceAll(name, name.replace(/-[\w-]{8}(\.\w+)$/, '-00000000$1'))
  }
  return alike
}

test('the production bundle stays within its byte budget', () => {
  const chunks = output.filter((file) => file.type === 'chunk')
  const loaded = new Set(everyVisit(output).map((chunk) => chunk.fileName))
  const sizes: Record<keyof typeof BUDGET, number> = {
    'the JS every visit loads': 0,
    'the CSS': 0,
    'the JS loaded only when needed': 0,
    'My List’s page': 0,
    'the mood scoring': 0,
    'the chat': 0,
    'the chat’s CSS': 0,
    'the socket client': 0,
    'the sync': 0,
    'the sync’s CSS': 0,
    'the sign-in': 0,
    'the shatter': 0,
    'the admin page': 0,
    'the admin page’s CSS': 0,
    'every other file': 0,
  }
  // My List's page is loaded only when needed, or once the browser is idle after the list holds a
  // title, never with every visit, and in a file of its own, which holds none of the samples.
  const page = chunks.filter((chunk) => chunk.moduleIds.map(fromWeb).includes(LIST_PAGE))
  assert.deepEqual(
    page.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      samples: chunk.moduleIds.map(fromWeb).includes('src/features/anime/samples.ts'),
    })),
    [{ everyVisit: false, samples: false }],
    `My List's page must be one file of its own, loaded only when needed: ${LIST_PAGE}`,
  )
  // The mood scoring is loaded once the browser is idle after the page has drawn, never with what
  // every visit loads before it draws, and all of it in one file of its own, which holds none of
  // the samples: a static import of score.ts from code every visit loads would split it.
  const scoring = chunks.filter((chunk) =>
    chunk.moduleIds.map(fromWeb).some((id) => MOOD_SCORING.includes(id)),
  )
  assert.deepEqual(
    scoring.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      samples: chunk.moduleIds.map(fromWeb).includes('src/features/anime/samples.ts'),
      holds: MOOD_SCORING.filter((id) => chunk.moduleIds.map(fromWeb).includes(id)),
    })),
    [{ everyVisit: false, samples: false, holds: MOOD_SCORING }],
    `the mood scoring must be one file of its own, loaded only when needed: ${MOOD_SCORING}`,
  )
  // The chat is loaded only as "Chat about it" is pressed, never with every visit, and in a file
  // of its own, which holds none of the samples, with its own stylesheet, apart from the site's:
  // a static import of the scene from code every visit loads would split it, or bring it in.
  const chat = chatChunks(output)
  assert.deepEqual(
    chat.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      samples: chunk.moduleIds.map(fromWeb).includes('src/features/anime/samples.ts'),
      css: cssOf(chunk).length,
    })),
    [{ everyVisit: false, samples: false, css: 1 }],
    `the chat must be one file of its own, loaded only when needed, with its stylesheet: ${CHAT}`,
  )
  // The shared socket.io-client chunk is loaded lazily only by chat or signed-in sync, never with
  // every visit and never in chat-off builds.
  const socket = socketChunks(output)
  assert.deepEqual(
    socket.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      chat: chat.includes(chunk),
      samples: chunk.moduleIds.map(fromWeb).includes('src/features/anime/samples.ts'),
      css: cssOf(chunk).length,
      'imported by chat': chat.some((file) => file.imports.includes(chunk.fileName)),
      'imported by list': page.some((file) => file.imports.includes(chunk.fileName)),
    })),
    [
      {
        everyVisit: false,
        chat: false,
        samples: false,
        css: 0,
        'imported by chat': true,
        'imported by list': false,
      },
    ],
    'socket.io-client must be one lazy shared chunk outside everyVisit and My List',
  )
  // Phase 8 cross-device My List sync: pure-JS engine loaded lazily only when signed in (or when
  // clicking "Sync with Google"), plus its stylesheet loader awaited by My List's page.
  const sync = syncChunks(output)
  const syncSheet = syncSheetChunks(output)
  assert.deepEqual(
    sync.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      chat: chat.includes(chunk),
      samples: chunk.moduleIds.map(fromWeb).includes('src/features/anime/samples.ts'),
      css: cssOf(chunk).length,
      'imports socket': socket.some((file) => chunk.imports.includes(file.fileName)),
      'imported by list': page.some((file) => file.imports.includes(chunk.fileName)),
    })),
    [
      {
        everyVisit: false,
        chat: false,
        samples: false,
        css: 0,
        'imports socket': true,
        'imported by list': false,
      },
    ],
    `the sync engine must be one lazy chunk outside everyVisit and My List: ${SYNC_FILE}`,
  )
  assert.deepEqual(
    syncSheet.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      css: cssOf(chunk).length,
      'loaded by list': page.some((file) => file.dynamicImports.includes(chunk.fileName)),
    })),
    [{ everyVisit: false, css: 1, 'loaded by list': true }],
    `the sync stylesheet loader must be one lazy chunk loaded by My List: ${SYNC_SHEET_FILE}`,
  )
  // Directory-wide sync isolation: no runtime sync logic (api.ts, engine.ts, sync.ts, sheet.ts,
  // SyncDialog.tsx) may ever leak into everyVisit or unrelated lazy chunks.
  const leakedSync = chunks.flatMap((chunk) => {
    const allowed = loaded.has(chunk.fileName)
      ? ['src/features/sync/types.ts']
      : page.includes(chunk)
        ? ['src/features/sync/SyncDialog.tsx']
        : sync.includes(chunk)
          ? ['src/features/sync/api.ts', 'src/features/sync/engine.ts', 'src/features/sync/sync.ts']
          : syncSheet.includes(chunk)
            ? ['src/features/sync/sheet.ts']
            : []
    return chunk.moduleIds
      .map(fromWeb)
      .filter(
        (id) =>
          id.startsWith('src/features/sync/') &&
          !(syncSheet.includes(chunk) && id.includes('sync.css?')) &&
          !allowed.includes(id),
      )
      .map((id) => `${chunk.fileName}: ${id}`)
  })
  assert.deepEqual(leakedSync, [], 'sync modules leaked into unexpected chunks')
  // The sign-in is loaded only as chat's sheet or sync asks for it, never with every visit nor in
  // chat's or sync's own file, and all of Firebase in one file of its own, with no stylesheet.
  const signIn = signInChunks(output)
  assert.deepEqual(
    signIn.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      chat: chat.includes(chunk),
      sync: sync.includes(chunk),
      samples: chunk.moduleIds.map(fromWeb).includes('src/features/anime/samples.ts'),
      css: cssOf(chunk).length,
      file: chunk.moduleIds.map(fromWeb).includes(SIGN_IN_FILE),
      'loaded by chat': chat.some((file) => file.dynamicImports.includes(chunk.fileName)),
      'imported by chat': chat.some((file) => file.imports.includes(chunk.fileName)),
      'loaded by sync': sync.some((file) => file.dynamicImports.includes(chunk.fileName)),
      'imported by sync': sync.some((file) => file.imports.includes(chunk.fileName)),
      'imported by list': page.some((file) => file.imports.includes(chunk.fileName)),
    })),
    [
      {
        everyVisit: false,
        chat: false,
        sync: false,
        samples: false,
        css: 0,
        file: true,
        'loaded by chat': true,
        'imported by chat': false,
        'loaded by sync': true,
        'imported by sync': false,
        'imported by list': false,
      },
    ],
    `the sign-in must be one file of its own, Firebase in it, loaded lazily by chat and sync, with no stylesheet: ${SIGN_IN}`,
  )
  // The shatter loads once the page has loaded, never with every visit, in a file of its own, which
  // holds none of the samples, with no stylesheet: its shards' look is written in its code, and
  // what the site's own stylesheet holds of it is a few rules in its motion gate.
  const shatter = chunks.filter((chunk) => chunk.moduleIds.map(fromWeb).includes(SHATTER))
  assert.deepEqual(
    shatter.map((chunk) => ({
      everyVisit: loaded.has(chunk.fileName),
      samples: chunk.moduleIds.map(fromWeb).includes('src/features/anime/samples.ts'),
      css: cssOf(chunk).length,
      'loaded by the code every visit loads': everyVisit(output).some((file) =>
        file.dynamicImports.includes(chunk.fileName),
      ),
    })),
    [
      {
        everyVisit: false,
        samples: false,
        css: 0,
        'loaded by the code every visit loads': true,
      },
    ],
    `the shatter must be one file of its own, loaded only when needed, with no stylesheet: ${SHATTER}`,
  )
  const chatCss = cssOf(chat[0])
  const syncCss = cssOf(syncSheet[0])
  for (const file of output) {
    if (file.type === 'chunk')
      sizes[
        loaded.has(file.fileName)
          ? 'the JS every visit loads'
          : page.includes(file)
            ? 'My List’s page'
            : scoring.includes(file)
              ? 'the mood scoring'
              : chat.includes(file)
                ? 'the chat'
                : socket.includes(file)
                  ? 'the socket client'
                  : sync.includes(file) || syncSheet.includes(file)
                    ? 'the sync'
                    : signIn.includes(file)
                      ? 'the sign-in'
                      : shatter.includes(file)
                        ? 'the shatter'
                        : 'the JS loaded only when needed'
      ] += brotli(
        loaded.has(file.fileName) ||
          chat.includes(file) ||
          socket.includes(file) ||
          sync.includes(file) ||
          syncSheet.includes(file) ||
          page.includes(file) ||
          shatter.includes(file)
          ? namesAlike(file.code, output)
          : file.code,
      )
    else
      sizes[
        chatCss.includes(file.fileName)
          ? 'the chat’s CSS'
          : syncCss.includes(file.fileName)
            ? 'the sync’s CSS'
            : file.fileName.endsWith('.css')
              ? 'the CSS'
              : 'every other file'
      ] += brotli(file.source)
  }
  for (const file of adminOutput) {
    if (file.type === 'chunk') {
      sizes['the admin page'] += brotli(namesAlike(file.code, adminOutput))
    } else if (file.fileName.endsWith('.css')) {
      sizes['the admin page’s CSS'] += brotli(file.source)
    } else {
      sizes['the admin page'] += brotli(file.source)
    }
  }
  // So that a reading that misses can't pass, it must find the app's code, its stylesheet and its
  // page, the chat's code and stylesheet, and the separate admin entry's code and stylesheet.
  assert.ok(
    sizes['the JS every visit loads'] > 50_000 &&
      sizes['the CSS'] > 5_000 &&
      sizes['every other file'] > 200 &&
      sizes['the chat'] > 200 &&
      sizes['the chat’s CSS'] > 200 &&
      sizes['the socket client'] > 5_000 &&
      sizes['the sync'] > 1_000 &&
      sizes['the sync’s CSS'] > 200 &&
      sizes['the sign-in'] > 20_000 &&
      sizes['the shatter'] > 1_000 &&
      sizes['the admin page'] > 20_000 &&
      sizes['the admin page’s CSS'] > 500,
    `this reading misses part of the build: ${JSON.stringify(sizes)}`,
  )
  // And the names it writes alike must be found: the code every visit loads names the chat's file
  // and My List's page as the build named them, and neither once written alike, which changes
  // letters only, never the code's length.
  const later = [...chat, ...page].map((chunk) => chunk.fileName.replace(/^.*\//, ''))
  const visit = everyVisit(output).map((chunk) => chunk.code)
  assert.deepEqual(
    {
      named: later.map((name) => visit.some((code) => code.includes(name))),
      alike: later.map((name) => visit.some((code) => namesAlike(code, output).includes(name))),
      sameLength: visit.every((code) => namesAlike(code, output).length === code.length),
    },
    { named: [true, true], alike: [false, false], sameLength: true },
    `the code every visit loads should name ${later.join(' and ')}, and not once written alike`,
  )
  // So too the chat's file, which names its stylesheet as the build named it, and not once written
  // alike.
  const sheet = chatCss.map((name) => name.replace(/^.*\//, ''))
  assert.deepEqual(
    {
      named: sheet.map((name) => chat[0].code.includes(name)),
      alike: sheet.map((name) => namesAlike(chat[0].code, output).includes(name)),
      sameLength: namesAlike(chat[0].code, output).length === chat[0].code.length,
    },
    { named: [true], alike: [false], sameLength: true },
    `the chat's file should name its stylesheet ${sheet.join(', ')}, and not once written alike`,
  )
  // The build with no chat address, as the site ships until chat is live, is held to the same
  // budget for what every visit loads: it is what production serves meanwhile.
  const off = everyVisit(chatOff).reduce(
    (sum, chunk) => sum + brotli(namesAlike(chunk.code, chatOff)),
    0,
  )
  const most = BUDGET['the JS every visit loads']
  const over = Object.entries(BUDGET)
    .filter(([part, budget]) => sizes[part as keyof typeof BUDGET] > budget)
    .map(([part, budget]) => `${part}: ${sizes[part as keyof typeof BUDGET]} B, over ${budget} B`)
    .concat(off > most ? [`the JS every visit loads with chat off: ${off} B, over ${most} B`] : [])
  assert.deepEqual(
    over,
    [],
    'over budget (brotli, quality 11): if the bytes are worth it, raise its budget and say why',
  )
})

// The chat server's address is chat's own file's alone (see features/chat/address.ts): the code
// every visit loads needs only whether chat is on, so the address there would weigh on every
// visit, by its length, for nothing, and the stand-in's length would decide what is weighed.
test("the code every visit loads holds no part of the chat server's address, which chat's and sync's lazy files hold", () => {
  const host = new URL(CHAT_ADDRESS).host
  const holding = (chunks: Rolldown.OutputChunk[]) =>
    chunks.filter((chunk) => chunk.code.includes(host)).map((chunk) => chunk.fileName)
  assert.deepEqual(
    {
      'every visit': holding(everyVisit(output)),
      chat: holding(chatChunks(output)).length,
      sync: holding(syncChunks(output)).length,
    },
    { 'every visit': [], chat: 1, sync: 1 },
  )
})

// Chat's switch (the plan's fixed choices 1 and 3): a build has chat and sync only with its
// address set as it builds. Without one, it holds no chat, sync, socket, or sign-in files, no
// stylesheet but the site's own, and the title card says "Chat about it Soon" as the intro says
// chat is coming soon; with the stand-in address, chat, sync, socket, and sign-in files and their
// stylesheets are there, and neither Soon.
test('built with no chat address there is no chat, sync, socket, or sign-in file and the card says “Chat about it Soon”; with the stand-in address, all lazy files are there', () => {
  const read = (built: Rolldown.RolldownOutput['output']) => {
    const code = built.map((file) => (file.type === 'chunk' ? file.code : '')).join('\n')
    return {
      'chat files': chatChunks(built).map((chunk) => fromWeb(chunk.facadeModuleId ?? '')),
      'sync files': syncChunks(built).map((chunk) => fromWeb(chunk.facadeModuleId ?? '')),
      'sync sheet files': syncSheetChunks(built).map((chunk) =>
        fromWeb(chunk.facadeModuleId ?? ''),
      ),
      'socket files': socketChunks(built).length,
      'sign-in files': signInChunks(built).map((chunk) => fromWeb(chunk.facadeModuleId ?? '')),
      'sync runtime modules': built
        .filter((file): file is Rolldown.OutputChunk => file.type === 'chunk')
        .flatMap((chunk) => chunk.moduleIds.map(fromWeb))
        .filter(
          (id) =>
            id.startsWith('src/features/sync/') &&
            id !== 'src/features/sync/types.ts' &&
            id !== 'src/features/sync/SyncDialog.tsx',
        ).length,
      'Sync with Google UI': code.includes('Sync with Google'),
      'Sync My List UI': code.includes('Sync My List'),
      stylesheets: built.filter((file) => file.fileName.endsWith('.css')).length,
      'Chat about it Soon': /Chat about it ["'`][^]{0,40}["'`]Soon["'`]/.test(code),
      'Coming soon: chat': code.includes('Coming soon: chat'),
    }
  }
  assert.deepEqual(read(chatOff), {
    'chat files': [],
    'sync files': [],
    'sync sheet files': [],
    'socket files': 0,
    'sign-in files': [],
    'sync runtime modules': 0,
    'Sync with Google UI': false,
    'Sync My List UI': false,
    stylesheets: 1,
    'Chat about it Soon': true,
    'Coming soon: chat': true,
  })
  assert.deepEqual(read(output), {
    'chat files': ['src/features/chat/chat.ts'],
    'sync files': [SYNC_FILE],
    'sync sheet files': [SYNC_SHEET_FILE],
    'socket files': 1,
    'sign-in files': [SIGN_IN_FILE],
    'sync runtime modules': 6,
    'Sync with Google UI': true,
    'Sync My List UI': true,
    stylesheets: 3,
    'Chat about it Soon': false,
    'Coming soon: chat': false,
  })
})

test('the separate /admin build has no Google Fonts, e2e/, or dev code, no Firebase when chat is off, and valid noindex/noscript', async () => {
  for (const [label, built] of [
    ['chat on', adminOutput],
    ['chat off', adminOff],
  ] as const) {
    assert.ok(
      built.some((file) => file.fileName === 'admin.html'),
      `${label}: admin.html missing`,
    )
    for (const file of built) {
      const text = file.type === 'chunk' ? file.code : Buffer.from(file.source).toString('utf8')
      assert.doesNotMatch(text, /fonts\.(googleapis|gstatic)\.com/, `${label} ${file.fileName}`)
      const sources = (file.type === 'chunk' ? file.moduleIds : file.originalFileNames).map(fromWeb)
      assert.deepEqual(sources.filter(inE2e), [], `${label} ${file.fileName} contains e2e/`)
      assert.deepEqual(
        sources.filter((s) => DEVELOPMENT_ONLY.folders.test(s)),
        [],
        `${label} ${file.fileName} contains dev-only modules`,
      )
      for (const marker of DEVELOPMENT_ONLY.markers) {
        assert.ok(!text.includes(marker), `${label} ${file.fileName} leaks "${marker}"`)
      }
    }
  }

  // With chat off, /admin ships zero Firebase modules; with chat on, it bundles firebase.ts.
  assert.deepEqual(signInChunks(adminOff), [], 'admin chat-off build must hold zero Firebase code')
  assert.equal(signInChunks(adminOutput).length, 1, 'admin chat-on build should bundle firebase.ts')

  // Normal visitors' index.html builds (chat on AND chat off) hold zero src/admin/ modules.
  for (const [label, built] of [
    ['main chat on', output],
    ['main chat off', chatOff],
  ] as const) {
    const mainAdminModules = built.flatMap((file) =>
      (file.type === 'chunk' ? file.moduleIds : file.originalFileNames)
        .map(fromWeb)
        .filter((s) => s.startsWith('src/admin/') || s === 'admin.html'),
    )
    assert.deepEqual(mainAdminModules, [], `${label} build must hold zero admin modules`)
  }

  // vite.admin.config.ts must keep emptyOutDir: false so building /admin never wipes dist/index.html.
  const { default: adminViteConfig } = (await import('../../vite.admin.config.ts')) as {
    default: { build?: { emptyOutDir?: boolean; copyPublicDir?: boolean } }
  }
  assert.equal(
    adminViteConfig.build?.emptyOutDir,
    false,
    'vite.admin.config.ts must set build.emptyOutDir: false',
  )
  assert.equal(
    adminViteConfig.build?.copyPublicDir,
    false,
    'vite.admin.config.ts must set build.copyPublicDir: false',
  )

  // Both chat-on and chat-off admin.html declare noindex, nofollow, link their admin-*.css via
  // <link rel="stylesheet">, and only use <noscript> classes defined in admin.css.
  for (const [label, built] of [
    ['chat on', adminOutput],
    ['chat off', adminOff],
  ] as const) {
    const page = built.find((file) => file.fileName === 'admin.html')
    const html = page?.type === 'asset' ? Buffer.from(page.source).toString('utf8') : ''
    assert.match(
      html,
      /<meta name="robots" content="noindex, nofollow"/,
      `${label}: noindex missing`,
    )
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)?.[1] ?? ''
    assert.match(noscript, /AniBeam Mod Desk needs JavaScript\./, `${label}: noscript text missing`)
    const adminCssAsset = built.find(
      (file) => file.type === 'asset' && file.fileName.endsWith('.css'),
    )
    assert.ok(adminCssAsset, `${label}: admin build emitted no stylesheet`)
    const linkedStylesheets = [...html.matchAll(/<link\b[^>]*>/g)]
      .map(([tag]) => tag)
      .filter((tag) => /\srel="stylesheet"/.test(tag))
      .map((tag) => /\shref="([^"]*)"/.exec(tag)?.[1] ?? '')
    assert.deepEqual(
      linkedStylesheets,
      [`/${adminCssAsset.fileName}`],
      `${label}: admin.html stylesheet link mismatch`,
    )
    const adminCss =
      adminCssAsset.type === 'asset' ? Buffer.from(adminCssAsset.source).toString('utf8') : ''
    const ruled = classesIn(adminCss)
    const usedInNoscript = [...noscript.matchAll(/\sclass="([^"]*)"/g)].flatMap(([, names]) =>
      names.split(/\s+/).filter(Boolean),
    )
    assert.ok(
      usedInNoscript.length > 0,
      `${label}: admin.html <noscript> should carry styled classes`,
    )
    assert.deepEqual(
      usedInNoscript.filter((name) => !ruled.has(name)),
      [],
      `${label}: admin.html <noscript> uses classes absent from admin.css`,
    )
  }
})
