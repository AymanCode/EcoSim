import { Buffer } from 'node:buffer'
// Made-up server messages for the live town tests.
import { DEFAULT_POLICY } from '../../../next/catalog.js'

export const setupOf = (n, weeks, extra = {}) => ({ num_households: n, seed: 7, horizon_ticks: weeks, initial_policy: {}, ...extra })

export const everyoneOf = n => ({ every: 4, ids: Array.from({ length: n }, (_, i) => i + 1), ages: Array.from({ length: n }, (_, i) => 20 + (i % 50)) })

export const shop = (id, extra = {}) => ({
  id, name: `FoodCo${id}`, sector: 'Food', cash: 1000 + id, staff: 0, price: 5.126, lastRevenue: 200.4, lastProfit: -3.6, state: 'steady', isBaseline: false, ...extra,
})

export function frameOf(tick, { firms = [shop(1)], policy = DEFAULT_POLICY, metrics = {}, curated = {}, events = [], eventCounts = {}, firmsClosed = [] } = {}) {
  return {
    tick,
    metrics: {
      governmentPolicy: policy,
      govDebt: 0.0025,
      trackedSubjects: [],
      payment: {
        income: { ordinary_net: 100 * tick, ordinary_tax: 10 },
        rent: { current_paid: 30, arrears_paid: 5, evictions_this_tick: 1 },
        care: { funding_denials: 2 },
        fiscal: { food_credit: { issued: 1.25 } },
      },
      ...metrics,
    },
    curated: {
      typicalWeeklyPay: 36.04, happiness: 70.44, foodSpendPerHousehold: 20.06, priceFood: 5.126, priceHousing: 10, priceServices: null,
      townHallCash: 1234.6, salesExceptRentThisWeek: 100, townHallIncome: 50, familySupportPaid: 20, firmsOpen: firms.length,
      firmsStruggling: 0, homelessHouseholds: 0, ...curated,
    },
    firms, events, firmsClosed,
    eventCounts: { hired: 3, laidOff: 2, careDenied: 1, careCompleted: 4, loanDefaults: 0, ...eventCounts },
  }
}

const TYPES = {
  work: Uint8Array, firm: Uint32Array, savings: Uint32Array, pay: Uint16Array, owes: Uint16Array, rent: Uint16Array, mood: Uint8Array, health: Uint8Array, home: Uint8Array,
}

export const pack = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength).toString('base64')

// `of(i)` gives the readings of person i that differ from somebody employed by shop 1.
export function peopleOf(tick, n, of = () => ({})) {
  const columns = Object.fromEntries(Object.entries(TYPES).map(([key, Type]) => [key, new Type(n)]))
  for (let i = 0; i < n; i += 1) {
    const person = { work: 0, firm: 1, savings: 100 * (i + 1), pay: 36, owes: 0, rent: 20, mood: 70, health: 80, home: 0, ...of(i) }
    for (const key of Object.keys(TYPES)) columns[key][i] = person[key]
  }
  return { type: 'PEOPLE', tick, count: n, columns: Object.fromEntries(Object.entries(columns).map(([key, values]) => [key, pack(values)])) }
}

export const isReading = tick => tick === 1 || tick % 4 === 0

// Where everyone's money came from and went in the weeks from..tick. `of(i)` gives the amounts that are not 0.
export const MONEY = ['paid', 'hall', 'share', 'own', 'pool', 'once', 'shop', 'rent', 'care', 'bank']
export function flowsOf(from, n, of = () => ({})) {
  const columns = Object.fromEntries([...MONEY, 'firm'].map(key => [key, new (key === 'firm' ? Uint32Array : Int32Array)(n)]))
  for (let i = 0; i < n; i += 1) for (const [key, value] of Object.entries(of(i))) columns[key][i] = value
  return { from, columns: Object.fromEntries(Object.entries(columns).map(([key, values]) => [key, pack(values)])) }
}

// Every message of the weeks from..to, people included.
export function weeksOf(from, to, n, { frame = () => ({}), person = () => () => ({}) } = {}) {
  const out = []
  for (let tick = from; tick <= to; tick += 1) {
    out.push(frameOf(tick, frame(tick)))
    if (isReading(tick)) out.push(peopleOf(tick, n, person(tick)))
  }
  return out
}
