import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { directoryBrowserPath } from './directory-browser.js'
import { LOGIN_PATH } from './auth.js'

const HOP_HEADERS = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']
export const urlHost = host => host.includes(':') ? `[${host}]` : host

function clean(headers) {
  const result = { ...headers }
  const extra = String(headers.connection ?? '').split(',').map(value => value.trim().toLowerCase())
  for (const key of [...HOP_HEADERS, ...extra]) delete result[key]
  return result
}

/** Split a `Host` value into a lowercase hostname and its explicit port. */
export function splitHost(value) {
  const text = String(value).trim().toLowerCase()
  if (text.startsWith('[')) {
    const close = text.indexOf(']')
    if (close === -1) return undefined
    const hostname = text.slice(1, close)
    const rest = text.slice(close + 1)
    if (rest && !rest.startsWith(':')) return undefined
    return { hostname, port: rest ? rest.slice(1) : '' }
  }
  const colon = text.lastIndexOf(':')
  // A bare IPv6 literal without brackets has more than one colon; treat it as portless.
  if (colon === -1 || text.indexOf(':') !== colon) return { hostname: text, port: '' }
  return { hostname: text.slice(0, colon), port: text.slice(colon + 1) }
}

/**
 * Parse one `trustedHosts` entry.
 *
 *   example.com            any port on that host
 *   example.com:6001       exactly that host and port
 *   https://example.com    HTTPS only, any port
 *   https://example.com:6001 exactly that scheme, host and port
 *
 * Returns undefined for anything that is not a bare origin.
 */
export function parseTrustedHost(entry) {
  if (typeof entry !== 'string') return undefined
  const text = entry.trim()
  if (!text) return undefined
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)
  const hasScheme = schemeMatch !== null
  const body = hasScheme ? text.slice(schemeMatch[0].length) : text
  const hasPort = /^\[[^\]]+\]:\d+$/.test(body) || /^[^:\[\]]+:\d+$/.test(body)
  let url
  try { url = new URL(hasScheme ? text : `http://${body}`) } catch { return undefined }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return undefined
  const scheme = hasScheme ? schemeMatch[1].toLowerCase() : undefined
  if (scheme !== undefined && scheme !== 'http' && scheme !== 'https') return undefined
  return {
    scheme,
    hostname: url.hostname.toLowerCase(),
    port: hasPort ? (url.port || defaultPort(url.protocol)) : undefined,
  }
}

const defaultPort = protocol => protocol === 'https:' ? '443' : '80'

export function parseTrustedHosts(entries) {
  const parsed = []
  for (const entry of entries ?? []) {
    const value = parseTrustedHost(entry)
    if (value !== undefined) parsed.push(value)
  }
  return parsed
}

/** Does one allow-list entry cover this authority? */
function entryMatches(entry, hostname, port, scheme) {
  if (entry.hostname !== hostname) return false
  if (entry.port !== undefined && entry.port !== port) return false
  // A pinned scheme constrains the Origin header only: a raw Host carries no scheme.
  if (scheme !== undefined && entry.scheme !== undefined && entry.scheme !== scheme) return false
  return true
}

/** Match a raw `Host` value. A Host without a port matches any port. */
function matchesHost(host, trusted) {
  const parsedHost = splitHost(host)
  if (parsedHost === undefined) return false
  return trusted.some(entry => entryMatches(entry, parsedHost.hostname, parsedHost.port, undefined))
}

/** A request with an `Origin` header must be same-origin with its `Host`. */
function sameAuthority(host, origin) {
  const parsedHost = splitHost(host)
  if (parsedHost === undefined) return false
  const port = origin.port || defaultPort(origin.protocol)
  if (parsedHost.hostname !== origin.hostname.toLowerCase()) return false
  // A proxy may forward a portless Host for a non-default public port.
  if (parsedHost.port === '') return true
  return parsedHost.port === port
}

function matchesOrigin(origin, trusted) {
  const port = origin.port || defaultPort(origin.protocol)
  const scheme = origin.protocol.slice(0, -1).toLowerCase()
  return trusted.some(entry => entryMatches(entry, origin.hostname.toLowerCase(), port, scheme))
}

