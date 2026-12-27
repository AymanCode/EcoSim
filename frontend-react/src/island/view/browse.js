import { GONE } from '../codes.js'
import { $, ICON, clock, el, folkOf, kOf } from './core.js'
import { alive, sells, sheet } from './kit.js'
import { T } from './towns.js'

// The same firms own fields and market stalls. Their order does not depend
// on today's sales, which ones have land, or which have finished moving.
export const businesses = (id, k) =>
  T(id).firms.filter((f) => sells(f) && alive(f, k)).sort((a, b) => a.id - b.id)

// A closed business or someone who left can still have a history on screen.
// Both arrows start from that gap, even if there is only one place left.
export function neighbors(list, current, key) {
  const index = list.indexOf(current)
  const after = index < 0 ? list.findIndex((item) => item[key] > current[key]) : index + 1
  const next = after < 0 ? 0 : after
  return {
    index,
    prev: list.at((index < 0 ? next : index) - 1),
    next: list[next] ?? list[0],
  }
}

const previous = '.browse:not([hidden]) button:first-child'
const following = '.browse:not([hidden]) button:last-child'

function focusControl(selector) {
  const control = $(selector, sheet) ?? $('.shead .x', sheet)
  control.focus({ preventScroll: true })
}

// A shop opening or closing rebuilds the whole card. Keep the same control
// when it survives, without pulling focus away from the map or time slider.
export function rememberCardFocus() {
  if (!sheet.contains(document.activeElement)) return
  const held = [previous, following, '.pl', '.shead .b', '.his'].find((s) => $(s, sheet) === document.activeElement)
  return () => focusControl(held ?? '.shead .x')
}

// Rebuild with the card, including when its business opens or closes.
export function browseCard({ id, h, f }, switchTo) {
  const noun = h ? 'resident' : 'business'
  const bar = el('div', 'browse', `
    <button aria-label="Previous ${noun}">${ICON.back}Previous</button>
    <span aria-live="polite"></span>
    <button aria-label="Next ${noun}">Next${ICON.back}</button>`)
  const [prev, count, next] = bar.children
  const heading = $('.shead', sheet)
  heading.after(bar)
  let week, choices
  function update() {
    const k = kOf(id, clock.t)
    if (k === week) return
    week = k
    const list = h ? folkOf(id).filter((p) => p.J[k] !== GONE) : businesses(id, k)
    choices = neighbors(list, h || f, h ? 'i' : 'id')
    const n = list.length
    const hide = n === 0 || (n === 1 && choices.index === 0)
    if (hide && bar.contains(document.activeElement)) focusControl('.shead .x')
    bar.hidden = hide
    count.textContent = choices.index < 0
      ? n + (h ? ' here' : ' open')
      : (choices.index + 1).toLocaleString('en-US') + ' of ' + n.toLocaleString('en-US')
    count.setAttribute('aria-label', (h?.name ?? f.n) + ', ' + count.textContent)
  }
  function move(direction) {
    update()
    const item = choices[direction]
    if (!item || bar.hidden) return
    switchTo(h ? { id, h: item } : { id, f: item })
    sheet.scrollTop = 0
    focusControl(direction === 'prev' ? previous : following)
  }
  prev.onclick = () => move('prev')
  next.onclick = () => move('next')
  bar.onkeydown = heading.onkeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    move(event.key === 'ArrowLeft' ? 'prev' : 'next')
  }
  update()
  return update
}
