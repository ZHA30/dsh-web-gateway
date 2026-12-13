import { IconGlobeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { createElement as h } from 'react'
import { messages } from './locale.js'
import { Panel } from './panel.js'
import styles from './settings.css'

export default {
  inject: ['slots', 'configForms', 'connection', 'remote', 'remote.credentials', 'resources', 'locale'],
  apply(ctx) {
    ctx.effect(() => ctx.locale.register('webGateway', messages), 'web-gateway locale')
    const scope = ctx.configForms.get('web-gateway')
    const rpc = async (method, signal) => {
      const result = await ctx.connection.rpc.call('/api', `web-gateway/${method}`, {}, signal)
      if (!result.ok) {
        const { code, message } = result.error
        throw new Error(code === 'connectorBusy' ? ctx.locale.bind('webGateway')(code) : message)
      }
      return result.value
    }
    ctx.resources.register({ protocol: 'web-gateway', async *open(_address, { signal }) {
      while (!signal.aborted) {
        try { yield { ok: true, value: await rpc('status', signal) } }
        catch (error) { if (signal.aborted) return; yield { ok: false, error: { code: 'web-gateway/status', message: error.message, details: {} } } }
        await new Promise(resolve => {
          const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
          const timer = setTimeout(finish, 1500)
          signal.addEventListener('abort', finish, { once: true })
          if (signal.aborted) finish()
        })
      }
    } })
    ctx.effect(() => {
      const style = document.createElement('style')
      style.textContent = styles
      document.head.append(style)
      return () => style.remove()
    }, 'web-gateway styles')
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: 'dsh-web-gateway', order: 100,
      label: () => ctx.locale.bind('webGateway')('nav'), locale: 'webGateway', inject: () => ({
        hooks: { access: scope },
        save: async (path, value, related = []) => {
          const snapshot = scope.getSnapshot()
          const next = structuredClone(snapshot.value)
          const fields = new Set()
          for (const op of [...related, { op: 'set', path, value }]) {
            if (op.path.length === 1) next[op.path[0]] = op.value
            else next[op.path[0]][op.path[1]] = op.value
            fields.add(op.path[0])
          }
          const ops = [...fields].map(field => ({ op: 'set', path: [field], value: next[field] }))
          if (!await scope.mutate(ops, snapshot.revision)) throw new Error(ctx.locale.bind('webGateway')('conflict'))
        },
        credentials: async (ref, value) => {
          const response = await ctx.remote.credentials.set(ref, value)
          if (!response.ok) throw new Error(response.error.message)
        },
        retry: () => rpc('retryTunnel'),
        manage: method => rpc(method),
      }),
    }, Panel))
    ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon', id: 'dsh-web-gateway',
    }, () => h(IconGlobeOutlineRegular, { size: 16, 'aria-hidden': true })))
  },
}
