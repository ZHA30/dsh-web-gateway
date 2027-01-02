import BrowseDirectoryPicker from '@deepseek-ai/dsh-host-directory-picker-browse'

const namespace = 'directoryPicker'
const gatewayNamespace = 'web-gateway-directory'
const methods = ['list', 'createDirectory', 'pick']
const failures = {
  'directory-unreadable': 'directory-picker/unreadable',
  'directory-exists': 'directory-picker/exists',
  'directory-create-failed': 'directory-picker/create-failed',
}

export function directoryBrowserPath(pathname) {
  const method = pathname.slice(`/api/${namespace}/`.length)
  if (pathname.startsWith(`/api/${namespace}/`) && methods.includes(method)) {
    return `/api/${gatewayNamespace}/${method}`
  }
}

export function registerDirectoryBrowser(ctx, picker, auth) {
  ctx.on('webserver/index-inject', (rows, peer) => {
    if (!auth.owns(peer)) return
    // Run after the Host's head scripts and before the shared client starts.
    rows.push({
      kind: 'script',
      placement: 'body',
      text: 'globalThis.__DSH_DIRECTORY_PICKER_BACKEND__ = { kind: "browse" }',
    })
  })
  for (const method of methods) {
    const endpoint = `${namespace}/${method}`
    ctx.connection.fetch.register({
      path: `/api/${gatewayNamespace}/${method}`,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        if (!auth.isBridgeRequest(request)) return new Response('Forbidden', { status: 403 })
        let body
        try { body = await request.json() } catch { return new Response('Invalid JSON', { status: 400 }) }
        if (body?.type !== 'client-request' || typeof body.rpcId !== 'string' || body.method !== endpoint) {
          return new Response('Invalid RPC request', { status: 400 })
        }
        const respond = result => Response.json(
          { type: 'server-response', rpcId: body.rpcId, result },
          { headers: { 'Cache-Control': 'no-store' } },
        )
        const fail = (code, message, details = {}) => respond({ ok: false, error: { code, message, details } })
        if (method === 'pick') return fail('directory-picker/unavailable', 'Use the browser directory picker', { capability: 'browse' })

        const args = body.payload?.args
        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          return fail('gateway/bad-request', 'Invalid directory picker arguments')
        }
        const { path, name } = args
        try {
          request.signal.throwIfAborted()
          const browse = picker.capability()
          if (method === 'list') {
            if (path !== undefined && typeof path !== 'string') return fail('gateway/bad-request', 'Invalid directory path')
            return respond({ ok: true, value: await browse.list(path, request.signal) })
          }
          if (typeof path !== 'string' || typeof name !== 'string'
            || !name.trim() || name === '.' || name === '..' || /[/\\]/.test(name)) {
            return fail('gateway/bad-request', 'Expected a directory path and a single directory name')
          }
          return respond({ ok: true, value: await browse.createDirectory(path, name) })
        } catch (error) {
          if (request.signal.aborted) return fail('gateway/cancelled', 'Directory operation cancelled')
          if (Object.hasOwn(failures, error?.code)) return fail(failures[error.code], error.message, { path: error.path })
          ctx.logger.warn(error)
          return fail('gateway/internal', 'Directory operation failed')
        }
      },
    })
  }
}

export async function installDirectoryBrowser(ctx, auth) {
  // The stock picker and the gateway picker each own their service in
  // separate Cordis contexts. The Desktop keeps its original capability.
  const scope = ctx.isolate('directoryPicker')
  const backend = scope.plugin(BrowseDirectoryPicker, BrowseDirectoryPicker.Config({}))
  if (typeof backend.then === 'function') await backend
  else await backend.await()
  registerDirectoryBrowser(ctx, backend.ctx.directoryPicker, auth)
}
