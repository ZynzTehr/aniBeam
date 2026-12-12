// Pure-JS lazy entry point for Phase 8 cross-device My List sync (zero React/store/route imports
// so Rolldown keeps index-*.js as a single Brotli stream).
import { io } from 'socket.io-client'
import { chatAddress } from '../../lib/chat.ts'
import type { Account } from '../signin/account.ts'
import { fetchList, pushList } from './api.ts'
import { createSyncEngine, type SyncEngine, type SyncStore } from './engine.ts'
import type { SyncSnapshot } from './types.ts'

const DEV_SIGN_IN = import.meta.env.DEV && import.meta.env.MODE !== 'firebase'
const AUTH_HINT_KEY = 'anibeam:chat:signed-in'

const syncServer = (import.meta.env.DEV ? chatAddress : import.meta.env.VITE_CHAT_API_URL) ?? ''

export const loadAccount = (): Promise<Account> =>
  (DEV_SIGN_IN ? import('../signin/dev.ts') : import('../signin/firebase.ts')).then((file) =>
    file.prepare(),
  )

function remember(signedIn: boolean) {
  try {
    if (signedIn) localStorage.setItem(AUTH_HINT_KEY, '1')
    else localStorage.removeItem(AUTH_HINT_KEY)
  } catch {
    // Blocked storage: sync works for this visit only.
  }
}

export type SyncHost = {
  store: SyncStore
  isChatOpen: () => boolean
  watchChatOpen: (listener: () => void) => () => void
  onSnapshot: (snapshot: SyncSnapshot) => void
}

let engine: SyncEngine | null = null
let wired = false

function getEngine(host: SyncHost): SyncEngine {
  if (!engine) {
    engine = createSyncEngine({
      store: host.store,
      timers: {
        now: () => Date.now(),
        setTimeout: (fn, ms) => window.setTimeout(fn, ms),
        clearTimeout: (id) => window.clearTimeout(id as number),
      },
      remember,
      loadAccount,
      fetchList: (token) => fetchList(syncServer, token),
      pushList: (token, items) => pushList(syncServer, token, items),
      openSocket: (auth) =>
        io(syncServer, {
          autoConnect: false,
          forceNew: true,
          transports: ['websocket', 'polling'],
          tryAllTransports: true,
          auth,
        }),
      isVisible: () => document.visibilityState === 'visible',
      isOnline: () => navigator.onLine,
      isChatOpen: host.isChatOpen,
      onSnapshot: host.onSnapshot,
    })
  }
  if (!wired && typeof window !== 'undefined') {
    wired = true
    const eng = engine
    document.addEventListener('visibilitychange', () => eng.handleVisibility())
    window.addEventListener('online', () => eng.handleOnline())
    window.addEventListener('offline', () => eng.handleOffline())
    host.watchChatOpen(() => eng.handleChatChange())
  }
  return engine
}

/** Starts background sync if signed in; safe to call multiple times. */
export function start(host: SyncHost) {
  const eng = getEngine(host)
  const snap = eng.getSnapshot()
  if (snap.signedIn && (snap.status === 'synced' || snap.status === 'syncing'))
    return Promise.resolve()
  return eng.start()
}

/** Stops background sync without touching the user's local list (e.g. cross-tab sign-out). */
export function stop(host: SyncHost) {
  getEngine(host).stop()
}

/** Attaches a freshly signed-in Account from SyncDialog and runs initial merge immediately. */
export function completeSignIn(account: Account, host: SyncHost) {
  return getEngine(host).attachAccount(account)
}

/** Triggers an immediate pull + push reconcile ("Sync now" / "Try again"). */
export function syncNow(host: SyncHost) {
  return getEngine(host).syncNow()
}

/** Signs out of Google/dev sync while keeping the browser's local My List untouched. */
export function signOut(host: SyncHost) {
  return getEngine(host).signOut()
}
