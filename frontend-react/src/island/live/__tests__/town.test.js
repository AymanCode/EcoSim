import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY } from '../../../next/catalog.js'
import { BEHIND_ON_RENT, GONE, LOOKING, NO_HOME, UNABLE, stepOf } from '../../codes.js'
import { createLiveTown } from '../town.js'
import { everyoneOf, frameOf, peopleOf, setupOf, shop, weeksOf } from './madeUp.js'

const create = (n = 10, weeks = 52, extra = {}) => createLiveTown({ id: 'a', name: 'Alder', rule: 'high pay', setup: setupOf(n, weeks), people: everyoneOf(n), ...extra })
const feed = (town, messages) => messages.forEach(message => town.ingest(message))

describe('weeks and readings', () => {
  it('moves live only at readings, once totals and people are both in', () => {
    const town = create()
    expect([town.live, town.k, town.steps]).toEqual([-1, -1, 14])
    const seen = []
    for (const message of weeksOf(1, 9, 10)) {
      town.ingest(message)
      seen.push([message.tick, message.type === 'PEOPLE', town.live, town.k])
    }
    expect(seen).toEqual([
      [1, false, -1, -1], [1, true, 0, 0], [2, false, 0, 0], [3, false, 0, 0], [4, false, 0, 0], [4, true, 3, 1],
      [5, false, 3, 1], [6, false, 3, 1], [7, false, 3, 1], [8, false, 3, 1], [8, true, 7, 2], [9, false, 7, 2],
    ])
    for (let k = 0; k <= town.k; k += 1) expect(stepOf([0, 3, 7][k], town.steps)).toBe(k)
  })

  it('ends on the horizon with every week and reading filled', () => {
    const town = create(10, 52)
    feed(town, weeksOf(1, 52, 10))
    expect(town.done).toBe(false)
    town.ingest({ type: 'HORIZON_REACHED', tick: 52 })
    expect(town).toMatchObject({ done: true, live: 51, k: 13 })
    for (const values of [...Object.values(town.w), ...Object.values(town.g)]) {
      expect(values).toHaveLength(52)
      expect(values.includes(undefined)).toBe(false)
    }
    expect(town.firms[0].st).toHaveLength(14)
  })

  it('EXTEND keeps every reading, and the objects the drawing holds', () => {
    const town = create(5, 8)
    const { folk, hh, firms, w } = town
    const person = hh[3]
    feed(town, weeksOf(1, 8, 5, { person: tick => i => ({ savings: 1000 * tick + i }) }))
    town.ingest({ type: 'FINISHED', tick: 8 })
    town.ingest({ type: 'EXTENDED', horizonTick: 16, tick: 8, resumed: true })
    expect(town).toMatchObject({ done: false, horizon: 16, steps: 5, live: 7 })
    expect([...person.c]).toEqual([1003, 4003, 8003, 0, 0])
    expect(person.J[4]).toBe(GONE)
    feed(town, weeksOf(9, 16, 5, { person: tick => i => ({ savings: 1000 * tick + i }) }))
    expect([...person.c]).toEqual([1003, 4003, 8003, 12003, 16003])
    expect([town.folk, town.hh, town.firms, town.w]).toEqual([folk, hh, firms, w])
    expect(town.folk).toBe(folk)
    expect(town.w.pay).toBe(w.pay)
    expect(town.live).toBe(15)
  })

  it('refuses a week or a reading out of order, and ignores one sent twice', () => {
    const town = create()
    feed(town, weeksOf(1, 4, 10))
    feed(town, weeksOf(4, 4, 10))
    expect(town.w.pay).toHaveLength(4)
    expect(() => town.ingest(frameOf(6))).toThrow('Week 6 came after week 4')
    const skipped = create()
    feed(skipped, [frameOf(1), peopleOf(1, 10), frameOf(2), frameOf(3), frameOf(4)])
    expect(() => skipped.ingest(frameOf(5))).toThrow('The people of week 4 never came')
  })

  it('leaves the town as it was when a reading is bad', () => {
    const town = create()
    feed(town, [...weeksOf(1, 3, 10), frameOf(4)])
    expect(() => town.ingest(peopleOf(4, 10, () => ({ firm: 99 })))).toThrow('works for shop 99, which is not open')
    expect([town.live, town.k, town.firms[0].st.length]).toEqual([0, 0, 1])
  })

  it('will not run without the people', () => {
    const town = create(10, 52, { people: undefined })
    expect(() => town.ingest({ type: 'SETUP_COMPLETE', config: {} })).toThrow('did not say who lives')
    town.ingest({ type: 'SETUP_COMPLETE', config: {}, people: everyoneOf(10) })
    expect(town.hh).toHaveLength(10)
  })
})

