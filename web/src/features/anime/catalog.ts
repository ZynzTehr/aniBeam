// Shared AniList GraphQL catalog queries and era definitions (zero browser/React dependencies)
// used by both the browser client (queries.ts) and the Vercel CDN-cached proxy (api/anilist.ts).

export type Variables = Record<string, string | number | number[]>

export type Era = { id: string; label: string; variables: Variables }

// Every media query must keep SAFE, which keeps adult titles out (the gacha shows random picks
// to anyone). queries.test.ts fails if any media(...) call in src/ drops it.
export const SAFE = 'isAdult: false, genre_not_in: ["Hentai"]'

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

export const QUERIES = {
  trending: `query { ${TRENDING} }`,
  era: `query (${ERA_VARIABLES}) { ${ERA} }`,
  search: `query ($search: String) { Page(perPage: 20) { media(type: ANIME, sort: SEARCH_MATCH, search: $search, ${SAFE}) { ${CARD} } } }`,
  firstVisit: `query (${ERA_VARIABLES}) { trending: ${TRENDING} era: ${ERA} }`,
  pool: `query (${ERA_VARIABLES}) { p1: ${poolPage(1)} p2: ${poolPage(2)} }`,
  decadeWithPool: `query (${ERA_VARIABLES}) { era: ${ERA} p1: ${poolPage(1)} p2: ${poolPage(2)} }`,
  poolPage3: `query (${ERA_VARIABLES}) { p3: ${poolPage(3)} }`,
  title: `query ($id: Int) { Media(id: $id, type: ANIME, ${SAFE}) { ${CARD} status } }`,
  samples: `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, status: FINISHED, type: ANIME, ${SAFE}) { ${CARD} } } }`,
  list: `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME, ${SAFE}) { ${CARD} } } }`,
}

const decade = (year: number): Era => ({
  id: `${year}s`,
  label: `${year}s`,
  variables: { from: year * 10000 - 1, to: (year + 10) * 10000, notStatus: 'NOT_YET_RELEASED' },
})

export const ERAS: Era[] = [
  {
    id: 'pre-1970',
    label: 'Pre-1970',
    variables: { from: 10000000, to: 19700000, notStatus: 'NOT_YET_RELEASED' },
  },
  ...[1970, 1980, 1990, 2000, 2010, 2020].map(decade),
  { id: 'upcoming', label: 'Upcoming', variables: { status: 'NOT_YET_RELEASED' } },
]

/** The decade the page opens on. A first visit asks for it in one request with trending. */
export const FIRST_ERA = ERAS.find((era) => era.id === '1990s')!
