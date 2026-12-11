// End-to-end browser checks for the standalone /admin Mod Desk (Phase 7.5 PR 2).
// Each test seeds its own handles so every test can run in isolation without cross-test coupling.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { io } from 'socket.io-client'
import { build } from 'vite'
import { BASE_URL, Browser } from './browser.ts'
import { ChatServer, freePort } from './chatServer.ts'

const WEB = fileURLToPath(new URL('../', import.meta.url))
const VITE = join(dirname(fileURLToPath(import.meta.resolve('vite/package.json'))), 'bin/vite.js')
const ORIGIN = new URL(BASE_URL).origin
const DESKTOP = { width: 1440, height: 900 }
const PHONE_390 = { width: 390, height: 844, phone: true }
const PHONE_320 = { width: 320, height: 700, phone: true }
const START_MS = 30_000

let server: ChatServer
let admin: Browser
let guest: Browser

before(async () => {
  server = await ChatServer.start()
  admin = await Browser.open()
  guest = await Browser.open()
  await Promise.all([server.use(admin), server.use(guest)])
})

after(async () => {
  try {
    await Promise.allSettled([admin?.close(), guest?.close()])
  } finally {
    await server?.stop()
  }
})

const problemsBefore = { admin: 0, guest: 0 }
beforeEach(() => {
  problemsBefore.admin = admin.problems.length
  problemsBefore.guest = guest.problems.length
})
afterEach(() => {
  assert.deepEqual(
    [...admin.problems.slice(problemsBefore.admin), ...guest.problems.slice(problemsBefore.guest)],
    [],
    'a page reported console errors or exceptions',
  )
})

/** Navigates `on` through about:blank first so waitFor never reads a stale prior document. */
async function loadAdmin(
  on: Browser,
  {
    width = DESKTOP.width,
    height = DESKTOP.height,
    phone = false,
    reduceMotion = true,
    forcedColors = false,
    url = new URL('/admin', BASE_URL).href,
  }: {
    width?: number
    height?: number
    phone?: boolean
    reduceMotion?: boolean
    forcedColors?: boolean
    url?: string
  } = {},
) {
  await on.send('Page.navigate', { url: 'about:blank' })
  assert.ok(
    await on.waitFor(`location.href === 'about:blank'`, 10_000),
    'never reached about:blank',
  )
  await on.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: phone ? 2 : 1,
    mobile: phone,
  })
  await on.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value: reduceMotion ? 'reduce' : 'no-preference' },
      ...(forcedColors ? [{ name: 'forced-colors', value: 'active' }] : []),
    ],
  })
  await on.send('Page.navigate', { url })
  assert.ok(
    await on.waitFor(
      `location.href !== 'about:blank' && document.readyState === 'complete' && Boolean(document.querySelector('#admin-root main'))`,
      30_000,
    ),
    `#admin-root main never rendered at ${url}`,
  )
  await on.evaluate('document.fonts.ready.then(() => true)')
}

async function typeHere(on: Browser, text: string) {
  for (const ch of text) await on.send('Input.insertText', { text: ch })
}

async function replaceInput(on: Browser, selector: string, text: string) {
  const ok = await on.evaluate<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return false
    el.focus()
    el.select()
    return true
  })()`)
  assert.ok(ok, `missing input ${selector}`)
  await on.press('Backspace')
  if (text) await typeHere(on, text)
}

async function clickButton(on: Browser, label: string, within = '#admin-root') {
  const ok = await on.evaluate<boolean>(`(() => {
    const btn = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find(
      (b) => b.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(label)},
    )
    if (!btn) return false
    btn.click()
    return true
  })()`)
  assert.ok(ok, `no button "${label}" inside ${within}`)
}

async function signInAdminPage(on: Browser, name: string) {
  assert.ok(
    await on.waitFor(
      `Boolean(document.querySelector('#ab-adm-dev-name')) && [...document.querySelectorAll('button')].some((b) => b.textContent === 'Continue with Google' && !b.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'dev sign-in form never became ready on /admin',
  )
  await replaceInput(on, '#ab-adm-dev-name', name)
  await clickButton(on, 'Continue with Google')
}

const ensuredUsers = new Set<string>()
async function ensureUser(handle: string) {
  if (ensuredUsers.has(handle)) return
  const res = await fetch(`${server.address}/me/handle`, {
    method: 'POST',
    headers: {
      authorization: `Bearer dev:${handle}`,
      'content-type': 'application/json',
      origin: ORIGIN,
    },
    body: JSON.stringify({ handle }),
  })
  assert.ok(res.status === 201 || res.status === 409, `ensureUser(${handle}) -> ${res.status}`)
  ensuredUsers.add(handle)
}

async function reportAs(
  handle: string,
  messageId: number,
  reason: 'spoiler' | 'abuse' | 'spam' | 'other',
) {
  await ensureUser(handle)
  const socket = io(server.address, {
    auth: { token: `dev:${handle}` },
    transports: ['websocket'],
    extraHeaders: { origin: ORIGIN },
    reconnection: false,
  })
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`socket connect timeout for ${handle}`)), 10_000)
      socket.once('connect', () => {
        clearTimeout(t)
        resolve()
      })
      socket.once('connect_error', (err) => {
        clearTimeout(t)
        reject(err)
      })
    })
    const ack = await new Promise<{ ok?: boolean; error?: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`report ack timeout for ${handle}`)), 10_000)
      socket.emit(
        'message:report',
        { id: messageId, reason },
        (reply: { ok?: boolean; error?: string }) => {
          clearTimeout(t)
          resolve(reply)
        },
      )
    })
    assert.equal(
      ack.ok,
      true,
      `reportAs(${handle}, ${messageId}, ${reason}) failed: ${JSON.stringify(ack)}`,
    )
  } finally {
    socket.disconnect()
  }
}

async function openGuestRoom(ep: number) {
  await guest.forget()
  await guest.load({
    ...DESKTOP,
    reduceMotion: true,
    url: new URL(`/anime/154587?ep=${ep}`, BASE_URL).href,
  })
  assert.ok(
    await guest.waitFor(`Boolean(document.querySelector('.ab-chat-room[data-live]'))`, 10_000),
    `guest room ep ${ep} never went live`,
  )
}

async function stopChild(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const gone = once(child, 'exit')
  child.kill('SIGTERM')
  await gone
}

async function startPreview(out: string, port: number): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [
      VITE,
      'preview',
      '--outDir',
      out,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let output = ''
  const keep = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-4000))
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  const exited = once(child, 'exit').then(([code, signal]) => {
    throw new Error(
      `vite preview stopped (${signal ?? `exit ${code}`}) on port ${port}:\n${output}`,
    )
  })
  exited.catch(() => {})
  const started = Date.now()
  while (Date.now() - started < START_MS) {
    const ok = await Promise.race([
      exited,
      fetch(`http://127.0.0.1:${port}/admin`).then(
        (r) => r.ok,
        () => false,
      ),
    ])
    if (ok) return child
    await Promise.race([exited, new Promise((r) => setTimeout(r, 200))])
  }
  await stopChild(child)
  throw new Error(`vite preview never answered on port ${port}:\n${output}`)
}

const listed = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))

