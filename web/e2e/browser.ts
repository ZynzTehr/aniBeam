// Drives a headless Chrome over the DevTools protocol for the browser checks in this folder.
// No dependency: Node's built-in fetch and WebSocket talk to the browser.
//
//   CHROME_BIN  path to Chrome or chrome-headless-shell (required)
//   BASE_URL    the running app (default http://localhost:5173/, from `npm run dev`)
//   ANILIST     recorded (the default), live or off: where AniList's answers come from
//
// AniList's API allows 30 requests a minute per IP address, and a run of every check would send
// it about 30, 22 of them in its first minute. So by default a run sends it 2, from the checks in
// live.e2e.ts that watch its API: every other browser answers the page from recordings of
// AniList's answers, in anilist/ (see Browser.open and recordings.ts). Covers still load from
// AniList's image server, so the checks still need the internet. To go live, a check opens its
// browser with { aniList: 'live' }, as live.e2e.ts does, or ANILIST=live does that for every
// browser whose check doesn't choose: run that on its own, while nothing else on this machine
// uses AniList. ANILIST=off allows no live browser, so a run sends AniList's API nothing at all.
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { after, afterEach } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { QUERIES, searchQuery } from '../src/features/anime/queries.ts'

export const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5173/'

type Message = {
  id?: number
  method?: string
  params?: any
  result?: any
  error?: { message: string }
}

/** One AniList answer as rewriteAniList sees it: the request's GraphQL and what came back. */
export type Answer = {
  request: { query: string; variables: Record<string, unknown> }
  status: number
  body: any
}
/**
 * A rewrite's answer: its status, its body, and any `headers` to send in place of the answer's own
 * of the same name (in any case) or beside them, such as a 429's X-RateLimit-Reset.
 */
type Rewritten = { status: number; body: unknown; headers?: Record<string, string> }
type Rewrite = (answer: Answer) => Rewritten | null

/** `headers` with each of `extra` in place of one of the same name, or added. */
const withHeaders = (
  headers: { name: string; value: string }[],
  extra: Record<string, string> = {},
) => [
  ...headers.filter(
    ({ name }) => !Object.keys(extra).some((key) => key.toLowerCase() === name.toLowerCase()),
  ),
  ...Object.entries(extra).map(([name, value]) => ({ name, value })),
]

/** Where a browser's AniList answers come from: AniList itself, or recordings (see open). */
export type AniListMode = 'live' | 'recorded'
/** An answer AniList gave, kept to answer the same request again. */
export type Recording = Answer

/**
 * Where a browser's AniList answers come from: what its check asks for, or else what ANILIST
 * says, or else the recordings. Throws for any ANILIST but recorded, live and off, and for a live
 * browser while ANILIST is off: off allows none, so that a run sends AniList's API nothing.
 */
function modeOf(asked: AniListMode | undefined): AniListMode {
  const set = process.env.ANILIST
  if (set !== undefined && !['recorded', 'live', 'off'].includes(set))
    throw new Error(
      `ANILIST is ${JSON.stringify(set)}, but it can only be recorded (the default), live or off.`,
    )
  const mode = asked ?? (set === 'live' ? 'live' : 'recorded')
  if (mode === 'live' && set === 'off')
    throw new Error(
      "ANILIST=off allows no live browser, so that AniList's API gets nothing, but a check asked for one: run it without ANILIST=off, or have it skip under off.",
    )
  return mode
}

/**
 * YouTube's and Google's addresses, which no browser here can resolve, each with every address
 * under it (see chromeArgs): the trailer's embed (youtube-nocookie.com), YouTube's own pages and
 * images, its videos, and the Google servers its player would load from. Spec §5 lets YouTube load
 * only when a trailer is played, and the checks that press "Watch trailer" must play none.
 */
export const GOOGLE = [
  'youtube-nocookie.com',
  'youtube.com',
  'ytimg.com',
  'googlevideo.com',
  'google.com',
  'gstatic.com',
  'googleapis.com',
  'doubleclick.net',
]

/**
 * Firebase's addresses, which no browser here can resolve either, each with every address under it
 * (the plan's fixed choice 22): its sign-in pages (<project>.firebaseapp.com and .web.app) and its
 * database's. Google's sign-in itself is under GOOGLE (accounts.google.com, apis.google.com, and
 * identitytoolkit.googleapis.com and securetoken.googleapis.com, where Firebase checks a sign-in).
 * The checks sign in with the dev sign-in, never Google's.
 */
export const FIREBASE = ['firebaseapp.com', 'web.app', 'firebaseio.com']

/**
 * Whether `url` is Google's or Firebase's but YouTube's, where a sign-in would go: the checks count
 * requests there, which must be none, as no check signs in with Google. YouTube's, under GOOGLE
 * too, are the trailer's, whose frame the checks that press "Watch trailer" ask for, and fail.
 */
export function signInHost(url: string) {
  const { hostname } = new URL(url)
  return [...GOOGLE.filter((host) => !/youtube|ytimg|googlevideo/.test(host)), ...FIREBASE].some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  )
}

/**
 * What a browser's Chrome starts with, its profile in `profile`; port 0 lets Chrome pick a free
 * debugging port. No browser's Chrome can resolve YouTube's, Google's or Firebase's addresses
 * (GOOGLE, FIREBASE), so a trailer's frame, or a sign-in, fails before anything leaves the machine. A recorded browser's Chrome can't
 * resolve AniList's address either, so a request that got past the recordings fails rather than
 * reach AniList. A live browser's must resolve it, as any visitor's does: the live checks would
 * otherwise take AniList for down on every run, and skip, saying it's not the app, while the run
 * passes. browser.test.ts holds them to that.
 */
