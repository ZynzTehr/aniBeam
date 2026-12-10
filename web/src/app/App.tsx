import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { coverFan, COVERS } from '../components/coverFan.ts'
import { IntroHero } from '../components/IntroHero.tsx'
import { MangaPage, PANELS } from '../components/MangaPage.tsx'
import { MotionSwitch } from '../components/MotionSwitch.tsx'
import { isPlainClick } from '../components/plainClick.ts'
import { SiteHeader, type NavLink } from '../components/SiteHeader.tsx'
import { Strip } from '../components/Strip.tsx'
import { TitleCard, type OpenTitle } from '../components/TitleCard.tsx'
import { TitleNotice } from '../components/TitleNotice.tsx'
import { loadSamples, samplesFor, useOutage } from '../features/anime/fallback.ts'
import { loaded, loadListPage } from '../features/list/page.ts'
import {
  ERAS,
  eraQuery,
  FIRST_ERA,
  isRefinement,
  searchQuery,
  titleQuery,
  trendingQuery,
  type Era,
  type Media,
} from '../features/anime/queries.ts'
import { PullMachine } from '../features/mood/PullMachine.tsx'
import { isRateLimited } from '../lib/anilist.ts'
import { focusOn, jumpTo, markPointerJumps } from '../lib/jumps.ts'
import { useShatter } from '../features/shatter/load.ts'
import { LANDING_PARTS, startLanding } from '../lib/landing.ts'
import { refetchFailed } from '../lib/queryClient.ts'
import {
  isListPath,
  isMoodPath,
  isOver,
  isTrailer,
  pageBeneath,
  push,
  replace,
  titleIdFrom,
  titlePath,
  usePathname,
  withoutEpisode,
} from '../lib/route.ts'
import { LIST_HREF, startSectionNav } from '../lib/sectionNav.ts'
import { useSteadyList } from '../lib/steadyList.ts'
import { useDebounced } from '../lib/useDebounced.ts'
import {
  cardNote,
  MOOD_DOOR,
  NO_TITLES,
  noteFor,
  NOT_FOUND,
  sampleNote,
  searchStatus,
  titleNote,
} from './status.ts'

const note = (query: UseQueryResult<Media[]>) => noteFor(query, isRateLimited())
// The header's links: the page's three sections, and My List's page, marked current on it. No
// count beside My List (the plan's D12): a number changing width would move the header, which the
// intro's buttons fly into by its links' measured places. On My List the sections' links lead to
// Discover's, at / (/#pull, say), which App goes to itself (see go).
const HEADER_LINKS: NavLink[] = [
  { href: '#ab-trending', label: 'Trending' },
  { href: '#pull', label: 'Pull' },
  { href: '#decades', label: 'Decades' },
  { href: LIST_HREF, label: 'My List' },
]
const HEADER_LINKS_ON_LIST = HEADER_LINKS.map((link) =>
  link.href === LIST_HREF ? { ...link, current: true } : { ...link, href: `/${link.href}` },
)
// A Try again button when a section's last attempt failed (see App's retryFailed).
const retryFor = (query: UseQueryResult<Media[]>, retryFailed: () => void) =>
  query.isError && !query.isFetching ? retryFailed : undefined
// "the 1990s", or "before 1970"
const eraName = (era: Era) => (era.id === 'pre-1970' ? 'before 1970' : `the ${era.label}`)
// No titles yet: one array for every render, as useSteadyList needs.
const EMPTY: Media[] = []

