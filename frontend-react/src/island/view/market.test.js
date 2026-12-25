import { describe, expect, it } from 'vitest'
import { Geo } from '../land/geo.js'
import { createMarket } from './market.js'

const STEPS = 40
const rnd = i => {
  const v = Math.sin(i * 12.9898) * 43758.5453
  return v - Math.floor(v)
}
// Shops that open and close all through the run, on both banks.
function town(n = 150) {
  const firms = []
  for (const [b, k] of ['Food', 'Services'].entries()) {
    for (let i = 0; i < n; i++) {
      const id = b * 1000 + i + 1
      const from_ = rnd(id) < 0.6 ? 0 : Math.floor(rnd(id + 0.3) * 30)
      const life = rnd(id + 0.7) < 0.6 ? STEPS : 3 + Math.floor(rnd(id + 0.1) * 20)
      const z = Array.from({ length: STEPS - from_ }, (_, j) => (j < life ? 'y' : 'x')).join('')
      firms.push({ id, n: `Shop ${id}`, k, from_, z })
    }
  }
  return firms
}
const landFor = (id, from, to) => ({ [id]: { a: Array.from({ length: STEPS }, (_, k) => (k >= from && k < to ? 20 : 0)) } })
const make = (bank, more) => createMarket({ bank, style: 'halden', house: 1, ...more })
const isOpenAt = (f, k) => k >= f.from_ && f.z[k - f.from_] !== 'x'

// A camera straight above, 30 pixels to one map unit.
const cam = (zoom = 30) => ({ px: ([x, , z]) => [500 + x * 5 * zoom, 500 + z * 5 * zoom, 10], scale: () => 5 * zoom })

// Do two turned boxes of half size (w, d) touch? Both are turned the same way.
const touch = (a, b, w, d) => {
  const yaw = Math.atan(Geo.SLOPE)
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.abs(dx * Math.cos(yaw) - dy * Math.sin(yaw)) < 2 * w - 1e-6 && Math.abs(dx * Math.sin(yaw) + dy * Math.cos(yaw)) < 2 * d - 1e-6
}

describe('who gets a stall', () => {
  it('gives every open shop without land one stall of its own, and nobody else', () => {
    const firms = town()
    const sites = { ...landFor(1, 0, STEPS), ...landFor(2, 0, STEPS) }
    for (const bank of ['Food', 'Services']) {
      const market = make(bank)
      for (const k of [0, 10, STEPS - 1]) {
        const at = market.place(k, firms, sites)
        const want = firms.filter(f => f.k === bank && isOpenAt(f, k) && !sites[f.id])
        expect([...at.keys()].sort((a, b) => a - b)).toEqual(want.map(f => f.id))
        expect(new Set(at.values()).size).toBe(want.length)
      }
    }
  })

  it('never moves a stall while others open and close', () => {
    const market = make('Food')
    const firms = town()
    let before = market.place(0, firms, {})
    for (let k = 1; k < STEPS; k++) {
      const at = market.place(k, firms, {})
      for (const [id, spot] of at) if (before.has(id)) expect(spot).toBe(before.get(id))
      // a spot that has just come free is not handed out in the same step
      const left = new Set([...before].filter(([id]) => !at.has(id)).map(([, spot]) => spot))
      for (const spot of at.values()) expect(left.has(spot)).toBe(false)
      before = at
    }
  })

  it('shows the same town whichever week is asked for first', () => {
    const firms = town()
    const straight = make('Services')
    const jumpy = make('Services')
    const want = Array.from({ length: STEPS }, (_, k) => [...straight.place(k, firms, {})])
    for (const k of [30, 4, 39, 12, 0]) expect([...jumpy.place(k, firms, {})]).toEqual(want[k])
  })

  it('takes in shops that are added to a live town', () => {
    const firms = town(20)
    const market = make('Food')
    const before = new Map(market.place(5, firms, {}))
    firms.push({ id: 9001, n: 'New shop', k: 'Food', from_: 6, z: 'y'.repeat(20) })
    const at = market.place(6, firms, {})
    expect(at.has(9001)).toBe(true)
    for (const [id, spot] of before) if (at.has(id)) expect(at.get(id)).toBe(spot)
    expect(market.at(9001, 6).firm.n).toBe('New shop')
  })

  it('does not exist while every shop has land', () => {
    const firms = [{ id: 1, n: 'One', k: 'Food', from_: 0, z: 'y'.repeat(STEPS) }]
    const market = make('Food')
    market.place(5, firms, landFor(1, 0, STEPS))
    const patch = Geo.banks('halden').Food
    expect(market.ground(5)).toMatchObject({ depth: 0, on: 0 })
    expect(market.trim(patch, 5)).toBe(patch)
    expect(market.solids(5)).toEqual([])
    expect(market.label({ cam: cam(), f: 5, box: [0, 0, 1000, 1000] })).toEqual([])
    let shapes = 0
    market.draw({ put: () => shapes++ }, 5, { brand: () => ({}) })
    expect(shapes).toBe(0)
  })
})

