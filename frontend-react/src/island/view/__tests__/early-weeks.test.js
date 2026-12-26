import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { everyoneOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { openLease, closeLease } from '../lease.js'

let core, clock, towns, lease, host, bar
const small = (id, more = {}) => ({
  id, name: id, rule: '', n: 0, horizon: 104, steps: 27, recorded: false, live: 40, k: 10, done: false, setupWeeks: 10,
  pol: { ...core.USUAL }, pt: [[1, { ...core.USUAL }]], w: { out: [], pay: [] }, firms: [], ai: [],
  folk: { ids: [], ages: [] }, ...more,
})
const old = (id) => small(id, { recorded: true, live: 259, k: 65, steps: 66, horizon: 260 })
const slider = () => host.querySelector('[role="slider"]')
const press = (key) => slider().dispatchEvent(new KeyboardEvent('keydown', { key }))

beforeAll(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  core = await import('../core.js')
  ;({ towns } = await import('../towns.js'))
  clock = core.clock
})
beforeEach(() => {
  clock.reset()
  lease = openLease()
  host = document.createElement('div')
  document.body.replaceChildren(host)
  bar = core.timebar(host)
  Object.defineProperty(slider(), 'clientWidth', { value: 600 })
})
afterEach(() => {
  closeLease(lease)
  towns.list().forEach((t) => towns.remove(t.id))
})

describe('the first week that can be opened', () => {
  it('is week 1 in a town you run', () => {
    towns.add(small('mine'))
    clock.watch(['mine'])
    for (const week of [1, 2, 3, 5, 8, 12, 13]) {
      clock.set(week - 1, true)
      expect(clock.t).toBe(week - 1)
    }
    press('Home')
    expect(clock.t).toBe(0)
    press('ArrowUp')
    press('ArrowUp')
    expect(clock.t).toBe(2)
    press('ArrowRight')
    expect(clock.t).toBe(6)
    press('PageDown')
    expect(clock.t).toBe(0)
  })
  it('stays week 13 for a recording, for a pair with one in it, and before any town is on screen', () => {
    expect(clock.first).toBe(12)
    towns.add(small('mine'))
    towns.add(old('halden'))
    for (const ids of [['halden'], ['mine', 'halden']]) {
      clock.watch(ids)
      clock.set(3, true)
      expect(clock.t).toBe(12)
    }
  })
  it('moves a week a recording does not have to one it has', () => {
    towns.add(small('mine'))
    towns.add(old('halden'))
    clock.watch(['mine'])
    clock.set(2, true)
    clock.watch(['mine', 'halden'])
    expect(clock.t).toBe(12)
  })
  it('restarts a finished run at its first week', () => {
    towns.add(small('mine', { live: 103, k: 26, done: true }))
    clock.watch(['mine'])
    clock.set(103, true)
    clock.toggle()
    expect([clock.t, clock.on]).toEqual([0, true])
    towns.add(old('halden'))
    clock.watch(['halden'])
    clock.live = clock.t = clock.last
    clock.on = false
    clock.toggle()
    expect(clock.t).toBe(12)
  })
  it('never puts the first week of the slider after the week on screen', () => {
    towns.add(small('mine', { live: 4, k: 1 }))
    towns.add(old('halden'))
    clock.watch(['mine', 'halden'])
    bar.draw()
    expect(slider()).toHaveAttribute('aria-valuemin', '5')
    expect(slider()).toHaveAttribute('aria-valuenow', '5')
  })
})

describe('what the slider says about the first weeks', () => {
  it('marks the setup weeks of a town you run and names them on the week', () => {
    towns.add(small('mine'))
    clock.watch(['mine'])
    clock.set(4, true)
    bar.draw()
    expect(slider()).toHaveAttribute('aria-valuemin', '1')
    expect(host.querySelector('.at')).toHaveTextContent('Year 1, week 5 · setting up')
    expect(slider()).toHaveAttribute('aria-valuetext', 'Year 1, week 5, setting up')
    expect(host).toHaveTextContent('The town is setting up. Every job is at a town co-op.')
    expect(slider()).toHaveAccessibleDescription(/^Weeks 1 to 10: the town is setting up\. Every job is at a town co-op\./)
    expect(host.querySelector('.early')).toBeVisible()
    clock.set(9, true)
    bar.draw()
    expect(slider()).toHaveAttribute('aria-valuetext', 'Year 1, week 10, setting up')
    clock.set(10, true)
    bar.draw()
    expect(slider()).toHaveAttribute('aria-valuetext', 'Year 1, week 11')
    expect(host.querySelector('.at').textContent).toBe('Year 1, week 11')
  })
  it('says nothing about setup when the server did not', () => {
    towns.add(small('mine', { setupWeeks: null }))
    clock.watch(['mine'])
    clock.set(4, true)
    bar.draw()
    expect(slider()).toHaveAttribute('aria-valuetext', 'Year 1, week 5')
    expect(host).not.toHaveTextContent(/setting up/)
    expect(slider()).not.toHaveAttribute('aria-describedby')
    expect(host.querySelector('.early')).not.toBeVisible()
  })
  it('says why a recording starts in week 13, and drops it when its town leaves', () => {
    const why = 'The recording starts in week 13. In weeks 1 to 10 the town was setting up, and the co-ops hired almost everyone.'
    towns.add(old('halden'))
    towns.add(small('mine', { setupWeeks: null }))
    clock.watch(['halden'])
    bar.draw()
    expect(slider()).toHaveAccessibleDescription(why)
    press('Home')
    bar.draw()
    expect(slider()).toHaveAttribute('aria-valuemin', '13')
    expect(slider()).toHaveAttribute('aria-valuenow', '13')
    expect(host.querySelector('.early')).toHaveAttribute('data-gone')
    expect(host.querySelector('.lead-in')).toHaveTextContent('The recording starts in week 13, once the town is set up.')
    bar.marks([{ t: 12 }])
    bar.draw()
    expect(slider()).toHaveAccessibleDescription(new RegExp('1 town hall decision.*starts in week 13'))
    bar.marks([])
    clock.watch(['mine'])
    bar.draw()
    expect(slider()).not.toHaveAttribute('aria-describedby')
  })
})

describe('between the first readings', () => {
  it('reads week 1 as week 1, and no part of week 4', () => {
    const f = Array.from({ length: 13 }, (_, t) => core.stepF(t))
    expect(f[0]).toBe(0)
    expect(f[1]).toBeCloseTo(1 / 3)
    expect(f[2]).toBeCloseTo(2 / 3)
    expect(f.slice(3)).toEqual([1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25])
    f.forEach((k, t) => expect(core.weekAt(k)).toBeCloseTo(t))
    expect([0, 1, 2, 3].map(core.weekAt)).toEqual([0, 3, 7, 11])
  })
})

describe('the setup weeks a server sends', () => {
  const setup = { num_households: 3, seed: 1, horizon_ticks: 52, initial_policy: {} }
  const make = (more) => createLiveTown({ id: 'x', name: 'X', setup, people: { ...everyoneOf(3), ...more } })
  it('are kept, and never guessed', () => {
    expect(make({ setupWeeks: 10 }).setupWeeks).toBe(10)
    expect(make({ setupWeeks: 0 }).setupWeeks).toBe(null)
    expect(make({ setupWeeks: 'ten' }).setupWeeks).toBe(null)
    expect(make({}).setupWeeks).toBe(null)
  })
})
