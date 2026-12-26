import { describe, expect, it } from 'vitest'
import { Geo } from './geo.js'
import { BOARDED, MOST, between, boarded, castOf, freeSlot, landAt, landBanks, roomFor, standNear, straight, stepTo, windowAt } from './growing.js'
import { createLandPlan } from './plan.js'

const shop = (from_, z, share) => ({ f: { from_, z }, share, bays: new Map() })

describe('the readings round a week', () => {
  it('goes through every reading at its own week', () => {
    for (const [t, k] of [[0, 0], [3, 1], [7, 2], [11, 3]]) {
      const b = between(t, 9)
      expect(b.k + b.u).toBeCloseTo(k)
    }
  })
  it('never looks past the newest reading', () => {
    for (let last = 0; last < 5; last++) for (let t = 0; t < 40; t += 0.7) {
      const b = between(t, last)
      expect(b.k1).toBeLessThanOrEqual(last)
      expect(b.k + b.u).toBeLessThanOrEqual(last)
    }
  })
  it('does not move when a new reading lands', () => {
    for (const last of [0, 1, 2, 7]) {
      const t = last === 0 ? 0 : last * 4 - 1
      const a = between(t, last), b = between(t, last + 1)
      expect(a.k + a.u).toBeCloseTo(b.k + b.u)
    }
  })
})

describe('closed shops', () => {
  const f = { from_: 2, z: 'yyyxxxxxxxx' }
  it('are boarded up for a while and then cleared', () => {
    expect(boarded(f, 1)).toBe(false)
    expect(boarded(f, 4)).toBe(false)
    expect(boarded(f, 5)).toBe(true)
    expect(boarded(f, 4 + BOARDED)).toBe(true)
    expect(boarded(f, 5 + BOARDED)).toBe(false)
  })
  it('leave the cast once nothing of them stands', () => {
    const all = [shop(0, 'yyyyyyyyyyyy', Array(12).fill(20)), shop(0, 'yyxxxxxxxxxx', [20, 20, ...Array(10).fill(0)])]
    expect(castOf(all, 1, 2)).toHaveLength(2)
    expect(castOf(all, 10, 11)).toHaveLength(1)
    all[1].bays.set('0,0', 0.4)
    expect(castOf(all, 10, 11)).toHaveLength(2)
  })
})

it('plants for the weeks ahead that exist', () => {
  expect(windowAt(0, 0)).toEqual([0, 0])
  expect(windowAt(5.5, 9)).toEqual([4, 7])
  expect(windowAt(5.5, 6)).toEqual([4, 6])
})

it('gives a number again only when its shop is off the screen', () => {
  const a = {}, b = {}, held = [a, b]
  expect(freeSlot(held, 3, () => true)).toBe(2)
  expect(freeSlot(held, 3, o => o !== b)).toBe(1)
  expect(() => freeSlot(held, 2, () => true)).toThrow('More than 2')
})

describe('ground kept for the market', () => {
  const size = b => [Geo.area(b.Food), Geo.area(b.Services)]
  it('leaves a small town all of its land', () => {
    expect(landBanks('home', 1000)).toEqual(Geo.banks('home'))
  })
  it('takes a strip and never most of a bank, on every island', () => {
    for (const form of Object.keys(Geo.FORM)) for (const n of [2500, 10000]) {
      const all = size(Geo.banks(form)), left = size(landBanks(form, n))
      left.forEach((v, i) => {
        expect(v).toBeLessThan(all[i])
        expect(v / all[i]).toBeGreaterThan(0.7)
      })
    }
  })
})

describe('room for the shop itself', () => {
  const plot = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]]
  it('is drawn at full size on wide land', () => {
    expect(roomFor(plot(20, 20), 2.2).fit).toBe(1)
  })
  it('always has a spot, and never jumps while the land gets tighter', () => {
    let was = null
    for (let h = 9; h > 0.5; h -= 0.01) {
      const { fit, spots } = roomFor(plot(12, h), 2.2)
      expect(spots.length).toBeGreaterThan(2)
      const at = Geo.nearest(spots, 2, 4)
      if (was) {
        expect(Math.hypot(at[0] - was.at[0], at[1] - was.at[1])).toBeLessThan(0.1)
        expect(Math.abs(fit - was.fit)).toBeLessThan(0.02)
      }
      was = { at, fit }
    }
  })
})

