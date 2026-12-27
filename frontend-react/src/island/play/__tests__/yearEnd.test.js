// A rule chosen once the server has finished the year, up to 8 weeks before the screen gets there.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSession, RECEIPT_MS } from '../session.js'
import { fakeStart, fakeStorage, fakeTowns, planOf } from './fakeRun.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const PAIR = { towns: [{ name: 'A' }, { name: 'B' }] }
const NOTHING = { pending: null, failed: null }

function play(plan = planOf(), live = 103) {
  const startRun = fakeStart()
  const session = createSession({ startRun, towns: fakeTowns(), clock: globalThis, storage: fakeStorage() })
  session.start(plan)
  const run = startRun.runs[0]
  run.begin()
  run.week(live)
  session.at(run.towns[0].id)
  session.shown(live - 5)
  const sent = () => run.calls.filter(([what]) => what === 'extend' || what === 'rules')
  return { session, run, sent, now: () => session.current() }
}
function ended(...args) {
  const made = play(...args)
  made.run.done()
  return made
}

it('leaves the choice to the player and sends nothing', () => {
  const { session, now, sent } = ended()
  expect(now()).toMatchObject({ state: 'running', over: ['year'] })
  expect(session.setRules(0, { tax: 0.2 })).toBe('year')
  expect(now().rules[0]).toEqual(NOTHING)
  expect(sent()).toEqual([])
})

it('adds one year, then sends the choice once', () => {
  const { session, now, run, sent } = ended()
  expect(session.addYearWith(0, { tax: 0.2, wage: 10 })).toBe(true)
  expect(session.addYearWith(0, { tax: 0.2, wage: 10 })).toBe(true)
  expect(session.setRules(0, { tax: 0.2 })).toBe(true)
  expect(sent()).toEqual([['extend', 52]])
  expect(now()).toMatchObject({ addingYear: true, over: [null], rules: [{ pending: { tax: 0.2 } }] })
  const seen = []
  session.subscribe(() => seen.push(now().rules[0].pending))
  run.extended(0)
  expect(sent()).toEqual([['extend', 52], ['rules', 0, { tax: 0.2 }]])
  expect(seen).not.toContain(null) // "Starts soon" never blinks
  expect(now()).toMatchObject({ addingYear: false, weeks: 156 })
  run.receipt(0, [['tax', 0.1, 0.2]])
  expect(now().rules[0]).toEqual(NOTHING)
  run.week(107)
  vi.advanceTimersByTime(RECEIPT_MS * 2)
  expect(sent()).toHaveLength(2)
  expect(now().rules[0].failed).toBeNull()
})

it('joins a year that is already being added', () => {
  const { session, run, sent, now } = ended()
  session.addYear()
  expect(now().over).toEqual([null])
  expect(session.setRules(0, { tax: 0.2 })).toBe(true)
  expect(session.addYearWith(0, { wage: 12 })).toBe(true)
  expect(now().rules[0].pending).toEqual({ tax: 0.2, wage: 12 })
  run.extended(0)
  expect(sent()).toEqual([['extend', 52], ['rules', 0, { tax: 0.2, wage: 12 }]])
})

it('waits for every town and reaches the one it was made for', () => {
  const { session, run, sent, now } = ended(planOf('A', PAIR))
  session.addYearWith(1, { tax: 0.2 })
  session.addYearWith(0, { wage: 12 })
  expect(now().rules.map(rules => rules.pending)).toEqual([{ wage: 12 }, { tax: 0.2 }])
  run.extended(0)
  expect(session.setRules(0, { tax: 0.3 })).toBe(true) // the first town has its year, the second does not yet
  expect(sent()).toEqual([['extend', 52]])
  run.extended(1)
  expect(sent()).toEqual([['extend', 52], ['rules', 0, { wage: 12, tax: 0.3 }], ['rules', 1, { tax: 0.2 }]])
  run.receipt(1, [['tax', 0.1, 0.2]])
  expect(now().rules.map(rules => rules.pending)).toEqual([{ wage: 12, tax: 0.3 }, null])
})

it('holds for one town that ended while the other still runs', () => {
  const { session, now, run, sent } = play(planOf('A', PAIR), 99)
  run.towns[0].done = true
  run.week(99)
  expect(now().over).toEqual(['year', null])
  expect(session.setRules(0, { tax: 0.2 })).toBe('year')
  expect(session.setRules(1, { tax: 0.2 })).toBe(true)
  session.addYearWith(0, { tax: 0.3 })
  expect(sent()).toEqual([['rules', 1, { tax: 0.2 }]])
  run.receipt(1, [['tax', 0.1, 0.2]])
  run.done()
  run.extended(0)
  run.extended(1)
  expect(sent()).toEqual([['rules', 1, { tax: 0.2 }], ['extend', 52], ['rules', 0, { tax: 0.3 }]])
})

it('offers next year for a change that crossed the end, and forgets its timer', async () => {
  const { session, now, run } = play()
  let refuse
  run.setRules = () => new Promise((_, reject) => { refuse = reject })
  session.setRules(0, { tax: 0.2 })
  run.done()
  refuse(new Error('the run is finished; send EXTEND to continue'))
  await vi.advanceTimersByTimeAsync(RECEIPT_MS * 2)
  expect(now()).toMatchObject({ over: ['year'], rules: [{ ...NOTHING, later: { tax: 0.2 } }] })
  session.forgetLater(0)
  expect(now().rules[0]).toEqual(NOTHING)
})

it('does not offer a change that landed just after the end', () => {
  const { session, now, run } = play()
  session.setRules(0, { tax: 0.2 })
  run.done()
  expect(now().rules[0].later).toEqual({ tax: 0.2 })
  run.receipt(0, [['tax', 0.1, 0.2]])
  expect(now().rules[0]).toEqual(NOTHING)
})

