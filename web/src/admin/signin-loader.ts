import type { Account } from '../features/signin/account.ts'

// Replaced at dev and build time by adminSignIn() in web/scripts/admin-vite.ts:
// dev uses dev.ts, a chat-enabled production build uses firebase.ts, and chat-off keeps null.
export const prepare: (() => Promise<Account>) | null = null
