// Every town the view knows, recorded or live. All of them have the shape described in docs/ISLAND.md.
import { decide, forget } from './core.js'
import { Someone } from './everyone.js'
import { alive } from './kit.js'

const all = new Map(),
  heard = new Set()
export const T = (id) => all.get(id)
// The shops of each town by their number.
export const FID = {}

// Share of each trade's sales, averaged over three readings. Rent is left out: every town has one landlord.
function shares(t) {
  const sum = {},
    at = (f, k) => (alive(f, k) && f.rv[k - f.from_]) || 0
  for (const f of t.firms) for (let k = 0; k <= t.k; k++) (sum[f.k] ||= Array(t.steps).fill(0))[k] += at(f, k)
  for (const f of t.firms) {
    // the same array for as long as the town lives, so whoever holds on to it sees it grow
    f.sh ||= Array(t.steps).fill(0)
    for (let k = 0; k <= t.k; k++) {
      let a = 0,
        b = 0
      for (let i = Math.max(0, k - 1); i <= Math.min(t.k, k + 1); i++) {
        a += at(f, i)
        b += sum[f.k][i]
      }
      f.sh[k] = alive(f, k) && b ? a / b : 0
    }
  }
}
// What the view works out from a town: who is who, each shop's share, what its leader decided.
function dress(t) {
  t.folk.firms = t.firms
  t.folk.steps = t.steps
  t.folk.k = t.k
  t.folk.v = (t.folk.v || 0) + 1
  t.hh ||= Array.from(t.folk.ids, (_, i) => new Someone(t.folk, i))
  FID[t.id] = Object.fromEntries(t.firms.map((f) => [f.id, f]))
  shares(t)
  decide(t.id)
}
const tell = (what, id) => heard.forEach((fn) => fn(what, id))

export const towns = {
  // The id goes into the address, so it has no dash in it.
  add(town) {
    all.set(town.id, town)
    forget(town.id)
    dress(town)
    tell('add', town.id)
    return town
  },
  get: T,
  list: () => [...all.values()],
  // New weeks arrived in a town that is already here.
  grew(id) {
    const t = all.get(id)
    if (!t) return
    dress(t)
    tell('grew', id)
  },
  remove(id) {
    if (!all.delete(id)) return
    forget(id)
    delete FID[id]
    tell('remove', id)
  },
  // fn(what, id) hears about every add, grew and remove. Returns how to stop.
  on(fn) {
    heard.add(fn)
    return () => heard.delete(fn)
  },
}
