// The signed-in user's chat account, from the chat server over plain HTTP (the Phase 7 plan's PR 4,
// item 2): GET /me says their handle, or null before they pick one, and whether they are banned;
// POST /me/handle picks it, once (server/src/routes/me.ts). The sign-in's token goes in the
// Authorization header alone, never in the address.

import type { Refusal } from './words.ts'

/** A user's chat account, as GET /me answers. */
export type Me = { handle: string | null; banned: boolean }

/**
 * Asks `address` for the account whose token is `token`, or, with `handle`, picks that handle for
 * it: the account as the server answers, or why not.
 */
export async function askMe(
  address: string,
  token: string | null,
  handle?: string,
  fetcher: typeof fetch = fetch,
): Promise<Me | Refusal> {
  if (token === null) return { error: 'sign-in-required' }
  let answer: Response
  try {
    answer = await fetcher(
      `${address}/me${handle === undefined ? '' : '/handle'}`,
      handle === undefined
        ? { headers: { authorization: `Bearer ${token}` } }
        : {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ handle }),
          },
    )
  } catch {
    return { error: navigator.onLine === false ? 'offline' : 'unreachable' }
  }
  const body: unknown = await answer.json().catch(() => null)
  const { handle: picked, banned, error, retryAfterMs } = (body ?? {}) as Record<string, unknown>
  if (answer.ok && (picked === null || typeof picked === 'string') && typeof banned === 'boolean')
    return { handle: picked, banned }
  if (typeof error !== 'string') return { error: 'unreachable' }
  return typeof retryAfterMs === 'number' ? { error, retryAfterMs } : { error }
}
