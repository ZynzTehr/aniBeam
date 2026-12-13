// Pre-dashboard gate screens: chat-off, loading, signed-out, 403 forbidden, and error.
import { h } from './dom.ts'
import type { AdminState, AdminViewActions } from './state.ts'

export function renderGate(
  state: AdminState,
  actions: AdminViewActions,
  canRetry: boolean,
): HTMLElement {
  const { gate } = state

  if (gate.kind === 'chat-off') {
    return h(
      'main',
      { className: 'ab-adm-wrap' },
      h(
        'div',
        { className: 'ab-adm-gate' },
        h('span', { className: 'ab-adm-badge ab-adm-badge-muted' }, 'MOD DESK'),
        h('h1', null, 'Mod Desk unavailable'),
        h('p', null, 'Chat is turned off on this build, so there are no rooms to moderate.'),
        h(
          'div',
          { className: 'ab-adm-actions' },
          h('a', { href: '/', className: 'ab-adm-btn ab-adm-btn-ink' }, 'Back to AniBeam'),
        ),
      ),
    )
  }

  if (gate.kind === 'loading') {
    return h(
      'main',
      { className: 'ab-adm-wrap' },
      h(
        'div',
        { className: 'ab-adm-gate' },
        h('span', { className: 'ab-adm-badge' }, 'MOD DESK'),
        h('h1', null, 'Loading Mod Desk…'),
        h(
          'p',
          null,
          gate.waking
            ? 'Waking up the chat server. This can take up to a minute.'
            : 'Checking your admin session.',
        ),
      ),
    )
  }

  if (gate.kind === 'signed-out') {
    const ready = gate.ready
    const errorText = gate.error
    const devField =
      import.meta.env.DEV && import.meta.env.MODE !== 'firebase'
        ? h(
            'div',
            { className: 'ab-adm-field' },
            h('label', { for: 'ab-adm-dev-name' }, 'Local test account name'),
            h('input', {
              id: 'ab-adm-dev-name',
              className: 'ab-adm-input',
              type: 'text',
              autocomplete: 'off',
              autocapitalize: 'none',
              spellcheck: 'false',
              placeholder: 'admin (default owner) or aki',
              value: state.devNameInput,
              'aria-invalid': errorText ? 'true' : undefined,
              'aria-describedby': errorText ? 'ab-adm-signin-error' : undefined,
              onInput: (e: Event) => {
                state.devNameInput = (e.target as HTMLInputElement).value
                if (state.gate.kind === 'signed-out' && state.gate.error) {
                  state.gate = { ...state.gate, error: null }
                  actions.render()
                }
              },
              onKeydown: (e: KeyboardEvent) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  actions.submitSignIn()
                }
              },
            }),
          )
        : null

    return h(
      'main',
      { className: 'ab-adm-wrap' },
      h(
        'div',
        { className: 'ab-adm-gate' },
        h('span', { className: 'ab-adm-badge' }, 'SIGNED OUT'),
        h('h1', null, 'AniBeam Mod Desk'),
        h(
          'p',
          null,
          'Sign in with an admin Google account to review reports and moderate chat rooms.',
        ),
        devField,
        errorText
          ? h('p', { id: 'ab-adm-signin-error', className: 'ab-adm-error' }, errorText)
          : null,
        h(
          'div',
          { className: 'ab-adm-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn ab-adm-btn-ink',
              'data-focus-key': 'signin-submit',
              'aria-disabled': !ready || state.signingIn ? 'true' : undefined,
              onClick: () => actions.submitSignIn(),
            },
            state.signingIn
              ? 'Signing in…'
              : ready
                ? 'Continue with Google'
                : 'Getting sign-in ready…',
          ),
          h('a', { href: '/', className: 'ab-adm-btn' }, 'Back to AniBeam'),
        ),
      ),
    )
  }

  if (gate.kind === 'forbidden') {
    return h(
      'main',
      { className: 'ab-adm-wrap' },
      h(
        'div',
        { className: 'ab-adm-gate' },
        h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, '403 FORBIDDEN'),
        h('h1', null, 'Admin access required'),
        h(
          'p',
          null,
          'This account does not have chat moderation permissions. Sign out to switch accounts, or return to AniBeam.',
        ),
        h(
          'div',
          { className: 'ab-adm-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'ab-adm-btn',
              onClick: () => actions.doSignOut(),
            },
            'Sign out',
          ),
          h('a', { href: '/', className: 'ab-adm-btn ab-adm-btn-ink' }, 'Back to AniBeam'),
        ),
      ),
    )
  }

  const errMsg = gate.kind === 'error' ? gate.message : 'Could not load Mod Desk.'
  const badgeLabel = /offline/i.test(errMsg) ? 'OFFLINE' : 'UNAVAILABLE'
  return h(
    'main',
    { className: 'ab-adm-wrap' },
    h(
      'div',
      { className: 'ab-adm-gate' },
      h('span', { className: 'ab-adm-badge ab-adm-badge-danger' }, badgeLabel),
      h('h1', null, 'Mod Desk couldn’t load'),
      h('p', { role: 'alert' }, errMsg),
      h(
        'div',
        { className: 'ab-adm-actions' },
        canRetry
          ? h(
              'button',
              {
                type: 'button',
                className: 'ab-adm-btn ab-adm-btn-ink',
                onClick: () => actions.retryLoad(),
              },
              'Try again',
            )
          : null,
        h('a', { href: '/', className: 'ab-adm-btn' }, 'Back to AniBeam'),
      ),
    ),
  )
}
