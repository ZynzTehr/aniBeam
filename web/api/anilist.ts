// Vercel Web Standard CDN-cached proxy for allowlisted, shared AniList catalog queries.
// Only GET requests for low-cardinality catalog operations (trending, eras, mood pools, single
// titles) pass through here so Vercel's CDN shields shared Wi-Fi / classroom networks from
// AniList's 30 req/min/IP limit. High-cardinality search and per-user My List queries stay direct
// from the browser so they cannot exhaust this function's shared egress IP.
//
// Kept self-contained (zero relative .ts imports) because Vercel's Node ESM runtime compiles
// web/api/*.ts individually without rewriting .ts import extensions. Strict parity with
// web/src/features/anime/catalog.ts is enforced by web/src/lib/anilist-proxy.test.ts.

type Variables = Record<string, string | number | number[]>
type Era = { id: string; variables: Variables }

const SAFE = 'isAdult: false, genre_not_in: ["Hentai"]'

const CARD = `id title { romaji english native } coverImage { extraLarge large color } bannerImage
  genres averageScore format episodes season seasonYear studios(isMain: true) { nodes { name } }
  nextAiringEpisode { episode airingAt } description(asHtml: false) duration
  tags { name rank isAdult isGeneralSpoiler isMediaSpoiler } trailer { id site }`

const TRENDING = `Page(perPage: 20) { media(type: ANIME, sort: TRENDING_DESC, countryOfOrigin: "JP", ${SAFE}) { ${CARD} } }`
const ERA_VARIABLES =
  '$from: FuzzyDateInt, $to: FuzzyDateInt, $status: MediaStatus, $notStatus: MediaStatus'
const ERA = `Page(perPage: 20) { media(type: ANIME, sort: POPULARITY_DESC, countryOfOrigin: "JP", startDate_greater: $from, startDate_lesser: $to, status: $status, status_not: $notStatus, ${SAFE}) { ${CARD} } }`
const SEASONS = 'relations { edges { relationType(version: 2) node { id type } } }'

const poolPage = (page: number) =>
  `Page(page: ${page}, perPage: 50) { pageInfo { hasNextPage } media(type: ANIME, sort: POPULARITY_DESC, countryOfOrigin: "JP", popularity_greater: 1000, startDate_greater: $from, startDate_lesser: $to, status: $status, status_not: $notStatus, ${SAFE}) { ${CARD} ${SEASONS} } }`

const QUERIES = {
  trending: `query { ${TRENDING} }`,
  era: `query (${ERA_VARIABLES}) { ${ERA} }`,
  firstVisit: `query (${ERA_VARIABLES}) { trending: ${TRENDING} era: ${ERA} }`,
  pool: `query (${ERA_VARIABLES}) { p1: ${poolPage(1)} p2: ${poolPage(2)} }`,
  decadeWithPool: `query (${ERA_VARIABLES}) { era: ${ERA} p1: ${poolPage(1)} p2: ${poolPage(2)} }`,
  poolPage3: `query (${ERA_VARIABLES}) { p3: ${poolPage(3)} }`,
  title: `query ($id: Int) { Media(id: $id, type: ANIME, ${SAFE}) { ${CARD} status } }`,
}

const decade = (year: number): Era => ({
  id: `${year}s`,
  variables: { from: year * 10000 - 1, to: (year + 10) * 10000, notStatus: 'NOT_YET_RELEASED' },
})

const ERAS: Era[] = [
  {
    id: 'pre-1970',
    variables: { from: 10000000, to: 19700000, notStatus: 'NOT_YET_RELEASED' },
  },
  ...[1970, 1980, 1990, 2000, 2010, 2020].map(decade),
  { id: 'upcoming', variables: { status: 'NOT_YET_RELEASED' } },
]

const FIRST_ERA = ERAS.find((era) => era.id === '1990s')!

const UPSTREAM = 'https://graphql.anilist.co'
const UPSTREAM_TIMEOUT_MS = 12_000
const TITLE_ID = /^[1-9]\d{0,8}$/
const ERA_BY_ID = new Map(ERAS.map((era) => [era.id, era]))

