// Typed REST client for all 12 Phase 7.5 /admin/* endpoints.
// Bodyless POSTs omit Content-Type and body (matching Fastify 5 + server/src/routes/admin.ts).

export type EffectiveRole = 'owner' | 'admin' | 'user'

export type AdminActionKind =
  | 'hide_message'
  | 'unhide_message'
  | 'dismiss_reports'
  | 'ban_user'
  | 'unban_user'
  | 'grant_admin'
  | 'revoke_admin'

export interface AdminStats {
  openReports: number
  hiddenMessages: number
  activeBans: number
  admins: number
}

export interface AdminMe {
  role: 'owner' | 'admin'
  handle: string | null
  stats: AdminStats
}

export interface ReportDetail {
  id: number
  reason: 'spoiler' | 'abuse' | 'spam' | 'other'
  reporterHandle: string
  reporterBanned: boolean
  createdAt: string
  dismissedAt: string | null
}

export interface ReportedItem {
  id: number
  roomKey: string
  handle: string
  body: string
  spoiler: boolean
  createdAt: string
  hiddenAt: string | null
  authorBanned: boolean
  authorRole: EffectiveRole
  reports: ReportDetail[]
}

export interface AdminUserSummary {
  id: number
  handle: string
  role: EffectiveRole
  createdAt: string
  banned: boolean
  bannedAt: string | null
  bannedUntil: string | null
  bannedReason: string | null
  messageCount: number
  openReportCount: number
}

export interface AdminRoomMessage {
  id: number
  roomKey: string
  handle: string
  authorRole: EffectiveRole
  authorBanned: boolean
  body: string
  spoiler: boolean
  createdAt: string
  hiddenAt: string | null
  openReports: number
}

export interface AdminUserMessage {
  id: number
  roomKey: string
  handle: string
  body: string
  spoiler: boolean
  createdAt: string
  hiddenAt: string | null
  openReports: number
}

export interface AdminActionEntry {
  id: number
  actorHandle: string | null
  action: AdminActionKind
  targetHandle: string | null
  targetMessageId: number | null
  roomKey: string | null
  reason: string | null
  meta: Record<string, unknown> | null
  createdAt: string
}

export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; status: number; error: string; retryAfterMs?: number }

export type TokenProvider = (fresh: boolean) => Promise<string | null>
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

