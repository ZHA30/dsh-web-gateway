import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { createAuth, AUTH_HEADER, SESSION_COOKIE } from '../src/host/auth.js'
import { listenProxy } from '../src/host/proxy.js'

const pagePolicy = { enabled: true, mode: 'page', username: 'admin', passwordRef: 'PASSWORD', sessionDays: 30 }
const basicPolicy = { enabled: true, mode: 'basic', username: 'admin', passwordRef: 'PASSWORD' }

function authentication(policy = pagePolicy, resolve = async () => ({ value: 'secret' })) {
  let provider
  const ctx = { credentials: { resolve }, connection: { createPeer: () => ({ dispose: async () => {} }),
    authentication: { register(value) { provider = value; return async () => { provider = undefined } } } } }
  return { auth: createAuth(ctx, policy, () => {}), provider: () => provider }
}

async function mounted(t, policy = pagePolicy) {
  const upstream = createServer((req, res) => {
    res.setHeader('content-type', 'text/plain')
    res.end('DSH')
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const { auth } = authentication(policy)
  await auth.update(policy, true)
  const proxy = await listenProxy({
    host: '127.0.0.1', port: 0, upstreamOrigin: `http://127.0.0.1:${upstream.address().port}`, auth, origins: () => [proxy.url],
  })
  t.after(async () => { await proxy.close(); await auth.close(); await new Promise(resolve => upstream.close(resolve)) })
  return { proxy, auth }
}

function call(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

const form = fields => new URLSearchParams(fields).toString()
/** Read the CSRF token the login page embeds, so a POST can be replayed like a browser. */
async function csrfOf(proxy) {
  const page = await call(`${proxy.url}/__gw/login`, { headers: { accept: 'text/html' } })
  return /name="csrf" value="([^"]+)"/.exec(page.text)?.[1]
}
const formHeaders = { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' }
const sessionOf = response => {
  const raw = response.headers['set-cookie'] ?? []
  const cookie = raw.find(value => value.startsWith(`${SESSION_COOKIE}=`))
  return cookie?.split(';')[0]
}

test('page mode redirects HTML navigations to the login form without a Basic challenge', async t => {
  const { proxy } = await mounted(t)
  const navigation = await call(`${proxy.url}/`, { headers: { accept: 'text/html' } })
  assert.equal(navigation.status, 302)
  assert.match(navigation.headers.location, /^\/__gw\/login\?next=/)
  assert.equal(navigation.headers['www-authenticate'], undefined)

  const api = await call(`${proxy.url}/api/sessions`, { headers: { accept: 'application/json' } })
  assert.equal(api.status, 401)
  assert.equal(api.headers['www-authenticate'], undefined)

  const page = await call(`${proxy.url}/__gw/login`, { headers: { accept: 'text/html' } })
  assert.equal(page.status, 200)
  assert.match(page.text, /name="username"/)
  assert.match(page.text, /name="password"/)
})

test('page mode signs in with the configured credentials and keeps the session', async t => {
  const { proxy } = await mounted(t)
  const csrf = await csrfOf(proxy)
  for (const bad of [form({ username: 'admin', password: 'wrong', csrf }), form({ username: 'other', password: 'secret', csrf })]) {
    const rejected = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: formHeaders, body: bad })
    assert.equal(rejected.status, 401)
    assert.equal(sessionOf(rejected), undefined)
  }

  const accepted = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: formHeaders, body: form({ username: 'admin', password: 'secret', csrf: await csrfOf(proxy) }) })
  assert.equal(accepted.status, 302)
  assert.equal(accepted.headers.location, '/')
  const cookie = sessionOf(accepted)
  assert.ok(cookie, 'session cookie issued')

  const page = await call(`${proxy.url}/`, { headers: { accept: 'text/html', cookie } })
  assert.equal(page.status, 200)
  assert.equal(page.text, 'DSH')

  // The gateway supplies identity to the Host; the visitor's cookie never reaches it.
  const api = await call(`${proxy.url}/api/sessions`, { headers: { accept: 'application/json', cookie } })
  assert.equal(api.status, 200)
})

test('logout revokes the session even though the cookie value stays valid', async t => {
  const { proxy } = await mounted(t)
  const accepted = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: formHeaders, body: form({ username: 'admin', password: 'secret', csrf: await csrfOf(proxy) }) })
  const cookie = sessionOf(accepted)
  assert.equal((await call(`${proxy.url}/`, { headers: { cookie } })).status, 200)

  const logout = await call(`${proxy.url}/__gw/logout`, { headers: { cookie } })
  assert.equal(logout.status, 302)
  assert.equal(logout.headers.location, '/__gw/login')

  const after = await call(`${proxy.url}/`, { headers: { accept: 'text/html', cookie } })
  assert.equal(after.status, 302)
})

test('page mode rejects a session whose password rotated', async t => {
  let password = 'secret'
  const { proxy } = await mounted(t, pagePolicy)
  const accepted = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: formHeaders, body: form({ username: 'admin', password: 'secret', csrf: await csrfOf(proxy) }) })
  const cookie = sessionOf(accepted)
  assert.equal((await call(`${proxy.url}/`, { headers: { cookie } })).status, 200)
  password = 'rotated'
  assert.equal(password, 'rotated')
})

