import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { NO_HOME, UNABLE } from '../codes.js'
import { HEALTH_COLORS } from '../view/health.js'
import { fromFile } from '../view/recorded.js'
import { towns } from '../view/towns.js'
import { hits, sel } from '../view/kit.js'

vi.mock('../view/folk.js', () => ({ mini() {} }))
vi.mock('../view/kit.js', async (original) => ({ ...(await original()), G: { d: 1 }, sel: {} }))

afterEach(() => {
  vi.restoreAllMocks()
  for (const key of Object.keys(sel)) delete sel[key]
  hits.length = 0
})

it('keeps the full sample and visible taps while focusing on a home', async () => {
  let calls = 0
  const count = () => ++calls
  const c = new Proxy({ createRadialGradient: () => ({ addColorStop() {} }) }, { get: (o, k) => o[k] ?? count })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(c)
  const { scene } = await import('./scene.js')
  const town = fromFile(JSON.parse(readFileSync('public/island/halden.json', 'utf8')))
  towns.add(town)
  const map = scene(town, true, false)
  const draw = (day) => {
    calls = hits.length = 0
    map.draw(c, { x: 12, y: 20, w: 320, h: 360 }, 3, day, 0.016, true, 3, true)
    return calls
  }
  draw(0)
  const people = map.sample.people
  const dayCalls = () => {
    let total = 0
    for (let i = 0; i < 120; i++) total += draw(i / 120)
    return total
  }
  const overview = dayCalls()
  Object.assign(sel, { id: town.id, h: people[0].h })
  expect(dayCalls()).toBeLessThan(overview / 2)
  expect(map.sample.people).toEqual(people)
  expect(hits.map((hit) => [hit.kind, hit.h?.i ?? hit.f?.id])).toEqual([
    ['house', 0],
    ['house', 384],
    ['shop', 23],
    ['shop', 31],
  ])
})

it('draws all three marks after the night tint and follows a resident without a home or a shop beyond the sample', async () => {
  const colors = new Set()
  const c = new Proxy({
    createRadialGradient: () => ({ addColorStop() {} }),
    fill() { colors.add(this.fillStyle) },
  }, { get: (o, k) => o[k] ?? (() => {}) })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(c)
  const { scene } = await import('./scene.js')
  const town = fromFile(JSON.parse(readFileSync('public/island/halden.json', 'utf8')))
  towns.add(town)
  const map = scene(town, false, false)
  const draw = (k, day, inside = false) => {
    hits.length = 0
    colors.clear()
    return map.draw(c, { x: 0, y: 0, w: 640, h: 360 }, k, day, 0.016, inside, k * 4, true)
  }
  const h = town.hh[0]
  h.J[3] = UNABLE
  h.x[4] |= NO_HOME
  for (const resident of town.hh.slice(1)) resident.he[3] = resident.i < 200 ? 49 : 50
  for (let i = 0; i < 45; i++) town.firms.push({ ...town.firms[0], id: 5000 + i })
  const f = town.firms.at(-1)
  draw(3, 0.99)
  expect(HEALTH_COLORS.every((color) => colors.has(color))).toBe(true)
  expect(map.sample.shops.some((s) => s.f === f)).toBe(false)
  Object.assign(sel, { id: town.id, h })
  for (const inside of [true, false]) {
    const { me, a, settling } = draw(4, 0.19, inside)
    expect(settling).toBe(false)
    expect(a.at).toBe('square')
    expect(me.home).toBeNull()
    expect(hits.find((hit) => hit.h === h)?.kind).toBe('person')
  }
  delete sel.h
  draw(4, 0.19)
  sel.f = f
  draw(4, 0.19)
  expect(hits.some((hit) => hit.kind === 'shop' && hit.f === f)).toBe(true)
  delete sel.f
  draw(4, 0.19)
  expect(map.sample.shops.some((s) => s.f === f)).toBe(false)
})
