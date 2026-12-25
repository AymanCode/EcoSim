// The town hall's rules as people see them: 14 rules over the 20 levers the server knows. Pure: no React.
// A rule has steps along one scale; `patchFor` turns a step into lever values the server accepts, always all
// the levers of that rule, so a rule set with two or three levers never ends up half set.
import { DEFAULT_POLICY, LEVER_OPTIONS } from '../../next/catalog.js'

const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9)
const get = (policy, lever) => policy?.[lever] ?? DEFAULT_POLICY[lever]

const percent = v => `${Number((v * 100).toFixed(1))}%`
const cash = v => `$${v.toLocaleString('en-US')}`
const weekly = v => (v ? `${cash(v)} a week` : 'None')
const space = v => (v ? `${v < 1 ? `${Number((v * 100).toFixed(1))}¢` : `$${Number.isInteger(v) ? v : v.toFixed(2)}`} a space` : 'None')

const RATE_STEP = 0.05
const rates = lever => {
  const { min, max } = LEVER_OPTIONS[lever]
  return Array.from({ length: Math.round((max - min) / RATE_STEP) + 1 }, (_, i) => Number((min + i * RATE_STEP).toFixed(2)))
}

// What each choice comes to, in dollars or percent.
const PAYS = {
  benefit_level: { low: 15, neutral: 30, high: 45, crisis: 60 },
  minimum_wage_policy: { low: 25, neutral: 36, high: 50 },
  infrastructure_spending: { none: 0, low: 500, medium: 1000, high: 2000 },
  technology_spending: { none: 0, low: 250, medium: 500, high: 1000 },
  social_spending: { none: 0, low: 250, medium: 750, high: 1500 },
}
const RENT_RISE = { off: 'No limit', monitor: 'Watched', soft: '5% a year', strict: '2% a year' }
const PRICE_RISE = { off: 'No limit', monitor: 'Watched', soft: '3% a week', strict: '1% a week' }

// The kinds of shop a rule can pick. `kind` is also the name of its drawing.
const SHOPS = {
  all: { id: 'all', kind: 'all', name: 'All' },
  food: { id: 'food', kind: 'food', name: 'Food' },
  services: { id: 'services', kind: 'services', name: 'Services' },
  housing: { id: 'housing', kind: 'housing', name: 'Homes' },
  healthcare: { id: 'healthcare', kind: 'healthcare', name: 'Doctors' },
}

// A tax takes any rate, so its scale starts at nothing and its drawing shows the real share.
const tax = (lever, kind, name, help) => ({
  id: lever, kind, name, help, levers: [lever], steps: rates(lever), zero: true,
  words: policy => percent(get(policy, lever)), level: policy => get(policy, lever),
})
const pick = (lever, kind, name, help, more = {}) => ({
  id: lever, kind, name, help, levers: [lever], steps: LEVER_OPTIONS[lever],
  words: policy => weekly(PAYS[lever][get(policy, lever)]), ...more,
})
const toggle = (lever, kind, name, help, [off, on]) => ({
  id: lever, kind, name, help, levers: [lever], steps: ['off', 'on'], zero: true, toggle: true,
  words: (policy, people) => {
    if (get(policy, lever) !== 'on') return off
    return typeof on === 'function' ? on(policy, people) : on
  },
})
// $2.50 for each of the poorest 1 in 5, or less when the money set aside does not reach that far.
const foodMoney = (policy, people) => {
  const pot = policy?.food_credit_weekly_budget, heads = Math.max(1, Math.floor(people / 5))
  return `$${(pot === undefined || !people ? 2.5 : Math.min(2.5, pot / heads)).toFixed(2)} a week`
}
// "monitor" only watches, so it is never offered. It still reads as Watched when it is in force.
const LIMITS = ['off', 'soft', 'strict']

