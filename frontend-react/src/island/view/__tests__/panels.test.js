// Every card, opened on a town that is still growing. The island itself is left out: jsdom cannot draw it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'

vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} bezierCurveTo() {} closePath() {} rect() {} })
vi.mock('../isle.js', () => ({ Isle: { isl: {} }, bootIsle() {} }))
vi.mock('../land.js', () => ({ Land: { U: 1, HALL: [0, 0], lands: {}, ANNEX: [[0, 0], [0, 0]], annex: [] } }))
vi.mock('../gl.js', () => ({ GX: { add() {}, mul() {} } }))
vi.mock('../planet.js', () => ({ Planet: { brand: () => ({ awn: '#cc5544' }) } }))
vi.mock('../folk.js', () => ({ Folk: { draw() {} }, mini() {} }))

const N = 20
const canvas = () =>
  new Proxy({ measureText: (s) => ({ width: String(s).length * 8 }) }, {
    get: (o, key) => o[key] ?? (key === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}),
    set: () => true,
  })
const closes = 5 // the reading in which the second shop is gone
const frame = (tick) => ({
  firms: [
    shop(1, { staff: 10, state: 'growing' }),
    ...(tick >= 8 && tick < closes * 4 ? [shop(2, { staff: 4, lastRevenue: 90 })] : []),
  ],
  firmsClosed: tick === closes * 4 ? [{ id: 2, lastStaff: 4 }] : [],
  events: [
    ...(tick === 8 ? [{ type: 'firm_opened', firmId: 2, firmName: 'FoodCo2', sector: 'Food', tick }] : []),
    ...(tick === closes * 4 ? [{ type: 'firm_closed', firmId: 2, firmName: 'FoodCo2', sector: 'Food', tick }] : []),
  ],
})
const person = (tick) => (i) => ({
  ...(i < 4 ? (tick >= 8 && tick < closes * 4 ? { firm: 2 } : { work: 1, firm: 0 }) : {}),
  ...(i === 5 ? { work: 2, firm: 0, health: 10 } : {}),
  ...(i === 6 ? { home: 1 } : {}),
  ...(i === 7 && tick >= 12 ? { work: 3, firm: 0 } : {}),
})

let X, town, lease, week
const weeks = async (to) => {
  for (const m of weeksOf(week + 1, to, N, { frame, person })) town.ingest(m)
  week = to
  if (X.towns.get('mine')) X.towns.grew('mine')
  else X.towns.add(town)
  await look()
}
const look = async () => {
  await new Promise((done) => setTimeout(done, 45))
  X.clock.live = town.live // everything that arrived has been played
  X.clock.set(X.clock.live, false)
  X.kit.upd?.()
}
const card = () => document.querySelector('#sheet')
const text = () => card().textContent
const tab = (key) => card().querySelector(`[data-v="${key}"]`).click()
const bad = /undefined|NaN|Infinity|null/

beforeEach(async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(canvas)
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 60 })
  const mods = await Promise.all([
    import('../core.js'), import('../kit.js'), import('../towns.js'), import('../lease.js'), import('../graph.js'),
    import('../record.js'), import('../hall.js'), import('../cards.js'),
  ])
  const [core, kit, towns, leases, graph, record, hall, cards] = mods
  X = { ...core, ...towns, ...leases, kit, hall, cards }
  town = createLiveTown({ id: 'mine', name: 'My <i>Town</i>', setup: setupOf(N, 52), people: everyoneOf(N) })
  week = 0
  const root = document.createElement('div')
  root.className = 'island'
  document.body.replaceChildren(root)
  lease = X.openLease()
  X.setRoot(root)
  X.clock.reset()
  kit.bootKit()
  graph.bootGraph()
  record.bootRecord()
  hall.bootHall()
  cards.bootCards()
  for (const m of weeksOf(1, 1, N, { frame, person })) town.ingest(m)
  week = 1
  X.towns.add(town)
  window.location.hash = '#mine'
  kit.start(() => {}, { frame() {}, labels: () => [], title: () => null, say: () => '' })
  await look()
})
afterEach(() => {
  X.closeLease(lease)
  X.towns.remove('mine')
  X.hall.provideRules(null)
  vi.restoreAllMocks()
})

