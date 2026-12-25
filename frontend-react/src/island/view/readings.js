// What the cards read out of a town that may still be growing. Everything here stops at the newest reading, and
// goes straight to the town's arrays, so ten thousand people are counted without making anything for each of them.
import { GONE, NOT_WORKING, NO_HOME } from '../codes.js'
import { T } from './towns.js'

// Changes whenever readings arrive or a year is added.
export const version = (id) => {
  const t = T(id)
  return `${t.folk.v}|${t.k}|${t.steps}`
}

// One number per reading. The function it gives back returns the same list, brought up to date only when the town
// has grown. Readings still to come hold the newest value, so a line never dips to zero at its end.
export function series(id, fn) {
  let out = [],
    was = '',
    done = -1
  return () => {
    const now = version(id)
    if (now === was) return out
    was = now
    const { k, steps } = T(id)
    if (out.length !== steps) out = Array.from({ length: steps }, (_, i) => out[i])
    // the newest reading is made again: a share of sales settles once the one after it is in
    for (let i = Math.max(0, done); i <= k; i++) out[i] = fn(i)
    done = k
    out.fill(k < 0 ? 0 : out[k], k + 1)
    return out
  }
}

// People are asked about as ok(F, q): F is town.folk, q the place of one person's one reading in it.
export const worksIn = (F, q) => F.J[q] < NOT_WORKING
export const isGone = (F, q) => F.J[q] === GONE
export const hasNoHome = (F, q) => (F.X[q] & NO_HOME) !== 0
export const placeOf = (h, k) => h.i * h.P.steps + k

// Who fits, as positions in town.hh. `most` keeps to the first so many people.
export function who(id, k, ok, most = Infinity) {
  const F = T(id).folk,
    n = Math.min(most, F.ids.length),
    L = []
  for (let i = 0, q = k; i < n; i++, q += F.steps) if (ok(F, q)) L.push(i)
  return L
}
export function howMany(id, k, ok, most = Infinity) {
  const F = T(id).folk,
    n = Math.min(most, F.ids.length)
  let c = 0
  for (let i = 0, q = k; i < n; i++, q += F.steps) if (ok(F, q)) c++
  return c
}
// How many readings in a row it has been so, up to reading k.
export function lasted(h, k, ok) {
  const F = h.P,
    first = placeOf(h, 0)
  let q = first + k
  while (q > first && ok(F, q - 1)) q--
  return first + k - q
}
// The last reading a person was in town, at or before k. -1 if they never were.
export function lastHere(h, k) {
  while (k >= 0 && isGone(h.P, placeOf(h, k))) k--
  return k
}
// Everyone whose work changed the most so far, busiest first.
export function lively(id) {
  const { folk: F, k: end } = T(id),
    n = F.ids.length,
    score = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    const a = i * F.steps
    if (F.J[a + end] === GONE) continue
    score[i] = 1
    for (let k = 1; k <= end; k++) if (F.J[a + k] !== F.J[a + k - 1]) score[i]++
  }
  return Array.from({ length: n }, (_, i) => i)
    .filter((i) => score[i])
    .sort((a, b) => score[b] - score[a] || a - b)
}

// The savings of a town as ten people with $100 between them: the poorer half, the four after them, the richest one.
const GROUPS = [
    [0, 0.5],
    [0.5, 0.9],
    [0.9, 1],
  ],
  FACES = [[0.05, 0.15, 0.25, 0.35, 0.45], [0.55, 0.65, 0.75, 0.85], [0.95]],
  ROOM = 2 ** 20 // savings stay under 2 ** 32, so both fit in one number and sort together
export function savingsParts(id, k) {
  const t = T(id),
    F = t.folk,
    all = new Float64Array(F.ids.length)
  let n = 0
  for (let i = 0, q = k; i < F.ids.length; i++, q += F.steps)
    if (t.recorded || !isGone(F, q)) all[n++] = F.C[q] * ROOM + i
  const L = all.subarray(0, n).sort(),
    has = (j) => Math.floor(L[j] / ROOM),
    sum = (a, b) => {
      let s = 0
      for (let j = a; j < b; j++) s += has(j)
      return s
    },
    total = sum(0, n) || 1,
    cut = GROUPS.map(([a, b]) => [Math.round(n * a), Math.round(n * b)])
  return {
    s: cut.map(([a, b]) => (sum(a, b) / total) * 100),
    who: FACES.map((z) => (n ? z.map((q) => t.hh[L[Math.min(n - 1, Math.floor(n * q))] % ROOM]) : [])),
    each: cut.map(([a, b]) => sum(a, b) / Math.max(1, b - a)),
  }
}

// Whether an AI sets the rules here. A town without one that runs in the app is run by whoever started it.
export const hasLeader = (id) => {
  const { ai, recorded } = T(id)
  return recorded ? !!ai : !!ai?.some((d) => !d.mine)
}
export const isYours = (id) => !T(id).recorded && !hasLeader(id)
