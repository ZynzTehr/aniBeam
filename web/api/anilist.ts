// Vercel Web Standard CDN-cached proxy for allowlisted, shared AniList catalog queries.
// Only GET requests for low-cardinality catalog operations (trending, eras, mood pools, single
// titles) pass through here so Vercel's CDN shields shared Wi-Fi / classroom networks from
// AniList's 30 req/min/IP limit. High-cardinality search and per-user My List queries stay direct
// from the browser so they cannot exhaust this function's shared egress IP.
import { ERAS, FIRST_ERA, QUERIES, type Variables } from '../src/features/anime/catalog.ts'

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
