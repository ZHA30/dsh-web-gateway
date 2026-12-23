import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { loginDocument, loginStrings } from './login-page.js'

export const AUTH_HEADER = 'x-dsh-web-gateway-auth'
export const SESSION_COOKIE = 'dsh-web-gateway-session'
export const LOGIN_PATH = '/__gw/login'
export const LOGOUT_PATH = '/__gw/logout'

const BASE64URL = value => Buffer.from(value).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const DAY = 24 * 60 * 60 * 1000
const MAX_FAILURES = 10
const FAILURE_WINDOW_MS = 10 * 60 * 1000
const KEY_TTL_MS = 60 * 1000
const BODY_LIMIT = 8 * 1024

function matchesSecret(value, secret) {
  if (typeof value !== 'string') return false
  const actual = Buffer.from(value)
  const expected = Buffer.from(secret)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

const digest = value => createHash('sha256').update(value).digest()
const sameDigest = (left, right) => timingSafeEqual(digest(left), digest(right))

/** Only same-origin relative paths are accepted, so the form cannot redirect elsewhere. */
function safeNext(value, fallback) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return fallback
  return value
}

function cookieValue(header, name) {
  if (typeof header !== 'string') return undefined
  for (const segment of header.split(';')) {
    const at = segment.indexOf('=')
    if (at === -1) continue
    if (segment.slice(0, at).trim() === name) return segment.slice(at + 1).trim()
  }
  return undefined
}

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const clientAddress = req =>
  String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown'

