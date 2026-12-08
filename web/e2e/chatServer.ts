// The chat checks' own chat server (the Phase 7 plan's fixed choice 26): the dev entry, npm run
// demo:chat (server/src/dev/demo.ts), started by each chat check file for itself, with a throwaway
// Postgres of its own, on a free port, so that the files run at once never share one, and a copy of
// the repo checked beside this one never meets this one's. Web never imports the server's code
// (fixed choice 23), so it runs as a process of its own, from its file. It allows BASE_URL's pages,
// whatever port serves them, and the page finds it through chat's dev switch (see lib/chat.ts),
// which use() sets in every page the browser loads. Its routes under /demo/test/ seed what a check
// needs and say what it refused (server/src/dev/test-routes.ts). A server that never answers fails
// the file, naming its port: a check never skips for it.
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { BASE_URL, type Browser } from './browser.ts'

/** Chat's dev switch in the page's localStorage: an address, or off (see lib/chat.ts). */
export const DEV_SWITCH = 'anibeam:chat:dev'

// The dev entry's file, and the server's folder, which npm run demo:chat runs it from.
const DEMO = fileURLToPath(new URL('../../server/src/dev/demo.ts', import.meta.url))
const SERVER = fileURLToPath(new URL('../../server/', import.meta.url))

// How long it may take to start: its Postgres starts first, which takes about 2 s here.
const START_MS = 60_000

/** A message as the chat server sends it. */
export type ChatMessage = {
  id: number
  roomKey: string
  handle: string
  body: string
  spoiler: boolean
  createdAt: string
}

/** A port no one is listening on, as the system hands one out for the asking. */
export async function freePort() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address() as AddressInfo
  probe.close()
  await once(probe, 'close')
  return port
}

export class ChatServer {
  #child: ChildProcess
  #output: () => string
  /** Its address, as the page calls it: http://127.0.0.1:<port>, with no slash at its end. */
  readonly address: string

  private constructor(child: ChildProcess, output: () => string, address: string) {
    this.#child = child
    this.#output = output
    this.address = address
  }

