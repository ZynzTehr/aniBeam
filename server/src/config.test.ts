import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEV_ORIGIN, loadConfig } from './config.ts'

/** A database's address, with no password, as a test's must be (fixed choice 35). */
const DATABASE = 'postgres://anibeam@db.example.com:5432/anibeam'

/** A production environment with every setting it needs, and `change` on top. */
const production = (change: Record<string, string | undefined> = {}) => ({
  NODE_ENV: 'production',
  CORS_ORIGIN: 'https://anibeam.app',
  DATABASE_URL: DATABASE,
  FIREBASE_PROJECT_ID: 'anibeam',
  ...change,
})

test('a production environment with every setting loads', () => {
  assert.deepEqual(
    loadConfig(production({ CORS_ORIGIN: 'https://anibeam.app, https://www.anibeam.app:8443' })),
    {
      adminOwnerUids: [],
      corsOrigins: ['https://anibeam.app', 'https://www.anibeam.app:8443'],
      databaseUrl: DATABASE,
      firebaseProjectId: 'anibeam',
      clientIpHeader: undefined,
      maxConnectionsPerIp: 10,
      trustProxy: undefined,
    },
  )
})

test('in production, a missing CORS_ORIGIN stops the start', () => {
  for (const value of [undefined, '', '  '])
    assert.throws(() => loadConfig(production({ CORS_ORIGIN: value })), /CORS_ORIGIN is missing/)
})

test('in production, a CORS_ORIGIN that is not origins stops the start', () => {
  for (const value of [
    'https://anibeam.app/',
    'https://anibeam.app/chat',
    'anibeam.app',
    'HTTPS://ANIBEAM.APP',
    'ftp://anibeam.app',
    // An empty entry, and a bad one after a good one.
    'https://anibeam.app,',
    'https://anibeam.app, anibeam.app',
  ])
    assert.throws(
      () => loadConfig(production({ CORS_ORIGIN: value })),
      /CORS_ORIGIN has ".*", which isn't an origin/,
      value,
    )
})

test('a CORS_ORIGIN with a wildcard stops the start, since no browser sends one', () => {
  for (const value of ['https://*.vercel.app', 'https://anibeam.app, https://*.anibeam.app', '*']) {
    assert.throws(
      () => loadConfig(production({ CORS_ORIGIN: value })),
      /a \* matches no page/,
      value,
    )
    assert.throws(() => loadConfig({ CORS_ORIGIN: value }), /a \* matches no page/, value)
  }
})

test('in production, an http:// CORS_ORIGIN stops the start, but for this computer', () => {
  for (const value of ['http://anibeam.app', 'https://anibeam.app, http://www.anibeam.app:8080'])
    assert.throws(
      () => loadConfig(production({ CORS_ORIGIN: value })),
      /CORS_ORIGIN has "http:\/\/[^"]+", which isn't https:\/\//,
      value,
    )
  assert.deepEqual(
    loadConfig(production({ CORS_ORIGIN: 'http://localhost:5173,http://127.0.0.1:4173' }))
      .corsOrigins,
    ['http://localhost:5173', 'http://127.0.0.1:4173'],
  )
  // Outside production, a page on another computer of the network may be http://.
  assert.deepEqual(loadConfig({ CORS_ORIGIN: 'http://192.168.1.33:5173' }).corsOrigins, [
    'http://192.168.1.33:5173',
  ])
})

test('in production, a missing FIREBASE_PROJECT_ID stops the start', () => {
  for (const value of [undefined, ''])
    assert.throws(
      () => loadConfig(production({ FIREBASE_PROJECT_ID: value })),
      /FIREBASE_PROJECT_ID is missing/,
    )
})

test('in production, FIREBASE_AUTH_EMULATOR_HOST set at all stops the start', () => {
  for (const value of ['127.0.0.1:9099', ''])
    assert.throws(
      () => loadConfig(production({ FIREBASE_AUTH_EMULATOR_HOST: value })),
      /FIREBASE_AUTH_EMULATOR_HOST is set/,
    )
})

test('every problem is named at once, one per line', () => {
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production', FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' }),
    (err: Error) => {
      assert.equal(err.message.split('\n').length, 5, err.message)
      return true
    },
  )
})

test('in production, a missing DATABASE_URL stops the start, named beside a missing CORS_ORIGIN', () => {
  for (const value of [undefined, '', '  '])
    assert.throws(
      () => loadConfig(production({ DATABASE_URL: value, CORS_ORIGIN: undefined })),
      (err: Error) => {
        assert.match(err.message, /^- CORS_ORIGIN is missing/m)
        assert.match(err.message, /^- DATABASE_URL is missing/m)
        return true
      },
      JSON.stringify(value),
    )
})

test('outside production, DATABASE_URL is not needed, and is kept when it is set', () => {
  assert.equal(loadConfig({}).databaseUrl, undefined)
  assert.equal(loadConfig({ DATABASE_URL: ` ${DATABASE} ` }).databaseUrl, DATABASE)
})

