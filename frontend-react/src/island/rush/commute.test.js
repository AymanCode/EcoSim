import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { towns } from '../view/towns.js'
import { fromFile, PLACES, LEADERS } from '../view/recorded.js'
import { streets } from './streets.js'
import { district, commute } from './commute.js'
import { alive } from '../view/kit.js'
import { GONE, NOT_WORKING } from '../codes.js'

function getTown(id) {
  const t = fromFile(JSON.parse(readFileSync('public/island/' + id + '.json', 'utf8')))
  towns.add(t)
  return t
}

describe.each([false, true])('2D portrait %s', (portrait) => {
  it('uses only current shops and real housed residents and their employers', () => {
    for (const { id } of [...PLACES, ...LEADERS]) {
      const t = getTown(id),
        plan = streets(t, portrait)
      const read = district(t, plan)
      expect(plan.homes.length).toBeGreaterThan(20)
      const paths = new Set()
      let invalid = 0
      for (const k of [0, 3, 13, 40, t.k, 10]) {
        const { people, shops, open } = read(k)
        expect(shops.length).toBe(Math.min(plan.lots.length, open))
        expect(shops.every((s) => alive(s.f, k))).toBe(true)
        expect(people.every((p) => p.h.J[k] !== GONE && !p.h.noHome(k))).toBe(true)
        for (const p of people) {
          if (!p.way) continue
          if (
            p.h.J[k] >= NOT_WORKING ||
            t.firms[p.h.J[k]] !== p.firm ||
            !shops.some((s) => s.f === p.firm && s.lot === p.lot)
          )
            invalid++
          if (paths.has(p.way)) continue
          paths.add(p.way)
          for (const [x, y] of p.way.pts) {
            if (plan.solid.some(([cx, cy, w, h]) => Math.abs(x - cx) < w && Math.abs(y - cy) < h)) invalid++
          }
        }
      }
      expect(invalid, id).toBe(0)
      expect(paths.size).toBeGreaterThan(5)
    }
  }, 20000)
})
it('takes the same street to work and back, then stops when the job ends', () => {
  const t = getTown('halden'),
    read = district(t, streets(t, false)),
    k = 20
  const p = read(k).people.find((x) => x.way)
  expect(commute(p, p.delay + 0.1).at).toBe('outbound')
  const back = commute(p, p.delay + 0.45 + 0.1),
    out = commute(p, p.delay + 0.1)
  expect(back.at).toBe('returning')
  expect(out.d + back.d).toBeCloseTo(p.way.L)
  expect(commute(p, 0.999).at).toBe('home')
  p.h.J[k + 1] = NOT_WORKING
  expect(read(k + 1).people.find((x) => x.h === p.h)?.way).toBeFalsy()
})
