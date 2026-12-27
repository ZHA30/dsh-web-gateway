import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const artifact = await readFile(new URL(`../${manifest.exports['./client']}`, import.meta.url), 'utf8')

test('the browser bundle contributes one plugin-only form while the Host serves its config', async () => {
  let registration
  runInNewContext(artifact, { window: { __ModuleLoader__: { load(value) { registration = value } } } })
  assert.equal(registration.id, manifest.name)
  assert.match(registration.meta().stylesheets['client.css'].text(), /--dsw-alias-/)
  const imports = new Set()
  const plugin = registration.factory(specifier => { imports.add(specifier); return {} })
  assert.deepEqual([...imports].sort(), ['@deepseek-ai/dsh-client-ui-primitives/client', 'react'])
  assert.ok(plugin.inject.includes('remote:credentials'))

  let startServing, active, activation, stopWatching, resource
  const cleanups = []
  const mutations = []
  const config = { async mutate(ops, revision) { mutations.push({ ops, revision }); return true } }
  const ctx = {
    locale: { bind: () => key => key, register: () => () => {} },
    resources: { register(provider) {
      assert.equal(resource, undefined)
      assert.equal(provider.protocol, 'web-gateway')
      resource = provider
      return () => { resource = undefined }
    } },
    configForms: {
      whileServed(names, register) {
        assert.deepEqual([...names], ['web-gateway'])
        startServing = () => { stopWatching = register() }
        return () => stopWatching?.()
      },
      get(id) { assert.equal(id, 'web-gateway'); return config },
    },
    slots: {
      inject(slot, register) { assert.ok(['plugins.bundle.config', 'plugins.bundle.activation'].includes(slot)); return register() },
      register(options, component) {
        assert.equal(options.key, manifest.name)
        assert.equal(typeof component, 'function')
        if (options.name === 'plugins.bundle.activation') {
          assert.equal(activation, undefined)
          activation = component
          return () => { activation = undefined }
        }
        assert.equal(active, undefined)
        assert.equal(options.name, 'plugins.bundle.config')
        active = options.inject()
        return () => { active = undefined }
      },
    },
    effect(run) { cleanups.push(run()) },
  }
  plugin.apply(ctx)
  assert.equal(active, undefined)
  assert.equal(typeof activation, 'function')
  startServing()
  assert.equal(active.hooks.config, config)
  await active.save(['exposure', 'port'], 18431, 12)
  assert.equal(JSON.stringify(mutations), JSON.stringify([{ ops: [{ op: 'set', path: ['exposure', 'port'], value: 18431 }], revision: 12 }]))
  while (cleanups.length) cleanups.pop()()
  assert.equal(active, undefined)
  assert.equal(resource, undefined)
  assert.equal(activation, undefined)
  plugin.apply(ctx)
  startServing()
  assert.ok(active && resource)
  while (cleanups.length) cleanups.pop()()
})
