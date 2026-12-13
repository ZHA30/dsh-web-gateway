import { createElement as h, useEffect, useId, useRef, useState } from 'react'
import { Input, Menu, Switch, writeClipboard, IconCheckOutlineRegular, IconCloseOutlineRegular, IconCopyOutlineRegular, IconEyeOutlineRegular, IconEyeOffOutlineRegular, IconChevronUpOutlineRegular, IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

export function Address({ address, qr, t }) {
  const popup = useRef(null)
  const copyTimer = useRef(null)
  const [copyMessage, setCopyMessage] = useState('')
  const label = t('qrCode')
  useEffect(() => () => { if (copyTimer.current !== null) clearTimeout(copyTimer.current) }, [])
  async function copy() {
    const copied = await writeClipboard(address)
    setCopyMessage(t(copied ? 'copied' : 'copyFailed'))
    if (copyTimer.current !== null) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => { copyTimer.current = null; setCopyMessage('') }, 1000)
  }
  function toggle(event) {
    const panel = popup.current
    if (panel.matches(':popover-open')) { panel.hidePopover(); return }
    const rect = event.currentTarget.getBoundingClientRect()
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 216))}px`
    panel.style.top = `${rect.bottom + 208 <= window.innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - 208)}px`
    panel.showPopover()
  }
  return h('span', { className: 'dsh-wa-address-row' },
    h('a', { className: 'dsh-wa-address', href: address, target: '_blank', rel: 'noreferrer', title: address },
      h('span', null, address)),
    h('button', { type: 'button', className: 'dsh-wa-qr-button', title: copyMessage || t('copyAddress'), 'aria-label': copyMessage || t('copyAddress'), onClick: copy },
      h(copyMessage ? copyMessage === t('copied') ? IconCheckOutlineRegular : IconCloseOutlineRegular : IconCopyOutlineRegular, { size: 16, 'aria-hidden': true })),
    qr && h('button', { type: 'button', className: 'dsh-wa-qr-button', title: label, 'aria-label': label, onClick: toggle },
      h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3, y: 3, width: 5, height: 5, rx: 1 }), h('rect', { x: 16, y: 3, width: 5, height: 5, rx: 1 }), h('rect', { x: 3, y: 16, width: 5, height: 5, rx: 1 }),
        h('path', { d: 'M21 16h-3a2 2 0 0 0-2 2v3 M21 21v.01 M12 7v3a2 2 0 0 1-2 2H7 M3 12h.01 M12 3h.01 M12 16v.01 M16 12h1 M21 12v.01 M12 21v-1' }))),
    qr && h('span', { ref: popup, popover: 'auto', className: 'dsh-wa-qr-popover' }, h('img', { src: qr, alt: label })))
}
export function Caption({ title, description, indicator }) {
  return h('span', { className: 'dsh-wa-caption' }, h('span', null, title, indicator), h('small', null, description))
}
export function Field({ label, description, value, commit, type = 'text', placeholder, disabled, t }) {
  const [draft, setDraft] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [revealed, setRevealed] = useState(false)
  async function finish(input) {
    if (draft === null || pending || disabled || !input?.reportValidity()) return
    if (draft === String(value)) { setDraft(null); return }
    await write(type === 'number' ? Number(draft) : draft)
  }
  async function write(next) {
    setPending(true)
    try {
      await commit(next)
      setDraft(null)
      setError('')
    } catch (e) { setError(e.message) }
    finally { setPending(false) }
  }
  const numeric = type === 'number'
  const current = Number(draft ?? value)
  const input = h(numeric ? 'input' : Input, { type: type === 'password' && revealed && draft ? 'text' : type, placeholder, 'aria-label': label, value: draft ?? value, disabled: disabled || pending,
      required: type !== 'password', min: type === 'number' ? 1 : undefined, max: type === 'number' ? 65535 : undefined,
      autoComplete: type === 'password' ? 'new-password' : 'off',
      onChange: e => { setDraft(e.target.value); setError(''); setRevealed(false) }, onBlur: type === 'password' ? undefined : event => finish(event.currentTarget),
      onKeyDown: e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() } })
  const control = type === 'password'
    ? h('div', { className: 'dsh-wa-secret', onBlur: event => {
        const field = event.currentTarget
        if (!field.contains(event.relatedTarget)) void finish(field.querySelector('input'))
      } }, input,
        draft && h('button', { type: 'button', className: 'dsh-wa-secret-toggle', title: t(revealed ? 'hideSecret' : 'revealSecret'),
          'aria-label': t(revealed ? 'hideSecret' : 'revealSecret'), 'aria-pressed': revealed, disabled: disabled || pending || !draft,
          onClick: () => setRevealed(!revealed) }, h(revealed ? IconEyeOffOutlineRegular : IconEyeOutlineRegular, { size: 16, 'aria-hidden': true })))
    : input
  return h(numeric || type === 'password' ? 'div' : 'label', { className: 'dsh-wa-field' }, h(Caption, { title: label, description }),
    numeric ? h('div', { className: 'dsh-wa-stepper' }, input,
      h('span', { className: 'dsh-wa-arrows' }, [1, -1].map(step => {
        const next = current + step
        const name = label + (step > 0 ? ' +1' : ' −1')
        return h('button', { key: step, type: 'button', title: name, 'aria-label': name,
          disabled: disabled || pending || !Number.isInteger(next) || next < 1 || next > 65535,
          onMouseDown: e => e.preventDefault(), onClick: () => write(next) },
          h(step > 0 ? IconChevronUpOutlineRegular : IconChevronDownOutlineRegular, { size: 9 }))
      }))) : control,
    error && h('span', { role: 'alert' }, error))
}
export function Section({ title, description, enabled, toggle, disabled, indicator, children }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return h('section', null,
    h('div', { className: 'dsh-wa-heading' }, h(Caption, { title, description, indicator }),
      h(Switch, { label: title, checked: enabled, disabled, onChange: toggle }),
      h('button', { type: 'button', className: 'dsh-wa-disclosure', 'aria-expanded': open, 'aria-controls': id,
        'aria-label': title, title, onClick: () => setOpen(open => !open) }, h(IconChevronDownOutlineRegular, { size: 12 }))),
    h('div', { id, hidden: !open }, open && children))
}
export function Choice({ title, description, value, choices, disabled, change }) {
  const [open, setOpen] = useState(false)
  const items = choices.map(([id, label]) => ({ id, label }))
  return h('div', { className: 'dsh-wa-heading' }, h(Caption, { title, description }),
    h(Menu, { open, portal: true, align: 'end', items, selectedId: value,
      onClose: () => setOpen(false), onSelect: id => { setOpen(false); change(id) },
      anchor: h('button', { type: 'button', className: 'dsh-wa-selector', disabled,
        'aria-label': title, 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => setOpen(open => !open) },
        items.find(item => item.id === value)?.label, h(IconChevronDownOutlineRegular)) }))
}
