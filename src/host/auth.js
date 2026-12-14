import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const AUTH_HEADER = 'x-dsh-web-gateway-auth'
function matchesSecret(value, secret) {
  if (typeof value !== 'string') return false
  const actual = Buffer.from(value)
  const expected = Buffer.from(secret)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

const digest = value => createHash('sha256').update(value).digest()

// A legacy Native configuration still needs an explicit choice in settings.
export function requiresMigration(config) {
  return config.enabled !== false && config.mode === 'native'
}

export function createAuth(ctx, initial, disconnect) {
  let config = initial
  let generation = 0
  let bridge

  const revoke = () => {
    generation++
    disconnect()
  }

  async function closeBridge() {
    const previous = bridge
    bridge = undefined
    if (!previous) return
    try { await previous.dispose() } finally { await previous.peer.dispose() }
  }

  return {
    async update(next, enabled) {
      revoke()
      config = next
      if (!enabled || requiresMigration(next)) {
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
    async headers(req) {
      const current = generation
      const policy = config
      if (!bridge) return
      if (policy.enabled !== false) {
        const authorization = req.headers.authorization
        if (typeof authorization !== 'string' || !/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)) return
        const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8')
        const colon = decoded.indexOf(':')
        if (colon < 0) return
        const credential = await ctx.credentials.resolve(policy.passwordRef)
        if (current !== generation || !bridge || !credential?.value) return
        const nameMatches = timingSafeEqual(digest(decoded.slice(0, colon)), digest(policy.username))
        const passwordMatches = timingSafeEqual(digest(decoded.slice(colon + 1)), digest(credential.value))
        if (!nameMatches || !passwordMatches) return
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
  }
}
