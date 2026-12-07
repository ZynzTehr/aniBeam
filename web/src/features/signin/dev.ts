// Development only (the Phase 7 plan's fixed choice 22): the dev sign-in, in place of Google's in
// npm run dev, for the dev entry (npm run demo:chat), which takes the token dev:<name> as the user
// dev:<name>, so anyone can be anyone. Chat's own file loads it as "Sign in to post" opens the
// sheet, as it loads firebase.ts in a production build, which never holds this file
// (privacy.test.ts makes sure). The name is kept in this page alone: a reload signs out.
import type { Account } from './account.ts'

/** A name the dev entry takes, as server/src/dev/verify.ts reads dev:<name>. */
const NAME = /^[A-Za-z0-9_]{1,20}$/

let name: string | null = null

const account: Account = {
  kind: 'dev',
  get signedIn() {
    return name !== null
  },
  signIn: async (typed = '') => {
    if (!NAME.test(typed)) return 'dev-name'
    name = typed
    return null
  },
  token: async () => (name === null ? null : `dev:${name}`),
  signOut: async () => {
    name = null
  },
}

/** The dev sign-in, ready at once. */
export const prepare = async () => account
