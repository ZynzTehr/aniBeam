import { Component, type ReactNode } from 'react'

/**
 * The crash screen (the user's pick 1B, 2026-12-06): should a bug throw while React draws the app,
 * React would take the whole page away and leave it blank. This catches it, as an error boundary,
 * and shows a comic panel over the site's speed lines in its place: what happened, that the list
 * saved on this device is safe (it lives in the browser's storage, not in the page), Reload, and a
 * link to Discover, a plain one, so the app starts afresh. Its heading takes focus, so a screen
 * reader says what happened, and its <title>, which React puts in the page's head, names the page
 * in the tab and the history in place of index.html's or a title card's. It catches only what
 * throws while drawing: a failed load keeps its line and Try again where it failed, and a press or
 * a timer that throws leaves the page as it is. React still writes the error to the console, for
 * whoever is debugging. The app's own addresses are history entries of one page, which the app
 * answers as Back and Forward move among them; once it has gone, nothing would, and the address
 * would change under this screen. So then Back and Forward load the address they move to afresh.
 */
export class CrashScreen extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false }

  static getDerivedStateFromError() {
    return { crashed: true }
  }

  moved = () => {
    if (this.state.crashed) location.reload()
  }

  componentDidMount() {
    addEventListener('popstate', this.moved)
  }

  componentWillUnmount() {
    removeEventListener('popstate', this.moved)
  }

  render() {
    if (!this.state.crashed) return this.props.children
    return (
      <main id="main" className="ab-crash">
        <title>Something broke · AniBeam</title>
        <div className="ab-crash-card">
          <span className="ab-crash-burst" aria-hidden="true">
            !?
          </span>
          <p className="ab-crash-label">AniBeam</p>
          <h1 ref={(heading) => heading?.focus()} tabIndex={-1}>
            Whoa. Something broke.
          </h1>
          <p>
            AniBeam hit a problem and couldn’t show this page. Your saved list is still on this
            device.
          </p>
          <div className="ab-row-actions">
            <button type="button" className="ab-btn ab-btn-ink" onClick={() => location.reload()}>
              Reload
            </button>
            <a className="ab-btn" href="/">
              Go to Discover
            </a>
          </div>
        </div>
      </main>
    )
  }
}
