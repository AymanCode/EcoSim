import { expect, it } from 'vitest'
import { GONE, LOOKING, UNABLE } from '../../codes.js'
import { lowMoodKey, lowMoodMark, lowMoodSigns, pickMood } from '../mood.js'

it('uses the same blue downward chevron for the key and map', () => {
  const key = document.createElement('div')
  key.innerHTML = lowMoodKey
  expect(key.textContent).toContain('Low mood (under 40)')
  const symbol = key.querySelector('svg')
  expect(symbol.getAttribute('aria-label')).toBe('Blue downward chevron')
  const points = []
  const point = (x, y) => points.push(x, y)
  const c = { beginPath() {}, moveTo: point, lineTo: point, closePath() {}, stroke() {}, fill() {} }
  lowMoodMark(c, 0, 0, 10)
  expect(points.join(' ')).toEqual(symbol.querySelector('polygon').getAttribute('points'))
  expect(c.fillStyle).toEqual(symbol.getAttribute('fill'))
})

it.each([5, 250])('keeps low mood readable at scale %i and follows the current reading', (s) => {
  const now = { J: [0, LOOKING, UNABLE, GONE, 0], M: [40, 39, 0, 1, 12] }
  const folk = ['work', 'wait', 'lie', 'go', 'in'].map((st, n) => ({
    st, n, on: true, size: 1, x: n, y: 0, z: 0, h: { i: n },
  }))
  const cam = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], s, d: 1, px: ([x]) => [x * 50, 100, 1] }
  const widths = []
  const marks = {
    put(kind, frame, x, y, z, w, h) {
      expect(frame.y).toBe(cam.y)
      expect(w).toBe(h)
      widths.push(w * s)
    },
  }
  const I = { cam, folk, marks, now, p: 0.2, look: 1 }
  lowMoodSigns(I, 1, [], 1)
  expect(I.moodHits.map((m) => m.h.i)).toEqual([1, 2])
  expect(widths).toHaveLength(2)
  for (const width of widths) expect(width).toBeGreaterThanOrEqual(12)
  expect(pickMood(I.moodHits, 50, 100 - widths[0] * 0.4)).toBe(folk[1].h)
  expect(pickMood(I.moodHits, 50, 100 - widths[0] * 0.65)).toBeUndefined()
  now.M[1] = 40
  folk[2].on = false
  lowMoodSigns(I, 1, [], 1)
  expect(I.moodHits).toEqual([])
})
