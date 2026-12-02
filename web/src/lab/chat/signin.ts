// Draft PR 0 only, never merged: the lab's real Google sign-in (the plan's D2 A), in a file of its
// own that the sign-in sheet fetches as it opens (popup.ts), never before, so a reader who never
// opens the sheet never loads Firebase or contacts Google. It keeps nothing: Firebase holds the
// sign-in in memory only, the lab reads neither the name nor the email, and it signs out as soon
// as Google says yes.
import { initializeApp } from 'firebase/app'
import {
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  inMemoryPersistence,
  initializeAuth,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth'
import type { Settings } from './popup.ts'

// Firebase, started once for the page, under a name of the lab's own.
let started: Auth | null = null

/**
 * Starts Firebase, ready for the popup: done as the sheet opens, so that the tap on "Try Google
 * sign-in" opens Google's window at once, which iPhone Safari allows only within the tap (D6 A).
 * Resolves once Firebase has finished starting. On an iPhone, in Safari and on other phones, that
 * start loads Google's sign-in script already (Firebase's popup resolver starts early there), so
 * the sheet says so from its own count of requests, never assuming nothing went.
 */
export async function prepare(settings: Settings) {
  started ??= initializeAuth(initializeApp(settings, 'anibeam-lab'), {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  })
  await started.authStateReady()
  return started
}

/**
 * Google's popup, opened within the tap, then signed out at once, whatever happened. Resolves once
 * Google said yes; rejects with Firebase's error (its code, such as auth/popup-closed-by-user)
 * otherwise. What Google sent back is never read.
 */
export async function tryPopup(auth: Auth) {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider())
  } finally {
    await signOut(auth)
  }
}
