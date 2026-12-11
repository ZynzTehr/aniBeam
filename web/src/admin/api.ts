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

  async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    opts: { body?: unknown; signal?: AbortSignal } = {},
  ): Promise<ApiResult<T>> {
    const run = async (fresh: boolean): Promise<ApiResult<T>> => {
      let token: string | null
      try {
        token = await getToken(fresh)
      } catch {
        return { ok: false, status: 401, error: 'bad-token', retryAfterMs: undefined }
      }
      if (!token) {
        return { ok: false, status: 401, error: 'sign-in-required', retryAfterMs: undefined }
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
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { ok: false, status: 0, error: 'aborted', retryAfterMs: undefined }
        }
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        return {
          ok: false,
          status: 0,
          error: offline ? 'offline' : 'unreachable',
          retryAfterMs: undefined,
        }
      }
      let parsed: Record<string, unknown> | null = null
      try {
        parsed = (await res.json()) as Record<string, unknown>
      } catch {
        parsed = null
      }
      if (res.ok && parsed !== null) {
        return { ok: true, data: parsed as T }
      }
      const errCode = typeof parsed?.error === 'string' ? parsed.error : 'server-error'
      const retryAfterMs =
        typeof parsed?.retryAfterMs === 'number' ? parsed.retryAfterMs : undefined
      return { ok: false, status: res.status, error: errCode, retryAfterMs }
    }

    const first = await run(false)
    if (!first.ok && first.status === 401 && first.error === 'bad-token') {
      return run(true)
    }
    return first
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