describe('where stalls stand', () => {
  for (const style of Object.keys(Geo.FORM)) for (const bank of ['Food', 'Services']) {
    it(`keeps 150 stalls apart, dry and off the streets: ${style}, ${bank}`, () => {
      const marks = [{ x: 14, y: bank === 'Food' ? -11 : 34, r: 2 }]
      const market = make(bank, { style, marks })
      const firms = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, n: `S${i}`, k: bank, from_: 0, z: 'yyyy' }))
      market.place(1, firms, {})
      const list = market.stalls(1)
      expect(list).toHaveLength(150)
      const { line, from, to } = market.ground(1)
      list.forEach((a, i) => {
        for (let j = 0; j < i; j++) expect(touch(a, list[j], 0.4 * market.size, 0.31 * market.size)).toBe(false)
        const off = a.y - Geo.midY(a.x)
        expect(bank === 'Food' ? -off - Geo.NORTH : off - Geo.GREEN).toBeGreaterThan(0.31 * market.size)
        expect(off).toBeGreaterThan(line + 0.31 * market.size)
        expect(a.x).toBeGreaterThan(from)
        expect(a.x).toBeLessThan(to)
        if (bank === 'Food') expect(Geo.lane(a.x)).toBeGreaterThan(1)
        expect(Math.hypot(a.x, a.y)).toBeLessThan(Geo.outR(style, Math.atan2(a.y, a.x)) * 0.93)
        expect(Math.hypot(a.x - marks[0].x, a.y - marks[0].y)).toBeGreaterThan(marks[0].r)
      })
      // the shops with land are left with most of the bank, in one piece
      const patch = Geo.banks(style)[bank]
      expect(Geo.area(market.trim(patch, 1)) / Geo.area(patch)).toBeGreaterThan(0.7)
      for (const s of list) expect(Geo.inside(market.trim(patch, 1), s.x, s.y)).toBe(false)
    })
  }
})

