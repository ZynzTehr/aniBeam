// What keeps the chat lab apart from the visitor's own data, and counts what leaves for AniList's
// API, Google or Firebase. ChatLab.tsx imports it first.
//
// The list: the lab draws the real title card, with its real My List row, but in the lab the
// list's key, anibeam:list:v1, is read and written as anibeam:lab-list, so the visitor's own list
// is never read or touched. main.tsx draws nothing of the app in the lab, so nothing has read the
// list before this runs.
//
// The counter: the lab asks nothing of AniList's API, Google or Firebase (its titles are the
// recordings in titles.ts, its rooms are made up in the page). Covers still load from AniList's
// image server, as on the site; those are images, not API requests.
import { useSyncExternalStore } from 'react'

const LIST = 'anibeam:list:v1'
const LAB_LIST = 'anibeam:lab-list'

const swap = (key: string) => (key === LIST ? LAB_LIST : key)
const storage = Storage.prototype
const { getItem, setItem, removeItem } = storage
storage.getItem = function (this: Storage, key: string) {
  return getItem.call(this, swap(String(key)))
}
storage.setItem = function (this: Storage, key: string, value: string) {
  setItem.call(this, swap(String(key)), value)
}
storage.removeItem = function (this: Storage, key: string) {
  removeItem.call(this, swap(String(key)))
}
addEventListener('storage', (event) => {
  if (event.key !== LAB_LIST) return
  dispatchEvent(
    new StorageEvent('storage', {
      key: LIST,
      oldValue: event.oldValue,
      newValue: event.newValue,
      storageArea: event.storageArea,
    }),
  )
})

// ---------- The request counter ----------

/** Whether an address is AniList's API, or Google's or Firebase's (sign-in's hosts). */
export function counted(url: string) {
  try {
    const { hostname } = new URL(url, location.href)
    return (
      hostname === 'graphql.anilist.co' ||
      /(^|\.)(google|googleapis|gstatic|firebaseapp|firebaseio|web\.app)(\.com)?$/.test(hostname)
    )
  } catch {
    return false
  }
}

let requests = 0
const listeners = new Set<() => void>()
try {
  new PerformanceObserver((list) => {
    const before = requests
    for (const entry of list.getEntries()) if (counted(entry.name)) requests++
    if (requests !== before) listeners.forEach((listener) => listener())
  }).observe({ type: 'resource', buffered: true })
} catch {
  // A browser without resource timing counts nothing; the browser checks read Chrome's own log.
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The requests to AniList's API, Google or Firebase this page has made, kept up to date. */
export const useRequests = () => useSyncExternalStore(subscribe, () => requests)

/** The same count, read once: where a later count starts from (see Sheet.tsx). */
export const requestsSoFar = () => requests
