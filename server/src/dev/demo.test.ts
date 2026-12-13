import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { testDatabase, type TestDatabase } from '../testing/database.ts'
import type { ChatMessage } from '../sockets/messages.ts'
import { ask, client, connected, next, onFreePort, within } from '../testing/sockets.ts'
import { CSP } from './page.ts'

/** The page DEMO_WEB_ORIGIN allows unless set: the web dev server's. */
const WEB = 'http://localhost:5173'

let db: TestDatabase
before(async () => {
  // An empty database, as a new DATABASE_URL's starts: the dev entry makes the tables.
  db = await testDatabase({ template: 'template0' })
})
after(() => db?.close())

/**
 * Runs the dev entry with `env` added, collecting what it prints: its file, or with `npm`, npm
 * run demo:chat in a process group of its own, as a terminal runs it, so that a signal sent to
 * the group reaches npm and the entry both, as Ctrl-C does.
 */
function demo(t: TestContext, env: Record<string, string>, { npm = false } = {}) {
  const child = npm
    ? spawn('npm', ['run', '--silent', 'demo:chat'], {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        env: { ...process.env, PORT: '0', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      })
    : spawn(process.execPath, [fileURLToPath(new URL('demo.ts', import.meta.url))], {
        env: { ...process.env, PORT: '0', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
  /** Sends `signal` to the entry, and with npm to its whole group. */
  const signal = (name: NodeJS.Signals) => process.kill(npm ? -child.pid! : child.pid!, name)
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (output += chunk))
  const exited = once(child, 'exit')
  // SIGTERM, not SIGKILL, so that a dev entry still running stops its Postgres.
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    signal('SIGTERM')
    await exited
  })
  const listening = new Promise<string>((resolve, reject) => {
    child.stdout.on('data', () => {
      const found = /Server listening at (http:\/\/[^"\s]+)/.exec(output)
      if (found) resolve(found[1])
    })
    void exited.then(() => reject(new Error(`the dev entry exited before it listened:\n${output}`)))
  })
  // Seen only by a test that awaits it.
  listening.catch(() => {})
  return { pid: child.pid!, signal, exited, listening, output: () => output }
}

test('the dev entry refuses to start with NODE_ENV=production', async (t) => {
  const { exited, output } = demo(t, { NODE_ENV: 'production', DATABASE_URL: db.url })
  const [code] = await exited
  assert.equal(code, 1, output())
  assert.match(output(), /refuses to start with NODE_ENV=production/)
  assert.doesNotMatch(output(), /Server listening/)
})

test('with DATABASE_URL, the dev entry makes its tables and listens on 127.0.0.1 only', async (t) => {
  const { signal: send, exited, listening, output } = demo(t, { DATABASE_URL: db.url })
  const address = await listening
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.deepEqual(await (await fetch(`${address}/health`)).json(), { ok: true })
  const history = await fetch(`${address}/rooms/anime:154587:ep:5/messages`)
  assert.deepEqual(await history.json(), { messages: [], nextBefore: null })
  // This computer's other addresses, such as its Wi-Fi one, reach nothing on that port.
  const { port } = new URL(address)
  const others = Object.values(networkInterfaces())
    .flatMap((nets) => nets ?? [])
    .filter((net) => !net.internal && net.family === 'IPv4')
  for (const { address: other } of others) {
    const [err] = (await once(connect(Number(port), other), 'error')) as [NodeJS.ErrnoException]
    assert.equal(err.code, 'ECONNREFUSED', other)
  }
  send('SIGTERM')
  const [code, signal] = await exited
  assert.deepEqual({ code, signal }, { code: 0, signal: null }, output())
})

test('without DATABASE_URL, it starts a throwaway Postgres, and Ctrl-C deletes it', async (t) => {
  // TMPDIR is where the cluster's folder goes, so this sees only the dev entry's own.
  const parent = mkdtempSync(path.join(tmpdir(), 'anibeam-demo-test-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const {
    pid,
    signal: send,
    exited,
    listening,
    output,
  } = demo(t, { DATABASE_URL: '', TMPDIR: parent }, { npm: true })
  const address = await listening
  // npm keeps a cache of its own there too.
  const clusters = () => readdirSync(parent).filter((name) => name.startsWith('anibeam-pg-'))
  assert.equal(clusters().length, 1)
  const history = await fetch(`${address}/rooms/anime:1:all/messages`)
  assert.equal(history.status, 200, output())
  // Ctrl-C: the entry gets SIGINT from the terminal, and again from npm passing it on. Under bash
  // (/bin/sh on macOS), sh waits for the entry and exits 0; under dash (/bin/sh on Ubuntu), sh
  // exits on SIGINT and npm re-raises SIGINT on itself while the entry finishes stopping Postgres.
  send('SIGINT')
  const [code, signal] = await exited
  if (process.platform === 'linux' && code === null && signal === 'SIGINT') {
    for (let i = 0; i < 100; i++) {
      try {
        process.kill(-pid, 0)
      } catch {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  } else {
    assert.deepEqual({ code, signal }, { code: 0, signal: null }, output())
  }
  assert.deepEqual(clusters(), [], 'the throwaway Postgres is deleted')
})

test('closing the terminal (SIGHUP) stops it too, and deletes the throwaway Postgres', async (t) => {
  const parent = mkdtempSync(path.join(tmpdir(), 'anibeam-demo-test-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { signal: send, exited, listening, output } = demo(t, { DATABASE_URL: '', TMPDIR: parent })
  await listening
  const clusters = () => readdirSync(parent).filter((name) => name.startsWith('anibeam-pg-'))
  assert.equal(clusters().length, 1)
  // A terminal sends SIGHUP to what runs in it as it closes. Postgres, which pg_ctl started apart
  // from the terminal, gets none, so only the entry can stop it.
  send('SIGHUP')
  const [code, signal] = await exited
  assert.deepEqual({ code, signal }, { code: 0, signal: null }, output())
  assert.deepEqual(clusters(), [], 'the throwaway Postgres is deleted')
})

test("the dev entry serves the demo page, whose origin opens sockets, and Socket.IO's browser file", async (t) => {
  const {
    port,
    started: { address, output },
  } = await onFreePort(async (port) => {
    const { listening, output } = demo(t, { DATABASE_URL: db.url, PORT: String(port) })
    return { address: await listening, output }
  })
  for (const path of ['/demo', '/demo/demo.js']) {
    const page = await fetch(`${address}${path}`)
    assert.equal(page.status, 200, output())
    assert.equal(page.headers.get('content-security-policy'), CSP, path)
  }
  const file = await fetch(`${address}/socket.io/socket.io.min.js`)
  assert.equal(file.status, 200, output())
  assert.match(file.headers.get('content-type') ?? '', /javascript/)
  // Its own pages, and the web dev server's, DEMO_WEB_ORIGIN's unless that is set.
  for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`, WEB])
    await within(connected(client(t, address, { origin })), origin)
  // Any other page is refused.
  for (const origin of [
    'http://127.0.0.1:5173',
    'https://evil.example',
    `http://127.0.0.1:${port + 1}`,
  ])
    await assert.rejects(within(connected(client(t, address, { origin })), origin), origin)
})

/** Asks the dev entry at `address` to do `what`, a route under /demo/test/, with `body` as JSON. */
async function testRoute(address: string, what: string, body?: unknown) {
  const response = await fetch(`${address}/demo/test/${what}`, {
    method: body === undefined && what === 'counts' ? 'GET' : 'POST',
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

test('with DEMO_WEB_ORIGIN set, its preflight and sockets are allowed, and the default no longer is', async (t) => {
  const page = 'http://127.0.0.1:5600'
  const { listening } = demo(t, { DATABASE_URL: db.url, DEMO_WEB_ORIGIN: page })
  const address = await listening
  const preflight = (origin: string) =>
    fetch(`${address}/me/handle`, {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, content-type',
      },
    })
  const allowed = await preflight(page)
  assert.equal(allowed.status, 204)
  assert.equal(allowed.headers.get('access-control-allow-origin'), page)
  assert.equal((await preflight(WEB)).headers.get('access-control-allow-origin'), null)
  await within(connected(client(t, address, { origin: page })), page)
  await assert.rejects(within(connected(client(t, address, { origin: WEB })), WEB))
})

test('an https:// DEMO_WEB_ORIGIN, or any bad setting, stops the start before its Postgres, naming each', async (t) => {
  // TMPDIR is where a throwaway Postgres's folder would go, so this sees whether one started.
  const parent = mkdtempSync(path.join(tmpdir(), 'anibeam-demo-test-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { exited, output } = demo(t, {
    DATABASE_URL: '',
    TMPDIR: parent,
    DEMO_WEB_ORIGIN: 'https://localhost:5173',
    DEMO_MAX_CONNECTIONS: '1001',
    DEMO_TRANSPORTS: 'websocket',
  })
  const [code] = await exited
  assert.equal(code, 1, output())
  assert.match(output(), /^- DEMO_WEB_ORIGIN has "https:\/\/localhost:5173", which isn't a page/m)
  assert.match(output(), /^- DEMO_MAX_CONNECTIONS has "1001"/m)
  assert.match(output(), /^- DEMO_TRANSPORTS has "websocket"/m)
  assert.doesNotMatch(output(), /Server listening/)
  assert.deepEqual(readdirSync(parent), [], 'no throwaway Postgres was started')
})

test('a seeded message is saved, and reaches a client joined to its room at once', async (t) => {
  const { listening, output } = demo(t, { DATABASE_URL: db.url })
  const address = await listening
  const room = 'anime:154587:ep:7'
  const reader = client(t, address, { origin: WEB })
  await within(connected(reader), 'the reader')
  assert.deepEqual(await ask(reader, 'join', { roomKey: room }), { ok: true })
  const arrived = next<ChatMessage>(reader, 'message:new')
  const seeded = await testRoute(address, 'messages', {
    roomKey: room,
    handle: 'seeded',
    body: 'Episode 7 was beautiful',
    spoiler: true,
  })
  assert.equal(seeded.status, 201, output())
  const message = seeded.body.message as ChatMessage
  assert.deepEqual(
    { ...message, id: 0, createdAt: '' },
    {
      id: 0,
      roomKey: room,
      handle: 'seeded',
      body: 'Episode 7 was beautiful',
      spoiler: true,
      createdAt: '',
    },
  )
  assert.deepEqual(await arrived, message)
  const history = await (await fetch(`${address}/rooms/${room}/messages`)).json()
  assert.deepEqual(history, { messages: [message], nextBefore: null })
  // Its body follows the rules a sent one does, and a handle is a handle.
  for (const bad of [
    { roomKey: room, handle: 'seeded', body: '   ' },
    { roomKey: 'anime:x', handle: 'seeded', body: 'hi' },
    { roomKey: room, handle: 'a', body: 'hi' },
    { roomKey: room, body: 'hi' },
  ])
    assert.deepEqual(await testRoute(address, 'messages', bad), {
      status: 400,
      body: { error: 'invalid' },
    })
})

test("a ban by handle counts from the user's next send", async (t) => {
  const { listening } = demo(t, { DATABASE_URL: db.url })
  const address = await listening
  const room = 'anime:154587:ep:8'
  const handle = await fetch(`${address}/me/handle`, {
    method: 'POST',
    headers: { authorization: 'Bearer dev:kiri', 'content-type': 'application/json' },
    body: JSON.stringify({ handle: 'kiri' }),
  })
  assert.equal(handle.status, 201)
  const kiri = client(t, address, { origin: WEB, auth: { token: 'dev:kiri' } })
  await within(connected(kiri), 'kiri')
  assert.deepEqual(await ask(kiri, 'join', { roomKey: room }), { ok: true })
  const send = () => ask(kiri, 'message:send', { roomKey: room, body: 'hello', spoiler: false })
  assert.equal(((await send()) as { ok?: boolean }).ok, true)
  assert.deepEqual(await testRoute(address, 'ban', { handle: 'KIRI' }), {
    status: 200,
    body: { banned: 1 },
  })
  assert.deepEqual(await send(), { error: 'banned' })
  assert.deepEqual(await testRoute(address, 'ban', { handle: 'nobody' }), {
    status: 200,
    body: { banned: 0 },
  })
})

test('dropping every socket: how=server ends them (io server disconnect), how=transport closes their connections (transport close)', async (t) => {
  const { listening } = demo(t, { DATABASE_URL: db.url })
  const address = await listening
  for (const [how, reason] of [
    ['server', 'io server disconnect'],
    ['transport', 'transport close'],
  ]) {
    // One over each transport.
    const sockets = [
      client(t, address, { origin: WEB }),
      client(t, address, { origin: WEB, transports: ['polling'] }),
    ]
    await within(Promise.all(sockets.map(connected)), 'both sockets')
    const gone = sockets.map((socket) => next<string>(socket, 'disconnect'))
    assert.deepEqual(await testRoute(address, `drop?how=${how}`, {}), {
      status: 200,
      body: { dropped: 2 },
    })
    assert.deepEqual(await Promise.all(gone), [reason, reason], how)
  }
  assert.deepEqual((await testRoute(address, 'drop?how=later', {})).status, 400)
})

test('DEMO_MAX_CONNECTIONS=2 refuses the 3rd connection, and the counts route says so', async (t) => {
  const { listening } = demo(t, { DATABASE_URL: db.url, DEMO_MAX_CONNECTIONS: '2' })
  const address = await listening
  assert.deepEqual(await testRoute(address, 'counts'), {
    status: 200,
    body: { refusedConnections: 0, refusedRequests: 0 },
  })
  for (let i = 1; i <= 2; i++)
    await within(connected(client(t, address, { origin: WEB })), `connection ${i}`)
  await assert.rejects(within(connected(client(t, address, { origin: WEB })), 'the 3rd'), {
    message: 'too-many-connections',
  })
  assert.deepEqual(await testRoute(address, 'counts'), {
    status: 200,
    body: { refusedConnections: 1, refusedRequests: 0 },
  })
})

test('DEMO_TRANSPORTS=polling refuses WebSockets: no upgrade is offered, and a WebSocket is refused', async (t) => {
  /** The upgrades a new polling connection is offered, as Engine.IO's first answer lists them. */
  const upgrades = async (address: string) => {
    const response = await fetch(`${address}/socket.io/?EIO=4&transport=polling`, {
      headers: { origin: WEB },
    })
    const text = await response.text()
    return (JSON.parse(text.slice(1)) as { upgrades: string[] }).upgrades
  }
  const both = demo(t, { DATABASE_URL: db.url })
  assert.deepEqual(await upgrades(await both.listening), ['websocket'])
  const { listening } = demo(t, { DATABASE_URL: db.url, DEMO_TRANSPORTS: 'polling' })
  const address = await listening
  assert.deepEqual(await upgrades(address), [])
  await within(connected(client(t, address, { origin: WEB, transports: ['polling'] })), 'polling')
  await assert.rejects(within(connected(client(t, address, { origin: WEB })), 'a WebSocket'), {
    message: 'websocket error',
  })
})
