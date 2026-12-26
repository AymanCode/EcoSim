// What Start a town knows: the ideas on offer, names, sizes, and the plan it hands over.
// The plan is the one src/next/live/plan.js describes, with a name and a rule for each town.
import { DEFAULT_POLICY, TOWN_COLORS } from '../../next/catalog.js'
import { TOWN_LABELS, YEARS, householdCap, rollSeed } from '../../next/live/plan.js'
import { ruleChanges } from './levers.js'

export { YEARS }

// rule: the few words shown under the town's name. tag: what the town hall says on the island.
export const IDEAS = [
  { id: 'usual', label: 'Usual rules', rule: 'The usual rules', tag: '', changes: {} },
  { id: 'wage', label: 'Minimum wage $50', rule: 'High minimum wage', tag: 'Lowest pay $50 a week', changes: { minimum_wage_policy: 'high' } },
  { id: 'notax', label: 'No taxes', rule: 'No taxes', tag: 'Nobody pays tax', changes: { wage_tax_rate: 0, profit_tax_rate: 0, investment_tax_rate: 0, land_tax: 0 } },
  { id: 'net', label: 'Big safety net', rule: 'Big safety net', tag: 'Jobless pay $60 a week', changes: { benefit_level: 'crisis', food_credit_policy: 'on' } },
  { id: 'jobs', label: 'Town hall jobs', rule: 'Town hall hires people', tag: 'We are hiring', changes: { public_works: 'on' } },
  { id: 'limits', label: 'Price limits', rule: 'Limits on prices and rent', tag: 'Food and rent held down', changes: { price_stabilization_target: 'food', price_stabilization_level: 'strict', rent_stabilization_level: 'strict' } },
  { id: 'loans', label: 'Shop loans', rule: 'Loans for failing shops', tag: '$25,000 for shop loans', changes: { bailout_policy: 'all', bailout_target: 'none', bailout_budget: 25000 } },
  { id: 'own', label: 'Custom policy', rule: '', tag: '', changes: {} },
]
export const ideaOf = id => IDEAS.find(idea => idea.id === id)

export const NAMES = [
  'Brightwater', 'Marrow Bay', 'Fennick', 'Oldcastle', 'Tern Hollow', 'Larkmouth', 'Amberley', 'Stonehaven',
  'Wickford', 'Greypoint', 'Pellam', 'Rosmoor', 'Dunmere', 'Cinderby', 'Hollins', 'Merrow', 'Ashcombe', 'Tidewell',
  'Kestrel Bay', 'Northam', 'Winslow', 'Copperidge', 'Sandry', 'Elmsport', 'Harrowgate', 'Finmark', 'Mistley', 'Juniper Point',
]
export const NAME_MAX = 18
// Same range as the town Run screen. Keep the random default until a number is chosen.
export const MAX_SEED = 2147483647
export const validSeed = text => /^\d+$/.test(text) && Number(text) <= MAX_SEED

export function pickName(taken = [], random = Math.random) {
  const free = NAMES.filter(name => !taken.includes(name))
  return free[Math.floor(random() * free.length)] ?? NAMES[0]
}

// The slider can reach zero. SETUP requires at least three households per town.
export const MIN_HOUSEHOLDS = 3
export const canStartSize = ({ households, towns }) =>
  Number.isInteger(households) && households >= MIN_HOUSEHOLDS && households <= householdCap(towns.length)

export const policyOf = idea => ({ ...DEFAULT_POLICY, ...ideaOf(idea).changes })
const newTown = (idea, taken, random) => ({ name: pickName(taken, random), idea, policy: policyOf(idea) })

export function initSetup(random = Math.random) {
  return { towns: [newTown('usual', [], random)], on: 0, households: 1000, years: 5, seed: rollSeed(random) }
}

const changeTown = (state, change) => ({ ...state, towns: state.towns.map((town, i) => (i === state.on ? { ...town, ...change } : town)) })

