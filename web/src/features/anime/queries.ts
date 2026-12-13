import { hashKey, queryOptions, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { anilist, AniListError, isRateLimited, type Variables } from '../../lib/anilist.ts'
import { moodScoring } from '../mood/loadScoring.ts'
import { pullable } from '../mood/roll.ts'
import { ERAS, FIRST_ERA, QUERIES, SAFE, type Era } from './catalog.ts'
import { tagsOf, type TagFlags } from './tags.ts'

export { ERAS, FIRST_ERA, QUERIES, SAFE, type Era }

/** One of AniList's tags on a title, with what the card needs to place it (see tags.ts). */
export type Tag = TagFlags & { name: string }

/** The fields the panels, title card and pull need. AniList leaves many of them null. */
export type Media = {
  id: number
  title: { romaji: string; english: string | null; native: string | null }
  coverImage: { extraLarge: string; large: string; color: string | null }
  bannerImage: string | null
  genres: string[]
  averageScore: number | null
  format: string | null
  episodes: number | null
  season: string | null
  seasonYear: number | null
  studios: { nodes: { name: string }[] }
  /** airingAt is a Unix time in seconds, so a cached result never shows a stale countdown. */
  nextAiringEpisode: { episode: number; airingAt: number } | null
  /** AniList's synopsis as text with a few tags of its own markup (see synopsis.ts). */
  description: string | null
  /** Minutes an episode runs. */
  duration: number | null
  /** Only those the card shows (see cardOf): the top few, and the top few spoilers. */
  tags: Tag[]
  /**
   * Where its trailer is: a site's video id. Carried with the lists, like its details, so a card
   * knows at once whether to offer "Watch trailer"; nothing from the site loads before that press
   * (no thumbnail is asked for).
   */
  trailer: { id: string | null; site: string | null } | null
}

/**
 * One title asked for on its own (see titleQuery): Media's fields, and how far it has aired, which
 * a list's copy of a title, opened from the list, doesn't have.
 */
export type Title = Media & { status?: string | null }

/**
 * A title as the cache keeps it: its tags cut to those the card shows, the top 8 and the top 8
 * spoilers, of the 28 a popular title has on average (75 for One Piece). The lists carry each
 * title's details, so that opening one costs no request (AniList allows 30 a minute per IP, and a
 * class on one Wi-Fi shares them), and the cut keeps the saved copy about a third smaller.
 */
export const cardOf = <T extends Media>(media: T): T => {
  const { shown, spoilers } = tagsOf(media.tags)
  return { ...media, tags: [...shown, ...spoilers] }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

type Page = { media: Media[] }

// Spec §2: a screen's lists come in one request, because AniList allows 30 requests a minute
// per IP address and a class on one Wi-Fi shares one. A first visit (nothing saved) needs
// trending and the first decade at the same moment, so while neither has titles yet, each asks
// for both in one request: whichever asks first sends it, and the other joins it while it runs.
// Retries fail and come back together, so they share one request a try too.
let bothRunning: Promise<{ trending: Page; era: Page }> | undefined
const bothLists = () =>
  (bothRunning ??= anilist<{ trending: Page; era: Page }>(
    QUERIES.firstVisit,
    FIRST_ERA.variables,
    undefined,
    'op=firstVisit',
  ).finally(() => (bothRunning = undefined)))

/**
 * True when trending and the first decade are both in the cache with no titles yet. A queryFn
 * called on its own, outside TanStack (as some tests do), has no client and never pairs. The
 * return type is written out because TypeScript can't infer it: the options read here take
 * their type from mediaQuery, which calls this.
 */
const firstVisit = (client?: QueryClient): boolean =>
  [trendingQuery(), eraQuery(FIRST_ERA)].every(({ queryKey }) => {
    const state = client?.getQueryState(queryKey)
    return state !== undefined && state.data === undefined
  })

// The cache key is the exact request (query text and variables), so editing a query
// or an era's dates never shows results saved under the old version.
//
// TanStack cancels a query the user moves away from only if its queryFn read the
// abort signal. The signal is read only while requests are held for a rate limit:
// then a stale request is dropped before it is sent. Otherwise a request AniList
// has already counted finishes and its result is cached for later. The request for both of a
// first visit's lists reads no signal: trending is always on screen, so it is always wanted.
//
// `part` names the list's place in that request, for the lists that can be in it. Whether they
// go together is decided as the request is made, from what the cache holds then, not when the
// options are built: TanStack can start a fetch with an earlier render's options.
const mediaQuery = (
  query: string,
  variables: Variables,
  staleTime: number,
  part?: 'trending' | 'era',
  proxyQuery?: string,
) =>
  queryOptions({
    queryKey: ['anilist', query, variables],
    queryFn: (context) =>
      part && firstVisit(context.client)
        ? bothLists().then((lists) => lists[part].media.map(cardOf))
        : anilist<{ Page: Page }>(
            query,
            variables,
            isRateLimited() ? context.signal : undefined,
            proxyQuery,
          ).then((data) => data.Page.media.map(cardOf)),
    staleTime,
  })

export const trendingQuery = () =>
  mediaQuery(QUERIES.trending, {}, 30 * MINUTE, 'trending', 'op=trending')

export const eraQuery = (era: Era) => {
  const options = mediaQuery(
    QUERIES.era,
    era.variables,
    6 * HOUR,
    era === FIRST_ERA ? 'era' : undefined,
    `op=era&era=${encodeURIComponent(era.id)}`,
  )
  return queryOptions({
    ...options,
    // A first visit's request for both lists goes first (see mediaQuery); otherwise the decade's
    // page asks for its mood pool with it when the pool is wanted (see wantPool).
    queryFn: async (context): Promise<Media[]> =>
      !(era === FIRST_ERA && firstVisit(context.client)) && withPool(context.client, era)
        ? (await sendWithPool(context.client, era)).era.media.map(cardOf)
        : options.queryFn!(context),
  })
}

// AniList search ignores capitals and extra spaces, so "Frieren " and "frieren"
// share one request and one cache entry.
const searchTerm = (term: string) => term.trim().replace(/\s+/g, ' ').toLowerCase()

export const searchQuery = (term: string) =>
  mediaQuery(QUERIES.search, { search: searchTerm(term) }, 6 * HOUR)

/**
 * A title of a decade's mood pool as AniList sends it: a card's fields, and its relations, the
 * titles linked to it (see SEASONS). AniList may leave a relation's title out, as null.
 */
export type PoolAnswer = Media & {
  relations: {
    edges: { relationType: string | null; node: { id: number; type: string | null } | null }[]
  } | null
}

/** A title of a decade's mood pool, as the cache keeps it (see poolTitleOf). */
export type PoolTitle = Media & {
  /** The ids of the anime just before it and just after it: its prequels and sequels. */
  seasons: number[]
}

/** A decade's mood pool: its first two pages of 50, as the cache keeps them (see poolOf). */
export type Pool = {
  /** In AniList's order, the most popular first, with no Ecchi title and none twice. */
  titles: PoolTitle[]
  /** How many titles AniList sent, Ecchi and all: under 100, the decade has no page 3. */
  count: number
  /** Whether AniList has a page 3, from page 2's pageInfo. */
  hasNextPage: boolean
}

/** One page of a pool, as AniList sends it under its alias. */
type PoolPage = { pageInfo: { hasNextPage: boolean }; media: PoolAnswer[] }

// The relations that make another season of the same show (relationType version 2).
const SEASON_LINKS: (string | null)[] = ['PREQUEL', 'SEQUEL']

/**
 * A pool title as the cache keeps it: the tags its card shows (cardOf), and every other tag the
 * mood map names (`moodTags`), spoilers included, as they count toward the score, but not adult
 * ones, which never do; each in AniList's order, so the card still shows the same ones. Of its
 * relations, only the ids of its anime prequels and sequels (seasons). A title has 28 tags on
 * average, 75 for One Piece, and the pool is saved in the browser with the lists, so the rest stay
 * out of the copy.
 */
export function poolTitleOf(
  { relations, ...media }: PoolAnswer,
  moodTags: ReadonlySet<string>,
): PoolTitle {
  const shown = new Set(cardOf(media).tags)
  return {
    ...media,
    tags: media.tags.filter((tag) => shown.has(tag) || (!tag.isAdult && moodTags.has(tag.name))),
    seasons: (relations?.edges ?? []).flatMap(({ relationType, node }) =>
      node?.type === 'ANIME' && SEASON_LINKS.includes(relationType) ? [node.id] : [],
    ),
  }
}

/**
 * A decade's mood pool from AniList's two pages: each title cut (poolTitleOf), each once, and no
 * Ecchi title, which spec §3G keeps out of the mood pool, with what page 3 needs (see Pool).
 */
export function poolOf({ p1, p2 }: { p1: PoolPage; p2: PoolPage }, moodTags: ReadonlySet<string>) {
  const sent = [...p1.media, ...p2.media]
  const ids = sent.map((media) => media.id)
  const titles = pullable(sent.filter((media, i) => ids.indexOf(media.id) === i))
  return {
    titles: titles.map((media) => poolTitleOf(media, moodTags)),
    count: sent.length,
    hasNextPage: p2.pageInfo.hasNextPage,
  } satisfies Pool
}

/**
 * A decade's mood pool's cache key (see poolQuery), which a decade's page reads on its own: built
 * from poolQuery, the page would bring the pool's cut into the JS every visit loads.
 */
const poolKey = (era: Era) => ['anilist', QUERIES.pool, era.variables]

/** A decade's page and its mood pool, as AniList answers decadeWithPool. */
type DecadeAndPool = { era: Page; p1: PoolPage; p2: PoolPage }

// Spec §2 again: a decade picked with a slider set needs its page and its mood pool at the same
// moment, so the two come in one request (decadeWithPool), as a first visit's two lists do. The
// page decides, as it asks: the pool is let ask only once the page's titles are in (the plan's
// section 2), so a page that waited for the pool to ask would always go alone. What a query client
// knows of each decade's pool beyond its cache, by the decade's id: whether it is wanted (see
// wantPool); the request that went for the page and the pool both (see sendWithPool); and whether
// the pool is being asked for on its own.
type Pools = {
  wanted: Set<string>
  shared: Map<string, Shared>
  alone: Set<string>
}

/**
 * A request for a decade's page and its pool, its answer kept until the pool has been cut, or until
 * the pool would no longer be fresh from it (POOL_FRESH after it was sent, `at`).
 */
type Shared = { sent: Promise<DecadeAndPool>; at: number; failed?: true }
const known = new WeakMap<QueryClient, Pools>()
const poolsOf = (client: QueryClient) => {
  let pools = known.get(client)
  if (!pools)
    known.set(client, (pools = { wanted: new Set(), shared: new Map(), alone: new Set() }))
  return pools
}

/**
 * Says a decade's mood pool is wanted, for the visit (the plan's section 2: a slider pressed, the
 * decade changed with a slider set, and so on). Said before the decade's page asks, the page asks
 * for its pool too, in one request (decadeWithPool), and the pool takes its half whenever it asks.
 * The pool asking says so too, for a page that is about to ask again (see poolQuery).
 */
export const wantPool = (client: QueryClient, era: Era) => void poolsOf(client).wanted.add(era.id)

/**
 * Whether a decade's page, asking now, asks for its pool with it: when the pool is wanted, has no
 * answer and isn't being asked for on its own. A query run on its own, outside TanStack (as some
 * tests do), has no client and asks alone.
 */
const withPool = (client: QueryClient | undefined, era: Era) => {
  const pools = client && known.get(client)
  return (
    pools?.wanted.has(era.id) === true &&
    !pools.alone.has(era.id) &&
    client!.getQueryData(poolKey(era)) === undefined
  )
}

/**
 * The request for a decade's page and its pool both, kept for the pool to take its half (see
 * poolQuery). Like the request for a first visit's lists, it reads no abort signal, so leaving the
 * page can't cancel the pool's half. A failed one is marked so, and the page's retry sends another.
 */
function sendWithPool(client: QueryClient, era: Era) {
  const shared: Shared = {
    sent: anilist<DecadeAndPool>(
      QUERIES.decadeWithPool,
      era.variables,
      undefined,
      `op=decadeWithPool&era=${encodeURIComponent(era.id)}`,
    ),
    at: Date.now(),
  }
  shared.sent.catch(() => (shared.failed = true))
  poolsOf(client).shared.set(era.id, shared)
  return shared.sent
}

/** How long a decade's mood pool stays fresh: 6 hours, as a decade's page does. */
const POOL_FRESH = 6 * HOUR

/**
 * A decade's mood pool, its first two pages of 50 in one request (the plan's B1 a), keyed by the
 * decade alone, so no slider's value ever makes a new request. Fresh for 6 hours, as a decade's
 * page is, and kept a day (see keptFor); never asked for again just because the visitor comes back
 * to the tab. The mood map's tags it keeps come with the mood scoring, a file of its own, so alone
 * it waits for that file first: should the file fail to load, the pool fails without spending one
 * of AniList's requests. When the decade's page went with the pool (see wantPool), it takes its
 * half of that request, sent or answered, and keeps it until the file has loaded, so a retry after
 * the file failed sends nothing new either: for 6 hours from when it was sent, after which the
 * pool asks again (see POOL_FRESH).
 */
export const poolQuery = (era: Era) =>
  queryOptions({
    queryKey: poolKey(era),
    queryFn: async (context): Promise<Pool> => {
      const pools = context.client && poolsOf(context.client)
      if (pools) {
        pools.wanted.add(era.id)
        // A half kept for hours (its scoring failed, and Try again came much later) is dated from
        // when its request was sent (see below): past the pool's freshness, the half is let go,
        // and the pool asks again, alone or with a page about to ask.
        const kept = pools.shared.get(era.id)
        if (kept && Date.now() - kept.at >= POOL_FRESH) pools.shared.delete(era.id)
        // A page with no titles yet, or out of date, asks within the page's next task, as the page
        // subscribes its lists in one go, whichever comes first (or retries with the pool, when a
        // request for both failed): it then takes the pool with it. A request sent meanwhile is
        // the pool's too, even if it has already failed: the pool then fails and retries with it.
        const before = pools.shared.get(era.id)
        const page = context.client.getQueryCache().find({ queryKey: eraQuery(era).queryKey })
        if ((!before || before.failed) && page?.isStaleByTime(6 * HOUR))
          await new Promise((resolve) => setTimeout(resolve))
        const shared = pools.shared.get(era.id)
        if (shared && (shared !== before || !shared.failed)) {
          const answer = await shared.sent
          const { MOOD_TAGS } = moodScoring.current ?? (await moodScoring.load())
          if (pools.shared.get(era.id) === shared) pools.shared.delete(era.id)
          // And once TanStack has stored the pool, it is dated from when that request was sent,
          // so a half kept a while (its scoring failed, or the machine was left meanwhile) stays
          // fresh for what is left of its 6 hours, not 6 more.
          const cut = Date.now()
          const { client } = context
          setTimeout(() => {
            if ((client.getQueryState(poolKey(era))?.dataUpdatedAt ?? 0) >= cut)
              client.setQueryData(poolKey(era), (pool) => pool, { updatedAt: shared.at })
          })
          return poolOf(answer, MOOD_TAGS)
        }
        pools.alone.add(era.id)
      }
      try {
        const { MOOD_TAGS } = moodScoring.current ?? (await moodScoring.load())
        const pages = await anilist<{ p1: PoolPage; p2: PoolPage }>(
          QUERIES.pool,
          era.variables,
          isRateLimited() ? context.signal : undefined,
          `op=pool&era=${encodeURIComponent(era.id)}`,
        )
        return poolOf(pages, MOOD_TAGS)
      } finally {
        pools?.alone.delete(era.id)
      }
    },
    staleTime: POOL_FRESH,
    refetchOnWindowFocus: false,
  })

/**
 * A decade's mood pool's page 3 (the plan's A12): its next 50 titles in one request, each cut as
 * the first two pages' are (poolTitleOf), with no Ecchi title. It is asked for only by a roll
 * made with fewer than 10 of the pool's titles left to come up (the one after the roll that left
 * 9), if page 2 said there is a page 3 (Pool.hasNextPage), never by a slider; the caller keeps
 * those titles that the first two pages don't already have. Keyed by the decade alone, fresh as
 * long as the pool.
 */
export const poolPage3Query = (era: Era) =>
  queryOptions({
    queryKey: ['anilist', QUERIES.poolPage3, era.variables],
    queryFn: async (context): Promise<PoolTitle[]> => {
      const { MOOD_TAGS } = moodScoring.current ?? (await moodScoring.load())
      const { p3 } = await anilist<{ p3: PoolPage }>(
        QUERIES.poolPage3,
        era.variables,
        isRateLimited() ? context.signal : undefined,
        `op=poolPage3&era=${encodeURIComponent(era.id)}`,
      )
      return pullable(p3.media).map((media) => poolTitleOf(media, MOOD_TAGS))
    },
    staleTime: POOL_FRESH,
    refetchOnWindowFocus: false,
  })

/**
 * The titles on the visitor's list, by their ids, in one request (spec §3F): at most 50, AniList's
 * page, which the caller picks. The ids are sorted in the key, as numbers, so the same titles saved
 * in another order share one request and one saved answer. Fresh for 6 hours, as airing titles
 * are, and kept 30 days (see keptFor), so My List still shows offline (spec §3H).
 */
export const listQuery = (ids: number[]) => {
  const options = mediaQuery(QUERIES.list, { ids: ids.toSorted((a, b) => a - b) }, 6 * HOUR)
  return queryOptions({
    ...options,
    // Each change to the list makes a new key, and each answer, up to 50 whole titles, would stay
    // its 30 days in the saved copy, pushing useful answers out of it once storage is full. So an
    // answer for the list takes the place of the earlier ones no page is showing.
    queryFn: async (context) => {
      const titles = await options.queryFn!(context)
      const hash = hashKey(context.queryKey)
      context.client?.removeQueries({
        queryKey: ['anilist', QUERIES.list],
        predicate: (query) => query.queryHash !== hash && !query.getObserversCount(),
      })
      return titles
    },
  })
}

/**
 * One title, by its AniList id: a number, as each title's id in the lists is, so a card opened from
 * a list and one opened at its address share the key. TanStack's default staleTime (0) would ask
 * AniList again at each opening: a finished title's details don't change, so they stay fresh for
 * 30 days, and an airing title's (its next episode) for 6 hours. The saved cache keeps them as long
 * (see keptFor), so a finished title opened again at its address within the month asks for nothing.
 */
export const titleQuery = (id: number) =>
  queryOptions({
    queryKey: ['anilist', QUERIES.title, { id }],
    queryFn: (context) =>
      anilist<{ Media: Title }>(
        QUERIES.title,
        { id },
        isRateLimited() ? context.signal : undefined,
        `op=title&id=${id}`,
      ).then((data) => {
        // AniList answers 404 with an error for an id with no anime (anilist() throws it); an
        // answer with no title and no error says the same, so it reads the same.
        if (!data.Media) throw new AniListError('Not Found.', 404)
        return cardOf(data.Media)
      }),
    staleTime: (query) => (query.state.data?.status === 'FINISHED' ? 30 * DAY : 6 * HOUR),
    // A title AniList said it hasn't got isn't asked for again by itself, back on the tab or on a
    // return to its address, as a query with no answer otherwise would be (Try again doesn't offer
    // itself for it either): it would spend a request on the same answer.
    refetchOnWindowFocus: (query) => !isMissing(query.state.error),
    retryOnMount: false,
  })

/**
 * How long the saved cache keeps an answer, from when it came (see lib/queryClient.ts): a title
 * AniList says is finished, 30 days, as its details won't change, and My List's titles 30 days, so
 * the list still shows offline (spec §3H) a month after its last visit; anything else a day, a
 * list or a title still airing (its next episode changes), so a visitor back after a week never
 * sees that week's lists. Not how long an answer stays fresh (staleTime): a trending list out of
 * date after 30 minutes still shows while the page asks for a newer one.
 */
export const keptFor = (queryKey: QueryKey, data: unknown) =>
  queryKey[1] === QUERIES.list ||
  (queryKey[1] === QUERIES.title && (data as Title | undefined)?.status === 'FINISHED')
    ? 30 * DAY
    : DAY

const isMissing = (error: unknown) => error instanceof AniListError && error.status === 404

/** True when `now` refines the search `before` (letters added or removed), not a new search. */
export const isRefinement = (before: string, now: string) => {
  const [a, b] = [searchTerm(before), searchTerm(now)]
  return a !== '' && (b.startsWith(a) || a.startsWith(b))
}
