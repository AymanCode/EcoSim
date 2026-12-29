import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

// Text that changes with the week, in a box as tall as the tallest text it can
// show at its current width, so nothing below it moves when the text changes
// (spec section 6). `texts` are every string the box may show; each is
// measured once per width with a hidden copy of the box (new candidates alone
// when `texts` grows), and all again when web fonts finish loading. The height
// is written to the box's style, not React state, so a measurement never
// re-renders the page. Pass a memoised `texts` array. When the box shows more
// than plain text, `markup(text)` gives the HTML it renders for a text (a
// memoised function), so the hidden copy wraps exactly as the box does.
export default function StableText({ as: Tag = 'p', className, texts, stable, markup, children }) {
  const boxRef = useRef(null)
  const heights = useRef(new Map())
  const minHeight = useRef('')
  // The latest measure, for the resize and font listeners registered once.
  const measureRef = useRef(null)

  const measure = useCallback(measuredWidth => {
    const box = boxRef.current
    if (!box || !box.parentNode) return
    const width = measuredWidth ?? box.getBoundingClientRect().width
    const widthKey = Math.round(width * 10) / 10
    const missing = []
    let tallest = 0
    for (const text of texts ?? []) {
      const key = `${widthKey}|${text}`
      const height = heights.current.get(key)
      if (height == null) missing.push([key, text])
      else if (height > tallest) tallest = height
    }
    if (missing.length) {
      // Append all uncached probes in one batch, then read all heights in one
      // layout pass instead of interleaving writes and reflows per candidate.
      const base = box.cloneNode(false)
      base.removeAttribute('data-stable')
      Object.assign(base.style, { position: 'absolute', visibility: 'hidden', left: '-10000px', top: '0', width: `${width}px`, minHeight: '0', height: 'auto' })
      const fragment = document.createDocumentFragment()
      const probes = new Array(missing.length)
      for (let i = 0; i < missing.length; i++) {
        const probe = i === 0 ? base : base.cloneNode(false)
        const text = missing[i][1]
        if (markup) probe.innerHTML = markup(text)
        else probe.textContent = text
        probes[i] = probe
        fragment.appendChild(probe)
      }
      box.parentNode.appendChild(fragment)
      for (let i = 0; i < missing.length; i++) {
        const height = probes[i].getBoundingClientRect().height
        heights.current.set(missing[i][0], height)
        if (height > tallest) tallest = height
      }
      for (let i = 0; i < probes.length; i++) probes[i].remove()
    }
    const nextHeight = tallest ? `${Math.ceil(tallest)}px` : ''
    if (minHeight.current !== nextHeight) {
      box.style.minHeight = nextHeight
      minHeight.current = nextHeight
    }
  }, [texts, markup])

  useLayoutEffect(() => {
    measureRef.current = measure
    measure()
  }, [measure])

  useEffect(() => {
    const box = boxRef.current
    if (!box || typeof ResizeObserver === 'undefined') return undefined
    let lastWidth = -1
    const observer = new ResizeObserver(() => {
      const width = box.getBoundingClientRect().width
      if (width !== lastWidth) { lastWidth = width; measureRef.current?.(width) }
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const fonts = document.fonts
    if (!fonts) return undefined
    let live = true
    const remeasure = () => {
      if (!live) return
      heights.current.clear()
      measureRef.current?.()
    }
    fonts.ready?.then(remeasure)
    fonts.addEventListener?.('loadingdone', remeasure)
    return () => {
      live = false
      fonts.removeEventListener?.('loadingdone', remeasure)
    }
  }, [])

  return <Tag ref={boxRef} className={className} data-stable={stable} data-reserve="">{children}</Tag>
}