async function assertPhoneFit(on: Browser, label: string, width: number) {
  const layout = await on.evaluate<{ overflow: number; undersized: string[] }>(`(() => {
    const overflow = document.documentElement.scrollWidth - innerWidth
    const undersized = [...document.querySelectorAll('#admin-root button, #admin-root a')].filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && (r.height < 43.5 || r.width < 43.5)
    }).map((el) => el.textContent.trim() + ' (' + Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height) + ')')
    return { overflow, undersized }
  })()`)
  assert.equal(
    layout.overflow,
    0,
    `horizontal overflow of ${layout.overflow}px on ${label} at ${width}px`,
  )
  assert.deepEqual(layout.undersized, [], `undersized touch targets on ${label} at ${width}px`)
}

test('access gates: signed out, invalid dev name, 403 Forbidden, error gate with Try again, and owner dashboard landmarks', async () => {
  await loadAdmin(admin)
  assert.ok(
    await admin.waitFor(
      `[...document.querySelectorAll('button')].some((b) => b.textContent === 'Continue with Google' && !b.hasAttribute('aria-disabled'))`,
      10_000,
    ),
    'Continue with Google never became ready',
  )

  const initial = await admin.evaluate<{
    robots: string | null
    heading: string | null
    badge: string | null
    backHref: string | null
  }>(`({
    robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null,
    heading: document.querySelector('h1')?.textContent ?? null,
    badge: document.querySelector('.ab-adm-badge')?.textContent ?? null,
    backHref: document.querySelector('a.ab-adm-btn')?.getAttribute('href') ?? null,
  })`)
  assert.deepEqual(initial, {
    robots: 'noindex, nofollow',
    heading: 'AniBeam Mod Desk',
    badge: 'SIGNED OUT',
    backHref: '/',
  })

  // Invalid dev name shows inline error and announces via persistent alert live region.
  await signInAdminPage(admin, 'bad name!')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('#ab-adm-signin-error.ab-adm-error')?.textContent.includes('1 to 20')) && Boolean(document.querySelector('footer [role="alert"]')?.textContent.includes('1 to 20'))`,
      5000,
    ),
    'invalid dev name did not show and announce validation error',
  )

  // Non-admin user gets 403 Forbidden gate with no dashboard data.
  await signInAdminPage(admin, 't1_regular')
  assert.ok(
    await admin.waitFor(
      `document.querySelector('h1')?.textContent === 'Admin access required'`,
      10_000,
    ),
    'non-admin did not land on 403 Forbidden gate',
  )
  assert.equal(
    await admin.evaluate(`document.querySelector('.ab-adm-badge')?.textContent`),
    '403 FORBIDDEN',
  )
  assert.equal(await admin.evaluate(`document.querySelectorAll('[role="tab"]').length`), 0)

  // Sign out returns to signed-out gate, then server failure shows error gate and Try again recovers.
  await clickButton(admin, 'Sign out')
  await admin.failRequests(/\/admin\/me$/)
  try {
    await signInAdminPage(admin, 'admin')
    assert.ok(
      await admin.waitFor(
        `document.querySelector('h1')?.textContent === 'Mod Desk couldn’t load'`,
        10_000,
      ),
      'failed /admin/me did not show error gate',
    )
  } finally {
    await admin.failRequests(null)
  }

  await clickButton(admin, 'Try again')
  assert.ok(
    await admin.waitFor(`Boolean(document.querySelector('[role="tablist"]'))`, 10_000),
    'Try again did not recover into owner dashboard',
  )

  const dash = await admin.evaluate<{
    roleBadge: string | null
    headerOutsideMain: boolean
    tabs: string[]
    ariaControlsCount: number
    kpis: string[]
  }>(`({
    roleBadge: document.querySelector('.ab-adm-head-right .ab-adm-badge')?.textContent ?? null,
    headerOutsideMain: Boolean(document.querySelector('header.ab-adm-head')) && !document.querySelector('main header.ab-adm-head'),
    tabs: [...document.querySelectorAll('[role="tab"]')].map((t) => t.dataset.tab),
    ariaControlsCount: [...document.querySelectorAll('[role="tab"][aria-controls]')].length,
    kpis: [...document.querySelectorAll('[data-stat]')].map((s) => s.dataset.stat),
  })`)
  assert.deepEqual(dash, {
    roleBadge: 'OWNER',
    headerOutsideMain: true,
    tabs: ['reports', 'users', 'rooms', 'audit'],
    ariaControlsCount: 1,
    kpis: ['openReports', 'hiddenMessages', 'activeBans', 'admins'],
  })
})

test('live moderation across two windows: Hide message live removes message without reload, and Restore brings it back', async () => {
  const roomKey = 'anime:154587:ep:5'
  const msg = await server.seed(roomKey, 't2_nao', 'Live moderation test message')
  await reportAs('t2_aki', msg.id, 'abuse')
  await reportAs('t2_rei', msg.id, 'spam')

  await openGuestRoom(5)
  assert.ok(
    await guest.waitFor(
      `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].some((n) => n.textContent === 'Live moderation test message')`,
      10_000,
    ),
    'guest never saw seeded message',
  )

  await loadAdmin(admin)
  await signInAdminPage(admin, 'admin')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-message-id="${msg.id}"]'))`,
      10_000,
    ),
    'reported message never appeared in Reports open queue',
  )

  const cardText = await admin.evaluate<string>(
    `document.querySelector('article[data-message-id="${msg.id}"]')?.textContent ?? ''`,
  )
  assert.ok(cardText.includes('2 REPORTS'), `missing 2 REPORTS badge: ${cardText}`)
  assert.ok(cardText.includes('@t2_nao'), `missing author @t2_nao: ${cardText}`)
  assert.ok(
    cardText.includes('@t2_aki') && cardText.includes('ABUSE'),
    `missing reporter t2_aki/abuse`,
  )
  assert.ok(
    cardText.includes('@t2_rei') && cardText.includes('SPAM'),
    `missing reporter t2_rei/spam`,
  )
  assert.ok(cardText.includes(roomKey), `missing room key ${roomKey}`)

  // Click Hide message live -> guest room updates live without reload.
  await clickButton(admin, 'Hide message live', `article[data-message-id="${msg.id}"]`)
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('[role="status"]')?.textContent.includes('Hid message #${msg.id} live'))`,
      10_000,
    ),
    'status live region never announced live hide',
  )
  assert.ok(
    await admin.waitFor(`!document.querySelector('article[data-message-id="${msg.id}"]')`, 10_000),
    'hidden message did not leave Open queue',
  )
  assert.ok(
    await guest.waitFor(
      `[...document.querySelectorAll('.ab-chat-msg')].some((m) => m.textContent.includes('A message here was hidden after reports.')) && ![...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].some((n) => n.textContent === 'Live moderation test message')`,
      10_000,
    ),
    'guest room did not replace hidden message live without reload',
  )

  // Switch to Hidden / Resolved -> card loads with HIDDEN badge and Restore button.
  await clickButton(admin, 'Hidden / Resolved')
  assert.ok(
    await admin.waitFor(
      `document.querySelector('[data-focus-key="report-status:resolved"]')?.getAttribute('aria-pressed') === 'true' && Boolean(document.querySelector('article[data-message-id="${msg.id}"]')?.textContent.includes('HIDDEN'))`,
      10_000,
    ),
    'hidden message with HIDDEN badge never loaded in Hidden / Resolved filter',
  )

  // Restore message -> reloading guest room brings the message back.
  await clickButton(
    admin,
    'Restore message & dismiss reports',
    `article[data-message-id="${msg.id}"]`,
  )
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('[role="status"]')?.textContent.includes('Restored message #${msg.id}'))`,
      10_000,
    ),
    'status live region never announced restore',
  )

  await openGuestRoom(5)
  assert.ok(
    await guest.waitFor(
      `[...document.querySelectorAll('.ab-chat-msg .ab-chat-text')].some((n) => n.textContent === 'Live moderation test message')`,
      10_000,
    ),
    'restored message did not reappear after guest reload',
  )
})