describe('a shop that loses its land fast', () => {
  // The big food shop goes from 61% of all sales to 5% in one reading, on land that ends up as a strip along the shore.
  function play(form, walk) {
    const co = [1000, 1000, 1000, 817, 610, 47, 40, 35, 30], rest = [0.4, 1.7, 0.9, 0.5, 1.3, 0.7, 1.1, 0.35, 1.5]
    const plan = createLandPlan({ banks: Geo.banks(form), form, steps: co.length })
    const firms = [co, ...rest].map((_, i) => ({ id: i + 1, k: 'Food', from_: i ? 2 + (i % 3) : 0, rv: [], z: '' }))
    co.forEach((sales, k) => {
      const open = firms.filter(f => k >= f.from_)
      for (const f of open) { f.z += 'y'; f.rv.push(f.id === 1 ? sales : (1000 - sales) / 9 * rest[f.id - 2]) }
      plan.extend(k, open)
    })
    const was = new Map(), most = { hop: 0, size: 0, out: 0 }
    for (let t = 8; t < 34; t += 0.031) {
      const { k, k1, u } = between(t, co.length - 1), mix = a => a[k] + (a[k1] - a[k]) * u
      const on = firms.map(f => plan.sites[f.id]).filter(s => s && (s.a[k] > 0 || s.a[k1] > 0))
      const S = on.map(s => [s.x, s.y, mix(s.w)])
      on.forEach((s, i) => {
        const P = Geo.cell(Geo.banks(form).Food, S, i)
        if (P.length < 3) return was.delete(s)
        const old = was.get(s), now = standNear(P, 2.8, [mix(s.ax), mix(s.ay)], walk ? old : null)
        if (old) {
          most.hop = Math.max(most.hop, Math.hypot(now.at[0] - old.at[0], now.at[1] - old.at[1]))
          most.size = Math.max(most.size, Math.abs(now.fit - old.fit))
        }
        most.out = Math.max(most.out, -Geo.depth(P, now.at[0], now.at[1]))
        was.set(s, now)
      })
    }
    return most
  }
  it('walks inside its fence and never hops', { timeout: 20000 }, () => {
    let without = 0
    for (const form of ['home', 'verity', 'quill', 'brack']) {
      const most = play(form, true)
      expect(most.hop).toBeLessThan(0.75)
      expect(most.size).toBeLessThan(0.05)
      expect(most.out).toBeLessThan(1e-6)
      without = Math.max(without, play(form, false).hop)
    }
    expect(without).toBeGreaterThan(1.1) // the same weeks do ask for a hop
  })
  it('has room behind a shore that bends inwards', () => {
    const bent = [[0, 0], [15, 0.8], [30, 0], [30, 12], [0, 12]]
    expect(roomFor(bent, 2.8).fit).toBe(1)
    for (const [x, y] of straight(bent)) expect(Geo.depth(bent, x, y)).toBeGreaterThan(-1e-9)
    const even = [[0, 0], [30, 0], [30, 12], [0, 12]]
    expect(straight(even)).toBe(even)
  })
  it('gets where it wants to be, and at once when nothing came before', () => {
    const P = [[0, 0], [40, 0], [40, 12], [0, 12]], to = [33, 6]
    const goal = standNear(P, 2.2, to).at
    let now = standNear(P, 2.2, [6, 6])
    for (let i = 0; i < 120; i++) now = standNear(P, 2.2, to, now)
    expect(now.at[0]).toBeCloseTo(goal[0])
    expect(now.at[1]).toBeCloseTo(goal[1])
    expect(now.fit).toBe(1)
  })
})

