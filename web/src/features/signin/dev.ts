// Development only (the Phase 7 plan's fixed choice 22): the dev sign-in, in place of Google's in
// npm run dev, for the dev entry (npm run demo:chat), which takes the token dev:<name> as the user
// dev:<name>, so anyone can be anyone. Chat's own file loads it as "Sign in to post" opens the
// sheet, as it loads firebase.ts in a production build, which never holds this file
// (privacy.test.ts makes sure). The name is kept in this page alone: a reload signs out. Signing a
// name out signs it out in every other tab of this browser signed in as it, as Firebase's sign-in
// does, so chat can be checked with it; other names stay signed in, so two windows can still post
// as two people.
import type { Account } from './account.ts'

/** A name the dev entry takes, as server/src/dev/verify.ts reads dev:<name>. */
const NAME = /^[A-Za-z0-9_]{1,20}$/

let name: string | null = null

const tabs = new BroadcastChannel('anibeam:dev-sign-in')
const listeners = new Set<(signedIn: boolean) => void>()
tabs.onmessage = ({ data }) => {
  if (name === null || data !== name) return
  name = null
  for (const listener of listeners) listener(false)
}

const account: Account = {
  kind: 'dev',
  get signedIn() {
    return name !== null
  },
  signIn: async (typed = '') => {
    if (!NAME.test(typed)) return 'dev-name'
    name = typed
    for (const listener of listeners) listener(true)
    return null
  },
  token: async () => (name === null ? null : `dev:${name}`),
  signOut: async () => {
    if (name !== null) tabs.postMessage(name)
    name = null
    for (const listener of listeners) listener(false)
  },
  onChange: (listener) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

/** The dev sign-in, ready at once. */
export const prepare = async () => account