export const GROUPS = [
  {
    id: 'takes', name: 'Takes', help: 'Money the town hall collects.',
    rules: [
      tax('wage_tax_rate', 'Tax on pay', 'Tax on paychecks', 'Comes out of every paycheck. Bigger paychecks give a bigger share.'),
      tax('profit_tax_rate', 'Tax on profits', 'Tax on shop profits', 'Comes out of what a shop has left after its costs. Small profits pay less.'),
      tax('investment_tax_rate', 'Tax on new ideas', 'Tax on shop upgrades', 'Paid when a shop spends money to make better goods.'),
      {
        id: 'land_tax', kind: 'Tax on land', name: 'Tax on land', levers: ['land_tax'], zero: true,
        help: 'Paid each week for the space a business uses. Doctors pay nothing.',
        steps: [0, 0.04, 0.1, 0.25, 0.5, 1], words: policy => space(get(policy, 'land_tax')),
      },
    ],
  },
  {
    id: 'gives', name: 'Gives', help: 'Money the town hall hands out.',
    rules: [
      pick('benefit_level', 'Weekly help', 'Jobless pay', 'Paid each week to people without a job.'),
      toggle('food_credit_policy', 'Grocery card', 'Food money for the poor', 'For each of the poorest 1 in 5, to spend on food.', ['None', foodMoney]),
      toggle('surplus_distribution', 'Spare money', 'Sharing spare money', 'When the town hall has over $50,000, about 50 families share some of the rest.', ['Kept', 'Shared']),
      {
        id: 'sector_subsidy', kind: 'Shop help', name: 'Discount at shops', levers: ['sector_subsidy_target', 'sector_subsidy_level'], zero: true,
        help: 'The town hall pays that part of the bill, up to a weekly limit.',
        steps: LEVER_OPTIONS.sector_subsidy_level,
        read: policy => (get(policy, 'sector_subsidy_target') === 'none' ? 0 : get(policy, 'sector_subsidy_level')),
        words: policy => {
          const off = get(policy, 'sector_subsidy_target') === 'none' ? 0 : get(policy, 'sector_subsidy_level')
          return off ? `${off}% off` : 'None'
        },
        // The simulator only takes the discount off at these two.
        who: ['food', 'services'],
        idle: 'Homes and doctors never get the discount, so this does nothing.',
        target: policy => get(policy, 'sector_subsidy_target'),
        write: (level, target) => ({ sector_subsidy_target: level ? target : 'none', sector_subsidy_level: level }),
      },
      {
        id: 'bailout', kind: 'Rescue fund', name: 'Shop loans', levers: ['bailout_policy', 'bailout_target', 'bailout_budget'], zero: true,
        help: 'For shops about to fail. They pay it back.',
        steps: LEVER_OPTIONS.bailout_budget,
        read: policy => (get(policy, 'bailout_policy') === 'off' ? 0 : get(policy, 'bailout_budget')),
        words: policy => {
          const pot = get(policy, 'bailout_policy') === 'off' ? 0 : get(policy, 'bailout_budget')
          return pot ? cash(pot) : 'None'
        },
        who: ['all', 'food', 'services', 'housing', 'healthcare'],
        target: policy => (get(policy, 'bailout_policy') === 'sector' ? get(policy, 'bailout_target') : 'all'),
        write: (budget, target) => {
          if (!budget) return { bailout_policy: 'off', bailout_target: 'none', bailout_budget: 0 }
          return target === 'all'
            ? { bailout_policy: 'all', bailout_target: 'none', bailout_budget: budget }
            : { bailout_policy: 'sector', bailout_target: target, bailout_budget: budget }
        },
      },
    ],
  },
  {
    id: 'limits', name: 'Limits', help: 'Lines that shops and landlords may not cross.',
    rules: [
      pick('minimum_wage_policy', 'Minimum wage', 'Minimum wage', 'The least a shop may pay someone for a week of work.'),
      {
        id: 'rent_stabilization_level', kind: 'Rent cap', name: 'Rent rises', levers: ['rent_stabilization_level'], zero: true,
        help: 'The most a landlord may add to the rent in a year.',
        steps: LIMITS, words: policy => RENT_RISE[get(policy, 'rent_stabilization_level')],
        watched: policy => get(policy, 'rent_stabilization_level') === 'monitor',
      },
      {
        id: 'price_stabilization', kind: 'Price cap', name: 'Price rises', levers: ['price_stabilization_target', 'price_stabilization_level'], zero: true,
        help: 'The most a shop may add to its price in a week.',
        steps: LIMITS,
        read: policy => (get(policy, 'price_stabilization_target') === 'none' ? 'off' : get(policy, 'price_stabilization_level')),
        words: policy => PRICE_RISE[get(policy, 'price_stabilization_target') === 'none' ? 'off' : get(policy, 'price_stabilization_level')],
        watched: policy => get(policy, 'price_stabilization_level') === 'monitor' && get(policy, 'price_stabilization_target') !== 'none',
        who: ['food', 'services', 'healthcare'],
        target: policy => get(policy, 'price_stabilization_target'),
        write: (level, target) => ({ price_stabilization_target: level === 'off' ? 'none' : target, price_stabilization_level: level }),
      },
    ],
  },
  {
    id: 'builds', name: 'Builds', help: 'Things the town hall pays for so everyone can use them.',
    rules: [
      toggle('public_works', 'Public jobs', 'Town hall hires people', 'The town hall gives people work itself, if it can afford to.', ['Not hiring', 'Hiring']),
      pick('infrastructure_spending', 'Roads and tools', 'Better roads', 'Everyone gets a little more done at work.', { zero: true }),
      pick('technology_spending', 'New technology', 'Better goods', 'Slowly makes everything in the shops better.', { zero: true }),
      pick('social_spending', 'Community life', 'Parks and events', 'Lifts everyone’s mood a little.', { zero: true }),
    ],
  },
]

