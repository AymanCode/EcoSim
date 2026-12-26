// Every card, opened on a town that is still growing. The island itself is left out: jsdom cannot draw it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { BEHIND_ON_RENT } from '../../codes.js'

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
  ...(i === 4 ? {
    savings: 100 * tick,
    rent: ({ 1: 20, 4: 35, 8: 0 })[tick] ?? 45,
    owes: tick === 4 ? 12 : 0,
    home: tick === 4 ? BEHIND_ON_RENT : 0,
  } : {}),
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
    import('../record.js'), import('../hall.js'), import('../cards.js'), import('../isle.js'),
  ])
  const [core, kit, towns, leases, graph, record, hall, cards, { Isle }] = mods
  X = { ...core, ...towns, ...leases, kit, hall, cards, Isle }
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
  delete X.Isle.isl.mine
  X.closeLease(lease)
  X.towns.remove('mine')
  X.hall.provideRules(null)
  vi.restoreAllMocks()
})

describe('cards of a growing town', () => {
  it('holds the recorded staff count across the first visible weeks, including the peak, marker and hover', async () => {
    await weeks(20)
    const f = town.firms[0]
    f.st.splice(3, 3, 438, 384, 0)
    const c = canvas()
    const path = vi.spyOn(Path2D.prototype, 'lineTo')
    Object.defineProperties(c, { fillText: { value: vi.fn() }, arc: { value: vi.fn() } })
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 364, height: 180, left: 0 })
    HTMLCanvasElement.prototype.getContext.mockReturnValue(c)
    X.clock.t = 12
    X.kit.dig({ id: 'mine', f, staff: true })
    const graph = card().querySelector('.his')
    expect(c.fillText.mock.calls.map(([s]) => s)).toContain('most 438')
    const [[x, before], [at, after]] = path.mock.calls
    expect(at).toBe(x)
    expect(before).toBeLessThan(after)
    for (const [t, number] of [[12, 438], [13, 438], [14.99, 438], [15, 384], [19, 0]]) {
      X.clock.t = t
      c.fillText.mockClear()
      c.arc.mockClear()
      // Peek at the left edge, where week 13 still uses the week 12 reading.
      graph.onpointermove({ pointerType: 'mouse', clientX: 5 })
      expect(card().querySelector('.cut b')).toHaveTextContent(String(number))
      expect(graph).toHaveAttribute('aria-valuetext', expect.stringContaining('Staff ' + number))
      const labels = c.fillText.mock.calls.map(([s]) => s)
      expect(labels).toContain('438')
      const y = radius => c.arc.mock.calls.find(([, , r]) => r === radius)[1]
      expect(y(3.4)).toBeCloseTo(y(5.5))
      if (number === 438) expect(y(6.5)).toBeCloseTo(y(3.4))
      else expect(y(6.5)).toBeGreaterThan(y(3.4))
    }
    tab('sales')
    expect(graph.getAttribute('aria-valuetext')).not.toContain('Staff')
    tab('staff')
    expect(graph.getAttribute('aria-valuetext')).toContain('Staff 0')
  })

  it('follows the resident to a shop only while it trades at the displayed reading', async () => {
    await weeks(20)
    const action = document.querySelector('#explore-action')
    const lookAt = (t) => {
      X.clock.t = t
      X.kit.words(true)
    }
    lookAt(7)
    expect(action).toHaveAccessibleDescription('$36 weekly pay')
    document.querySelector('[aria-label="Next stop"]').click()
    expect(action).toHaveAccessibleName('Visit ' + town.firms[1].n)
    expect(action).toHaveAccessibleDescription('$90 in sales')
    for (const t of [6, 19]) {
      lookAt(t)
      expect(action).toHaveAccessibleName('Visit ' + town.firms[0].n)
      expect(action).toHaveAccessibleDescription('$200 in sales')
      lookAt(7)
      expect(action).toHaveAccessibleName('Visit ' + town.firms[1].n)
    }
    action.click()
    expect(X.kit.sel.f).toBe(town.firms[1])
    expect(text()).toContain(town.firms[1].n)
  })

  it('shows rent from the selected reading after later weeks arrive and after extension', async () => {
    await weeks(8)
    X.Isle.isl.mine = { n: N, folk: [{ home: 1, i: 4, h: town.hh[4] }] }
    X.kit.dig({ home: 1, id: 'mine' })
    const show = (t) => {
      X.clock.t = t
      X.kit.upd()
      return card().querySelector('.dn_').textContent
    }
    expect([show(0), show(3), show(7)]).toEqual([
      'Rent about $20 a week', 'Rent about $35 a week', 'Rent about $0 a week',
    ])
    town.ingest({ type: 'EXTENDED', horizonTick: 56 })
    await weeks(12)
    expect([show(11), show(7), show(3), show(0)]).toEqual([
      'Rent about $45 a week', 'Rent about $0 a week', 'Rent about $35 a week', 'Rent about $20 a week',
    ])
  })
  it('shows live arrears in dollars', async () => {
    await weeks(4)
    X.kit.dig({ h: town.hh[4], id: 'mine' })
    expect(card().querySelector('.cap').textContent).toContain('Owes $12 in rent.')
  })
  it('starts live savings at the first reading even when later readings have arrived', async () => {
    await weeks(8)
    X.kit.dig({ h: town.hh[4], id: 'mine' })
    const showSavings = (t) => {
      X.clock.t = t
      X.kit.upd()
      return card().querySelector('.who b').textContent
    }
    expect([0, 1, 2, 3, 5, 7].map(showSavings)).toEqual(['$100', '$200', '$300', '$400', '$600', '$800'])
  })
  it('keeps recorded rent, arrears units and interpolation', async () => {
    const { Someone } = await import('../everyone.js')
    await weeks(8)
    town.recorded = true
    const h = new Someone({ ...town.folk, rent: Array(N).fill(27) }, 4)
    X.Isle.isl.mine = { n: N, folk: [{ home: 1, i: 4, h }] }
    X.kit.dig({ home: 1, id: 'mine' })
    expect(card().querySelector('.dn_').textContent).toBe('Rent about $27 a week')
    X.clock.t = 0
    X.kit.upd()
    expect(card().querySelector('.dn_').textContent).toBe('Rent about $27 a week')
    X.kit.dig({ h, id: 'mine' })
    expect(card().querySelector('.who b').textContent).toBe('$175')
    X.clock.t = 3
    X.kit.upd()
    expect(card().querySelector('.cap').textContent).toContain('Owes $24 in rent.')
  })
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
  it('keeps pay and the other five trends local before and after week 14', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}))
    const action = document.querySelector('#explore-action')
    document.querySelector('[aria-label="Previous stop"]').click()
    await weeks(12)
    X.kit.words(true)
    expect(action).toHaveAccessibleName('Explore pay')
    action.click()
    const graph = card().querySelector('.his')
    expect(card().querySelector('[aria-selected="true"]')).toHaveTextContent('Pay')
    expect(card().querySelector('.cut b')).toHaveTextContent('$36')
    for (const to of [12, 16, 14]) {
      if (to > week) await weeks(to)
      X.clock.set(to - 1, true)
      X.kit.words(true)
      expect(action).toHaveAccessibleName('Explore pay')
      for (const key of ['jobs', 'pay', 'food', 'rent', 'saved', 'mood']) {
        tab(key)
        expect(card().querySelector('.his')).toBe(graph)
        expect(graph).toHaveAttribute('aria-valuenow', String(to - 1))
        expect(text()).not.toMatch(/other places|week 14|Halden|Verity/i)
        expect(card().querySelector('.cmp')).toBeNull()
      }
    }
    expect(request).not.toHaveBeenCalled()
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
  it('keeps the same arrow focused when playback closes a shop and rewind opens it again', async () => {
    await weeks(16)
    X.kit.dig({ f: town.firms[1], id: 'mine' })
    const previous = () => card().querySelector('[aria-label="Previous business"]')
    card().querySelector('.pl').click()
    card().querySelector('[aria-label="Next business"]').click()
    previous().click()
    expect(previous()).toHaveFocus()
    await weeks(20)
    expect(card().querySelector('.fate')).toBeTruthy()
    expect(previous()).toHaveFocus()
    X.clock.set(15, false)
    X.kit.upd()
    expect(card().querySelector('.fate')).toBeNull()
    expect(previous()).toHaveFocus()
  })
  it('focuses Close if playback leaves only the current shop open', async () => {
    await weeks(16)
    X.kit.dig({ f: town.firms[0], id: 'mine' })
    card().querySelector('[aria-label="Next business"]').focus()
    await weeks(20)
    expect(card().querySelector('.browse')).not.toBeVisible()
    expect(card().querySelector('.shead .x')).toHaveFocus()
  })
  it('counts only current residents in Health, including on rewind', async () => {
    await weeks(16)
    X.kit.page.q = 'health'
    expect(X.kit.lensSay('mine', 15)).toContain('<b>1</b>of 19 in poor health')
    expect(X.kit.lensSay('mine', 7)).toContain('<b>1</b>of 20 in poor health')
  })
  it('moves away from a closed shop without adding a card and restores choices on rewind', async () => {
    await weeks(20)
    X.kit.dig({ f: town.firms[1], id: 'mine' })
    const next = () => card().querySelector('[aria-label="Next business"]')
    next().click()
    expect(X.kit.sel.f).toBe(town.firms[0])
    expect(card().querySelector('.browse').hidden).toBe(true)
    expect(card().querySelector('.shead .x')).toHaveFocus()
    expect(X.kit.eco.trail).toHaveLength(0)
    X.clock.set(15, false)
    X.kit.upd()
    expect(card().querySelector('.browse')).toHaveTextContent('1 of 2')
    next().click()
    expect(X.kit.sel.f).toBe(town.firms[1])
    expect(X.clock.t).toBe(15)
  })
  it('skips departed people while preserving a real back destination', async () => {
    await weeks(12)
    X.kit.dig({ f: town.firms[0], id: 'mine' })
    X.kit.dig({ h: town.hh[6], id: 'mine' })
    card().querySelector('[aria-label="Next resident"]').click()
    expect(X.kit.sel.h).toBe(town.hh[8])
    expect(X.kit.eco.trail).toHaveLength(1)
    card().querySelector('[aria-label="Previous resident"]').click()
    expect(X.kit.sel.h).toBe(town.hh[6])
    card().querySelector('.shead .b').click()
    expect(X.kit.sel.f).toBe(town.firms[0])
    expect(X.kit.eco.trail).toHaveLength(0)
  })
  it('matches the resident health label and chart to the work status, including on rewind', async () => {
    await weeks(16)
    const h = town.hh[8]
    h.he[3] = 49
    h.he[4] = 50
    X.kit.dig({ id: 'mine', h })
    const status = (state) => {
      const v = card().querySelector('.who [data-health]')
      expect(v).toHaveAttribute('title', X.kit.HEALTH_LABELS[state])
      expect(v).toHaveStyle({ color: X.kit.HEALTH_COLORS[state] })
      expect(card().querySelector('.his').getAttribute('aria-valuetext')).toContain(X.kit.HEALTH_LABELS[state])
    }
    status(2)
    X.clock.set(12, false)
    X.kit.upd()
    status(1)
    X.kit.dig({ id: 'mine', h: town.hh[5] })
    status(0)
  })
  it('keeps the numbers of a person who left', async () => {
    await weeks(12)
    X.kit.dig({ h: town.hh[7], id: 'mine' })
    expect(text()).toContain('Left town year 1, week 12')
    expect(card().querySelector('.who [data-health]')).toHaveAttribute('data-health', '-1')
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
  it('shows your rule in News for eight weeks starting on its effective week, even on rewind', async () => {
    await weeks(44)
    change(36, 0.3)
    X.kit.dig({ hall: 1, id: 'mine' })
    tab('news')
    const when = (week) => {
      X.clock.t = week - 1
      X.kit.upd()
      const item = [...card().querySelectorAll('.news > *')].find((row) => row.textContent.startsWith('You '))
      return item?.querySelector('small').textContent
    }
    expect([35, 36, 37, 43, 44, 36, 35].map(when)).toEqual([
      undefined, 'this week', 'last week', '7 weeks ago', undefined, 'this week', undefined,
    ])
  })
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
