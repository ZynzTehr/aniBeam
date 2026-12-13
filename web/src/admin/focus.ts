// Focus capture and restoration across full viewHost re-renders in /admin.
import type { TabId } from './state.ts'

export interface FocusSnapshot {
  focusId: string | null
  focusKey: string | null
  focusTab: string | null
  selStart: number | null
  selEnd: number | null
}

export function focusByKey(viewHost: HTMLElement, focusKey: string): boolean {
  for (const el of viewHost.querySelectorAll<HTMLElement>('[data-focus-key]')) {
    if (el.dataset.focusKey === focusKey) {
      el.focus()
      return true
    }
  }
  return false
}

export function captureFocus(viewHost: HTMLElement, explicitFocus?: string): FocusSnapshot {
  const focused =
    !explicitFocus &&
    document.activeElement instanceof HTMLElement &&
    viewHost.contains(document.activeElement)
      ? document.activeElement
      : null
  const focusId =
    focused &&
    (focused.id === 'ab-adm-user-search' ||
      focused.id === 'ab-adm-room-key' ||
      focused.id === 'ab-adm-ban-reason' ||
      (import.meta.env.DEV && focused.id === 'ab-adm-dev-name'))
      ? focused.id
      : null
  const focusKey = !focusId ? (focused?.dataset.focusKey ?? null) : null
  const focusTab = !focusId && !focusKey ? (focused?.dataset.tab ?? null) : null
  const selStart = focusId && focused instanceof HTMLInputElement ? focused.selectionStart : null
  const selEnd = focusId && focused instanceof HTMLInputElement ? focused.selectionEnd : null
  return { focusId, focusKey, focusTab, selStart, selEnd }
}

export function restoreFocus(
  viewHost: HTMLElement,
  snap: FocusSnapshot,
  opts: { explicitFocus?: string; activeTab: TabId; isReady: boolean },
): void {
  if (opts.explicitFocus) {
    viewHost.querySelector<HTMLElement>(opts.explicitFocus)?.focus()
    return
  }
  if (snap.focusId) {
    const next = viewHost.querySelector<HTMLInputElement>(`#${snap.focusId}`)
    if (next) {
      next.focus()
      if (typeof snap.selStart === 'number' && typeof snap.selEnd === 'number') {
        try {
          next.setSelectionRange(snap.selStart, snap.selEnd)
        } catch {
          // Some browsers ignore setSelectionRange on certain input types.
        }
      }
    }
    return
  }
  if (snap.focusKey) {
    if (!focusByKey(viewHost, snap.focusKey) && opts.isReady) {
      let recovered = false
      if (snap.focusKey.startsWith('ban-confirm:')) {
        const rest = snap.focusKey.slice('ban-confirm:'.length)
        if (rest.startsWith('user:')) {
          const handle = rest.slice('user:'.length)
          recovered =
            focusByKey(viewHost, `user-ban:${handle}`) ||
            focusByKey(viewHost, `user-history:${handle}`)
        } else if (rest.startsWith('report:')) {
          recovered = focusByKey(viewHost, `report-vis:${rest.slice('report:'.length)}`)
        } else if (rest.startsWith('room:')) {
          recovered = focusByKey(viewHost, `room-vis:${rest.slice('room:'.length)}`)
        }
      }
      if (!recovered) {
        ;(
          viewHost.querySelector<HTMLElement>(
            `#panel-${opts.activeTab} article button[data-focus-key]`,
          ) ?? viewHost.querySelector<HTMLElement>(`[data-tab="${opts.activeTab}"]`)
        )?.focus()
      }
    }
    return
  }
  if (snap.focusTab && snap.focusTab === opts.activeTab) {
    viewHost.querySelector<HTMLElement>(`[data-tab="${snap.focusTab}"]`)?.focus()
  }
}
