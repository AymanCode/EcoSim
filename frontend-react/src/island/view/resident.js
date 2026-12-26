import { GONE, LOOKING, NOT_WORKING, UNABLE, tickOfStep } from '../codes.js'
import { RULES, valueOf } from '../setup/levers.js'
import { money, when } from './core.js'

const benefit = RULES.find(rule => rule.id === 'benefit_level')

export function joblessRule(town, job, t) {
  if (job !== LOOKING && job !== UNABLE) return ''
  const policy = town.pt ? town.pt.findLast(([week]) => week <= t + 1)?.[1] : town.pol
  if (!benefit.steps.includes(policy?.benefit_level)) return ''
  return 'Jobless pay rule · ' + valueOf(benefit, policy)
}

// The roster is fixed at setup, but row order need not agree across towns.
export function matchedResident(town, h, other) {
  if (!town.matchedRun || other?.matchedRun !== town.matchedRun || town === other) return
  const ids = town.folk.ids, theirs = other.folk.ids
  const id = ids[h.i]
  if (id == null || ids.indexOf(id) !== ids.lastIndexOf(id)) return
  const i = theirs.indexOf(id)
  if (i < 0 || i !== theirs.lastIndexOf(id)) return
  return other.hh[i]
}

export function comparison(town, h, k) {
  if (!town || !h || h.P !== town.folk || k > town.k || h.J[k] === GONE) return ''
  const job = h.J[k] < NOT_WORKING ? money(h.pay[k]) + ' weekly pay' : 'no job'
  return `In ${town.name}, ${when(tickOfStep(k) - 1)} · ${money(h.c[k])} saved, ${job}`
}
