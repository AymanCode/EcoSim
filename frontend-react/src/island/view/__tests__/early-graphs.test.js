import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { growingTown } from './growing.js'
import { openStage } from './stage.js'

let stage, clock, Graph, dig, hall, grown, T
const calls = []
// Everything that is drawn, with each number checked: one NaN and the browser drops the shape without a word.
const note = (what) => (...a) => {
  for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${what} got ${a.join(', ')}`)
  calls.push([what, ...a.filter((v) => typeof v !== 'object')])
}
class Path {
  constructor() {
    for (const k of ['moveTo', 'lineTo', 'bezierCurveTo', 'arc', 'rect', 'roundRect', 'closePath', 'quadraticCurveTo', 'arcTo', 'ellipse']) this[k] = note(k)
  }
}
const pen = () =>
  new Proxy({}, {
    get: (o, k) => k in o ? o[k] : k === 'measureText' ? (s) => ({ width: String(s).length * 8 })
      : k === 'createLinearGradient' ? () => ({ addColorStop: note('stop') }) : note(k),
  })
const draw = (fn) => {
  calls.length = 0
  fn()
  return JSON.stringify(calls)
}
const at = (live, t = live) => {
  clock.live = live
  clock.set(t, true)
}

beforeAll(async () => {
  stage = await openStage()
  vi.stubGlobal('Path2D', Path)
  ;({ clock } = await import('../core.js'))
  ;({ dig } = await import('../kit.js'))
  ;({ T } = await import('../towns.js'))
  hall = await import('../hall.js')
  grown = growingTown({ from: 0 })
  stage.show(grown.town)
  ;({ Graph } = await import('../graph.js'))
  clock.on = false
}, 60_000)
afterAll(() => {
  stage.close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe.each([[1, 0], [4, 1], [12, 3]])('a town whose newest week is week %i', (week, k) => {
  beforeAll(() => {
    grown.upTo(k)
    stage.towns.grew('mine')
    at(week - 1)
  })
  const g = () => ({ c: pen(), w: 390, h: 200 })

  it.each([false, true])('draws a line from week 1 to now (steps: %s)', (stepped) => {
    const series = [30, 60, 20, 80, ...Array(23).fill(80)]
    const o = { key: 'a', col: '#fff', unit: String, stepped }
    const drawn = draw(() => Graph.line(g(), series, clock.t, o))
    expect(drawn).not.toMatch(/The line starts/)
    expect(drawn).toContain('Year 1, week ' + week)
    // Later readings leave no trace on it.
    expect(draw(() => Graph.line(g(), series.map((v, i) => (i > k ? 9999 : v)), clock.t, o))).toBe(drawn)
  })
  it('draws no point twice', () => {
    draw(() => Graph.line(g(), [30, 60, 20, 80, ...Array(23).fill(80)], clock.t, { key: 'a', col: '#fff', unit: String }))
    const xs = calls.filter(([what]) => what === 'bezierCurveTo').map((q) => q[5])
    expect(new Set(xs).size).toBe(xs.length)
  })
  it('draws a person without asking for a reading before the first', () => {
    const h = T('mine').hh[0]
    const guard = (a) => new Proxy(Array.from(a), {
      get(o, key) {
        if (typeof key === 'string' && /^-?\d+$/.test(key) && (+key < 0 || +key > k)) throw new Error(`read ${key} at week ${week}`)
        const v = Reflect.get(o, key)
        return typeof v === 'function' ? v.bind(o) : v
      },
    })
    const watched = { P: h.P, J: guard(h.J), he: h.he, m: guard(h.m), c: h.c }
    const drawn = draw(() => Graph.person(g(), watched, 'mine', clock.t, false))
    expect(drawn).not.toMatch(/The line starts/)
    if (week === 1) expect(calls.filter(([what]) => what === 'arc').length).toBeGreaterThanOrEqual(3)
  })
  it('counts the hall money there is, and does not make up what went out', () => {
    const b = hall.Hall.budget('mine', clock.t)
    expect(b.have).toBe(T('mine').w.hall[week - 1])
    expect(b.in).toBeGreaterThanOrEqual(0)
    for (const v of Object.values(b)) if (typeof v === 'number') expect(v).not.toBeNaN()
    expect(b.unknown).toBe(week === 1)
    if (week === 1) expect(b.out).toBe(b.help)
  })
  it('opens every graph at the week on screen', () => {
    const firm = T('mine').firms.find((f) => f.k === 'Food'), person = T('mine').hh[0]
    const cards = [{ town: 1, id: 'mine' }, { id: 'mine', h: person }, { id: 'mine', f: firm }, { hall: 1, id: 'mine' }]
    for (const card of cards) {
      dig(card)
      const chart = document.querySelector('#sheet [role="slider"]')
      expect(chart).toHaveAttribute('aria-valuemin', '0')
      expect(chart).toHaveAttribute('aria-valuenow', String(week - 1))
      if (week < 4) continue
      const key = (name) => {
        chart.dispatchEvent(new KeyboardEvent('keydown', { key: name }))
        stage.pass(0.1)
      }
      key('Home')
      expect(clock.t).toBe(0)
      key('ArrowUp')
      key('ArrowUp')
      expect(chart).toHaveAttribute('aria-valuenow', '2')
      expect(chart).toHaveAttribute('aria-valuetext', expect.stringMatching(/^year 1, week 3\./))
      key('PageUp')
      expect(clock.t).toBe(week - 1)
      key('PageDown')
      expect(clock.t).toBe(0)
      at(week - 1)
    }
  })
})
