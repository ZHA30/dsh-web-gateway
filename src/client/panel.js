import { createElement as h, useEffect, useRef, useState } from 'react'
import { Button, Modal, StateDot, writeClipboard, IconCheckOutlineRegular, IconCloseOutlineRegular, IconCopyOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { verifyRoute } from '../route-check.js'
import css from './settings.module.css'
import { Caption, Choice, Field, Section } from './controls.js'

const phases = { enabled: 'enabled', stopped: 'stopped', stopping: 'stopping', starting: 'starting', listening: 'listening', connected: 'connected', error: 'failed' }
const address = 'dsh-resource://web-gateway/status'
const cloudflareGuide = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/'

export function Activation({ onDismiss, onOpenDetails, t }) {
  return h(Modal, { open: true, onClose: onDismiss, title: t('setupTitle'), closeLabel: t('close'),
    description: t('setupDescription'),
    footer: h('div', { className: css.actions },
      h(Button, { variant: 'ghost', onClick: onDismiss }, t('later')),
      h(Button, { variant: 'primary', 'data-modal-autofocus': true, onClick: onOpenDetails }, t('openSettings'))) })
}

function RouteVerification({ tunnel, t }) {
  const [phase, setPhase] = useState('routeUnchecked')
  const current = useRef(null)
  useEffect(() => () => current.current?.abort(), [])
  const enabled = Boolean(tunnel?.routeMarker)
  async function check() {
    if (!enabled || current.current) return
    const controller = new AbortController()
    current.current = controller
    setPhase('routeChecking')
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    let verified = false
    try { verified = await verifyRoute(tunnel.publicUrl, tunnel.routeMarker, signal) }
    catch { /* A browser/network error cannot establish that the request reached this gateway. */ }
    finally { current.current = null }
    if (!controller.signal.aborted) setPhase(verified ? 'routeVerified' : 'routeUnverified')
  }
  return h('div', { className: `${css.heading} ${css.guideRow}` },
    h(Caption, { title: t('publicRoute'), description: h('span', { role: 'status' }, t(phase)) }),
    h(Button, { className: css.action, disabled: !enabled || phase === 'routeChecking', onClick: check }, t('verifyRoute')))
}

function Editor({ snapshot, runtime, save: mutate, credentials, retry, manage, t }) {
  const config = snapshot.value
  const save = (path, value) => mutate(path, value, snapshot.revision)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')
  const copyTimer = useRef(null)
  useEffect(() => () => { if (copyTimer.current !== null) clearTimeout(copyTimer.current) }, [])
  const locked = busy || !snapshot.writable
  const legacyPaused = config.enabled === false
  async function run(action) {
    setBusy(true)
    setError('')
    try { await action() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  function field(section, key, label, type) {
    return h(Field, { label, description: t(key === 'publicHostname' ? 'hostnameDesc' : key + 'Desc'), type, value: config[section][key], disabled: locked, t,
      commit: value => save([section, key], value) })
  }
  function secret(ref, label, isToken = false) {
    const info = isToken ? runtime?.auth?.token : runtime?.auth?.password
    const configured = info?.configured
    const source = info?.source
    const sourceLabel = ['env', 'project-env', 'user-env'].includes(source) ? 'secretEnvironment' : source === 'file' ? 'secretStored' : 'secretSet'
    const hint = !info ? t('reading') : [configured && t(sourceLabel),
      !info.writable ? t('secretReadOnly') : t(configured ? 'secretKeep' : isToken ? 'secretDesc' : 'passwordDesc')].filter(Boolean).join(' ')
    return h(Field, { label, description: hint, type: 'password', value: '', placeholder: configured ? '••••••••' : '', disabled: locked || !info?.writable, t,
      commit: value => {
        if (!isToken) return credentials(ref, value)
        const trimmed = value.trim()
        const command = /(?:^|[\s/\\])cloudflared(?:\.exe)?(?:[\s"']|$)/i.test(trimmed)
        const match = trimmed.match(/(?:\bservice\s+install\s+|--token(?:=|\s+))["']?([A-Za-z0-9_+\/=-]+)["']?(?:\s|$)/i)
        if (command && !match) throw new Error(t('invalidCommand'))
        return credentials(ref, match ? match[1] : trimmed)
      } })
  }
  async function copyOrigin() {
    const copied = await writeClipboard(`http://127.0.0.1:${config.tunnel.originPort}`)
    setCopyMessage(t(copied ? 'copied' : 'copyFailed'))
    if (copyTimer.current !== null) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => { copyTimer.current = null; setCopyMessage('') }, 1000)
  }
  function section(key, title, indicator, ...children) {
    const status = key === 'tunnel' ? runtime?.tunnel : runtime?.exposure
    const hint = key === 'tunnel' ? 'tunnelDesc' : 'entryDesc'
    const started = status?.phase === 'listening' || status?.phase === 'connected'
    const description = !status || status.phase === 'stopped' ? t(hint)
      : t(key === 'tunnel' && config.tunnel.mode === 'token' && status.phase === 'connected' ? 'connectorConnected' : phases[status.phase])
    return h(Section, { title, description, t,
      address: started ? (key === 'tunnel' ? status.publicUrl : status.url) : undefined,
      qr: started ? status.qr : undefined,
      enabled: config[key].enabled !== false, indicator, disabled: locked || legacyPaused,
      toggle: value => run(() => save([key, 'enabled'], value)) }, ...children)
  }
  const authEnabled = config.auth.enabled !== false
  const authPhase = !authEnabled ? 'stopped'
    : !runtime ? 'starting'
    : runtime.auth?.password?.configured ? 'enabled' : 'error'
  const entry = runtime?.exposure
  const tunnel = runtime?.tunnel
  const route = config.tunnel.enabled && !legacyPaused && tunnel?.phase === 'connected'
    && tunnel.publicUrl?.toLowerCase() === `https://${config.tunnel.publicHostname.toLowerCase()}`
    && tunnel.originUrl === `http://127.0.0.1:${config.tunnel.originPort}` ? tunnel : undefined
  const manager = runtime?.cloudflared
  const progress = manager?.progress
  const managerDescription = progress
    ? progress.phase === 'downloading'
      ? `${t('downloading')}${progress.total ? ` ${Math.min(100, Math.round(progress.downloaded / progress.total * 100))}%` : ''}`
      : t({ checking: 'checking', installing: 'installingFile', uninstalling: 'uninstalling' }[progress.phase])
    : manager?.version ? t('version', { version: manager.version }) : t('notInstalled')
  function dot(status) {
    const phase = status ? t(phases[status.phase]) : t('reading')
    const state = status?.phase === 'error' ? 'error' : status?.phase === 'enabled' || status?.phase === 'connected' || status?.phase === 'listening' ? 'done' : status?.phase === 'starting' ? 'ongoing' : 'idle'
    return h('span', { className: css.dotWrap, role: 'img', 'aria-label': phase, title: phase }, h(StateDot, { state, size: 8 }))
  }
  return h('div', { className: css.form },
    legacyPaused && h('p', { className: css.error, role: 'alert' }, t('legacyPaused')),
    section('exposure', t('entry'), dot(entry),
      h('div', { className: css.fields }, field('exposure', 'host', t('host')), field('exposure', 'port', t('port'), 'number')),
      entry?.error && h('p', { role: 'alert' }, entry.error)),
    h(Section, {
      title: t('basicAuth'), t,
      description: t(config.auth.enabled === false ? 'authenticationOff'
        : !runtime ? 'authenticationDesc' : runtime.auth?.password?.configured ? 'enabled' : 'passwordMissing'),
      indicator: dot({ phase: authPhase }),
      enabled: authEnabled,
      disabled: locked,
      toggle: enabled => run(() => save(['auth', 'enabled'], enabled)),
    },
    h('div', { className: css.fields }, field('auth', 'username', t('username')),
      secret(config.auth.passwordRef, t('password')))),
    section('tunnel', t('cloudflareTunnel'), dot(tunnel),
      h('div', { className: css.heading },
        h(Caption, { title: t('connector'), description: managerDescription }),
        runtime?.cloudflared?.installed
          ? h('div', { className: css.actions },
              h(Button, { className: css.action, disabled: busy || manager?.busy, onClick: () => run(() => manage('installCloudflared')) }, t('update')),
              h(Button, { className: css.action, disabled: busy || manager?.busy, onClick: () => run(() => manage('uninstallCloudflared')) }, t('uninstall')))
          : h(Button, { className: css.action, disabled: busy || manager?.busy, onClick: () => run(() => manage('installCloudflared')) }, busy ? t('installing') : t('install'))),
      h(Choice, { title: t('mode'), description: t('modeDesc'), value: config.tunnel.mode, choices: [['quick', t('quickMode')], ['token', t('tokenMode')]],
        disabled: locked, change: value => run(() => save(['tunnel', 'mode'], value)) }),
      config.tunnel.mode === 'token' && h('div', { className: css.heading },
        h(Caption, { title: t('origin'), description: t('copyOrigin') }),
        h('code', null, `http://127.0.0.1:${config.tunnel.originPort}`),
        h(Button, { className: css.action, onClick: copyOrigin, title: copyMessage || t('copyOriginAddress'), 'aria-label': copyMessage || t('copyOriginAddress') },
          copyMessage ? h(copyMessage === t('copied') ? IconCheckOutlineRegular : IconCloseOutlineRegular) : h(IconCopyOutlineRegular))),
      config.tunnel.mode === 'token' && h('div', { className: `${css.heading} ${css.guideRow}` },
        h(Caption, { title: t('cloudflareRoute'), description: t('cloudflareRouteDesc') }),
        h('a', { className: css.address, href: cloudflareGuide, target: '_blank', rel: 'noreferrer' }, t('cloudflareGuide'))),
      config.tunnel.mode === 'token' && h('div', { className: css.fields }, field('tunnel', 'publicHostname', t('hostname')),
        secret(config.tunnel.tokenRef, t('tunnelToken'), true)),
      config.tunnel.mode === 'token' && h(RouteVerification, { key: route?.routeMarker ?? 'pending', tunnel: route, t }),
      (tunnel?.error || tunnel?.errorKey) && h('div', null, h('p', { role: 'alert' }, tunnel.errorKey ? t(tunnel.errorKey) : tunnel.error),
        h(Button, { disabled: locked, onClick: () => run(retry) }, t('retry')))),
    error && h('p', { className: css.error, role: 'alert' }, error))
}
export function Panel({ useConfig, useResource, save, credentials, retry, manage, t }) {
  const snapshot = useConfig(value => value)
  const status = useResource(address)
  if (!snapshot.value) return h('p', null, snapshot.status === 'loading' ? t('loading') : t('unavailable'))
  return h('div', null, status.failure && h('p', { className: css.error, role: 'alert' }, status.failure.message),
    h(Editor, { snapshot, runtime: status.value, save, credentials, retry, manage, t }))
}