test('auto-hidden message, Confirm hide, Dismiss reports, room chip jump, Room pagination, and Audit Log (zero UIDs)', async () => {
  const roomKey = 'anime:154587:ep:6'
  const autoMsg = await server.seed(roomKey, 't3_nao', 'Auto-hide three reports body')
  await reportAs('t3_rep1', autoMsg.id, 'spoiler')
  await reportAs('t3_rep2', autoMsg.id, 'spoiler')
  await reportAs('t3_rep3', autoMsg.id, 'abuse')

  const falseAlarm = await server.seed(roomKey, 't3_kei', 'False alarm visible body')
  await reportAs('t3_rep1', falseAlarm.id, 'other')

  // Seed 52 messages in ep 8 to verify Room inspector keyset pagination (50 + Load earlier messages).
  const pagedRoom = 'anime:154587:ep:8'
  for (let i = 1; i <= 52; i++) {
    await server.seed(pagedRoom, 't3_kei', `Paged msg ${i}`)
  }

  await loadAdmin(admin)
  await signInAdminPage(admin, 'admin')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-message-id="${autoMsg.id}"]')) && Boolean(document.querySelector('article[data-message-id="${falseAlarm.id}"]'))`,
      10_000,
    ),
    'seeded reports never appeared in Open queue',
  )

  // Clicking the room chip on falseAlarm jumps directly to Rooms tab and focuses #ab-adm-room-key.
  await admin.evaluate(
    `document.querySelector('article[data-message-id="${falseAlarm.id}"] .ab-adm-room-btn').click(); true`,
  )
  assert.ok(
    await admin.waitFor(
      `document.querySelector('#tab-rooms')?.getAttribute('aria-selected') === 'true' && document.activeElement?.id === 'ab-adm-room-key' && Boolean(document.querySelector('article[data-message-id="${autoMsg.id}"]')) && Boolean(document.querySelector('article[data-message-id="${falseAlarm.id}"]'))`,
      10_000,
    ),
    'room chip jump did not open Rooms tab, focus input, and load room messages',
  )

  // Switch back to Reports to Confirm hide on autoMsg and Dismiss reports on falseAlarm.
  await admin.evaluate(`document.querySelector('[data-tab="reports"]').click(); true`)
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('#panel-reports article[data-message-id="${autoMsg.id}"]'))`,
      10_000,
    ),
  )
  const autoText = await admin.evaluate<string>(
    `document.querySelector('article[data-message-id="${autoMsg.id}"]')?.textContent ?? ''`,
  )
  assert.ok(autoText.includes('AUTO-HIDDEN'), `missing AUTO-HIDDEN badge: ${autoText}`)
  await clickButton(
    admin,
    'Confirm hide & clear reports',
    `article[data-message-id="${autoMsg.id}"]`,
  )
  assert.ok(
    await admin.waitFor(
      `!document.querySelector('article[data-message-id="${autoMsg.id}"]')`,
      10_000,
    ),
    'confirmed auto-hidden message did not leave Open queue',
  )

  await admin.evaluate(
    `document.querySelector('[data-focus-key="dismiss:${falseAlarm.id}"]').focus(); true`,
  )
  await admin.press('Enter')
  assert.ok(
    await admin.waitFor(
      `!document.querySelector('article[data-message-id="${falseAlarm.id}"]') && document.activeElement !== document.body && Boolean(document.querySelector('#admin-root')?.contains(document.activeElement))`,
      10_000,
    ),
    'dismissed report did not leave Open queue or dropped keyboard focus to document.body',
  )

  // Rooms tab: rejects invalid room key, clears error as user edits, then paginates 52 messages.
  await admin.evaluate(`document.querySelector('[data-tab="rooms"]').click(); true`)
  assert.ok(await admin.waitFor(`Boolean(document.querySelector('#ab-adm-room-key'))`, 5000))
  await replaceInput(admin, '#ab-adm-room-key', 'bad-room-key')
  await clickButton(admin, 'Load room')
  assert.ok(
    await admin.waitFor(
      `document.querySelector('#ab-adm-room-key')?.getAttribute('aria-invalid') === 'true' && Boolean(document.querySelector('#ab-adm-room-error[role="alert"]')?.textContent.includes('anime:154587:ep:5'))`,
      5000,
    ),
    'invalid room key did not show linked inline alert error',
  )
  await typeHere(admin, 'x')
  assert.ok(
    await admin.waitFor(
      `!document.querySelector('#ab-adm-room-error') && !document.querySelector('#ab-adm-room-key')?.hasAttribute('aria-invalid')`,
      5000,
    ),
    'editing room key did not clear inline error immediately',
  )

  await replaceInput(admin, '#ab-adm-room-key', pagedRoom)
  await clickButton(admin, 'Load room')
  assert.ok(
    await admin.waitFor(
      `document.querySelectorAll('#panel-rooms article[data-message-id]').length === 50 && Boolean(document.querySelector('[data-focus-key="more:rooms"]'))`,
      10_000,
    ),
    'Rooms inspector did not show first 50 messages and Load earlier messages button',
  )
  await clickButton(admin, 'Load earlier messages')
  assert.ok(
    await admin.waitFor(
      `document.querySelectorAll('#panel-rooms article[data-message-id]').length === 52 && !document.querySelector('[data-focus-key="more:rooms"]')`,
      10_000,
    ),
    'Load earlier messages did not append remaining 2 messages',
  )

  // Audit Log tab: newest-first actions from this test (>= 2), readable copy, zero auth UIDs (`dev:`).
  await admin.evaluate(`document.querySelector('[data-tab="audit"]').click(); true`)
  assert.ok(
    await admin.waitFor(`document.querySelectorAll('.ab-adm-audit-row').length >= 2`, 10_000),
  )
  const audit = await admin.evaluate<{ text: string; ids: number[] }>(`({
    text: document.querySelector('#panel-audit')?.textContent ?? '',
    ids: [...document.querySelectorAll('.ab-adm-audit-row')].map((r) => Number(r.dataset.actionId)),
  })`)
  assert.ok(audit.text.includes('HIDE MSG'), 'audit log missing HIDE MSG')
  assert.ok(audit.text.includes('DISMISS'), 'audit log missing DISMISS')
  assert.equal(audit.text.includes('dev:'), false, `audit log leaked raw auth UID`)
  for (let i = 1; i < audit.ids.length; i++) {
    assert.ok(
      audit.ids[i - 1] > audit.ids[i],
      `audit log not newest-first: ${JSON.stringify(audit.ids)}`,
    )
  }
})

test('Users & Bans: search + Clear, history toggle focus, Ban Drawer Esc + validation, timed/permanent ban enforcement, Admins filter, and live 403 ejection on revoke', async () => {
  // Self-contained fixtures so this test runs cleanly in isolation.
  const histMsg = await server.seed('anime:154587:ep:9', 't4_nao', 'User history sample message')
  await ensureUser('t4_aki')

  await loadAdmin(admin)
  await signInAdminPage(admin, 'admin')
  assert.ok(await admin.waitFor(`Boolean(document.querySelector('[data-tab="users"]'))`, 10_000))
  await admin.evaluate(`document.querySelector('[data-tab="users"]').click(); true`)
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-user-handle="t4_nao"]')) && Boolean(document.querySelector('article[data-user-handle="t4_aki"]'))`,
      10_000,
    ),
    'Users tab did not list seeded users t4_nao and t4_aki',
  )

  // Inline user message history opens and collapses by keyboard while preserving focus on toggle button.
  await admin.evaluate(
    `document.querySelector('[data-focus-key="user-history:t4_nao"]').focus(); true`,
  )
  await admin.press('Enter')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-user-handle="t4_nao"] .ab-adm-sublist blockquote')?.textContent.includes('User history sample message'))`,
      10_000,
    ),
    't4_nao message history never loaded inline',
  )
  // Hiding and restoring inside inline user history preserves keyboard focus on hist-vis:<id>.
  await admin.evaluate(
    `document.querySelector('[data-focus-key="hist-vis:${histMsg.id}"]').focus(); true`,
  )
  await admin.press('Enter')
  assert.ok(
    await admin.waitFor(
      `document.querySelector('[data-focus-key="hist-vis:${histMsg.id}"]')?.textContent === 'Restore message' && document.activeElement?.dataset.focusKey === 'hist-vis:${histMsg.id}'`,
      10_000,
    ),
    'hiding message in inline user history dropped focus off hist-vis button',
  )
  await admin.press('Enter')
  assert.ok(
    await admin.waitFor(
      `document.querySelector('[data-focus-key="hist-vis:${histMsg.id}"]')?.textContent === 'Hide message live' && document.activeElement?.dataset.focusKey === 'hist-vis:${histMsg.id}'`,
      10_000,
    ),
    'restoring message in inline user history dropped focus off hist-vis button',
  )
  await admin.evaluate(
    `document.querySelector('[data-focus-key="user-history:t4_nao"]').focus(); true`,
  )
  await admin.press('Enter')
  assert.ok(
    await admin.waitFor(
      `!document.querySelector('article[data-user-handle="t4_nao"] .ab-adm-sublist') && document.activeElement?.dataset.focusKey === 'user-history:t4_nao'`,
      5000,
    ),
    'Hide messages did not collapse inline history while preserving focus',
  )

  // Search filter narrows to @t4_aki; Clear restores list and focuses search input.
  await replaceInput(admin, '#ab-adm-user-search', 't4_aki')
  await admin.press('Enter')
  assert.ok(
    await admin.waitFor(
      `document.querySelectorAll('article[data-user-handle]').length === 1 && Boolean(document.querySelector('article[data-user-handle="t4_aki"]'))`,
      10_000,
    ),
    'user search for t4_aki did not filter list',
  )
  await clickButton(admin, 'Clear')
  assert.ok(
    await admin.waitFor(
      `document.activeElement?.id === 'ab-adm-user-search' && Boolean(document.querySelector('article[data-user-handle="t4_nao"]'))`,
      10_000,
    ),
    'Clear did not restore full list and return focus to search input',
  )

  // Ban Drawer: aria-expanded toggles, Esc closes & restores focus, over-200-char reason shows alert and clears on edit.
  await clickButton(admin, 'Ban…', 'article[data-user-handle="t4_aki"]')
  assert.ok(
    await admin.waitFor(
      `document.activeElement?.id === 'ab-adm-ban-reason' && document.querySelector('[data-focus-key="user-ban:t4_aki"]')?.getAttribute('aria-expanded') === 'true'`,
      5000,
    ),
    'opening Ban Drawer did not focus reason input and set aria-expanded',
  )
  await admin.press('Escape')
  assert.ok(
    await admin.waitFor(
      `!document.querySelector('.ab-adm-drawer') && document.activeElement?.dataset.focusKey === 'user-ban:t4_aki'`,
      5000,
    ),
    'Esc did not close Ban Drawer and restore focus to opener button',
  )

  await clickButton(admin, 'Ban…', 'article[data-user-handle="t4_aki"]')
  assert.ok(await admin.waitFor(`Boolean(document.querySelector('#ab-adm-ban-reason'))`, 5000))
  // Overlong reason fails validation, links aria-describedby, focuses input, and clears on edit.
  await admin.evaluate(`(() => {
    const el = document.querySelector('#ab-adm-ban-reason')
    el.value = 'x'.repeat(201)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await clickButton(admin, 'Confirm 24 h ban', '.ab-adm-drawer')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('#ab-adm-ban-error[role="alert"]')) && document.querySelector('#ab-adm-ban-reason')?.getAttribute('aria-invalid') === 'true' && Boolean(document.querySelector('#ab-adm-ban-reason')?.getAttribute('aria-describedby')?.includes('ab-adm-ban-error')) && document.activeElement?.id === 'ab-adm-ban-reason'`,
      5000,
    ),
    'overlong ban reason did not trigger linked inline error and focus input',
  )
  await admin.evaluate(`(() => {
    const el = document.querySelector('#ab-adm-ban-reason')
    el.value = 'Short reason'
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  assert.ok(
    await admin.waitFor(
      `!document.querySelector('#ab-adm-ban-error') && !document.querySelector('#ab-adm-ban-reason')?.hasAttribute('aria-invalid')`,
      5000,
    ),
    'editing ban reason did not clear inline error immediately',
  )

  // Keyboard duration switching (7 d -> 24 h) keeps focus on pill; confirm timed ban with long unbroken URL reason.
  await admin.evaluate(`document.querySelector('[data-focus-key="ban-dur:168"]').focus(); true`)
  await admin.press('Enter')
  assert.equal(
    await admin.evaluate<string | null>(`document.activeElement?.dataset.focusKey ?? null`),
    'ban-dur:168',
    'selecting 7 d pill by keyboard lost focus',
  )
  await admin.evaluate(`document.querySelector('[data-focus-key="ban-dur:24"]').focus(); true`)
  await admin.press('Enter')
  assert.equal(
    await admin.evaluate<string | null>(`document.activeElement?.dataset.focusKey ?? null`),
    'ban-dur:24',
    'selecting 24 h pill by keyboard lost focus',
  )
  const longReason = 'https://spam.example.test/' + 'a'.repeat(90)
  await admin.evaluate(`(() => {
    const el = document.querySelector('#ab-adm-ban-reason')
    el.value = ${JSON.stringify(longReason)}
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await admin.evaluate(
    `document.querySelector('[data-focus-key="ban-confirm:user:t4_aki"]').focus(); true`,
  )
  await admin.press('Enter')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('[role="status"]')?.textContent.includes('Banned @t4_aki for 24 h.')) && !document.querySelector('.ab-adm-drawer') && document.activeElement?.dataset.focusKey === 'user-ban:t4_aki'`,
      10_000,
    ),
    'timed ban confirmation never announced or dropped keyboard focus after closing drawer',
  )

  // Verify live ban enforcement on GET /me for t4_aki.
  const meBanned = (await fetch(`${server.address}/me`, {
    headers: { authorization: 'Bearer dev:t4_aki', origin: ORIGIN },
  }).then((r) => r.json())) as { banned: boolean }
  assert.equal(meBanned.banned, true, 'server /me did not reflect active ban on t4_aki')

  // Banned filter lists @t4_aki and EXCLUDES unbanned @t4_nao (non-tautological check).
  await admin.evaluate(
    `document.querySelector('[data-focus-key="user-filter:banned"]').click(); true`,
  )
  assert.ok(
    await admin.waitFor(
      `document.querySelector('[data-focus-key="user-filter:banned"]')?.getAttribute('aria-pressed') === 'true' && Boolean(document.querySelector('article[data-user-handle="t4_aki"]')) && !document.querySelector('article[data-user-handle="t4_nao"]')`,
      10_000,
    ),
    'Banned filter did not isolate banned @t4_aki',
  )

  // Unban clears ban -> @t4_aki leaves Banned filter and /me reports banned: false.
  await clickButton(admin, 'Unban', 'article[data-user-handle="t4_aki"]')
  assert.ok(
    await admin.waitFor(`!document.querySelector('article[data-user-handle="t4_aki"]')`, 10_000),
    'Unban did not remove @t4_aki from Banned filter',
  )
  const meUnbanned = (await fetch(`${server.address}/me`, {
    headers: { authorization: 'Bearer dev:t4_aki', origin: ORIGIN },
  }).then((r) => r.json())) as { banned: boolean }
  assert.equal(meUnbanned.banned, false, 'server /me still showed banned after Unban')

  // Owner promotes @t4_aki -> Admins filter shows @t4_aki; @t4_aki signs in on guest browser with ADMIN badge & zero role buttons.
  const adminsBefore = Number(
    await admin.evaluate(`document.querySelector('[data-stat="admins"]')?.textContent ?? '0'`),
  )
  await admin.evaluate(`document.querySelector('[data-focus-key="user-filter:all"]').click(); true`)
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-user-handle="t4_aki"]'))`,
      10_000,
    ),
  )
  await clickButton(admin, 'Make admin', 'article[data-user-handle="t4_aki"]')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-user-handle="t4_aki"]')?.textContent.includes('ADMIN')) && Number(document.querySelector('[data-stat="admins"]')?.textContent) === ${adminsBefore + 1}`,
      10_000,
    ),
    'Make admin did not update @t4_aki badge and increment admins KPI',
  )

  await admin.evaluate(
    `document.querySelector('[data-focus-key="user-filter:admins"]').click(); true`,
  )
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-user-handle="t4_aki"]')) && !document.querySelector('article[data-user-handle="t4_nao"]')`,
      10_000,
    ),
    'Admins filter did not isolate promoted @t4_aki',
  )

  // Open /admin in second browser (`guest`) as promoted admin @t4_aki.
  await loadAdmin(guest)
  await signInAdminPage(guest, 't4_aki')
  assert.ok(
    await guest.waitFor(
      `document.querySelector('.ab-adm-head-right .ab-adm-badge')?.textContent === 'ADMIN'`,
      10_000,
    ),
    'promoted admin @t4_aki did not open Mod Desk with ADMIN badge',
  )
  await guest.evaluate(`document.querySelector('[data-tab="users"]').click(); true`)
  assert.ok(
    await guest.waitFor(
      `Boolean(document.querySelector('article[data-user-handle="t4_nao"]'))`,
      10_000,
    ),
    'promoted admin Users tab did not load t4_nao',
  )
  const akiButtons = await guest.evaluate<string[]>(
    `[...document.querySelectorAll('#panel-users button')].map((b) => b.textContent.trim())`,
  )
  assert.equal(akiButtons.includes('Make admin'), false, 'non-owner admin saw Make admin button')
  assert.equal(
    akiButtons.includes('Revoke admin'),
    false,
    'non-owner admin saw Revoke admin button',
  )

  // Owner revokes @t4_aki while @t4_aki is still on the dashboard -> @t4_aki's next request ejects to 403 Forbidden.
  await clickButton(admin, 'Revoke admin', 'article[data-user-handle="t4_aki"]')
  assert.ok(
    await admin.waitFor(
      `Number(document.querySelector('[data-stat="admins"]')?.textContent) === ${adminsBefore}`,
      10_000,
    ),
    'Revoke admin did not decrement admins KPI',
  )
  await guest.evaluate(`document.querySelector('[data-tab="reports"]').click(); true`)
  assert.ok(
    await guest.waitFor(
      `document.querySelector('h1')?.textContent === 'Admin access required'`,
      10_000,
    ),
    'mid-session revoked admin was not ejected to 403 Forbidden',
  )
})

