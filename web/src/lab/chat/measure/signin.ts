// Draft PR 0 only, never merged: a scratch entry that scripts/lab-chat-bytes.ts builds on its own,
// to weigh Firebase's sign-in for the plan's D17. Nothing in the site imports it, so the site's
// build never holds it. It uses only what PR 4 would: initializeAuth with the parts it needs (kept
// in the browser's storage, Google's popup), sign-in with Google, sign-out, the token and its
// changes. Kept on window, so the build keeps it.
import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getIdToken,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onIdTokenChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth'

type Settings = { apiKey: string; authDomain: string; projectId: string; appId: string }

Object.assign(window, {
  abLabBytes: (settings: Settings) => {
    const auth = initializeAuth(initializeApp(settings), {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    })
    return {
      signIn: () => signInWithPopup(auth, new GoogleAuthProvider()),
      signOut: () => signOut(auth),
      token: () => (auth.currentUser ? getIdToken(auth.currentUser) : Promise.resolve(null)),
      watch: (heard: (signedIn: boolean) => void) =>
        onIdTokenChanged(auth, (user) => heard(user !== null)),
    }
  },
})
