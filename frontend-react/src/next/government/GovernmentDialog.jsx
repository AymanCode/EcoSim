import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

const reduceMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export default function GovernmentDialog({ label, onClose, children }) {
  const dialog = useRef(null)
  const [leaving, setLeaving] = useState(false)
  useLayoutEffect(() => {
    const node = dialog.current
    const before = document.activeElement
    if (typeof node.showModal === 'function') node.showModal()
    else node.setAttribute('open', '')
    node.querySelector('[data-initial-focus]')?.focus({ preventScroll: true })
    return () => {
      if (typeof node.close === 'function' && node.open) node.close()
      else node.removeAttribute('open')
      before?.focus?.({ preventScroll: true })
    }
  }, [])
  const closed = useEffectEvent(onClose)
  useEffect(() => {
    if (!leaving) return undefined
    const node = dialog.current
    const finish = event => {
      if (event.target === node && event.animationName === 'nx-gov-out') closed()
    }
    node.addEventListener('animationend', finish)
    // Fallback when animations are disabled while a sheet is closing.
    const timer = setTimeout(closed, 350)
    return () => {
      clearTimeout(timer)
      node.removeEventListener('animationend', finish)
    }
  }, [leaving])
  const close = () => {
    if (reduceMotion()) onClose()
    else setLeaving(true)
  }
  const handleKey = event => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      event.preventDefault()
      close()
    }
    if (event.key !== 'Tab') return
    const controls = [...event.currentTarget.querySelectorAll('button, input, select, textarea, summary, a[href]')]
      .filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length && !node.closest('[inert]'))
    const first = controls[0]
    const last = controls.at(-1)
    const active = document.activeElement
    if (event.shiftKey ? active === first : active === last) {
      event.preventDefault()
      const target = event.shiftKey ? last : first
      target?.focus()
    }
  }
  return (
    <dialog className={`nx-government nx-gov-dialog${leaving ? ' is-leaving' : ''}`} ref={dialog}
      aria-label={label} aria-modal="true" onKeyDown={handleKey} onCancel={event => { event.preventDefault(); close() }}>
      <div className="nx-gov-dialog-content" inert={leaving}>{children(close)}</div>
    </dialog>
  )
}
