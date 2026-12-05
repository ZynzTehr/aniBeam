import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { test, type TestContext } from 'node:test'
import { buildApp } from './app.ts'
import type { ClientIpHeader, TrustProxy } from './client-ip.ts'
import { client, connected, listen, next, ORIGIN, within } from './testing/sockets.ts'

// Which IP a request comes from (client-ip.ts): REST's request.ip, and app.clientIp() for a
// socket's request, which Fastify never sees, by one rule.

/** A proxy in front of the server, a client behind it, and an address a client makes up. */
const PROXY = '10.0.0.2'
const CLIENT = '198.51.100.4'
const FAKE = '6.6.6.6'

/**
 * What REST's request.ip and app.clientIp() say for a request from `from`, with the headers
 * `headers`, to an app trusting `trustProxy`.
 */
async function addresses(
  trustProxy: TrustProxy,
  from: string,
  headers: Record<string, string | string[]> = {},
) {
  const app = buildApp({ trustProxy })
  app.get('/ip', async (request) => ({ ip: request.ip, clientIp: app.clientIp(request.raw) }))
  const response = await app.inject({ method: 'GET', url: '/ip', remoteAddress: from, headers })
  return response.json<{ ip: string; clientIp: string }>()
}

/** What REST and app.clientIp() both say, failing if they differ. */
async function address(
  trustProxy: TrustProxy,
  from: string,
  headers: Record<string, string | string[]> = {},
) {
  const { ip, clientIp } = await addresses(trustProxy, from, headers)
  assert.equal(clientIp, ip, 'REST and clientIp() differ')
  return ip
}

test("with no proxy trusted, it is the connection's address, and X-Forwarded-For is never read", async () => {
  assert.equal(await address(undefined, CLIENT), CLIENT)
  assert.equal(await address(undefined, CLIENT, { 'x-forwarded-for': FAKE }), CLIENT)
  assert.equal(await address(undefined, PROXY, { 'x-forwarded-for': `${FAKE}, ${CLIENT}` }), PROXY)
})

test('with one hop trusted, it is the rightmost forwarded entry, never the leftmost a client writes', async () => {
  // The proxy adds the address it got the request from at the end, after whatever the client
  // wrote itself.
  assert.equal(await address(1, PROXY, { 'x-forwarded-for': CLIENT }), CLIENT)
  assert.equal(await address(1, PROXY, { 'x-forwarded-for': `${FAKE}, ${CLIENT}` }), CLIENT)
  assert.equal(
    await address(1, PROXY, { 'x-forwarded-for': `${FAKE}, 7.7.7.7, ${CLIENT}` }),
    CLIENT,
  )
  // With no header, the connection's.
  assert.equal(await address(1, PROXY), PROXY)
})

test("with the proxy's address trusted, only that proxy's entries are read", async () => {
  const forwarded = { 'x-forwarded-for': `${FAKE}, ${CLIENT}` }
  assert.equal(await address([PROXY], PROXY, forwarded), CLIENT)
  // A client that reaches the server around the proxy gets its own address, whatever it writes.
  assert.equal(await address([PROXY], '192.0.2.9', forwarded), '192.0.2.9')
  // The proxy's IPv4 address as a server listening on :: sees it.
  assert.equal(await address([PROXY], `::ffff:${PROXY}`, forwarded), CLIENT)
  // Two proxies in a row, each trusted: the entry before the second's.
  assert.equal(
    await address(['10.0.0.2', '10.0.0.3'], PROXY, {
      'x-forwarded-for': `${FAKE}, ${CLIENT}, 10.0.0.3`,
    }),
    CLIENT,
  )
  assert.equal(await address(['fd00::2'], 'fd00::2', forwarded), CLIENT)
})

test("REST's request.ip and clientIp() agree on every request, however the header is written", async () => {
  for (const trustProxy of [undefined, 1, [PROXY]] as const)
    for (const header of [
      CLIENT,
      ` ${CLIENT} `,
      `${FAKE},${CLIENT}`,
      `${FAKE} ,\t${CLIENT}\t`,
      `${FAKE}, , ${CLIENT},`,
      `${CLIENT}, ${PROXY}`,
      `${PROXY}, ${PROXY}`,
      ',',
      '',
      'not an address',
      [FAKE, CLIENT],
    ]) {
      const { ip, clientIp } = await addresses(trustProxy, PROXY, { 'x-forwarded-for': header })
      assert.equal(clientIp, ip, `${JSON.stringify(trustProxy)} ${JSON.stringify(header)}`)
    }
})

