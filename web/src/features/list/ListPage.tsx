import { useIsRestoring, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'
import { heldUp, noteFor } from '../../app/status.ts'
import { isPlainClick } from '../../components/plainClick.ts'
import { Strip } from '../../components/Strip.tsx'
import type { OpenTitle } from '../../components/TitleCard.tsx'
import { isRateLimited } from '../../lib/anilist.ts'
import { jumpTo } from '../../lib/jumps.ts'
import { isListPath, isOver, push, titlePath, watchPath } from '../../lib/route.ts'
import {
  cancelSyncBoot,
  getSyncSnapshot,
  loadSync,
  resetSyncLocally,
  subscribeSync,
  syncHost,
  type SyncSnapshot,
} from '../../lib/sync.ts'
import { loadSamples, useOutage } from '../anime/fallback.ts'
import { listQuery, type Media } from '../anime/queries.ts'
import type { Account } from '../signin/account.ts'
import { SyncDialog } from '../sync/SyncDialog.tsx'
import { nextLine, noted, said as saidAfter } from './said.ts'
import {
  entryIn,
  getRemoteTick,
  getSnapshot,
  listedIds,
  listedIn,
  removeAll,
  restore,
  subscribe,
  type Entry,
  type List,
} from './store.ts'
import { countsIn, inView, missing, pageSlice, viewOf, viewPath, type View } from './view.ts'

const SYNC_ON = import.meta.env.DEV ? loadSync !== null : !!import.meta.env.VITE_CHAT_API_URL

// The most titles one request gives: AniList's page (spec §3F). With more on the list, the page
// shows the most lately changed, and says so (the plan's D10).
const PAGE = 50

// What a title's place says with no details to show (see Strip), and what the outage line adds
// while the samples show, in the words the visitor approved in the mockup (the plan's D14).
const OFFLINE = 'Details unavailable offline'
const UNAVAILABLE = 'Details unavailable'
const SAMPLES_FILL = 'Sample titles fill in what they can.'

const TABS = [
  { status: 'SAVED', name: 'Saved' },
  { status: 'WANT', name: 'Want to try' },
] as const

// The query of My List's address, which holds its view (see view.ts): the address's own, or, under
// a title's card opened over My List, the one the card's history entry keeps (see App's open),
// after a reload there too.
const listSearch = () =>
  isListPath(location.pathname)
    ? location.search
    : isOver(history.state)
      ? history.state.over.replace(/^[^?]*/, '')
      : ''

/** What a view shows, as it took it when it opened (see ListPage). */
type Taken = {
  /** The view's address. */
  path: string
  /** Its titles for the current page, in the list's order. */
  ids: number[]
  /** The <=50 ids fetched from AniList for this view/page (whole list when <=50 total). */
  queryIds: number[]
  /** Effective 1-based page number and total pages in this view. */
  currentPage: number
  totalPages: number
  /** Total active items matching this view across all pages. */
  totalInView: number
  /** Those taken off the list since, each with the entry it had, for its Undo (the plan's D7). */
  removed: Record<number, Entry>
  /** The Undo that takes focus once no card is over the page: a new object for each removal. */
  focus: { id: number } | null
}

function take(list: List, view: View, path: string, prevQueryIds?: number[]): Taken {
  const allIds = listedIn(list)
  const viewIds = inView(list, allIds, view)
  const slice = pageSlice(viewIds, view.page, PAGE)
  // Lists with <=50 total titles keep a single AniList query across tab/favorite switches.
  const queryIds =
    allIds.length <= PAGE
      ? prevQueryIds &&
        prevQueryIds.length <= PAGE &&
        allIds.every((id) => prevQueryIds.includes(id))
        ? prevQueryIds
        : allIds
      : slice.pageIds
  return {
    path,
    ids: slice.pageIds,
    queryIds,
    currentPage: slice.currentPage,
    totalPages: slice.totalPages,
    totalInView: slice.total,
    removed: {},
    focus: null,
  }
}

/**
 * Copies of `ids`' titles that AniList's other answers in the cache hold, by id: Discover's lists,
 * searches, a title asked for on its own, or My List's answer for an earlier set of ids. Shown in
 * their places while My List's own answer comes, never saved as it.
 */
function copiesIn(client: QueryClient, ids: number[]) {
  const copies = new Map<number, Media>()
  for (const [, data] of client.getQueriesData<Media[] | Media>({ queryKey: ['anilist'] }))
    for (const media of Array.isArray(data) ? data : data ? [data] : [])
      if (ids.includes(media.id)) copies.set(media.id, media)
  return copies
}

/**
 * My List (spec §3F), at /list, in Discover's place, and under a title's card opened over it.
 * Drawn on its own, as App leaves Discover's lists off here, so the page asks AniList for none of
 * them. Its titles are those saved as it opens, the 50 most lately changed of both tabs (AniList's
 * page), asked for in one request, so its tabs and Favorites only, links that change the address
 * (the plan's D9), show theirs from that one answer. Each view takes its titles as it opens, in
 * the list's order, the most lately changed first ("Recently changed", the plan's D8): an edit
 * from a card opened over the page, a heart or a move, changes neither which titles show nor their
 * order, and asks for nothing (spec §3H); a title taken off the list leaves an Undo in its place
 * (D7). Titles are edited in their card (the plan's D5, L2), whose "Open on AniList" is the spec's
 * "Track on AniList" link (D6). A title AniList's answer leaves out keeps its place, with no
 * details, and the page offers to take such titles off; a failed answer leaves out none. With
 * AniList out of reach, the sample titles fill in theirs (spec §3H), and offline, those with no
 * copy saved say so. `covered` says a title's card is open over the page.
 */
export function ListPage({ onOpen, covered }: { onOpen: OpenTitle; covered: boolean }) {
  // Read first: listedIds reads the saved list again while nothing listens to it, so the snapshot
  // below is the list as saved now.
  const [initialIds] = useState(() => listedIds())
  const list = useSyncExternalStore(subscribe, getSnapshot)
  const remoteTick = getRemoteTick()
  const [seenRemote, setSeenRemote] = useState(remoteTick)
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot)
  const view = viewOf(useSyncExternalStore(watchPath, listSearch))
  const path = viewPath(view)
  // The view's titles as it opened, set as the page renders, as App's useOutage does, so a new
  // view's titles come with its address.
  const [taken, setTaken] = useState(() =>
    take(list, view, path, initialIds.length <= PAGE ? initialIds : undefined),
  )
  let takenReplaced = false
  if (taken.path !== path) {
    takenReplaced = true
    setTaken(take(list, view, path, taken.queryIds))
  } else if (!covered && remoteTick !== seenRemote) {
    takenReplaced = true
    // A remote sync merge updates the visible titles live once uncovered (preserving local edits
    // while a card is open over /list and preserving active Undo slots within AniList's 50-item page).
    setSeenRemote(remoteTick)
    const keptRemoved: Record<number, Entry> = {}
    for (const [key, was] of Object.entries(taken.removed)) {
      const id = Number(key)
      if (!entryIn(list, id)) keptRemoved[id] = was
    }
    const keptIds = Object.keys(keptRemoved)
      .map(Number)
      .sort((a, b) => taken.ids.indexOf(a) - taken.ids.indexOf(b))
      .slice(0, PAGE)
    const allActive = listedIn(list)
    const viewAll = inView(list, allActive, view)
    const slice = pageSlice(viewAll, view.page, PAGE)
    const activePageIds = slice.pageIds.slice(0, Math.max(0, PAGE - keptIds.length))
    const nextViewIds = [...activePageIds]
    for (const id of keptIds) {
      if (nextViewIds.includes(id)) continue
      const prevIdx = taken.ids.indexOf(id)
      const at = prevIdx < 0 ? nextViewIds.length : Math.min(prevIdx, nextViewIds.length)
      nextViewIds.splice(at, 0, id)
    }
    const nextQueryIds =
      allActive.length + keptIds.length <= PAGE
        ? [...allActive, ...keptIds.filter((id) => !allActive.includes(id))]
        : nextViewIds.slice(0, PAGE)
    setTaken({
      path,
      ids: nextViewIds,
      queryIds: nextQueryIds,
      currentPage: slice.currentPage,
      totalPages: slice.totalPages,
      totalInView: slice.total,
      removed: keptRemoved,
      focus: taken.focus,
    })
  }
  const query = useQuery({ ...listQuery(taken.queryIds), enabled: taken.queryIds.length > 0 })
  // The titles AniList's answer left out (see missing): only of an answer that came, never of a
  // failed one (a 500, a refusal), which says nothing about which titles AniList has.
  const left = useMemo(
    () => (query.data ? missing(taken.queryIds, query.data) : []),
    [taken.queryIds, query.data],
  )
  // A title on screen taken off the list keeps its place, with an Undo in it, until the view
  // changes or the page is left, with no timer, as WCAG's rule on time limits asks (the plan's
  // D7). Taken off in the card over the page, its Undo takes focus as the card closes (see below).
  // Track the remoteTick alongside `seen` so a local removal inside a covered card still produces
  // an Undo slot even if an unrelated remote merge arrived while the card was open.
  const [seen, setSeen] = useState({ list, tick: remoteTick })
  if (seen.list !== list) {
    setSeen({ list, tick: remoteTick })
    if (!takenReplaced) {
      const restored = Object.keys(taken.removed)
        .map(Number)
        .filter((id) => Boolean(entryIn(list, id)))
      const gone =
        remoteTick === seen.tick
          ? taken.ids.filter(
              (id) => entryIn(seen.list, id) && !entryIn(list, id) && !left.includes(id),
            )
          : []
      if (restored.length || gone.length) {
        const removed = { ...taken.removed }
        for (const id of restored) delete removed[id]
        for (const id of gone) removed[id] = entryIn(seen.list, id)!
        setTaken({
          ...taken,
          removed,
          focus: gone.length && covered ? { id: gone[0] } : taken.focus,
        })
      }
    }
  }
  // The card hands focus back to the cover that opened it as it closes (see App), but the cover
  // has gone: its Undo takes it, before App looks, or, with the title put back on the list in the
  // card, the new cover in its place, as after Undo. Once for each removal.
  const focused = useRef<Taken['focus']>(null)
  useLayoutEffect(() => {
    if (covered || !taken.focus || focused.current === taken.focus) return
    focused.current = taken.focus
    const { id } = taken.focus
    const target =
      document.querySelector<HTMLElement>(`#main [data-undo="${id}"]`) ??
      document.querySelector<HTMLElement>(`#main .ab-strip-panel[href="${titlePath(id)}"]`)
    target?.focus({ preventScroll: true })
  }, [covered, taken.focus])
  // What a screen reader hears after Undo: a full list, or an edit storage refused (see said.ts).
  // The cover back in its place, which takes focus, says the rest.
  const [said, setSaid] = useState('')
  const undo = (id: number) => {
    // Drawn at once, so that the cover that takes the Undo's place can take its focus too.
    const outcome = flushSync(() => restore(id, taken.removed[id]))
    document
      .querySelector<HTMLElement>(`#main .ab-strip-panel[href="${titlePath(id)}"]`)
      ?.focus({ preventScroll: true })
    setSaid((before) => nextLine(before, noted(outcome)))
  }

  // While My List's answer comes, the titles other answers brought show in their places at once,
  // and an empty card holds each other one's (see Strip). The cache is read once restored.
  const client = useQueryClient()
  const restoring = useIsRestoring()
  const copies = useMemo(
    () => (restoring ? new Map<number, Media>() : copiesIn(client, taken.queryIds)),
    [restoring, client, taken.queryIds],
  )
  const answered = useMemo(
    () => new Map(query.data?.map((media) => [media.id, media])),
    [query.data],
  )
  // AniList out of reach, with no answer saved: the sample titles on the list show in their places
  // (see useOutage), swapped in here, as the page renders, never put in the query cache, as App's
  // are not. They load the first time they are needed, or are null if their file fails to load.
  const outage = useOutage(query)
  const [samples, setSamples] = useState<Media[] | null>()
  useEffect(() => {
    if (outage) void loadSamples().then(setSamples, () => setSamples(null))
  }, [outage])
  const sampled = useMemo(
    () => new Map((outage && samples ? samples : []).map((media) => [media.id, media])),
    [outage, samples],
  )
  // A title with no details to show, and none coming for now: offline, as TanStack holds the
  // request until the connection is back; a failed answer; or AniList out of reach, once the
  // samples have filled in theirs. Else an empty card, as its details are on their way.
  const none = query.isPaused
    ? OFFLINE
    : query.isError || (outage && samples !== undefined)
      ? UNAVAILABLE
      : null
  const shown = taken.ids.filter((id) => entryIn(list, id) || Object.hasOwn(taken.removed, id))
  // Each title's place: AniList's answer, or while it has none, a copy another answer brought, or
  // a sample. A title the answer left out keeps its place, with no details, so nothing moves. One
  // taken off with none shows nothing: there's no cover to put back.
  const titles = shown.flatMap((id): (Media | string | null)[] => {
    const media = query.data ? answered.get(id) : (copies.get(id) ?? sampled.get(id))
    return media ? [media] : entryIn(list, id) ? [query.data ? UNAVAILABLE : none] : []
  })
  // The view's titles the answer left out, which "Remove them" takes off the list, in one edit.
  // Focus, on the button that goes with them, moves to the page's heading, as Try again's does.
  const lost = shown.filter((id) => entryIn(list, id) && left.includes(id))
  const removeLost = (event: MouseEvent<HTMLButtonElement>) => {
    const outcome = removeAll(lost)
    document
      .getElementById('ab-list')
      ?.focus({ preventScroll: !event.currentTarget.matches(':focus-visible') })
    setSaid((before) => nextLine(before, saidAfter(outcome, null)))
  }
  const counts = countsIn(list)
  const empty = !shown.length

  // A plain click on a view's link changes the address, as a new history entry, with no new page.
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    const to = event.currentTarget.getAttribute('href')!
    if (to !== `${location.pathname}${location.search}`) push(to, null)
  }
  const changePage = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return
    const ringShown = event.currentTarget.matches(':focus-visible')
    follow(event)
    scrollTo({ top: 0, behavior: 'instant' })
    document.getElementById('ab-list')?.focus({ preventScroll: !ringShown })
  }
  // Show all takes the empty state it stands in off the page, so focus, on it, moves to the page's
  // heading, as Remove them's does, not to the page's start.
  const showAll = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return
    const ringShown = event.currentTarget.matches(':focus-visible')
    follow(event)
    document.getElementById('ab-list')?.focus({ preventScroll: !ringShown })
  }
  // Browse what's trending goes to Discover with no new page, so offline too, from what is saved,
  // and jumps to its Trending heading once Discover has drawn, as the header's link does there:
  // followed by the browser, a new page would draw Trending only after the browser's own jump.
  const toTrending = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    const to = event.currentTarget.getAttribute('href')!
    flushSync(() => push(to, null))
    jumpTo('ab-trending', event.nativeEvent)
  }
  // Lazy sync dialog + actions for the Option A Top Sync Strip (never loaded for signed-out guests
  // until they click "Sync with Google").
  type SyncMod = Awaited<ReturnType<NonNullable<typeof loadSync>>>
  const [syncMod, setSyncMod] = useState<SyncMod | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [syncLoadError, setSyncLoadError] = useState<string | null>(null)
  const [prevSyncSignedIn, setPrevSyncSignedIn] = useState(sync.signedIn)
  const [focusStatusAfterCrossTab, setFocusStatusAfterCrossTab] = useState(0)
  const syncTriggerRef = useRef<HTMLButtonElement>(null)
  const syncStatusRef = useRef<HTMLDivElement>(null)
  const signOutRef = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<'trigger' | 'status' | null>(null)
  const mountedRef = useRef(true)
  const coveredRef = useRef(covered)
  useLayoutEffect(() => {
    coveredRef.current = covered
  }, [covered])

  // Clear stale load-error banner once sync recovers automatically or auth state changes externally.
  if (
    syncLoadError &&
    (sync.status === 'synced' || sync.status === 'syncing' || sync.signedIn !== prevSyncSignedIn)
  ) {
    setSyncLoadError(null)
  }
  if (sync.signedIn !== prevSyncSignedIn) setPrevSyncSignedIn(sync.signedIn)

  // Clear dialogOpen if another tab signed in or a TitleCard opened over /list so SyncDialog
  // never spontaneously reopens later; move focus to statusRef when cross-tab sign-in closes it.
  if (dialogOpen && (sync.signedIn || covered)) {
    setDialogOpen(false)
    if (sync.signedIn && !covered) setFocusStatusAfterCrossTab((n) => n + 1)
  }

  useLayoutEffect(() => {
    if (focusStatusAfterCrossTab) syncStatusRef.current?.focus({ preventScroll: true })
  }, [focusStatusAfterCrossTab])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Announce subsequent sync status/error changes (never initial mount) via the persistent polite
  // status live region without interrupting typing.
  const currentSyncCopy = SYNC_ON ? syncCopy(sync, syncLoadError) : ''
  const [prevSyncCopy, setPrevSyncCopy] = useState(currentSyncCopy)
  if (SYNC_ON && currentSyncCopy !== prevSyncCopy) {
    setPrevSyncCopy(currentSyncCopy)
    setSaid((before) => nextLine(before, currentSyncCopy))
  }

  useLayoutEffect(() => {
    if (!pendingFocus.current) return
    if (pendingFocus.current === 'trigger') {
      if (sync.signedIn) {
        pendingFocus.current = null
        return
      }
      if (syncTriggerRef.current) {
        pendingFocus.current = null
        syncTriggerRef.current.focus({ preventScroll: true })
      }
      return
    }
    if (syncStatusRef.current) {
      pendingFocus.current = null
      syncStatusRef.current.focus({ preventScroll: true })
    }
  }, [sync.signedIn, dialogOpen])

  const SYNC_LOAD_ERROR = 'Sync couldn’t load right now. Check your connection and try again.'

  const openSyncDialog = () => {
    if (!loadSync) return
    if (syncMod) {
      setSyncLoadError(null)
      if (!getSyncSnapshot().signedIn) setDialogOpen(true)
      return
    }
    void loadSync().then(
      (mod) => {
        if (!mountedRef.current) return
        setSyncLoadError(null)
        setSyncMod(mod)
        if (!getSyncSnapshot().signedIn) setDialogOpen(true)
      },
      () => {
        if (!mountedRef.current || getSyncSnapshot().signedIn) return
        setSyncLoadError(SYNC_LOAD_ERROR)
        setSaid((before) => nextLine(before, SYNC_LOAD_ERROR))
      },
    )
  }

  const handleSyncComplete = (account: Account) => {
    setDialogOpen(false)
    pendingFocus.current = 'status'
    if (syncMod) void syncMod.completeSignIn(account, syncHost)
  }

  const handleSyncClose = () => {
    setDialogOpen(false)
    pendingFocus.current = getSyncSnapshot().signedIn ? 'status' : 'trigger'
  }

  const handleSyncNow = () => {
    if (!loadSync) return
    if (syncMod) {
      setSyncLoadError(null)
      if (
        typeof navigator !== 'undefined' &&
        !navigator.onLine &&
        getSyncSnapshot().status === 'offline'
      ) {
        setSaid((before) => nextLine(before, syncCopy(getSyncSnapshot(), null)))
      }
      void syncMod.syncNow(syncHost)
      return
    }
    void loadSync().then(
      (mod) => {
        if (!mountedRef.current || !getSyncSnapshot().signedIn) return
        setSyncLoadError(null)
        setSyncMod(mod)
        if (
          typeof navigator !== 'undefined' &&
          !navigator.onLine &&
          getSyncSnapshot().status === 'offline'
        ) {
          setSaid((before) => nextLine(before, syncCopy(getSyncSnapshot(), null)))
        }
        void mod.syncNow(syncHost)
      },
      () => {
        if (!mountedRef.current || !getSyncSnapshot().signedIn) return
        setSyncLoadError(SYNC_LOAD_ERROR)
        setSaid((before) => nextLine(before, SYNC_LOAD_ERROR))
      },
    )
  }

  const handleSignOut = () => {
    if (!loadSync) return
    cancelSyncBoot()
    setDialogOpen(false)
    setSyncLoadError(null)
    if (syncMod) {
      pendingFocus.current = 'trigger'
      void syncMod.signOut(syncHost)
      return
    }
    void loadSync().then(
      (mod) => {
        if (mountedRef.current) {
          setSyncMod(mod)
          if (document.activeElement === signOutRef.current) pendingFocus.current = 'trigger'
        }
        void mod.signOut(syncHost)
      },
      () => {
        if (mountedRef.current && document.activeElement === signOutRef.current)
          pendingFocus.current = 'trigger'
        resetSyncLocally()
      },
    )
  }

  const handleSignOutLostFocus = () => {
    pendingFocus.current = 'trigger'
  }

  return (
    <div className="ab-list">
      <title>My List · AniBeam</title>
      <Strip
        id="ab-list"
        level="h1"
        heading="My List"
        sfx="マイリスト"
        titles={titles}
        note={
          !shown.length
            ? null
            : outage && samples
              ? `${heldUp(query, isRateLimited())} ${SAMPLES_FILL}`
              : noteFor(query, isRateLimited())
        }
        loading={titles.includes(null)}
        onRetry={query.isError && !query.isFetching ? () => void query.refetch() : undefined}
        onOpen={onOpen}
        grid
        page={{ tab: view.status, favoritesOnly: view.favorites }}
        inPlaceOf={({ id }) =>
          entryIn(list, id) ? undefined : (
            <UndoSlot id={id} was={taken.removed[id]} onUndo={() => undo(id)} />
          )
        }
      >
        <nav className="ab-list-tabs" aria-label="My List">
          {TABS.map(({ status, name }) => (
            <a
              key={status}
              className="ab-btn"
              href={viewPath({ ...view, status, page: 1 })}
              aria-current={view.status === status ? 'page' : undefined}
              onClick={follow}
            >
              {name} {counts[status]}
            </a>
          ))}
          <a
            className="ab-btn"
            href={viewPath({ ...view, favorites: !view.favorites, page: 1 })}
            aria-current={view.favorites || undefined}
            onClick={follow}
          >
            Favorites only
          </a>
        </nav>
        {SYNC_ON && (
          <SyncStrip
            sync={sync}
            copy={currentSyncCopy}
            hasLoadError={syncLoadError !== null}
            coveredRef={coveredRef}
            triggerRef={syncTriggerRef}
            statusRef={syncStatusRef}
            signOutRef={signOutRef}
            onSignIn={openSyncDialog}
            onSyncNow={handleSyncNow}
            onSignOut={handleSignOut}
            onSignOutLostFocus={handleSignOutLostFocus}
          />
        )}
        <p className="ab-list-order">
          Order: <b>Recently changed</b>
        </p>
        {empty && <Empty view={view} onShowAll={showAll} onTrending={toTrending} />}
      </Strip>
      {SYNC_ON && dialogOpen && !sync.signedIn && !covered && syncMod && (
        <SyncDialog
          loadAccount={syncMod.loadAccount}
          onComplete={handleSyncComplete}
          onClose={handleSyncClose}
        />
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
      <div className="ab-list-foot">
        {taken.totalPages > 1 && (
          <nav className="ab-list-pager" aria-label="List pages">
            {taken.currentPage > 1 ? (
              <a
                className="ab-btn"
                href={viewPath({ ...view, page: taken.currentPage - 1 })}
                onClick={changePage}
              >
                Previous
              </a>
            ) : (
              <button type="button" className="ab-btn" disabled>
                Previous
              </button>
            )}
            <span className="ab-list-page-status">
              Page {taken.currentPage} of {taken.totalPages} ({taken.totalInView} titles)
            </span>
            {taken.currentPage < taken.totalPages ? (
              <a
                className="ab-btn"
                href={viewPath({ ...view, page: taken.currentPage + 1 })}
                onClick={changePage}
              >
                Next
              </a>
            ) : (
              <button type="button" className="ab-btn" disabled>
                Next
              </button>
            )}
          </nav>
        )}
        <p>
          {SYNC_ON && sync.signedIn
            ? !syncLoadError && sync.status === 'synced'
              ? 'Synced with Google across your devices.'
              : 'Changes stay saved in this browser until sync catches up.'
            : 'Saved in this browser only.'}
        </p>
        {/* Last, under the rest, so nothing moves as it comes with AniList's answer. */}
        {lost.length > 0 && (
          <p className="ab-list-lost">
            {lost.length} {lost.length === 1 ? 'title' : 'titles'} couldn’t be shown.{' '}
            <button type="button" className="ab-btn" onClick={removeLost}>
              Remove them
            </button>
          </p>
        )}
      </div>
    </div>
  )
}

function syncCopy(sync: SyncSnapshot, loadError: string | null) {
  if (loadError) return loadError
  if (sync.status === 'synced') return 'Synced with Google across your devices.'
  if (sync.status === 'syncing') {
    return sync.waking
      ? 'Waking up sync server. This can take up to a minute.'
      : 'Syncing your list with Google…'
  }
  if (sync.status === 'offline' || sync.status === 'error') {
    return sync.error ?? 'Offline. Changes stay saved here and sync once you’re back online.'
  }
  return 'Saved in this browser only. Sign in with Google to sync across devices.'
}

/**
 * Action button inside the Top Sync Strip whose unmount cleanup prevents keyboard focus from
 * dropping to document.body during SYNCING or external cross-tab sign-in/out transitions.
 */
function SyncStripButton({
  buttonRef,
  className,
  label,
  onLostFocus,
  onClick,
}: {
  buttonRef?: RefObject<HTMLButtonElement | null>
  className: string
  label: string
  onLostFocus: (ringShown: boolean) => void
  onClick: () => void
}) {
  const localRef = useRef<HTMLButtonElement>(null)
  const ref = buttonRef ?? localRef
  const lostRef = useRef(onLostFocus)
  useLayoutEffect(() => {
    lostRef.current = onLostFocus
  }, [onLostFocus])
  useLayoutEffect(() => {
    const self = ref.current
    return () => {
      if (!self || document.activeElement !== self) return
      lostRef.current(self.matches(':focus-visible'))
    }
  }, [ref])
  return (
    <button ref={ref} type="button" className={className} onClick={onClick}>
      {label}
    </button>
  )
}

/** Option A Top Sync Strip shown under My List's tabs when sync is enabled in this build. */
function SyncStrip({
  sync,
  copy,
  hasLoadError,
  coveredRef,
  triggerRef,
  statusRef,
  signOutRef,
  onSignIn,
  onSyncNow,
  onSignOut,
  onSignOutLostFocus,
}: {
  sync: SyncSnapshot
  copy: string
  hasLoadError: boolean
  coveredRef: RefObject<boolean>
  triggerRef: RefObject<HTMLButtonElement | null>
  statusRef: RefObject<HTMLDivElement | null>
  signOutRef: RefObject<HTMLButtonElement | null>
  onSignIn: () => void
  onSyncNow: () => void
  onSignOut: () => void
  onSignOutLostFocus: () => void
}) {
  const badge = hasLoadError
    ? { text: 'SYNC PAUSED', cls: 'ab-sync-badge ab-sync-badge-warn' }
    : sync.status === 'synced'
      ? { text: 'SYNCED LIVE', cls: 'ab-sync-badge ab-sync-badge-ok' }
      : sync.status === 'syncing'
        ? { text: 'SYNCING', cls: 'ab-sync-badge' }
        : sync.status === 'offline'
          ? { text: 'OFFLINE', cls: 'ab-sync-badge ab-sync-badge-warn' }
          : sync.status === 'error'
            ? { text: 'SYNC PAUSED', cls: 'ab-sync-badge ab-sync-badge-warn' }
            : { text: 'LOCAL ONLY', cls: 'ab-sync-badge' }

  const actionLabel =
    sync.status === 'synced'
      ? 'Sync now'
      : sync.status === 'offline' || sync.status === 'error'
        ? 'Try again'
        : null

  const focusStatus = (ringShown: boolean) => {
    if (!coveredRef.current) statusRef.current?.focus({ preventScroll: !ringShown })
  }

  return (
    <section className="ab-sync-bar" aria-label="Cross-device sync">
      <div ref={statusRef} className="ab-sync-left" tabIndex={-1}>
        <span className={badge.cls}>{badge.text}</span>
        <span>
          <span className="sr-only">: </span>
          {copy}
        </span>
      </div>
      <div className="ab-sync-actions">
        {!sync.signedIn ? (
          <SyncStripButton
            key="sign-in"
            buttonRef={triggerRef}
            className="ab-btn ab-btn-ink"
            label="Sync with Google"
            onLostFocus={(ringShown) => {
              if (getSyncSnapshot().signedIn) focusStatus(ringShown)
            }}
            onClick={onSignIn}
          />
        ) : (
          <>
            {actionLabel && (
              <SyncStripButton
                key="action"
                className="ab-btn"
                label={actionLabel}
                onLostFocus={(ringShown) => {
                  const snap = getSyncSnapshot()
                  if (
                    !snap.signedIn ||
                    (snap.status !== 'synced' &&
                      snap.status !== 'offline' &&
                      snap.status !== 'error')
                  )
                    focusStatus(ringShown)
                }}
                onClick={onSyncNow}
              />
            )}
            <SyncStripButton
              key="sign-out"
              buttonRef={signOutRef}
              className="ab-btn"
              label="Sign out"
              onLostFocus={() => {
                if (!coveredRef.current && !getSyncSnapshot().signedIn) onSignOutLostFocus()
              }}
              onClick={onSignOut}
            />
          </>
        )}
      </div>
    </section>
  )
}

/**
 * The Undo in the place of a title taken off the list (the plan's D7): which tab it left, and Undo,
 * which puts it back as it was (see restore).
 */
function UndoSlot({ id, was, onUndo }: { id: number; was: Entry; onUndo: () => void }) {
  const words = useId()
  const tab = TABS.find(({ status }) => status === was.status)!.name
  return (
    <div className="ab-list-undo">
      <span id={words}>Removed from {tab}.</span>{' '}
      <button
        type="button"
        className="ab-btn"
        data-undo={id}
        aria-describedby={words}
        onClick={onUndo}
      >
        Undo
      </button>
    </div>
  )
}

/** A view with nothing in it: what to say, and where to go next. */
function Empty({
  view,
  onShowAll,
  onTrending,
}: {
  view: View
  onShowAll: (event: MouseEvent<HTMLAnchorElement>) => void
  onTrending: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const tab = TABS.find(({ status }) => status === view.status)!.name
  return (
    <div className="ab-list-empty">
      {view.favorites ? (
        <>
          <p>{`No favorites in ${tab} yet.`}</p>
          <a
            className="ab-btn ab-btn-ink"
            href={viewPath({ ...view, favorites: false, page: 1 })}
            onClick={onShowAll}
          >
            Show all
          </a>
        </>
      ) : (
        <>
          <p>{view.status === 'SAVED' ? 'Nothing saved yet.' : 'Nothing to try yet.'}</p>
          <a className="ab-btn ab-btn-ink" href="/#ab-trending" onClick={onTrending}>
            Browse what’s trending
          </a>
        </>
      )}
    </div>
  )
}
