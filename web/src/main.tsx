import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { lazy, StrictMode, Suspense, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import App from './app/App.tsx'
import { CrashScreen } from './components/CrashScreen.tsx'
import { Unstamped } from './components/stamp.ts'
import { loadListPage, preloadListPage } from './features/list/page.ts'
import { preloadScoring } from './features/mood/loadScoring.ts'
import { savedMotionChoice } from './lib/motion.ts'
import { persistOptions, queryClient } from './lib/queryClient.ts'
import { isListPath, pageBeneath, watchPath } from './lib/route.ts'
import { bootSync } from './lib/sync.ts'

// Development-only pages, opened by address: the Phase 2 design prototypes with ?variant=A|B|C,
// and the component gallery with ?gallery. In a production build import.meta.env.DEV is false, so
// these branches, their files and the checks of the address are left out entirely
// (privacy.test.ts makes sure).
const Prototype =
  import.meta.env.DEV && new URLSearchParams(location.search).has('variant')
    ? lazy(() => import('./prototype/Prototype.tsx'))
    : null
const Gallery =
  import.meta.env.DEV && new URLSearchParams(location.search).has('gallery')
    ? lazy(() => import('./gallery/Gallery.tsx'))
    : null
const Page = Prototype ?? Gallery
// Development only, by address too: ?crash throws as the app draws, on a visit that starts there or
// once the address moves to one with it, for the crash screen's checks (see CrashScreen), which no
// shipped code may do on purpose.
const Crash = import.meta.env.DEV
  ? function Crash() {
      const search = useSyncExternalStore(watchPath, () => location.search)
      if (new URLSearchParams(search).has('crash'))
        throw new Error('?crash: the crash screen’s check threw this on purpose')
      return null
    }
  : null

// A visitor who turned motion off on the site keeps it off on later visits: the saved choice (see
// lib/motion.ts) puts data-motion="reduce" back on <html> before React draws anything. The page's
// entrances start as soon as it is drawn, so set any later, the setting would let them play.
if (savedMotionChoice()) document.documentElement.dataset.motion = 'reduce'

const render = () => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <CrashScreen>
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          {Page ? (
            <Suspense fallback={null}>
              <Unstamped value>
                <Page />
              </Unstamped>
            </Suspense>
          ) : (
            <>
              {Crash && <Crash />}
              <App />
            </>
          )}
        </PersistQueryClientProvider>
      </CrashScreen>
    </StrictMode>,
  )
  preloadListPage()
  preloadScoring()
  bootSync()
}

// My List's page is a file of its own (see features/list/page.ts). A visit that starts on it, or
// under a card opened over it, waits for that file before React first draws anything: drawn
// without it, the header and the footer would show alone, then the page would push the footer
// down. Should the file fail to load, the app draws as ever, and says so in the page's place.
if (!Page && isListPath(pageBeneath(location.pathname, history.state)))
  void loadListPage().then(render, render)
else render()
