// Shared inline Ban Drawer rendered inside a Report, User, or Room card.
import { h } from './dom.ts'
import { BAN_DURATIONS, type AdminState, type AdminViewActions } from './state.ts'
import { reasonLength } from './validate.ts'

export function renderBanDrawer(
  state: AdminState,
  actions: AdminViewActions,
  viewHost: HTMLElement,
): HTMLElement | null {
  if (!state.banDrawer) return null
  const d = state.banDrawer
  const count = reasonLength(d.reason.trim())
  const busy = state.busyKeys.has(`user:${d.handle.toLowerCase()}`)
  const confirmLabel =
    d.durationHours === null
      ? 'Confirm permanent ban'
      : d.durationHours >= 72
        ? `Confirm ${d.durationHours / 24} d ban`
        : `Confirm ${d.durationHours} h ban`

  const describedBy = d.error ? 'ab-adm-ban-count ab-adm-ban-error' : 'ab-adm-ban-count'
  const input = h('input', {
    id: 'ab-adm-ban-reason',
    className: 'ab-adm-input ab-adm-input-grow',
    type: 'text',
    placeholder: 'Optional reason shown in audit log (max 200 chars)',
    value: d.reason,
    'aria-invalid': d.error ? 'true' : undefined,
    'aria-describedby': describedBy,
    onInput: (e: Event) => {
      if (!state.banDrawer) return
      const hadError = state.banDrawer.error !== null
      state.banDrawer.reason = (e.target as HTMLInputElement).value
      state.banDrawer.error = null
      if (hadError) {
        actions.render()
        return
      }
      const counter = viewHost.querySelector('#ab-adm-ban-count')
      if (counter) counter.textContent = `${reasonLength(state.banDrawer.reason.trim())} / 200`
    },
  })

  return h(
    'div',
    {
      className: 'ab-adm-drawer',
      role: 'region',
      'aria-label': `Ban @${d.handle}`,
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          actions.closeBanDrawer(true)
        }
      },
    },
    h(
      'div',
      { className: 'ab-adm-card-top' },
      h(
        'label',
        { className: 'ab-adm-drawer-label', for: 'ab-adm-ban-reason' },
        `Ban @${d.handle} (optional reason shown in audit log)`,
      ),
      h('span', { id: 'ab-adm-ban-count', className: 'ab-adm-muted' }, `${count} / 200`),
    ),
    h(
      'div',
      { className: 'ab-adm-drawer-row' },
      input,
      h(
        'div',
        { className: 'ab-adm-pills', role: 'group', 'aria-label': 'Ban duration' },
        ...BAN_DURATIONS.map((opt) =>
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-pill',
              'data-focus-key': `ban-dur:${opt.hours ?? 'perm'}`,
              'aria-pressed': String(d.durationHours === opt.hours),
              onClick: () => {
                if (!state.banDrawer) return
                state.banDrawer = { ...state.banDrawer, durationHours: opt.hours, error: null }
                actions.render()
              },
            },
            opt.label,
          ),
        ),
      ),
    ),
    d.error
      ? h('p', { id: 'ab-adm-ban-error', className: 'ab-adm-error', role: 'alert' }, d.error)
      : null,
    h(
      'div',
      { className: 'ab-adm-drawer-row' },
      h(
        'button',
        {
          type: 'button',
          className: 'ab-adm-btn ab-adm-btn-danger',
          'data-focus-key': `ban-confirm:${d.key}`,
          'aria-disabled': busy ? 'true' : undefined,
          onClick: () => actions.onConfirmBan(),
        },
        busy ? 'Banning…' : confirmLabel,
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'ab-adm-btn',
          onClick: () => actions.closeBanDrawer(true),
        },
        'Cancel',
      ),
    ),
  )
}
