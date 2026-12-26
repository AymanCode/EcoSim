import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { stepsFor } from '../../codes.js'

let core, clock, towns, T, FID

const KEYS = 'out pay mood hall sales open weak help lo late pf work ill'.split(' ')
const folkOf = (n, steps, old, was = 0) => {
  const make = (Type, key, v) => {
    const a = new Type(n * steps).fill(v)
    if (old) for (let i = 0; i < n; i++) a.set(old[key].subarray(i * was, (i + 1) * was), i * steps)
    return a
  }
  return {
    ids: [1, 2, 3],
    ages: [30, 40, 50],
    rent: [5, 5, 5],
    J: make(Uint16Array, 'J', 0),
    E: make(Uint8Array, 'E', 80),
    M: make(Uint8Array, 'M', 60),
    C: make(Uint32Array, 'C', 100),
    W: make(Uint16Array, 'W', 300),
    O: make(Uint16Array, 'O', 0),
    X: make(Uint8Array, 'X', 0),
  }
}
function town(id, horizon, live = 0) {
  const steps = stepsFor(horizon),
    t = {
      id,
      name: id,
      rule: '',
      n: 3,
      horizon,
      steps,
      recorded: false,
      live: -1,
      k: -1,
      done: false,
      pol: { ...core.USUAL },
      pt: [[1, { ...core.USUAL }]],
      w: Object.fromEntries(KEYS.map((k) => [k, []])),
      firms: [{ id: 7, n: 'Corner Shop', k: 'Food', b: 0, from_: 0, st: [], cash: [], rv: [], pr: [], pf: [], z: '' }],
      ai: [],
      folk: folkOf(3, steps),
    }
  upTo(t, live)
  return t
}
// Weeks arrive in a town, up to and including week index `live`.
function upTo(t, live) {
  for (let w = t.live + 1; w <= live; w++) for (const k of KEYS) t.w[k][w] = w
  t.live = live
  t.k = Math.floor((live + 1) / 4)
  const f = t.firms[0]
  while (f.st.length <= t.k) {
    for (const k of ['st', 'cash', 'rv', 'pr', 'pf']) f[k].push(1)
    f.z += 'y'
  }
}
function longer(t, weeks) {
  const was = t.steps
  t.horizon += weeks
  t.steps = stepsFor(t.horizon)
  t.done = false
  t.folk = folkOf(t.n, t.steps, t.folk, was)
}
const DT = 1 / 60
const play = (seconds, each) => {
  for (let i = 0; i < seconds * 60; i++) {
    each?.(i * DT)
    clock.step(DT)
  }
}

beforeAll(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('location', { hash: '' })
  core = await import('../core.js')
  ;({ towns, T, FID } = await import('../towns.js'))
  clock = core.clock
})
beforeEach(() => clock.reset())
afterEach(() => towns.list().forEach((t) => towns.remove(t.id)))