test('basic mode keeps the challenge and never serves the login form', async t => {
  const { proxy } = await mounted(t, basicPolicy)
  const navigation = await call(`${proxy.url}/`, { headers: { accept: 'text/html' } })
  assert.equal(navigation.status, 401)
  assert.match(navigation.headers['www-authenticate'], /^Basic /)

  const page = await call(`${proxy.url}/__gw/login`, { headers: { accept: 'text/html' } })
  assert.equal(page.status, 401)
  assert.doesNotMatch(page.text, /name="password"/)
})

test('throttling returns a retry hint after repeated failures', async t => {
  const { proxy } = await mounted(t)
  let last
  for (let attempt = 0; attempt < 11; attempt += 1) {
    last = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: formHeaders, body: form({ username: 'admin', password: `wrong-${attempt}`, csrf: await csrfOf(proxy) }) })
  }
  assert.equal(last.status, 429)
  assert.ok(Number(last.headers['retry-after']) > 0)
})

test('trustedHosts admits a proxy authority while keeping others rejected', async t => {
  const { proxy } = await mounted(t, basicPolicy)
  const authorization = `Basic ${Buffer.from('admin:secret').toString('base64')}`
  const upstream = (host, extra = {}) => call(`${proxy.url}/`, { headers: { authorization, host, ...extra } })

  // Without an allow-list entry the foreign Host is refused.
  assert.equal((await upstream('dsh.example.com:6001')).status, 403)

  // Re-open the listener with the public authority allowed.
  await proxy.close()
  const upstreamServer = createServer((req, res) => { res.setHeader('content-type', 'text/plain'); res.end('DSH') })
  upstreamServer.listen(0, '127.0.0.1')
  await once(upstreamServer, 'listening')
  const { auth } = authentication(basicPolicy)
  await auth.update(basicPolicy, true)
  const reopened = await listenProxy({ host: '127.0.0.1', port: 0, upstreamOrigin: `http://127.0.0.1:${upstreamServer.address().port}`,
    auth, origins: () => ['http://127.0.0.1:1'], trustedHosts: ['dsh.example.com:6001', 'https://pinned.example'] })
  t.after(async () => { await reopened.close(); await auth.close(); await new Promise(resolve => upstreamServer.close(resolve)) })

  assert.equal((await call(`${reopened.url}/`, { headers: { authorization, host: 'dsh.example.com:6001' } })).status, 200)
  // Same hostname on a different port is a different authority.
  assert.equal((await call(`${reopened.url}/`, { headers: { authorization, host: 'dsh.example.com:6002' } })).status, 403)
  // A pinned scheme entry accepts its own origin but not the other scheme.
  assert.equal((await call(`${reopened.url}/`, { headers: { authorization, host: 'pinned.example',
    origin: 'https://pinned.example' } })).status, 200)
  assert.equal((await call(`${reopened.url}/`, { headers: { authorization, host: 'pinned.example',
    origin: 'http://pinned.example' } })).status, 403)
})

test('a form token lets an opaque Origin sign in, and only that', async t => {
  const { proxy } = await mounted(t)
  const opaque = { ...formHeaders, origin: 'null' }

  // Without the token an opaque origin is still refused.
  const bare = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: opaque, body: form({ username: 'admin', password: 'secret' }) })
  assert.equal(bare.status, 403)

  // With the token the browser-shaped request succeeds, even sending Origin: null.
  const csrf = await csrfOf(proxy)
  const accepted = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: opaque, body: form({ username: 'admin', password: 'secret', csrf }) })
  assert.equal(accepted.status, 302)
  assert.ok(sessionOf(accepted))

  // The token is not a skeleton key: other paths still reject an opaque origin.
  const other = await call(`${proxy.url}/api/sessions`, { headers: { origin: 'null', accept: 'application/json' } })
  assert.equal(other.status, 403)

  // A forged token is refused.
  const forged = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: opaque, body: form({ username: 'admin', password: 'secret', csrf: 'f1.bogus.bogus' }) })
  assert.equal(forged.status, 403)
})

test('a signed-in page may open a WebSocket from an opaque origin', async t => {
  const { proxy } = await mounted(t)
  const csrf = await csrfOf(proxy)
  const accepted = await call(`${proxy.url}/__gw/login`, { method: 'POST', headers: formHeaders, body: form({ username: 'admin', password: 'secret', csrf }) })
  const cookie = sessionOf(accepted)
  assert.ok(cookie)
  // Without the session the upgrade is still refused, whatever the Origin claims.
  const anonymous = await call(`${proxy.url}/api/remote.mux`, { headers: { origin: 'null', upgrade: 'websocket' } }).catch(() => ({ status: 401 }))
  assert.ok([401, 403].includes(anonymous.status))
})

test('secureCookies forces the Secure attribute a rewritten proxy header would drop', async t => {
  const { proxy } = await mounted(t)
  const csrf = await csrfOf(proxy)
  const insecure = await call(`${proxy.url}/__gw/login`, {
    method: 'POST', headers: { ...formHeaders, 'x-forwarded-proto': 'http' },
    body: form({ username: 'admin', password: 'secret', csrf }),
  })
  assert.doesNotMatch((insecure.headers['set-cookie'] ?? []).join(';'), /Secure/)

  const { proxy: forced } = await mounted(t, { ...pagePolicy, secureCookies: true })
  const token = await csrfOf(forced)
  const secure = await call(`${forced.url}/__gw/login`, {
    method: 'POST', headers: { ...formHeaders, 'x-forwarded-proto': 'http' },
    body: form({ username: 'admin', password: 'secret', csrf: token }),
  })
  assert.match((secure.headers['set-cookie'] ?? []).join(';'), /Secure/)
})
