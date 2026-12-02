// Draft PR 0 only, never merged: weighs what Phase 7 would add to the site, for the plan's D17.
// Each scratch entry in src/lab/chat/measure/ holds only what a later PR would import, and is
// built on its own, with the site's own Vite config, for production and in memory, never into the
// site's build (nothing there imports them). Every file a build makes is weighed brotli-compressed
// at quality 11, as privacy.test.ts weighs the site's budget, and the files are added up. Writes
// src/lab/chat/bytes.ts, which the lab shows, and prints the table. Run it from web/ with
// `node scripts/lab-chat-bytes.ts`. It asks nothing of the network.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants } from 'node:zlib'
import { format, resolveConfig } from 'prettier'
import { build, version as vite, type Rolldown } from 'vite'

const web = fileURLToPath(new URL('../', import.meta.url))
const { dependencies } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
)
const socket = dependencies['socket.io-client']
const firebase = dependencies.firebase

// Each scratch entry, and what it weighs for D17.
const ENTRIES = [
  {
    file: 'src/lab/chat/measure/socket.ts',
    what: `socket.io-client ${socket}: io(), WebSocket first, then long-polling (D12 A)`,
    line: 'the chat (JS)',
  },
  {
    file: 'src/lab/chat/measure/signin.ts',
    what: `Firebase ${firebase}: initializeAuth with popup sign-in, Google, sign-out and the token`,
    line: 'the sign-in (JS)',
  },
  {
    file: 'src/lab/chat/measure/getauth.ts',
    what: `Firebase ${firebase}: the same with getAuth(), which brings every default, to compare`,
    line: 'not planned',
  },
]

const brotli = (content: string | Uint8Array) =>
  brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length

// Vite builds for production only under NODE_ENV=production (see privacy.test.ts).
process.env.NODE_ENV = 'production'
const rows = []
for (const { file, what, line } of ENTRIES) {
  const { output } = (await build({
    root: web,
    logLevel: 'silent',
    build: {
      write: false,
      rollupOptions: { input: fileURLToPath(new URL(`../${file}`, import.meta.url)) },
    },
  })) as Rolldown.RolldownOutput
  const chunks = output.filter((part) => part.type === 'chunk')
  rows.push({
    what,
    line,
    brotli: chunks.reduce((sum, chunk) => sum + brotli(chunk.code), 0),
    minified: chunks.reduce((sum, chunk) => sum + Buffer.byteLength(chunk.code), 0),
    files: chunks.length,
  })
}

const target = fileURLToPath(new URL('../src/lab/chat/bytes.ts', import.meta.url))
const source = `// Draft PR 0 only, never merged. Written by scripts/lab-chat-bytes.ts (Vite ${vite}): run it again
// rather than edit this file. What each part would weigh, brotli at quality 11, as the budget weighs.
export const BYTES = ${JSON.stringify(rows, null, 2)}
`
writeFileSync(target, await format(source, { ...(await resolveConfig(target)), filepath: target }))
console.log(`Vite ${vite}, brotli quality 11, each entry built on its own:`)
for (const { what, line, brotli, minified, files } of rows)
  console.log(`${brotli} B brotli (${minified} B minified, ${files} file) | ${line} | ${what}`)
