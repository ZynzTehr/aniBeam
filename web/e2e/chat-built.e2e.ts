// The built site with chat on, in a browser (the Phase 7 plan's fixed choice 4, and PR 3's item
// 7). Every other check runs on npm run dev, where there are no chunks and development code is on,
// so the chat's file as it ships, its stylesheet a file of its own, and the address a build takes
// from VITE_CHAT_API_URL would otherwise only ever be tried by hand. So this file builds the site
// itself, as Vercel does, with stand-ins for the chat's settings: the chat server's address is its
// own chat server's (fixed choice 2 allows http:// to 127.0.0.1), and the Firebase settings are
// stand-ins, which nothing here signs in with. In order: a temp folder of its own; two free ports,
// A for the chat server and B for the site; the dev entry on A, allowing the site's pages on B;
// the build, into the temp folder, never web/dist, so that runs at once and planted-bug copies
// can't clash; then vite preview serving it on B. A port taken in between fails the file, naming
// it. The temp folder goes in after(). Frieren's card is recorded (title-154587.json).
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { Browser } from './browser.ts'
import { ChatServer, freePort } from './chatServer.ts'

// The web app's folder, which the build is made from, and Vite's own command, for vite preview.
const WEB = fileURLToPath(new URL('../', import.meta.url))
const VITE = join(dirname(fileURLToPath(import.meta.resolve('vite/package.json'))), 'bin/vite.js')

// How long vite preview may take to answer.
const START_MS = 30_000

let folder: string
let site: string
let server: ChatServer
let preview: ChildProcess | undefined
let browser: Browser
// The built site's files, by their paths in its folder, and every request the page made.
let files: string[]
let requests: { url: string; error?: string }[]
// What the page sent over its WebSockets to the chat server, each frame's text.
const sent: string[] = []

/** Starts vite preview on `port`, serving `out`; resolves once it answers, or throws naming it. */
async function serve(out: string, port: number) {
  const child = spawn(
    process.execPath,
    [
      VITE,
      'preview',
      '--outDir',
      out,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  preview = child
  let output = ''
  const keep = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-4000))
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  const exited = once(child, 'exit').then(([code, signal]) => {
    throw new Error(
      `vite preview stopped (${signal ?? `exit ${code}`}) before it served the built site on port ${port}, which may have been taken since it was picked. It printed:\n${output}`,
    )
  })
  exited.catch(() => {})
  const started = Date.now()
  while (Date.now() - started < START_MS) {
    const answered = await Promise.race([
      exited,
      fetch(`http://127.0.0.1:${port}/`).then(
        (answer) => answer.ok,
        () => false,
      ),
    ])
    if (answered) return
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 250))])
  }
  throw new Error(
    `Nothing answered on port ${port} within ${START_MS / 1000} s, where vite preview was to serve the built site. It printed:\n${output}`,
  )
}

/** Every file in `dir`, and in the folders in it, by its path from `dir`. */
const listed = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))

before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'anibeam-built-'))
  // Two ports, one each, both free as they are picked.
  const a = await freePort()
  let b = await freePort()
  while (b === a) b = await freePort()
  site = `http://127.0.0.1:${b}`
  server = await ChatServer.start({ PORT: String(a), DEMO_WEB_ORIGIN: site })
  // More messages than the room shows at first, so its list has to scroll.
  for (let i = 1; i <= 60; i++) await server.seed(GENERAL, ['nao', 'kaito'][i % 2], `Built ${i}`)

  // The chat's settings, from a folder of their own, and none from this process or from web/'s
  // .env files, which Vite would otherwise read: the build is what Vercel would make of them.
  const settings = join(folder, 'settings')
  const out = join(folder, 'site')
  const env = {
    VITE_CHAT_API_URL: server.address,
    VITE_FIREBASE_API_KEY: 'stand-in-api-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'stand-in.example.test',
    VITE_FIREBASE_PROJECT_ID: 'stand-in-project',
    VITE_FIREBASE_APP_ID: 'stand-in-app-id',
  }
  mkdirSync(settings)
  writeFileSync(
    join(settings, '.env'),
    Object.entries(env)
      .map(([name, value]) => `${name}=${value}`)
      .join('\n'),
  )
  for (const name of Object.keys(process.env))
    if (name.startsWith('VITE_')) delete process.env[name]
  // Vite builds for production only under NODE_ENV=production, or none.
  process.env.NODE_ENV = 'production'
  await build({
    root: WEB,
    envDir: settings,
    logLevel: 'silent',
    build: { outDir: out, emptyOutDir: true },
  })
  files = listed(out)
  await serve(out, b)

  browser = await Browser.open()
  requests = await browser.watchRequests()
  const host = new URL(server.address).host
  const ours = new Set<string>()
  browser.onEvent('Network.webSocketCreated', ({ requestId, url }) => {
    if (new URL(url).host === host) ours.add(requestId)
  })
  browser.onEvent('Network.webSocketFrameSent', ({ requestId, response }) => {
    if (ours.has(requestId)) sent.push(response.payloadData)
  })
})
after(async () => {
  try {
    await browser?.close()
  } finally {
    try {
      if (preview && preview.exitCode === null && preview.signalCode === null) {
        const gone = once(preview, 'exit')
        preview.kill('SIGTERM')
        await gone
      }
      await server?.stop()
    } finally {
      if (folder) rmSync(folder, { recursive: true, force: true })
    }
  }
})

