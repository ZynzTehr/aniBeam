// Entry for the lazy My List chunk: awaits sync.css (when chat/sync is enabled in this build)
// before resolving ListPage so the Top Sync Strip renders styled on the first frame with 0 CLS.
import { loadSync } from '../../lib/sync.ts'
import { ListPage } from './ListPage.tsx'

const SYNC_ON = import.meta.env.DEV ? loadSync !== null : !!import.meta.env.VITE_CHAT_API_URL
const loadStyle = !SYNC_ON
  ? null
  : () => import('../sync/sheet.ts').then((mod) => mod.loadSyncSheet())

export function ready() {
  // Reject if sync.css fails to load so sharedLoad retries on the next online visit
  // rather than permanently caching ListPage unstyled.
  return loadStyle ? loadStyle().then(() => ListPage) : Promise.resolve(ListPage)
}
