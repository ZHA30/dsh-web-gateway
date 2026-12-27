import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { Context } from '@deepseek-ai/cordis'
import { ROUTE_HEADER, ROUTE_PATH } from '../src/route-check.js'
import { AUTH_HEADER } from '../src/host/auth.js'
import { apply, Config } from '../src/host/index.js'

async function availablePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}
async function waitFor(read, matches) {
  const timeout = AbortSignal.timeout(5000)
  while (!timeout.aborted) {
    const value = await read()
    if (matches(value)) return value
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`State did not settle: ${JSON.stringify(await read())}`)
}
async function runtime(t, overrides = {}, source = "console.error(`https://runtime-${process.pid}.trycloudflare.com\\nRegistered tunnel connection`);setInterval(()=>{},1000)") {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-wa-runtime-'))
  const executable = join(directory, 'cloudflared')
  await writeFile(executable, `#!/usr/bin/env node\n${source}\n`, { mode: 0o700 })
  let config = Config({ exposure: { enabled: false, port: await availablePort() }, tunnel: { enabled: true, originPort: await availablePort(), executable, ...overrides } }).get()
  const routes = new Map()
  let gatewayPeer
  const upstream = createHttpServer(async (request, response) => {
    gatewayPeer = authenticate?.(request)
    const route = routes.get(request.url)
    if (!route || request.method !== 'POST') return response.end('DSH')
    const result = await route.fetch(new Request(new URL(request.url, 'http://localhost'), {
      method: request.method, headers: request.headers, body: request, duplex: 'half',
    }))
    response.writeHead(result.status, Object.fromEntries(result.headers))
    response.end(await result.text())
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const listeners = new Map()
  const pickerContext = new Context()
  let authenticate
  const credentialReads = []
  let dispose
  const peer = { id: 'gateway', dispose: async () => {} }
  const ctx = { fiber: {}, isolate: name => pickerContext.isolate(name), logger: { warn: error => { throw new Error(error) } },
    credentials: {
      resolve: async ref => { credentialReads.push(ref); return { value: 'password' } },
      describe: async ref => ({ configured: true, source: ref.endsWith('PASSWORD') ? 'env' : 'file',
        writable: !ref.endsWith('PASSWORD'), masked: 'do-not-return-preview' }),
    },
    webServer: { getOrigin: () => `http://127.0.0.1:${upstream.address().port}` },
    connection: { createPeer: () => peer, authentication: { register: provider => { authenticate = provider.authenticate; return async () => {} } }, fetch: { register: route => routes.set(route.path, route) } },
    on: (name, callback) => listeners.set(name, callback), effect: callback => { dispose = callback() } }
  async function unload() {
    const close = dispose
    dispose = undefined
    await close?.()
  }
  t.after(async () => {
    await unload()
    await pickerContext.fiber.dispose()
    await new Promise(resolve => upstream.close(resolve))
    await rm(directory, { recursive: true, force: true })
  })
  await apply(ctx, { get: () => config })
  async function call(method) {
    const endpoint = `web-gateway/${method}`
    const response = await routes.get(`/api/${endpoint}`).fetch(new Request(`http://localhost/api/${endpoint}`, { method: 'POST', body: JSON.stringify({ type: 'client-request', rpcId: 'test', method: endpoint }) }))
    return (await response.json()).result.value
  }
  return { directory, listeners, unload, credentialReads, gatewayPeer: () => gatewayPeer, upstreamUrl: ctx.webServer.getOrigin(), call, update: async mutate => { config = mutate(config); await listeners.get('loader/volatile-update')() }, config: () => config }
}

test('local listener is independent of a connected tunnel and both shut down', async t => {
  const runtimeInstance = await runtime(t)
  const { call, update, config } = runtimeInstance
  const initial = await waitFor(() => call('status'), state => state.tunnel.phase === 'connected')
  assert.equal(initial.exposure.phase, 'stopped')
  await update(value => ({ ...value, exposure: { ...value.exposure, enabled: true } }))
  const enabled = await call('status')
  assert.equal(enabled.exposure.phase, 'listening')
  assert.equal(enabled.tunnel.publicUrl, initial.tunnel.publicUrl)
  await update(value => ({ ...value, exposure: { ...value.exposure, enabled: false } }))
  assert.equal((await call('status')).tunnel.phase, 'connected')
  await update(value => ({ ...value, tunnel: { ...value.tunnel, enabled: false } }))
  await waitFor(() => call('status'), state => state.tunnel.phase === 'stopped')
  await assert.rejects(fetch(initial.tunnel.originUrl))
})

test('local changes remain responsive while tunnel startup is pending and stop cancels it', async t => {
  const { call, update, config } = await runtime(t, { startupTimeoutMs: 20000 }, 'setInterval(()=>{},1000)')
  await waitFor(() => call('status'), state => state.tunnel.phase === 'starting' && state.tunnel.originUrl)
  await update(value => ({ ...value, exposure: { ...value.exposure, enabled: true } }))
  assert.equal((await call('status')).exposure.phase, 'listening')
  assert.equal((await call('status')).tunnel.phase, 'starting')
  assert.equal((await call('status')).exposure.url, `http://127.0.0.1:${config().exposure.port}`)
  await update(value => ({ ...value, tunnel: { ...value.tunnel, enabled: false } }))
  await waitFor(async () => { try { await fetch(`http://127.0.0.1:${config().tunnel.originPort}`); return false } catch { return true } }, Boolean)
  await waitFor(() => call('status'), state => state.tunnel.phase === 'stopped')
})

test('changing the startup timeout applies to a pending tunnel', async t => {
  const { call, update } = await runtime(t, { startupTimeoutMs: 20000 }, 'setInterval(()=>{},1000)')
  await waitFor(() => call('status'), state => state.tunnel.phase === 'starting' && state.tunnel.originUrl)
  await update(value => ({ ...value, tunnel: { ...value.tunnel, startupTimeoutMs: 100 } }))
  const state = await waitFor(() => call('status'), state => state.tunnel.phase === 'error')
  assert.match(state.tunnel.error, /timed out after 100ms/)
})

test('the auth switch controls access independently of both listeners', async t => {
  const { call, update } = await runtime(t)
  const initial = await waitFor(() => call('status'), state => state.tunnel.phase === 'connected')
  await update(value => ({ ...value, exposure: { ...value.exposure, enabled: true } }))
  const exposure = (await call('status')).exposure.url
  for (const enabled of [true, false, true]) {
    await update(value => ({ ...value, auth: { ...value.auth, enabled } }))
    for (const url of [exposure, initial.tunnel.originUrl]) {
      const response = await fetch(url, { headers: { connection: 'close' } })
      assert.equal(response.status, enabled ? 401 : 200)
      assert.equal(response.headers.has('www-authenticate'), enabled)
      await response.text()
    }
    const state = await call('status')
    assert.equal(state.tunnel.publicUrl, initial.tunnel.publicUrl)
    assert.equal(state.exposure.url, exposure)
    assert.equal(state.exposure.loginUrl, undefined)
    assert.equal(state.tunnel.loginUrl, undefined)
  }
})

test('both gateway listeners use the in-app host directory browser', async t => {
  const { directory, listeners, gatewayPeer, upstreamUrl, call, update } = await runtime(t)
  await update(value => ({ ...value, exposure: { ...value.exposure, enabled: true } }))
  const state = await waitFor(() => call('status'), value => value.tunnel.phase === 'connected')
  const authorization = 'Basic ' + Buffer.from('admin:password').toString('base64')
  const inject = listeners.get('webserver/index-inject')
  const native = { kind: 'global', name: '__DSH_DIRECTORY_PICKER_BACKEND__', value: { kind: 'native' } }
  const directRows = [native]
  inject(directRows, { id: 'direct' })
  assert.deepEqual(directRows, [native])
  const route = '/api/directoryPicker/'
  function rpc(url, method, args, headers) {
    return fetch(url + route + method, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'client-request', rpcId: 'test', method: 'directoryPicker/' + method, payload: { args } }),
    })
  }
  for (const [index, url] of [state.exposure.url, state.tunnel.originUrl].entries()) {
    assert.equal((await rpc(url, 'list', { path: directory })).status, 401)
    const headers = { authorization }
    const name = 'workspace-' + index
    const created = await (await rpc(url, 'createDirectory', { path: directory, name }, headers)).json()
    assert.deepEqual(created.result, { ok: true, value: join(directory, name) })
    const listed = await (await rpc(url, 'list', { path: directory }, headers)).json()
    assert.equal(listed.result.ok, true)
    assert.ok(JSON.stringify(listed.result.value).includes(name))
    const nativePick = await (await rpc(url, 'pick', {}, headers)).json()
    assert.equal(nativePick.result.error.code, 'directory-picker/unavailable')
  }
  const gatewayRows = [native]
  inject(gatewayRows, gatewayPeer())
  assert.equal(gatewayRows[1].placement, 'body')
  assert.match(gatewayRows[1].text, /kind: "browse"/)
  const direct = await fetch(upstreamUrl + '/api/web-gateway-directory/list', {
    method: 'POST', headers: { [AUTH_HEADER]: 'external' },
  })
  assert.equal(direct.status, 403)
})

