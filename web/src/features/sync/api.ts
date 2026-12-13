// HTTP client for Phase 8 cross-device My List sync (GET /me/list and POST /me/list/sync).
import { merge, parseObject, type List } from '../list/model.ts'

export type SyncError =
  | 'sign-in-required'
  | 'bad-token'
  | 'rate-limited'
  | 'list-cap-exceeded'
  | 'invalid'
  | 'server-error'
  | 'offline'
  | 'unreachable'

export type ApiResult<T> =
  { ok: true; items: T } | { ok: false; error: SyncError; retryAfterMs?: number; committed?: List }

export type ApiDeps = {
  fetch?: typeof fetch
  online?: () => boolean
  signal?: AbortSignal
}

/** Max entries per POST /me/list/sync batch (matches server LIST_SYNC_MAX_BATCH = 500). */
export const MAX_BATCH = 500
/** Safe byte ceiling per JSON batch under server's 65,536-byte LIST_SYNC_BODY_LIMIT. */
const MAX_BATCH_BYTES = 50_000

const encoder = new TextEncoder()

function parseItems(body: unknown): List | null {
  if (typeof body !== 'object' || body === null || !('items' in body)) return null
  const raw = (body as { items?: unknown }).items
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  return parseObject(raw)
}

function classifyFailure(status: number, body: unknown, headers: Headers): ApiResult<never> {
  const errObj =
    typeof body === 'object' && body !== null
      ? (body as { error?: unknown; retryAfterMs?: unknown })
      : null
  const code = typeof errObj?.error === 'string' ? errObj.error : ''

  if (status === 401) {
    return { ok: false, error: code === 'sign-in-required' ? 'sign-in-required' : 'bad-token' }
  }
  if (status === 429) {
    let retryAfterMs: number | undefined
    if (typeof errObj?.retryAfterMs === 'number' && Number.isFinite(errObj.retryAfterMs)) {
      retryAfterMs = Math.max(1000, Math.ceil(errObj.retryAfterMs))
    } else {
      const hdr = Number(headers.get('retry-after'))
      if (Number.isFinite(hdr) && hdr > 0) retryAfterMs = Math.max(1000, Math.ceil(hdr * 1000))
    }
    return { ok: false, error: 'rate-limited', ...(retryAfterMs !== undefined && { retryAfterMs }) }
  }
  if (status === 400 && code === 'list-cap-exceeded') {
    return { ok: false, error: 'list-cap-exceeded' }
  }
  if (status === 400 || status === 413 || status === 415) {
    return { ok: false, error: 'invalid' }
  }
  return { ok: false, error: 'server-error' }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

/** Fetches the full synced My List (including delete markers) for the signed-in user. */
export async function fetchList(
  server: string,
  token: string,
  deps: ApiDeps = {},
): Promise<ApiResult<List>> {
  const doFetch = deps.fetch ?? fetch
  const isOnline =
    deps.online ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  let response: Response
  try {
    response = await doFetch(`${server}/me/list`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: deps.signal,
    })
  } catch {
    return { ok: false, error: isOnline() ? 'unreachable' : 'offline' }
  }
  const body = await readJson(response)
  if (!response.ok) return classifyFailure(response.status, body, response.headers)
  const items = parseItems(body)
  if (items === null) return { ok: false, error: 'server-error' }
  return { ok: true, items }
}

/** Splits `items` into deterministic batches of <=500 entries and <=50 KB JSON each. */
function chunkItems(items: List): List[] {
  const entries = Object.entries(items)
  if (entries.length === 0) return []
  const batches: List[] = []
  let batch: List = {}
  let count = 0
  let bytes = 12 // {"items":{}}
  for (const [id, entry] of entries) {
    const entryBytes = encoder.encode(`${JSON.stringify(id)}:${JSON.stringify(entry)},`).length
    if (count > 0 && (count >= MAX_BATCH || bytes + entryBytes > MAX_BATCH_BYTES)) {
      batches.push(batch)
      batch = {}
      count = 0
      bytes = 12
    }
    batch[id] = entry
    count++
    bytes += entryBytes
  }
  if (count > 0) batches.push(batch)
  return batches
}

/** Pushes `items` to POST /me/list/sync in sequential <=500-entry batches and returns merged winners. */
export async function pushList(
  server: string,
  token: string,
  items: List,
  deps: ApiDeps = {},
): Promise<ApiResult<List>> {
  const batches = chunkItems(items)
  if (batches.length === 0) return { ok: true, items: {} }
  const doFetch = deps.fetch ?? fetch
  const isOnline =
    deps.online ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine))

  let winning: List = {}
  let committedAny = false
  for (const batch of batches) {
    let response: Response
    try {
      response = await doFetch(`${server}/me/list/sync`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ items: batch }),
        signal: deps.signal,
      })
    } catch {
      return {
        ok: false,
        error: isOnline() ? 'unreachable' : 'offline',
        ...(committedAny && { committed: winning }),
      }
    }
    const body = await readJson(response)
    if (!response.ok) {
      const fail = classifyFailure(response.status, body, response.headers)
      return committedAny && !fail.ok ? { ...fail, committed: winning } : fail
    }
    const items = parseItems(body)
    if (items === null) {
      return {
        ok: false,
        error: 'server-error',
        ...(committedAny && { committed: winning }),
      }
    }
    winning = merge(winning, items)
    committedAny = true
  }
  return { ok: true, items: winning }
}