  /**
   * Starts the dev entry on a free port, or on `env`'s PORT, with its own Postgres (never a
   * DATABASE_URL from this process), allowing the pages of BASE_URL's origin, or `env`'s
   * DEMO_WEB_ORIGIN, and `env`'s settings besides, such as DEMO_MAX_CONNECTIONS. Resolves once its
   * /health answers; throws, naming the port and what it printed, if it exits first (as with its
   * port taken since it was picked), or if nothing answers there within a minute.
   */
  static async start(env: Record<string, string> = {}) {
    const port = env.PORT ? Number(env.PORT) : await freePort()
    const address = `http://127.0.0.1:${port}`
    const settings: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: String(port),
      DEMO_WEB_ORIGIN: new URL(BASE_URL).origin,
      ...env,
    }
    // Its own Postgres, a development run, never the test runner's own context, and the dev
    // sign-in, never real Google sign-ins (DEMO_FIREBASE_PROJECT_ID), unless `env` asks.
    if (!env.DEMO_FIREBASE_PROJECT_ID) delete settings.DEMO_FIREBASE_PROJECT_ID
    delete settings.DATABASE_URL
    delete settings.NODE_ENV
    delete settings.NODE_TEST_CONTEXT
    const child = spawn(process.execPath, [DEMO], {
      cwd: SERVER,
      env: settings,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    // The last of what it printed, for a failure to show.
    let output = ''
    const keep = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-4000))
    child.stdout?.on('data', keep)
    child.stderr?.on('data', keep)
    const server = new ChatServer(child, () => output, address)
    const exited = once(child, 'exit').then(([code, signal]) => {
      throw new Error(
        `The chat checks' server at ${address} (server/src/dev/demo.ts) stopped (${signal ?? `exit ${code}`}) before it answered. It printed:\n${output}`,
      )
    })
    try {
      await Promise.race([
        exited,
        // It says so once it listens; then its /health must answer.
        new Promise<void>((resolve) =>
          child.stdout?.on('data', () => {
            if (output.includes(`Server listening at ${address}`)) resolve()
          }),
        ),
        new Promise<never>((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  `Nothing answered at ${address} within ${START_MS / 1000} s, where the chat checks' server (server/src/dev/demo.ts) was to listen. It printed:\n${output}`,
                ),
              ),
            START_MS,
          ).unref(),
        ),
      ])
      const health = await fetch(`${address}/health`).then(
        (answer) => answer.json(),
        (error: Error) => ({ error: error.message }),
      )
      if (JSON.stringify(health) !== '{"ok":true}')
        throw new Error(
          `The chat checks' server at ${address} answered /health with ${JSON.stringify(health)}, not {"ok":true}. It printed:\n${output}`,
        )
    } catch (error) {
      await server.stop()
      throw error
    } finally {
      exited.catch(() => {})
    }
    return server
  }

  /**
   * Points `browser`'s pages at this server: every page it loads from now on finds this address in
   * chat's dev switch as it starts, before the app reads it, unless a check has set the switch
   * itself, as to off. So a page loaded after Browser.forget() has it too.
   */
  use(browser: Browser) {
    const origin = new URL(BASE_URL).origin
    return browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (location.origin === ${JSON.stringify(origin)}) try { if (localStorage.getItem(${JSON.stringify(DEV_SWITCH)}) === null) localStorage.setItem(${JSON.stringify(DEV_SWITCH)}, ${JSON.stringify(this.address)}) } catch {}`,
    })
  }

  /**
   * Saves a message in `roomKey` from `handle` (made if no one has it), as if posted in another
   * tab, and sends it to the room's sockets; returns it as the server sends it.
   */
  async seed(roomKey: string, handle: string, body: string, spoiler = false) {
    const answer = await fetch(`${this.address}/demo/test/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomKey, handle, body, spoiler }),
    })
    if (answer.status !== 201)
      throw new Error(`Seeding ${roomKey} answered ${answer.status}: ${await answer.text()}`)
    return ((await answer.json()) as { message: ChatMessage }).message
  }

  /** Bans the user with `handle`, as the README's psql line does; returns how many it banned. */
  async ban(handle: string) {
    const answer = await fetch(`${this.address}/demo/test/ban`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ handle }),
    })
    if (!answer.ok) throw new Error(`Banning ${handle} answered ${answer.status}`)
    return ((await answer.json()) as { banned: number }).banned
  }

  /**
   * Drops every socket open to it, as the server ends one (`server`: io server disconnect) or as
   * a network or a deploy does beneath it (`transport`: transport close); returns how many.
   */
  async drop(how: 'server' | 'transport') {
    const answer = await fetch(`${this.address}/demo/test/drop?how=${how}`, { method: 'POST' })
    if (!answer.ok) throw new Error(`Dropping sockets answered ${answer.status}`)
    return ((await answer.json()) as { dropped: number }).dropped
  }

  /**
   * Opens a connection of its own to it, over polling, from a page of BASE_URL's origin as far as
   * it can tell, which asks for no socket: so it counts against the connections it allows each
   * address (DEMO_MAX_CONNECTIONS) until let go, and is never refused itself. Returns what lets
   * it go, once, however often called: Engine.IO's close packet, after which the server closes it
   * at once.
   */
  async hold() {
    const origin = new URL(BASE_URL).origin
    const at = `${this.address}/socket.io/?EIO=4&transport=polling`
    const opened = await fetch(at, { headers: { origin } })
    const text = await opened.text()
    if (!opened.ok)
      throw new Error(`Opening a connection to hold answered ${opened.status}: ${text}`)
    // Engine.IO's open packet: 0, then { sid, ... }.
    const { sid } = JSON.parse(text.slice(1)) as { sid: string }
    let gone = false
    return async () => {
      if (gone) return
      gone = true
      const closed = await fetch(`${at}&sid=${sid}`, {
        method: 'POST',
        headers: { origin, 'content-type': 'text/plain;charset=UTF-8' },
        body: '1',
      })
      if (!closed.ok) throw new Error(`Letting the held connection go answered ${closed.status}`)
    }
  }

  /** What it has refused for its limits since it started: connections, and REST requests. */
  async counts() {
    const answer = await fetch(`${this.address}/demo/test/counts`)
    return (await answer.json()) as { refusedConnections: number; refusedRequests: number }
  }

  /** Stops it (SIGTERM), which deletes its Postgres, and waits until it has gone. */
  async stop() {
    const child = this.#child
    if (child.exitCode !== null || child.signalCode !== null) return
    const gone = once(child, 'exit')
    child.kill('SIGTERM')
    await gone
  }

  /** The last of what it printed, for a check's message. */
  get output() {
    return this.#output()
  }
}
