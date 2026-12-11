import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { adminSignIn } from './scripts/admin-vite.ts'
import { chatEnv } from './scripts/chat-env.ts'

const root = fileURLToPath(new URL('.', import.meta.url))

// Standalone production build for the separate /admin entry (web/admin.html).
// Built apart from vite.config.ts (into the same dist/ with emptyOutDir: false) so normal
// visitors' index.html bundle suffers zero shared-chunk splits (+0 B on every-visit JS and CSS).
export default defineConfig({
  plugins: [chatEnv(), adminSignIn()],
  build: {
    emptyOutDir: false,
    copyPublicDir: false,
    rollupOptions: {
      input: {
        admin: resolve(root, 'admin.html'),
      },
    },
  },
})