describe('the clock of a live town', () => {
  test('starts running, glides between readings and never says the page is behind', () => {
    const t = towns.add(town('mine', 52, 0))
    clock.watch(['mine'])
    expect([clock.on, clock.t, clock.last]).toEqual([true, 0, 51])
    upTo(t, 3)
    let was = 0
    play(30, (s) => {
      if (s > 1 && t.live < 47 && clock.live > t.live - 3) upTo(t, t.live + 4)
      expect(clock.live).toBeLessThanOrEqual(t.live)
      expect(clock.t - was).toBeLessThan(0.06)
      expect(clock.back).toBe(false)
      was = clock.t
    })
    expect(clock.t).toBe(47)
  })
  test('a slow server gives a slow town that hardly stands still', () => {
    const t = towns.add(town('mine', 260, 3))
    clock.watch(['mine'])
    let next = 6,
      still = 0,
      was = 0
    play(80, (s) => {
      if (s >= next) {
        upTo(t, t.live + 4)
        next += 6
      }
      if (s > 30 && clock.t === was) still += DT
      was = clock.t
    })
    expect(still).toBeLessThan(5)
    expect(t.live - clock.t).toBeLessThanOrEqual(4)
  })
  test('holding the server at 8 weeks ahead never leaves both waiting for the other', () => {
    const t = towns.add(town('mine', 104, 0))
    let sent = 1,
      holding = false,
      week = 0
    clock.watch(['mine'])
    const stop = clock.onWeek((w) => (week = w))
    play(70, () => {
      const ahead = sent - 1 - week
      holding = holding ? ahead >= 4 : ahead > 8
      if (!holding && sent < 104) sent++
      if (sent % 4 === 0 && sent - 1 > t.live) upTo(t, sent - 1)
      if (sent === 104) t.done = true
    })
    expect(clock.t).toBe(103)
    expect(week).toBe(103)
    expect([clock.on, clock.done]).toEqual([false, true])
    stop()
  })
  test('pausing and looking back leave the shown week where it was', () => {
    const t = towns.add(town('mine', 104, 39)),
      heard = vi.fn()
    clock.watch(['mine'])
    clock.onWeek(heard)
    clock.on = false
    upTo(t, 47)
    play(3)
    expect(clock.live).toBe(39)
    clock.set(20, true)
    expect(clock.back).toBe(true)
    clock.follow()
    expect([clock.t, clock.on]).toEqual([39, true])
    expect(heard.mock.calls).toEqual([[39]])
    play(1)
    expect(heard.mock.calls.length).toBeGreaterThan(1)
  })
  test('a run that ends early, or between two readings, is finished at its newest week', () => {
    const t = towns.add(town('mine', 50, 43))
    clock.watch(['mine'])
    upTo(t, 47)
    play(5)
    expect([clock.t, clock.done, clock.on]).toEqual([47, false, true])
    t.done = true
    clock.step(DT)
    expect([clock.last, clock.done, clock.on]).toEqual([47, true, false])
  })
  test('goes on by itself when a year is added at the end', () => {
    const t = towns.add(town('mine', 52, 51))
    t.done = true
    clock.watch(['mine'])
    clock.on = true
    clock.step(DT)
    expect(clock.on).toBe(false)
    longer(t, 52)
    towns.grew('mine')
    upTo(t, 55)
    play(1)
    expect([clock.last, clock.on]).toEqual([103, true])
    expect(clock.t).toBeGreaterThan(51)
  })
  test.each([
    ['at the last week', ['mine'], 51, true],
    ['looking back', ['mine'], 47, false],
    ['in a paused comparison', ['mine', 'other'], 51, false],
  ])('adding a year while %s', (_, ids, week, resume) => {
    const t = towns.add(town('mine', 52, 51))
    t.done = true
    towns.add(town('other', 104, 55))
    clock.watch(ids)
    clock.set(week, true)
    longer(t, 52)
    upTo(t, 55)
    play(1)
    expect(clock.on).toBe(resume)
    if (resume) expect(clock.t).toBeGreaterThan(week)
    else expect(clock.t).toBe(week)
  })
  test('keeps its place while other towns are on screen', () => {
    const t = towns.add(town('mine', 104, 20))
    clock.watch(['mine'])
    clock.watch(['salt'])
    expect([clock.live, clock.last, clock.feed]).toEqual([156, 259, null])
    upTo(t, 27)
    clock.watch(['mine'])
    expect([clock.live, clock.t]).toEqual([20, 20])
  })
  test('two towns stay inside what both have, a recorded one included', () => {
    towns.add(town('mine', 520, 27))
    const old = town('old', 260, 259)
    towns.add(Object.assign(old, { recorded: true, done: true }))
    clock.watch(['old', 'mine'])
    expect([clock.live, clock.last]).toEqual([27, 259])
    const b = towns.add(town('b', 520, 23))
    clock.watch(['mine', 'b'])
    expect([clock.live, clock.last]).toEqual([23, 519])
    upTo(b, 31)
    clock.on = true
    play(5)
    expect(clock.live).toBe(27)
  })
  test.each([true, false])('returns to the longer town after a comparison, playing: %s', (playing) => {
    const long = towns.add(town('long', 156, 87))
    const short = towns.add(town('short', 52, 51))
    short.done = true
    clock.watch(['long'])
    long.ai.push({ t: 70, s: 70, ok: true, mine: true, ch: [['land_tax', 0.04, 0.1]] })
    towns.grew('long')
    if (!playing) clock.toggle()

    clock.watch(['short', 'long'])
    clock.step(DT)
    expect([clock.t, clock.live, clock.last, clock.on]).toEqual([51, 51, 51, false])
    expect(core.ruleNow('long')).toContain('changed since')
    clock.watch(['long'])
    expect([clock.t, clock.live, clock.last, clock.on]).toEqual([87, 87, 155, playing])
    clock.watch([])
    expect(core.ruleNow('long')).toContain('changed since')
    expect(core.ruleNow('short')).not.toContain('changed since')
  })
})

