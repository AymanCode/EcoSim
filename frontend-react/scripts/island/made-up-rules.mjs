// The rules a town hall can set, checked the way the real server checks them
// (backend/policy_schema.py, backend/policy_vectors.py), and the register that
// keeps the towns of one experiment alike (backend/experiments.py).
// Pure: runs in Node, in Vitest and in a browser.

export const TAX_LIMITS = { wage_tax_rate: [0, 0.5], profit_tax_rate: [0, 0.5], investment_tax_rate: [0, 0.3], land_tax: [0, 5] }

const SPENDING = ['none', 'low', 'medium', 'high']
const CAPS = ['off', 'monitor', 'soft', 'strict']
export const ORDERED_LEVERS = {
  benefit_level: ['low', 'neutral', 'high', 'crisis'],
  minimum_wage_policy: ['low', 'neutral', 'high'],
  sector_subsidy_level: [0, 10, 25, 50],
  infrastructure_spending: SPENDING,
  technology_spending: SPENDING,
  social_spending: SPENDING,
  price_stabilization_level: CAPS,
  rent_stabilization_level: CAPS,
  bailout_policy: ['off', 'sector', 'all'],
  bailout_budget: [0, 5000, 10000, 25000, 50000],
}

const SECTOR_TARGETS = ['food', 'healthcare', 'housing', 'none', 'services']
export const ENUM_LEVERS = {
  food_credit_policy: ['off', 'on'],
  public_works: ['off', 'on'],
  surplus_distribution: ['off', 'on'],
  sector_subsidy_target: SECTOR_TARGETS,
  price_stabilization_target: ['food', 'healthcare', 'none', 'services'],
  bailout_target: SECTOR_TARGETS,
}

const GROUPS = { sector_subsidy: ['sector_subsidy_target', 'sector_subsidy_level'], bailout: ['bailout_policy', 'bailout_target', 'bailout_budget'] }

// What the server reports in `applied_policy` when SETUP changes nothing, in its order.
export const DEFAULT_RULES = {
  wage_tax_rate: 0.15, profit_tax_rate: 0.2, investment_tax_rate: 0.1, land_tax: 0.04, benefit_level: 'neutral', public_works: 'off',
  surplus_distribution: 'off', food_credit_policy: 'off', food_credit_weekly_budget: 0, minimum_wage_policy: 'neutral',
  sector_subsidy_target: 'none', sector_subsidy_level: 0, infrastructure_spending: 'none', technology_spending: 'none',
  social_spending: 'medium', price_stabilization_target: 'none', price_stabilization_level: 'off', rent_stabilization_level: 'off',
  bailout_policy: 'off', bailout_target: 'none', bailout_budget: 0,
}

const FLOAT_LEVERS = new Set([...Object.keys(TAX_LIMITS), 'food_credit_weekly_budget'])

// The older camelCase names CONFIG still takes.
const ALIASES = {
  wageTax: 'wage_tax_rate', profitTax: 'profit_tax_rate', investmentTax: 'investment_tax_rate',
  ...Object.fromEntries([...Object.keys(ORDERED_LEVERS), ...Object.keys(ENUM_LEVERS), 'food_credit_weekly_budget']
    .map(lever => [lever.replace(/_(.)/g, (_, letter) => letter.toUpperCase()), lever])),
}