test('legacy paused configuration stays closed without changing entry switches', async t => {
  const { call, update, config, upstreamUrl } = await runtime(t)
  await update(value => ({ ...value, exposure: { ...value.exposure, enabled: true } }))
  const started = await waitFor(() => call('status'), value => value.tunnel.phase === 'connected')
  await update(value => ({ ...value, enabled: false }))
  await waitFor(() => call('status'), value => value.exposure.phase === 'stopped' && value.tunnel.phase === 'stopped')
  await assert.rejects(fetch(started.exposure.url))
  await assert.rejects(fetch(started.tunnel.originUrl))
  assert.equal(await (await fetch(upstreamUrl)).text(), 'DSH')
  assert.equal(config().exposure.enabled, true)
  assert.equal(config().tunnel.enabled, true)
  await update(value => ({ ...value, enabled: true }))
  const resumed = await waitFor(() => call('status'), value => value.tunnel.phase === 'connected')
  assert.equal(resumed.exposure.url, started.exposure.url)
  assert.equal((await fetch(resumed.exposure.url)).status, 401)
})


test('unloading the plugin closes both running entries without stopping the Host', async t => {
  const { call, update, unload, upstreamUrl } = await runtime(t)
  await update(value => ({ ...value, exposure: { ...value.exposure, enabled: true } }))
  const ready = await waitFor(() => call('status'), value => value.tunnel.phase === 'connected')
  await unload()
  await assert.rejects(fetch(ready.exposure.url))
  await assert.rejects(fetch(ready.tunnel.originUrl))
  assert.equal(await (await fetch(upstreamUrl)).text(), 'DSH')
})


