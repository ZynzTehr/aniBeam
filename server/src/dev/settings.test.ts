import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REST_LIMITS } from '../moderation/rest-limits.ts'
import { DEMO_REST_LIMITS, demoSettings } from './settings.ts'

test('unset, the dev entry allows the web dev server, 10 connections per address, both transports, and the dev sign-in', () => {
  assert.deepEqual(demoSettings({}), {
    webOrigin: 'http://localhost:5173',
    maxConnectionsPerIp: 10,
    transports: undefined,
    firebaseProjectId: undefined,
    adminOwnerUids: ['dev:admin'],
  })
  assert.deepEqual(
    demoSettings({
      DEMO_WEB_ORIGIN: ' ',
      DEMO_MAX_CONNECTIONS: '',
      DEMO_TRANSPORTS: '',
      DEMO_FIREBASE_PROJECT_ID: ' ',
      DEMO_ADMIN_OWNER_UIDS: ' ',
    }),
    demoSettings({}),
  )
})

test('DEMO_WEB_ORIGIN takes http://localhost or http://127.0.0.1, with a port or none', () => {
  for (const origin of [
    'http://localhost:5600',
    'http://127.0.0.1:5173',
    'http://localhost',
    'http://127.0.0.1',
  ])
    assert.equal(demoSettings({ DEMO_WEB_ORIGIN: origin }).webOrigin, origin)
})

test("any other DEMO_WEB_ORIGIN stops the start, since it would be some website's page", () => {
  for (const origin of [
    'https://localhost:5173',
    'https://ani-beam.vercel.app',
    'http://example.com',
    'http://localhost.example.com:5173',
    'http://192.168.1.20:5173',
    'http://[::1]:5173',
    'http://localhost:5173/',
    'http://localhost:5173/demo',
    'http://aki@localhost:5173',
    'localhost:5173',
    '*',
  ])
    assert.throws(
      () => demoSettings({ DEMO_WEB_ORIGIN: origin }),
      {
        message: `The dev entry can't start:\n- DEMO_WEB_ORIGIN has ${JSON.stringify(origin)}, which isn't a page on this computer: http://localhost or http://127.0.0.1, a port if any, and no path or / at the end, such as http://localhost:5173.`,
      },
      origin,
    )
})

test('DEMO_MAX_CONNECTIONS is a whole number from 1 to 1,000, and anything else stops the start', () => {
  assert.equal(demoSettings({ DEMO_MAX_CONNECTIONS: '1' }).maxConnectionsPerIp, 1)
  assert.equal(demoSettings({ DEMO_MAX_CONNECTIONS: ' 200 ' }).maxConnectionsPerIp, 200)
  assert.equal(demoSettings({ DEMO_MAX_CONNECTIONS: '1000' }).maxConnectionsPerIp, 1000)
  for (const max of ['0', '-1', '1.5', 'abc', '1001', '1e3', '0x10'])
    assert.throws(
      () => demoSettings({ DEMO_MAX_CONNECTIONS: max }),
      new RegExp(`DEMO_MAX_CONNECTIONS has "${max}", which isn't a whole number from 1 to 1,000`),
      max,
    )
})

test('DEMO_TRANSPORTS=polling keeps to polling, and anything else stops the start', () => {
  assert.deepEqual(demoSettings({ DEMO_TRANSPORTS: 'polling' }).transports, ['polling'])
  for (const ways of ['websocket', 'polling,websocket', 'POLLING', 'ws'])
    assert.throws(
      () => demoSettings({ DEMO_TRANSPORTS: ways }),
      new RegExp(`DEMO_TRANSPORTS has "${ways}": set it to polling to refuse WebSockets`),
      ways,
    )
})

test("DEMO_FIREBASE_PROJECT_ID takes a Firebase project's id, and anything else stops the start", () => {
  for (const id of ['anibeam-12345', 'my-project', 'a12345', `a${'b'.repeat(29)}`])
    assert.equal(demoSettings({ DEMO_FIREBASE_PROJECT_ID: ` ${id} ` }).firebaseProjectId, id)
  for (const id of ['AniBeam', 'short', '1project', 'project-', 'my_project', `a${'b'.repeat(30)}`])
    assert.throws(
      () => demoSettings({ DEMO_FIREBASE_PROJECT_ID: id }),
      new RegExp(`DEMO_FIREBASE_PROJECT_ID has "${id}", which isn't a Firebase project's id`),
      id,
    )
})

test('every bad setting is named at once, one per line', () => {
  assert.throws(
    () =>
      demoSettings({
        DEMO_WEB_ORIGIN: 'https://localhost:5173',
        DEMO_MAX_CONNECTIONS: '0',
        DEMO_TRANSPORTS: 'websocket',
        DEMO_FIREBASE_PROJECT_ID: 'No Such Project',
        DEMO_ADMIN_OWNER_UIDS: 'bad uid',
      }),
    (err: Error) => {
      const lines = err.message.split('\n')
      assert.equal(lines[0], "The dev entry can't start:")
      assert.deepEqual(
        lines.slice(1).map((line) => line.split(' ')[1]),
        [
          'DEMO_WEB_ORIGIN',
          'DEMO_MAX_CONNECTIONS',
          'DEMO_TRANSPORTS',
          'DEMO_FIREBASE_PROJECT_ID',
          'DEMO_ADMIN_OWNER_UIDS',
        ],
      )
      return true
    },
  )
})

test("the dev entry's REST limits are D18's 100 times over, over the same windows", () => {
  for (const name of ['handle', 'handlePerIp', 'me', 'history', 'admin', 'list'] as const)
    assert.deepEqual(DEMO_REST_LIMITS[name], {
      limit: REST_LIMITS[name].limit * 100,
      windowMs: REST_LIMITS[name].windowMs,
    })
})
