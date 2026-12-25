// Which shops and which readings matter for the week on screen, in a town that may still be growing. Plain sums, no drawing.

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
