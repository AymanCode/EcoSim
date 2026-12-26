import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { LOOKING, NOT_WORKING, NO_HOME, UNABLE } from '../../codes.js'
import { growingTown } from './growing.js'
import { openStage } from './stage.js'
import { glideOn, inTurn } from '../crowd.js'

const role = (town, i, k) => {
  const j = town.folk.J[i * town.steps + k]
  return j < NOT_WORKING ? 'S' + town.firms[j].id : j === UNABLE ? 'ill' : j === LOOKING ? 'seek' : 'gone'
}

describe('a turn every few pictures', () => {
  const someone = () => ({ x: 0, y: 0, size: 1, fade: 0 })
  // `way` is where each turn takes them
  const play = (p, turns, way) => {
    const seen = []
    for (let i = 0; i < way.length * turns; i++) {
      if (i % turns) glideOn(p)
      else inTurn(p, turns, () => way[i / turns](p))
      seen.push([p.x, p.y])
    }
    return seen
  }
  test('is walked in equal steps and ends where it should', () => {
    const p = someone(),
      starts = [],
      on = (q) => {
        starts.push(q.x)
        q.x += 1
      },
      seen = play(p, 4, [on, on, on])
    seen.forEach(([x], i) => expect(x).toBeCloseTo((i + 1) / 4))
    expect(starts).toEqual([0, 1, 2])
  })
  test('an early turn goes on from the real spot, without a hop', () => {
    const p = someone()
    inTurn(p, 4, (() => (p.x += 1)))
    expect(p.x).toBeCloseTo(0.25)
    inTurn(p, 4, () => {
      expect(p.x).toBe(1)
      p.x += 0.2
    })
    expect(p.x).toBeCloseTo(0.25 + 0.95 / 4)
  })
  test('somebody put elsewhere is there at once', () => {
    const p = someone()
    inTurn(p, 4, () => (p.x += 20))
    expect(p.x).toBe(20)
    inTurn(p, 4, () => (p.x += 1))
    p.x = 7
    glideOn(p)
    expect(p.x).toBe(7)
  })
})

