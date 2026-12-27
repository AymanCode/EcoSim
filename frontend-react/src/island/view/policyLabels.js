import { DEFAULT_POLICY } from '../../next/catalog.js'
import { ruleChanges } from '../setup/levers.js'
import { avg, decisionsOf, esc, P, stepOf } from './core.js'
import { giant, healthCounts } from './kit.js'
import { T } from './towns.js'

const shortNames = {
  'Tax on paychecks': 'Pay tax',
  'Tax on shop profits': 'Profit tax',
  'Tax on shop upgrades': 'Upgrade tax',
  'Tax on land': 'Land tax',
  'Food money for the poor': 'Food aid',
  'Sharing spare money': 'Spare money',
  'Discount at shops': 'Discount',
  'Town hall hires people': 'Town jobs',
}

// Recorded descriptions identify the scenario. A player's latest actual edit
// replaces the starting description only once its effective week is in view.
export function policyLabel(id, t) {
  const { rule } = P(id)
  const town = T(id)
  if (town.recorded) return rule
  const latest = decisionsOf(id).findLast((d) => d.t <= t && !d.kept)
  if (!latest) {
    if (rule.length <= 30) return rule
    const own = ruleChanges(DEFAULT_POLICY, town.pt[0][1], town.n)
    return own.map(({ name }) => shortNames[name] ?? name).join(', ') || rule
  }
  const { noun, val } = latest.list[0]
  return `${shortNames[noun] ?? noun} ${val.replace(' a week', '/week').replace(' a year', '/year')}`
}

function score(id, q, t) {
  if (q === 'mood') return Math.round(avg(id, 'mood', t))
  if (q === 'health') {
    const { unable, poorly, here } = healthCounts(id, t)
    return here ? Math.round((unable + poorly) * 100 / here) : null
  }
  const k = stepOf(t)
  const share = giant(id, k)?.sh[k]
  return Number.isFinite(share) ? Math.round(share * 100) : null
}

export function comparisonStat(key, id, q, t) {
  const value = score(id, q, t)
  if (key === 'n') {
    if (value == null) return ''
    return q === 'health' || q === 'mood' ? value : `$${value}`
  }
  if (q === 'health') return value == null ? 'No residents' : 'of 100 in poor health'
  if (q === 'mood') return 'mood, of 100'
  return value == null ? 'No top shop' : 'of $100 to one shop'
}

export function comparisonText(a, b, q, t) {
  const left = score(a, q, t)
  const right = score(b, q, t)
  if (left == null || right == null) {
    const subject = q === 'health' ? 'residents' : 'top shop'
    if (left == null && right == null) return `Neither town has ${q === 'health' ? 'residents' : 'a top shop'} this week`
    return `No ${subject} in ${esc(P(left == null ? a : b).name)} this week`
  }
  if (left === right) {
    if (q === 'health') return `${left} of 100 in poor health in both towns`
    if (q === 'mood') return `Mood is ${left} out of 100 in both towns`
    return `The top shop’s share is ${left}% in both towns`
  }
  const delta = Math.abs(left - right)
  const name = esc(P(left > right ? a : b).name)
  if (q === 'health') return `<b>${delta}</b>more of 100 in poor health in ${name}`
  if (q === 'mood') return `<b>${delta}</b>${delta === 1 ? 'point' : 'points'} higher on mood in ${name}`
  return `<b>$${delta}</b>more of every $100 goes to one shop in ${name}`
}