const SHORT_TTL = 1_800 // 30 minutes (trending & firstVisit)
const LONG_TTL = 21_600 // 6 hours (decades, pools, titles)
const STALE_TTL = 86_400 // 24 hours stale-while-revalidate

const NO_STORE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'CDN-Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

type ResolvedOp = {
  query: string
  variables: Variables
  ttlSeconds: number
}

/** Resolves and validates an allowlisted catalog query from URL search params. */
export function resolveCatalogRequest(searchParams: URLSearchParams): ResolvedOp | null {
  const op = searchParams.get('op')
  if (op === 'trending') {
    return { query: QUERIES.trending, variables: {}, ttlSeconds: SHORT_TTL }
  }
  if (op === 'firstVisit') {
    return { query: QUERIES.firstVisit, variables: FIRST_ERA.variables, ttlSeconds: SHORT_TTL }
  }
  if (op === 'era' || op === 'pool' || op === 'decadeWithPool' || op === 'poolPage3') {
    const eraId = searchParams.get('era')
    const era = eraId ? ERA_BY_ID.get(eraId) : undefined
    if (!era) return null
    return { query: QUERIES[op], variables: era.variables, ttlSeconds: LONG_TTL }
  }
  if (op === 'title') {
    const rawId = searchParams.get('id')
    if (!rawId || !TITLE_ID.test(rawId)) return null
    return { query: QUERIES.title, variables: { id: Number(rawId) }, ttlSeconds: LONG_TTL }
  }
  return null
}

/** Handles GET /api/anilist with strict allowlisting, CDN caching, and uncached error pass-through. */
export async function handleAniListProxy(
  request: Request,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'method-not-allowed' }), {
      status: 405,
      headers: { ...NO_STORE_HEADERS, Allow: 'GET' },
    })
  }

  const url = new URL(request.url, 'https://anibeam.local')
  const resolved = resolveCatalogRequest(url.searchParams)
  if (!resolved) {
    return new Response(JSON.stringify({ error: 'invalid' }), {
      status: 400,
      headers: NO_STORE_HEADERS,
    })
  }

  let upstream: Response
  try {
    upstream = await fetchFn(UPSTREAM, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: resolved.query, variables: resolved.variables }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
  } catch {
    return new Response(JSON.stringify({ errors: [{ message: 'Upstream AniList unreachable' }] }), {
      status: 502,
      headers: NO_STORE_HEADERS,
    })
  }

  const text = await upstream.text()
  const rateHeaders: Record<string, string> = {}
  const reset = upstream.headers.get('X-RateLimit-Reset')
  const remaining = upstream.headers.get('X-RateLimit-Remaining')
  if (reset) rateHeaders['X-RateLimit-Reset'] = reset
  if (remaining) rateHeaders['X-RateLimit-Remaining'] = remaining

  let parsed: { data?: unknown; errors?: unknown[] } | null = null
  try {
    parsed = JSON.parse(text) as { data?: unknown; errors?: unknown[] }
  } catch {
    parsed = null
  }

  // Only cache valid HTTP 200 GraphQL payloads with data and zero errors.
  const cacheable = upstream.ok && parsed !== null && Boolean(parsed.data) && !parsed.errors?.length
  if (!cacheable) {
    const status = upstream.ok ? 502 : upstream.status
    return new Response(
      parsed
        ? text
        : JSON.stringify({ errors: [{ message: `AniList failed (HTTP ${upstream.status})` }] }),
      {
        status,
        headers: { ...NO_STORE_HEADERS, ...rateHeaders },
      },
    )
  }

  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=300, stale-while-revalidate=${STALE_TTL}`,
      'CDN-Cache-Control': `public, max-age=${resolved.ttlSeconds}, stale-while-revalidate=${STALE_TTL}`,
      'X-Content-Type-Options': 'nosniff',
      ...rateHeaders,
    },
  })
}

export async function GET(request: Request): Promise<Response> {
  return handleAniListProxy(request)
}
