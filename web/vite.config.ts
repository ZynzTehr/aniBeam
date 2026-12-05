import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { chatEnv } from './scripts/chat-env.ts'

// https://vite.dev/config/
export default defineConfig({
  // chatEnv stops a build whose chat settings would ship a broken chat (see scripts/chat-env.ts).
  plugins: [react(), tailwindcss(), chatEnv()],
})
