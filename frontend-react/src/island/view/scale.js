// The scales of the graphs and of the record of rules. Only arithmetic: nothing here draws or reads the clock.
import { PEOPLE_EVERY } from '../codes.js'

const YEAR = 52

// Where the years on a graph of a growing town end, in weeks. It only moves on when the line has reached it, to the next good length.
const ENDS = [26, YEAR, 2 * YEAR, 3 * YEAR, 4 * YEAR, 5 * YEAR, 7 * YEAR, 10 * YEAR]
// `least` is the shortest it may be: two weeks past the first week drawn.
export function endOf(live, last, over = false, least = 14) {
  const came = Math.floor(live) + 1
  if (over) return Math.max(came, least)
  return Math.max(least, Math.min(ENDS.find((e) => e >= came) ?? Math.ceil(came / (5 * YEAR)) * 5 * YEAR, last + 1))
}

// The height of a graph: a little over the highest point so far, in steps, so it does not breathe every week.
export const snug = (v) => (v > 0 ? 1.15 ** Math.ceil(Math.log(v) / Math.log(1.15) - 1e-9) : 1)
// The same for a town that is still growing, in fewer and rounder steps.
const ROUND = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
export function niceTop(v) {
  if (!(v > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(v) + 1e-9)
  return ROUND.find((r) => r * p >= v * (1 - 1e-9)) * p
}

// Reading a list at a fraction of a reading. What has not arrived counts as the newest that has.
export function readAt(s, f) {
  let i = Math.min(Math.floor(f), s.length - 1)
  if (i < 0) return 0
  const a = s[i],
    b = s[i + 1]
  if (Number.isFinite(a)) return Number.isFinite(b) ? a + (b - a) * (f - i) : a
  while (i > 0 && !Number.isFinite(s[i])) i--
  return Number.isFinite(s[i]) ? s[i] : 0
}
// The newest reading, at or before b, that a list really has.
export function lastOf(s, b) {
  let i = Math.min(b, s.length - 1)
  while (i >= 0 && !Number.isFinite(s[i])) i--
  return i
}
export const weekOf = (k) => k * PEOPLE_EVERY - 1

// The record of rules: one block for each decision, from the week it was made to the next one.
// Half a year is three rows high. A block is never lower than that, or than the rules it names.
export const ROW = 31,
  SPAN = 26,
  LEAST = 3,
  RATE = (ROW * LEAST) / SPAN
export function road(list, live) {
  let y = 0
  return list.map((d, i) => {
    const next = list[i + 1],
      weeks = Math.max(0, (next ? next.t : live) - d.t),
      rows = Math.max(LEAST, Math.ceil((35 + 29 * (d.lines || 0)) / ROW - 1e-9), Math.ceil((weeks / SPAN) * LEAST - 1e-9)),
      h = rows * ROW,
      // a finished block is filled from top to bottom, the newest one fills up as its weeks go by
      rate = next && weeks ? h / weeks : RATE,
      b = { t: d.t, weeks, rows, h, y, rate, done: !!next }
    y += h
    return b
  })
}
export function roadY(blocks, t) {
  let b = blocks[0]
  for (const z of blocks) if (z.t <= t) b = z
  return b.y + Math.min(b.h, Math.max(0, t - b.t) * b.rate)
}
export function roadWeek(blocks, y) {
  let b = blocks[0]
  for (const z of blocks) if (z.y <= y) b = z
  return b.t + Math.min(b.weeks, Math.max(0, y - b.y) / b.rate)
}