test('credential status describes sources and write availability without reading or returning secret values', async t => {
  const { call, credentialReads } = await runtime(t, { enabled: false })
  const state = await call('status')
  assert.deepEqual(state.auth, {
    password: { configured: true, source: 'env', writable: false },
    token: { configured: true, source: 'file', writable: true },
  })
  assert.deepEqual(credentialReads, [])
})

test('only the connected fixed hostname returns its own public route marker without auth', async t => {
  const host = 'gateway.example.test'
  const { call, update, credentialReads } = await runtime(t, { mode: 'token', publicHostname: host })
  const connected = await waitFor(() => call('status'), state => state.tunnel.phase === 'connected')
  assert.equal(connected.tunnel.publicUrl, `https://${host}`)
  assert.ok(connected.tunnel.routeMarker)
  function hit(path, hostname, method = 'GET') {
    return new Promise((resolve, reject) => {
      const req = httpRequest(new URL(path, connected.tunnel.originUrl), { method, headers: {
        host: hostname, origin: 'http://localhost:3080', 'sec-fetch-site': 'cross-site',
      } }, res => { res.resume(); resolve(res) })
      req.on('error', reject)
      req.end()
    })
  }
  const route = await hit(ROUTE_PATH, host)
  assert.equal(route.statusCode, 204)
  assert.equal(route.headers[ROUTE_HEADER.toLowerCase()], connected.tunnel.routeMarker)
  assert.equal(route.headers['access-control-allow-origin'], '*')
  assert.equal(route.headers['access-control-expose-headers'], ROUTE_HEADER)
  assert.equal(route.headers['cache-control'], 'no-store')
  for (const req of [await hit(ROUTE_PATH, 'other.example.test'), await hit(ROUTE_PATH, host, 'POST'),
    await hit('/', host), await hit(`${ROUTE_PATH}?extra=1`, host)]) {
    assert.equal(req.statusCode, 403)
    assert.equal(req.headers[ROUTE_HEADER.toLowerCase()], undefined)
  }
  assert.equal((await hit(ROUTE_PATH, new URL(connected.tunnel.originUrl).host)).statusCode, 404)
  assert.equal((await fetch(connected.tunnel.originUrl)).status, 401)
  assert.deepEqual(credentialReads, ['DSH_WEB_GATEWAY_CF_TOKEN'])
  await update(value => ({ ...value, tunnel: { ...value.tunnel, enabled: false } }))
  const stopped = await waitFor(() => call('status'), state => state.tunnel.phase === 'stopped')
  assert.equal(stopped.tunnel.routeMarker, undefined)
  await update(value => ({ ...value, tunnel: { ...value.tunnel, enabled: true } }))
  const restarted = await waitFor(() => call('status'), state => state.tunnel.phase === 'connected')
  assert.notEqual(restarted.tunnel.routeMarker, connected.tunnel.routeMarker)
})
