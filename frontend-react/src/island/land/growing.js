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

// Below 100, enlarging people and houses further can leave no plots between the streets.
export const personSize = n => 0.43 * (Math.max(100, n) / 100) ** -0.345
// How big a small house is with this many people, in map units.
export const houseFor = n => personSize(n) / 0.44 / 0.2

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
export function landAt(banks, t, last, plot) {
  const { k, k1, u } = between(t, last)
  const out = new Map()
  for (const { patch, shops } of banks) {
    const on = shops.filter(s => s.share[k] > 0 || s.share[k1] > 0)
    const S = on.map(s => [s.x, s.y, s.w[k] + (s.w[k1] - s.w[k]) * u])
    const all = Geo.area(patch)
    on.forEach((s, i) => {
      const P = Geo.cell(patch, S, i)
      out.set(s, P.length > 2 ? Geo.area(P) / all : 0)
      if (P.length > 2) plot?.(s, P)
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
export function stepTo(from, to, clock, at, priorSeat) {
  const most = MOST * Math.max(1, Math.abs(clock - from) / TRAIL)
  const was = at(from)
  let d = to - from
  let drift = 0
  const measure = priorSeat && ((shop, plot) => {
    const seat = priorSeat(shop)
    if (!seat) return
    const [x, y] = Geo.nearest(straight(plot), ...seat)
    drift = Math.max(drift, Math.hypot(x - seat[0], y - seat[1]))
  })
  for (let i = 0; i <= 6; i++) {
    drift = 0
    const jump = biggest(was, at(from + d, measure))
    // A sliver can travel far even though its area barely changes. Leave room for
    // the shop to keep a foothold in the new plot, even when it cannot fit there at full size.
    const slide = drift / (2 * STRIDE)
    if (slide <= 1 && (jump <= most || Math.abs(d) <= CREEP || i === 6)) return from + d
    const limit = Math.max(jump / most, slide)
    d = Math.sign(d) * Math.max(slide > 1 ? 0 : CREEP, Math.abs(d) * Math.min(0.9, 0.95 / limit))
  }
  return from
}

// Where the front shop may stand on its land, and how big it is drawn (1 is full size). `m` is the size of a house.
// On tight land the shop gets smaller first and then the free ground round it, so there is always a spot and nothing
// jumps when the land gets a little tighter. It stops a bit short of the biggest that fits: that one has a single spot,
// which can be far away a moment later.
const SPARE = 0.9
const SMALLEST = 0.2

// Where the shore bends inwards, a wall along each piece of it would rule out most of the land behind it. This gives the
// land with one straight line across such a bend instead, as far in as the bend goes. Other land stays as it is.
export function straight(P) {
  const n = P.length
  let turn = 0
  for (let i = 0; i < n; i++) turn += P[i][0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * P[i][1]
  const way = Math.sign(turn)
  // how far point c lies to the inside of the line from a to b
  const inward = (a, b, c) => way * ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1)
  let out = P.map((_, i) => i)
  for (let again = true; again && out.length > 3;) {
    const kept = out.filter((p, i) => inward(P[out.at(i - 1)], P[out[(i + 1) % out.length]], P[p]) < 1e-9)
    again = kept.length < out.length
    if (again) out = kept
  }
  if (out.length === n || out.length < 3) return P
  let Q = out.map(i => P[i])
  out.forEach((i, e) => {
    const j = out[(e + 1) % out.length], a = P[i], b = P[j]
    let bend = 0
    for (let v = (i + 1) % n; v !== j; v = (v + 1) % n) bend = Math.max(bend, inward(a, b, P[v]))
    if (bend < 1e-9) return
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -way * (b[1] - a[1]) / l, ny = way * (b[0] - a[0]) / l
    Q = Geo.cut(Q, -nx, -ny, -(a[0] * nx + a[1] * ny + bend))
  })
  return Q.length > 2 ? Q : P
}
const seatsAt = (P, m, q) => {
  const k = Math.max(q, SMALLEST), e = Math.min(1, q / SMALLEST)
  return Geo.seats(P, (0.62 * m * k + 1.05) * e, (1.27 * m * k + 1.05) * e, (0.4 * m * k + 1.15) * e)
}
export function roomFor(land, m) {
  const P = straight(land)
  const seats = q => seatsAt(P, m, q)
  if (seats(1 / SPARE).length) return { fit: 1, spots: seats(1) }
  let lo = 0, hi = 1 / SPARE
  for (let i = 0; i < 14; i++) {
    const q = (lo + hi) / 2
    if (seats(q).length) lo = q
    else hi = q
  }
  return { fit: Math.max(SMALLEST, lo * SPARE), spots: seats(lo * SPARE) }
}

// How far a shop may walk in one picture, in map units, and how much its size may change.
export const STRIDE = 0.35
const SWELL = 0.04
// Where the shop stands in this picture, and how big it is drawn. It wants to be at `to`, or as near as its land allows.
// On land that is running out that spot can move faster than any building should, or turn up at the other end. So from
// where it stood, `was` ({ at, fit }), the shop walks there, as big as it can be on the way: a smaller shop has more
// room, and all the room of a bigger one is part of it, so the way there is always open. Without `was` it is put there
// at once.
export function standNear(land, m, to, was) {
  const P = straight(land)
  const { fit, spots } = roomFor(P, m)
  const goal = Geo.nearest(spots, to[0], to[1])
  if (!was) return { at: goal, fit }
  const [x, y] = was.at
  const gap = Math.hypot(goal[0] - x, goal[1] - y)
  const most = Math.min(fit, was.fit + SWELL)
  if (gap <= STRIDE && most >= was.fit - SWELL) return { at: goal, fit: most }
  // the room at this size, if it starts within `reach` of the shop
  const near = (q, reach) => {
    const room = seatsAt(P, m, q)
    if (!room.length) return null
    const c = Geo.nearest(room, x, y)
    return Math.hypot(c[0] - x, c[1] - y) <= reach ? room : null
  }
  let size = most, room = near(most, STRIDE)
  if (!room) {
    // a longer step is better than a shop that shrinks all at once
    size = Math.min(most, was.fit - SWELL)
    room = size > SMALLEST ? near(size, 2 * STRIDE) : null
  }
  if (!room) {
    let lo = 0, hi = most
    for (let i = 0; i < 12; i++) {
      const q = (lo + hi) / 2, r = near(q, 2 * STRIDE)
      if (r) { lo = q; room = r }
      else hi = q
    }
    size = lo
  }
  const part = Math.min(1, STRIDE / (gap || 1))
  const next = [x + (goal[0] - x) * part, y + (goal[1] - y) * part]
  return { at: Geo.nearest(room || P, next[0], next[1]), fit: Math.max(SMALLEST, size) }
}
