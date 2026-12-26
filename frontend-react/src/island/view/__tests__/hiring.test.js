// What the town hall's crew came to, read from the weekly facts and the people readings of a live town.
import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY } from '../../../next/catalog.js'
import { createLiveTown } from '../../live/town.js'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { hiringAt } from '../hiring.js'

const N = 12
const crewShop = (staff, cash = 0) => shop(26, { name: 'PublicWorks26', sector: 'PublicWorks', isBaseline: true, staff, cash })
// `facts(tick)` is what the server sends as curated.publicWorks, `staff(tick)` how many of the last people work for the crew.
function townOf({ to = 24, setupWeeks = 10, facts = () => null, staff = () => 0, on = () => false } = {}) {
  const people = { ...everyoneOf(N), ...(setupWeeks === null ? {} : { setupWeeks }) }
  const town = createLiveTown({ id: 'a', name: 'Alder', setup: setupOf(N, 60), people })
  for (const message of weeksOf(1, to, N, {
    frame: (tick) => ({
      policy: { ...DEFAULT_POLICY, public_works: on(tick) ? 'on' : 'off' },
      firms: [shop(1), ...(facts(tick) || staff(tick) ? [crewShop(staff(tick))] : [])],
      ...(facts(tick) ? { curated: { publicWorks: facts(tick) } } : {}),
    }),
    person: (tick) => (i) => (i >= N - staff(tick) ? { firm: 26 } : {}),
  })) town.ingest(message)
  return town
}
const decision = (t, on = true) => ({ t, list: [{ kind: 'Public jobs', a: +!on, b: +on }] })
// One transfer in week `start`, one person at $54.14 a week.
const oneHire = (start, paidFrom = start) => (tick) =>
  tick < start ? null : { moved: tick === start ? 200000 : 0, paid: tick < paidFrom ? 0 : 54.14, left: 200000 - 54.14 * Math.max(0, tick - paidFrom + 1), staff: 1 }
const measured = { facts: oneHire(10), staff: (tick) => (tick >= 10 ? 1 : 0), on: (tick) => tick >= 10 }

describe('the weekly facts of the crew', () => {
  it('come from a server that sends them, with a real none in weeks without a crew', () => {
    const { g } = townOf({ ...measured, to: 12 })
    expect(g.moved).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 200000, 0, 0])
    expect(g.wagesPaid.slice(8)).toEqual([0, 54.14, 54.14, 54.14])
    expect(g.crewCash.slice(8)).toEqual([0, 199945.86, 199891.72, 199837.58])
    expect(g.crewStaff.slice(8)).toEqual([0, 1, 1, 1])
  })
  it('are not recorded by an older server, never 0', () => {
    const { g } = townOf({ setupWeeks: null, to: 4 })
    for (const key of ['moved', 'wagesPaid', 'crewCash', 'crewStaff']) expect(g[key]).toEqual([null, null, null, null])
  })
  it('keep an unknown wage unknown', () => {
    const { g } = townOf({ facts: () => ({ moved: 0, paid: null, left: 5, staff: 1 }), staff: () => 1, to: 1 })
    expect([g.moved, g.wagesPaid, g.crewCash, g.crewStaff]).toEqual([[0], [null], [5], [1]])
  })
  it('are a real none before the first crew, even when only the crew shows the server is new', () => {
    const { g } = townOf({ ...measured, setupWeeks: null, to: 11 })
    expect(g.moved.slice(0, 11)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 200000, 0])
  })
})