export function setupReducer(state, action) {
  switch (action.type) {
    case 'select':
      return state.towns[action.index] ? { ...state, on: action.index } : state
    case 'idea':
      // Picking them yourself starts from the rules already chosen.
      return changeTown(state, action.id === 'own' ? { idea: 'own' } : { idea: action.id, policy: policyOf(action.id) })
    case 'policy':
      return changeTown(state, { idea: 'own', policy: { ...state.towns[state.on].policy, ...action.patch } })
    case 'name':
      return { ...state, towns: state.towns.map((town, i) => (i === action.index ? { ...town, name: action.name.slice(0, NAME_MAX) } : town)) }
    case 'add': {
      if (state.towns.length > 1) return state
      const [first] = state.towns
      // One town keeps the usual rules, so the difference has one cause.
      const town = newTown(first.idea === 'usual' ? 'wage' : 'usual', [first.name], action.random)
      const adjust = canStartSize(state) && state.households > householdCap(2)
      return {
        ...state, towns: [first, town], on: 1,
        households: adjust ? householdCap(2) : state.households,
        soloSize: adjust ? state.households : null,
      }
    }
    case 'remove': {
      if (state.towns.length < 2) return state
      return {
        ...state, towns: state.towns.filter((_, i) => i !== action.index), on: 0,
        households: state.soloSize ?? state.households,
      }
    }
    case 'households':
      // Retain malformed drafts verbatim so a failed edit cannot launch the old size.
      return { ...state, households: /^\d{1,5}$/.test(action.value) ? Number(action.value) : action.value, soloSize: null }
    case 'years':
      return YEARS.includes(action.value) ? { ...state, years: action.value } : state
    case 'seed':
      return validSeed(action.value) ? { ...state, seed: Number(action.value) } : state
    default:
      return state
  }
}

// A few words on what makes a town different.
export function ruleOf({ idea, policy }) {
  if (idea !== 'own') return ideaOf(idea).rule
  const own = ruleChanges(DEFAULT_POLICY, policy).map(rule => rule.name)
  if (!own.length) return ideaOf('usual').rule
  if (own.length === 1) return `Own rule: ${lower(own[0])}`
  if (own.length === 2) return `${own[0]}, ${lower(own[1])}`
  return `${own.length} rules of its own`
}
export function tagOf({ idea, policy }) {
  if (idea !== 'own') return ideaOf(idea).tag
  const count = ruleChanges(DEFAULT_POLICY, policy).length
  return count ? `${count} new ${count === 1 ? 'rule' : 'rules'}` : ''
}
const lower = text => text.charAt(0).toLowerCase() + text.slice(1)

export function sameRules([a, b]) {
  return Boolean(b) && ruleChanges(a.policy, b.policy).length === 0
}

// Empty names get a fresh one, and two towns never share a name.
export function planOf(state, random = Math.random) {
  if (!canStartSize(state)) return null
  const used = []
  const towns = state.towns.map((town, i) => {
    let name = town.name.trim()
    if (!name || used.includes(name)) name = pickName([...used, ...state.towns.map(other => other.name)], random)
    used.push(name)
    return { label: TOWN_LABELS[i], color: TOWN_COLORS[i], policy: { ...town.policy }, name, rule: ruleOf(town) }
  })
  return { mode: towns.length > 1 ? 'compare' : 'play', questionId: null, towns, households: state.households, years: state.years, seed: state.seed }
}

// Why a town could not start, or stopped, and the one thing to do about it.
// Takes the words of src/next/live/experiment.js as well as these.
const SAME = { dropped: 'lost', crashed: 'lost', setup: 'failed' }
const TROUBLE = {
  unreachable: { title: 'The server is not running', fix: 'Start it, then try again.' },
  full: { title: 'The server is full', fix: 'Pick fewer households, or wait a few minutes and try again.' },
  lost: { title: 'The connection was lost', fix: 'Check your internet, then start again.' },
  failed: { title: 'The town could not start', fix: 'Try again, or change its rules.' },
}
export const troubleOf = status => TROUBLE[SAME[status] ?? status] ?? null
