// The settings the app reads from import.meta.env, which Vite copies into the code as it builds,
// from web/.env.local and the like, or the host's settings (web/.env.example lists them). Each is
// optional: unset, it is undefined in the code.
interface ImportMetaEnv {
  /**
   * The chat server's address, such as https://chat.example.com. A production build has chat only
   * with it set (see lib/chat.ts), and stops unless it is an https:// origin (http:// on this
   * computer) with all four Firebase settings beside it (see scripts/chat-env.ts).
   */
  readonly VITE_CHAT_API_URL?: string
  /** Firebase's web settings for sign-in, public in every Firebase site's code. */
  readonly VITE_FIREBASE_API_KEY?: string
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string
  readonly VITE_FIREBASE_PROJECT_ID?: string
  readonly VITE_FIREBASE_APP_ID?: string
  /** Set to '1' on Vercel to route shared catalog AniList reads through GET /api/anilist. */
  readonly VITE_ANILIST_PROXY?: string
}
