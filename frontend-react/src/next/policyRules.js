// The lever group rules of backend/policy_vectors.py `policy_group_errors`,
// ported check for check and in the same order, so the Set up screen and the
// Town hall can stop a vector the server would refuse. Pure: no React.
import { COPY, DEFAULT_POLICY, LEVER_OPTIONS, leverName } from './catalog.js'
import { BANS } from './government/profile.js'

export const defaultFoodCreditBudget = households => 2.5 * Math.min(households, Math.max(1, Math.floor(households / 5)))

export function resolveStartingRules(vector, households) {
  return {
    ...DEFAULT_POLICY, food_credit_weekly_budget: defaultFoodCreditBudget(households),
    food_price_ceiling: null, public_grocer: null, ...vector,
  }
}

const validMoney = (value, minimum = 0) => typeof value === 'number' && Number.isFinite(value) &&
  value >= minimum && value <= 1e9 && Math.abs(value - Math.round(value * 100) / 100) < 1e-9

export function startingRuleProblems(vector, households, profile) {
  const rules = resolveStartingRules(vector, households)
  const errors = Object.values(policyProblems(rules))
  for (const [key, options] of Object.entries(LEVER_OPTIONS)) {
    const value = rules[key]
    const valid = Array.isArray(options) ? options.includes(value) :
      typeof value === 'number' && Number.isFinite(value) && value >= options.min && value <= options.max
    if (!valid) errors.push(`Check the starting rule for ${leverName(key)}.`)
  }
  if ((rules.sector_subsidy_target !== 'none') && rules.sector_subsidy_level === 0) errors.push('Set a positive subsidy or remove its target.')
  if ((rules.price_stabilization_target === 'none') !== (rules.price_stabilization_level === 'off')) errors.push('Set both the price stabilization target and level, or turn both off.')
  if (!validMoney(rules.food_credit_weekly_budget, rules.food_credit_policy === 'on' ? 0.01 : 0)) errors.push('Enter a valid weekly grocery budget. An active benefit needs a positive amount.')
  if (rules.food_price_ceiling !== null && !validMoney(rules.food_price_ceiling, 0.01)) errors.push('Enter a positive food price ceiling in cents, or lift the ceiling.')
  const grocer = rules.public_grocer
  if (grocer !== null && (!grocer || Object.keys(grocer).length !== 3 || !Number.isInteger(grocer.weekly_units) ||
    grocer.weekly_units < 1 || grocer.weekly_units > 1e6 || !validMoney(grocer.unit_price, 0.01) || !validMoney(grocer.weekly_budget, 0.01))) {
    errors.push('Enter a positive public grocer target, price and budget, or repeal the expansion.')
  }
  const active = {
    food_price_ceiling: rules.food_price_ceiling !== null, public_grocer: grocer !== null,
    bailout: rules.bailout_policy !== 'off' || rules.bailout_target !== 'none' || rules.bailout_budget > 0,
    higher_wage_tax: rules.wage_tax_rate > 0.15, public_works: rules.public_works === 'on',
    food_credit: rules.food_credit_policy !== 'off' || rules.food_credit_weekly_budget !== 0,
    sector_subsidy: rules.sector_subsidy_level > 0 || rules.sector_subsidy_target !== 'none',
    price_stabilization: rules.price_stabilization_level !== 'off' || rules.price_stabilization_target !== 'none',
    rent_stabilization: rules.rent_stabilization_level !== 'off', surplus_distribution: rules.surplus_distribution === 'on',
  }
  for (const ban of profile?.forbidden ?? []) {
    if (active[ban]) errors.push(ban === 'food_credit' ? 'The grocery benefit ban requires the benefit off and its weekly budget set to $0.' : `Starting rules conflict with this ban: ${BANS[ban]}.`)
  }
  return errors
}

// The sectors one-sector bailouts can name.
const BAILOUT_SECTORS = LEVER_OPTIONS.bailout_target.filter(target => target !== 'none')

// Each problem group and the levers it ties together; the editor shows a
// problem under the section that holds these levers.
export const PROBLEM_LEVERS = {
  sector_subsidy: ['sector_subsidy_target', 'sector_subsidy_level'],
  bailout: ['bailout_policy', 'bailout_target', 'bailout_budget'],
}

// Python's dict.get(key, default).
const get = (vector, lever, fallback) => (Object.hasOwn(vector, lever) ? vector[lever] : fallback)

// The backend coerces the integer levers to numbers before these checks
// (validate_lever_value), so "0" is falsy there as 0 is.
const truthy = value => {
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value) !== 0
  return Boolean(value)
}

// { [group]: newcomer text } for every group rule the vector breaks, in checking order.
export function policyProblems(vector) {
  const levers = vector ?? {}
  const problems = {}
  if (truthy(get(levers, 'sector_subsidy_level', 0)) && get(levers, 'sector_subsidy_target', 'none') === 'none') {
    problems.sector_subsidy = COPY.levers.rules.sector_subsidy
  }
  // Off lends nothing, one sector names its sector, any business names none;
  // the sector rule comes first, then the budget.
  const bailoutPolicy = get(levers, 'bailout_policy', 'off')
  const bailoutTarget = get(levers, 'bailout_target', 'none')
  const bailoutBudget = truthy(get(levers, 'bailout_budget', 0))
  if (bailoutPolicy === 'off') {
    if (bailoutTarget !== 'none' || bailoutBudget) problems.bailout = COPY.levers.rules.bailout_off
  } else if (bailoutPolicy === 'sector') {
    if (!BAILOUT_SECTORS.includes(bailoutTarget)) problems.bailout = COPY.levers.rules.bailout_target
    else if (!bailoutBudget) problems.bailout = COPY.levers.rules.bailout_budget
  } else if (bailoutPolicy === 'all') {
    if (bailoutTarget !== 'none') problems.bailout = COPY.levers.rules.bailout_all
    else if (!bailoutBudget) problems.bailout = COPY.levers.rules.bailout_budget
  }
  return problems
}
