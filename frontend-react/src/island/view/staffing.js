import { LOOKING, stepOf, tickOfStep, worksAt } from '../codes.js'

// Missing readings and closures are not observations of a staff of zero.
export function staffChange(firm, k) {
  if (!firm?.st || !firm.z) return null
  const j = k - firm.from_
  if (j < 1 || !firm.z[j - 1] || !firm.z[j] || firm.z[j - 1] === 'x' || firm.z[j] === 'x') return null
  const before = firm.st[j - 1], after = firm.st[j]
  if (!Number.isFinite(before) || !Number.isFinite(after) || before < 0 || after < 0) return null
  return { firm, from: tickOfStep(k - 1), to: tickOfStep(k), before, after }
}

function largestLoss(town, k, employers, through = k) {
  if (!town.firms?.length || !(town.n > 0)) return null
  const minimum = Math.max(2, Math.ceil(town.n / 100))
  const ids = new Map()
  for (const f of town.firms) if (f?.id != null) ids.set(f.id, (ids.get(f.id) ?? 0) + 1)
  let best = null
  let largest = minimum
  for (const [i, firm] of town.firms.entries()) {
    if (!firm?.n || ids.get(firm.id) !== 1) continue
    if (employers && !employers.has(i)) continue
    const current = through - firm.from_
    if (!firm.z?.[current] || !Number.isFinite(firm.st?.[current])) continue
    const change = staffChange(firm, k)
    if (!change) continue
    const loss = change.before - change.after
    if (loss < largest || (best && loss === largest && firm.id >= best.firm.id)) continue
    best = change
    largest = loss
  }
  return best
}

// Like other News events, a change stays for eight weeks from the week it was observed.
export function newsLoss(town, t) {
  const week = Math.floor(Math.min(t, town.live)) + 1
  const through = stepOf(week - 1, town.k + 1)
  for (let k = through; k > 0 && tickOfStep(k) > week - 8; k--) {
    const loss = largestLoss(town, k, null, through)
    if (loss) return loss
  }
  return null
}

export function waitingLoss(town, t) {
  const k = stepOf(Math.min(t, town.live), town.k + 1)
  const J = town.folk?.J
  if (!J || !(k >= 1 && k < town.steps)) return null
  const employers = new Set()
  for (let q = k; q < J.length; q += town.steps) {
    if (J[q] === LOOKING && worksAt(J[q - 1]) >= 0) employers.add(J[q - 1])
  }
  return largestLoss(town, k, employers)
}
