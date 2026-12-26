// Every town the view knows, recorded or live. All of them have the shape described in docs/ISLAND.md.
import { decide, forget } from './core.js'
import { Someone } from './everyone.js'
import { alive } from './kit.js'

const all = new Map(),
  heard = new Set()
export const T = (id) => all.get(id)
// The shops of each town by their number.
export const FID = {}

// Share of each trade's sales, averaged over the readings next to it that are in. Rent is left out: every town has one landlord.
function shares(t) {
  const sum = {},
    at = (f, k) => (alive(f, k) && f.rv[k - f.from_]) || 0
  for (const f of t.firms) for (let k = 0; k <= t.k; k++) (sum[f.k] ||= Array(t.k + 1).fill(0))[k] += at(f, k)
  for (const f of t.firms) {
    // the same array for as long as the town lives, so whoever holds on to it sees it grow
    f.sh ||= []
    while (f.sh.length < t.steps) f.sh.push(0)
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
// Someone holds pieces of the arrays, and adding a year replaces those. The same people get the new ones, so an open card keeps its person.
function meet(t) {
  const { folk } = t
  if (!t.hh?.length) t.hh = Array.from(folk.ids, (_, i) => new Someone(folk, i))
  else if (
    t.hh[0] instanceof Someone &&
    (t.hh[0].P !== folk || t.hh[0].J.buffer !== folk.J.buffer || t.hh[0].J.length !== t.steps)
  )
    t.hh.forEach((h, i) => Object.assign(h, new Someone(folk, i), { _v: 0 }))
}
const turns = new WeakMap() // how often each town has grown
// What the view works out from a town: who is who, each shop's share, what its leader decided.
function dress(t) {
  t.folk.firms = t.firms
  t.folk.steps = t.steps
  t.folk.k = t.k
  turns.set(t, (turns.get(t) || 0) + 1)
  t.folk.v = turns.get(t)
  meet(t)
  FID[t.id] = Object.fromEntries(t.firms.map((f) => [f.id, f]))
  shares(t)
  decide(t.id)
}
const tell = (what, id) => heard.forEach((fn) => fn(what, id))

export const towns = {
  // The id goes into the address: letters, numbers, _ and - only.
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