test('MAX_CONNECTIONS_PER_IP is a whole number from 1 to 1,000, and 10 when unset', () => {
  for (const [value, max] of [
    [undefined, 10],
    ['', 10],
    ['  ', 10],
    ['1', 1],
    ['40', 40],
    [' 40 ', 40],
    ['1000', 1000],
  ] as const) {
    assert.equal(loadConfig(production({ MAX_CONNECTIONS_PER_IP: value })).maxConnectionsPerIp, max)
    assert.equal(loadConfig({ MAX_CONNECTIONS_PER_IP: value }).maxConnectionsPerIp, max)
  }
})

test('any other MAX_CONNECTIONS_PER_IP stops the start, in production or not, naming it', () => {
  for (const value of ['0', '-1', '1.5', 'abc', '1001', '1e3', '40 connections']) {
    const named = new RegExp(`MAX_CONNECTIONS_PER_IP has "${value}", which isn't a whole number`)
    assert.throws(() => loadConfig(production({ MAX_CONNECTIONS_PER_IP: value })), named, value)
    assert.throws(() => loadConfig({ MAX_CONNECTIONS_PER_IP: value }), named, value)
  }
})

test('outside production, CORS_ORIGIN means the dev server, and no project is needed', () => {
  const devServer = {
    adminOwnerUids: [],
    corsOrigins: [DEV_ORIGIN],
    databaseUrl: undefined,
    firebaseProjectId: undefined,
    clientIpHeader: undefined,
    maxConnectionsPerIp: 10,
    trustProxy: undefined,
  }
  assert.deepEqual(loadConfig({}), devServer)
  assert.deepEqual(
    loadConfig({ NODE_ENV: 'development', FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' }),
    devServer,
  )
  // A typo is still a typo.
  assert.throws(() => loadConfig({ CORS_ORIGIN: 'localhost:5173' }), /isn't an origin/)
})

test("an unset TRUST_PROXY trusts no proxy, so each address is its connection's", () => {
  for (const value of [undefined, '', '  ']) {
    assert.equal(loadConfig(production({ TRUST_PROXY: value })).trustProxy, undefined)
    assert.equal(loadConfig({ TRUST_PROXY: value }).trustProxy, undefined)
  }
})

test("TRUST_PROXY is the hop count 1, or the proxies' addresses", () => {
  assert.equal(loadConfig(production({ TRUST_PROXY: '1' })).trustProxy, 1)
  assert.equal(loadConfig({ TRUST_PROXY: ' 1 ' }).trustProxy, 1)
  assert.deepEqual(loadConfig(production({ TRUST_PROXY: '10.0.0.2' })).trustProxy, ['10.0.0.2'])
  assert.deepEqual(loadConfig(production({ TRUST_PROXY: '10.0.0.2, fd00::2' })).trustProxy, [
    '10.0.0.2',
    'fd00::2',
  ])
})

test('TRUST_PROXY=true stops the start, in production or not, since it trusts every hop', () => {
  for (const value of ['true', 'TRUE', ' true ']) {
    assert.throws(
      () => loadConfig(production({ TRUST_PROXY: value })),
      /TRUST_PROXY is true, which trusts every hop/,
      value,
    )
    assert.throws(() => loadConfig({ TRUST_PROXY: value }), /TRUST_PROXY is true/, value)
  }
})

test('a TRUST_PROXY that is neither 1 nor addresses stops the start', () => {
  for (const value of [
    '2',
    '0',
    '01',
    'false',
    'yes',
    'proxy.internal',
    '10.0.0.0/8',
    // An empty entry, and a bad one after a good one.
    '10.0.0.2,',
    '10.0.0.2, 10.0.0',
  ]) {
    assert.throws(
      () => loadConfig(production({ TRUST_PROXY: value })),
      /TRUST_PROXY has ".*", which is neither 1 nor an IP address/,
      value,
    )
    assert.throws(() => loadConfig({ TRUST_PROXY: value }), /neither 1 nor an IP address/, value)
  }
})

test("CLIENT_IP_HEADER=cf-connecting-ip reads Cloudflare's header, written in any case", () => {
  for (const value of ['cf-connecting-ip', 'CF-Connecting-IP', ' cf-connecting-ip '])
    for (const env of [production({ CLIENT_IP_HEADER: value }), { CLIENT_IP_HEADER: value }])
      assert.equal(loadConfig(env).clientIpHeader, 'cf-connecting-ip', value)
  for (const value of [undefined, '', '  ']) {
    assert.equal(loadConfig(production({ CLIENT_IP_HEADER: value })).clientIpHeader, undefined)
    assert.equal(loadConfig({ CLIENT_IP_HEADER: value }).clientIpHeader, undefined)
  }
})

test('any other CLIENT_IP_HEADER stops the start, in production or not, naming it', () => {
  // X-Forwarded-For and X-Real-IP are written by whoever sends the request, and True-Client-IP
  // is Cloudflare's on its Enterprise plan only, so none of them is a header to take on trust.
  for (const value of [
    'x-forwarded-for',
    'x-real-ip',
    'true-client-ip',
    'cf-connecting-ipv6',
    'cf_connecting_ip',
    'cf-connecting-ip, x-real-ip',
    '1',
    'true',
  ]) {
    const named = new RegExp(
      `CLIENT_IP_HEADER has "${value}", which isn't a header the server reads`,
    )
    assert.throws(() => loadConfig(production({ CLIENT_IP_HEADER: value })), named, value)
    assert.throws(() => loadConfig({ CLIENT_IP_HEADER: value }), named, value)
  }
})