export function chromeArgs(mode: AniListMode, profile: string): string[] {
  const unresolved = [
    ...(mode === 'recorded' ? ['graphql.anilist.co'] : []),
    ...[...GOOGLE, ...FIREBASE].flatMap((host) => [host, `*.${host}`]),
  ]
  return [
    '--headless',
    '--no-first-run',
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    `--host-resolver-rules=${unresolved.map((host) => `MAP ${host} ~NOTFOUND`).join(', ')}`,
    'about:blank',
  ]
}

// A recorded browser's recordings, unless the check hands it its own: one JSON file per request.
const RECORDINGS = new URL('./anilist/', import.meta.url)
const readRecordings = (): Recording[] =>
  existsSync(RECORDINGS)
    ? readdirSync(RECORDINGS)
        .filter((file) => file.endsWith('.json'))
        .map((file) => JSON.parse(readFileSync(new URL(file, RECORDINGS), 'utf8')))
    : []

// JSON keeps variables in the order they were written, which says nothing about the request.
const sorted = (variables: Record<string, unknown>) =>
  Object.fromEntries(
    Object.keys(variables)
      .sort()
      .map((name) => [name, variables[name]]),
  )
// A recording answers only a request with its exact query text and variables, as the page's
// cache keys a list (['anilist', query, variables]): a query edited since it was recorded misses,
// rather than getting an answer without the fields it now asks for.
const keyOf = ({ query, variables = {} }: Answer['request']) =>
  JSON.stringify([query, sorted(variables)])
// A request in a few words, for messages: how it sorts each list it asks for (or, with no list,
// how its query starts), and its variables.
const nameOf = ({ query, variables = {} }: Answer['request']) => {
  const lists = [...query.matchAll(/sort: (\w+)/g)].map(([, sort]) => sort).join(' + ')
  return `${lists || JSON.stringify(query.slice(0, 60))} with ${JSON.stringify(sorted(variables))}`
}
// The kinds of request recordings.ts asks for: searches, decades, titles on their own and My List's
// titles, the ones its SEARCHES, DECADES, TITLES and LISTS list, and trending and a first visit,
// which its requests() always asks for. A request of any other kind has a recording only once
// requests() asks for it too.
const LISTED = [
  QUERIES.search,
  QUERIES.era,
  QUERIES.title,
  QUERIES.list,
  QUERIES.trending,
  QUERIES.firstVisit,
]