// Each check fails on an uncaught exception, or a console error or warning, from the page while it
// ran (see Browser.problems).
let problemsBefore = 0
beforeEach(() => {
  problemsBefore = browser.problems.length
})
afterEach(() => {
  assert.deepEqual(browser.problems.slice(problemsBefore), [], 'the page reported problems')
})

const GENERAL = 'anime:154587:all'
const SCENE = `document.querySelector('dialog.ab-card[open] .ab-chat-scene')`
const LIST = `document.querySelector('.ab-chat-list:not(.ab-chat-skeleton)')`
// The room's messages as the page shows them: each panel's words, in order.
const BODIES = `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].map((text) => text.textContent)`

/** The open card's button whose words are `name`, pressed with the keyboard. */
async function press(name: string, within = 'dialog.ab-card[open]') {
  const found = await browser.evaluate<boolean>(`(() => {
    const named = (button) => {
      const copy = button.cloneNode(true)
      copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
      return button.getAttribute('aria-label') ?? copy.textContent.trim()
    }
    const button = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((button) => named(button) === ${JSON.stringify(name)})
    button?.focus()
    return Boolean(button)
  })()`)
  assert.ok(found, `no ${name} button`)
  await browser.press('Enter')
}

test('the built site loads the chat’s file and its stylesheet only as Chat about it is pressed, shows a room’s history in its own scroller and a message as it is posted, and signs no one in', async () => {
  // The chat's file and its stylesheet, as the build named them: one of each.
  const chat = files.filter((file) => /^assets\/chat-[\w-]{8}\.js$/.test(file))
  const sheet = files.filter((file) => /^assets\/chat-[\w-]{8}\.css$/.test(file))
  assert.equal(chat.length, 1, `the build has ${chat.length} chat files: ${files.join(', ')}`)
  assert.equal(
    sheet.length,
    1,
    `the build has ${sheet.length} chat stylesheets: ${files.join(', ')}`,
  )
  const asked = (file: string) => requests.filter(({ url }) => url === `${site}/${file}`).length
  const toChat = () => requests.filter(({ url }) => url.startsWith(`${server.address}/`)).length

  await browser.load({ width: 1440, height: 900, reduceMotion: true, url: `${site}/anime/154587` })
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000),
    'no card at /anime/154587',
  )
  assert.deepEqual(
    { chat: asked(chat[0]), sheet: asked(sheet[0]), chatServer: toChat() },
    { chat: 0, sheet: 0, chatServer: 0 },
    'the page asked for chat before Chat about it',
  )

  await press('Chat about it')
  assert.ok(await browser.waitFor(SCENE, 10_000), 'Chat about it opened no scene')
  assert.deepEqual(
    { chat: asked(chat[0]), sheet: asked(sheet[0]) },
    { chat: 1, sheet: 1 },
    'Chat about it didn’t load the chat’s file and its stylesheet, once each',
  )

  // General, from the long-series picker: its newest 50 messages, from the chat server the build
  // was given, in a list that scrolls on its own, as the chat's stylesheet makes it.
  await press('General', '.ab-chat-picker')
  assert.ok(
    await browser.waitFor(
      `document.querySelector('.ab-chat-scene[data-room="${GENERAL}"] .ab-chat-room[data-live]') && ${LIST}`,
      10_000,
    ),
    'General never showed its history and went live',
  )
  const newest = Array.from({ length: 50 }, (_, i) => `Built ${i + 11}`)
  assert.deepEqual(await browser.evaluate<string[]>(BODIES), newest)
  const scroller = await browser.evaluate<{ overflow: string; scrolls: boolean; fits: boolean }>(
    `({
      overflow: getComputedStyle(${LIST}).overflowY,
      scrolls: ${LIST}.scrollHeight > ${LIST}.clientHeight + 100,
      fits: ${LIST}.getBoundingClientRect().bottom <= innerHeight,
    })`,
  )
  assert.deepEqual(
    scroller,
    { overflow: 'auto', scrolls: true, fits: true },
    'the room’s list isn’t its own scroller',
  )

  // A message posted while the reader watches, live over the socket, once.
  await server.seed(GENERAL, 'aki', 'Posted to the built site.')
  assert.ok(
    await browser.waitFor(`${BODIES}.includes('Posted to the built site.')`, 5000),
    'the posted message never showed',
  )
  assert.equal(
    await browser.evaluate<number>(
      `${BODIES}.filter((text) => text === 'Posted to the built site.').length`,
    ),
    1,
  )

  // No dev sign-in: the socket connected with no token (Socket.IO's connect packet, 40, carries the
  // auth it sent), and nothing the build holds has the dev entry's dev:<name> or the dev switch.
  const connects = sent.filter((frame) => frame.startsWith('40'))
  assert.ok(connects.length > 0, 'the page sent the chat server no connect packet')
  assert.deepEqual(
    connects.filter((frame) => frame !== '40{}'),
    [],
    'the page connected with a token',
  )
  const out = join(folder, 'site')
  const marked = files.filter((file) => {
    if (!/\.(js|css|html)$/.test(file)) return false
    const text = readFileSync(join(out, file), 'utf8')
    return /dev:[A-Za-z0-9_]/.test(text) || text.includes('anibeam:chat:dev')
  })
  assert.deepEqual(marked, [], 'these built files hold a dev sign-in or the dev switch')
})

