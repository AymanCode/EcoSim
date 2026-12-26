import { afterAll, beforeAll, expect, test } from 'vitest'
import { growingTown } from './growing.js'
import { openStage } from './stage.js'

let stage, island
beforeAll(async () => {
  stage = await openStage()
  island = stage.show(growingTown({ id: 'crossing', n: 2501, weeks: 12 }).town)
  stage.pass(2)
}, 60000)
afterAll(() => stage.close())

// Use real crowd turns, but isolate one obstacle and one walker between two of their turns.
function street(x, y, dx, dy) {
  const I = { ...island, frame: 4000, tall: 1.87, p: 0.0878, fair: [], rails: [], shops: [], folk: island.folk.slice() }
  I.solid = { ...I.solid, A: [], B: [], D: [], Y: null }
  const p = I.folk[0] = {
    ...I.folk[0], st: 'go', x, y, size: 1, fade: 0, ghost: 0, ride: 0, on: true,
    glide: { x, y, toX: x + dx * 7, toY: y + dy * 7, dx, dy, left: 7 },
  }
  const step = () => {
    I.farmV++
    stage.crowd().step(I, 1 / 30, I.kk, false, 1)
  }
  return { I, p, step }
}

test('a shop cannot overtake the walker beside it between turns', () => {
  // First seven pictures of person 2884 at week 13.4 in a made-up city.
  const { I, p, step } = street(-14.786, -12.1731, -0.0074, 0.0086)
  const s = { f: { id: 31 }, slot: 7, m: 0.19954, by: -11.71, box: [], bays: new Map([['0,0', 1]]) }
  I.shops = [s]
  for (const x of [-14.1683, -14.1904, -14.2124, -14.2309, -14.2532, -14.2753, -14.3053]) {
    s.bx = x
    const old = p.x
    step()
    expect(p.x).toBeLessThan(x - 0.6085)
    expect(Math.abs(p.x - old)).toBeLessThan(0.2)
    expect(p.fade).toBe(0)
  }
  expect(p.y).toBeGreaterThan(-12.17)
})

test('a fence can pass the old position in a single frame, but cannot change sides', () => {
  const { I, p, step } = street(2, 3, 0.04, 0.02)
  I.rails = [[2.25, 3, 0, 1, 3, 1, 0.05]]
  step()
  I.rails[0][0] = 1.9
  step()
  expect(p.x).toBeLessThan(1.85)
  expect(p.x).toBeGreaterThan(1.55)
  expect(p.y).toBeGreaterThan(3)
})

test('at a moving corner a worker stays clear of both panels', () => {
  const { I, p, step } = street(-19.471, -23.692, 0, 0)
  p.st = 'work'
  I.rails = [
    [-20.06, -24.557, 0.637, 0.771, 2.268, 1, 0.048],
    [-19.554, -22.51, -0.181, 0.984, 2.386, 1, 0.048],
  ]
  step()
  I.rails = [
    [-20.447, -24.649, 0.637, 0.771, 2.386, 1, 0.048],
    [-19.812, -22.446, -0.181, 0.984, 2.386, 1, 0.048],
    [-19.642, -23.674, 0.637, 0.771, 0.142, 1, 0.048],
  ]
  step()
  for (const [x, y, sx, sy, , , w] of I.rails.slice(0, 2))
    expect((p.x - x) * sy - (p.y - y) * sx).toBeLessThan(-w)
  expect(Math.hypot(p.x + 19.471, p.y + 23.692)).toBeLessThan(0.65)
})

test('two distant workers pressed into one spot take different steps', () => {
  const { I, p, step } = street(2, 3, 0, 0)
  I.folk[1] = { ...p, i: 1, glide: null }
  step()
  expect(Math.hypot(p.x - 2, p.y - 3)).toBeGreaterThan(0)
})

test('a retiring bay keeps its walkway until the last solid frame', async () => {
  const { Land } = await import('../land.js')
  const { I } = street(35.49, -18.43, 0, 0)
  // The outer bay shrinks toward the shop, but it still blocks the walk.
  const s = {
    P: [[34.6, -25], [46, -25], [46, -13], [34.6, -13]], area: 136, fit: 1, g: 0,
    f: { id: 4 }, slot: 93, m: 0.2, bx: 39.73, by: -18.27, box: [39.73, -18.785, 0.6, 0.65],
    bays: new Map([['0,0', 1], ['-3,0', 0.1]]),
  }
  I.shops = [s]
  const closesGap = () => {
    Land.fences(I, { put() {} }, { far: true })
    expect(I.rails.length).toBeGreaterThan(0)
    return I.rails.some(([x, y, , , l]) => x < 36 && Math.abs(y + 18.43) < l / 2)
  }
  expect(closesGap()).toBe(false)
  s.bays.delete('-3,0')
  expect(closesGap()).toBe(true)
})

test('a doorway does not let someone walk through a nearby fence', () => {
  const { I, p, step } = street(2, 3, 0.04, 0.02)
  I.rails = [[2.1, 3, 0, 1, 3, 1, 0.05]]
  p.sill = { s: { slot: 1 } }
  p.ghost = 1
  for (let i = 0; i < 6; i++) step()
  expect(p.x).toBeLessThan(2.05)
})

test('a walker can still enter their own shop through its doorway', () => {
  const { I, p, step } = street(2, 3.25, 0, -0.08)
  const s = { f: { id: 31 }, slot: 7, m: 0.2, bx: 1.6, by: 3, box: [], bays: new Map([['0,0', 1]]) }
  I.shops = [s]
  p.sill = { s }
  p.ghost = 1
  for (let i = 0; i < 6; i++) step()
  expect(p.y).toBeCloseTo(2.77)
})

test('a new job while the worker is still visible cannot pull them to the old shop’s new door', () => {
  const { I, p } = street(2, 3, 0, 0)
  I.by = { 31: { bx: 8, by: 3, m: 0.2, box: [] } }
  p.st = 'in'
  p.room = ['S', 31]
  stage.crowd().send(I, p, 1, 3, null, 'work')
  expect([p.x, p.y, p.size]).toEqual([2, 3, 1])
  expect(p.ghost).toBe(0)
  expect(p.st).toBe('go')
})
