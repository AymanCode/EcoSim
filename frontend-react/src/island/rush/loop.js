import { clock, root } from '../view/core.js'
import { on, onClose, frame, watchSize } from '../view/lease.js'
import { cv, dock, sheet, sel } from '../view/kit.js'
import { Graph } from '../view/graph.js'
import { player } from '../view/player.js'
import { towns } from '../view/towns.js'

// Request frames only while needed. Use elapsed time rather than assuming
// a display frequency, so a software renderer still keeps the weekly pace.
export function schedule(draw, moving) {
  let queued = false,
    last = null,
    due = 0
  // Setup keeps input blocked until the new map has drawn its first frame.
  const hidden = () => document.hidden || (root.parentElement?.inert && !player.onDraw)
  function wake() {
    if (queued || hidden()) return
    queued = true
    frame(tick)
  }
  function tick(now) {
    queued = false
    if (hidden()) {
      last = null
      return
    }
    if (now + 1 < due) return wake()
    const dt = last == null ? 0 : Math.min(0.15, (now - last) / 1000)
    last = now
    due = Math.max(now, due) + 50
    clock.step(dt)
    draw(dt, now)
    clock.dirty = false
    if (clock.on || moving() || (sel && Graph.busy())) wake()
    else last = null
  }
  function visibility() {
    last = null
    wake()
  }
  const cover = new MutationObserver(visibility)
  cover.observe(root.parentElement, { attributeFilter: ['inert'] })
  onClose(() => cover.disconnect())
  on(document, 'visibilitychange', visibility)
  on(window, 'pageshow', visibility)
  on(window, 'resize', wake)
  on(window, 'hashchange', wake)
  on(window, 'keydown', wake)
  for (const type of ['click', 'pointerdown', 'pointerup', 'input', 'scroll']) on(root, type, wake, true)
  on(
    root,
    'pointermove',
    (e) => {
      if (e.buttons && e.target !== cv) wake()
    },
    true,
  )
  watchSize(sheet, wake)
  watchSize(dock, wake)
  onClose(
    towns.on((what, id) => {
      if (what === 'grew' && clock.ids.includes(id)) wake()
    }),
  )
  wake()
  return wake
}
