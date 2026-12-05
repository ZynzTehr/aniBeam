// The chat's settings, checked as the site is built (the plan's fixed choice 2). Vite copies each
// VITE_ setting into the code as it builds, so a wrong one would ship, and show itself only to a
// visitor: Socket.IO reads a path in the address as a channel of its own (a "namespace"), so every
// connection to https://chat.example.com/api would fail, and an address without Firebase's
// settings would ship a chat whose sign-in fails. A build that stops leaves the last good site
// live instead. Development (npm run dev) never reads the address: chat's dev switch decides there
// (see src/lib/chat.ts).
import type { Plugin } from 'vite'

/** The chat server's address, whose presence in a build turns chat on (see src/lib/chat.ts). */
export const ADDRESS = 'VITE_CHAT_API_URL'

/** The four Firebase settings sign-in needs, so chat needs them all once its address is set. */
export const FIREBASE = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
]

// This computer's host names, as URL writes them: the server's own rule (server/src/config.ts).
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Whether `address` is an https:// origin, or an http:// one on this computer, written as such. */
function isChatOrigin(address: string) {
  try {
    const url = new URL(address)
    const allowed =
      url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.has(url.hostname))
    // An origin as a browser writes it has no path, no slash at its end and a lower-case host.
    return allowed && url.origin === address
  } catch {
    return false
  }
}

/**
 * What is wrong with the chat's settings in `env`, as Vite read them, each in a sentence: none with
 * no address, as chat is then off.
 */
export function chatEnvProblems(env: Record<string, string | undefined>): string[] {
  const address = env[ADDRESS]
  if (!address) return []
  const problems: string[] = []
  if (!isChatOrigin(address))
    problems.push(
      `${ADDRESS} is ${JSON.stringify(address)}, but it must be an https:// address, or http:// to this computer (localhost or 127.0.0.1), with no path and no slash at its end, such as https://chat.example.com.`,
    )
  const missing = FIREBASE.filter((name) => !env[name]?.trim())
  if (missing.length)
    problems.push(
      `${ADDRESS} is set, so chat needs all four Firebase settings for its sign-in, but ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.`,
    )
  return problems
}

/** Stops `vite build` while the chat's settings are wrong, saying what is wrong with them. */
export const chatEnv = (): Plugin => ({
  name: 'anibeam:chat-env',
  configResolved({ command, env }) {
    const problems = command === 'build' ? chatEnvProblems(env) : []
    if (problems.length)
      throw new Error(`The chat's settings stop this build:\n- ${problems.join('\n- ')}`)
  },
})
