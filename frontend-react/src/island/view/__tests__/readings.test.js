import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'

let towns, R
beforeAll(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }))
  ;({ towns } = await import('../towns.js'))
  R = await import('../readings.js')
})

const N = 10
// Person 9 leaves in week 8, person 0 is out of work until week 8, person 1 never has a home.
const person = (tick) => (i) => ({
  ...(i === 9 && tick >= 8 ? { work: 3, firm: 0 } : {}),
  ...(i === 0 && tick < 8 ? { work: 1, firm: 0 } : {}),
  ...(i === 1 ? { home: 1, owes: 30 } : {}),
})
const frame = () => ({ firms: [shop(1, { staff: 8 })] })
let town
const live = (from, to) => {
  for (const m of weeksOf(from, to, N, { frame, person })) town.ingest(m)
}
beforeEach(() => {
  town = createLiveTown({ id: 'grows', name: 'Grows', setup: setupOf(N, 24), people: everyoneOf(N) })
  live(1, 8)
  towns.add(town)
})

describe('what the cards read', () => {
  it('keeps a line level after the newest reading and fills it as weeks arrive', () => {
    const line = R.series('grows', (k) => k * 10 + 1)
    expect(line()).toEqual([1, 11, 21, 21, 21, 21, 21])
    live(9, 12)
    towns.grew('grows')
    expect(line()).toEqual([1, 11, 21, 31, 31, 31, 31])
  })
  it('asks only for the readings that changed', () => {
    const fn = vi.fn((k) => k)
    const line = R.series('grows', fn)
    line()
    line()
    expect(fn).toHaveBeenCalledTimes(3)
    live(9, 12)
    towns.grew('grows')
    line()
    expect(fn.mock.calls.slice(3).map((c) => c[0])).toEqual([2, 3])
  })
  it('grows with an added year', () => {
    const line = R.series('grows', (k) => k)
    line()
    town.ingest({ type: 'EXTENDED', horizonTick: 32 })
    towns.grew('grows')
    expect(line()).toEqual([0, 1, 2, 2, 2, 2, 2, 2, 2])
    expect(R.howMany('grows', 2, R.isGone)).toBe(1)
  })
  it('counts people, how long it has been so, and who left', () => {
    expect(R.howMany('grows', 1, R.worksIn)).toBe(9)
    expect(R.who('grows', 1, R.hasNoHome)).toEqual([1])
    expect(R.lasted(town.hh[1], 2, R.worksIn)).toBe(2)
    expect(R.lasted(town.hh[0], 2, R.worksIn)).toBe(0)
    expect(R.lastHere(town.hh[9], 2)).toBe(1)
    expect(R.lively('grows')[0]).toBe(0)
    expect(R.lively('grows')).not.toContain(9)
  })
  it('shares the savings of those who are still here', () => {
    const p = R.savingsParts('grows', 2)
    expect(p.s.reduce((a, b) => a + b, 0)).toBeCloseTo(100)
    expect(p.who[2]).toEqual([town.hh[8]])
    expect(p.each[2]).toBe(900)
  })
  it('knows a town the player runs from one with a leader', () => {
    expect(R.isYours('grows')).toBe(true)
    town.ai.push({ t: 4, s: 4, ok: true, ch: [], why: '', short: '', mine: true })
    expect(R.isYours('grows')).toBe(true)
    town.ai.push({ t: 4, s: 4, ok: true, ch: [], why: '', short: '', mine: false })
    expect(R.hasLeader('grows')).toBe(true)
  })
})
