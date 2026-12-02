// Draft PR 0 only, never merged: writes src/lab/chat/titles.ts, the chat lab's seven titles, cut
// from the browser checks' recorded answers in e2e/anilist/. The app may not import e2e/ (see
// src/app/dependencies.test.ts), so the lab reads a copy, and this script makes that copy. It asks
// AniList for nothing. Run it from web/ with `node scripts/lab-chat-titles.ts`.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { format, resolveConfig } from 'prettier'
import { cardOf, type Title } from '../src/features/anime/queries.ts'

// Each title, the recording it comes from, and why the lab has it. AniList's status comes with a
// title asked for on its own (title-154587.json has Frieren's); a list's copy has none, so for the
// others it is written here, as the title query would answer it (fixed choice 12 asks for it).
const PICKS: { id: number; file: string; status: string; why: string }[] = [
  { id: 154587, file: 'title-154587.json', status: '', why: '28 episodes: the long-series picker' },
  { id: 1, file: 'list-12.json', status: 'FINISHED', why: '26 episodes: one chip each' },
  { id: 21, file: 'list-12.json', status: 'RELEASING', why: 'Episode 1,181 airing: 1,180 rooms' },
  { id: 97940, file: 'list-12.json', status: 'FINISHED', why: '170 episodes, finished' },
  { id: 195516, file: 'list-12.json', status: 'RELEASING', why: 'Episode 4 airing: 3 rooms' },
  { id: 47, file: 'list-12.json', status: 'FINISHED', why: 'A movie: General only' },
  {
    id: 171630,
    file: 'search-one-piece.json',
    status: 'NOT_YET_RELEASED',
    why: 'No format, not yet released: General only',
  },
]

const recordings = new URL('../e2e/anilist/', import.meta.url)

// The first title with `id` anywhere in an answer.
function find(value: unknown, id: number): Title | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = find(item, id)
      if (found) return found
    }
  } else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (record.id === id && typeof record.title === 'object') return record as Title
    for (const item of Object.values(record)) {
      const found = find(item, id)
      if (found) return found
    }
  }
  return undefined
}

const titles = PICKS.map(({ id, file, status, why }) => {
  const title = find(JSON.parse(readFileSync(new URL(file, recordings), 'utf8')).body, id)
  if (!title) throw new Error(`${file} has no title ${id}`)
  return { ...cardOf(title), status: status || title.status || null, why }
})

const file = fileURLToPath(new URL('../src/lab/chat/titles.ts', import.meta.url))
const source = `// Draft PR 0 only, never merged. Written by scripts/lab-chat-titles.ts from the browser checks'
// recorded answers: run it again rather than edit this file. \`why\` says what each title shows.
import type { Title } from '../../features/anime/queries.ts'

export type LabTitle = Title & { why: string }

export const TITLES: LabTitle[] = ${JSON.stringify(titles, null, 2)}
`
writeFileSync(file, await format(source, { ...(await resolveConfig(file)), filepath: file }))
console.log(`wrote ${titles.length} titles to ${file}`)