describe('what is read stops at the newest week', () => {
  test('averages, counts and gaps', () => {
    const t = towns.add(town('mine', 104, 7))
    expect(core.avg('mine', 'pay', 40)).toBe(5.5)
    expect(core.wk('mine', 'pay', 40)).toBe(7)
    t.folk.J.fill(65535, 3, 27)
    expect(core.count('mine', 100, 'w')).toBe(3)
    expect(core.hv(t.hh[0], 'c', 100)).toBe(100)
    // no town with fixed rules is loaded: measured against its own week of the change
    expect(core.since('mine', 3, 99)).toMatchObject({ t: 7, weeks: 4, work: [3, 3], pay: [5.5, 1.5] })
  })
  test('a change dated ahead of the readings is filled in once they arrive', () => {
    const t = towns.add(town('mine', 104, 3))
    t.ai.push({ t: 6, s: 6, why: '', short: '', ok: true, mine: true, ch: [['wage_tax_rate', 0.15, 0.2]] })
    towns.grew('mine')
    const [d] = core.decisionsOf('mine')
    expect(d.s.out).toBe(3)
    upTo(t, 7)
    towns.grew('mine')
    expect(core.decisionsOf('mine')[0]).toBe(d)
    expect(d.s.out).toBe(5)
  })
  test('shows all applied live rules in their setup units, at the week they took effect', () => {
    const t = towns.add(town('mine', 104, 12))
    t.pt[0][1] = {
      ...t.pol, land_tax: 0.04, surplus_distribution: 'off', investment_tax_rate: 0.1, technology_spending: 'none',
      price_stabilization_target: 'food', price_stabilization_level: 'soft',
    }
    const first = { ...t.pt[0][1], land_tax: 0.1 }
    const second = { ...first, surplus_distribution: 'on', investment_tax_rate: 0.173, technology_spending: 'medium', price_stabilization_target: 'services' }
    t.pt.push([6, first], [9, second])
    t.pol = second
    t.ai.push(
      { t: 5, s: 5, ok: true, mine: true, ch: [['land_tax', 0.04, 0.1]] },
      { t: 8, s: 8, ok: true, mine: true, ch: [
        ['surplus_distribution', 'off', 'on'], ['investment_tax_rate', 0.1, 0.173],
        ['technology_spending', 'none', 'medium'], ['price_stabilization_target', 'food', 'services'],
      ] },
    )
    towns.grew('mine')

    const [land, other] = core.decisionsOf('mine')
    expect(land).toMatchObject({ kept: false, from: '4¢ a space', to: '10¢ a space' })
    expect(other.list.map(({ noun, from, to }) => [noun, from, to])).toEqual([
      ['Sharing spare money', 'Kept', 'Shared'],
      ['Tax on shop upgrades', '10%', '17.3%'],
      ['Better goods', 'None', '$500 a week'],
      ['Price rises', '3% a week · Food', '3% a week · Services'],
    ])
    const values = (week, max) => Object.fromEntries(core.rulesOf('mine', max, week).map(({ k, f }) => [k, f[2]]))
    expect(values(4, 8)).not.toHaveProperty('land_tax')
    expect(values(5, 8)).toMatchObject({ land_tax: '10¢ a space', price_stabilization: '3% a week · Food' })
    expect(values(8, 8)).toMatchObject({ surplus_distribution: 'Shared', technology_spending: '$500 a week' })
    expect(core.rulesOf('mine', 2, 8)).toHaveLength(2)
  })
})

test('adding a year gives the same people their new readings', () => {
  const t = towns.add(town('mine', 8, 7)),
    h = t.hh[1]
  expect(h.s).toBe('www')
  longer(t, 52)
  towns.grew('mine')
  upTo(t, 11)
  t.folk.J[t.steps + 3] = 65535
  towns.grew('mine')
  expect(t.hh[1]).toBe(h)
  expect(h.J).toHaveLength(t.steps)
  expect(h.s.slice(0, 4)).toBe('wwwl')
  expect(t.firms[0].sh).toHaveLength(t.steps)
  expect(FID.mine[7]).toBe(T('mine').firms[0])
})

test('a town made at run time has an address, dashes and all', () => {
  towns.add(town('live-1-1', 52, 3))
  towns.add(town('live-1-2', 52, 3))
  const at = (hash) => {
    location.hash = hash
    return core.parse()
  }
  expect(at('#live-1-2')).toMatchObject({ v: 'place', a: 'live-1-2' })
  expect(at('#compare-live-1-1-live-1-2')).toEqual({ v: 'compare', a: 'live-1-1', b: 'live-1-2' })
  expect(at('#compare-halden-live-1-1')).toEqual({ v: 'compare', a: 'halden', b: 'live-1-1' })
  expect(at('#leaders-saver')).toMatchObject({ v: 'leaders', a: 'L_saver' })
  expect(at('#live-9-9')).toEqual({ v: 'places' })
  expect(at('')).toEqual({ v: 'places' })
})