describe('between two readings', () => {
  const firms = [
    { id: 1, n: 'Mover', k: 'Food', from_: 0, z: 'y'.repeat(STEPS) },
    { id: 2, n: 'Stays', k: 'Food', from_: 0, z: 'y'.repeat(STEPS) },
  ]

  it('hands a shop over from stall to land and back without a gap or a jump', () => {
    const market = make('Food')
    market.place(STEPS - 1, firms, landFor(1, 5, 20))
    expect(market.landSize(1, 4)).toBe(0)
    expect(market.landSize(1, 5)).toBe(1)
    expect(market.landSize(1, 19)).toBe(1)
    expect(market.landSize(1, 20)).toBe(0)
    expect(market.stallSize(2, 4.5)).toBe(1)
    for (const start of [4, 19]) {
      let was = market.stallSize(1, start)
      for (let u = 0.02; u <= 1.0001; u += 0.02) {
        const now = market.stallSize(1, start + u)
        expect(Math.abs(now - was)).toBeLessThan(0.06)
        expect(now + market.landSize(1, start + u)).toBeCloseTo(1)
        was = now
      }
    }
  })

  it('grows and shrinks the ground without a jump, always under the stalls that stand', { timeout: 20000 }, () => {
    const market = make('Food')
    market.place(STEPS - 1, town(), {})
    let was = market.ground(0)
    for (let f = 0.02; f < STEPS - 1; f += 0.02) {
      const now = market.ground(f)
      expect(Math.abs(now.depth - was.depth)).toBeLessThan(0.3)
      for (const s of market.stalls(f)) {
        expect(-(s.y - Geo.midY(s.x)) - Geo.NORTH + 0.31 * market.size * s.size).toBeLessThan(now.depth + 0.02)
      }
      was = now
    }
  })

  it('keeps emptied ground for a while', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, n: `S${i}`, k: 'Food', from_: 0, z: i ? 'yyyyy' + 'x'.repeat(20) : 'y'.repeat(25) }))
    const market = make('Food')
    market.place(12, many, {})
    expect(market.ground(6).line).toBe(market.ground(4).line)
    expect(market.ground(8).depth).toBeLessThan(market.ground(4).depth)
  })
})

describe('tapping, walking and naming', () => {
  const firms = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, n: `S${i}`, k: 'Services', from_: 0, z: 'yyyy' }))
  const market = make('Services')
  market.place(1, firms, {})
  const screen = (x, y, zoom = 30) => [500 + x * zoom, 500 + y * zoom]

  it('finds the shop under a tap, the nearest one beside it, and nothing further off', () => {
    for (const s of market.stalls(1)) expect(market.pick(...screen(s.x, s.y), { cam: cam(), f: 1 }).id).toBe(s.id)
    const end = market.stalls(1).reduce((a, b) => (b.x > a.x ? b : a))
    const [x, y] = screen(end.x, end.y, 8)
    expect(market.pick(x + 15, y, { cam: cam(8), f: 1 }).id).toBe(end.id)
    expect(market.pick(x + 60, y, { cam: cam(8), f: 1 })).toBe(null)
    expect(market.pick(x, y, { cam: cam(8), f: 1, finger: 0 }).id).toBe(end.id)
    expect(market.pick(x + 15, y, { cam: cam(8), f: 1, finger: 0 })).toBe(null)
  })

  it('leaves the counter front and the place behind it free to stand on', () => {
    const walls = market.solids(1)
    const inWall = ([x, y], r) => walls.some(b => {
      const dx = x - b.x
      const dy = y - b.y
      return Math.abs(dx * b.c - dy * b.s) < b.w + r && Math.abs(dx * b.s + dy * b.c) < b.d + r
    })
    for (const d of market.doors(1)) {
      for (const p of [d.buy, ...d.way, ...d.work]) expect(inWall(p, 0.06)).toBe(false)
      const s = market.at(d.id, 1)
      expect((d.buy[0] - s.x) * d.faces[0] + (d.buy[1] - s.y) * d.faces[1]).toBeGreaterThan(0)
    }
  })

  it('says one name from far away and shop names close up, never on top of each other', () => {
    const box = [0, 0, 1000, 1400]
    const far = market.label({ cam: cam(9), f: 1, box })
    expect(far.map(n => [n.text, n.sub, n.a])).toEqual([['Services market', '150 stalls', 1]])
    const near = market.label({ cam: cam(60), f: 1, box: [0, 0, 1000, 2600] })
    expect(near.length).toBeGreaterThan(3)
    expect(near.every(n => n.firm && n.text === n.firm.n)).toBe(true)
    near.forEach((a, i) => near.slice(0, i).forEach(b => expect(Math.abs(a.x - b.x) > 40 || Math.abs(a.y - b.y) >= 28).toBe(true)))
  })
})