test('the built site loads the sign-in’s file, Firebase in it, only as Sign in to post opens its sheet, which is ready with no request to Google or Firebase, and has no dev sign-in', async () => {
  // The sign-in's file, as the build named it, one, and no stylesheet of its own.
  const signIn = files.filter((file) => /^assets\/firebase-[\w-]{8}\.js$/.test(file))
  assert.equal(
    signIn.length,
    1,
    `the build has ${signIn.length} sign-in files: ${files.join(', ')}`,
  )
  assert.deepEqual(
    files.filter((file) => /^assets\/firebase-.*\.css$/.test(file)),
    [],
    'the sign-in has a stylesheet of its own',
  )
  const from = requests.length
  const asked = () => requests.slice(from).filter(({ url }) => url === `${site}/${signIn[0]}`)
  // Anywhere but this computer: Google's, Firebase's, and the stand-in's own sign-in page.
  const away = () =>
    requests
      .slice(from)
      .filter(({ url }) => !['127.0.0.1', 's4.anilist.co'].includes(new URL(url).hostname))

  await browser.forget()
  await browser.load({ width: 1440, height: 900, reduceMotion: true, url: `${site}/anime/154587` })
  assert.ok(
    await browser.waitFor(`document.querySelector('dialog.ab-card.is-landed')`, 10_000),
    'no card at /anime/154587',
  )
  await press('Chat about it')
  assert.ok(await browser.waitFor(`${SCENE}?.querySelector('.ab-chat-picker')`, 10_000))
  await press('General', '.ab-chat-picker')
  assert.ok(
    await browser.waitFor(`document.querySelector('.ab-chat-sign-in')`, 10_000),
    'no Sign in to post',
  )
  assert.deepEqual(asked(), [], 'the sign-in’s file loaded before Sign in to post')

  await press('Sign in to post')
  const sheet = `document.querySelector('dialog.ab-chat-signin')`
  const button = `[...${sheet}?.querySelectorAll('button') ?? []].find((button) => button.textContent === 'Continue with Google')`
  assert.ok(
    await browser.waitFor(`${button} && !${button}.hasAttribute('aria-disabled')`, 10_000),
    'Firebase never got ready',
  )
  assert.deepEqual(
    await browser.evaluate(`({
      modal: ${sheet}.matches(':modal'),
      line: ${sheet}.querySelector('[role="status"]').textContent,
      fields: ${sheet}.querySelectorAll('input').length,
      dev: ${sheet}.textContent.includes('Dev sign-in'),
    })`),
    { modal: true, line: '', fields: 0, dev: false },
    'the sheet should be ready for Google alone',
  )
  assert.equal(asked().length, 1, 'Sign in to post didn’t load the sign-in’s file, once')
  assert.deepEqual(away(), [], 'the page asked somewhere other than this computer')
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!${sheet}`, 5000), 'Esc didn’t close the sheet')
})

test('the built site loads zero sync, socket, or Firebase JS for signed-out guests on / and /list, loads sync CSS only on /list with 0 CLS, and opens Google-only SyncDialog', async () => {
  const outDir = join(folder, 'site')
  const syncJs = files.filter((file) => /^assets\/sync-[\w-]{8}\.js$/.test(file))
  const syncCss = files.filter((file) => /^assets\/sync-[\w-]{8}\.css$/.test(file))
  const signIn = files.filter((file) => /^assets\/firebase-[\w-]{8}\.js$/.test(file))
  // Identify the shared socket.io-client chunk by content rather than an incidental chunk prefix.
  const socketJs = files.filter(
    (file) =>
      file.startsWith('assets/') &&
      file.endsWith('.js') &&
      !syncJs.includes(file) &&
      !signIn.includes(file) &&
      readFileSync(join(outDir, file), 'utf8').includes('socket.io'),
  )
  assert.equal(syncJs.length, 1, `expected 1 sync JS chunk: ${files.join(', ')}`)
  assert.equal(syncCss.length, 1, `expected 1 sync CSS asset: ${files.join(', ')}`)
  assert.equal(signIn.length, 1, `expected 1 firebase JS chunk: ${files.join(', ')}`)
  assert.equal(socketJs.length, 1, `expected 1 shared socket JS chunk: ${files.join(', ')}`)

  await browser.watchLayoutShifts()
  await browser.load({ width: 1440, height: 900, reduceMotion: true, url: `${site}/` })
  await browser.evaluate(`localStorage.clear(); true`)
  const from = requests.length
  const asked = (file: string) =>
    requests.slice(from).filter(({ url }) => url === `${site}/${file}`).length
  const toServer = () =>
    requests.slice(from).filter(({ url }) => url.startsWith(`${server.address}/`)).length
  const away = () =>
    requests
      .slice(from)
      .filter(
        ({ url }) =>
          !['127.0.0.1', 's4.anilist.co', 'graphql.anilist.co'].includes(new URL(url).hostname),
      )

  await browser.load({ width: 1440, height: 900, reduceMotion: true, url: `${site}/` })
  assert.ok(await browser.waitFor(`document.getElementById('ab-trending')`, 10_000))
  await new Promise((r) => setTimeout(r, 300))
  assert.deepEqual(
    {
      syncJs: asked(syncJs[0]),
      syncCss: asked(syncCss[0]),
      socketJs: asked(socketJs[0]),
      signIn: asked(signIn[0]),
      server: toServer(),
      away: away(),
    },
    { syncJs: 0, syncCss: 0, socketJs: 0, signIn: 0, server: 0, away: [] },
    'guest visit to / loaded sync, socket, or Firebase assets',
  )

  // Visit /list as a signed-out guest: sync.css loads for Option A styling with 0 CLS,
  // but ZERO sync JS, socket JS, Firebase JS, or network requests to server/Google occur.
  await browser.load({ width: 1440, height: 900, reduceMotion: true, url: `${site}/list` })
  assert.ok(await browser.waitFor(`document.querySelector('.ab-sync-bar')`, 10_000))
  await new Promise((r) => setTimeout(r, 300))
  assert.equal((await browser.layoutShift()).value, 0, 'production /list had non-zero CLS')
  assert.deepEqual(
    {
      syncJs: asked(syncJs[0]),
      syncCss: asked(syncCss[0]),
      socketJs: asked(socketJs[0]),
      signIn: asked(signIn[0]),
      server: toServer(),
      away: away(),
    },
    { syncJs: 0, syncCss: 1, socketJs: 0, signIn: 0, server: 0, away: [] },
    'guest visit to /list must only load sync CSS, never sync/socket/Firebase JS',
  )

  // Pressing "Sync with Google" loads sync + Firebase lazily and opens Google-only SyncDialog
  // with ZERO requests to the sync server or external hosts before clicking Continue.
  await browser.evaluate(`(() => {
    const btn = [...document.querySelectorAll('.ab-sync-bar button')].find((b) => b.textContent.trim() === 'Sync with Google')
    btn?.focus()
    btn?.click()
    return Boolean(btn)
  })()`)
  const dlg = `document.querySelector('dialog.ab-sync-dialog[open]')`
  const btn = `[...${dlg}?.querySelectorAll('button') ?? []].find((b) => b.textContent.trim() === 'Continue with Google')`
  assert.ok(
    await browser.waitFor(`${btn} && !${btn}.hasAttribute('aria-disabled')`, 10_000),
    'production SyncDialog never became ready',
  )
  assert.deepEqual(
    await browser.evaluate(`({
      modal: ${dlg}.matches(':modal'),
      fields: ${dlg}.querySelectorAll('input').length,
      dev: ${dlg}.textContent.includes('Dev sign-in'),
    })`),
    { modal: true, fields: 0, dev: false },
    'production SyncDialog must show Google sign-in only (zero dev inputs)',
  )
  assert.equal(asked(syncJs[0]), 1)
  assert.equal(asked(signIn[0]), 1)
  assert.equal(toServer(), 0, 'opening SyncDialog must not contact sync server before sign-in')
  assert.deepEqual(away(), [], 'production SyncDialog contacted an external host before click')
  await browser.press('Escape')
  assert.ok(await browser.waitFor(`!${dlg}`, 5000), 'Esc did not close SyncDialog')
})

// Last: the file's chat server refused nothing for its limits, so that a limit hit by chance names
// itself here (fixed choice 26).
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
