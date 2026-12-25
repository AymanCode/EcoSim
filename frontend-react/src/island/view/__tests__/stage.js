// The whole island view without a graphics card: drawing goes nowhere, everything else runs as on the page.
// Time moves only when a test moves it.
import { vi } from 'vitest'
import { GONE, stepsFor } from '../../codes.js'
import { createTown } from '../../../../scripts/island/made-up-town.mjs'
import { createLandPlan } from '../../land/plan.js'
import { createLiveTown } from '../../live/town.js'

const nothing = (known) => {
  const p = new Proxy(
    {},
    {
      get: (_, key) =>
        key in known ? known[key] : typeof key === 'string' && /^[A-Z][A-Z0-9_]+$/.test(key) ? 1 : () => p,
      set: () => true,
    },
  )
  return p
}

// keeps counting from one stage to the next, as a page's clock does
let ms = 1000

export async function openStage() {
  let queue = []
  vi.spyOn(performance, 'now').mockImplementation(() => ms)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', (fn) => queue.push(fn))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} arc() {} closePath() {} })
  HTMLElement.prototype.setPointerCapture = () => {}
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844,
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (kind) {
    return kind === '2d'
      ? nothing({
          canvas: this,
          measureText: () => ({ width: 10 }),
          getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        })
      : nothing({ canvas: this, getProgramParameter: () => 0, getShaderParameter: () => 1, getProgramInfoLog: () => '', isContextLost: () => false })
  })
  vi.spyOn(console, 'error').mockImplementation((...a) => {
    if (!String(a[0]).startsWith('link')) throw new Error(a.join(' '))
  })
  const { mountIsland } = await import('../mount.js'),
    { towns } = await import('../towns.js'),
    { Isle } = await import('../isle.js').then((m) => ({ Isle: () => m.Isle })),
    { Crowd } = await import('../crowd.js').then((m) => ({ Crowd: () => m.Crowd }))
  const host = document.createElement('div')
  document.body.append(host)
  let view = null
  return {
    towns,
    crowd: Crowd,
    show(town) {
      towns.add(town)
      location.hash = town.id
      view = mountIsland(host)
      this.pass(0.1)
      return Isle().isl[town.id]
    },
    clock: () => view.clock,
    pass(sec, each) {
      for (let n = Math.round(sec * 30); n > 0; n--) {
        ms += 1000 / 30
        const now = queue
        queue = []
        for (const fn of now) fn(ms)
        each?.(ms / 1000)
      }
    },
    close() {
      view?.dispose()
      host.remove()
    },
  }
}

// A made-up town whose weeks arrive one reading at a time. The land is planned to the end beforehand; the people
// of a reading that has not come yet are marked, so whoever reads ahead is found out.
export function growingTown({ id = 'mine', n = 300, weeks = 104, seed = 7, from = 3 } = {}) {
  const sim = createTown({ num_households: n, seed, horizon_ticks: weeks, people_every: 4, frame_profile: 'lean', payment_sequence: 'income_first' }),
    setup = sim.setupComplete(),
    town = createLiveTown({ id, name: 'Mine', setup: { ...setup.config, ...setup, num_households: n, seed, horizon_ticks: weeks }, people: setup.people, createLandPlan })
  for (let t = 1; t <= weeks; t++) {
    town.ingest(sim.step())
    if (sim.peopleDue()) town.ingest(sim.people())
  }
  const all = {},
    end = town.k,
    { folk, steps } = town
  if (steps !== stepsFor(weeks)) throw new Error('The run is not whole')
  for (const key of ['J', 'E', 'M', 'C', 'W', 'O', 'X']) {
    all[key] = folk[key].slice()
    for (let i = 0; i < n; i++) folk[key].fill(key === 'J' ? GONE : 0, i * steps + from + 1, (i + 1) * steps)
  }
  const upTo = (k) => {
    for (const key in all)
      for (let i = 0; i < n; i++) for (let q = town.k + 1; q <= k; q++) folk[key][i * steps + q] = all[key][i * steps + q]
    town.k = k
    town.live = k * 4 - 1
  }
  town.k = from
  town.live = from * 4 - 1
  return { town, end, all, upTo }
}
