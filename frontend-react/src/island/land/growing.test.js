import { describe, expect, it } from 'vitest'
import { Geo } from './geo.js'
import { BOARDED, between, boarded, castOf, freeSlot, landBanks, roomFor, windowAt } from './growing.js'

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