describe('land while a reading lands', () => {
  it('keeps a building on its moving sliver when area alone allows a hop', () => {
    const patch = [[0, 0], [2000, 0], [2000, 2], [0, 2]]
    const shops = [
      { x: 25, y: 1, w: [615, 615, 1015], share: [1, 1, 1] },
      { x: 50, y: 1, w: [0, 0, 0], share: [1, 1, 1] },
      { x: 75, y: 1, w: [615, 615, 215], share: [1, 1, 1] },
    ]
    const at = (t, visit) => landAt([{ patch, shops }], t, 2, visit)
    const shop = shops[1]
    const plotAt = (t) => {
      let plot
      at(t, (which, cell) => { if (which === shop) plot = cell })
      return plot
    }
    let week = 3
    const target = 4.5
    let seat = standNear(plotAt(week), 2.2, [50, 1])
    const shift = (a, b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1])
    const without = stepTo(week, target, target, at)
    expect(shift(seat, standNear(plotAt(without), 2.2, [50, 1], seat))).toBeGreaterThan(1.1)

    for (let frame = 0; frame < 20 && week < target; frame++) {
      const next = stepTo(week, target, target, at, (which) => which === shop ? seat.at : null)
      expect(next).toBeGreaterThan(week)
      const plot = plotAt(next), drawn = standNear(plot, 2.2, [50, 1], seat)
      expect(shift(seat, drawn)).toBeLessThan(1.1)
      expect(Geo.depth(plot, ...drawn.at)).toBeGreaterThanOrEqual(-1e-8)
      seat = drawn
      week = next
    }
    expect(week).toBe(target)
  })

  // A small town where a big shop closes at reading 3 and its neighbours take over.
  const usual = [[32, 32, 32, 0, 0, 0, 0], [28, 28, 28, 40, 42, 41, 40], [22, 22, 22, 33, 31, 32, 34], [18, 18, 18, 27, 27, 27, 26]]
  // The same with a shop that has most of the bank, and a second upset right after: harder than a real town gets.
  const hard = [[60, 60, 60, 0, 0, 0, 0], [20, 22, 20, 75, 80, 78, 30], [12, 10, 12, 15, 10, 12, 60], [8, 8, 8, 10, 10, 10, 10]]
  const patches = Geo.banks('home')
  function growing(sales) {
    const plan = createLandPlan({ banks: patches, form: 'home', steps: sales[0].length })
    const shops = new Map()
    const read = k => {
      plan.extend(k, sales.map((row, i) => {
        const rv = row.slice(0, k + 1)
        return { id: i + 1, k: 'Food', from_: 0, rv, z: rv.map(v => (v ? 'y' : 'x')).join('') }
      }))
      for (const [id, site] of Object.entries(plan.sites)) {
        if (!shops.has(id)) shops.set(id, { x: site.x, y: site.y, w: site.w, share: site.a })
      }
    }
    return { read, banks: () => [{ patch: patches.Food, shops: [...shops.values()] }] }
  }
  const biggest = (a, b) => Math.max(...[...new Set([...a.keys(), ...b.keys()])].map(s => Math.abs((a.get(s) || 0) - (b.get(s) || 0))))

  // Plays the town with the clock three weeks a second, a new reading landing each time the clock gets to the newest one.
  function play(dt, eased, sales = usual) {
    const town = growing(sales), end = sales[0].length - 1
    town.read(0); town.read(1)
    let last = 1, clock = 0, drawn = 0, most = 0, behind = 0, arrival = 0
    let land = landAt(town.banks(), 0, last)
    for (let i = 0; i < 60 / dt && drawn < end * 4 - 1.02; i++) {
      if (clock >= last * 4 - 1 && last < end) {
        const before = landAt(town.banks(), drawn, last)
        town.read(++last)
        arrival = Math.max(arrival, biggest(before, landAt(town.banks(), drawn, last)))
      }
      clock = Math.min(last * 4 - 1, clock + dt * 3)
      const next = Math.abs(clock - drawn) < 0.02 ? clock : drawn + (clock - drawn) * (1 - Math.exp(-dt * 9))
      drawn = eased ? stepTo(drawn, next, clock, t => landAt(town.banks(), t, last)) : next
      const now = landAt(town.banks(), drawn, last)
      most = Math.max(most, biggest(land, now))
      behind = Math.max(behind, clock - drawn)
      land = now
    }
    return { most, behind, arrival, drawn }
  }

  it('does not change because the reading came', () => {
    expect(play(1 / 60, true).arrival).toBeLessThan(1e-6)
  })
  it('would jump if the land just followed the clock', () => {
    expect(play(1 / 30, false).most).toBeGreaterThan(0.01)
  })
  it('never moves more than half a hundredth of the bank in one picture, and still gets there', () => {
    for (const dt of [1 / 60, 1 / 30]) {
      const r = play(dt, true)
      expect(r.most, `${dt}`).toBeLessThan(0.005)
      expect(r.behind).toBeLessThan(6)
      expect(r.drawn).toBeGreaterThan(22.9)
    }
  })
  it('lets go a little faster rather than fall ever further behind', () => {
    expect(play(1 / 60, true, hard).most).toBeLessThan(0.005)
    const slow = play(1 / 30, true, hard)
    expect(slow.behind).toBeLessThan(12)
    expect(slow.most).toBeLessThan(play(1 / 30, false, hard).most / 3)
    expect(slow.drawn).toBeGreaterThan(22.9)
  })
  it('goes back through it just as gently', () => {
    const town = growing(hard)
    hard[0].forEach((_, k) => town.read(k))
    const at = t => landAt(town.banks(), t, hard[0].length - 1)
    let t = 20, land = at(t), most = 0, steps = 0
    while (t > 0.02 && steps++ < 5000) {
      t = stepTo(t, Math.max(0, t - 0.15), t, at)
      const now = at(t)
      most = Math.max(most, biggest(land, now))
      land = now
    }
    expect(steps).toBeLessThan(5000)
    expect(most).toBeLessThanOrEqual(MOST * 1.05)
  })
})
