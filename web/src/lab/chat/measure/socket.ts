// Draft PR 0 only, never merged: a scratch entry that scripts/lab-chat-bytes.ts builds on its own,
// to weigh socket.io-client for the plan's D17. Nothing in the site imports it, so the site's build
// never holds it. It uses what PR 3 would: io(), WebSocket first, then long-polling if that fails
// (D12 A), and the sign-in's token sent at each connection. Kept on window, so the build keeps it.
import { io } from 'socket.io-client'

Object.assign(window, {
  abLabBytes: (address: string, token: () => Promise<string | null>) =>
    io(address, {
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
      auth: (send) => void token().then((idToken) => send(idToken ? { token: idToken } : {})),
    }),
})
