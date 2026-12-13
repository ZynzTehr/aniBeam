// Room inspector tab for the /admin Mod Desk.
import type { AdminMe } from './api.ts'
import { h, type Child } from './dom.ts'
import { canBanTarget, type AdminState, type AdminViewActions } from './state.ts'
import { formatAge, isValidRoomKey } from './validate.ts'

export function renderRoomsTab(
  me: AdminMe,
  state: AdminState,
  actions: AdminViewActions,
  renderBanDrawer: () => HTMLElement | null,
): HTMLElement {
  const form = h(
    'form',
    {
      className: 'ab-adm-toolbar',
      onSubmit: (e: Event) => {
        e.preventDefault()
        const trimmed = state.roomInput.trim()
        if (!isValidRoomKey(trimmed)) {
          state.roomInputError = 'Enter a room key like anime:154587:ep:5 or anime:154587:all.'
          actions.render('#ab-adm-room-key')
          return
        }
        state.roomInputError = null
        if (state.activeRoomKey !== trimmed) {
          state.roomMessages = []
          state.roomNextBefore = null
        }
        state.activeRoomKey = trimmed
        actions.loadActiveTab(false)
      },
    },
    h(
      'div',
      { className: 'ab-adm-toolbar-group' },
      h('label', { className: 'ab-adm-sr', for: 'ab-adm-room-key' }, 'Room key'),
      h('input', {
        id: 'ab-adm-room-key',
        className: 'ab-adm-input ab-adm-input-grow',
        type: 'text',
        placeholder: 'Room key (e.g. anime:154587:ep:5 or anime:154587:all)',
        value: state.roomInput,
        'aria-invalid': state.roomInputError ? 'true' : undefined,
        'aria-describedby': state.roomInputError ? 'ab-adm-room-error' : undefined,
        onInput: (e: Event) => {
          const hadError = state.roomInputError !== null
          state.roomInput = (e.target as HTMLInputElement).value
          state.roomInputError = null
          if (hadError) actions.render()
        },
      }),
      h(
        'button',
        { type: 'submit', className: 'ab-adm-btn ab-adm-btn-ink', 'data-focus-key': 'room:load' },
        'Load room',
      ),
    ),
    state.activeRoomKey
      ? h(
          'button',
          {
            type: 'button',
            className: 'ab-adm-btn',
            'data-focus-key': 'refresh:rooms',
            'aria-disabled': state.roomLoading ? 'true' : undefined,
            onClick: () => {
              if (state.roomLoading) return
              state.roomInputError = null
              if (state.activeRoomKey) state.roomInput = state.activeRoomKey
              actions.loadActiveTab(false)
            },
          },
          state.roomLoading ? 'Loading…' : 'Refresh',
        )
      : null,
  )

  let content: Child
  if (state.roomInputError) {
    content = h(
      'p',
      { id: 'ab-adm-room-error', className: 'ab-adm-error', role: 'alert' },
      state.roomInputError,
    )
  } else if (!state.activeRoomKey) {
    content = h(
      'div',
      { className: 'ab-adm-empty' },
      'Enter a room key above (or click any room chip in Reports) to inspect its visible and hidden messages.',
    )
  } else if (state.roomError) {
    content = h('div', { className: 'ab-adm-empty', role: 'alert' }, state.roomError)
  } else if (state.roomLoading && state.roomMessages.length === 0) {
    content = h('div', { className: 'ab-adm-empty' }, `Loading ${state.activeRoomKey}…`)
  } else if (state.roomMessages.length === 0) {
    content = h('div', { className: 'ab-adm-empty' }, `No messages in ${state.activeRoomKey} yet.`)
  } else {
    const cards = state.roomMessages.map((m) => {
      const hidden = m.hiddenAt !== null
      const mBusy = state.busyKeys.has(`msg:${m.id}`)
      const drawerKey = `room:${m.id}`
      const openerKey = `ban-open:${drawerKey}`
      const isOpen = state.banDrawer?.key === drawerKey

      return h(
        'article',
        {
          className: hidden ? 'ab-adm-card is-hidden' : 'ab-adm-card',
          'data-message-id': String(m.id),
          'aria-label': `Message #${m.id} by @${m.handle}`,
        },
        h(
          'div',
          { className: 'ab-adm-card-top' },
          h(
            'div',
            { className: 'ab-adm-meta' },
            h('strong', null, `@${m.handle}`),
            m.authorRole !== 'user'
              ? h(
                  'span',
                  {
                    className:
                      m.authorRole === 'owner' ? 'ab-adm-badge ab-adm-badge-ink' : 'ab-adm-badge',
                  },
                  m.authorRole.toUpperCase(),
                )
              : null,
            m.authorBanned
              ? h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, 'BANNED')
              : null,
            m.spoiler ? h('span', { className: 'ab-adm-badge' }, 'SPOILER') : null,
            m.openReports > 0
              ? h(
                  'span',
                  { className: 'ab-adm-badge ab-adm-badge-danger' },
                  `${m.openReports} OPEN ${m.openReports === 1 ? 'REPORT' : 'REPORTS'}`,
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
                  'data-focus-key': `room-vis:${m.id}`,
                  'aria-label': `Restore message: #${m.id} by @${m.handle}`,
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
                  'data-focus-key': `room-vis:${m.id}`,
                  'aria-label': `Hide message live: #${m.id} by @${m.handle}`,
                  'aria-disabled': mBusy ? 'true' : undefined,
                  onClick: () => actions.onHideMessage(m.id),
                },
                mBusy ? 'Working…' : 'Hide message live',
              ),
          m.openReports > 0
            ? hidden
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'ab-adm-btn',
                    'data-focus-key': `room-confirm-hide:${m.id}`,
                    'aria-label': `Confirm hide & clear reports: #${m.id} by @${m.handle}`,
                    'aria-disabled': mBusy ? 'true' : undefined,
                    onClick: () => actions.onHideMessage(m.id),
                  },
                  mBusy ? 'Working…' : 'Confirm hide & clear reports',
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'ab-adm-btn',
                    'data-focus-key': `room-dismiss:${m.id}`,
                    'aria-label': `Dismiss reports: #${m.id} by @${m.handle}`,
                    'aria-disabled': mBusy ? 'true' : undefined,
                    onClick: () => actions.onDismissReports(m.id),
                  },
                  mBusy ? 'Working…' : 'Dismiss reports',
                )
            : null,
          !m.authorBanned && canBanTarget(me, m.handle, m.authorRole)
            ? h(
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
                      handle: m.handle,
                      reason: '',
                      durationHours: 24,
                      error: null,
                      openerKey,
                    })
                  },
                },
                `Ban @${m.handle}…`,
              )
            : null,
        ),
        isOpen ? renderBanDrawer() : null,
      )
    })

    content = h(
      'div',
      null,
      h('div', { className: 'ab-adm-list' }, ...cards),
      state.roomNextBefore !== null
        ? h(
            'div',
            { className: 'ab-adm-more' },
            h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn',
                'data-focus-key': 'more:rooms',
                'aria-disabled': state.roomLoading ? 'true' : undefined,
                onClick: () => actions.loadActiveTab(true),
              },
              state.roomLoading ? 'Loading…' : 'Load earlier messages',
            ),
          )
        : null,
    )
  }

  return h(
    'section',
    { id: 'panel-rooms', role: 'tabpanel', 'aria-labelledby': 'tab-rooms' },
    form,
    content,
  )
}
