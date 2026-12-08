// The sign-in's own file (the Phase 7 plan's PR 4, item 1, and D17's line for it): Firebase's app
// and auth, with Google's popup, which chat's own file loads as "Sign in to post" opens its sheet,
// or as chat opens for someone who signed in on an earlier visit (see features/chat/account.ts),
// never with every visit nor with chat itself. Its settings come from VITE_FIREBASE_*, which Vite
// copies in as it builds: public by design, as the chat server's check of the token is what
// protects anything. In development it loads only under npm run dev -- --mode firebase, which
// reads web/.env.firebase.local; otherwise development uses the dev sign-in (dev.ts). Firebase
// keeps the sign-in in this browser's own storage (IndexedDB, or localStorage where that is
// missing), so it lasts from visit to visit until Sign out. Tailwind never reads this folder (see
// styles/index.css), so a word such as subpixel-antialiased here adds nothing to the site's
// stylesheet: privacy.test.ts keeps it as a canary.
import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getIdToken,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth'
import { googleAccount } from './google.ts'

let auth: Auth | undefined

/** Firebase, started and ready for Google's popup (see google.ts). */
export const prepare = () =>
  googleAccount({
    // Only the parts used: the two kinds of storage and the popup, not getAuth()'s every default.
    start: () =>
      (auth ??= initializeAuth(
        initializeApp({
          apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
          authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
          projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
          appId: import.meta.env.VITE_FIREBASE_APP_ID,
        }),
        {
          persistence: [indexedDBLocalPersistence, browserLocalPersistence],
          popupRedirectResolver: browserPopupRedirectResolver,
        },
      )),
    signInWithPopup: (started) => signInWithPopup(started, new GoogleAuthProvider()),
    getIdToken,
    signOut,
  })