/** AniBeam's page: the intro, this week's trending titles, the pull, and titles by decade. */
export default function App() {
  // Parts of the page land once as they scroll into view (see lib/landing.ts). Started before the
  // browser first draws the page, so no part shows, then hides, then lands.
  useLayoutEffect(() => startLanding(LANDING_PARTS), [])

  // A section link's jump focuses its heading, with the keyboard's ring only when a key made it
  // (see lib/jumps.ts).
  useEffect(() => markPointerJumps(), [])

  // The page's section links (see lib/sectionNav.ts): the header marks the section the visitor is
  // in, and from 900px the intro's buttons dock in the header as it reaches them. Started before
  // the browser first draws the page, so the right set of links shows from the first frame.
  const [currentHref, setCurrentHref] = useState<string | null>(null)
  const appRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLElement>(null)
  const sectionNav = useRef<ReturnType<typeof startSectionNav>>(null)
  useLayoutEffect(() => {
    const header = document.querySelector<HTMLElement>('.ab-top')
    if (!appRef.current || !header) return
    const nav = startSectionNav({
      app: appRef.current,
      header,
      onCurrent: setCurrentHref,
    })
    sectionNav.current = nav
    return () => {
      nav.stop()
      sectionNav.current = null
    }
  }, [])

  // A Try again button when a section's last attempt failed. One press retries every failed
  // section on the page (see refetchFailed). The button hides while retries run, which may
  // first wait out anilist()'s one-minute pause; the status line says so meanwhile.
  const queryClient = useQueryClient()
  const retryFailed = () => void refetchFailed(queryClient)

  // The address says which title's card is open (spec §3.0): /anime/:id, over the page at /. A
  // title opened on the page puts its address in the address bar, as a new history entry, so Back
  // closes the card and Forward opens it again. `opened` is the title last opened on the page, as
  // its list had it, and what opened it, for focus to return to (see below).
  const path = usePathname()
  const addressed = titleIdFrom(path)
  // The page under the card: the address it was opened over, which its history entry keeps with
  // its query (see open), after a reload there too; / under a card opened at its address. With no
  // card, the page at the address.
  const beneath = pageBeneath(path, history.state)
  // My List (/list) takes Discover's place, under a card opened over it too: Discover's lists are
  // left off, as they are asked for here in App, not where they are drawn, so not drawing them
  // would still send their requests.
  const onList = isListPath(beneath)
  // My List's page is a file of its own (see features/list/page.ts), loaded by now on a visit that
  // starts on it, and most often before it is opened. Else it loads as it is opened, with nothing
  // in its place meanwhile. Should that fail, as offline before it ever loaded, a line says so, in
  // the approved words, with Try again, and it tries again as the connection comes back. It stands
  // in the page's own frame (ab-list), so the page draws with its heading where that one was.
  const [, setListLoaded] = useState(false)
  const [listFailed, setListFailed] = useState(false)
  useEffect(() => {
    if (!onList || loaded.ListPage || listFailed) return
    void loadListPage().then(
      () => setListLoaded(true),
      () => setListFailed(true),
    )
  }, [onList, listFailed])
  useEffect(() => {
    if (!listFailed) return
    const retry = () => setListFailed(false)
    addEventListener('online', retry)
    return () => removeEventListener('online', retry)
  }, [listFailed])
  const [opened, setOpened] = useState<{ media: Media; element: HTMLElement } | null>(null)
  const open: OpenTitle = (media, from) => {
    setOpened({ media, element: from })
    // Back from the title returns to this address without its #fragment, as a link to a section
    // leaves one: returning to a fragment, the browser jumps to it again, scrolling to it and
    // focusing it, so closing the card would lose the visitor's place and focus. The entry keeps
    // the address with its query, as My List's holds its view (?tab=want), which the page under
    // the card shows. Opened while a shared title still loads at its address, before its card
    // shows, the new title takes that address's place, so closing it returns to the page under it,
    // not to the shared title's card, nor to its chat room (?ep=, a card's own), as the page under
    // a card has no chat.
    const over =
      addressed === null
        ? `${path}${location.search}`
        : isOver(history.state)
          ? history.state.over
          : `/${withoutEpisode(location.search)}`
    if (addressed !== null || location.hash) replace(over)
    push(titlePath(media.id), { over })
  }

  // A visit that starts at a title's address opens its card over the page as AniList's answer
  // arrives, or a note in its place if AniList can't give it (see titleNote). Closing either goes
  // Back to the address it was opened over, or, opened at its address, puts / in its place. An
  // address the app doesn't know becomes /, before the browser draws the page. On Vercel none
  // comes this far, not even one that differs from a known one in case, as /LIST: it answers them
  // with the page not found (vercel.json, public/404.html); npm run dev and vite preview send all
  // of them here. /mood, the spec's address for the mood sliders, becomes /#pull, as they live on
  // Discover's pull machine (the plan's D6), and the page, drawn by then, jumps there as the
  // header's Pull does: a new address alone neither scrolls nor moves focus. Replaced, so Back
  // never returns to /mood.
  useLayoutEffect(() => {
    if (isMoodPath(path)) {
      replace(`/${location.search}#pull`)
      jumpTo('pull')
    } else if (path !== '/' && addressed === null && !onList)
      replace(`/${location.search}${location.hash}`)
  }, [path, addressed, onList])
  // A title opened on the page shows its list's copy, at once and again on Forward, with no
  // request. That copy is never saved as AniList's answer for the title: it may be a sample, shown
  // while AniList can't be reached, or older than an answer saved for it.
  const fromList = opened && opened.media.id === addressed ? opened.media : undefined
  const title = useQuery({
    ...titleQuery(addressed ?? 0),
    enabled: addressed !== null && !fromList,
  })
  const shownMedia = addressed !== null ? (fromList ?? title.data) : undefined
  // Where the card grows from: what opened it, where that is now, or, opened at its address, the
  // middle of the screen. Measured once each time a card opens, and forgotten as it closes, so the
  // same title opened again is measured again, as the page renders, as in useOutage, so the card
  // gets it from the start.
  const [growth, setGrowth] = useState<{ id: number; from: DOMRect } | null>(null)
  if (!shownMedia && growth) setGrowth(null)
  if (shownMedia && growth?.id !== shownMedia.id)
    setGrowth({
      id: shownMedia.id,
      from:
        fromList && opened?.element.isConnected
          ? opened.element.getBoundingClientRect()
          : new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0),
    })
  const card =
    shownMedia && growth?.id === shownMedia.id ? { media: shownMedia, from: growth.from } : null
  // However the card goes, focus returns to what opened it. The dialog does that itself as it
  // closes (Close, Esc), but Back takes it off the page while it is open, and focus then falls to
  // the start of the page, losing a keyboard user's place. So then, focus goes back to what opened
  // it, or, if that has left the page (a search cleared between Back and Forward, samples giving way
  // to AniList's titles), to that title's link elsewhere on the page. Before the browser draws the
  // page.
  const shown = card?.media.id ?? null
  const lastShown = useRef<number | null>(null)
  const closedItself = useRef(false)
  useLayoutEffect(() => {
    const id = lastShown.current
    lastShown.current = shown
    const itself = closedItself.current
    closedItself.current = false
    if (shown !== null || id === null || itself || opened?.media.id !== id) return
    if (document.activeElement && document.activeElement !== document.body) return
    const back = opened.element.isConnected
      ? opened.element
      : document.querySelector<HTMLElement>(`#main a[href="${titlePath(id)}"]`)
    back?.focus({ preventScroll: true })
  }, [shown, opened])
  // Once a note has shown for an address, it stays while AniList is asked again, as Try again or a
  // retry does, until the title arrives: TanStack forgets the failure of a query with no answer as
  // it tries again, so titleNote reads a plain first load, which shows nothing, and the note, with
  // the focus Try again handed it, would go. Set as the page renders, as in useOutage.
  const titleSays = addressed !== null && !fromList ? titleNote(title, isRateLimited()) : null
  const [noted, setNoted] = useState<number | null>(null)
  if (titleSays && noted !== addressed) setNoted(addressed)
  const missing =
    titleSays ??
    (addressed !== null && noted === addressed && !shownMedia ? 'Trying AniList again…' : null)
  // A card opened at its address keeps its title while AniList holds up a newer answer for it, as
  // for an airing title saved over 6 hours ago, and says why, as the note in its place would (see
  // cardNote), with Try again once the tries end. A card opened from a list asks for nothing.
  const cardSays = addressed !== null && !fromList ? cardNote(title, isRateLimited()) : null
  const retryTitle = () => void title.refetch()
  const close = () => {
    // Closed by itself, the trailer goes Back from its history entry, which the browser does a
    // moment later (see TitleCard). A card that closes meanwhile waits for it: going on, it would
    // put / in place of the trailer's entry, and the trailer's Back would land on the card's own,
    // opening the card again.
    if (isTrailer(history.state)) {
      addEventListener('popstate', close, { once: true })
      return
    }
    closedItself.current = true
    if (isOver(history.state)) history.back()
    else replace('/')
  }

  // What the search box shows, and the part of it to search (see SiteHeader's onSearch).
  const [search, setSearch] = useState({ shown: '', text: '' })
  // Screen readers hear search outcomes from one line that is always on the page.
  const [announcement, setAnnouncement] = useState('')
  // Debounce every change to the box, then trim what is searched: a typed space, or a letter an
  // input method is still converting, is typing too, so it restarts the pause. An emptied box (its
  // X, Esc, AniBeam) has nothing to wait for: the results go at once, not 300 ms after the text.
  const term = useDebounced(search, 300, (box) => !box.text).text.trim()
  // Results show on Discover, not on My List: a search typed there goes to /, as a new history
  // entry, so Back returns to My List, and shows its results there (the plan's D11). Only as the
  // search starts or changes: back on My List with a search still in the box, the page stays My
  // List until the box changes again. Before the browser draws the page, so My List never shows
  // the results.
  const searching = term.length >= 2 && !onList
  const searched = useRef(term)
  useLayoutEffect(() => {
    const changed = searched.current !== term
    searched.current = term
    if (changed && term.length >= 2 && onList && addressed === null) push('/', null)
  }, [term, onList, addressed])

  // The page opens on FIRST_ERA, which a first visit asks AniList for in one request with
  // trending. Arrowing through the decade chips changes the choice once per chip; wait like
  // search does.
  const [eraId, setEraId] = useState(FIRST_ERA.id)
  const shownEraId = useDebounced(eraId, 300)
  const era = ERAS.find((e) => e.id === shownEraId) ?? ERAS[0]

  // Title first: a visit that starts at a title's address asks for that title alone, so a shared
  // link costs AniList one request while its card loads or shows (spec §2), and the page's lists
  // ask for theirs as it closes. Lists saved from an earlier visit still show meanwhile. Titles
  // opened on the page later don't hold the lists: by then they have titles, and holding them would
  // only send a refresh, or a retry of a failed one, as each card closes. Set as the page renders,
  // as in useOutage.
  const [listsWait, setListsWait] = useState(addressed !== null)
  if (listsWait && addressed === null) setListsWait(false)
  const trending = useQuery({ ...trendingQuery(), enabled: !listsWait && !onList })
  // While a new decade loads, the previous decade's titles stay on screen instead of
  // flashing to empty cards.
  const decade = useQuery({
    ...eraQuery(era),
    placeholderData: keepPreviousData,
    enabled: !listsWait && !onList,
  })

  // A section that can't reach AniList shows sample titles instead, labelled (see useOutage):
  // trending the first 9, the strip the open decade's. They load the first time a section needs
  // them, or are null if their file fails to load. They are swapped in here, as the page renders,
  // never put in the query cache, which is saved for a day: they would come back on the next
  // visit as AniList's answer, and pass for fresh.
  const trendingOutage = useOutage(trending)
  const decadeOutage = useOutage(decade)
  const wantSamples = trendingOutage || decadeOutage
  const [samples, setSamples] = useState<Media[] | null>()
  useEffect(() => {
    if (wantSamples) void loadSamples().then(setSamples, () => setSamples(null))
  }, [wantSamples])
  const trendingSamples = useMemo(
    () => (trendingOutage && samples ? samples.slice(0, 9) : []),
    [trendingOutage, samples],
  )
  const decadeSamples = useMemo(
    () => (decadeOutage && samples ? samplesFor(samples, era) : []),
    [decadeOutage, samples, era],
  )

  // A refresh that reorders trending's panels, or the intro's covers, waits while they are on
  // screen, and shows once they have left it (spec §3H, see useSteadyList). Only AniList's titles
  // wait: the samples give way to them at once. Each hold compares the titles its component shows,
  // so it counts them as the component does: a count of App's own could miss a change in view.
  const [trendingTitles, trendingRef] = useSteadyList(trending.data ?? EMPTY, PANELS)
  // The intro's cover fan, picked as IntroHero picks it. useMemo keeps it one array until
  // trending changes, as useSteadyList needs. The covers are only decoration, so a refresh with
  // no titles, which empties the panels, leaves them: on a phone the fan sits above the headline,
  // and its place would close up.
  const covers = useMemo(() => coverFan(trending.data ?? EMPTY), [trending.data])
  const [introCovers, introRef] = useSteadyList(covers, COVERS, { keepWhenEmpty: true })

  const trendingShown = trending.data ? trendingTitles : trendingSamples
  const decadeShown = decade.data ?? decadeSamples
  // Which list the strip shows, so it opens each new one at Ch.1 (see Strip's list): a decade's
  // titles, or its samples, which are another list. A newly picked decade's list takes over once
  // its titles or samples arrive, not while the last one's stand in for them. A refresh of the
  // decade on screen is the same list, even one that reorders the titles. Set as the page renders,
  // as in useOutage, so the strip gets the new list and its titles together.
  const pickedList = decadeSamples.length ? `${era.id} samples` : era.id
  const [decadeList, setDecadeList] = useState(pickedList)
  if (!decade.isPlaceholderData && decadeList !== pickedList) setDecadeList(pickedList)

  // The intro's buttons, for the section links: none while searching, as results take its place,
  // nor on My List, which has no intro.
  useLayoutEffect(() => {
    sectionNav.current?.intro(searching || onList ? null : actionsRef.current)
  }, [searching, onList])

  // AniBeam and My List's links go to their page with no new page, on a plain click, as a link on
  // My List does: a new history entry, so Back returns, drawn at once and shown from its top.
  // AniBeam empties the search too, as the app loaded again did. On My List, a section's link
  // (/#pull) goes to Discover the same way, and jumps to its heading once Discover has drawn, as
  // the link does there: followed by the browser, a new page would draw the section only after
  // the browser's own jump. Any other click (a new tab, say) is the browser's. Going to the top is
  // a jump too, which the section links tell apart from a visitor's scroll: the intro's buttons
  // swap in at once, with no flight down from the header.
  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    const to = event.currentTarget.getAttribute('href')!
    flushSync(() => {
      if (to === '/') setSearch({ shown: '', text: '' })
      if (to !== `${location.pathname}${location.search}${location.hash}`) push(to, null)
    })
    const [, section] = to.split('#')
    if (section) jumpTo(section, event.nativeEvent)
    else {
      scrollTo({ top: 0, behavior: 'instant' })
      sectionNav.current?.jumped()
    }
    if (to === LIST_HREF && !focusOn('ab-list', event.nativeEvent))
      arrival.current = event.nativeEvent
  }

  // My List's links hand focus to its heading, as a section's link does to its own, so that the
  // keyboard goes on from there and a screen reader says where it is: the intro's goes with the
  // intro as it is followed, and focus would fall to the page's start. Once the page has drawn,
  // should its file still be loading as it opens.
  const arrival = useRef<globalThis.MouseEvent>(null)
  useLayoutEffect(() => {
    if (arrival.current && (!onList || focusOn('ab-list', arrival.current))) arrival.current = null
  })

  // The intro's cards break into trending's panels as the page scrolls (see features/shatter),
  // wherever the intro shows, held still while a title's card or its notice covers the page.
  useShatter(!searching && !onList, card !== null || missing !== null)

  // Search results take the intro's place at the top of the page; bring them into view.
  useEffect(() => {
    if (searching) window.scrollTo({ top: 0 })
  }, [searching])

  return (
    <div ref={appRef} className="ab-app">
      <a className="ab-skip" href="#main">
        Skip to content
      </a>
      {/* The Reduce motion switch sits in the footer, past every title on the page, some 40 Tab
          stops in. This link, in the same place as the one above, takes keyboard users to it. */}
      <a className="ab-skip" href="#reduce-motion">
        Skip to Reduce motion
      </a>
      <SiteHeader
        links={onList ? HEADER_LINKS_ON_LIST : HEADER_LINKS}
        search={search.shown}
        onSearch={(shown, text) => setSearch({ shown, text })}
        currentHref={currentHref}
        onGo={go}
      />
      <main id="main">
        <p role="status" className="sr-only">
          {announcement}
        </p>
        {searching ? (
          <SearchResults
            term={term}
            onOpen={open}
            retryFailed={retryFailed}
            onStatus={setAnnouncement}
            onGo={go}
          />
        ) : onList ? (
          loaded.ListPage ? (
            <loaded.ListPage onOpen={open} covered={card !== null} />
          ) : (
            listFailed && (
              <div className="ab-list">
                <Strip
                  id="ab-list"
                  level="h1"
                  heading="My List"
                  sfx="マイリスト"
                  titles={EMPTY}
                  note={navigator.onLine ? 'Details unavailable' : 'Details unavailable offline'}
                  onRetry={() => setListFailed(false)}
                  grid
                />
              </div>
            )
          )
        ) : (
          <IntroHero
            titles={trending.data ? introCovers : trendingSamples}
            coversRef={introRef}
            actionsRef={actionsRef}
            // Not once a try has failed or the browser is offline: covers that aren't coming
            // would leave an empty band pushing the buttons off a phone's first screen. The
            // samples' covers are coming, though, until their file fails to load.
            loading={
              trending.isPending &&
              !trending.isPaused &&
              (!trending.failureReason || (trendingOutage && samples === undefined))
            }
            actions={[
              {
                href: '#ab-trending',
                // While the section shows the samples, its heading reads "Fan favorites", so the
                // button that leads there says so too. The header's Trending link stays: it names
                // the section's place in the page.
                label: trendingSamples.length ? 'See fan favorites' : 'See what’s trending',
              },
              { href: '#pull', label: 'Pull a random title' },
              { href: '#decades', label: 'Browse by decade' },
              // My List's page, as in the header: it docks there with the section links.
              { href: LIST_HREF, label: 'My List' },
            ]}
            onGo={go}
          />
        )}
        {/* Discover's sections, not on My List. */}
        {!onList && (
          <>
            <MangaPage
              id="ab-trending"
              heading={trendingSamples.length ? 'Fan favorites' : 'Trending now'}
              sfx="ドン!"
              titles={trendingShown}
              titlesRef={trendingRef}
              // The samples have no rank: they are well-loved titles, not this week's trending.
              ranked={!trendingSamples.length}
              note={
                trendingSamples.length
                  ? sampleNote(
                      'These are fan favorites, not this week’s trending.',
                      trending,
                      isRateLimited(),
                    )
                  : note(trending)
              }
              loading={trending.isPending}
              onRetry={retryFor(trending, retryFailed)}
              onOpen={open}
            />
            {/* The machine holds the decade open below, its titles on the page, then its mood
                pool once wanted: AniList's answer for it, settled, asks for that. Not while a
                title opened at its address holds the lists: a shared link costs one request. */}
            <PullMachine
              era={era}
              titles={decadeShown}
              settled={!listsWait && decade.isSuccess && !decade.isPlaceholderData}
              loading={decade.isFetching}
              standIn={decade.isPlaceholderData}
              outage={decadeOutage}
              onOpen={open}
            />
            <Strip
              id="decades"
              heading="Browse by decade"
              sfx="バーン"
              titles={decadeShown}
              list={decadeList}
              note={
                decadeSamples.length
                  ? sampleNote(
                      `A few fan favorites from ${eraName(era)}, not the full list.`,
                      decade,
                      isRateLimited(),
                    )
                  : note(decade)
              }
              loading={decade.isPending || decade.isPlaceholderData}
              onRetry={retryFor(decade, retryFailed)}
              onOpen={open}
            >
              <fieldset className="ab-eras">
                <legend className="sr-only">Decade</legend>
                {ERAS.map((e) => (
                  <label key={e.id} className="ab-chip">
                    <input
                      type="radio"
                      name="era"
                      value={e.id}
                      checked={eraId === e.id}
                      onChange={() => setEraId(e.id)}
                    />
                    <span>{e.label}</span>
                  </label>
                ))}
              </fieldset>
            </Strip>
          </>
        )}
      </main>
      <footer className="ab-foot">
        <MotionSwitch id="reduce-motion" />
        <p>Data from AniList. AniBeam is not affiliated with AniList.</p>
      </footer>
      {card && (
        <TitleCard
          key={card.media.id}
          media={card.media}
          from={card.from}
          status={cardSays}
          onRetry={cardSays && title.isError && !title.isFetching ? retryTitle : undefined}
          onClose={close}
        />
      )}
      {missing && (
        <TitleNotice
          text={missing}
          // Not for a title that isn't there: asking again finds it no more.
          onRetry={
            missing !== NOT_FOUND && title.isError && !title.isFetching ? retryTitle : undefined
          }
          onClose={close}
        />
      )}
    </div>
  )
}