describe('totals', () => {
  it('reads each weekly number from its place in the frame', () => {
    const town = create(10)
    feed(town, [frameOf(1), peopleOf(1, 10)])
    const first = Object.fromEntries(Object.entries(town.w).map(([key, values]) => [key, values[0]]))
    expect(first).toMatchObject({
      pay: 36, mood: 70.4, food: 20.1, pf: 5.13, ph: 10, ps: null, hall: 1235, sales: 10, tax: 5, help: 2, open: 1, weak: 0, nohome: 0,
      wages: 10, wtax: 1, rent: 3.5, card: 0.13,
    })
    expect(Object.fromEntries(Object.entries(town.g).map(([key, values]) => [key, values[0]]))).toEqual({
      inc: 50, sup: 20, hired: 3, laid: 2, out: 1, no: 3, seen: 4, bad: 0, debt: 2500,
      moved: null, wagesPaid: null, crewCash: null, crewStaff: null, // this server does not send them
    })
  })

  it('draws people numbers on a line between readings', () => {
    const town = create(10)
    const jobless = { 1: 0, 4: 3, 8: 5 }
    feed(town, weeksOf(1, 8, 10, { frame: tick => ({ curated: { peopleOutOfWorkPer100: (100 * jobless[tick]) / 9 } }), person: tick => i => (i < jobless[tick] ? { work: 1, firm: 0, pay: 0 } : i === 9 ? { work: 2, firm: 0, pay: 0, owes: tick === 8 ? 4 : 0, home: tick === 8 ? BEHIND_ON_RENT : 0 } : {}) }))
    expect(town.w.work).toEqual([90, 80, 70, 60, 55, 50, 45, 40])
    expect(town.w.out).toEqual([0, 11.1, 22.2, 33.3, 38.9, 44.4, 50, 55.6]) // of the nine who can work
    expect(town.w.ill).toEqual(Array(8).fill(10))
    expect(town.w.late).toEqual([0, 0, 0, 0, 0.3, 0.5, 0.8, 1])
    // Savings are 100, 200 ... 1000.
    expect([town.w.lo[0], town.w.mid[0], town.w.hi[0], town.w.top[0], town.w.bot[0]]).toEqual([200, 600, 1000, 18.2, 27.3])
  })
})

describe('the town hall’s debt', () => {
  it('comes in millions and is kept in whole dollars', () => {
    const town = create()
    feed(town, [frameOf(1, { metrics: { govDebt: 0.0123456 } }), peopleOf(1, 10), frameOf(2, { metrics: { govDebt: 1.5 } }), frameOf(3, { metrics: { govDebt: 0 } })])
    expect(town.g.debt).toEqual([12346, 1500000, 0])
  })
})

