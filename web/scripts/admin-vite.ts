import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const SIGNIN_LOADER = resolve(root, 'src/admin/signin-loader.ts')

/**
 * Rewrites exact /admin and /admin/ (keeping query strings) to /admin.html during vite dev and
 * vite preview, matching web/vercel.json so local checks and previews open the separate admin page.
 */
export function adminRewrite(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url) {
      const q = req.url.indexOf('?')
      const pathname = q < 0 ? req.url : req.url.slice(0, q)
      if (pathname === '/admin' || pathname === '/admin/') {
        req.url = `/admin.html${q < 0 ? '' : req.url.slice(q)}`
      }
    }
    next()
  }
  return {
    name: 'anibeam:admin-rewrite',
    configureServer(server) {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite)
    },
  }
}

/**
 * Resolves the sign-in loader for /admin at build time:
 * - In `npm run dev` (without `--mode firebase`): dev sign-in (dev.ts)
 * - In production with VITE_CHAT_API_URL (or dev `--mode firebase`): Firebase (firebase.ts)
 * - In production without VITE_CHAT_API_URL (chat off): null (zero Firebase code shipped)
 */
export function adminSignIn(): Plugin {
  let target: 'dev' | 'firebase' | 'none' = 'none'
  return {
    name: 'anibeam:admin-signin',
    configResolved({ command, mode, env }) {
      if (command === 'serve') {
        target = mode === 'firebase' ? 'firebase' : 'dev'
      } else {
        target = env.VITE_CHAT_API_URL ? 'firebase' : 'none'
      }
    },
    load(id) {
      const clean = id.split('?', 1)[0]
      if (resolve(clean) !== SIGNIN_LOADER) return null
      if (target === 'dev')
        return `export { prepare } from ${JSON.stringify(resolve(root, 'src/features/signin/dev.ts'))}\n`
      if (target === 'firebase')
        return `export { prepare } from ${JSON.stringify(resolve(root, 'src/features/signin/firebase.ts'))}\n`
      return 'export const prepare = null\n'
    },
  }
}