test('XSS text safety, keyboard roving tabs, cross-tab sign-out, 390px/320px phone fit across tabs with long ban reason, reduced motion, and forced-colors', async () => {
  const xssBody = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>'
  const xssMsg = await server.seed('anime:154587:ep:7', 't5_WWWWWWWWWWWWWWWW', xssBody)
  await reportAs('t5_rep', xssMsg.id, 'abuse')

  await loadAdmin(admin, { ...DESKTOP, reduceMotion: true })
  await signInAdminPage(admin, 'admin')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-message-id="${xssMsg.id}"]'))`,
      10_000,
    ),
    'XSS test message never loaded',
  )

  // Message renders literally as escaped text; zero script/onerror execution.
  const xssCheck = await admin.evaluate<{ quote: string; executed: unknown; imgs: number }>(`({
    quote: document.querySelector('article[data-message-id="${xssMsg.id}"] blockquote')?.textContent ?? '',
    executed: window.__xss ?? null,
    imgs: document.querySelectorAll('article[data-message-id="${xssMsg.id}"] blockquote img, article[data-message-id="${xssMsg.id}"] blockquote script').length,
  })`)
  assert.deepEqual(xssCheck, { quote: xssBody, executed: null, imgs: 0 })

  // Keyboard roving tabindex across tabs: ArrowRight, End, Home, ArrowLeft wrap.
  await admin.evaluate(`document.querySelector('#tab-reports').focus(); true`)
  await admin.press('ArrowRight')
  assert.equal(await admin.evaluate(`document.activeElement?.id`), 'tab-users')
  assert.equal(
    await admin.evaluate(`document.querySelector('#tab-users')?.getAttribute('aria-selected')`),
    'true',
  )
  await admin.press('End')
  assert.equal(await admin.evaluate(`document.activeElement?.id`), 'tab-audit')
  await admin.press('Home')
  assert.equal(await admin.evaluate(`document.activeElement?.id`), 'tab-reports')
  await admin.press('ArrowLeft')
  assert.equal(await admin.evaluate(`document.activeElement?.id`), 'tab-audit')

  // Reduced motion: zero moving CSS/WAAPI animations running after tab switches.
  const movingAnimations = await admin.evaluate<number>(
    `document.getAnimations().filter((a) => a.playState === 'running').length`,
  )
  assert.equal(movingAnimations, 0, 'animations ran under prefers-reduced-motion: reduce')

  // Cross-tab sign-out immediately clears dashboard back to Signed out gate.
  await admin.evaluate(`new BroadcastChannel('anibeam:dev-sign-in').postMessage('admin'); true`)
  assert.ok(
    await admin.waitFor(
      `document.querySelector('h1')?.textContent === 'AniBeam Mod Desk' && !document.querySelector('[role="tablist"]')`,
      5000,
    ),
    'cross-tab sign-out did not clear Mod Desk dashboard',
  )

  // Ban a dedicated handle with a 120-char unbroken URL reason to verify zero horizontal overflow at 320px/390px.
  await ensureUser('t5_longban')
  await loadAdmin(admin, { ...PHONE_320, reduceMotion: true })
  await signInAdminPage(admin, 'admin')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-message-id="${xssMsg.id}"]'))`,
      10_000,
    ),
    'Reports tab did not render at 320px',
  )
  await assertPhoneFit(admin, 'Reports tab', 320)

  // Check Users tab with Ban Drawer open and then after permanent ban with unbroken long reason at 320px.
  await admin.evaluate(`document.querySelector('[data-tab="users"]').click(); true`)
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-user-handle="t5_longban"]'))`,
      10_000,
    ),
  )
  await clickButton(admin, 'Ban…', 'article[data-user-handle="t5_longban"]')
  assert.ok(await admin.waitFor(`Boolean(document.querySelector('.ab-adm-drawer'))`, 5000))
  await assertPhoneFit(admin, 'Users tab with Ban Drawer open', 320)
  await clickButton(admin, 'Permanent', '.ab-adm-drawer')
  const unbrokenReason = 'https://example.invalid/' + 'W'.repeat(95)
  await admin.evaluate(`(() => {
    const el = document.querySelector('#ab-adm-ban-reason')
    el.value = ${JSON.stringify(unbrokenReason)}
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await clickButton(admin, 'Confirm permanent ban', '.ab-adm-drawer')
  assert.ok(
    await admin.waitFor(
      `!document.querySelector('.ab-adm-drawer') && Boolean(document.querySelector('article[data-user-handle="t5_longban"] .ab-adm-badge-danger')?.textContent.includes('Permanent')) && Boolean(document.querySelector('article[data-user-handle="t5_longban"] .ab-adm-reason')?.textContent.includes(${JSON.stringify(unbrokenReason)}))`,
      10_000,
    ),
    'permanent ban drawer did not close or render Permanent badge and unbroken reason on t5_longban',
  )
  await assertPhoneFit(admin, 'Users tab with long unbroken ban reason', 320)

  // Check Rooms tab and Audit Log tab at 390px as well.
  await loadAdmin(admin, { ...PHONE_390, reduceMotion: true })
  await signInAdminPage(admin, 'admin')
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('article[data-message-id="${xssMsg.id}"]'))`,
      10_000,
    ),
  )
  await assertPhoneFit(admin, 'Reports tab', 390)
  await admin.evaluate(
    `document.querySelector('article[data-message-id="${xssMsg.id}"] .ab-adm-room-btn').click(); true`,
  )
  assert.ok(
    await admin.waitFor(
      `Boolean(document.querySelector('#panel-rooms article[data-message-id="${xssMsg.id}"]'))`,
      10_000,
    ),
  )
  await assertPhoneFit(admin, 'Rooms tab', 390)
  await admin.evaluate(`document.querySelector('[data-tab="audit"]').click(); true`)
  assert.ok(
    await admin.waitFor(`document.querySelectorAll('.ab-adm-audit-row').length >= 1`, 10_000),
  )
  await assertPhoneFit(admin, 'Audit Log tab', 390)

  // Forced colors: assert actual @media (forced-colors: active) overrides on both stat and active tab.
  await loadAdmin(admin, { ...DESKTOP, reduceMotion: true, forcedColors: true })
  await signInAdminPage(admin, 'admin')
  assert.ok(await admin.waitFor(`Boolean(document.querySelector('[role="tablist"]'))`, 10_000))
  const forcedCheck = await admin.evaluate<{
    statShadow: string
    selectedTabShadow: string
    selectedTabAdjust: string
  }>(`({
    statShadow: getComputedStyle(document.querySelector('.ab-adm-stat')).boxShadow,
    selectedTabShadow: getComputedStyle(document.querySelector('#tab-reports')).boxShadow,
    selectedTabAdjust: getComputedStyle(document.querySelector('#tab-reports')).forcedColorAdjust,
  })`)
  assert.deepEqual(forcedCheck, {
    statShadow: 'none',
    selectedTabShadow: 'none',
    selectedTabAdjust: 'none',
  })
})

