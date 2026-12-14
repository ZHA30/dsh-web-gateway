import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { Context } from '@deepseek-ai/cordis'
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
  let dispose
  const peer = { id: 'gateway', dispose: async () => {} }
  const ctx = { fiber: {}, isolate: name => pickerContext.isolate(name), logger: { warn: error => { throw new Error(error) } },
    credentials: { resolve: async () => ({ value: 'password' }) },
    webServer: { getOrigin: () => `http://127.0.0.1:${upstream.address().port}` },
    connection: { createPeer: () => peer, authentication: { register: provider => { authenticate = provider.authenticate; return async () => {} } }, fetch: { register: route => routes.set(route.path, route) } },
    on: (name, callback) => listeners.set(name, callback), effect: callback => { dispose = callback() } }
  t.after(async () => {
    await dispose?.()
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
  return { directory, listeners, gatewayPeer: () => gatewayPeer, upstreamUrl: ctx.webServer.getOrigin(), call, update: async mutate => { config = mutate(config); await listeners.get('loader/volatile-update')() }, config: () => config }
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
  // The listener has been released, not merely hidden from the status response.
  await waitFor(async () => { try { await fetch(`http://127.0.0.1:${config().tunnel.originPort}`); return false } catch { return true } }, Boolean)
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
  assert.equal((await call('status')).tunnel.phase, 'stopped')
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
  await update(value => ({ ...value, auth: { ...value.auth, mode: 'native' } }))
  assert.equal((await call('status')).auth.migrationRequired, true)
  assert.equal((await fetch(exposure)).status, 401)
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
