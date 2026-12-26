import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { towns } from '../view/towns.js'
import { fromFile, PLACES, LEADERS } from '../view/recorded.js'
import { streets } from './streets.js'
import { district, commute, weather } from './commute.js'
import { createLiveTown } from '../live/town.js'
import { everyoneOf, setupOf, weeksOf } from '../live/__tests__/madeUp.js'
import { count, kOf } from '../view/core.js'
import { alive } from '../view/kit.js'
import { GONE, LOOKING, NOT_WORKING, NO_HOME, UNABLE } from '../codes.js'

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

it('keeps the three health readings apart, even when two people stay home', () => {
  const town = getTown('halden')
  const plan = streets(town, false)
  const read = district(town, plan)
  const h = town.hh[0]
  const sample = () => read(3, h).people.find((p) => p.h === h)
  h.J[3] = LOOKING
  h.he[3] = 50
  expect(sample().health).toBe(2)
  h.he[3] = 49
  expect(sample().health).toBe(1)
  expect(commute(sample(), 0.2).at).toBe('home')
  h.J[3] = UNABLE
  h.he[3] = 75
  expect(sample().health).toBe(0)
  expect(commute(sample(), 0.2).at).toBe('home')
  h.x[3] |= NO_HOME
  expect(sample().home).toBeNull()
  expect(commute(sample(), 0.2).at).toBe('square')
  h.J[3] = GONE
  expect(sample()).toBeUndefined()
})

it('only swaps in an active selected shop and restores the same sample on deselection', () => {
  const town = getTown('halden')
  const plan = streets(town, false)
  plan.lots.length = 1
  const read = district(town, plan)
  const before = read(3).shops
  const other = town.firms.find((f) => f !== before[0].f && alive(f, 3))
  const selected = read(3, null, other)
  expect(selected.shops.map((s) => s.f)).toEqual([other])
  expect(selected.people.every((p) => !p.way || p.firm === other)).toBe(true)
  expect(read(3).shops).toEqual(before)
  expect(read(3, null, { ...other, from_: 4 }).shops).toEqual(before)
})

it('reads mood in each displayed town and rewinds the weather and health with the week', () => {
  const n = 10000
  const t = createLiveTown({
    id: 'season',
    name: 'Season',
    setup: setupOf(n, 12, { payment_sequence: 'income_first', seed: 42 }),
    people: everyoneOf(n),
  })
  const feed = (from, to, happiness, health) => {
    for (const msg of weeksOf(from, to, n, {
      frame: () => ({ curated: { happiness } }),
      person: () => () => ({ health }),
    }))
      t.ingest(msg)
  }
  feed(1, 4, 80, 90)
  towns.add(t)
  const read = district(t, streets(t, false))
  const at = (week) => read(kOf(t.id, week - 1)).people
  expect(weather(t.id, 3)).toEqual({ warmth: 1, snow: 0 })
  expect(at(4).length).toBeLessThanOrEqual(64)
  expect(count(t.id, 3, 'w')).toBe(n)
  feed(5, 8, 20, 30)
  towns.grew(t.id)
  expect(weather(t.id, 7).snow).toBeGreaterThan(0)
  expect(at(8).every((p) => p.health === 1)).toBe(true)
  expect(at(7).every((p) => p.health === 2)).toBe(true)
  expect(weather(t.id, 3)).toEqual({ warmth: 1, snow: 0 })
  const warm = getTown('halden'),
    cold = getTown('verity')
  expect(weather(warm.id, 156).snow).toBe(0)
  expect(weather(cold.id, 156).snow).toBeGreaterThan(0)
})
