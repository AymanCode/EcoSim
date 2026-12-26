// A single way into both maps. Keep the choice across drawings, but resolve
// its subject from the displayed reading, never from the end of a run.
import { GONE, NOT_WORKING } from '../codes.js'
import { Cards } from './cards.js'
import { $, ICON, avg, clock, decisionsOf, el, go, grow, kOf, money, root, route, size, wk } from './core.js'
import { Hall } from './hall.js'
import { businesses, neighbors } from './browse.js'
import { alive, dig, dock, giant, labels, openFrom, q, sel, sells, shows } from './kit.js'
import { isYours } from './readings.js'
import { T } from './towns.js'
import './explore.css'

const typical = (id, t) => money(avg(id, 'pay', t)) + ' typical weekly pay'
const subjects = { resident: 'Resident', shop: 'Business', rules: 'Town hall', pay: 'Pay' }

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

function stops(id, last) {
  const town = T(id)
  const t = Math.floor(clock.t)
  const k = kOf(id, t)
  const options = []
  // Start with someone still here. The street map makes room for a selected
  // person even outside its sample. Keep to the displayed crowd in 3D.
  const limit = size || town.hh.length
  const here = (person) => person.i < limit && person.J[k] !== GONE
  const h = last && town.hh[last.i] === last && here(last) ? last : town.hh.find(here)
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
    title: 'Explore pay',
    result: typical(id, t),
    open: () => Cards.pay(id),
  })
  return options
}

export function explore(choice) {
  const mode = root.classList.contains('rush') ? 'street' : 'island'
  const residents = choice[mode] ??= new WeakMap()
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
  let places, current, ids, business
  function controls(noun, disable = false) {
    if (prev.getAttribute('aria-label') !== 'Previous ' + noun) {
      prev.setAttribute('aria-label', 'Previous ' + noun)
      next.setAttribute('aria-label', 'Next ' + noun)
    }
    if (prev.disabled !== disable) prev.disabled = next.disabled = disable
  }

  function view() {
    places = route.v === 'places'
    bar.hidden = !places && route.v !== 'place'
    if (bar.hidden) return
    if (places) ids = shows(route)
    if (!places && choice.id !== route.a) {
      choice.id = route.a
      choice.stop = 'resident'
    }
    business = null
    bar.setAttribute('aria-label', places ? 'Explore towns' : 'Explore ' + T(route.a).name)
    controls(places ? 'town' : 'stop')
  }

  function preview(left, right) {
    if (before.textContent !== left) before.textContent = left
    if (after.textContent !== right) after.textContent = right
  }
  function feature(item) {
    current = item
    if (title.textContent !== item.title) title.textContent = item.title
    if (result.textContent !== item.result) result.textContent = item.result
  }

  function browse(direction) {
    const id = route.a
    const k = kOf(id, clock.t)
    const list = businesses(id, k)
    controls('business', list.length < 2)
    if (action.disabled !== !list.length) action.disabled = !list.length
    if (!list.length) {
      business = null
      preview('', '')
      return feature({ title: 'No businesses open', result: 'Try another week' })
    }
    if (sel?.id === id && sel.f && sells(sel.f)) business = sel.f
    if (!business) business = giant(id, k) ?? list[0]
    const options = neighbors(list, business, 'id')
    if (direction || options.index < 0) business = direction < 0 ? options.prev : options.next
    const { index, prev, next } = neighbors(list, business, 'id')
    const f = business
    preview(prev.n, next.n)
    feature({
      title: 'Visit ' + f.n,
      result: `${index + 1} of ${list.length} \u00b7 ${money(f.rv[k - f.from_] * grow(id))} in sales`,
      open: () => dig({ id, f }),
    })
  }

  // Called by the same week/reading invalidation as the other dock text.
  function update(direction = 0) {
    if (bar.hidden) return
    const town = !places && T(route.a)
    if (town && sel?.id === route.a && sel.h) residents.set(town, sel.h)
    if (!places && q === 'biz') return browse(direction)
    controls(places ? 'town' : 'stop')
    if (action.disabled) action.disabled = false
    const list = places ? ids : stops(route.a, residents.get(town))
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
    const label = (option) => places ? T(option).name : subjects[option.key]
    preview(label(at(-1)), label(at(1)))
    feature(places ? enter(item) : item)
  }

  prev.onclick = () => update(-1)
  next.onclick = () => update(1)
  bar.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    e.preventDefault()
    update(e.key === 'ArrowLeft' ? -1 : 1)
  }
  action.onclick = () => places ? current.open() : openFrom(action, current.open)
  return {
    view,
    update,
    get business() {
      return business
    },
  }
}
