// Draft PR 0 only, never merged: the real Google popup's settings (the plan's D2 A). Vite copies the
// four public Firebase settings in as it builds, from VITE_FIREBASE_* (on Vercel, set for the
// draft's preview only, as the PR's "Your part" says). With any of them missing, the switch says
// it isn't set up on this build. The settings are public by design: Firebase's check of the token
// is what protects anything. In development, where the browser checks run and no settings are set,
// the address can ask for made-up ones (&firebase=stand-in), which reach nothing, as the checks'
// Chrome can reach neither Google nor Firebase, or for none (&firebase=none).
export type Settings = { apiKey: string; authDomain: string; projectId: string; appId: string }

const built = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

const asked = import.meta.env.DEV ? new URLSearchParams(location.search).get('firebase') : null

const STAND_IN: Settings = {
  apiKey: 'lab-stand-in-key',
  authDomain: 'anibeam-lab-stand-in.firebaseapp.com',
  projectId: 'anibeam-lab-stand-in',
  appId: '1:000000000000:web:0000000000000000000000',
}

/** The settings this build has, or null: not set up. */
export const SETTINGS: Settings | null =
  asked === 'none'
    ? null
    : asked === 'stand-in'
      ? STAND_IN
      : Object.values(built).every((value) => typeof value === 'string' && value !== '')
        ? (built as Settings)
        : null

/** The sign-in file, Firebase in it, fetched only when the sign-in sheet opens (see Sheet.tsx). */
export const loadSignIn = () => import('./signin.ts')