export const RULES = GROUPS.flatMap(group => group.rules)

const raw = (rule, policy) => (rule.read ? rule.read(policy) : get(policy, rule.levers[0]))

// Where the rule stands on its scale. An amount between two steps gives a place between them.
export function stepOf(rule, policy) {
  const { steps } = rule, value = raw(rule, policy), exact = steps.findIndex(step => same(step, value))
  if (exact >= 0) return exact
  if (typeof value !== 'number') return 0
  const above = steps.findIndex(step => step > value)
  if (above < 0) return steps.length - 1
  return above === 0 ? 0 : above - 1 + (value - steps[above - 1]) / (steps[above] - steps[above - 1])
}

export const isWatched = (rule, policy) => Boolean(rule.watched?.(policy))

// 0 to 1 for the drawing.
export const levelOf = (rule, policy) => (rule.level ? rule.level(policy) : stepOf(rule, policy) / (rule.steps.length - 1))

// The lever values that put the rule on a step, keeping the shops it is for.
export function patchFor(rule, step, policy) {
  const value = rule.steps[Math.max(0, Math.min(rule.steps.length - 1, Math.round(step)))]
  if (!rule.write) return { [rule.levers[0]]: value }
  const target = rule.target(policy)
  return rule.write(value, rule.who.includes(target) ? target : rule.who[0])
}

// Which shops the rule is for, or null while it is off or has no such choice.
export const whoOf = (rule, policy) => (rule.who && stepOf(rule, policy) > 0 ? rule.target(policy) : null)

// The shops on offer. One that is in force but not on offer is listed too, so the choice never hides it.
export function whoOptions(rule, policy) {
  const now = whoOf(rule, policy), ids = rule.who ?? []
  return (now && !ids.includes(now) ? [...ids, now] : ids).map(id => SHOPS[id])
}

export const patchWho = (rule, who, policy) => rule.write(raw(rule, policy), who)

// One line on what the rule does, or on why it does nothing where it stands.
export function ruleHelp(rule, policy) {
  if (isWatched(rule, policy)) return 'The town hall only watches. Nothing is limited.'
  const who = whoOf(rule, policy)
  return rule.idle && who && !rule.who.includes(who) ? rule.idle : rule.help
}

// The value in words. `people` is the size of the town, for an amount shared out among some of them.
export const valueOf = (rule, policy, people) => rule.words(policy, people)

// { lever: value } for every lever of `to` that differs from `from`.
export function changesBetween(from, to) {
  return Object.fromEntries(Object.entries(to ?? {}).filter(([lever, value]) => !same(value, from?.[lever])))
}

// The rules that differ, in the order of the groups, with both values in words. `turned` is the kind of shop a
// rule newly goes to, when that is part of the change.
export function ruleChanges(from, to, people) {
  const moved = changesBetween(from, to)
  return RULES.filter(rule => rule.levers.some(lever => lever in moved)).map(rule => {
    const a = whoOf(rule, from), b = whoOf(rule, to), swapped = a && b && a !== b
    const before = valueOf(rule, from, people), after = valueOf(rule, to, people)
    return {
      id: rule.id, kind: rule.kind, name: rule.name,
      group: GROUPS.find(group => group.rules.includes(rule)).id,
      from: swapped && before === after ? SHOPS[a].name : before,
      to: swapped && before === after ? SHOPS[b].name : after,
      who: b,
      turned: b && a !== b ? SHOPS[b] : null,
    }
  })
}
