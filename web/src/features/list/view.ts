import { entryIn, listedIn, type List, type Status } from './store.ts'

// Which of the list's titles My List shows, its view: a tab, Saved or Want to try, and whether only
// those with the heart (spec §3.0). The page's address holds it, as links that change it (the
// plan's D9): /list?tab=want&fav=1, so Back and Forward move between views, and a view can be
// shared.

/** A tab, Saved or Want to try, Favorites only, and 1-based page number. */
export type View = { status: Status; favorites: boolean; page: number }

const PAGE_PARAM = /^[1-9]\d{0,3}$/

/** The view an address's query asks for (?tab=want, &fav=1, &page=2): Saved, all, page 1 by default. */
export function viewOf(search: string): View {
  const query = new URLSearchParams(search)
  const rawPage = query.get('page')
  return {
    status: query.get('tab') === 'want' ? 'WANT' : 'SAVED',
    favorites: query.get('fav') === '1',
    page: rawPage !== null && PAGE_PARAM.test(rawPage) ? Number(rawPage) : 1,
  }
}

/** A view's address, which viewOf reads back: /list, /list?tab=want, /list?tab=want&fav=1&page=2. */
export function viewPath({ status, favorites, page }: View) {
  const query = new URLSearchParams()
  if (status === 'WANT') query.set('tab', 'want')
  if (favorites) query.set('fav', '1')
  if (page > 1) query.set('page', String(page))
  return query.size ? `/list?${query}` : '/list'
}

/** Slices `ids` into a bounded 1-based page of at most `pageSize` items. */
export function pageSlice(ids: number[], page: number, pageSize: number) {
  const total = ids.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(Math.max(1, page), totalPages)
  const start = (currentPage - 1) * pageSize
  const pageIds = ids.slice(start, start + pageSize)
  return { pageIds, currentPage, totalPages, start, end: start + pageIds.length, total }
}

/** Of `ids`, in their order, those `list` has in the view: its tab's, and only hearted ones. */
export const inView = (
  list: List,
  ids: number[],
  { status, favorites }: Pick<View, 'status' | 'favorites'>,
) =>
  ids.filter((id) => {
    const entry = entryIn(list, id)
    return entry?.status === status && (!favorites || entry.favorite)
  })

/** How many titles on the list each tab holds, as its link says ("Saved 12"). */
export function countsIn(list: List): Record<Status, number> {
  const counts = { SAVED: 0, WANT: 0 }
  for (const id of listedIn(list)) counts[list[id].status]++
  return counts
}

/**
 * Of `ids`, in their order, those AniList's answer (`media`) leaves out: a title it no longer has,
 * or one its adult-content guard drops (see QUERIES.list). Only for an answer that came: a failed
 * one leaves out nothing (the page says why it has no titles instead).
 */
export function missing(ids: number[], media: readonly { id: number }[]) {
  const given = new Set(media.map(({ id }) => id))
  return ids.filter((id) => !given.has(id))
}