describe('cards of a growing town', () => {
  it('open in the first week and keep up without being built again', async () => {
    const all = [{ hall: 1 }, { beach: 1 }, { care: 1 }, { tents: 1 }, { home: 1 }, { h: town.hh[4] }, { f: town.firms[0] }]
    for (const z of all) {
      X.kit.dig({ ...z, id: 'mine' })
      expect(text(), JSON.stringify(Object.keys(z))).not.toMatch(bad)
    }
    const title = card().querySelector('h2')
    await weeks(8)
    expect(card().querySelector('h2')).toBe(title)
    expect(text()).not.toMatch(bad)
  })
  it('does not open a shop before the week it opens', async () => {
    await weeks(8)
    const later = town.firms.find((f) => f.from_ > 0)
    X.clock.live = X.clock.t = 5 // the shop has arrived, the island is still playing week 6
    X.kit.dig({ f: later, id: 'mine' })
    expect(X.kit.sel).toBeNull()
    X.clock.live = X.clock.t = town.live
    X.kit.dig({ f: later, id: 'mine' })
    expect(text()).toContain(later.n)
  })
  it('dates a changed rule by the week on the island', async () => {
    const { notesOf } = await import('../../notes.js')
    const mine = { ai: [{ t: 7, ok: true, mine: true, ch: [['minimum_wage_policy', 'low', 'high']] }, { t: 60, ok: false, mine: true, ch: [['land_tax', 0, 1]] }] }
    expect(notesOf(mine, 5)).toEqual({ minimum_wage_policy: 'Starts in week 8' })
    expect(notesOf(mine, 7)).toEqual({ minimum_wage_policy: 'Since week 8' })
  })
  it('leaves the other places out until they have a true number', async () => {
    X.kit.dig({ town: 1, id: 'mine' })
    await weeks(12)
    expect(text()).toContain('Other places join in week 14')
    expect(card().querySelector('.cmp').hidden).toBe(true)
    await weeks(16)
    expect(text()).toContain('Other places, same week')
    expect(card().querySelector('.cmp').hidden).toBe(false)
  })
  it('answers every question of the town hall from the first week on', async () => {
    X.kit.dig({ hall: 1, id: 'mine' })
    for (const to of [4, 24]) {
      for (const key of ['leader', 'savings', 'rent', 'news', 'money']) {
        tab(key)
        expect(text(), `${key} in week ${week}`).not.toMatch(bad)
      }
      if (to > week) await weeks(to)
    }
    tab('news')
    expect(text()).toContain('closed')
  })
  it('says a shop is new, then that it closed, while its card stays open', async () => {
    await weeks(8)
    X.kit.dig({ f: town.firms[1], id: 'mine' })
    expect(text()).toContain('New food shop')
    expect(card().querySelectorAll('.crew button')).toHaveLength(4)
    await weeks(16)
    expect(card().querySelector('.fate')).toBeNull()
    await weeks(20)
    expect(text()).toContain('Closed year 1, week 20')
    expect(card().querySelector('.fate').textContent).toContain('4 out of work')
  })
  it('keeps the numbers of a person who left', async () => {
    await weeks(12)
    X.kit.dig({ h: town.hh[7], id: 'mine' })
    expect(text()).toContain('Left town year 1, week 12')
    expect(text()).toContain('$800')
  })
  it('writes the name of a town as text', () => {
    vi.stubGlobal('fetch', () => new Promise(() => {}))
    X.kit.dig({ town: 1, id: 'mine' })
    expect(card().querySelector('i i, h2 i')).toBeNull()
    expect(text()).toContain('How My <i>Town</i> is doing')
    expect(text()).not.toMatch(bad)
  })
  it('closes when its town is taken away', () => {
    X.kit.dig({ hall: 1, id: 'mine' })
    X.towns.remove('mine')
    expect(card().classList.contains('on')).toBe(false)
    X.towns.add(town)
  })
})

describe('the rules of a town you run', () => {
  const change = (tick, value) => {
    town.ingest({ type: 'CONFIG_APPLIED', effectiveTick: tick, applied: { wage_tax_rate: value }, rejected: {} })
    X.towns.grew('mine')
  }
  it('are listed when nothing can change them', async () => {
    X.kit.dig({ hall: 1, id: 'mine' })
    expect(text()).toContain('You set the rules')
    tab('leader')
    expect(card().querySelectorAll('.rules > div').length).toBeGreaterThan(3)
  })
  it('are put in and taken out again, and stay in while weeks arrive', async () => {
    const out = vi.fn(),
      put = vi.fn((host) => {
        host.innerHTML = '<p>controls</p>'
        return out
      })
    X.hall.provideRules(put)
    X.kit.dig({ hall: 1, id: 'mine' })
    tab('leader')
    expect(put).toHaveBeenCalledTimes(1)
    expect(put.mock.calls[0][1]).toBe(town)
    await weeks(12)
    expect(put).toHaveBeenCalledTimes(1)
    change(9, 0.3)
    await look()
    expect(card().querySelector('.flip').textContent).toBe('1 change')
    expect(out).not.toHaveBeenCalled()
    card().querySelector('.flip').click()
    expect(out).toHaveBeenCalledTimes(1)
    expect(card().querySelector('.road')).not.toBeNull()
    expect(card().querySelector('.flip').textContent).toBe('Change rules')
    tab('leader')
    expect(put).toHaveBeenCalledTimes(2)
    X.kit.dig({ beach: 1, id: 'mine' })
    await look()
    expect(out).toHaveBeenCalledTimes(2)
  })
  it('never credit an AI leader with what you did', async () => {
    await weeks(12)
    change(9, 0.3)
    X.kit.dig({ hall: 1, id: 'mine' })
    tab('news')
    expect(text()).toContain('You raised the tax on paychecks')
    ;[...card().querySelectorAll('.news button')].find((b) => /raised/.test(b.textContent)).click()
    expect(card().querySelector('.then')).not.toBeNull()
    expect(text()).not.toMatch(/AI|leader/i)
    expect(text()).not.toMatch(bad)
  })
})
