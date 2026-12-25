import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { GONE, NOT_WORKING, stepsFor, tickOfStep } from '../../codes.js'

let core, towns, T, FID, fromFile

const file = (id) => JSON.parse(readFileSync(`public/island/${id}.json`, 'utf8'))

// A small town that is still running: 60 weeks planned, `live` of them in.
function running(id, live) {
  const horizon = 60,
    steps = stepsFor(horizon),
    k = Math.floor((live + 1) / 4),
    n = 3,
    arr = (Type, v) => new Type(n * steps).fill(v)
  const week = (v) => Array(live + 1).fill(v)
  const keys = 'out pay mood food pf ph ps hall sales open weak nohome wages wtax tax help rent late card'.split(' ')
  return {
    id,
    name: '<b>Mine</b>',
    rule: 'My rules',
    n,
    seed: 1,
    horizon,
    steps,
    recorded: false,
    live,
    k,
    done: false,
    pol: { ...core.USUAL },
    pt: [[1, { ...core.USUAL }]],
    w: Object.fromEntries([...keys, 'mid', 'lo', 'hi', 'top', 'bot', 'work', 'ill'].map((key) => [key, week(10)])),
    g: {},
    firms: [
      {
        id: 7,
        n: 'Corner Shop',
        k: 'Food',
        b: 0,
        from_: 0,
        st: [2, 2],
        cash: [1, 1],
        rv: [30, 30],
        pr: [1, 1],
        pf: [0, 0],
        z: 'yy',
      },
      { id: 9, n: 'Big Shop', k: 'Food', b: 0, from_: 1, st: [1], cash: [1], rv: [90], pr: [1], pf: [0], z: 'g' },
    ],
    ev: [],
    loan: [],
    shock: [],
    ai: [],
    folk: {
      ids: [1, 2, 3],
      ages: [30, 40, 50],
      rent: [5, 5, 5],
      J: arr(Uint16Array, 0),
      E: arr(Uint8Array, 80),
      M: arr(Uint8Array, 60),
      C: arr(Uint32Array, 100000),
      W: arr(Uint16Array, 300),
      O: arr(Uint16Array, 0),
      X: arr(Uint8Array, 0),
    },
    sites: {},
  }
}

beforeAll(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  core = await import('../core.js')
  ;({ towns, T, FID } = await import('../towns.js'))
  ;({ fromFile } = await import('../recorded.js'))
}, 60_000) // the first import can be slow on a busy machine
afterEach(() => towns.list().forEach((t) => towns.remove(t.id)))

describe('a recorded town', () => {
  test('unpacks into the shape in docs/ISLAND.md', () => {
    const t = towns.add(fromFile(file('salt')))
    expect(t).toMatchObject({ name: 'Saltmere', horizon: 260, steps: 66, live: 259, k: 65, recorded: true, done: true })
    expect(t.folk.J).toBeInstanceOf(Uint16Array)
    expect(t.folk.C).toBeInstanceOf(Uint32Array)
    expect(t.folk.J.length).toBe(t.n * t.steps)
    expect(t.hh).toHaveLength(t.n)
    // every job is a shop of this town or one of the shared codes, and all of them were read
    for (const j of t.folk.J) expect(j < t.firms.length || j >= GONE).toBe(true)
    expect(t.w.ill.at(-1)).toBeCloseTo((core.count('salt', 259, 'o') / t.n) * 100, 0)
  })
  test('has its decisions ready, as text', () => {
    towns.add(fromFile(file('salt')))
    const D = core.decisionsOf('salt')
    expect(D.length).toBeGreaterThan(5)
    expect(D.map((d) => d.i)).toEqual(D.map((_, i) => i))
    expect(D[0].list[0].noun).toBeTruthy()
  })
})

describe('a running town', () => {
  test('grows in place: shares, people and decisions follow', () => {
    const t = towns.add(running('mine', 4)),
      sh = t.firms[0].sh,
      h = t.hh[0]
    expect(sh[0]).toBeCloseTo(60 / 150)
    expect(h.s[1]).toBe('w')
    expect(FID.mine[9].n).toBe('Big Shop')

    // week 8 arrives: the first shop has closed, a new one opens, and somebody lost their job
    for (const key in t.w) t.w[key].push(10, 10, 10, 10)
    t.live = 8
    t.k = 2
    t.firms[0].z += 'x'
    for (const key of ['st', 'cash', 'rv', 'pr', 'pf']) t.firms[0][key].push(0)
    for (const key of ['st', 'cash', 'rv', 'pr', 'pf']) t.firms[1][key].push(5)
    t.firms[1].z += 'g'
    t.firms.push({ id: 12, n: 'New', k: 'Food', b: 0, from_: 2, st: [1], cash: [1], rv: [5], pr: [1], pf: [0], z: 'g' })
    t.folk.J[2] = 65535
    t.ai.push({
      t: 7,
      s: 7,
      why: '<img src=x>',
      ok: true,
      short: 'a & b',
      mine: true,
      ch: [['wage_tax_rate', 0.15, 0.2]],
    })
    const heard = vi.fn(),
      stop = towns.on(heard)
    towns.grew('mine')
    stop()

    expect(heard).toHaveBeenCalledWith('grew', 'mine')
    expect(t.firms[0].sh).toBe(sh)
    expect(sh[2]).toBe(0)
    expect(h.s[2]).toBe('l')
    expect(FID.mine[12].n).toBe('New')
    const [d] = core.decisionsOf('mine')
    expect(d).toMatchObject({ i: 0, t: 7, mine: true, lever: 'Tax on pay' })
    // words from outside never arrive as markup, and come back whole as plain text
    expect(d.why).not.toContain('<')
    expect(core.plain(d.why)).toBe('<img src=x>')
    towns.grew('mine')
    expect(core.decisionsOf('mine')).toHaveLength(1)
  })
  test('nothing reads past the newest week', () => {
    const t = towns.add(running('mine', 4))
    t.folk.C.fill(0, 2, 3)
    expect(core.wk('mine', 'pay', 4.7)).toBe(10)
    expect(core.hv(t.hh[0], 'c', 4.9)).toBe(100000)
    expect(core.life(t.hh[0])).toEqual([{ a: 0, b: 2, s: 'w', sec: 'f' }])
  })
  test('sets how long the clock is and how far it goes', () => {
    const { clock } = core
    clock.reset()
    towns.add(fromFile(file('salt')))
    clock.watch(['salt'])
    expect([clock.last, clock.live]).toEqual([259, 156])
    const t = towns.add(running('mine', 4))
    clock.watch(['mine'])
    expect([clock.last, clock.live, clock.t]).toEqual([59, 4, 4])
    t.live = 9
    expect(clock.newest()).toBe(9)
    clock.watch(['salt'])
    expect([clock.last, clock.live]).toEqual([259, 156])
  })
})

test('the codes leave room for every shop and count weeks as the simulator does', () => {
  expect(NOT_WORKING).toBeGreaterThan(250)
  expect([0, 1, 2].map(tickOfStep)).toEqual([1, 4, 8])
  expect([0, 2, 3, 6, 7, 259].map(core.stepOf)).toEqual([0, 0, 1, 1, 2, 65])
})