/**
 * Search results, rendered only while searching. While a search loads, the titles on screen
 * stay only if the visitor is refining their search (isRefinement); a different search, even
 * one typed straight over the last, starts from empty cards. Titles that have left the screen
 * don't come back.
 */
function SearchResults({
  term,
  onOpen,
  retryFailed,
  onStatus,
  onGo,
}: {
  term: string
  onOpen: OpenTitle
  retryFailed: () => void
  /** Receives the screen-reader announcement for this search ('' once it is gone). */
  onStatus: (text: string) => void
  /** Follows a link to a section of Discover, as the header's do (App's go). */
  onGo: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  // Whether the last render showed titles: this search's own, or those of the one it refines.
  // TanStack offers the last search that had titles, even after a different search's empty
  // cards have replaced them.
  const titlesShown = useRef(false)
  const results = useQuery({
    ...searchQuery(term),
    placeholderData: (previous, previousQuery) => {
      const before = (previousQuery?.queryKey[2] as { search?: string } | undefined)?.search
      return titlesShown.current && isRefinement(before ?? '', term) ? previous : undefined
    },
  })
  useLayoutEffect(() => {
    titlesShown.current = Boolean(results.data?.length)
  })
  const status = searchStatus(results, term, isRateLimited())
  useEffect(() => onStatus(status), [status, onStatus])
  useEffect(() => () => onStatus(''), [onStatus])

  // A different search starts from the top of the page, where its heading and loading state
  // show. On wide screens the header stays put, so the box can be typed in from far down the
  // results. Refining a search keeps the visitor's place while some of its titles are in view;
  // typed from below them, the refined titles would change out of sight, so it starts from the
  // top too, even with the results' empty end in view. The same check runs when the refined
  // search's answer takes the place of the titles that stood in for it (isPlaceholderData turns
  // false): fewer titles fill fewer rows, which can end above the view (the results fill at least
  // a screen, so their empty end is all that shows). Only then: a new search's first answer can
  // come late (after anilist()'s pause, a slow connection or a retry), and must leave the page
  // where the visitor has gone since the search took it to the top. Before paint, so no frame
  // shows the old place.
  const lastTerm = useRef(term)
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // In view: a title ends below the header, or below the top of the screen while a phone's
    // header is hidden up it. Each title's list item is measured, not its panel, which pops in
    // from a smaller size.
    const header = document.querySelector('.ab-top')?.getBoundingClientRect().bottom ?? 0
    const titles = box.current?.querySelectorAll('.ab-strip-row:not([aria-hidden]) > li') ?? []
    const inView = Array.from(titles).some(
      (title) => title.getBoundingClientRect().bottom > Math.max(0, header),
    )
    if (!inView || !isRefinement(lastTerm.current, term)) window.scrollTo({ top: 0 })
    lastTerm.current = term
  }, [term, results.isPlaceholderData])
  // A search that found nothing offers the mood sliders (spec §3E): Discover's pull machine, on the
  // same page below the results, which the link jumps to as the header's Pull does, focusing its
  // heading. The line that screen readers hear says the same words, with no link (searchStatus).
  const said = note(results)
  return (
    <div ref={box} className="ab-results">
      <Strip
        id="results"
        // The results take the intro's place, so their heading is the page's h1.
        level="h1"
        heading={`Results for “${term}”`}
        sfx="サーチ!"
        titles={results.data ?? []}
        note={said}
        action={
          said === NO_TITLES && (
            <>
              <a href="/#pull" onClick={onGo}>
                {MOOD_DOOR}
              </a>
              .
            </>
          )
        }
        loading={results.isPending || results.isPlaceholderData}
        onRetry={retryFor(results, retryFailed)}
        onOpen={onOpen}
        live={false}
        grid
      />
    </div>
  )
}
