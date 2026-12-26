// A single way into both maps. Keep the choice across drawings, but resolve
// its subject from the displayed reading, never from the end of a run.
import { GONE, NOT_WORKING } from '../codes.js'
import { $, ICON, SETTLED, avg, clock, decisionsOf, el, go, grow, kOf, money, route, size, wk } from './core.js'
import { Hall } from './hall.js'
import { alive, dig, dock, labels, openFrom, sells, sheet, shows } from './kit.js'
import { isYours } from './readings.js'
import { T } from './towns.js'
import './explore.css'

const typical = (id, t) => money(avg(id, 'pay', t)) + ' typical weekly pay'
const subjects = { resident: 'Resident', shop: 'Shop', rules: 'Town hall', pay: 'Pay' }

function enter(id) {
  const town = T(id)
  // Personal towns are parked at their own week while Places plays.
  const t = town.recorded ? clock.t : Math.min(town.live, clock.fronts.get(id) ?? town.live)
  return {
    title: 'Enter ' + town.name,
    result: town.recorded ? typical(id, t) : 'Week ' + (Math.floor(t) + 1) + ' · ' + money(avg(id, 'pay', t)) + ' typical pay',
    open: () => go(id),
  }
}

function stops(id) {
  const town = T(id)
  const t = Math.floor(clock.t)
  const k = kOf(id, t)
  const options = []
  // Start with someone still here. The street map makes room for a selected
  // person even outside its sample. Keep to the displayed crowd in 3D.
  const limit = size || town.hh.length
  const h = town.hh.find((person, i) => i < limit && town.folk.J[i * town.steps + k] !== GONE)
  if (h) {
    const pay = h.J[k] < NOT_WORKING ? h.pay[k] : 0
    options.push({
      key: 'resident', title: 'Meet ' + h.name, result: money(pay) + ' weekly pay',
      open: () => dig({ id, h }),
    })
  }
  // Follow the resident to work if their employer is a shop.
  const employer = h && town.firms[h.J[k]]
  const shop = (f) => sells(f) && alive(f, k)
  const f = employer && shop(employer) ? employer : town.firms.find((f) => !f.b && shop(f)) ?? town.firms.find(shop)
  if (f) options.push({
    key: 'shop', title: 'Visit ' + f.n,
    result: money(f.rv[k - f.from_] * grow(id)) + ' in sales',
    open: () => dig({ id, f }),
  })
  options.push({
    key: 'rules',
    title: !isYours(id) && decisionsOf(id).some((d) => d.t <= t) ? 'See decisions' : 'See rules',
    result: money(wk(id, 'hall', t) * grow(id)) + ' in town hall',
    open() {
      Hall.to('leader', 'now')
      dig({ id, hall: 1 })
    },
  }, {
    key: 'pay',
    title: !town.recorded && t < SETTLED ? 'See pay' : 'Compare pay',
    result: typical(id, t),
    open() {
      dig({ id, town: 1 })
      $('.tabs [data-v="pay"]', sheet).click()
    },
  })
  return options
}

export function explore(choice) {
  const bar = el('div', '', `
    <button>${ICON.back}<span>Previous<b></b></span></button>
    <button id="explore-action" aria-labelledby="explore-title" aria-describedby="explore-result">
      <strong id="explore-title" aria-live="polite"></strong>
      <span id="explore-result"></span>
    </button>
    <button><span>Next<b></b></span>${ICON.back}</button>`)
  bar.id = 'explore'
  bar.hidden = true
  bar.setAttribute('role', 'group')
  dock.prepend(bar)
  const [prev, action, next] = bar.children
  const [title, result] = action.children
  const before = $('b', prev), after = $('b', next)
  let places, current, ids

  function view() {
    places = route.v === 'places'
    bar.hidden = !places && route.v !== 'place'
    if (bar.hidden) return
    if (places) ids = shows(route)
    if (!places && choice.id !== route.a) {
      choice.id = route.a
      choice.stop = 'resident'
    }
    const noun = places ? 'town' : 'stop'
    bar.setAttribute('aria-label', places ? 'Explore towns' : 'Explore ' + T(route.a).name)
    prev.setAttribute('aria-label', 'Previous ' + noun)
    next.setAttribute('aria-label', 'Next ' + noun)
  }

  // Called by the same week/reading invalidation as the other dock text.
  function update(direction = 0) {
    if (bar.hidden) return
    const list = places ? ids : stops(route.a)
    const index = places ? list.indexOf(choice.id) : list.findIndex((stop) => stop.key === choice.stop)
    const at = (d) => list[(Math.max(0, index) + direction + d + list.length) % list.length]
    const item = at(0)
    if (places) {
      if (choice.id !== item) choice.stop = 'resident'
      choice.id = item
      if (labels.querySelector('[data-featured]')?.dataset.town !== item) {
        labels.querySelector('[data-featured]')?.removeAttribute('data-featured')
        labels.querySelector(`[data-town="${item}"]`)?.setAttribute('data-featured', '')
      }
    } else choice.stop = item.key
    const preview = (option) => places ? T(option).name : subjects[option.key]
    if (before.textContent !== preview(at(-1))) before.textContent = preview(at(-1))
    if (after.textContent !== preview(at(1))) after.textContent = preview(at(1))
    current = places ? enter(item) : item
    if (title.textContent !== current.title) title.textContent = current.title
    if (result.textContent !== current.result) result.textContent = current.result
  }

  prev.onclick = () => update(-1)
  next.onclick = () => update(1)
  bar.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    e.preventDefault()
    update(e.key === 'ArrowLeft' ? -1 : 1)
  }
  action.onclick = () => places ? current.open() : openFrom(action, current.open)
  return { view, update }
}