describe('shops', () => {
  it('adds a shop when it shows up, marks it closed, and never moves one', () => {
    const town = create(4)
    const firmsAt = tick => ({
      firms: [shop(9, { cash: 9999, staff: 4 }), ...(tick >= 3 && tick < 8 ? [shop(2, { state: 'struggling', staff: 1 })] : []), ...(tick >= 8 ? [shop(5, { state: 'growing' })] : [])],
      events: tick === 3 ? [{ type: 'firm_opened', tick, firmId: 2, firmName: 'FoodCo2', sector: 'Food', value: 1 }]
        : tick === 7 ? [{ type: 'firm_closed', tick, firmId: 2, firmName: 'FoodCo2', sector: 'Food', value: null }] : [],
      firmsClosed: tick >= 7 ? [{ id: 2, name: 'FoodCo2', sector: 'Food', closedTick: 7, lastStaff: 6 }] : [],
    })
    feed(town, weeksOf(1, 16, 4, { frame: firmsAt, person: () => () => ({ firm: 9 }) }))
    expect(town.firms.map(firm => [firm.id, firm.from_, firm.z])).toEqual([[9, 0, 'yyyyy'], [2, 1, 'sxxx'], [5, 2, 'ggg']])
    expect(town.firms[1]).toMatchObject({ st: [1, 0, 0, 0], cash: [1002, 0, 0, 0], pr: [5.13, 0, 0, 0], pf: [-4, 0, 0, 0], rv: [200, 0, 0, 0] })
    expect(town.ev).toEqual([[3, 'open', town.firms[1].n, 1], [7, 'close', town.firms[1].n, 6]])
  })

  it('has the land of its last week before it says it is done', () => {
    let ready = false
    const createLandPlan = () => ({ sites: {}, begin() { ready = false }, work(ms = Infinity) { ready ||= ms === Infinity; return ready } })
    const town = create(3, 4, { createLandPlan })
    feed(town, weeksOf(1, 4, 3))
    expect([town.work(2), town.live]).toEqual([false, 0])
    town.ingest({ type: 'HORIZON_REACHED', tick: 4 })
    expect([town.done, town.live]).toEqual([true, 3])
  })

  it('keeps names apart when the list of names comes round again', () => {
    const town = create(2)
    const firms = Array.from({ length: 300 }, (_, i) => shop(i + 1))
    feed(town, [frameOf(1, { firms }), peopleOf(1, 2)])
    const names = town.firms.map(firm => firm.n)
    expect(new Set(names).size).toBe(300)
    expect(names[96]).toBe(`${names[0]} No. 2`)
    expect(names[192]).toBe(`${names[0]} No. 3`)
  })

  it('gives the land plan each reading, and moves live only when its land is ready', () => {
    const calls = []
    // Takes three goes at every reading.
    const createLandPlan = ({ banks, form, steps }) => {
      const sites = {}
      let left = 0
      return {
        sites,
        begin(k, firms) { calls.push([k, firms.length, firms[0].st.length, Object.keys(banks).length, steps]); left = 3 },
        work(ms = Infinity) { left = ms === Infinity ? 0 : left - 1; if (left === 0) sites[1] = { bank: form }; return left <= 0 },
      }
    }
    const town = create(3, 52, { createLandPlan, form: 'brack' })
    feed(town, weeksOf(1, 3, 3))
    expect([town.live, town.k, town.sites]).toEqual([-1, -1, {}])
    expect([town.work(2), town.work(2), town.live]).toEqual([false, false, -1])
    expect([town.work(2), town.live, town.k]).toEqual([true, 0, 0])
    expect(town.sites).toEqual({ 1: { bank: 'brack' } })
    expect(town.work(2)).toBe(true)
    feed(town, weeksOf(4, 8, 3)) // week 8 finishes the land of week 4 first
    expect([town.live, town.k]).toEqual([3, 1])
    town.work()
    expect([town.live, town.k]).toEqual([7, 2])
    expect(calls).toEqual([[0, 1, 1, 2, 14], [1, 1, 2, 2, 14], [2, 1, 3, 2, 14]])
  })
})

describe('people', () => {
  it('follows a person who loses a job, falls behind and leaves', () => {
    const town = create(3, 16)
    const life = { 1: {}, 4: { work: 1, firm: 0, pay: 0, owes: 12, home: BEHIND_ON_RENT }, 8: { work: 2, firm: 0, pay: 0, home: NO_HOME }, 12: { work: 3, firm: 0, pay: 0, savings: 0, mood: 0, health: 0 } }
    feed(town, weeksOf(1, 12, 3, { person: tick => i => (i === 1 ? life[tick] : {}) }))
    const [, person] = town.hh
    expect([...person.J]).toEqual([0, LOOKING, UNABLE, GONE, GONE])
    expect([...person.pay]).toEqual([36, 0, 0, 0, 0])
    expect([...person.owe]).toEqual([0, 12, 0, 0, 0])
    expect(person).toMatchObject({ id: 2, age: 21, s: 'wlox', sec: 'f---', j: [1, 0, 0, 0] })
    expect([person.late(1), person.noHome(1), person.noHome(2)]).toEqual([true, false, true])
  })

  it('adds an initial to a first name that repeats', () => {
    const town = create(130)
    expect(town.hh[0].name).toMatch(/^\w+ [A-Z]\.$/) // 1 and 121 share a first name
    expect(town.hh[60].name).toMatch(/^\w+$/)
  })
})

