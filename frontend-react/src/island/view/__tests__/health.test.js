import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { GONE, LOOKING, UNABLE } from '../../codes.js'
import { HEALTH_COLORS, HEALTH_LABELS, hp, healthCounts } from '../kit.js'
import { kOf } from '../core.js'
import { fromFile } from '../recorded.js'
import { towns } from '../towns.js'
import { Reading } from '../everyone.js'
import { healthCode, healthKey, healthSigns, pickHealth } from '../health.js'
import { bootCity } from '../city.js'

vi.mock('../land.js', () => ({ Land: {} }))
vi.mock('../gl.js', () => ({ GX: { gl: new Proxy({}, { get: () => () => {} }) } }))

it('rewinds Halden from week 117 to week 14 without counting departed residents as unable', () => {
  const town = fromFile(JSON.parse(readFileSync('public/island/halden.json', 'utf8')))
  towns.add(town)
  for (const [week, expected] of [[14, [0, 0, 1000]], [117, [20, 160, 820]], [14, [0, 0, 1000]]]) {
    const k = kOf(town.id, week - 1)
    const counts = [0, 0, 0]
    for (const h of town.hh) counts[hp(h, k)]++
    expect(counts).toEqual(expected)
    expect(healthCounts(town.id, week - 1)).toEqual({ unable: expected[0], poorly: expected[1], here: 1000 })
  }
  town.hh[0].J[kOf(town.id, 13)] = GONE
  expect(healthCounts(town.id, 13)).toEqual({ unable: 0, poorly: 0, here: 999 })
})

it('names every symbol and its work status in the common key', () => {
  const key = document.createElement('div')
  key.innerHTML = healthKey
  const entries = [...key.querySelectorAll('span')]
  expect(entries.map((e) => e.textContent)).toEqual(['Well', 'Poorly but able to work', 'Too ill to work'])
  expect(entries.map((e) => e.textContent)).toEqual(HEALTH_LABELS.toReversed())
  expect(entries.map((e) => e.querySelector('svg').getAttribute('aria-label'))).toEqual([
    'Green circle', 'Yellow triangle', 'Red cross',
  ])
  expect(entries.map((e) => e.querySelector('svg').getAttribute('fill'))).toEqual(HEALTH_COLORS.toReversed())
})

it.each([5, 35, 250])('keeps screen-facing marks legible at %i pixels per unit, including illness before arrival', (scale) => {
  const now = new Reading()
  now.J = [UNABLE, UNABLE, GONE, LOOKING, 0]
  now.X = [0, 0, 0, 0, 0]
  now.E = [100, 0, 0, 50, 49]
  expect(now.J.map((_, i) => healthCode(now, i))).toEqual([1, 1, 0, 3, 2])
  const folk = ['home', 'lie', 'go', 'wait', 'work'].map((st, n) => ({
    st, n, home: 0, on: true, size: n ? 1 : 0, x: n, y: 0, z: 0,
  }))
  const cam = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], s: scale, d: 1, px: ([x]) => [scale * x, 100, 1] }
  const stamps = []
  const marks = {
    put(kind, frame, x, y, z, w, h, depth, col, angle, { uv }) {
      expect(frame.y).toBe(cam.y)
      expect(w).toBe(h)
      stamps.push([uv, frame.o[0], Math.round(w * scale)])
    },
  }
  const homes = [{ x: 10, y: 0, tall: 1.3 }]
  const I = { cam, folk, homes, marks, now, p: 0.2, look: 1 }
  healthSigns(I, 1, HEALTH_COLORS, 1)
  expect(I.healthHits.map((hit) => hit.state)).toEqual([2, 1, 0, 0])
  expect(stamps.map(([color, id]) => [color, id])).toEqual([
    ['#16e05a', 3], ['#ffdf00', 4], ['#ff3426', 10], ['#ff3426', 1],
  ])
  expect(stamps.every(([, , width]) => width >= 8)).toBe(true)
})

it('picks the visible foreground symbol and leaves the spaces around the cross for the map', () => {
  const marks = [2, 1, 0].map((state) => ({ x: 80, y: 120, radius: 10, state, h: { i: state } }))
  expect(pickHealth(marks, 80, 120)).toBe(marks[2].h)
  expect(pickHealth(marks, 86, 125)).toBe(marks[1].h)
  expect(pickHealth(marks, 86, 115)).toBe(marks[0].h)
  expect(pickHealth(marks, 90, 110)).toBeUndefined()
  expect(pickHealth(marks, 96, 120)).toBeUndefined()
})

it('packs three window colours, skips absent residents and preserves job, mood and rent bits', () => {
  const city = bootCity()
  const folk = [0, LOOKING, UNABLE, GONE, 0].map((job, i) => ({
    h: {
      J: [job], he: [i === 1 ? 49 : 50], m: [i ? 20 : 75], owe: [i === 1 ? 1 : 0],
      noHome: () => i === 4,
    },
  }))
  const I = { addr: [], n: folk.length, homes: [{ i: 0, segs: [], who: [0, 1, 2, 3, 4] }], folk }
  city.lights(I, 0)
  const bits = [...I.litA.slice(0, 5)]
  expect(bits.map((b) => b >> 5)).toEqual([3, 2, 1, 0, 0])
  expect(bits.map((b) => b & 31)).toEqual([5, 24, 8, 0, 16])
  expect([...I.litA.slice(250)]).toEqual([51, 51, 102, 51, 102, 102, 153])
})
