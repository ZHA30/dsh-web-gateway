import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { createAuth } from '../src/host/auth.js'
import { listenProxy, parseTrustedHost, splitHost, trusted } from '../src/host/proxy.js'
import { Config, validate } from '../src/host/config.js'

const policy = { username: 'admin', passwordRef: 'PASSWORD' }
const authorization = `Basic ${Buffer.from('admin:secret').toString('base64')}`

function authentication() {
  const ctx = { credentials: { resolve: async () => ({ value: 'secret' }) },
    connection: { createPeer: () => ({ dispose: async () => {} }), authentication: { register: () => async () => {} } } }
  return createAuth(ctx, policy, () => {})
}

async function mounted(t, trustedHosts) {
  const upstream = createServer((req, res) => { res.setHeader('content-type', 'text/plain'); res.end('DSH') })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const auth = authentication()
  await auth.update(policy, true)
  const proxy = await listenProxy({ host: '127.0.0.1', port: 0, upstreamOrigin: `http://127.0.0.1:${upstream.address().port}`,
    auth, origins: () => ['http://127.0.0.1:1'], trustedHosts })
  t.after(async () => { await proxy.close(); await auth.close(); await new Promise(resolve => upstream.close(resolve)) })
  return proxy
}

function call(url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('splitHost keeps IPv6 literals and ports apart', () => {
  assert.deepEqual(splitHost('example.com:6001'), { hostname: 'example.com', port: '6001' })
  assert.deepEqual(splitHost('example.com'), { hostname: 'example.com', port: '' })
  assert.deepEqual(splitHost('[2001:db8::1]:8080'), { hostname: '2001:db8::1', port: '8080' })
  assert.deepEqual(splitHost('2001:db8::1'), { hostname: '2001:db8::1', port: '' })
})

test('parseTrustedHost distinguishes a bare host from a pinned origin', () => {
  assert.deepEqual(parseTrustedHost('dsh.example.com'), { scheme: undefined, hostname: 'dsh.example.com', port: undefined })
  assert.deepEqual(parseTrustedHost('dsh.example.com:6001'), { scheme: undefined, hostname: 'dsh.example.com', port: '6001' })
  assert.deepEqual(parseTrustedHost('https://dsh.example.com'), { scheme: 'https', hostname: 'dsh.example.com', port: undefined })
  assert.deepEqual(parseTrustedHost('https://dsh.example.com:6001'), { scheme: 'https', hostname: 'dsh.example.com', port: '6001' })
  for (const bad of ['', '   ', 'has space', 'https://example.com/path', 'ftp://example.com', 'user@example.com']) {
    assert.equal(parseTrustedHost(bad), undefined, bad)
  }
})

test('trusted accepts the listen authority and named proxies only', () => {
  const origins = () => ['http://127.0.0.1:18430']
  assert.equal(trusted({ method: 'GET', headers: { host: '127.0.0.1:18430' } }, origins), true)
  assert.equal(trusted({ method: 'GET', headers: { host: 'dsh.example.com' } }, origins), false)
  assert.equal(trusted({ method: 'GET', headers: { host: 'dsh.example.com' } }, origins, ['dsh.example.com']), true)
  assert.equal(trusted({ method: 'GET', headers: { host: 'dsh.example.com:6001' } }, origins, ['dsh.example.com']), true)
  assert.equal(trusted({ method: 'GET', headers: { host: 'dsh.example.com:6002' } }, origins, ['dsh.example.com:6001']), false)
  assert.equal(trusted({ method: 'GET', headers: { host: 'other.example.com' } }, origins, ['dsh.example.com']), false)
})

test('a scheme-pinned entry also constrains the Origin header', () => {
  const origins = () => []
  const allow = ['https://dsh.example.com']
  assert.equal(trusted({ method: 'GET', headers: { host: 'dsh.example.com', origin: 'https://dsh.example.com' } }, origins, allow), true)
  assert.equal(trusted({ method: 'GET', headers: { host: 'dsh.example.com', origin: 'http://dsh.example.com' } }, origins, allow), false)
  assert.equal(trusted({ method: 'GET', headers: { host: 'dsh.example.com', origin: 'https://evil.example' } }, origins, allow), false)
})

test('config rejects malformed allow entries instead of failing open', () => {
  assert.doesNotThrow(() => validate(Config({ exposure: { trustedHosts: ['dsh.example.com:6001', 'https://a.example'] } }).get()))
  assert.throws(() => validate(Config({ exposure: { trustedHosts: ['not a host'] } }).get()), /不合法/)
  assert.deepEqual(Config({}).get().exposure.trustedHosts, [])
})

test('the proxy serves a foreign Host once it is allowed', async t => {
  const denied = await mounted(t, [])
  assert.equal((await call(`${denied.url}/`, { headers: { host: 'dsh.example.com:6001', authorization } })).status, 403)

  const allowed = await mounted(t, ['dsh.example.com'])
  assert.equal((await call(`${allowed.url}/`, { headers: { host: 'dsh.example.com:6001', authorization } })).status, 200)
  assert.equal((await call(`${allowed.url}/`, { headers: { host: 'evil.example.com', authorization } })).status, 403)
})