test('production build of /admin: / downloads zero admin files, vite.admin.config preserves index.html, chat-on has zero dev UI/external calls, chat-off shows unavailable', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'anibeam-admin-built-'))
  let previewOn: ChildProcess | undefined
  let previewOff: ChildProcess | undefined
  const prevNodeEnv = process.env.NODE_ENV
  const savedViteEnv: Record<string, string | undefined> = {}
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('VITE_')) {
      savedViteEnv[name] = process.env[name]
      delete process.env[name]
    }
  }

  let checkBrowser: Browser | undefined
  try {
    const settingsOn = join(folder, 'settings-on')
    const outOn = join(folder, 'site-on')
    mkdirSync(settingsOn)
    writeFileSync(
      join(settingsOn, '.env'),
      [
        `VITE_CHAT_API_URL=${server.address}`,
        'VITE_FIREBASE_API_KEY=stand-in-api-key',
        'VITE_FIREBASE_AUTH_DOMAIN=stand-in.example.test',
        'VITE_FIREBASE_PROJECT_ID=stand-in-project',
        'VITE_FIREBASE_APP_ID=stand-in-app-id',
      ].join('\n'),
    )

    const settingsOff = join(folder, 'settings-off')
    const outOff = join(folder, 'site-off')
    mkdirSync(settingsOff)

    process.env.NODE_ENV = 'production'
    // Build main site, then standalone /admin using vite.admin.config.ts's own emptyOutDir: false.
    await build({
      root: WEB,
      envDir: settingsOn,
      logLevel: 'silent',
      build: { outDir: outOn, emptyOutDir: true },
    })
    await build({
      configFile: join(WEB, 'vite.admin.config.ts'),
      root: WEB,
      envDir: settingsOn,
      logLevel: 'silent',
      build: { outDir: outOn },
    })
    await build({
      configFile: join(WEB, 'vite.admin.config.ts'),
      root: WEB,
      envDir: settingsOff,
      logLevel: 'silent',
      build: { outDir: outOff, emptyOutDir: true, copyPublicDir: false },
    })

    const onFiles = listed(outOn)
    assert.equal(
      onFiles.includes('index.html'),
      true,
      'vite.admin.config.ts build wiped index.html from outDir',
    )
    const adminJsOn = onFiles.filter((f) => /^assets\/admin-[\w-]{8}\.js$/.test(f))
    const adminCssOn = onFiles.filter((f) => /^assets\/admin-[\w-]{8}\.css$/.test(f))
    assert.equal(adminJsOn.length, 1, `expected 1 admin JS chunk, got ${onFiles.join(', ')}`)
    assert.equal(adminCssOn.length, 1, `expected 1 admin CSS asset, got ${onFiles.join(', ')}`)

    // Zero dev sign-in traces in built /admin files.
    for (const file of ['admin.html', ...adminJsOn, ...adminCssOn]) {
      const text = readFileSync(join(outOn, file), 'utf8')
      assert.equal(text.includes('anibeam:chat:dev'), false, `${file} leaked dev switch`)
      assert.equal(/dev:[A-Za-z0-9_]/.test(text), false, `${file} leaked dev token`)
    }
    // Zero Firebase strings in built CHAT_OFF /admin files.
    for (const file of listed(outOff).filter((f) => /\.(js|css|html)$/.test(f))) {
      const text = readFileSync(join(outOff, file), 'utf8')
      assert.equal(/firebase/i.test(text), false, `CHAT_OFF ${file} leaked Firebase`)
    }

    // Allocate free ports right before starting previews to avoid TOCTOU races with parallel files.
    const portOn = await freePort()
    previewOn = await startPreview(outOn, portOn)
    const portOff = await freePort()
    previewOff = await startPreview(outOff, portOff)
    const siteOn = `http://127.0.0.1:${portOn}`
    const siteOff = `http://127.0.0.1:${portOff}`

    checkBrowser = await Browser.open()
    const requests = await checkBrowser.watchRequests()

    // 1. Visiting `/` downloads ZERO admin files.
    await checkBrowser.load({ ...DESKTOP, reduceMotion: true, url: `${siteOn}/` })
    const homeAdminReqs = requests.filter(
      ({ url }) => url.includes(adminJsOn[0]) || url.includes(adminCssOn[0]),
    )
    assert.deepEqual(homeAdminReqs, [], 'normal home visit downloaded /admin assets')

    // 2. Visiting `/admin` on CHAT_ON loads admin assets, shows signed-out Google button with zero dev input and zero external network calls.
    await checkBrowser.forget()
    const mark = requests.length
    await loadAdmin(checkBrowser, { ...DESKTOP, reduceMotion: true, url: `${siteOn}/admin` })
    assert.ok(
      await checkBrowser.waitFor(
        `[...document.querySelectorAll('button')].some((b) => b.textContent === 'Continue with Google' && !b.hasAttribute('aria-disabled'))`,
        10_000,
      ),
      'built /admin never made Continue with Google ready',
    )
    const onState = await checkBrowser.evaluate<{
      inputs: number
      heading: string | null
      robots: string | null
    }>(`({
      inputs: document.querySelectorAll('input').length,
      heading: document.querySelector('h1')?.textContent ?? null,
      robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null,
    })`)
    assert.deepEqual(onState, {
      inputs: 0,
      heading: 'AniBeam Mod Desk',
      robots: 'noindex, nofollow',
    })
    const adminReqs = requests.slice(mark)
    assert.equal(
      adminReqs.some(({ url }) => url === `${siteOn}/${adminJsOn[0]}`),
      true,
      'built /admin did not load admin JS',
    )
    assert.equal(
      adminReqs.some(({ url }) => url === `${siteOn}/${adminCssOn[0]}`),
      true,
      'built /admin did not load admin CSS',
    )
    const awayOn = adminReqs.filter(({ url }) => new URL(url).origin !== siteOn)
    assert.deepEqual(awayOn, [], 'built /admin made off-origin or chat-server calls before sign-in')

    // 3. Visiting `/admin` on CHAT_OFF shows "Mod Desk unavailable" with zero off-origin calls.
    const markOff = requests.length
    await loadAdmin(checkBrowser, { ...DESKTOP, reduceMotion: true, url: `${siteOff}/admin` })
    assert.equal(
      await checkBrowser.evaluate(`document.querySelector('h1')?.textContent`),
      'Mod Desk unavailable',
    )
    const awayOff = requests.slice(markOff).filter(({ url }) => new URL(url).origin !== siteOff)
    assert.deepEqual(awayOff, [], 'built CHAT_OFF /admin made off-origin network calls')
    assert.deepEqual(checkBrowser.problems, [], 'built /admin reported console problems')
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prevNodeEnv
    for (const [name, value] of Object.entries(savedViteEnv)) {
      if (value !== undefined) process.env[name] = value
    }
    try {
      await checkBrowser?.close()
    } finally {
      try {
        await Promise.allSettled([stopChild(previewOn), stopChild(previewOff)])
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    }
  }
})

