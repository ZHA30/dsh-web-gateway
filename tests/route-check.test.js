import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ROUTE_HEADER, ROUTE_PATH, verifyRoute } from '../src/route-check.js'

test('public route check sends no credentials and requires the connected gateway marker', async () => {
  const signal = new AbortController().signal
  const origin = 'https://gateway.example.test'
  function reply(status, headers) {
    return (url, options) => {
      assert.equal(url.href, origin + ROUTE_PATH)
      assert.deepEqual(options, { credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal })
      return new Response(null, { status, headers })
    }
  }
  assert.equal(await verifyRoute(origin, 'current', signal, reply(204, { [ROUTE_HEADER]: 'current' })), true)
  assert.equal(await verifyRoute(origin, 'current', signal, reply(204, { [ROUTE_HEADER]: 'stale' })), false)
  assert.equal(await verifyRoute(origin, 'current', signal, reply(204, {})), false)
  assert.equal(await verifyRoute(origin, 'current', signal, reply(401, { [ROUTE_HEADER]: 'current' })), false)
  assert.equal(await verifyRoute('http://gateway.example.test', 'current', signal, () => assert.fail('HTTP request sent')), false)
})