export function trusted(req, origins, trustedHosts = [], options = {}) {
  if (req.headers['sec-fetch-site'] === 'cross-site' && !(req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document')) return false
  const host = req.headers.host
  if (typeof host !== 'string') return false
  const allowed = origins().filter(Boolean).map(value => new URL(value))
  const extra = parseTrustedHosts(trustedHosts)
  if (!allowed.some(value => value.host === host.toLowerCase()) && !matchesHost(host, extra)) return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  // The sign-in POST carries its own proof, so it does not depend on an Origin
  // value that a browser may serialize as `null`.
  if (origin === 'null' && options.allowOpaqueOrigin === true) return true
  let parsed
  try { parsed = new URL(origin) } catch { return false }
  if (origin !== parsed.origin) return false
  // Reject a cross-origin request even when its authority is itself allow-listed.
  if (!sameAuthority(host, parsed)) return false
  return allowed.some(value => value.origin === origin && value.host === host.toLowerCase())
    || matchesOrigin(parsed, extra)
}

export async function listenProxy({ host, port, upstreamOrigin, auth, origins, trustedHosts = [] }) {
  const clients = new Set()
  const upstreams = new Map()
  const writes = new Map()
  const target = new URL(upstreamOrigin)
  const request = target.protocol === 'https:' ? httpsRequest : httpRequest
  function upstream(req, headers, upgrade = false) {
    headers = upgrade ? { ...headers } : clean(headers)
    headers.host = target.host
    if (headers.origin !== undefined) headers.origin = target.origin
    // No deployment meaning is assigned to client-supplied forwarding headers.
    for (const key of Object.keys(headers)) {
      if (key === 'forwarded' || key.startsWith('x-forwarded-')) delete headers[key]
    }
    let path = req.url
    const parsed = new URL(path, 'http://proxy.invalid')
    const directoryPath = req.method === 'POST' && directoryBrowserPath(parsed.pathname)
    if (directoryPath) path = directoryPath
    if ((parsed.pathname === '/' || parsed.pathname === '/connect') && parsed.searchParams.has('token')) {
      parsed.searchParams.delete('token')
      path = parsed.pathname + parsed.search
    }
    const exchange = request(target, { method: req.method, path, headers, agent: false })
    upstreams.set(exchange, req.socket)
    exchange.on('close', () => upstreams.delete(exchange))
    return exchange
  }
  // The Basic challenge is only correct in `basic` mode; sending it in `page`
  // mode would make browsers pop their own credential dialog.
  const challengeFor = () => auth.mode === 'page'
    ? { 'Cache-Control': 'no-store' }
    : { 'WWW-Authenticate': 'Basic realm="DSH", charset="UTF-8"', 'Cache-Control': 'no-store' }
  const server = createServer(async (req, res) => {
    try {
      const loginPost = req.method === 'POST' && new URL(req.url, 'http://proxy.invalid').pathname === LOGIN_PATH
      if (!trusted(req, origins, trustedHosts, { allowOpaqueOrigin: loginPost })) { res.writeHead(403, { 'Cache-Control': 'no-store' }).end('Forbidden'); return }
      if (await auth.http(req, res)) return
      if (res.destroyed) return
      const headers = await auth.headers(req)
      if (res.destroyed) return
      if (!headers) {
        // In page mode an HTML navigation is sent to the login form; everything
        // else (API calls, assets) keeps a plain 401 so clients can react.
        if (auth.redirectToLogin(req)) { res.writeHead(302, { Location: auth.loginLocation(req), 'Cache-Control': 'no-store' }).end(); return }
        res.writeHead(401, challengeFor()).end('Authentication required')
        return
      }
      const pathname = new URL(req.url, 'http://proxy.invalid').pathname
      if (req.method === 'POST' && ['/api/settings/mutate', '/api/credentials/set'].includes(pathname)) {
        const write = { revoked: false, timer: undefined }
        writes.set(req.socket, write)
        const finish = () => {
          clearTimeout(write.timer)
          if (writes.get(req.socket) === write) writes.delete(req.socket)
          if (write.revoked) req.socket.end()
        }
        res.once('finish', finish)
        res.once('close', finish)
      }
      const exchange = upstream(req, headers)
      res.on('close', () => exchange.destroy())
      req.on('aborted', () => exchange.destroy())
      exchange.on('response', response => {
        res.writeHead(response.statusCode, clean(response.headers))
        res.flushHeaders()
        response.on('error', () => res.destroy())
        response.pipe(res)
      })
      exchange.on('error', () => {
        if (res.headersSent) res.destroy()
        else res.writeHead(502).end('Upstream unavailable')
      })
      req.pipe(exchange)
    } catch {
      if (!res.headersSent) res.writeHead(502)
      res.end('Upstream unavailable')
    }
  })
  server.on('connection', socket => {
    clients.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => clients.delete(socket))
  })
  server.on('upgrade', async (req, socket, head) => {
    function reject(status, headers = {}) {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n${Object.entries(headers).map(([key, value]) => `${key}: ${value}\r\n`).join('')}\r\n`)
    }
    try {
      // A WebSocket upgrade from a signed-in browser is authenticated by its session
      // cookie, so an opaque Origin must not block it: the upgrade carries no form
      // and cannot be replayed by a third-party page, which never holds the cookie
      // (SameSite=Lax is not sent on cross-site subresource requests).
      if (!trusted(req, origins, trustedHosts, { allowOpaqueOrigin: auth.mode === 'page' })) { reject('403 Forbidden'); return }
      const headers = await auth.headers(req)
      if (socket.destroyed) return
      if (!headers) { reject('401 Unauthorized', challengeFor()); return }
      const exchange = upstream(req, headers, true)
      socket.on('close', () => exchange.destroy())
      exchange.on('upgrade', (response, peer, peerHead) => {
        if (socket.destroyed) { peer.destroy(); return }
        clients.add(peer)
        peer.on('close', () => clients.delete(peer))
        peer.on('error', () => socket.destroy())
        socket.on('error', () => peer.destroy())
        socket.on('close', () => peer.destroy())
        peer.on('close', () => socket.destroy())
        socket.write(`HTTP/${response.httpVersion} ${response.statusCode} ${response.statusMessage}\r\n`)
        for (let i = 0; i < response.rawHeaders.length; i += 2) socket.write(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`)
        socket.write('\r\n')
        if (peerHead.length) socket.write(peerHead)
        if (head.length) peer.write(head)
        socket.pipe(peer).pipe(socket)
      })
      exchange.on('response', response => { response.resume(); reject(`${response.statusCode} ${response.statusMessage}`) })
      exchange.on('error', () => socket.destroy())
      exchange.end()
    } catch { socket.destroy() }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host, port }, () => { server.off('error', reject); resolve() })
  })
  const disconnect = () => {
    // Let the authenticated settings write acknowledge the change that revoked its connection.
    for (const [socket, write] of writes) {
      write.revoked = true
      write.timer ??= setTimeout(() => socket.destroy(), 5000)
      write.timer.unref()
    }
    for (const socket of clients) if (!writes.has(socket)) socket.destroy()
    for (const [exchange, socket] of upstreams) if (!writes.has(socket)) exchange.destroy()
  }
  return {
    url: `http://${urlHost(host)}:${server.address().port}`,
    disconnect,
    close: () => new Promise(resolve => { server.close(resolve); disconnect() }),
  }
}
