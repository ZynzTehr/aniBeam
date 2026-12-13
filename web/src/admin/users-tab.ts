// Users & Bans directory tab (with inline message history drawer) for the /admin Mod Desk.
import type { AdminMe } from './api.ts'
import { h, type Child } from './dom.ts'
import {
  canBanTarget,
  canChangeRole,
  canUnbanTarget,
  type AdminState,
  type AdminViewActions,
} from './state.ts'
import { formatAge, formatBanRemaining, formatShortDate } from './validate.ts'

export function renderUsersTab(
  me: AdminMe,
  state: AdminState,
  actions: AdminViewActions,
  renderBanDrawer: () => HTMLElement | null,
): HTMLElement {
  const searchInput = h('input', {
    id: 'ab-adm-user-search',
    className: 'ab-adm-input ab-adm-input-grow',
    type: 'text',
    inputmode: 'search',
    placeholder: 'Search handle (e.g. aki)…',
    value: state.userQuery,
    maxlength: '40',
    onInput: (e: Event) => {
      state.userQuery = (e.target as HTMLInputElement).value
      actions.scheduleUserSearch()
    },
    onKeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        actions.clearSearchTimer()
        actions.loadActiveTab(false)
      }
    },
  })

  const toolbar = h(
    'div',
    { className: 'ab-adm-toolbar' },
    h(
      'div',
      { className: 'ab-adm-toolbar-group' },
      h('label', { className: 'ab-adm-sr', for: 'ab-adm-user-search' }, 'Search users by handle'),
      searchInput,
      state.userQuery
        ? h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn',
              onClick: () => {
                actions.clearSearchTimer()
                state.userQuery = ''
                state.usersList = []
                state.usersNextBefore = null
                actions.loadActiveTab(false, '#ab-adm-user-search')
              },
            },
            'Clear',
          )
        : null,
    ),
    h(
      'div',
      { className: 'ab-adm-pills', role: 'group', 'aria-label': 'User status filter' },
      ...(
        [
          ['all', 'All'],
          ['banned', `Banned (${me.stats.activeBans})`],
          ['admins', `Admins (${me.stats.admins})`],
        ] as const
      ).map(([val, label]) =>
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-pill',
            'data-focus-key': `user-filter:${val}`,
            'aria-pressed': String(state.userFilter === val),
            onClick: () => {
              if (state.userFilter === val) return
              actions.clearSearchTimer()
              state.userFilter = val
              state.usersList = []
              state.usersNextBefore = null
              state.banDrawer = null
              actions.loadActiveTab(false)
            },
          },
          label,
        ),
      ),
    ),
  )

  let content: Child
  if (state.usersError) {
    content = h('div', { className: 'ab-adm-empty', role: 'alert' }, state.usersError)
  } else if (state.usersLoading && state.usersList.length === 0) {
    content = h('div', { className: 'ab-adm-empty' }, 'Loading users…')
  } else if (state.usersList.length === 0) {
    content = h('div', { className: 'ab-adm-empty' }, 'No matching users found.')
  } else {
    const cards = state.usersList.map((u) => {
      const drawerKey = `user:${u.handle}`
      const openerKey = `user-ban:${u.handle}`
      const isInspected = state.inspectedHandle?.toLowerCase() === u.handle.toLowerCase()
      const userBusy = state.busyKeys.has(`user:${u.handle.toLowerCase()}`)

      const roleBadge =
        u.role === 'owner'
          ? h('span', { className: 'ab-adm-badge ab-adm-badge-ink' }, 'OWNER')
          : u.role === 'admin'
            ? h('span', { className: 'ab-adm-badge' }, 'ADMIN')
            : h('span', { className: 'ab-adm-badge ab-adm-badge-muted' }, 'USER')

      const cardActions: Child[] = [
        h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn',
            'data-focus-key': `user-history:${u.handle}`,
            'aria-expanded': String(isInspected),
            'aria-label': isInspected
              ? `Hide messages: @${u.handle}`
              : `View messages: @${u.handle}`,
            onClick: () => {
              if (isInspected) {
                actions.cancelUserHistory(true)
                actions.render()
              } else {
                actions.loadUserHistory(u.handle, false)
              }
            },
          },
          isInspected ? 'Hide messages' : 'View messages',
        ),
      ]

      if (canChangeRole(me, u)) {
        if (u.role === 'admin') {
          cardActions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': `role:${u.handle}`,
                'aria-label': `Revoke admin: @${u.handle}`,
                'aria-disabled': userBusy ? 'true' : undefined,
                onClick: () => actions.onSetRole(u.handle, 'user'),
              },
              userBusy ? 'Updating…' : 'Revoke admin',
            ),
          )
        } else if (!u.banned) {
          cardActions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': `role:${u.handle}`,
                'aria-label': `Make admin: @${u.handle}`,
                'aria-disabled': userBusy ? 'true' : undefined,
                onClick: () => actions.onSetRole(u.handle, 'admin'),
              },
              userBusy ? 'Updating…' : 'Make admin',
            ),
          )
        }
      }

      if (u.banned) {
        if (canUnbanTarget(me, u.handle, u.role)) {
          cardActions.push(
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-sun',
                'data-focus-key': `user-ban:${u.handle}`,
                'aria-label': `Unban @${u.handle}`,
                'aria-disabled': userBusy ? 'true' : undefined,
                onClick: () => actions.onUnbanUser(u.handle),
              },
              userBusy ? 'Unbanning…' : 'Unban',
            ),
          )
        }
      } else if (canBanTarget(me, u.handle, u.role)) {
        const isOpen = state.banDrawer?.key === drawerKey
        cardActions.push(
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn ab-adm-btn-danger',
              'data-focus-key': openerKey,
              'aria-expanded': String(isOpen),
              'aria-label': `Ban @${u.handle}`,
              onClick: () => {
                if (isOpen) {
                  actions.closeBanDrawer(true)
                  return
                }
                actions.openBanDrawer({
                  key: drawerKey,
                  handle: u.handle,
                  reason: '',
                  durationHours: 24,
                  error: null,
                  openerKey,
                })
              },
            },
            'Ban…',
          ),
        )
      }

      const historyPanel = isInspected
        ? h(
            'div',
            { className: 'ab-adm-sublist' },
            state.inspectedLoading && state.inspectedMessages.length === 0
              ? h('p', { className: 'ab-adm-muted' }, `Loading @${u.handle}’s messages…`)
              : state.inspectedMessages.length === 0
                ? h('p', { className: 'ab-adm-muted' }, `@${u.handle} has no messages yet.`)
                : h(
                    'div',
                    { className: 'ab-adm-list' },
                    ...state.inspectedMessages.map((m) => {
                      const hidden = m.hiddenAt !== null
                      const mBusy = state.busyKeys.has(`msg:${m.id}`)
                      return h(
                        'div',
                        { className: hidden ? 'ab-adm-card is-hidden' : 'ab-adm-card' },
                        h(
                          'div',
                          { className: 'ab-adm-card-top' },
                          h(
                            'div',
                            { className: 'ab-adm-meta' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'ab-adm-room-btn',
                                'aria-label': `Inspect room ${m.roomKey}`,
                                onClick: () => actions.openRoom(m.roomKey),
                              },
                              m.roomKey,
                            ),
                            m.spoiler ? h('span', { className: 'ab-adm-badge' }, 'SPOILER') : null,
                            m.openReports > 0
                              ? h(
                                  'span',
                                  { className: 'ab-adm-badge ab-adm-badge-danger' },
                                  `${m.openReports} OPEN`,
                                )
                              : null,
                            h('span', { className: 'ab-adm-muted' }, formatAge(m.createdAt)),
                          ),
                          h(
                            'span',
                            {
                              className: hidden
                                ? 'ab-adm-badge ab-adm-badge-muted'
                                : 'ab-adm-badge ab-adm-badge-ok',
                            },
                            hidden ? 'HIDDEN' : 'VISIBLE',
                          ),
                        ),
                        h('blockquote', { className: 'ab-adm-quote' }, m.body),
                        h(
                          'div',
                          { className: 'ab-adm-actions' },
                          hidden
                            ? h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'ab-adm-btn ab-adm-btn-sun',
                                  'data-focus-key': `hist-vis:${m.id}`,
                                  'aria-label': `Restore message: #${m.id} by @${u.handle}`,
                                  'aria-disabled': mBusy ? 'true' : undefined,
                                  onClick: () => actions.onUnhideMessage(m.id),
                                },
                                mBusy ? 'Working…' : 'Restore message',
                              )
                            : h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'ab-adm-btn ab-adm-btn-ink',
                                  'data-focus-key': `hist-vis:${m.id}`,
                                  'aria-label': `Hide message live: #${m.id} by @${u.handle}`,
                                  'aria-disabled': mBusy ? 'true' : undefined,
                                  onClick: () => actions.onHideMessage(m.id),
                                },
                                mBusy ? 'Working…' : 'Hide message live',
                              ),
                        ),
                      )
                    }),
                    state.inspectedNextBefore !== null
                      ? h(
                          'div',
                          { className: 'ab-adm-more' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'ab-adm-btn',
                              'data-focus-key': `more:user-history:${u.handle}`,
                              'aria-disabled': state.inspectedLoading ? 'true' : undefined,
                              onClick: () => actions.loadUserHistory(u.handle, true),
                            },
                            state.inspectedLoading ? 'Loading…' : 'Load earlier messages',
                          ),
                        )
                      : null,
                  ),
          )
        : null

      return h(
        'article',
        {
          className: 'ab-adm-card',
          'data-user-handle': u.handle,
          'aria-label': `User @${u.handle} (${u.role})`,
        },
        h(
          'div',
          { className: 'ab-adm-card-top' },
          h(
            'div',
            { className: 'ab-adm-meta' },
            h('strong', null, `@${u.handle}`),
            roleBadge,
            u.banned
              ? h(
                  'span',
                  { className: 'ab-adm-badge ab-adm-badge-danger' },
                  `BANNED · ${formatBanRemaining(u.bannedUntil)}`,
                )
              : null,
            h(
              'span',
              { className: 'ab-adm-muted' },
              `Joined ${formatShortDate(u.createdAt)} · ${u.messageCount} ${u.messageCount === 1 ? 'message' : 'messages'}${u.openReportCount > 0 ? ` · ${u.openReportCount} open ${u.openReportCount === 1 ? 'report' : 'reports'}` : ''}`,
            ),
          ),
          h('div', { className: 'ab-adm-actions' }, ...cardActions),
        ),
        u.banned && u.bannedReason
          ? h('p', { className: 'ab-adm-reason' }, `Reason: ${u.bannedReason}`)
          : null,
        state.banDrawer?.key === drawerKey ? renderBanDrawer() : null,
        historyPanel,
      )
    })

    content = h(
      'div',
      null,
      h('div', { className: 'ab-adm-list' }, ...cards),
      state.usersNextBefore !== null
        ? h(
            'div',
            { className: 'ab-adm-more' },
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': 'more:users',
                'aria-disabled': state.usersLoading ? 'true' : undefined,
                onClick: () => actions.loadActiveTab(true),
              },
              state.usersLoading ? 'Loading…' : 'Load more users',
            ),
          )
        : null,
    )
  }

  return h(
    'section',
    { id: 'panel-users', role: 'tabpanel', 'aria-labelledby': 'tab-users' },
    toolbar,
    content,
  )
}
