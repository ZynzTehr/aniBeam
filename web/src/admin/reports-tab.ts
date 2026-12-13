// Reports queue tab for the /admin Mod Desk.
import type { AdminMe } from './api.ts'
import { h, type Child } from './dom.ts'
import { canBanTarget, type AdminState, type AdminViewActions } from './state.ts'
import { formatAge } from './validate.ts'

export function renderReportsTab(
  me: AdminMe,
  state: AdminState,
  actions: AdminViewActions,
  renderBanDrawer: () => HTMLElement | null,
): HTMLElement {
  const activeCount = me.stats.openReports
  const toolbar = h(
    'div',
    { className: 'ab-adm-toolbar' },
    h(
      'div',
      { className: 'ab-adm-pills', role: 'group', 'aria-label': 'Report queue filter' },
      h(
        'button',
        {
          type: 'button',
          className: 'ab-adm-pill',
          'data-focus-key': 'report-status:open',
          'aria-pressed': String(state.reportStatus === 'open'),
          onClick: () => {
            if (state.reportStatus === 'open') return
            state.reportStatus = 'open'
            state.reportItems = []
            state.reportNextBefore = null
            state.banDrawer = null
            actions.loadActiveTab(false)
          },
        },
        `Open queue (${activeCount})`,
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'ab-adm-pill',
          'data-focus-key': 'report-status:resolved',
          'aria-pressed': String(state.reportStatus === 'resolved'),
          onClick: () => {
            if (state.reportStatus === 'resolved') return
            state.reportStatus = 'resolved'
            state.reportItems = []
            state.reportNextBefore = null
            state.banDrawer = null
            actions.loadActiveTab(false)
          },
        },
        'Hidden / Resolved',
      ),
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'ab-adm-btn',
        'data-focus-key': 'refresh:reports',
        'aria-disabled': state.reportLoading ? 'true' : undefined,
        onClick: () => actions.refreshReports(),
      },
      state.reportLoading ? 'Loading…' : 'Refresh',
    ),
  )

  let content: Child
  if (state.reportError) {
    content = h('div', { className: 'ab-adm-empty', role: 'alert' }, state.reportError)
  } else if (state.reportLoading && state.reportItems.length === 0) {
    content = h('div', { className: 'ab-adm-empty' }, 'Loading reports…')
  } else if (state.reportItems.length === 0) {
    content = h(
      'div',
      { className: 'ab-adm-empty' },
      state.reportStatus === 'open'
        ? 'No open reports right now. All clear.'
        : 'No hidden or resolved messages yet.',
    )
  } else {
    const cards = state.reportItems.map((item) => {
      const activeReports = item.reports.filter((r) => !r.dismissedAt && !r.reporterBanned)
      const isHidden = item.hiddenAt !== null
      const drawerKey = `report:${item.id}`
      const openerKey = `ban-open:${drawerKey}`
      const msgBusy = state.busyKeys.has(`msg:${item.id}`)
      const reportNoun = activeReports.length === 1 ? 'REPORT' : 'REPORTS'

      const topBadgeText =
        isHidden && activeReports.length > 0
          ? `${activeReports.length} ${reportNoun} · AUTO-HIDDEN`
          : activeReports.length > 0
            ? `${activeReports.length} ${reportNoun}`
            : isHidden
              ? 'HIDDEN'
              : `${item.reports.length} RESOLVED`

      const topBadgeCls =
        isHidden && activeReports.length > 0
          ? 'ab-adm-badge ab-adm-badge-ink'
          : activeReports.length > 0
            ? 'ab-adm-badge ab-adm-badge-danger'
            : 'ab-adm-badge ab-adm-badge-muted'

      const cardActions: Child[] = []
      if (!isHidden) {
        cardActions.push(
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn ab-adm-btn-ink',
              'data-focus-key': `report-vis:${item.id}`,
              'aria-label': `Hide message live: #${item.id} by @${item.handle}`,
              'aria-disabled': msgBusy ? 'true' : undefined,
              onClick: () => actions.onHideMessage(item.id),
            },
            msgBusy ? 'Working…' : 'Hide message live',
          ),
        )
        if (activeReports.length > 0) {
          cardActions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': `dismiss:${item.id}`,
                'aria-label': `Dismiss reports: #${item.id} by @${item.handle}`,
                'aria-disabled': msgBusy ? 'true' : undefined,
                onClick: () => actions.onDismissReports(item.id),
              },
              msgBusy ? 'Working…' : 'Dismiss reports',
            ),
          )
        }
      } else {
        cardActions.push(
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn ab-adm-btn-sun',
              'data-focus-key': `report-vis:${item.id}`,
              'aria-label': `Restore message & dismiss reports: #${item.id} by @${item.handle}`,
              'aria-disabled': msgBusy ? 'true' : undefined,
              onClick: () => actions.onUnhideMessage(item.id),
            },
            msgBusy ? 'Working…' : 'Restore message & dismiss reports',
          ),
        )
        if (activeReports.length > 0) {
          cardActions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': `confirm-hide:${item.id}`,
                'aria-label': `Confirm hide & clear reports: #${item.id} by @${item.handle}`,
                'aria-disabled': msgBusy ? 'true' : undefined,
                onClick: () => actions.onHideMessage(item.id),
              },
              msgBusy ? 'Working…' : 'Confirm hide & clear reports',
            ),
          )
        }
      }

      if (!item.authorBanned && canBanTarget(me, item.handle, item.authorRole)) {
        const isOpen = state.banDrawer?.key === drawerKey
        cardActions.push(
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn ab-adm-btn-danger',
              'data-focus-key': openerKey,
              'aria-expanded': String(isOpen),
              onClick: () => {
                if (isOpen) {
                  actions.closeBanDrawer(true)
                  return
                }
                actions.openBanDrawer({
                  key: drawerKey,
                  handle: item.handle,
                  reason: '',
                  durationHours: 24,
                  error: null,
                  openerKey,
                })
              },
            },
            `Ban @${item.handle}…`,
          ),
        )
      }

      cardActions.push(
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn',
            onClick: () => actions.openUserHistory(item.handle),
          },
          `View @${item.handle}’s history`,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn',
            'aria-label': `Inspect room ${item.roomKey}`,
            onClick: () => actions.openRoom(item.roomKey),
          },
          'Inspect room',
        ),
      )

      return h(
        'article',
        {
          className: isHidden ? 'ab-adm-card is-hidden' : 'ab-adm-card',
          'data-message-id': String(item.id),
          'aria-label': `Message #${item.id} by @${item.handle} in ${item.roomKey}`,
        },
        h(
          'div',
          { className: 'ab-adm-card-top' },
          h(
            'div',
            { className: 'ab-adm-meta' },
            h('span', { className: topBadgeCls }, topBadgeText),
            h('strong', null, `@${item.handle}`),
            item.authorRole !== 'user'
              ? h(
                  'span',
                  {
                    className:
                      item.authorRole === 'owner'
                        ? 'ab-adm-badge ab-adm-badge-ink'
                        : 'ab-adm-badge',
                  },
                  item.authorRole.toUpperCase(),
                )
              : null,
            item.authorBanned
              ? h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, 'BANNED')
              : null,
            item.spoiler ? h('span', { className: 'ab-adm-badge' }, 'SPOILER') : null,
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-room-btn',
                'aria-label': `Inspect room ${item.roomKey}`,
                onClick: () => actions.openRoom(item.roomKey),
              },
              item.roomKey,
            ),
            h('span', { className: 'ab-adm-muted' }, formatAge(item.createdAt)),
          ),
          h(
            'span',
            {
              className: isHidden
                ? 'ab-adm-badge ab-adm-badge-muted'
                : 'ab-adm-badge ab-adm-badge-ok',
            },
            isHidden ? 'HIDDEN' : 'VISIBLE',
          ),
        ),
        h('blockquote', { className: 'ab-adm-quote' }, item.body),
        item.reports.length > 0
          ? h(
              'div',
              { className: 'ab-adm-reports' },
              h('p', { className: 'ab-adm-reports-title' }, 'Reported by'),
              h(
                'ul',
                { className: 'ab-adm-report-rows' },
                ...item.reports.map((r) =>
                  h(
                    'li',
                    null,
                    h('span', { className: 'ab-adm-badge' }, r.reason.toUpperCase()),
                    h('span', null, 'by ', h('strong', null, `@${r.reporterHandle}`)),
                    r.reporterBanned
                      ? h(
                          'span',
                          { className: 'ab-adm-badge ab-adm-badge-muted' },
                          'BANNED REPORTER',
                        )
                      : null,
                    r.dismissedAt
                      ? h('span', { className: 'ab-adm-badge ab-adm-badge-muted' }, 'DISMISSED')
                      : null,
                    h('span', { className: 'ab-adm-muted' }, formatAge(r.createdAt)),
                  ),
                ),
              ),
            )
          : null,
        h('div', { className: 'ab-adm-actions' }, ...cardActions),
        state.banDrawer?.key === drawerKey ? renderBanDrawer() : null,
      )
    })

    content = h(
      'div',
      null,
      h('div', { className: 'ab-adm-list' }, ...cards),
      state.reportNextBefore !== null
        ? h(
            'div',
            { className: 'ab-adm-more' },
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': 'more:reports',
                'aria-disabled': state.reportLoading ? 'true' : undefined,
                onClick: () => actions.loadActiveTab(true),
              },
              state.reportLoading ? 'Loading…' : 'Load more reports',
            ),
          )
        : null,
    )
  }

  return h(
    'section',
    { id: 'panel-reports', role: 'tabpanel', 'aria-labelledby': 'tab-reports' },
    toolbar,
    content,
  )
}
