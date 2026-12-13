// Append-only moderation audit log tab for the /admin Mod Desk.
import { h, type Child } from './dom.ts'
import { actionBadge, type AdminState, type AdminViewActions } from './state.ts'
import { describeAction, formatClock } from './validate.ts'

export function renderAuditTab(state: AdminState, actions: AdminViewActions): HTMLElement {
  const toolbar = h(
    'div',
    { className: 'ab-adm-toolbar' },
    h(
      'span',
      { className: 'ab-adm-muted' },
      'Append-only log of moderation actions (newest first).',
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'ab-adm-btn',
        'data-focus-key': 'refresh:audit',
        'aria-disabled': state.auditLoading ? 'true' : undefined,
        onClick: () => {
          if (state.auditLoading) return
          actions.loadActiveTab(false)
        },
      },
      state.auditLoading ? 'Loading…' : 'Refresh',
    ),
  )

  let content: Child
  if (state.auditError) {
    content = h('div', { className: 'ab-adm-empty', role: 'alert' }, state.auditError)
  } else if (state.auditLoading && state.auditEntries.length === 0) {
    content = h('div', { className: 'ab-adm-empty' }, 'Loading audit log…')
  } else if (state.auditEntries.length === 0) {
    content = h('div', { className: 'ab-adm-empty' }, 'No moderation actions recorded yet.')
  } else {
    content = h(
      'div',
      null,
      h(
        'div',
        { className: 'ab-adm-audit-list' },
        ...state.auditEntries.map((entry) => {
          const badge = actionBadge(entry.action)
          return h(
            'div',
            { className: 'ab-adm-audit-row', 'data-action-id': String(entry.id) },
            h('span', { className: 'ab-adm-muted' }, formatClock(entry.createdAt)),
            h('strong', null, entry.actorHandle ? `@${entry.actorHandle}` : 'Owner'),
            h('span', null, h('span', { className: badge.cls }, badge.label)),
            h('span', null, describeAction(entry)),
          )
        }),
      ),
      state.auditNextBefore !== null
        ? h(
            'div',
            { className: 'ab-adm-more' },
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': 'more:audit',
                'aria-disabled': state.auditLoading ? 'true' : undefined,
                onClick: () => actions.loadActiveTab(true),
              },
              state.auditLoading ? 'Loading…' : 'Load earlier actions',
            ),
          )
        : null,
    )
  }

  return h(
    'section',
    { id: 'panel-audit', role: 'tabpanel', 'aria-labelledby': 'tab-audit' },
    toolbar,
    content,
  )
}