describe('what a hiring decision came to', () => {
  it('names the person, the transfer, the wages and the cash, each with its weeks', () => {
    const town = townOf(measured)
    const facts = hiringAt(town, decision(9), 22)
    expect(facts).toMatchObject({
      on: true, before: false, known: true, any: true,
      staff: { count: 1, t: 19 },
      transfers: [{ t: 9, amount: 200000 }],
      paid: { from: 9, to: 22 },
      left: { t: 22 },
    })
    expect(facts.people).toEqual([town.hh[N - 1]])
    expect(facts.crew).toBe(town.firms[1])
    expect(facts.paid.amount).toBeCloseTo(14 * 54.14, 6)
    expect(facts.transfers[0].amount - facts.paid.amount).toBeCloseTo(facts.left.amount, 6)
  })
  it('never looks past the week asked for, nor before the decision', () => {
    const town = townOf(measured)
    expect(hiringAt(town, decision(9), 8)).toBeNull()
    expect(hiringAt(town, decision(9), 12)).toMatchObject({ staff: { t: 11 }, paid: { to: 12 }, left: { t: 12 } })
    // Decided in week 22: the reading of week 20 came first, so the count is the week's own and nobody is named.
    expect(hiringAt(town, decision(21), 22)).toMatchObject({ before: true, staff: { count: 1, t: 22 }, people: [], transfers: [], paid: { from: 21, to: 22 } })
    expect(hiringAt(town, decision(9), 500)).toMatchObject({ left: { t: town.live } })
  })
  it('ignores decisions about other rules, and finds the hiring among several changes', () => {
    const town = townOf(measured)
    expect(hiringAt(town, { t: 9, list: [{ kind: 'Tax on pay', a: 0, b: 1 }] }, 20)).toBeNull()
    expect(hiringAt(town, { t: 9, list: [] }, 20)).toBeNull()
    const two = decision(9)
    two.list.unshift({ kind: 'Tax on pay', a: 1, b: 0 })
    expect(hiringAt(town, two, 20)).toMatchObject({ on: true, transfers: [{ t: 9 }] })
  })
  it('knows when the rule is on and there is no crew', () => {
    const town = townOf({ on: (tick) => tick >= 10 })
    expect(hiringAt(town, decision(9), 20)).toMatchObject({ known: true, any: false, transfers: [], paid: null, left: null, staff: { count: 0 }, crew: null })
  })
  it('counts a crew nobody has joined', () => {
    const town = townOf({ facts: (tick) => (tick < 10 ? null : { moved: tick === 10 ? 900 : 0, paid: 0, left: 900, staff: 0 }), on: (tick) => tick >= 10 })
    expect(hiringAt(town, decision(9), 20)).toMatchObject({ any: true, staff: { count: 0, t: 19 }, people: [], paid: { amount: 0 } })
  })
  it('starts counting wages in the week the crew starts, not the week of the rule', () => {
    const town = townOf({ facts: oneHire(14), staff: (tick) => (tick >= 14 ? 1 : 0), on: (tick) => tick >= 10 })
    expect(hiringAt(town, decision(9), 14)).toMatchObject({ transfers: [{ t: 13 }], paid: { from: 13, to: 14 } })
    // The reading of week 12 is older than the crew, so it does not say that nobody works there.
    expect(hiringAt(town, decision(9), 13)).toMatchObject({ staff: { count: 1, t: 13 }, people: [] })
  })
  it('lists a second transfer with its own week', () => {
    const facts = (tick) => (tick < 10 ? null : { moved: { 10: 200000, 18: 5000 }[tick] ?? 0, paid: 10, left: 1, staff: 1 })
    const town = townOf({ facts, staff: measured.staff, on: measured.on })
    expect(hiringAt(town, decision(9), 20).transfers).toEqual([{ t: 9, amount: 200000 }, { t: 17, amount: 5000 }])
  })
  it('keeps off, on and off again apart', () => {
    const on = (tick) => (tick >= 10 && tick < 14) || tick >= 20
    const town = townOf({ facts: oneHire(10), staff: measured.staff, on })
    // The first decision ends the week before the rule went off.
    expect(hiringAt(town, decision(9), 22)).toMatchObject({ paid: { from: 9, to: 12 }, left: { t: 12 }, staff: { t: 11 } })
    expect(hiringAt(town, decision(13, false), 18)).toMatchObject({ on: false, staff: { count: 1, t: 15 }, transfers: [], left: { t: 18 } })
    expect(hiringAt(town, decision(19), 22)).toMatchObject({ on: true, before: true, transfers: [], paid: { from: 19, to: 22 }, staff: { count: 1, t: 19 } })
  })
  it('leaves out what an older server did not record, and still counts the people', () => {
    const town = townOf({ setupWeeks: null, staff: measured.staff, on: measured.on })
    expect(hiringAt(town, decision(9), 20)).toMatchObject({ known: false, any: true, transfers: [], paid: null, left: null, staff: { count: 1, t: 19 } })
  })
  it('never adds wages across a week it does not know', () => {
    const town = townOf(measured)
    town.g.wagesPaid[14] = null
    expect(hiringAt(town, decision(9), 20).paid).toMatchObject({ from: 15, to: 20 })
    town.g.wagesPaid.fill(null)
    expect(hiringAt(town, decision(9), 20).paid).toBeNull()
  })
  it('says a crew that closed has nobody and no cash', () => {
    const town = townOf({ facts: (tick) => (tick < 14 ? oneHire(10)(tick) : null), staff: (tick) => (tick >= 10 && tick < 14 ? 1 : 0), on: measured.on })
    expect(hiringAt(town, decision(9), 20)).toMatchObject({ any: true, closed: true, staff: { count: 0, t: 20 }, paid: { from: 9, to: 12 }, left: null, transfers: [{ t: 9 }] })
  })
})