describe('decisions', () => {
  const higher = { ...DEFAULT_POLICY, minimum_wage_policy: 'high' }

  it('turns the player’s change into a decision and follows the rules in force', () => {
    const town = create()
    feed(town, weeksOf(1, 5, 10))
    town.ingest({ type: 'CONFIG_APPLIED', actionId: 'x', requested: {}, applied: { minimum_wage_policy: 'high' }, rejected: {}, effectiveTick: 6 })
    expect(town.pol.minimum_wage_policy).toBe('high')
    feed(town, weeksOf(6, 8, 10, { frame: () => ({ policy: higher }) }))
    expect(town.ai).toEqual([{ t: 5, s: 5, why: '', ok: true, ch: [['minimum_wage_policy', 'neutral', 'high']], short: '', mine: true }])
    expect(town.pt.map(([tick, rules]) => [tick, rules.minimum_wage_policy])).toEqual([[1, 'neutral'], [6, 'high']])
  })

  it('keeps a refused change as one that did not happen, and drops one that changes nothing', () => {
    const town = create()
    town.ingest({ type: 'CONFIG_APPLIED', applied: {}, rejected: { bailout_budget: 'no' }, effectiveTick: 1 })
    town.ingest({ type: 'CONFIG_APPLIED', applied: { public_works: 'off' }, rejected: {}, effectiveTick: 1 })
    expect(town.ai).toEqual([expect.objectContaining({ t: 0, ok: false, ch: [], mine: true })])
  })

  it('takes a leader’s decision once, with its reason', () => {
    const town = create()
    const made = {
      appliedTick: 3, snapshotTick: 2, rationale: 'Half the town is out of work. We raise pay.', parse_ok: true,
      decisions: { minimum_wage_policy: 'high' }, current_policy_before: DEFAULT_POLICY,
    }
    feed(town, weeksOf(1, 8, 10, { frame: tick => (tick > 3 ? { policy: higher, metrics: { latestGovernmentDecision: made } } : { metrics: { latestGovernmentDecision: null } }) }))
    expect(town.ai).toEqual([{
      t: 3, s: 2, why: made.rationale, ok: true, ch: [['minimum_wage_policy', 'neutral', 'high']], short: 'Half the town is out of work.', mine: false,
    }])
    expect(town.pt.at(-1)[0]).toBe(4)
  })

  it('notes bad loans, shocks and rules', () => {
    const town = create()
    feed(town, [frameOf(1, { events: [
      { type: 'loan_default', tick: 1, firmId: 1, value: 99.6 }, { type: 'loan_default', tick: 1, firmId: null, householdId: 3, value: 5 },
      { type: 'shock', tick: 1, text: 'shock_supply', value: 1.128 }, { type: 'policy_changed', tick: 1, text: 'public_works=on', value: null },
    ] }), peopleOf(1, 10)])
    expect([town.loan, town.shock, town.ev]).toEqual([[[1, 1, 100]], [[1, 'shock_supply', 1.13]], [[1, 'rule', 'public_works=on']]])
  })
})

describe('ten thousand people', () => {
  it('fit in one block an array over ten years, and a reading goes in fast', () => {
    const n = 10000
    const town = create(n, 520)
    const firms = Array.from({ length: 300 }, (_, i) => shop(i + 1))
    const blocks = Object.values(town.folk).filter(ArrayBuffer.isView)
    expect(blocks).toHaveLength(8)
    for (const block of blocks) expect(block).toHaveLength(n * 131)
    const took = []
    for (const message of weeksOf(1, 40, n, { frame: () => ({ firms }), person: tick => i => ({ firm: 1 + ((i + tick) % 300), savings: (i * 7919) % 90000 }) })) {
      const from = performance.now()
      town.ingest(message)
      if (message.type === 'PEOPLE') took.push(performance.now() - from)
    }
    const middle = took.sort((a, b) => a - b)[took.length >> 1]
    console.info(`10,000 people: ${middle.toFixed(1)} ms a reading`)
    // The aim is 10 ms; the room above it is for a busy test machine.
    expect(middle).toBeLessThan(30)
    for (const [key, block] of Object.entries(town.folk)) if (ArrayBuffer.isView(block)) expect(blocks).toContain(town.folk[key])
    expect(town.live).toBe(39)
  }, 60000)
})
