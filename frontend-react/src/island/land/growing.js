// Which shops and which readings matter for the week on screen, in a town that may still be growing. Plain sums, no drawing.

import { createMarket } from '../view/market.js'
import { Geo } from './geo.js'

// Readings that a closed shop stays boarded up before it is cleared away: about four months.
export const BOARDED = 4

// The two readings a week lies between, and how far along. Never past `last`, the newest there is.
// Reading 0 is week 1 and reading 1 is week 4, so the first stretch is three weeks and the others four.
export function between(t, last) {
  const f = Math.min(Math.max(0, last), Math.max(0, t < 3 ? t / 3 : (t + 1) / 4))
  const k = Math.max(0, Math.min(last - 1, Math.floor(f)))
  return { f, k, k1: Math.max(k, Math.min(last, k + 1)), u: f - k }
}

const openAt = (f, k) => k >= f.from_ && k - f.from_ < f.z.length && f.z[k - f.from_] !== 'x'

// Closed at reading k, and not for long.
export function boarded(f, k) {
  if (k <= f.from_ || openAt(f, k)) return false
  for (let j = k - 1; j >= Math.max(f.from_, k - BOARDED); j--) if (openAt(f, j)) return true
  return false
}

// The shops to draw between readings k and k1: those with land at either end, those boarded up, and those still coming down.
export const castOf = (all, k, k1) =>
  all.filter(s => s.share[k] > 0 || s.share[k1] > 0 || s.bays.size > 0 || boarded(s.f, k) || boarded(s.f, k1))

// Readings to plant for: the ones the week lies between, one back, and one further if it is there.
export const windowAt = (f, last) => {
  const k = Math.floor(f)
  return [Math.max(0, k - 1), Math.min(Math.max(0, last), k + 2)]
}

// The first number that nobody on screen goes by.
export function freeSlot(held, most, used) {
  for (let i = 0; i < most; i++) if (!held[i] || !used(held[i])) return i
  throw new Error(`More than ${most} shops on one island`)
}

// How big a small house is with this many people, in map units.
export const houseFor = n => (0.43 * (n / 100) ** -0.345) / 0.44 / 0.2

// The ground the shops share. A big town has more shops than plots, so it keeps a strip of each bank free for the
// market from its first day: four rows of stalls, or two in a middling town. Fences then never have to make way for it.
export function landBanks(form, n) {
  const banks = Geo.banks(form)
  const rows = n >= 5000 ? 4 : n >= 2000 ? 2 : 0
  if (!rows) return banks
  for (const bank of Object.keys(banks)) {
    const { size, gate } = createMarket({ bank, style: form, house: houseFor(n) })
    const front = gate.y + Geo.SLOPE * gate.x + 1.5 + 0.1 * size
    const line = front - (rows === 4 ? 4.6 : 2.2) * size
    banks[bank] = Geo.cut(banks[bank], Geo.SLOPE, 1, line - 1.5)
  }
  return banks
}
// Where a bank ends, counted from the river: the line the ground picture needs.
export const edgeOf = patch => Math.max(...patch.map(([x, y]) => y + Geo.SLOPE * x + 1.5))

// How much of its bank each shop has in a week, 0 to 1: the same land the borders draw. `banks` holds the ground and
// its shops, `[{ patch, shops }]`, and a shop has its place `x, y`, its land `share` and its pull `w` per reading.
export function landAt(banks, t, last) {
  const { k, k1, u } = between(t, last)
  const out = new Map()
  for (const { patch, shops } of banks) {
    const on = shops.filter(s => s.share[k] > 0 || s.share[k1] > 0)
    const S = on.map(s => [s.x, s.y, s.w[k] + (s.w[k1] - s.w[k]) * u])
    const all = Geo.area(patch)
    on.forEach((s, i) => {
      const P = Geo.cell(patch, S, i)
      out.set(s, P.length > 2 ? Geo.area(P) / all : 0)
    })
  }
  return out
}

// The most of its bank that a shop may gain or lose in one picture.
export const MOST = 0.004
// Weeks the land may trail the clock before it is let go faster, and the least it moves, so it always gets there.
const TRAIL = 6
const CREEP = 0.004

const biggest = (a, b) => {
  let most = 0
  for (const [s, v] of a) most = Math.max(most, Math.abs(v - (b.get(s) || 0)))
  for (const [s, v] of b) if (!a.has(s)) most = Math.max(most, v)
  return most
}

// The week to draw next on the way from one week to another. A shop that closes or doubles can hand over a fifth of
// the bank in a week, and one slow picture would show that as a jump. So the land takes the busy part in smaller steps
// and catches up after it. `clock` is the week it is really in, `at` gives the land for a week.
export function stepTo(from, to, clock, at) {
  const most = MOST * Math.max(1, Math.abs(clock - from) / TRAIL)
  const was = at(from)
  let d = to - from
  for (let i = 0; i < 6 && Math.abs(d) > CREEP; i++) {
    const jump = biggest(was, at(from + d))
    if (jump <= most) break
    d = Math.sign(d) * Math.max(CREEP, Math.abs(d) * Math.min(0.9, (0.95 * most) / jump))
  }
  return from + d
}

// Where the front shop may stand on its land, and how big it is drawn (1 is full size). `m` is the size of a house.
// On tight land the shop gets smaller first and then the free ground round it, so there is always a spot and nothing
// jumps when the land gets a little tighter. It stops a bit short of the biggest that fits: that one has a single spot,
// which can be far away a moment later.
const SPARE = 0.9
const SMALLEST = 0.2
export function roomFor(P, m) {
  const seats = q => {
    const k = Math.max(q, SMALLEST), e = Math.min(1, q / SMALLEST)
    return Geo.seats(P, (0.62 * m * k + 1.05) * e, (1.27 * m * k + 1.05) * e, (0.4 * m * k + 1.15) * e)
  }
  if (seats(1 / SPARE).length) return { fit: 1, spots: seats(1) }
  let lo = 0, hi = 1 / SPARE
  for (let i = 0; i < 14; i++) {
    const q = (lo + hi) / 2
    if (seats(q).length) lo = q
    else hi = q
  }
  return { fit: Math.max(SMALLEST, lo * SPARE), spots: seats(lo * SPARE) }
}