export function createAuth(ctx, initial, disconnect) {
  let config = initial
  let generation = 0
  let bridge
  let keyCache
  const revoked = new Map()
  const failures = new Map()

  const revoke = () => {
    generation++
    keyCache = undefined
    disconnect()
  }

  async function closeBridge() {
    const previous = bridge
    bridge = undefined
    if (!previous) return
    try { await previous.dispose() } finally { await previous.peer.dispose() }
  }

  const sessionDays = () => Math.min(365, Math.max(1, Number(config.sessionDays) || 30))

  /**
   * Session signing key derived from the configured credentials: rotating the
   * password invalidates every issued session, and a reload keeps them valid.
   */
  async function sessionKey() {
    if (keyCache && Date.now() - keyCache.at < KEY_TTL_MS) return keyCache.key
    const credential = await ctx.credentials.resolve(config.passwordRef)
    if (!credential?.value) return undefined
    const key = createHash('sha256')
      .update(`dsh-web-gateway-session\0${config.username}\0${credential.value}`).digest()
    keyCache = { key, at: Date.now() }
    return key
  }

  function pruneRevoked(now = Date.now()) {
    for (const [id, expires] of revoked) if (expires <= now) revoked.delete(id)
  }

  async function issueSession() {
    const key = await sessionKey()
    if (!key) return undefined
    const now = Date.now()
    const payload = { u: config.username, iat: now, exp: now + sessionDays() * DAY, sid: BASE64URL(randomBytes(12)) }
    const body = BASE64URL(JSON.stringify(payload))
    return `v1.${body}.${BASE64URL(createHmac('sha256', key).update(body).digest())}`
  }

  async function verifySession(value) {
    if (typeof value !== 'string') return undefined
    const parts = value.split('.')
    if (parts.length !== 3 || parts[0] !== 'v1') return undefined
    const [, body, signature] = parts
    const key = await sessionKey()
    if (!key) return undefined
    const expected = createHmac('sha256', key).update(body).digest()
    const actual = Buffer.from(signature.replaceAll('-', '+').replaceAll('_', '/'), 'base64')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined
    try {
      const payload = JSON.parse(Buffer.from(body.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('utf8'))
      if (payload.u !== config.username) return undefined
      if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) return undefined
      if (typeof payload.sid === 'string' && revoked.has(payload.sid)) return undefined
      return payload
    } catch { return undefined }
  }

  const pageMode = () => config.mode === 'page'

  /**
   * Sign-in form token. It proves the POST came from a document this gateway
   * rendered, which keeps CSRF protection independent of the `Origin` header --
   * a browser may serialize that header as `null` for reasons the gateway cannot see.
   */
  const FORM_TOKEN_TTL_MS = 10 * 60 * 1000

  async function issueFormToken() {
    const key = await sessionKey()
    if (!key) return undefined
    const body = BASE64URL(JSON.stringify({ exp: Date.now() + FORM_TOKEN_TTL_MS, nonce: BASE64URL(randomBytes(9)) }))
    return `f1.${body}.${BASE64URL(createHmac('sha256', key).update(body).digest())}`
  }

  async function verifyFormToken(value) {
    if (typeof value !== 'string') return false
    const parts = value.split('.')
    if (parts.length !== 3 || parts[0] !== 'f1') return false
    const [, body, signature] = parts
    const key = await sessionKey()
    if (!key) return false
    const expected = createHmac('sha256', key).update(body).digest()
    const actual = Buffer.from(signature.replaceAll('-', '+').replaceAll('_', '/'), 'base64')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false
    try {
      const payload = JSON.parse(Buffer.from(body.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('utf8'))
      return typeof payload.exp === 'number' && payload.exp > Date.now()
    } catch { return false }
  }

  function failureWait(ip) {
    const entry = failures.get(ip)
    if (!entry) return 0
    if (Date.now() - entry.first > FAILURE_WINDOW_MS) { failures.delete(ip); return 0 }
    if (entry.count < MAX_FAILURES) return 0
    return Math.ceil((entry.first + FAILURE_WINDOW_MS - Date.now()) / 1000)
  }

  function noteFailure(ip) {
    const entry = failures.get(ip)
    if (!entry || Date.now() - entry.first > FAILURE_WINDOW_MS) { failures.set(ip, { first: Date.now(), count: 1 }); return }
    entry.count += 1
  }

  function sendHtml(res, status, html, headers = {}) {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      ...headers,
    })
    res.end(html)
  }

  function sessionCookie(req, value) {
    const parts = [`${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${sessionDays() * 24 * 60 * 60}`]
    const forwardedSecure = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase() === 'https'
    if (config.secureCookies === true || req.socket?.encrypted || forwardedSecure) parts.push('Secure')
    return parts.join('; ')
  }

  async function loginPage(req, { error, retryAfter, next } = {}) {
    return loginDocument({
      title: config.title,
      acceptLanguage: req.headers['accept-language'],
      action: LOGIN_PATH,
      next: safeNext(next, safeNext(req.url, '/')),
      csrf: await issueFormToken(),
      error,
      retryAfter,
    })
  }

  async function authenticated(req) {
    if (pageMode()) return Boolean(await verifySession(cookieValue(req.headers.cookie, SESSION_COOKIE)))
    return bridge !== undefined && typeof req.headers.authorization === 'string'
  }

  return {
    async update(next, enabled) {
      revoke()
      config = next
      if (!enabled) {
        await closeBridge()
        return
      }
      if (bridge) return
      const secret = randomBytes(32).toString('base64url')
      const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
      try {
        const dispose = ctx.connection.authentication.register({
          authenticate(req) {
            const value = req.headers instanceof Headers ? req.headers.get(AUTH_HEADER) : req.headers[AUTH_HEADER]
            if (matchesSecret(value, secret)) return peer
          },
        })
        bridge = { secret, peer, dispose }
      } catch (error) {
        await peer.dispose()
        throw error
      }
    },
    revoke,
    owns: peer => bridge !== undefined && bridge.peer.id === peer?.id,
    isBridgeRequest: request => bridge !== undefined && matchesSecret(request.headers.get(AUTH_HEADER), bridge.secret),

    /** Answers the gateway's own login routes; returns true when the request is handled. */
    async http(req, res) {
      if (!pageMode()) return false
      const url = new URL(req.url, 'http://gateway.invalid')
      const authenticatedBefore = Boolean(await verifySession(cookieValue(req.headers.cookie, SESSION_COOKIE)))

      if (url.pathname === LOGIN_PATH) {
        if (req.method === 'GET' || req.method === 'HEAD') {
          if (authenticatedBefore) {
            res.writeHead(302, { Location: safeNext(url.searchParams.get('next'), '/'), 'Cache-Control': 'no-store' }).end()
            return true
          }
          sendHtml(res, 200, await loginPage(req, { next: url.searchParams.get('next') }))
          return true
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'GET, POST', 'Cache-Control': 'no-store' }).end()
          return true
        }
        const ip = clientAddress(req)
        const wait = failureWait(ip)
        if (wait) {
          sendHtml(res, 429, await loginPage(req, { retryAfter: wait, error: loginStrings(req.headers['accept-language']).throttled(wait) }),
            { 'Retry-After': String(wait) })
          return true
        }
        let form
        try { form = new URLSearchParams(await readBody(req)) } catch {
          sendHtml(res, 400, await loginPage(req, { error: loginStrings(req.headers['accept-language']).malformed }))
          return true
        }
        if (!await verifyFormToken(form.get('csrf'))) {
          sendHtml(res, 403, await loginPage(req, {
            next: form.get('next'),
            error: loginStrings(req.headers['accept-language']).stale,
          }))
          return true
        }
        const credential = await ctx.credentials.resolve(config.passwordRef)
        const username = form.get('username') ?? ''
        const password = form.get('password') ?? ''
        const allowed = Boolean(credential?.value)
          && sameDigest(username, config.username)
          && sameDigest(password, credential.value)
        if (!allowed) {
          noteFailure(ip)
          sendHtml(res, 401, await loginPage(req, { next: form.get('next'), error: loginStrings(req.headers['accept-language']).wrong }))
          return true
        }
        failures.delete(ip)
        const session = await issueSession()
        if (!session) {
          sendHtml(res, 500, await loginPage(req, { next: form.get('next'), error: loginStrings(req.headers['accept-language']).wrong }))
          return true
        }
        res.writeHead(302, {
          Location: safeNext(form.get('next'), '/'),
          'Set-Cookie': sessionCookie(req, session),
          'Cache-Control': 'no-store',
        }).end()
        return true
      }

      if (url.pathname === LOGOUT_PATH) {
        const session = await verifySession(cookieValue(req.headers.cookie, SESSION_COOKIE))
        if (session?.sid) { pruneRevoked(); revoked.set(session.sid, session.exp) }
        res.writeHead(302, {
          Location: LOGIN_PATH,
          'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
          'Cache-Control': 'no-store',
        }).end()
        return true
      }

      return false
    },

    /** Whether an unauthenticated request should be sent to the login page instead of a 401. */
    redirectToLogin: req => pageMode()
      && req.method === 'GET'
      && /text\/html/.test(String(req.headers.accept ?? '')),

    loginLocation: req => `${LOGIN_PATH}?next=${encodeURIComponent(safeNext(req.url, '/'))}`,

    /** Exposed so callers can report whether a password is usable for the current mode. */
    sessionConfigured: async () => pageMode() ? Boolean(await sessionKey()) : undefined,

    async headers(req) {
      const current = generation
      const policy = config
      if (!bridge) return

      if (policy.enabled !== false) {
        if (pageMode()) {
          const session = await verifySession(cookieValue(req.headers.cookie, SESSION_COOKIE))
          if (!session) return
        } else {
          const authorization = req.headers.authorization
          if (typeof authorization !== 'string' || !/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)) return
          const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8')
          const colon = decoded.indexOf(':')
          if (colon < 0) return
          const credential = await ctx.credentials.resolve(policy.passwordRef)
          if (current !== generation || !bridge || !credential?.value) return
          if (!sameDigest(decoded.slice(0, colon), policy.username)) return
          if (!sameDigest(decoded.slice(colon + 1), credential.value)) return
        }
        if (current !== generation || !bridge) return
      }

      // The gateway's provider supplies the only identity reaching the Host.
      const headers = { ...req.headers }
      delete headers.authorization
      delete headers.cookie
      delete headers['x-dsh-local-web-auth']
      headers[AUTH_HEADER] = bridge.secret
      return headers
    },
    async close() {
      revoke()
      await closeBridge()
    },
    // Exposed for tests and callers that need to distinguish the two modes.
    get mode() { return config.mode === 'page' ? 'page' : 'basic' },
    authenticated,
  }
}
