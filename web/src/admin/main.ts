// Entry point for /admin (web/admin.html).
import './admin.css'
import { mountAdminApp } from './app.ts'
import { prepare } from './signin-loader.ts'

function resolveAdminServer(): string {
  if (import.meta.env.DEV) {
    let set: string | null = null
    try {
      set = localStorage.getItem('anibeam:chat:dev')
    } catch {
      // Storage blocked: fall back to the local dev chat entry.
    }
    return set === 'off' ? '' : set || 'http://127.0.0.1:3001'
  }
  return import.meta.env.VITE_CHAT_API_URL || ''
}

const serverUrl = resolveAdminServer()
const root = document.getElementById('admin-root')
if (root) {
  mountAdminApp(root, { serverUrl, loadAccount: serverUrl ? prepare : null })
}
