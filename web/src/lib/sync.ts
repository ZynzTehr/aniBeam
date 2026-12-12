// Tiny always-loaded bridge for lazy Phase 8 cross-device My List sync.
// Signed-out visitors never load features/sync/, Firebase, or socket.io-client, and never contact
// Google or the sync server. In chat-off builds (VITE_CHAT_API_URL unset), Vite dead-code-eliminates
// the dynamic import completely so zero sync chunks ship and the server URL never enters every-visit JS.
import { mergeRemote, read, subscribe } from '../features/list/store.ts'
import type { SyncHost } from '../features/sync/sync.ts'
import { LOCAL_SYNC, type SyncSnapshot, type SyncStatus } from '../features/sync/types.ts'
import { chatAddress } from './chat.ts'

export { LOCAL_SYNC, type SyncSnapshot, type SyncStatus }

/** Shared sign-in presence key written by both Chat and Sync (never holds a token or email). */
export const AUTH_HINT_KEY = 'anibeam:chat:signed-in'

const SYNC_ON = import.meta.env.DEV ? chatAddress !== null : !!import.meta.env.VITE_CHAT_API_URL

type SyncModule = typeof import('../features/sync/sync.ts')
let loadedMod: SyncModule | null = null

/** Loads the lazy sync module on demand (caching loadedMod and clearing any pending online retry). */
export const loadSync = !SYNC_ON
  ? null
  : () =>
      import('../features/sync/sync.ts').then((mod) => {
        clearBootRetry()
        return (loadedMod = mod)
      })

function hasAuthHint() {
  try {
    return localStorage.getItem(AUTH_HINT_KEY) === '1'
  } catch {
    return false
  }
}

function clearAuthHint() {
  try {
    localStorage.removeItem(AUTH_HINT_KEY)
  } catch {
    // Storage blocked.
  }
}

let snapshot: SyncSnapshot =
  SYNC_ON && hasAuthHint()
    ? { status: 'syncing', signedIn: true, waking: false, error: null }
    : LOCAL_SYNC
const listeners = new Set<() => void>()

export const getSyncSnapshot = () => snapshot

export function subscribeSync(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function setSyncSnapshot(next: SyncSnapshot) {
  if (!next.signedIn) cancelSyncBoot()
  if (
    snapshot.status === next.status &&
    snapshot.signedIn === next.signedIn &&
    snapshot.waking === next.waking &&
    snapshot.error === next.error
  )
    return
  snapshot = next
  for (const listener of listeners) listener()
}

// Tracks whether ChatScene is currently mounted (including its episode picker) so Sync pauses its
// Socket.IO connection immediately and avoids ever holding 2 sockets in a classroom.
let chatOpen = false
const chatListeners = new Set<() => void>()

export function setChatOpen(open: boolean) {
  if (chatOpen === open) return
  chatOpen = open
  for (const listener of chatListeners) listener()
}

function watchChatOpen(listener: () => void) {
  chatListeners.add(listener)
  return () => {
    chatListeners.delete(listener)
  }
}

/** Host dependencies injected into the pure-JS sync chunk so it never statically imports React. */
export const syncHost: SyncHost = {
  store: { read, subscribe, mergeRemote },
  isChatOpen: () => chatOpen,
  watchChatOpen,
  onSnapshot: setSyncSnapshot,
}

let bootInFlight = false
let bootWanted = false
let retryListener: (() => void) | null = null

function clearBootRetry() {
  if (retryListener && typeof window !== 'undefined') {
    window.removeEventListener('online', retryListener)
  }
  retryListener = null
}

/** Cancels any pending background boot or online retry (used before manual sign-out). */
export function cancelSyncBoot() {
  bootWanted = false
  clearBootRetry()
}

function stopLoaded() {
  cancelSyncBoot()
  if (loadedMod) loadedMod.stop(syncHost)
  setSyncSnapshot(LOCAL_SYNC)
}

function bootLoaded() {
  if (!loadSync) return
  bootWanted = true
  if (bootInFlight) return
  if (loadedMod) {
    if (!snapshot.signedIn)
      setSyncSnapshot({ status: 'syncing', signedIn: true, waking: false, error: null })
    void loadedMod.start(syncHost)
    return
  }
  bootInFlight = true
  if (!snapshot.signedIn)
    setSyncSnapshot({ status: 'syncing', signedIn: true, waking: false, error: null })
  void loadSync().then(
    (mod) => {
      bootInFlight = false
      if (bootWanted) void mod.start(syncHost)
    },
    () => {
      bootInFlight = false
      if (!bootWanted) {
        setSyncSnapshot(LOCAL_SYNC)
        return
      }
      const online = typeof navigator === 'undefined' ? true : navigator.onLine
      setSyncSnapshot({
        status: online ? 'error' : 'offline',
        signedIn: true,
        waking: false,
        error: online
          ? 'Couldn’t load sync right now. Changes stay saved here.'
          : 'Offline. Changes stay saved here and sync once you’re back online.',
      })
      if (!retryListener && typeof window !== 'undefined') {
        const retry = () => {
          clearBootRetry()
          if (bootWanted) bootLoaded()
        }
        retryListener = retry
        window.addEventListener('online', retry)
      }
    },
  )
}

/**
 * Called by ChatScene in the same tab when the user signs in or signs out so Sync reacts
 * immediately without needing a reload (even when localStorage is blocked).
 */
export function notifySyncAuth(signedIn: boolean) {
  if (!loadSync) return
  if (signedIn) bootLoaded()
  else stopLoaded()
}

/** Fallback local reset if the user clicks Sign out while offline before sync.ts loaded. */
export function resetSyncLocally() {
  clearAuthHint()
  stopLoaded()
}

let booted = false

/**
 * Boots background sync once if this browser already signed in (via Sync or Chat). For guests who
 * never signed in, downloads zero bytes and makes zero requests; keeps one persistent storage
 * listener for cross-tab sign-in, sign-out, or localStorage.clear().
 */
export function bootSync() {
  if (!loadSync || booted) return
  booted = true
  if (hasAuthHint()) bootLoaded()
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== AUTH_HINT_KEY) return
    if (hasAuthHint()) {
      if (!snapshot.signedIn) bootLoaded()
    } else {
      stopLoaded()
    }
  })
}
