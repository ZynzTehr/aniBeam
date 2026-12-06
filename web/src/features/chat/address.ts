import { chatAddress } from '../../lib/chat.ts'

/**
 * The chat server's address, as chat's own file asks it for a room's history (and, from the plan's
 * PR 3, joins its rooms). A production build takes it from its setting here, in chat's file, never
 * from lib/chat.ts's chatAddress: chat's file reading that would keep the address in the code every
 * visit loads too, where nothing else needs more than whether chat is on (privacy.test.ts makes
 * sure). In development it is the dev switch's, as lib/chat.ts reads it.
 */
export const chatServer =
  (import.meta.env.DEV ? chatAddress : import.meta.env.VITE_CHAT_API_URL) ?? ''