// Ad-blocker popup spoofing check in real Chromium: verifies real same-origin and committed
// cross-origin WindowProxy popups pass isRealPopup (and pass through googleAccount with real
// native window.open), while decoy objects/iframes fail; confirms /admin surfaces distinct
// blocker, blocked, unreachable, and offline errors via its persistent alert region while keeping
// keyboard focus on Continue with Google.
test('an ad blocker spoofing window.open shows a clear ad-blocker error instead of hanging on Signing in', async () => {
  await loadAdmin(admin, { ...DESKTOP, reduceMotion: true })
  const crossOriginUrl = `${server.address}/health`
  const res = await admin.evaluate<{
    realBlank: boolean
    crossCommitted: boolean
    realCrossOrigin: boolean
    iframeDecoy: boolean
    plainStub: boolean
    proxyDecoy: boolean
    selfHost: boolean
    nativeSignInResult: string | null
    nativeRestored: boolean
    restoredAfterBlock: boolean
    buttonAfterBlocker: string
    disabledAfterBlocker: string | null
    focusStayedOnButton: boolean
    errorBlocker: string
    alertBlocker: string
    inlineAlertRole: string | null
    errorBlocked: string
    errorUnreachable: string
    errorOffline: string
  }>(`(async () => {
    const { googleAccount, isRealPopup } = await import('/src/features/signin/google.ts')
    const { mountAdminApp } = await import('/src/admin/app.ts')

    const waitUntil = async (fn, ms = 5000) => {
      const deadline = Date.now() + ms
      while (Date.now() < deadline) {
        if (fn()) return true
        await new Promise((r) => setTimeout(r, 15))
      }
      return Boolean(fn())
    }

    let realBlank = false
    let crossCommitted = false
    let realCrossOrigin = false
    let iframeDecoy = true

    const wBlank = window.open('', 'ab-test-blank', 'width=500,height=600')
    try {
      realBlank = isRealPopup(wBlank, window)
    } finally {
      wBlank?.close()
    }

    // Open a distinct local origin (the test chat server's /health JSON) and wait until Chromium
    // commits cross-origin navigation (accessing wCross.document throws SecurityError and
    // Object.getPrototypeOf(wCross) === null), proving real cross-origin WindowProxy compatibility.
    const wCross = window.open(${JSON.stringify(crossOriginUrl)}, 'ab-test-cross', 'width=500,height=600')
    try {
      crossCommitted = await waitUntil(() => {
        if (!wCross || wCross.closed) return false
        try {
          void wCross.document.title
          return false
        } catch {
          return Object.getPrototypeOf(wCross) === null
        }
      })
      realCrossOrigin = isRealPopup(wCross, window)
    } finally {
      wCross?.close()
    }

    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      iframeDecoy = isRealPopup(iframe.contentWindow, window)
    } finally {
      iframe.remove()
    }

    const plainStub = isRealPopup({ close() {}, focus() {}, closed: false }, window)
    const proxyDecoy = isRealPopup(
      new Proxy(Object.create(null), { get: (_, k) => (k === 'closed' ? false : () => {}) }),
      window,
    )
    const selfHost = isRealPopup(window, window)

    const savedOpen = window.open
    const origOnlineDesc = Object.getOwnPropertyDescriptor(navigator, 'onLine')

    // 1. Real native window.open pass-through through googleAccount (verifies no Illegal invocation).
    let nativeSignInResult = 'unset'
    let nativeRestored = false
    {
      const fakeAuth = {
        currentUser: null,
        authStateReady: async () => {},
        onAuthStateChanged: () => () => {},
      }
      const acc = await googleAccount({
        start: () => fakeAuth,
        signInWithPopup: async () => {
          const w = window.open('', 'ab-test-native', 'width=500,height=600')
          try {
            if (!w) throw Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' })
          } finally {
            w?.close()
          }
        },
        getIdToken: async () => 'tok',
        signOut: async () => {},
      })
      nativeSignInResult = await acc.signIn()
      nativeRestored = window.open === savedOpen
    }

    // 2. Mount /admin inside the sole #admin-root (avoiding duplicate IDs) and verify distinct
    //    blocker, blocked, unreachable, and offline errors + focus retention + persistent alertHost.
    const adminRoot = document.getElementById('admin-root')
    adminRoot.replaceChildren()
    let unmount = null
    try {
      const adBlockerStub = () => ({ close() {}, focus() {}, closed: false })
      window.open = adBlockerStub
      let mode = 'blocker'
      const fakeAuth = {
        currentUser: null,
        authStateReady: async () => {},
        onAuthStateChanged: () => () => {},
      }
      const loadAccount = () =>
        googleAccount({
          start: () => fakeAuth,
          signInWithPopup: async () => {
            if (mode === 'unreachable' || mode === 'offline') {
              throw Object.assign(new Error('net'), { code: 'auth/network-request-failed' })
            }
            const win = window.open('https://example.test/__/auth/handler', 'p', 'width=500')
            if (!win) throw Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' })
            return await new Promise(() => {})
          },
          getIdToken: async () => 'tok',
          signOut: async () => {},
        })

      unmount = mountAdminApp(adminRoot, { serverUrl: 'http://127.0.0.1:1', loadAccount })
      const readyOk = await waitUntil(() => {
        const b = adminRoot.querySelector('button[data-focus-key="signin-submit"]')
        return Boolean(b && b.textContent === 'Continue with Google' && !b.hasAttribute('aria-disabled'))
      })
      if (!readyOk) throw new Error('signin button never became ready')

      const clickAndWait = async (expectedSubstr) => {
        const b = adminRoot.querySelector('button[data-focus-key="signin-submit"]')
        b.focus()
        b.click()
        const ok = await waitUntil(() => {
          const btn = adminRoot.querySelector('button[data-focus-key="signin-submit"]')
          const err = adminRoot.querySelector('#ab-adm-signin-error')
          const alert = adminRoot.querySelector('footer [role="alert"]')
          return Boolean(
            btn &&
              btn.textContent === 'Continue with Google' &&
              !btn.hasAttribute('aria-disabled') &&
              err?.textContent?.includes(expectedSubstr) &&
              alert?.textContent?.includes(expectedSubstr),
          )
        })
        if (!ok) throw new Error('timed out waiting for error: ' + expectedSubstr)
      }

      // Click 1: spoofed window.open stub -> 'blocker'
      await clickAndWait('An ad blocker or browser extension stopped')
      const restoredAfterBlock = window.open === adBlockerStub
      const btn1 = adminRoot.querySelector('button[data-focus-key="signin-submit"]')
      const err1 = adminRoot.querySelector('#ab-adm-signin-error')
      const alert1 = adminRoot.querySelector('footer [role="alert"]')
      const buttonAfterBlocker = btn1?.textContent ?? ''
      const disabledAfterBlocker = btn1?.getAttribute('aria-disabled') ?? null
      const focusStayedOnButton = document.activeElement === btn1
      const errorBlocker = err1?.textContent ?? ''
      const alertBlocker = alert1?.textContent ?? ''
      const inlineAlertRole = err1?.getAttribute('role') ?? null

      // Click 2: native null block -> 'blocked'
      mode = 'blocked'
      window.open = () => null
      await clickAndWait('Your browser or an ad blocker stopped')
      const errorBlocked = adminRoot.querySelector('#ab-adm-signin-error')?.textContent ?? ''

      // Click 3: online auth/network-request-failed -> 'unreachable'
      mode = 'unreachable'
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
      await clickAndWait('Couldn’t reach Google sign-in')
      const errorUnreachable = adminRoot.querySelector('#ab-adm-signin-error')?.textContent ?? ''

      // Click 4: offline auth/network-request-failed -> 'offline'
      mode = 'offline'
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
      await clickAndWait('Sign-in needs a connection')
      const errorOffline = adminRoot.querySelector('#ab-adm-signin-error')?.textContent ?? ''

      return {
        realBlank,
        crossCommitted,
        realCrossOrigin,
        iframeDecoy,
        plainStub,
        proxyDecoy,
        selfHost,
        nativeSignInResult,
        nativeRestored,
        restoredAfterBlock,
        buttonAfterBlocker,
        disabledAfterBlocker,
        focusStayedOnButton,
        errorBlocker,
        alertBlocker,
        inlineAlertRole,
        errorBlocked,
        errorUnreachable,
        errorOffline,
      }
    } finally {
      unmount?.()
      window.open = savedOpen
      if (origOnlineDesc) Object.defineProperty(navigator, 'onLine', origOnlineDesc)
      else delete navigator.onLine
    }
  })()`)

  assert.equal(res.realBlank, true, 'real about:blank popup should pass isRealPopup')
  assert.equal(res.crossCommitted, true, 'cross-origin popup should commit to distinct origin')
  assert.equal(
    res.realCrossOrigin,
    true,
    'committed cross-origin WindowProxy should pass isRealPopup',
  )
  assert.equal(res.iframeDecoy, false, 'iframe decoy must fail isRealPopup')
  assert.equal(res.plainStub, false, 'plain ad-blocker stub must fail isRealPopup')
  assert.equal(res.proxyDecoy, false, 'Proxy decoy must fail isRealPopup')
  assert.equal(res.selfHost, false, 'host window itself must fail isRealPopup')
  assert.equal(
    res.nativeSignInResult,
    null,
    'real native window.open must work through googleAccount',
  )
  assert.equal(res.nativeRestored, true, 'native window.open must be restored after sign-in')
  assert.equal(res.restoredAfterBlock, true, 'window.open must be restored after sign-in fails')
  assert.equal(res.buttonAfterBlocker, 'Continue with Google')
  assert.equal(res.disabledAfterBlocker, null)
  assert.equal(
    res.focusStayedOnButton,
    true,
    'focus must remain on Continue with Google after failure',
  )
  assert.equal(
    res.inlineAlertRole,
    null,
    'visual error should not duplicate role=alert over alertHost',
  )
  assert.equal(
    res.errorBlocker,
    'An ad blocker or browser extension stopped Google’s sign-in window. Pause it for this site or try another browser, then try again.',
  )
  assert.equal(res.alertBlocker, res.errorBlocker)
  assert.equal(
    res.errorBlocked,
    'Your browser or an ad blocker stopped Google’s window. Allow pop-ups or pause your ad blocker for this site, then try again.',
  )
  assert.equal(
    res.errorUnreachable,
    'Couldn’t reach Google sign-in. Check your connection or pause your ad blocker for this site, then try again.',
  )
  assert.equal(res.errorOffline, 'Sign-in needs a connection. Check yours and try again.')
})

// Last: confirm our chat server never hit a connection or REST rate limit by accident.
test('the chat server refused no connection and no request', async () => {
  assert.deepEqual(await server.counts(), { refusedConnections: 0, refusedRequests: 0 })
})