it('keeps a choice that was not pressed for its own town, until it is taken back or starts', () => {
  const { session, now, run, sent } = ended(planOf('A', PAIR))
  session.keepLater(1, { tax: 0.2, wage: 10 })
  expect(now().rules).toEqual([NOTHING, { ...NOTHING, later: { tax: 0.2 } }]) // the wage is what it was
  const kept = now()
  session.keepLater(1, { tax: 0.2 })
  expect(now()).toBe(kept)
  session.keepLater(1, { tax: 0.3 })
  expect(now().rules[1].later).toEqual({ tax: 0.3 })
  session.forgetLater(1)
  session.keepLater(1, {})
  expect(now().rules).toEqual([NOTHING, NOTHING])
  session.keepLater(1, { tax: 0.2 })
  session.addYearWith(1, { tax: 0.2 })
  expect(now().rules[1]).toEqual({ pending: { tax: 0.2 }, failed: null })
  session.keepLater(1, { tax: 0.3 }) // on its way, so nothing is picked
  run.extended(0)
  run.extended(1)
  run.receipt(1, [['tax', 0.1, 0.2]])
  expect(now().rules).toEqual([NOTHING, NOTHING])
  expect(sent()).toEqual([['extend', 52], ['rules', 1, { tax: 0.2 }]])
})

it('keeps nothing that was picked earlier in the year', () => {
  const { session, now, run } = play()
  session.keepLater(0, { tax: 0.2 })
  expect(now().rules[0]).toEqual(NOTHING)
  run.done()
  expect(now().rules[0]).toEqual(NOTHING)
})

it('keeps a picked choice when the year is added without it, and never calls it refused', () => {
  const { session, now, run, sent } = ended()
  session.keepLater(0, { tax: 0.2 })
  session.addYear()
  run.extended(0)
  expect(now()).toMatchObject({ over: [null], rules: [{ ...NOTHING, later: { tax: 0.2 } }] })
  expect(sent()).toEqual([['extend', 52]])
  run.drop()
  expect(now()).toMatchObject({ state: 'lost', rules: [{ ...NOTHING, later: { tax: 0.2 } }] })
})

it('takes a change that crossed the end into the year being added, once', () => {
  const { session, now, run, sent } = play(planOf(), 99)
  session.addYear()
  session.setRules(0, { tax: 0.2 })
  session.setRules(0, { wage: 12 })
  run.done()
  expect(now().rules[0]).toEqual({ pending: { tax: 0.2, wage: 12 }, failed: null })
  run.receipt(0, [['tax', 0.1, 0.2]])
  run.extended(0)
  expect(sent().slice(2)).toEqual([['extend', 52], ['rules', 0, { wage: 12 }]])
})

it.each([
  ['the year could not be added', run => run.drop('failed', 'EXTEND failed: no')],
  ['the connection was lost', run => run.drop()],
])('gives the choice back when %s', (_, happen) => {
  const { session, now, run, sent } = ended()
  session.addYearWith(0, { tax: 0.2 })
  happen(run)
  expect(now()).toMatchObject({ state: 'lost', addingYear: false, over: [null] })
  expect(now().rules[0]).toEqual({ pending: null, failed: { tax: 0.2 } })
  expect(sent()).toEqual([['extend', 52]])
})

it('gives the choice back when the connection had already dropped before the press', () => {
  const { session, now, run } = ended()
  run.extend = () => run.drop()
  session.addYearWith(0, { tax: 0.2 })
  expect(now()).toMatchObject({ state: 'lost', addingYear: false, rules: [{ pending: null, failed: { tax: 0.2 } }] })
})

it('still tells a real refusal in the new year', () => {
  const { session, now, run } = ended()
  session.addYearWith(0, { tax: 0.2 })
  run.extended(0)
  run.receipt(0, [], false)
  expect(now()).toMatchObject({ over: [null], rules: [{ pending: null, failed: { tax: 0.2 } }] })
})

it('has no year to offer at the longest run', () => {
  const { session, now, sent } = ended(planOf('Halden', { years: 100 }), 5199)
  expect(now().over).toEqual(['last'])
  expect(session.setRules(0, { tax: 0.2 })).toBe('last')
  expect(session.addYearWith(0, { tax: 0.2 })).toBe(false)
  expect(sent()).toEqual([])
})

it('has no year to offer after an early stop', () => {
  const { session, now, run } = play(planOf(), 10)
  session.finish()
  run.done()
  expect(now().over).toEqual([null])
  expect(session.setRules(0, { tax: 0.2 })).toBe(false)
  expect(session.addYearWith(0, { tax: 0.2 })).toBe(false)
})

it('sends at once when the year came from somewhere else before the press', () => {
  const { session, run, sent } = ended()
  session.addYear()
  run.extended(0)
  expect(session.addYearWith(0, { tax: 0.2 })).toBe(true)
  expect(sent()).toEqual([['extend', 52], ['rules', 0, { tax: 0.2 }]])
})

it('keeps one snapshot while nothing changes', () => {
  const { session, now, run } = ended()
  const before = now()
  session.shown(99)
  run.week(103)
  expect(now()).toBe(before)
})

it('gives back a change that crossed the end when the run is then lost', () => {
  for (const addFirst of [true, false]) {
    const { session, now, run } = play()
    session.setRules(0, { tax: 0.2 })
    run.done()
    if (addFirst) session.addYear() // from the notice, without the change
    run.drop()
    expect(now().rules[0]).toEqual({ pending: null, failed: { tax: 0.2 } })
  }
})