describe('the people of a growing town', () => {
  let stage, run, I
  beforeAll(async () => {
    stage = await openStage()
    run = growingTown()
    I = stage.show(run.town)
    stage.pass(2)
  }, 60000)
  afterAll(() => stage?.close())

  // a new reading comes in
  const land = (k) => {
    run.upTo(k)
    stage.towns.grew(run.town.id)
  }

  test('everybody is there once', () => {
    expect(I.folk).toHaveLength(run.town.n)
    expect(new Set(I.folk.map((p) => p.h.id)).size).toBe(run.town.n)
    I.folk.forEach((p, i) => expect(p.h).toBe(run.town.hh[i]))
  })

  test('a reading that lands sends people walking, and nobody jumps', () => {
    const { town, end } = run
    let moves = 0
    for (let k = town.k + 1; k <= Math.min(end, 14); k++) {
      const was = I.folk.map((p) => [p.x, p.y])
      land(k)
      stage.catchUp(town)
      stage.pass(1.5, () => {
        I.folk.forEach((p, i) => {
          const d = Math.hypot(p.x - was[i][0], p.y - was[i][1])
          if (p.size > 0.3 && p.key !== 'gone' && d > 1.6) moves++
          was[i] = [p.x, p.y]
        })
      })
      expect(I.k).toBe(k)
      I.folk.forEach((p, i) => expect(p.key).toBe(role(town, i, k)))
      const seats = I.folk.filter((p) => p.key !== 'gone').map((p) => p.key + '/' + p.slot)
      expect(new Set(seats).size).toBe(seats.length)
      const out = I.folk.filter((p) => p.tent >= 0)
      expect(new Set(out.map((p) => p.tent)).size).toBe(out.length)
      for (const p of out) expect(town.folk.X[p.i * town.steps + k] & NO_HOME).toBeTruthy()
    }
    expect(moves).toBe(0)
  }, 60000)

  test('more seats, tents and beds appear while the old ones stay', () => {
    const { town } = run,
      k = town.k + 1,
      put = (from, to, code, home) => {
        for (let i = from; i < to; i++) {
          run.all.J[i * town.steps + k] = code
          run.all.X[i * town.steps + k] = home
        }
      }
    const seats = I.sand.map((s) => [s[0], s[1]]),
      tents = Array.from({ length: 20 }, (_, j) => stage.crowd().camp(I, j))
    put(0, 200, LOOKING, NO_HOME)
    put(200, 280, UNABLE, 0)
    land(k)
    stage.catchUp(town)
    stage.pass(6)
    expect(I.sand.length).toBeGreaterThanOrEqual(200 - I.queue)
    seats.forEach((s, i) => expect([I.sand[i][0], I.sand[i][1]]).toEqual(s))
    tents.forEach((t, j) => expect(stage.crowd().camp(I, j)).toEqual(t))
    expect(I.beds.length).toBeGreaterThanOrEqual(80)
    expect(I.folk.filter((p) => p.tent >= 0)).toHaveLength(200)
    expect(I.folk.every((p) => p.key !== 'gone')).toBe(true)
  }, 60000)

  test('a year more leaves everybody where they are', () => {
    const { town } = run,
      was = I.folk.map((p) => [p.key, p.slot, p.tent]),
      mood = town.hh[5].m[town.k],
      steps = town.steps
    town.ingest({ type: 'EXTENDED', horizonTick: town.horizon + 52 })
    stage.towns.grew(town.id)
    stage.pass(1)
    expect(town.steps).toBe(steps + 13)
    expect(I.folk.map((p) => [p.key, p.slot, p.tent])).toEqual(was)
    expect(town.hh[5].m[town.k]).toBe(mood)
    expect(I.now.M[5]).toBe(mood)
  })

  test('every crate and tree keeps its own outline, so people stand clear of it', () => {
    expect(I.yardL.length).toBeGreaterThan(0)
    for (const b of I.yardL) expect(b.c * b.c + b.s * b.s).toBeCloseTo(1)
  })

  test('workers of a stall stand behind its counter', () => {
    const p = I.folk.find((q) => q.key[0] === 'S' && q.slot === 0 && !I.by[q.key.slice(1)]?.P.length)
    if (!p) return
    I.stallOf = () => ({ work: [[3, 4], [4, 4]], buy: [3, 6] })
    expect(stage.crowd().spot(I, p).slice(0, 2).map(Math.round)).toEqual([3, 4])
    I.stallOf = null
  })
})

test('in a city word goes round over several frames, and everybody hears', async () => {
  const stage = await openStage(),
    run = growingTown({ id: 'big', n: 2500, weeks: 40 }),
    I = stage.show(run.town)
  stage.pass(1)
  const k = run.town.k + 1
  run.upTo(k)
  stage.towns.grew('big')
  stage.catchUp(run.town)
  stage.pass(1 / 30)
  expect(I.todo).toBeGreaterThan(0)
  stage.pass(3)
  expect(I.todo).toBe(0)
  I.folk.forEach((p, i) => expect(p.key).toBe(role(run.town, i, k)))
  stage.close()
}, 60000)

test('a new town is set up out of sight and then shown whole', async () => {
  const stage = await openStage(),
    run = growingTown({ id: 'fresh', n: 1000, weeks: 12 }),
    seen = []
  const I = stage.show(run.town)
  stage.pass(3, () => seen.push([I.ready, I.a || 0, !!(I.folk && I.field?.done && I.cost && I.plot)]))
  const first = seen.findIndex(([, a]) => a > 0)
  expect(first).toBeGreaterThanOrEqual(0)
  for (const [, a, whole] of seen) if (a > 0) expect(whole).toBe(true)
  expect(I.ready).toBe(1)
  expect(I.folk.every((p) => p.key && p.fade !== 2)).toBe(true)
  stage.close()
}, 60000)