// Values as Python prints them, because the server's messages carry them.
export function pythonRepr(value) {
  if (typeof value === 'string') return `'${value}'`
  if (Array.isArray(value)) return `[${value.map(pythonRepr).join(', ')}]`
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (value == null) return 'None'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

const floatText = value => (Number.isInteger(value) ? `${value}.0` : String(value))
// `lever=value`, the text of a policy_changed event.
export const ruleText = (lever, value) => `${lever}=${FLOAT_LEVERS.has(lever) ? floatText(value) : value}`

const numeric = value => (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN)

// The value the server would store, or an Error with its message.
export function checkLever(lever, value) {
  if (lever === 'food_credit_weekly_budget') {
    const cents = typeof value === 'number' ? Math.round(value * 100) / 100 : NaN
    if (!Number.isFinite(cents) || cents < 0 || Math.abs(cents - value) > 1e-9) {
      throw new Error('food_credit_weekly_budget must be a nonnegative finite number in whole cents')
    }
    return cents
  }
  if (Object.hasOwn(TAX_LIMITS, lever)) {
    const [low, high] = TAX_LIMITS[lever].map(floatText)
    const rate = Math.round(numeric(value) * 1e4) / 1e4
    if (Number.isNaN(rate)) throw new Error(`${lever} must be a number between ${low} and ${high}, got ${pythonRepr(value)}`)
    if (!(rate >= Number(low) && rate <= Number(high))) throw new Error(`${lever} must be between ${low} and ${high}, got ${floatText(rate)}`)
    return rate
  }
  if (Object.hasOwn(ORDERED_LEVERS, lever)) {
    const allowed = ORDERED_LEVERS[lever]
    const wanted = typeof allowed[0] === 'number' ? Math.trunc(numeric(value)) : value
    if (!allowed.includes(wanted)) throw new Error(`${lever} must be one of ${pythonRepr(allowed)}, got ${pythonRepr(value)}`)
    return wanted
  }
  if (Object.hasOwn(ENUM_LEVERS, lever)) {
    if (!ENUM_LEVERS[lever].includes(value)) throw new Error(`${lever} must be one of ${pythonRepr(ENUM_LEVERS[lever])}, got ${pythonRepr(value)}`)
    return value
  }
  throw new Error(`unknown lever ${pythonRepr(lever)}`)
}

// { group: message } for every rule about levers that belong together.
export function groupErrors(rules) {
  const errors = {}
  if (rules.sector_subsidy_level && (rules.sector_subsidy_target ?? 'none') === 'none') {
    errors.sector_subsidy = "sector_subsidy_level above 0 needs a sector_subsidy_target other than 'none'"
  }
  const { bailout_policy: policy = 'off', bailout_target: target = 'none', bailout_budget: budget = 0 } = rules
  if (policy === 'off') {
    if (target !== 'none') errors.bailout = "bailout_policy 'off' lends nothing, so bailout_target must be 'none'"
    else if (budget) errors.bailout = "bailout_policy 'off' lends nothing, so bailout_budget must be 0"
  } else if (policy === 'sector') {
    if (target === 'none') errors.bailout = "bailout_policy 'sector' needs a bailout_target of food, housing, services or healthcare"
    else if (!budget) errors.bailout = "bailout_policy 'sector' needs a bailout_budget above 0"
  } else if (target !== 'none') errors.bailout = "bailout_policy 'all' covers every sector, so bailout_target must be 'none'"
  else if (!budget) errors.bailout = "bailout_policy 'all' needs a bailout_budget above 0"
  return errors
}

// SETUP's `initial_policy`: one bad value refuses the whole thing.
export function checkRules(rules) {
  const checked = Object.fromEntries(Object.entries(rules ?? {}).map(([lever, value]) => [lever, checkLever(lever, value)]))
  const [first] = Object.values(groupErrors(checked))
  if (first) throw new Error(first)
  return checked
}

// CONFIG: a bad value refuses only its own lever, a broken group rule only that group's.
// Names that are not levers are dropped without a word, as the server does.
export function sortChanges(current, config, { lean = true } = {}) {
  const requested = {}
  for (const [name, value] of Object.entries(config ?? {})) {
    const lever = ALIASES[name] ?? name
    if (Object.hasOwn(DEFAULT_RULES, lever)) requested[lever] = lever === 'public_works' && typeof value === 'boolean' && lever !== name ? (value ? 'on' : 'off') : value
  }
  const applied = {}
  const rejected = {}
  for (const [lever, value] of Object.entries(requested)) {
    try {
      applied[lever] = checkLever(lever, value)
    } catch (error) {
      rejected[lever] = error.message
    }
  }
  if (lean) {
    for (const [group, message] of Object.entries(groupErrors({ ...current, ...applied }))) {
      for (const lever of GROUPS[group]) {
        if (!Object.hasOwn(applied, lever)) continue
        rejected[lever] = message
        delete applied[lever]
      }
    }
  }
  return { requested, applied, rejected }
}

// Which sessions are towns of one experiment, and the 10,000 households they share.
export class ExperimentRegister {
  constructor(budget = 10000) {
    this.budget = budget
    this.experiments = new Map()
    this.sessions = new Map()
  }

  cap(count) {
    return Math.floor(this.budget / count)
  }

  reserve({ id, label, count, households, session, owner, world }) {
    if (households > this.cap(count)) throw new Error(`${households} households exceeds the per-arm cap of ${this.cap(count)} for ${count} arms`)
    this.release(session)
    const experiment = this.experiments.get(id) ?? { count, owner, world, arms: new Map() }
    if (experiment.count !== count) throw new Error(`experiment ${id} was created with arm count ${experiment.count}, not ${count}`)
    if (experiment.owner !== owner) throw new Error(`experiment ${id} belongs to another owner`)
    if (experiment.world !== world) throw new Error(`experiment ${id} uses a different world (seed, firms, payment rules)`)
    if (experiment.arms.has(label)) throw new Error(`arm label '${label}' is already taken in experiment ${id}`)
    if (experiment.arms.size >= count) throw new Error(`experiment ${id} is full (${count} arms)`)
    experiment.arms.set(label, households)
    this.experiments.set(id, experiment)
    this.sessions.set(session, { id, label })
  }

  release(session) {
    const held = this.sessions.get(session)
    if (!held) return
    this.sessions.delete(session)
    const { arms } = this.experiments.get(held.id)
    arms.delete(held.label)
    if (!arms.size) this.experiments.delete(held.id)
  }
}
