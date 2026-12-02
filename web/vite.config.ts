import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        // Draft PR 0 only, never merged: the chat lab's file keeps one name, so the line in the
        // code every visit loads that imports it stays the same as the lab changes. Under a
        // hashed name, each change to the lab renamed it there, and brotli packed that code up to
        // about 180 B bigger or smaller, past the 32 B its budget has left. Every other file keeps
        // Vite's own name.
        chunkFileNames: (chunk) =>
          chunk.name === 'ChatLab' ? 'assets/chatlab.js' : 'assets/[name]-[hash].js',
      },
    },
  },
})