// What AniList sends with its answer to a CORS preflight, and with its answer to a request, as a
// live run's network log shows them. The page may send only the headers AniList allows, and read
// only those it exposes, so a recorded browser lets the page do no more than AniList does.
const PREFLIGHT_HEADERS = [
  { name: 'Access-Control-Allow-Origin', value: '*' },
  {
    name: 'Access-Control-Allow-Headers',
    value:
      'Authorization,Accept,DNT,X-CustomHeader,Keep-Alive,User-Agent,X-Requested-With,If-Modified-Since,Cache-Control,Content-Type,Content-Range,Range',
  },
  { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' },
]
const ANSWER_HEADERS = [
  { name: 'Content-Type', value: 'application/json' },
  { name: 'Access-Control-Allow-Origin', value: '*' },
  {
    name: 'Access-Control-Expose-Headers',
    value:
      'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Content-Length, Content-Range',
  },
  { name: 'X-RateLimit-Limit', value: '30' },
  { name: 'X-RateLimit-Remaining', value: '29' },
]
// AniList answers in about 230 ms (the median in a gate's network logs), and the checks were made
// against that: some look at the page while a request is out. So a recorded answer comes as late.
const ANSWER_MS = 200

// AniList's API, which a recorded browser answers itself.
const ANILIST = 'https://graphql.anilist.co/'

// The intro's shatter's file, as the dev server serves it and as a build names it (see open).
const SHATTER = /\/shatter(\.ts|-[\w-]+\.js)$/

// Whether the shatter has started on the page, by its layer or a panel it holds: the page tells
// the browser each time that changes (see open and SHATTER_SEEN).
export const SHATTER_STARTED = `document.querySelector('.ab-shatter [data-card]') && document.querySelector('.ab-panel[data-land="morph"]')`
const SHATTER_SEEN = `(() => {
  if (window.top !== window || typeof __shatterSeen !== 'function') return
  let on = false
  const look = () => {
    const now = Boolean(document.querySelector('.ab-shatter, .ab-panel[data-land="morph"]'))
    if (now !== on) __shatterSeen((on = now) ? 'on' : 'off')
  }
  new MutationObserver(look).observe(document, { childList: true, subtree: true, attributeFilter: ['data-land'] })
})()`

// Where the app's own web fonts are (see Browser.holdFonts).
const FONTS = new URL('/fonts/', BASE_URL).href

// The keys press() knows, as a US keyboard sends them. Each is named by its code, which is its
// key as well, but for Space, whose key is " ". keyCode is the key's old number, which Chrome
// still reads for some of what a key does: it scrolls the page on the arrows, Home, End and the
// Page keys by it. text is the character a key types, which comes as a keypress: buttons
// activate on Enter's "\r", links on the key alone, and Space's scrolls the page a screen when
// no button or field takes it.
type Key = { key?: string; keyCode: number; text?: string }
const KEYS = {
  Tab: { keyCode: 9 },
  Enter: { keyCode: 13, text: '\r' },
  Escape: { keyCode: 27 },
  Backspace: { keyCode: 8 },
  Space: { key: ' ', keyCode: 32, text: ' ' },
  ArrowLeft: { keyCode: 37 },
  ArrowUp: { keyCode: 38 },
  ArrowRight: { keyCode: 39 },
  ArrowDown: { keyCode: 40 },
  Home: { keyCode: 36 },
  End: { keyCode: 35 },
  PageUp: { keyCode: 33 },
  PageDown: { keyCode: 34 },
} satisfies Record<string, Key>

// What Chrome answers a question about the page with as a reload or a navigation takes away the
// document it was asked of, or before the new one can be asked.
const REPLACED =
  /Inspected target navigated or closed|Execution context was destroyed|Cannot find context with specified id/

/**
 * Asks `check` every 250 ms until it answers true or `ms` runs out, calling `first` before each
 * try and once more at the end; returns the last answer. A question the page's document went away
 * under, as it reloads (see REPLACED), counts as a no and is asked again; any other error throws.
 */
export async function poll(check: () => Promise<boolean>, ms: number, first = () => {}) {
  for (let waited = 0; waited < ms; waited += 250) {
    first()
    try {
      if (await check()) return true
    } catch (error) {
      if (!REPLACED.test(String(error))) throw error
    }
    await sleep(250)
  }
  first()
  return false
}

/** A layout shift as the page reports it: when, in ms from its start; how much; whether it came
 * within 500 ms of the visitor's input; and what moved, for messages. */
export type LayoutShift = { time: number; value: number; input: boolean; moved?: string[] }

/**
 * A page's layout shift as web-vitals counts CLS: shifts within 500 ms of the visitor's input are
 * left out, the others fall into session windows, each a run of shifts less than 1 s apart and at
 * most 5 s long, and the page's score is its largest window's. Returns that window: its score and
 * its shifts.
 */
export function sessionWindow<Shift extends Omit<LayoutShift, 'moved'>>(shifts: Shift[]) {
  let largest = { value: 0, shifts: [] as Shift[] }
  let current = largest
  for (const shift of shifts.filter(({ input }) => !input)) {
    const [first, last] = [current.shifts[0], current.shifts.at(-1)]
    current =
      first && last && shift.time - last.time < 1000 && shift.time - first.time < 5000
        ? { value: current.value + shift.value, shifts: [...current.shifts, shift] }
        : { value: shift.value, shifts: [shift] }
    if (current.value > largest.value) largest = current
  }
  return largest
}

// Records the page's layout shifts from its very first moment, in window.__layoutShifts, with
// what each moved: an element's class or tag, and how far down the page it moved.
const LAYOUT_SHIFTS = `(() => {
  const shifts = (window.__layoutShifts = [])
  const record = (entries) => {
    for (const entry of entries)
      shifts.push({
        time: entry.startTime,
        value: entry.value,
        input: entry.hadRecentInput,
        moved: entry.sources.map((source) => {
          const node = source.node?.nodeType === 3 ? source.node.parentElement : source.node
          const name = (typeof node?.className === 'string' && node.className) || node?.nodeName?.toLowerCase() || 'gone'
          return name + ': ' + Math.round(source.previousRect.top) + ' → ' + Math.round(source.currentRect.top) + 'px'
        }),
      })
  }
  const observer = new PerformanceObserver((list) => record(list.getEntries()))
  observer.observe({ type: 'layout-shift', buffered: true })
  // Shifts the observer hasn't handed over yet, taken at once (see Browser.layoutShift).
  window.__takeLayoutShifts = () => record(observer.takeRecords())
})()`

export class Browser {
  #chrome: ChildProcess
  #socket: WebSocket
  #nextId = 0
  #pending = new Map<number, (message: Message) => void>()
  /** Where this browser's AniList answers come from (see open). */
  readonly aniList: AniListMode
  /**
   * The throwaway profile open() made for this browser's Chrome, which close() deletes. Other runs
   * on this machine make theirs in the same temp folder, so a check finds its own by this.
   */
  readonly profile: string
  // A recorded browser's recordings by keyOf, and where they came from, for messages.
  #recordings: Map<string, Recording>
  #where: string
  #blocking = false
  #holdMs = 0
  // The app's font requests on hold (see holdFonts), each with what lets it go on.
  #fontsHeld: Map<string, () => Promise<unknown>> | null = null
  // What each request on hold does once let go: go on to AniList, or get its recorded answer.
  #held = new Map<string, () => Promise<unknown>>()
  #rewrite: Rewrite | null = null
  // The addresses of the page's own requests to fail, and to hold, each held one with what lets it
  // go on (see failRequests and holdRequests).
  #failing: RegExp | null = null
  #holding: RegExp | null = null
  #heldOwn = new Map<string, () => Promise<unknown>>()
  // Whether the intro's shatter may load (see open).
  #shatter: boolean
  // Whether it runs on the page now, and whether it has during the check running (see open).
  #shatterOn = false
  #shatterSeen = false
  #answering = new Set<Promise<unknown>>()
  // Requests a recorded browser had no recording for, until waitFor() or close() throws them.
  #misses = new Set<string>()
  // What search() typed last, for what a failure says about the start of it (see #advice).
  #typing = ''
  // Called once Chrome has moved a stopped clock on as far as tick() asked.
  #clockMoved: (() => void) | null = null
  // The DevTools events a check listens for (see onEvent), each with its listener.
  #listeners: [method: string, listener: (params: any) => void][] = []
  // How many of this file's checks the shatter started in, or ran through, in any browser open:
  // a check that never meets it checks the page without it, so the share, printed as the file
  // ends, says how much of the run met it (see SHATTER_SEEN).
  // Only under the test runner (a script such as the recorder opens browsers too), and only for a
  // file that opened one.
  static #open = new Set<Browser>()
  static #closedSeen = false
  static #used = false
  static {
    let checks = 0
    let met = 0
    if (process.env.NODE_TEST_CONTEXT) {
      afterEach(() => {
        checks++
        if (Browser.#closedSeen || [...Browser.#open].some((browser) => browser.#shatterSeen)) met++
        Browser.#closedSeen = false
        for (const browser of Browser.#open) browser.#shatterSeen = browser.#shatterOn
      })
      after(() => {
        if (Browser.#used)
          console.log(
            `${basename(process.argv[1])}: the shatter started in ${met} of ${checks} checks`,
          )
      })
    }
  }
  /** Uncaught exceptions and console errors or warnings, for the "clean console" check. */
  problems: string[] = []

  private constructor(
    chrome: ChildProcess,
    profile: string,
    socket: WebSocket,
    aniList: AniListMode,
    recordings: Recording[] | undefined,
    shatter: boolean,
  ) {
    this.#shatter = shatter
    this.#chrome = chrome
    this.profile = profile
    this.#socket = socket
    this.aniList = aniList
    this.#recordings = new Map(
      (aniList === 'recorded' ? (recordings ?? readRecordings()) : []).map((recording) => [
        keyOf(recording.request),
        recording,
      ]),
    )
    this.#where = recordings
      ? 'among the ones the check gave Browser.open()'
      : 'in web/e2e/anilist/'
    socket.addEventListener('message', (event) => {
      const message: Message = JSON.parse(String(event.data))
      if (message.id !== undefined) {
        this.#pending.get(message.id)?.(message)
        this.#pending.delete(message.id)
      }
      if (message.method === 'Emulation.virtualTimeBudgetExpired') this.#clockMoved?.()
      if (message.method === 'Runtime.exceptionThrown')
        this.problems.push(
          'exception: ' +
            String(
              message.params.exceptionDetails.exception?.description ??
                message.params.exceptionDetails.text,
            ).split('\n')[0],
        )
      if (
        message.method === 'Runtime.consoleAPICalled' &&
        ['error', 'warning'].includes(message.params.type)
      )
        this.problems.push(
          `console.${message.params.type}: ` +
            message.params.args.map((arg: any) => arg.value ?? arg.description ?? '').join(' '),
        )
      if (message.method === 'Fetch.requestPaused') this.#paused(message.params)
      if (message.method === 'Runtime.bindingCalled' && message.params.name === '__shatterSeen') {
        this.#shatterOn = message.params.payload === 'on'
        this.#shatterSeen ||= this.#shatterOn
      }
      if (message.method === 'Page.frameNavigated' && !message.params.frame.parentId)
        this.#shatterOn = false
      for (const [method, listener] of this.#listeners)
        if (method === message.method) listener(message.params)
    })
  }

  /**
   * Starts Chrome with a fresh profile and the arguments chromeArgs gives it. Its AniList
   * answers come from recordings, unless the check asks for AniList's own with `aniList: 'live'`,
   * or gives no `aniList` while ANILIST is live. ANILIST=off allows no live browser, and any other
   * ANILIST throws. A recorded browser answers each request with a copy of its recording, 200 ms
   * after it is made, as AniList's answer would come. The recordings are the ones the check hands
   * in as `recordings`, or else web/e2e/anilist/'s, which `npm run e2e:record` writes (see
   * recordings.ts). A request with no recording gets a 404, not a failed connection, which would
   * bring up the bundled samples that titlesShown() can't tell from AniList's titles; and the next
   * waitFor() throws, naming it and saying how to record it, or, for a search that went out
   * mid-word, that it needs no recording. Nothing is sent to AniList: Chrome doesn't even resolve
   * its address, so a request that got past the recordings would fail rather than reach it.
   * The home page's shatter (src/features/shatter) loads as it does for a visitor, unless
   * `shatter` is false, or allowShatter(false) says so: its file then fails to load, as a dropped
   * connection would leave it, and the page is the page as it was without it.
   */
  static async open({
    aniList,
    recordings,
    shatter = true,
  }: {
    aniList?: AniListMode
    recordings?: Recording[]
    shatter?: boolean
  } = {}): Promise<Browser> {
    const mode = modeOf(aniList)
    const chromeBin = process.env.CHROME_BIN
    if (!chromeBin || !existsSync(chromeBin))
      throw new Error(
        'Set CHROME_BIN to a Chrome or chrome-headless-shell binary to run the browser checks.',
      )
    const reachable = await fetch(BASE_URL)
      .then((response) => response.ok)
      .catch(() => false)
    if (!reachable)
      throw new Error(`Nothing is serving ${BASE_URL}. Start it with \`npm run dev\` first.`)

    const profile = mkdtempSync(join(tmpdir(), 'anibeam-e2e-'))
    const chrome = spawn(chromeBin, chromeArgs(mode, profile), { stdio: 'ignore' })
    let failedToRun: Error | undefined
    chrome.once('error', (error) => (failedToRun = error))
    // Whatever goes wrong from here, Chrome and its profile go too.
    try {
      const portFile = join(profile, 'DevToolsActivePort')
      for (let i = 0; i < 200 && !existsSync(portFile); i++) {
        if (failedToRun) throw failedToRun
        if (exited(chrome)) throw new Error('Chrome exited before it was ready.')
        await sleep(100)
      }
      if (!existsSync(portFile)) throw new Error('Chrome opened no debugging port in 20 seconds.')
      const port = readFileSync(portFile, 'utf8').split('\n')[0]
      let target: { type: string; webSocketDebuggerUrl: string } | undefined
      for (let i = 0; i < 100 && !target; i++) {
        target = await fetch(`http://127.0.0.1:${port}/json/list`)
          .then((response) => response.json())
          .then((targets: { type: string; webSocketDebuggerUrl: string }[]) =>
            targets.find((t) => t.type === 'page'),
          )
          .catch(() => undefined)
        if (!target) await sleep(100)
      }
      if (!target) throw new Error('Chrome started but exposed no page to control.')
      const socket = new WebSocket(target.webSocketDebuggerUrl)
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true })
        socket.addEventListener('error', () => reject(new Error('Could not connect to Chrome.')), {
          once: true,
        })
      })
      const browser = new Browser(chrome, profile, socket, mode, recordings, shatter)
      await browser.send('Page.enable')
      await browser.send('Runtime.enable')
      await browser.send('Runtime.addBinding', { name: '__shatterSeen' })
      await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: SHATTER_SEEN })
      await browser.#intercept()
      Browser.#open.add(browser)
      Browser.#used = true
      return browser
    } catch (error) {
      await stop(chrome, profile)
      throw error
    }
  }

  send(method: string, params: object = {}): Promise<any> {
    const id = ++this.#nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 60_000)
      this.#pending.set(id, (message) => {
        clearTimeout(timer)
        if (message.error) reject(new Error(`${method}: ${message.error.message}`))
        else resolve(message.result)
      })
      this.#socket.send(JSON.stringify({ id, method, params }))
    })
  }

  /**
   * Calls `listener` with the params of each `method` event Chrome sends from now on, such as
   * Network.loadingFailed. Most come only once their domain is on (Network.enable, say).
   */
  onEvent(method: string, listener: (params: any) => void) {
    this.#listeners.push([method, listener])
  }

  /**
   * Every request the page makes from now on, as it is made: its address and, once it fails, why
   * (Chrome's net:: error). A frame from another site runs apart from the page, but the request for
   * its document is the page's, so it is here too.
   */
  async watchRequests() {
    const requests: { url: string; error?: string }[] = []
    const byId = new Map<string, { url: string; error?: string }>()
    this.onEvent('Network.requestWillBeSent', ({ requestId, request }) => {
      const made = { url: request.url }
      requests.push(made)
      byId.set(requestId, made)
    })
    this.onEvent('Network.loadingFailed', ({ requestId, errorText }) => {
      const made = byId.get(requestId)
      if (made) made.error = errorText
    })
    await this.send('Network.enable')
    return requests
  }

  /** Runs an expression in the page and returns its JSON value. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails)
      throw new Error(
        `${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}\n  in: ${expression.slice(0, 160)}`,
      )
    return result.result?.value as T
  }

  /**
   * Polls a true/false expression until it is true or the time runs out; returns the last answer.
   * Throws instead once the page has asked a recorded browser for anything with no recording. Asked
   * as the page reloads, it asks the new page (see poll).
   */
  waitFor(expression: string, ms = 20_000): Promise<boolean> {
    return poll(
      () => this.evaluate<boolean>(`Boolean(${expression})`),
      ms,
      () => this.#throwMisses(),
    )
  }

  /**
   * Sets the screen size and motion preference, loads the app, and waits for titles and fonts, and
   * with `shatter: 'started'`, for the home page's shatter to have started (it starts once the page
   * has loaded and the browser is idle): for a check of trending's panels that means to meet them
   * as a visitor does, the shatter holding them.
   */
  async load({
    width = 1440,
    height = 900,
    phone = false,
    reduceMotion = false,
    url = BASE_URL,
    shatter,
  }: {
    width?: number
    height?: number
    phone?: boolean
    reduceMotion?: boolean
    url?: string
    shatter?: 'started'
  } = {}) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: phone ? 2 : 1,
      mobile: phone,
    })
    await this.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: reduceMotion ? 'reduce' : 'no-preference' },
      ],
    })
    await this.send('Page.navigate', { url })
    await this.waitFor(
      `document.readyState === 'complete' && document.querySelector('#main')`,
      30_000,
    )
    await this.evaluate('document.fonts.ready.then(() => true)')
    if (shatter && !(await this.waitFor(SHATTER_STARTED, 15_000)))
      throw new Error('The shatter never started.')
  }

  /** Leaves the app and deletes what it saved (titles and all), so the next load is a first visit. */
  async forget() {
    // Away from the app first, so it can't save again in between.
    await this.send('Page.navigate', { url: 'about:blank' })
    await this.waitFor(`location.href === 'about:blank'`)
    await this.send('Storage.clearDataForOrigin', {
      origin: new URL(BASE_URL).origin,
      storageTypes: 'local_storage',
    })
  }

  /** Resolves once the trending panels and the decade strip show real titles. */
  titlesShown(ms = 60_000) {
    return this.waitFor(
      `document.querySelectorAll('.ab-grid .ab-link').length >= 9 && document.querySelectorAll('.ab-strip-row .ab-strip-panel[href]').length > 3`,
      ms,
    )
  }

  /**
   * Records each page's layout shifts from its very first moment, for layoutShift(), on every page
   * this browser loads from now on. Call it before load().
   */
  async watchLayoutShifts() {
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: LAYOUT_SHIFTS })
  }

  /**
   * The page's layout shift so far, as web-vitals counts CLS (see sessionWindow): the score of its
   * largest session window, and that window's shifts. Shifts the page's observer hasn't handed
   * over yet are taken first, so the last one counts too.
   */
  async layoutShift() {
    const shifts = await this.evaluate<LayoutShift[] | null>(
      `window.__takeLayoutShifts ? (window.__takeLayoutShifts(), window.__layoutShifts) : null`,
    )
    if (!shifts)
      throw new Error('No layout shifts were recorded: call watchLayoutShifts() before load().')
    return sessionWindow(shifts)
  }

  /**
   * Lands at once every part of the page that lands as it scrolls into view (see lib/landing.ts),
   * as if the visitor had scrolled past each, for a check that looks at one below the first screen
   * without scrolling to it, whatever checks ran before. Parts that arrive later wait as usual.
   * `parts` narrows it to the parts a selector finds, so later checks on the same page still see
   * the rest as a visitor would.
   */
  landAll(parts = '[data-land]') {
    return this.evaluate(
      `document.querySelectorAll(${JSON.stringify(parts)}).forEach((part) => { if (!part.dataset.land) return; part.dataset.land = 'done'; part.style.removeProperty('--k') }); true`,
    )
  }

  /**
   * Resolves once every finite, time-based animation (entrances, pops, wipes) has finished.
   * Scroll-driven ones are skipped: they only finish when scrolled through.
   */
  animationsDone() {
    return this.evaluate(
      `Promise.all(document.getAnimations().filter((a) => a.timeline === document.timeline && a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))).then(() => true)`,
    )
  }

  /**
   * A PNG of part of the page, as base64. The clip is in CSS pixels from the top left of the
   * page, not of the screen: add scrollX and scrollY to a getBoundingClientRect() box. On a 2x
   * screen the PNG has twice as many pixels each way.
   */
  async screenshot(clip: { x: number; y: number; width: number; height: number }) {
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
      clip: { ...clip, scale: 1 },
    })
    return data as string
  }

  /** Presses a key and lets it go, as a keyboard does (see KEYS), with Shift held if `shift`. */
  async press(code: keyof typeof KEYS, shift = false) {
    const { key = code, keyCode, text }: Key = KEYS[code]
    const base = { key, code, windowsVirtualKeyCode: keyCode, modifiers: shift ? 8 : 0 }
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  }

  /**
   * Replaces the header search text the way typing does (one input event per character). The
   * first character replaces the selected old text, so the box never sits empty in between. The
   * text is noted first, as the page can search the start of it while it is typed (see #advice).
   */
  async search(text: string) {
    this.#typing = text
    await this.evaluate(
      `(() => { const input = document.querySelector('.ab-search textarea'); input.focus(); input.select(); return true })()`,
    )
    if (!text) await this.press('Backspace')
    for (const character of text) await this.send('Input.insertText', { text: character })
  }

  /**
   * Stops the page's clock: its timers, Date.now() and performance.now() then move only when
   * tick() moves them, so a check's pauses last exactly as long as it says, however busy the
   * machine is. Keys and rendering don't wait for it, unless the CPU is throttled as well
   * (Emulation.setCPUThrottlingRate): then keys stop going in. Stop it once the page has
   * settled: while its entrance animations run, the first tick can go 10 ms further than asked.
   * Chrome can't start the real clock again, even for another page, so stop it only in a
   * browser opened for that. A recorded AniList answer comes on Node's clock, 200 ms (or a hold)
   * after the page asks: with the page's clock stopped, the page takes it in only during a tick,
   * so tick once it is due.
   */
  stopClock() {
    return this.send('Emulation.setVirtualTimePolicy', { policy: 'pause' })
  }

  /**
   * Moves a stopped clock on by `ms`, running each timer that comes due on the way. One due
   * right as the tick ends may wait for the next one, so leave a margin.
   */
  async tick(ms: number) {
    const moved = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`The page's clock didn't move on by ${ms} ms within a minute.`)),
        60_000,
      )
      this.#clockMoved = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    await Promise.all([
      this.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: ms }),
      moved,
    ])
  }

  /**
   * Makes every request to AniList fail, as if it were down (`false` undoes it), in a recorded
   * browser too. There, Network.emulateNetworkConditions offline doesn't: its AniList requests
   * are answered before they reach the network. So a check that needs AniList to fail uses this.
   */
  async blockAniList(blocked = true) {
    this.#blocking = blocked
    return this.#intercept()
  }

  /**
   * Delays every AniList answer by `ms`, to look at loading states (0 undoes it). A recorded
   * answer comes after the hold, in place of its usual 200 ms.
   */
  async holdAniList(ms: number) {
    this.#holdMs = ms
    // Requests still on hold go through now: switching interception off would drop them.
    if (ms === 0) await Promise.all([...this.#held.keys()].map((id) => this.#release(id)))
    return this.#intercept()
  }

  /**
   * Holds every request for the app's own web fonts (public/fonts/) until `held` is false, as a
   * slow connection might, so that a page draws with its fallback fonts and a check sees what moves
   * as the fonts come. Chrome's cache is skipped meanwhile, or a font loaded earlier would come
   * from it, never asked for.
   */
  async holdFonts(held = true) {
    const before = this.#fontsHeld
    this.#fontsHeld = held ? (before ?? new Map()) : null
    await this.send('Network.enable')
    await this.send('Network.setCacheDisabled', { cacheDisabled: held })
    if (!held && before) await Promise.all([...before.values()].map((release) => release()))
    return this.#intercept()
  }

  /**
   * Lets the home page's shatter load from now on (`true`), or makes its file fail, as a dropped
   * connection does (`false`): for a check that looks at the page as it was without it, such as
   * the slam's own on trending's panels, which the shatter takes while it runs.
   */
  async allowShatter(on: boolean) {
    this.#shatter = on
    return this.#intercept()
  }

  /**
   * Makes every request of the page's own, not AniList's nor the fonts', whose address `matches`,
   * fail from now on, as a dropped connection does, until `null` undoes it: to stage a file of the
   * app's that doesn't come, as when the visitor is offline. Every other request goes on as usual.
   */
  async failRequests(matches: RegExp | null) {
    this.#failing = matches
    return this.#intercept()
  }

  /**
   * Holds every request of the page's own, not AniList's nor the fonts', whose address `matches`,
   * from now on, unanswered, as a server that is slow to wake leaves it, until `null` lets each go
   * on its way: to look at what the page shows meanwhile.
   */
  async holdRequests(matches: RegExp | null) {
    this.#holding = matches
    if (!matches) {
      const held = [...this.#heldOwn.values()]
      this.#heldOwn.clear()
      await Promise.all(held.map((release) => release()))
    }
    return this.#intercept()
  }

  /**
   * Changes AniList's answers before the page sees them, to stage what AniList rarely does.
   * `rewrite` gets each answer and returns a new status and body, or null to pass it on as
   * it is. It may return headers too, sent in place of the answer's own of the same name or
   * beside them: a 429's X-RateLimit-Reset a second away has the app wait a second, not a minute.
   * `null` stops rewriting. In a live browser the requests still go to AniList (and count toward
   * its limit), and the answers keep its other headers. In a recorded browser the rewrite gets a
   * copy of the request's recording, so it can change it where it is. A request with no recording
   * comes as a 404: a rewrite that answers it with another status needs no recording, but a 404
   * passed on, or changed and still a 404, leaves it a request with no recording (see open).
   */
  async rewriteAniList(rewrite: Rewrite | null) {
    this.#rewrite = rewrite
    return this.#intercept()
  }

  /** Answers, fails, holds or lets go a request to AniList that Chrome has paused. */
  #paused(params: any) {
    const { requestId, request, responseStatusCode, responseErrorReason } = params
    const go = () => this.send('Fetch.continueRequest', { requestId }).catch(() => {})
    if (!this.#shatter && SHATTER.test(new URL(request.url).pathname)) {
      void this.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }).catch(
        () => {},
      )
      return
    }
    if (
      (this.#failing || this.#holding) &&
      !request.url.startsWith(ANILIST) &&
      !request.url.startsWith(FONTS)
    ) {
      if (this.#failing?.test(request.url))
        void this.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }).catch(
          () => {},
        )
      else if (this.#holding?.test(request.url)) this.#heldOwn.set(requestId, go)
      else void go()
      return
    }
    if (request.url.startsWith(FONTS)) {
      if (this.#fontsHeld) this.#fontsHeld.set(requestId, go)
      else void go()
      return
    }
    // Any other request of the page's own goes its way: one paused as holdRequests or failRequests
    // is undone, between the change and Chrome hearing the narrower patterns, isn't AniList's.
    if (!request.url.startsWith(ANILIST)) {
      void go()
      return
    }
    // Paused again once the answer (or a failure) is in (see rewriteAniList).
    if (responseStatusCode !== undefined || responseErrorReason !== undefined) {
      const answering = this.#answer(params).finally(() => this.#answering.delete(answering))
      this.#answering.add(answering)
    }
    // The CORS preflight Chrome sends before the page's request, answered as AniList answers it.
    else if (this.aniList === 'recorded' && request.method === 'OPTIONS')
      void this.#fulfill(requestId, 204, PREFLIGHT_HEADERS, '')
    else if (this.#blocking)
      void this.send('Fetch.failRequest', {
        requestId,
        errorReason: 'ConnectionRefused',
      }).catch(() => {})
    else if (this.aniList === 'recorded') {
      const { status, body, headers } = this.#recorded(request)
      this.#hold(requestId, this.#holdMs || ANSWER_MS, () =>
        this.#fulfill(
          requestId,
          status,
          withHeaders(ANSWER_HEADERS, headers),
          JSON.stringify(body),
        ),
      )
    } else
      this.#hold(requestId, this.#holdMs, () =>
        this.send('Fetch.continueRequest', { requestId }).catch(() => {}),
      )
  }

  /**
   * A recorded browser's answer to a request: a copy of its recording, then any rewrite. With no
   * recording, a 404; unless a rewrite answers it with another status, it is noted for
   * waitFor() and close() to throw.
   */
  #recorded(request: { method: string; url: string; postData?: string }): Rewritten {
    let graphql: Answer['request'] | undefined
    try {
      graphql = JSON.parse(request.postData ?? '')
    } catch {}
    const name = graphql?.query ? nameOf(graphql) : `${request.method} ${request.url}`
    const recording = graphql?.query ? this.#recordings.get(keyOf(graphql)) : undefined
    const answer: Answer = {
      request: { query: graphql?.query ?? '', variables: graphql?.variables ?? {} },
      status: recording?.status ?? 404,
      body: recording
        ? structuredClone(recording.body)
        : { data: null, errors: [{ message: `No recording for ${name}`, status: 404 }] },
    }
    let changed: Rewritten | null = null
    try {
      changed = this.#rewrite?.(answer) ?? null
    } catch {}
    // A rewrite that tags or passes on every answer, as some checks have for a whole file, would
    // otherwise hide a request with no recording.
    if (!recording && (changed ?? answer).status === 404)
      this.#misses.add(
        `The page asked AniList for ${name}, which has no recording ${this.#where}.${this.#advice(answer.request)}`,
      )
    return changed ?? answer
  }

  /**
   * What a failure says to do about a request with no recording. The page searches once typing
   * stops for 300 ms, so on a machine too busy to type in time it can search mid-word. A search
   * for the start of what search() typed went out that way: it needs no recording, as a rerun
   * will most likely search only the whole, and a recording of it would hide the stall. Anything
   * else needs a recording, once the list in recordings.ts for its kind holds it (see LISTED).
   */
  #advice(request: Answer['request']) {
    const { search } = request.variables
    // As the page sends it: trimmed, its spaces collapsed, in lower case.
    const typed = (searchQuery(this.#typing).queryKey[2] as { search: string }).search
    if (typeof search === 'string' && search !== typed && typed.startsWith(search))
      return ` It is the start of ${JSON.stringify(this.#typing)}, which the check typed with Browser.search(), so it went out mid-word, on a machine too busy to type in time, and needs no recording: run the check again.`
    if (!LISTED.includes(request.query))
      return ' It is not a search, a decade, a title on its own, My List’s titles, trending or a first visit: to record it, add it to requests() in web/e2e/recordings.ts unless it is there already, then run `npm run e2e:record` in web/.'
    if (request.query === QUERIES.title)
      return ' To record it, add its id to TITLES in web/e2e/recordings.ts unless it is there already, then run `npm run e2e:record` in web/.'
    if (request.query === QUERIES.list)
      return ' To record it, add its ids to LISTS in web/e2e/recordings.ts unless they are there already, then run `npm run e2e:record` in web/.'
    return `${this.#midWord(request)} To record it, add it to SEARCHES or DECADES in web/e2e/recordings.ts unless it is there already, then run \`npm run e2e:record\` in web/.`
  }

  /**
   * For a search with no recording that is the start of one recorded for the same query, a hint.
   * A search typed some other way than search(), such as through an input method, may also have
   * gone out mid-word (see #advice), and then a rerun needs no new recording.
   */
  #midWord({ query, variables }: Answer['request']) {
    const typed = variables.search
    if (typeof typed !== 'string') return ''
    const whole = [...this.#recordings.values()].find(
      ({ request }) =>
        request.query === query &&
        typeof request.variables?.search === 'string' &&
        request.variables.search !== typed &&
        request.variables.search.startsWith(typed),
    )
    return whole
      ? ` It is the start of the recorded search ${JSON.stringify(whole.request.variables.search)}: the page may have searched mid-word, on a machine too busy to type in time, so run the check again before recording it.`
      : ''
  }

  /** Throws for the requests a recorded browser had no recording for, each once. */
  #throwMisses() {
    if (!this.#misses.size) return
    const message = [...this.#misses].join('\n')
    this.#misses.clear()
    throw new Error(message)
  }

  #fulfill(requestId: string, status: number, headers: object[], body: string) {
    return this.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: headers,
      body: Buffer.from(body).toString('base64'),
    }).catch(() => {})
  }

  /** Lets a paused request go its way, `release`, once `ms` is up or holdAniList(0) says so. */
  #hold(requestId: string, ms: number, release: () => Promise<unknown>) {
    this.#held.set(requestId, release)
    setTimeout(() => void this.#release(requestId), ms)
  }

  async #release(requestId: string) {
    const release = this.#held.get(requestId)
    if (!release) return
    this.#held.delete(requestId)
    await release()
  }

  async #answer({ requestId, request, responseStatusCode, responseHeaders }: any) {
    const rewrite = this.#rewrite
    // CORS preflights (OPTIONS) carry no GraphQL; let them and everything else pass.
    const changed =
      rewrite && request.method === 'POST'
        ? await this.send('Fetch.getResponseBody', { requestId })
            .then(({ body, base64Encoded }) =>
              rewrite({
                request: JSON.parse(request.postData),
                status: responseStatusCode,
                body: JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString() : body),
              }),
            )
            .catch(() => null)
        : null
    if (!changed) return this.send('Fetch.continueRequest', { requestId }).catch(() => {})
    await this.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: changed.status,
      // The new body is plain JSON of a new length.
      responseHeaders: withHeaders(
        responseHeaders.filter(
          (header: { name: string }) => !/^content-(encoding|length)$/i.test(header.name),
        ),
        changed.headers,
      ),
      body: Buffer.from(JSON.stringify(changed.body)).toString('base64'),
    }).catch(() => {})
  }

  async #intercept() {
    const urlPattern = `${ANILIST}*`
    const recorded = this.aniList === 'recorded'
    const patterns = [
      // A recorded browser answers every request itself, as it is made.
      ...(recorded || this.#blocking || this.#holdMs > 0
        ? [{ urlPattern, requestStage: 'Request' }]
        : []),
      ...(!recorded && this.#rewrite ? [{ urlPattern, requestStage: 'Response' }] : []),
    ]
    if (this.#fontsHeld) patterns.push({ urlPattern: `${FONTS}*`, requestStage: 'Request' })
    // The shatter's file, which fails unless the check lets it load (see open).
    if (!this.#shatter)
      patterns.push(
        { urlPattern: '*/shatter.ts*', requestStage: 'Request' },
        { urlPattern: '*/shatter-*.js*', requestStage: 'Request' },
      )
    // Every request of the page's own, which #paused fails, holds or lets go.
    if (this.#failing || this.#holding) patterns.push({ urlPattern: '*', requestStage: 'Request' })
    // Answers still being rewritten go through first: switching interception off drops them.
    await Promise.all(this.#answering)
    return patterns.length ? this.send('Fetch.enable', { patterns }) : this.send('Fetch.disable')
  }

  /**
   * Ends Chrome. Then throws if the page asked a recorded browser for anything with no recording
   * that no waitFor() has thrown for: in after(), that fails the file.
   */
  async close() {
    Browser.#open.delete(this)
    Browser.#closedSeen ||= this.#shatterSeen
    this.#socket.close()
    await stop(this.#chrome, this.profile)
    this.#throwMisses()
  }
}

const exited = (chrome: ChildProcess) => chrome.exitCode !== null || chrome.signalCode !== null

/** Ends Chrome, waits until it has gone, and deletes its throwaway profile. */
async function stop(chrome: ChildProcess, profile: string) {
  // With no pid, Chrome never ran, and there may never be an exit event to wait for.
  if (chrome.pid !== undefined && !exited(chrome)) {
    chrome.kill()
    await once(chrome, 'exit')
  }
  rmSync(profile, { recursive: true, force: true })
}