export function createAdminApi(
  baseUrl: string,
  getToken: TokenProvider,
  fetcher: Fetcher = (input, init) => fetch(input, init),
) {
  const origin = baseUrl.replace(/\/+$/, '')

  const parseRetryAfter = (raw: string | null): number | undefined => {
    if (!raw) return undefined
    const trimmed = raw.trim()
    if (/^\d+$/.test(trimmed)) return Math.max(0, Number(trimmed) * 1000)
    const dateMs = Date.parse(trimmed)
    return Number.isNaN(dateMs) ? undefined : Math.max(0, dateMs - Date.now())
  }
  const isOffline = () =>
    typeof navigator !== 'undefined' && (navigator as { onLine?: boolean }).onLine === false

  async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    opts: { body?: unknown; signal?: AbortSignal } = {},
  ): Promise<ApiResult<T>> {
    type RunOutcome = { result: ApiResult<T>; retryToken: boolean }
    const run = async (fresh: boolean): Promise<RunOutcome> => {
      if (opts.signal?.aborted) {
        return {
          result: { ok: false, status: 0, error: 'aborted', retryAfterMs: undefined },
          retryToken: false,
        }
      }
      let token: string | null
      try {
        token = await getToken(fresh)
      } catch (err) {
        if (opts.signal?.aborted) {
          return {
            result: { ok: false, status: 0, error: 'aborted', retryAfterMs: undefined },
            retryToken: false,
          }
        }
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : ''
        if (isOffline()) {
          return {
            result: { ok: false, status: 0, error: 'offline', retryAfterMs: undefined },
            retryToken: false,
          }
        }
        if (code === 'auth/network-request-failed' || err instanceof TypeError || !code) {
          return {
            result: { ok: false, status: 0, error: 'unreachable', retryAfterMs: undefined },
            retryToken: false,
          }
        }
        return {
          result: { ok: false, status: 401, error: 'bad-token', retryAfterMs: undefined },
          retryToken: false,
        }
      }
      if (opts.signal?.aborted) {
        return {
          result: { ok: false, status: 0, error: 'aborted', retryAfterMs: undefined },
          retryToken: false,
        }
      }
      if (!token) {
        return {
          result: { ok: false, status: 401, error: 'sign-in-required', retryAfterMs: undefined },
          retryToken: false,
        }
      }
      const headers: Record<string, string> = { authorization: `Bearer ${token}` }
      const init: RequestInit = { method, headers, signal: opts.signal }
      if (opts.body !== undefined) {
        headers['content-type'] = 'application/json'
        init.body = JSON.stringify(opts.body)
      }
      let res: Response
      try {
        res = await fetcher(`${origin}${path}`, init)
      } catch (err) {
        if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return {
            result: { ok: false, status: 0, error: 'aborted', retryAfterMs: undefined },
            retryToken: false,
          }
        }
        return {
          result: {
            ok: false,
            status: 0,
            error: isOffline() ? 'offline' : 'unreachable',
            retryAfterMs: undefined,
          },
          retryToken: false,
        }
      }
      let parsed: unknown = null
      try {
        parsed = await res.json()
      } catch (err) {
        if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return {
            result: { ok: false, status: 0, error: 'aborted', retryAfterMs: undefined },
            retryToken: false,
          }
        }
        parsed = null
      }
      const isObj = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      if (res.ok && isObj) {
        return { result: { ok: true, data: parsed as T }, retryToken: false }
      }
      const obj = isObj ? (parsed as Record<string, unknown>) : null
      const errCode =
        typeof obj?.error === 'string'
          ? obj.error
          : res.status === 429
            ? 'rate-limited'
            : 'server-error'
      const retryAfterMs =
        typeof obj?.retryAfterMs === 'number'
          ? obj.retryAfterMs
          : res.status === 429
            ? parseRetryAfter(res.headers.get('retry-after'))
            : undefined
      return {
        result: { ok: false, status: res.status, error: errCode, retryAfterMs },
        retryToken: res.status === 401 && errCode === 'bad-token',
      }
    }

    const first = await run(false)
    // Retry once with a fresh token only when the server returned 401 bad-token.
    if (first.retryToken && !opts.signal?.aborted) {
      return (await run(true)).result
    }
    return first.result
  }

  return {
    getMe: (signal?: AbortSignal) => request<AdminMe>('GET', '/admin/me', { signal }),

    getReports: (
      params: { status: 'open' | 'resolved'; before?: number },
      signal?: AbortSignal,
    ) => {
      const qs = new URLSearchParams({ status: params.status })
      if (params.before !== undefined) qs.set('before', String(params.before))
      return request<{ items: ReportedItem[]; nextBefore: number | null }>(
        'GET',
        `/admin/reports?${qs.toString()}`,
        { signal },
      )
    },

    hideMessage: (id: number) =>
      request<{ ok: true; alreadyHidden: boolean; dismissedReports: number }>(
        'POST',
        `/admin/messages/${id}/hide`,
      ),

    unhideMessage: (id: number) =>
      request<{ ok: true; alreadyVisible: boolean; dismissedReports: number }>(
        'POST',
        `/admin/messages/${id}/unhide`,
      ),

    dismissReports: (id: number) =>
      request<{ ok: true; dismissedReports: number }>(
        'POST',
        `/admin/messages/${id}/dismiss-reports`,
      ),

    getRoomMessages: (roomKey: string, before?: number, signal?: AbortSignal) => {
      const qs = before !== undefined ? `?before=${before}` : ''
      return request<{ messages: AdminRoomMessage[]; nextBefore: number | null }>(
        'GET',
        `/admin/rooms/${encodeURIComponent(roomKey)}/messages${qs}`,
        { signal },
      )
    },

    getUsers: (
      params: { q?: string; filter?: 'all' | 'banned' | 'admins'; before?: number } = {},
      signal?: AbortSignal,
    ) => {
      const qs = new URLSearchParams()
      if (params.q) qs.set('q', params.q)
      if (params.filter && params.filter !== 'all') qs.set('filter', params.filter)
      if (params.before !== undefined) qs.set('before', String(params.before))
      const suffix = qs.size > 0 ? `?${qs.toString()}` : ''
      return request<{ users: AdminUserSummary[]; nextBefore: number | null }>(
        'GET',
        `/admin/users${suffix}`,
        { signal },
      )
    },

    getUserMessages: (handle: string, before?: number, signal?: AbortSignal) => {
      const qs = before !== undefined ? `?before=${before}` : ''
      return request<{
        user: AdminUserSummary
        messages: AdminUserMessage[]
        nextBefore: number | null
      }>('GET', `/admin/users/${encodeURIComponent(handle)}/messages${qs}`, { signal })
    },

    banUser: (handle: string, payload: { reason?: string | null; durationHours?: number | null }) =>
      request<{ user: AdminUserSummary }>(
        'POST',
        `/admin/users/${encodeURIComponent(handle)}/ban`,
        { body: payload },
      ),

    unbanUser: (handle: string) =>
      request<{ user: AdminUserSummary }>(
        'POST',
        `/admin/users/${encodeURIComponent(handle)}/unban`,
      ),

    setRole: (handle: string, role: 'admin' | 'user') =>
      request<{ user: AdminUserSummary }>(
        'POST',
        `/admin/users/${encodeURIComponent(handle)}/role`,
        { body: { role } },
      ),

    getActions: (before?: number, signal?: AbortSignal) => {
      const qs = before !== undefined ? `?before=${before}` : ''
      return request<{ actions: AdminActionEntry[]; nextBefore: number | null }>(
        'GET',
        `/admin/actions${qs}`,
        { signal },
      )
    },
  }
}

export type AdminApi = ReturnType<typeof createAdminApi>
