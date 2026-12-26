import { describe, expect, it } from 'vitest'
import { ROW, endOf, lastOf, niceTop, readAt, road, roadWeek, roadY } from './scale.js'

describe('where the years of a graph end', () => {
  it('never runs past the run, for any length', () => {
    for (const years of [1, 2, 5, 10]) {
      const last = years * 52 - 1
      let was = 0
      for (let live = 0; live <= last; live++) {
        const end = endOf(live, last)
        expect(end).toBeGreaterThan(live)
        expect(end).toBeLessThanOrEqual(last + 1)
        expect(end).toBeGreaterThanOrEqual(was)
        was = end
      }
      expect(was).toBe(last + 1)
    }
  })
  it('moves on in a few steps', () => {
    expect([3, 25, 26, 51, 52, 103, 259, 260, 519].map((t) => endOf(t, 519))).toEqual([26, 26, 52, 52, 104, 104, 260, 364, 520])
  })
  it('opens again when a year is added, and closes up when a town is finished early', () => {
    expect(endOf(51, 51)).toBe(52)
    expect(endOf(55, 103)).toBe(104)
    expect(endOf(70, 259, true)).toBe(71)
    expect([endOf(3, 51, true), endOf(3, 51, true, 2), endOf(0, 51, true, 2), endOf(0, 7, false, 2)]).toEqual([14, 4, 2, 8])
  })
})

describe('the height of a graph', () => {
  it('fits the value and stays put for a while', () => {
    for (const v of [0.03, 0.9, 1, 7.2, 99, 101, 48210, 1e6]) {
      expect(niceTop(v)).toBeGreaterThanOrEqual(v * 0.999999)
      expect(niceTop(v)).toBeLessThan(v * 1.35)
    }
    expect(niceTop(0)).toBe(1)
    expect(niceTop(1010)).toBe(niceTop(1200))
  })
})

describe('reading a list that is still filling up', () => {
  it('holds the newest value instead of inventing one', () => {
    expect(readAt([1, 3], 0.5)).toBe(2)
    expect(readAt([1, 3, NaN, NaN], 1)).toBe(3)
    expect(readAt([1, 3, NaN, NaN], 2.5)).toBe(3)
    expect(readAt([1, 3], 9)).toBe(3)
    expect(readAt([], 0)).toBe(0)
    expect(lastOf([1, 3, NaN], 2)).toBe(1)
    expect(lastOf([NaN], 5)).toBe(-1)
  })
})

describe('the record of rules', () => {
  it('gives recorded towns the blocks they always had', () => {
    const list = Array.from({ length: 10 }, (_, i) => ({ t: 15 + 26 * i })),
      B = road(list, 259)
    expect(B.map((b) => [b.y, b.h])).toEqual(list.map((_, i) => [i * 93, 93]))
    for (const t of [15, 40, 100.5, 259]) expect(roadY(B, t)).toBeCloseTo(((t - 15) / 26) * 93, 6)
  })
  it('keeps changes apart that were made close together or in the same week', () => {
    const B = road([{ t: 0 }, { t: 30, lines: 4 }, { t: 30 }, { t: 32 }], 33)
    for (let i = 1; i < B.length; i++) expect(B[i].y).toBe(B[i - 1].y + B[i - 1].h)
    expect(B[1].h).toBeGreaterThanOrEqual(35 + 4 * 29)
    expect(roadY(B, 30)).toBe(B[2].y)
    expect(roadWeek(B, B[1].y + 40)).toBe(30)
  })
  it('goes from weeks to places and back', () => {
    const B = road([{ t: 0 }, { t: 9 }, { t: 100 }], 140)
    for (const t of [0, 4, 9, 50, 99, 100, 139]) expect(roadWeek(B, roadY(B, t))).toBeCloseTo(t, 6)
    expect(B[1].h).toBe(Math.ceil((91 / 26) * 3) * ROW)
  })
})
