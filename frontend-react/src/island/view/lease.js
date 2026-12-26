// Everything the open view keeps running: listeners, frames, timers, observers. Closing the view ends all of it at once.
export let lease = null

export function openLease() {
  const stop = new AbortController(),
    ends = [],
    timers = new Set(),
    frames = new Set()
  lease = { signal: stop.signal, stop, ends, timers, frames }
  return lease
}
export function closeLease(l) {
  if (l.signal.aborted) return
  l.stop.abort()
  l.timers.forEach(clearTimeout)
  l.frames.forEach(cancelAnimationFrame)
  for (const fn of l.ends.reverse()) fn()
}

export const onClose = (fn) => lease.ends.push(fn)
export const on = (target, type, fn, o) =>
  target.addEventListener(type, fn, { ...(typeof o === 'boolean' ? { capture: o } : o), signal: lease.signal })
export const later = (fn, ms) => {
  const { timers, signal } = lease
  if (signal.aborted) return 0
  const id = setTimeout(() => {
    timers.delete(id)
    fn()
  }, ms)
  timers.add(id)
  return id
}
export const frame = (fn) => {
  const { frames, signal, onError } = lease
  if (signal.aborted) return 0
  const id = requestAnimationFrame((t) => {
    frames.delete(id)
    try {
      fn(t)
    } catch (error) {
      if (!onError) throw error
      onError(error)
    }
  })
  frames.add(id)
  return id
}
export const watchSize = (node, fn) => {
  const o = new ResizeObserver(fn)
  o.observe(node)
  onClose(() => o.disconnect())
}