/**
 * A listening app trusting `trustProxy`, reading `clientIpHeader` if set, whose /ip answers the
 * address REST's limits count, and its address.
 */
async function server(t: TestContext, trustProxy: TrustProxy, clientIpHeader?: ClientIpHeader) {
  const app = buildApp({ corsOrigins: [ORIGIN], clientIpHeader, trustProxy })
  app.get('/ip', async (request) => ({ ip: app.clientIp(request.raw), requestIp: request.ip }))
  return { app, url: await listen(t, app) }
}

/** What a socket from this computer, sending `headers`, gets as its address, and what REST does. */
async function overTheNetwork(
  t: TestContext,
  trustProxy: TrustProxy,
  headers: Record<string, string>,
  clientIpHeader?: ClientIpHeader,
) {
  const { app, url } = await server(t, trustProxy, clientIpHeader)
  const opened = next<{ request: IncomingMessage }>(app.io.engine, 'connection')
  await within(
    connected(client(t, url, { extraHeaders: { origin: ORIGIN, ...headers } })),
    'connected',
  )
  const socket = app.clientIp((await opened).request)
  const response = await fetch(`${url}/ip`, { headers })
  const { ip, requestIp } = (await response.json()) as { ip: string; requestIp: string }
  // Without the header, Fastify's request.ip reads the address by this same rule. With it,
  // request.ip can't (Fastify's trustProxy sees addresses, not headers), so nothing reads it.
  if (clientIpHeader === undefined) assert.equal(requestIp, ip, "REST's request.ip differs")
  return { socket, rest: ip }
}

test("a socket's address is read from its request by the same rule as REST's", async (t) => {
  const forwarded = { 'x-forwarded-for': `${FAKE}, ${CLIENT}` }
  assert.deepEqual(await overTheNetwork(t, 1, forwarded), { socket: CLIENT, rest: CLIENT })
  assert.deepEqual(await overTheNetwork(t, ['127.0.0.1'], forwarded), {
    socket: CLIENT,
    rest: CLIENT,
  })
  assert.deepEqual(await overTheNetwork(t, undefined, forwarded), {
    socket: '127.0.0.1',
    rest: '127.0.0.1',
  })
})

// Render, the chat server's host, puts Cloudflare and then a proxy of its own in front of every
// web service. Its proxy connects from a private address and adds to X-Forwarded-For what it
// was given, so the list reads "<whatever the caller wrote>, <client>, <Cloudflare's edge>,
// <Render's proxy>", and no hop count reaches the client: 1 gives Render's proxy, 2 Cloudflare's
// edge, which many visitors share. Cloudflare writes the client's address in CF-Connecting-IP on
// every request, over whatever the caller sent (one sent by the caller is refused at the edge).

/** A Render visitor's address, Cloudflare's edge, and Render's proxy as it connects and as it adds. */
const VISITOR = '203.0.113.5'
const EDGE = '104.22.17.40'
const RENDER = '10.21.157.9'

/** What app.clientIp() says for a request to an app reading CF-Connecting-IP and trusting `trustProxy`. */
async function cloudflare(
  trustProxy: TrustProxy,
  from: string,
  headers: Record<string, string | string[]> = {},
) {
  const app = buildApp({ clientIpHeader: 'cf-connecting-ip', trustProxy })
  app.get('/ip', async (request) => ({ clientIp: app.clientIp(request.raw) }))
  const response = await app.inject({ method: 'GET', url: '/ip', remoteAddress: from, headers })
  return response.json<{ clientIp: string }>().clientIp
}

test("with CLIENT_IP_HEADER, the address is Cloudflare's header, whatever X-Forwarded-For says", async () => {
  const forwarded = { 'x-forwarded-for': `${FAKE}, ${VISITOR}, ${EDGE}, 10.21.157.68` }
  for (const trustProxy of [undefined, 1, [RENDER]] as const) {
    const name = `trusting ${JSON.stringify(trustProxy)}`
    assert.equal(
      await cloudflare(trustProxy, RENDER, { 'cf-connecting-ip': VISITOR, ...forwarded }),
      VISITOR,
      name,
    )
    assert.equal(await cloudflare(trustProxy, RENDER, { 'cf-connecting-ip': VISITOR }), VISITOR)
  }
  assert.equal(await cloudflare(1, RENDER, { 'cf-connecting-ip': '2001:db8::4' }), '2001:db8::4')
  assert.equal(await cloudflare(1, RENDER, { 'cf-connecting-ip': ` ${VISITOR} ` }), VISITOR)
  // Read in any case, as Node gives every header's name in lower case.
  assert.equal(await cloudflare(1, RENDER, { 'CF-Connecting-IP': VISITOR }), VISITOR)
})

