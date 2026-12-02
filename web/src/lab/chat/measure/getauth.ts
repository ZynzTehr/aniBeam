// Draft PR 0 only, never merged: a scratch entry that scripts/lab-chat-bytes.ts builds on its own,
// beside signin.ts, to compare: the same sign-in through getAuth(), which brings every default
// (every kind of storage, and the popup and redirect code). Nothing in the site imports it.
import { initializeApp } from 'firebase/app'
import {
  getAuth,
  getIdToken,
  GoogleAuthProvider,
  onIdTokenChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth'

type Settings = { apiKey: string; authDomain: string; projectId: string; appId: string }

Object.assign(window, {
  abLabBytes: (settings: Settings) => {
    const auth = getAuth(initializeApp(settings))
    return {
      signIn: () => signInWithPopup(auth, new GoogleAuthProvider()),
      signOut: () => signOut(auth),
      token: () => (auth.currentUser ? getIdToken(auth.currentUser) : Promise.resolve(null)),
      watch: (heard: (signedIn: boolean) => void) =>
        onIdTokenChanged(auth, (user) => heard(user !== null)),
    }
  },
})
