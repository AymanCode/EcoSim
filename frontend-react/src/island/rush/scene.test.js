import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { fromFile } from '../view/recorded.js'
import { towns } from '../view/towns.js'
import { hits, sel } from '../view/kit.js'

vi.mock('../view/folk.js', () => ({ mini() {} }))
vi.mock('../view/kit.js', async (original) => ({ ...(await original()), G: { d: 1 }, sel: {} }))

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
