import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { HEALTH_COLORS } from '../view/health.js'
import { lowMoodKey } from '../view/mood.js'
import { fromFile } from '../view/recorded.js'
import { towns } from '../view/towns.js'

vi.mock('../view/folk.js', () => ({ mini() {} }))
vi.mock('../view/kit.js', async (original) => ({ ...(await original()), G: { d: 1 }, sel: null }))

it('shows a low mood beside the same health mark at home, on the road and at work', async () => {
  const key = document.createElement('div')
  key.innerHTML = lowMoodKey
  const blue = key.querySelector('svg').getAttribute('fill')
  const colors = []
  const c = new Proxy({
    createRadialGradient: () => ({ addColorStop() {} }),
    fill() { colors.push(this.fillStyle) },
  }, { get: (o, k) => o[k] ?? (() => {}) })
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(c)
  try {
    const { scene } = await import('./scene.js')
    const town = fromFile(JSON.parse(readFileSync('public/island/halden.json', 'utf8')))
    towns.add(town)
    const map = scene(town, false, false)
    const draw = (day) => {
      colors.length = 0
      map.draw(c, { x: 0, y: 0, w: 1280, h: 640 }, 39, day, 0.016, false, 156, true)
      return colors.filter((color) => HEALTH_COLORS.includes(color))
    }
    draw(0)
    const person = map.sample.people.find((p) => p.way && p.delay < 0.05)
    for (const h of town.hh) h.m[39] = 40
    for (const day of [0, 0.15, 0.42]) {
      person.h.m[39] = 40
      const health = draw(day)
      expect(health.length).toBeGreaterThan(0)
      expect(colors).not.toContain(blue)
      person.h.m[39] = 39
      expect(draw(day)).toEqual(health)
      expect(colors.filter((color) => color === blue)).toHaveLength(1)
    }
  } finally {
    context.mockRestore()
  }
})