test("with CLIENT_IP_HEADER, a request without a good one is read by TRUST_PROXY's rule, as Render's own health checks are", async () => {
  // Render's health checks come from inside, with no Cloudflare and so no header.
  assert.equal(await cloudflare(1, PROXY, { 'x-forwarded-for': CLIENT }), CLIENT)
  assert.equal(await cloudflare(undefined, PROXY, { 'x-forwarded-for': CLIENT }), PROXY)
  assert.equal(await cloudflare(1, PROXY), PROXY)
  // Anything but one address is no address: never part of one, nor the first of two.
  for (const header of [
    '',
    ' ',
    'not an address',
    `${VISITOR}, ${FAKE}`,
    `${VISITOR},${FAKE}`,
    '203.0.113',
    '10.0.0.0/8',
    [VISITOR, FAKE],
  ])
    assert.equal(
      await cloudflare(1, PROXY, { 'cf-connecting-ip': header, 'x-forwarded-for': CLIENT }),
      CLIENT,
      JSON.stringify(header),
    )
})

test('without CLIENT_IP_HEADER, CF-Connecting-IP is never read, since anyone can send it where Cloudflare is not in front', async () => {
  const faked = { 'cf-connecting-ip': FAKE }
  assert.equal(await address(undefined, CLIENT, faked), CLIENT)
  assert.equal(await address(1, PROXY, { ...faked, 'x-forwarded-for': CLIENT }), CLIENT)
  assert.equal(await address([PROXY], PROXY, { ...faked, 'x-forwarded-for': CLIENT }), CLIENT)
})

/** The request log's lines for one GET of `url` from `from` with `headers`, to an app set so. */
async function logged(
  options: { clientIpHeader?: ClientIpHeader; trustProxy?: TrustProxy },
  url: string,
  from: string,
  headers: Record<string, string>,
) {
  let log = ''
  const app = buildApp({ ...options, logger: { stream: { write: (line) => void (log += line) } } })
  await app.inject({ method: 'GET', url, remoteAddress: from, headers })
  await app.close()
  return log
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { req?: Record<string, unknown> })
    .flatMap((line) => (line.req === undefined ? [] : [line.req]))
}

test("the request log's remoteAddress is the address the limits count, so the host's log shows each visitor's", async () => {
  // The README's IP check finds this line in the host's log by its url.
  const url = '/health?ip-check=matcha'
  const render = {
    'cf-connecting-ip': VISITOR,
    'x-forwarded-for': `${VISITOR}, ${EDGE}, ${RENDER}`,
  }
  const [line] = await logged(
    { clientIpHeader: 'cf-connecting-ip', trustProxy: 1 },
    url,
    RENDER,
    render,
  )
  assert.equal(line?.remoteAddress, VISITOR)
  assert.equal(line?.url, url)
  assert.equal(line?.method, 'GET')
  // Without it, the same as REST's request.ip: here the rightmost entry, Render's proxy.
  const [before] = await logged({ trustProxy: 1 }, url, RENDER, render)
  assert.equal(before?.remoteAddress, RENDER)
  const [direct] = await logged({}, url, CLIENT, { 'cf-connecting-ip': FAKE })
  assert.equal(direct?.remoteAddress, CLIENT)
})

test("with CLIENT_IP_HEADER, a socket's address is Cloudflare's header too, as REST's is", async (t) => {
  const render = { 'cf-connecting-ip': CLIENT, 'x-forwarded-for': `${FAKE}, ${CLIENT}, ${EDGE}` }
  assert.deepEqual(await overTheNetwork(t, 1, render, 'cf-connecting-ip'), {
    socket: CLIENT,
    rest: CLIENT,
  })
  // Without it, the header is never read, on a socket as on REST.
  assert.deepEqual(await overTheNetwork(t, 1, render), { socket: EDGE, rest: EDGE })
})
