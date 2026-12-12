// Stylesheet loader for the Option A Top Sync Strip and SyncDialog on /list.
// Loaded by listEntry.ts before ListPage renders so /list has 0 CLS while index.css stays +0 B.
import sheet from './sync.css?url'

let styling: Promise<unknown> | undefined

export function loadSyncSheet() {
  if (typeof document === 'undefined') return Promise.resolve()
  styling ??= new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = sheet
    link.onload = resolve
    link.onerror = () => {
      link.remove()
      styling = undefined
      reject(new Error(`Sync stylesheet didn't load: ${sheet}`))
    }
    document.head.append(link)
  })
  return styling
}
