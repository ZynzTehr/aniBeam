import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { ADDRESS, chatEnvProblems, FIREBASE } from './chat-env.ts'

// Stand-ins for the four Firebase settings, which are public in every Firebase site's code.
const FIREBASE_SET = Object.fromEntries(FIREBASE.map((name) => [name, `stand-in-${name}`]))

const problemsWith = (address: string | undefined, firebase = FIREBASE_SET) =>
  chatEnvProblems({ [ADDRESS]: address, ...firebase })

test('chat is off with no address, whatever else is set, and nothing stops the build', () => {
  assert.deepEqual(chatEnvProblems({}), [])
  assert.deepEqual(problemsWith(undefined), [])
  assert.deepEqual(problemsWith(''), [])
  assert.deepEqual(problemsWith(undefined, {}), [])
})

test('an https:// address, or http:// to this computer, with no path and no last slash, builds', () => {
  for (const address of [
    'https://chat.example.com',
    'https://anibeam-chat.onrender.com',
    'https://chat.example.com:8443',
    'http://localhost:3001',
    'http://127.0.0.1:3001',
    'http://[::1]:3001',
    'http://localhost',
  ])
    assert.deepEqual(problemsWith(address), [], address)
})

test('any other address stops the build, which names it and says what an address must be', () => {
  for (const address of [
    // Anywhere but this computer, http:// is refused.
    'http://x.example',
    'http://chat.example.com:3001',
    // A path is a Socket.IO namespace, so every connection would fail; a last slash is a path.
    'https://x.example/api',
    'https://x.example/',
    'http://localhost:3001/',
    // Written one way only, as a browser writes an origin.
    'HTTPS://chat.example.com',
    'https://Chat.example.com',
    'https://chat.example.com:443',
    'https://chat.example.com?room=1',
    'https://chat.example.com#chat',
    'https://user:pass@chat.example.com',
    ' https://chat.example.com',
    'wss://chat.example.com',
    'ftp://chat.example.com',
    'chat.example.com',
    'localhost:3001',
    ' ',
  ])
    assert.deepEqual(
      problemsWith(address),
      [
        `VITE_CHAT_API_URL is ${JSON.stringify(address)}, but it must be an https:// address, or http:// to this computer (localhost or 127.0.0.1), with no path and no slash at its end, such as https://chat.example.com.`,
      ],
      address,
    )
})

test('an address without all four Firebase settings stops the build, which names each one missing', () => {
  const address = 'https://chat.example.com'
  const without = (...missing: string[]) =>
    Object.fromEntries(Object.entries(FIREBASE_SET).filter(([name]) => !missing.includes(name)))
  assert.deepEqual(problemsWith(address, {}), [
    'VITE_CHAT_API_URL is set, so chat needs all four Firebase settings for its sign-in, but VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID are missing.',
  ])
  for (const name of FIREBASE)
    assert.deepEqual(
      problemsWith(address, without(name)),
      [
        `VITE_CHAT_API_URL is set, so chat needs all four Firebase settings for its sign-in, but ${name} is missing.`,
      ],
      `${name} left out`,
    )
  // Set but blank counts as missing: a copied .env with an empty line would otherwise pass.
  assert.deepEqual(problemsWith(address, { ...FIREBASE_SET, VITE_FIREBASE_APP_ID: '  ' }), [
    'VITE_CHAT_API_URL is set, so chat needs all four Firebase settings for its sign-in, but VITE_FIREBASE_APP_ID is missing.',
  ])
  // A bad address and missing settings: both are said, so one build shows every fix to make.
  assert.equal(problemsWith('http://x.example', without(...FIREBASE.slice(1))).length, 2)
})

// The rules above are only as good as the build's use of them: vite.config.ts must run them on a
// real `vite build`. Each build here reads its settings from a folder of its own, as Vite reads
// web/.env and the like, with no VITE_ setting from this process, and stops before it bundles
// anything; without the check it would build the whole site, so this test may take that long.
test(
  'a production build stops with its message, from settings Vite reads as it builds',
  { timeout: 120_000 },
  async () => {
    for (const name of Object.keys(process.env))
      if (name.startsWith('VITE_')) delete process.env[name]
    const web = fileURLToPath(new URL('../', import.meta.url))
    const cases: [settings: Record<string, string>, says: RegExp][] = [
      [
        { ...FIREBASE_SET, [ADDRESS]: 'http://x.example' },
        /VITE_CHAT_API_URL is "http:\/\/x\.example"/,
      ],
      [
        { ...FIREBASE_SET, [ADDRESS]: 'https://x.example/api' },
        /VITE_CHAT_API_URL is "https:\/\/x\.example\/api"/,
      ],
      [
        { [ADDRESS]: 'https://x.example' },
        /VITE_FIREBASE_API_KEY, .*VITE_FIREBASE_APP_ID are missing/,
      ],
      [
        { ...FIREBASE_SET, VITE_FIREBASE_PROJECT_ID: '', [ADDRESS]: 'https://x.example' },
        /but VITE_FIREBASE_PROJECT_ID is missing\./,
      ],
    ]
    for (const [settings, says] of cases) {
      const folder = mkdtempSync(join(tmpdir(), 'anibeam-chat-env-'))
      try {
        writeFileSync(
          join(folder, '.env'),
          Object.entries(settings)
            .map(([name, value]) => `${name}=${value}`)
            .join('\n'),
        )
        await assert.rejects(
          build({ root: web, envDir: folder, logLevel: 'silent', build: { write: false } }),
          (error: Error) => {
            assert.match(error.message, /The chat's settings stop this build/)
            assert.match(error.message, says)
            return true
          },
          `the build with ${JSON.stringify(settings)} went ahead`,
        )
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    }
  },
)
