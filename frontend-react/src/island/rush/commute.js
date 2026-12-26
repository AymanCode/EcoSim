import { GONE, NOT_WORKING } from '../codes.js'
import { alive, hp, rnd, sells, SNOW, warm } from '../view/kit.js'
import { snowOf } from '../view/planet.js'
import { along } from './streets.js'

// Use the same four weeks, temperature scale and snow line as the island.
// Only the backdrop is rounded to bands, to keep it cheap to repaint.
export function weather(id, t) {
  const mood = warm(id, t)
  const cold = snowOf(mood)
  const snow = cold >= SNOW ? Math.max(0.5, Math.round(cold * 8) / 8) : 0
  const warmth = Math.round(mood * 10) / 10
  return { warmth, snow }
}

// Keep an address while a shop trades. Replay just the intervening
// readings when seeking forward. Rewind from zero so back and forward
// always give the same address, also for shops that reopened.
export function district(town, plan) {
  const lots = new Map(),
    trips = new Map()
  let previous = -1
  return function reading(k, selected) {
    if (k < previous) {
      lots.clear()
      previous = -1
    }
    for (let j = previous + 1; j <= k; j++) {
      for (const f of lots.keys()) if (!alive(f, j)) lots.delete(f)
      const held = new Set(lots.values())
      let slot = 0
      for (const f of town.firms) {
        if (!alive(f, j) || lots.has(f)) continue
        while (held.has(plan.lots[slot])) slot++
        if (slot >= plan.lots.length) break
        lots.set(f, plan.lots[slot++])
      }
    }
    previous = k
    // A selected employee outside the sample takes a spot in it. The
    // simulation has no addresses, birth places or travel modes.
    const n = Math.min(town.hh.length, plan.homes.length)
    const residents = Array.from({ length: n }, (_, i) => town.hh[Math.floor((i * town.hh.length) / n)])
    if (n && selected && !residents.includes(selected)) residents[n - 1] = selected
    const people = []
    residents.forEach((h, i) => {
      if (h.J[k] === GONE || h.noHome(k)) return
      const home = plan.homes[i],
        firm = h.J[k] < NOT_WORKING ? town.firms[h.J[k]] : null,
        lot = lots.get(firm)
      let trip = trips.get(i)
      if (!trip || trip.h !== h || trip.lot !== lot || trip.firm !== firm) {
        const way = lot ? plan.route(home, lot, 1.4 + rnd(i) * 0.8) : null
        const mode = way && way.L > 340 && rnd(i + 22) > 0.46 ? 2 : way && way.L > 170 && rnd(i + 22) > 0.32 ? 1 : 0
        trip = { home, h, lot, firm, way, mode, delay: rnd(i * 3.7) * 0.17 }
        trips.set(i, trip)
      }
      people.push({ ...trip, poor: hp(h, k) < 2 })
    })
    const shops = Array.from(lots, ([f, lot]) => {
      const share = sells(f) ? Math.sqrt(f.sh[k] || 0) : 0
      return { f, lot, a: sells(f) ? { r: 13 + 22 * share, h: 6 + 7 * share } : { r: 26, h: 10 } }
    })
    return { people, shops, open: town.firms.filter((f) => alive(f, k)).length }
  }
}

// Illustration within one reading. The clock never fabricates economic
// events. Both legs use the same pavement, right up to the doorstep.
export function commute(trip, day) {
  const { way, mode, delay } = trip
  const time = day - delay
  if (!way || time < 0) return { at: 'home' }
  const returning = time >= 0.45
  const progress = (time - (returning ? 0.45 : 0)) / (0.22 + Math.min(0.13, way.L / 3600))
  if (progress >= 1) return { at: returning ? 'home' : 'work' }
  const d = way.L * (returning ? 1 - progress : progress)
  const [x, y, g] = along(way, d)
  return { x, y, g: g + (returning ? Math.PI : 0), mode, d, way, at: returning ? 'returning' : 'outbound' }
}
