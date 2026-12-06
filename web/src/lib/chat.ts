// Chat's switch (the plan's fixed choice 1): the chat server's address, or null while chat is off.
// The title card's "Chat about it" and the intro's line both read it, so they never disagree. Chat's
// own file takes the address itself (see features/chat/address.ts).
//
// A production build has chat only with VITE_CHAT_API_URL set as it builds (on Vercel, in its
// settings), checked as it builds (see scripts/chat-env.ts): without it, the address here is null,
// the build leaves out chat's file, and the title card's parts for it (privacy.test.ts weighs that
// build too), and the card keeps "Chat about it Soon". So removing the setting and building again
// turns chat off. In development (npm run dev) chat is on, at the address in the page's own dev
// switch, saved in this browser, so no .env file decides what the browser checks see:
// anibeam:chat:dev in localStorage, an address or "off", and http://127.0.0.1:3001 (npm run
// demo:chat) with none. A production build leaves the switch out.

/** The dev switch's key in localStorage (development only). */
const DEV_SWITCH = 'anibeam:chat:dev'

/** The dev switch's address, or null where it says "off" (development only). */
function devAddress() {
  let set: string | null = null
  try {
    set = localStorage.getItem(DEV_SWITCH)
  } catch {
    // Storage blocked: the switch can't be set, so chat goes to the dev entry.
  }
  return set === 'off' ? null : set || 'http://127.0.0.1:3001'
}

/** The chat server's address, with no slash at its end, or null while chat is off. */
export const chatAddress: string | null = import.meta.env.DEV
  ? devAddress()
  : import.meta.env.VITE_CHAT_API_URL || null

/**
 * Loads chat's own file, the chat scene and all it needs, its stylesheet among them, as "Chat about
 * it" is pressed, never before: a visit that never chats downloads none of it. Resolves to the
 * scene, or fails as any part of it fails to load. Null while chat is off, when a production build
 * has no such file.
 */
export const loadChat =
  chatAddress === null
    ? null
    : () => import('../features/chat/chat.ts').then((chat) => chat.scene())

/** The chat scene, as loadChat gives it. */
export type ChatScene = typeof import('../features/chat/ChatScene.tsx').ChatScene
