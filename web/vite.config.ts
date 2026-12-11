import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { adminRewrite, adminSignIn } from './scripts/admin-vite.ts'
import { chatEnv } from './scripts/chat-env.ts'

// https://vite.dev/config/
export default defineConfig({
  // chatEnv stops a build whose chat settings would ship a broken chat (see scripts/chat-env.ts).
  // adminRewrite & adminSignIn serve /admin during `npm run dev` and `vite preview`; production
  // builds /admin via vite.admin.config.ts so index.html's bundle stays byte-identical (+0 B).
  plugins: [react(), tailwindcss(), chatEnv(), adminRewrite(), adminSignIn()],
})
