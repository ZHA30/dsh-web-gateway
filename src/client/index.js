import { messages } from './locale.js'
import { Activation, Panel } from './panel.js'

const packageName = 'dsh-web-gateway'
const entryId = 'web-gateway'
const locale = 'webGateway'

export const inject = ['slots', 'configForms', 'connection', 'remote', 'remote:credentials', 'resources', 'locale']

export function apply(ctx) {
  const t = ctx.locale.bind(locale)
  ctx.effect(() => ctx.locale.register(locale, messages), 'web-gateway: dictionaries')

  async function rpc(method, signal) {
    const result = await ctx.connection.rpc.call('/api', `${entryId}/${method}`, {}, signal)
    if (!result.ok) {
      const { code, message } = result.error
      throw new Error(code === 'connectorBusy' ? t(code) : message)
    }
    return result.value
  }

  ctx.effect(() => ctx.resources.register({ protocol: entryId, async *open(_address, { signal }) {
    while (!signal.aborted) {
      try { yield { ok: true, value: await rpc('status', signal) } }
      catch (error) {
        if (signal.aborted) return
        yield { ok: false, error: { code: 'web-gateway/status', message: error.message, details: {} } }
      }
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
        const timer = setTimeout(finish, 1500)
        signal.addEventListener('abort', finish, { once: true })
        if (signal.aborted) finish()
      })
    }
  } }), 'web-gateway: status resource')

  ctx.effect(() => ctx.slots.inject('plugins.bundle.activation', () => ctx.slots.register({
    name: 'plugins.bundle.activation', key: packageName, locale,
  }, Activation)), 'web-gateway: enablement guide')

  ctx.effect(() => ctx.configForms.whileServed([entryId], () => {
    const config = ctx.configForms.get(entryId)
    const face = {
      hooks: { config },
      async save(path, value, revision) {
        if (!await config.mutate([{ op: 'set', path, value }], revision)) throw new Error(t('conflict'))
      },
      async credentials(ref, value) {
        const response = await ctx.remote.credentials.set(ref, value)
        if (!response.ok) throw new Error(response.error.message)
      },
      retry: () => rpc('retryTunnel'),
      manage: method => rpc(method),
    }
    return ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
      name: 'plugins.bundle.config', key: packageName, locale, inject: () => face,
    }, Panel))
  }), 'web-gateway: plugin configuration page')
}
