// Every card, opened on a town that is still growing. The island itself is left out: jsdom cannot draw it.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_POLICY } from '../../../next/catalog.js'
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
    import('../record.js'), import('../hall.js'), import('../cards.js'), import('../isle.js'), import('../land.js'),
    import('../gl.js'), import('../planet.js'), import('../three.js'),
  ])
  const [core, kit, towns, leases, graph, record, hall, cards, { Isle }, { Land }, { GX }, { Planet }, { three }] = mods
  Object.assign(three, { Isle, Land, GX, Planet })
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
  X.towns.remove('quill')
  X.towns.remove('brack')
  X.towns.remove('verity')
  X.hall.provideRules(null)
  vi.restoreAllMocks()
})

describe('cards of a growing town', () => {
  it('holds the recorded staff count across the first visible weeks, including the peak, marker and hover', async () => {
    await weeks(20)
    town.recorded = true // a recording starts in week 13, between two readings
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
    // Week 1 is a reading of its own, with no part of week 4 in it. Week 5 is a quarter of the way to week 8.
    expect(card().querySelector('.who b').textContent).toBe('$' + h.c[0])
    X.clock.t = 4
    X.kit.upd()
    expect(card().querySelector('.who b').textContent).toBe('$' + Math.round(h.c[1] + (h.c[2] - h.c[1]) / 4).toLocaleString('en-US'))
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

describe('weekly readings beside a decision', () => {
  const outcome = () => card().querySelector('.then')
  const rows = () => [...outcome().querySelectorAll(':scope > div')]
  const showWeek = (week) => {
    X.clock.t = week - 1
    X.kit.upd()
  }
  const recorded = async (week, id = 'quill') => {
    const { fromFile } = await import('../recorded.js')
    X.towns.add(fromFile(JSON.parse(readFileSync('public/island/' + id + '.json', 'utf8'))))
    X.clock.live = 259
    X.clock.last = 259
    X.clock.t = week - 1
    X.kit.dig({ hall: 1, id })
    tab('leader')
  }
  const apply = async (applied, effectiveTick = 16) => {
    await weeks(24)
    town.ingest({ type: 'CONFIG_APPLIED', effectiveTick, applied, rejected: {} })
    X.towns.grew('mine')
    X.kit.dig({ hall: 1, id: 'mine' })
    tab('leader')
    card().querySelector('.flip').click()
    card().querySelector('button.rul').click()
  }
  it('uses the service cap in force in Quillmoor, with tax second and the next decision as the limit', async () => {
    await recorded(157)
    card().querySelectorAll('button.rul')[4].click()
    expect(outcome()).toHaveTextContent(/Year 3, week 15.*Year 3, week 42/)
    expect(outcome()).toHaveTextContent('26 weeks later')
    expect(rows()[0]).toHaveTextContent(/Service price.*\$47\.27.*\$30\.62.*▼ \$16\.65/)
    expect(outcome()).toHaveTextContent(/Service price.*year 3, week 16.*\$47\.29/)
    expect(rows()[1]).toHaveTextContent(/Pay tax.*\$6\.10.*\$8\.60.*▲ \$2\.50/)
    expect(rows()[2]).toHaveTextContent(/want a job.*41.*34.*▼ 7/)
    expect(rows()[3]).toHaveTextContent(/mood.*52.*48.*▼ 4/)
    expect(rows()[4]).toHaveTextContent(/hall money.*\$617k.*\$545k.*▼ \$72k/)
    expect(text()).toContain('Rules now')
    expect(text()).toContain('Service prices near five times normal')
    expect(X.clock.t).toBe(156)
  })
  it('starts both tax rows before the Brackwater cuts, even when receipts then grow', async () => {
    await recorded(157, 'brack')
    card().querySelectorAll('button.rul')[5].click()
    expect(outcome()).toHaveTextContent(/Year 3, week 41.*Year 4, week 1/)
    expect(rows()[0]).toHaveTextContent(/Pay tax.*\$3\.20.*\$1\.90.*▼ \$1\.30/)
    expect(rows()[1]).toHaveTextContent(/Hall income.*\$15\.90.*\$14\.30.*▼ \$1\.60/)
  })
  it('includes the first week of a pay tax cut alongside a wage change', async () => {
    await recorded(157, 'brack')
    card().querySelectorAll('button.rul')[2].click()
    expect(rows()[1]).toHaveTextContent(/Pay tax.*\$3\.60.*\$2\.40.*▼ \$1\.20/)
  })
  it('shows the drop to zero in Port Verity', async () => {
    await recorded(157, 'verity')
    card().querySelectorAll('button.rul')[1].click()
    expect(outcome()).toHaveTextContent(/Year 1, week 41.*Year 2, week 16/)
    expect(outcome()).toHaveTextContent(/Pay tax.*\$0\.90.*\$0\.00.*▼ \$0\.90/)
  })
  it('compares a live tax cut with the last week before it took effect', async () => {
    await apply({ wage_tax_rate: 0 }, 11)
    town.w.wtax[9] = 6.7
    town.w.wtax.fill(0, 10)
    showWeek(20)
    expect(outcome()).toHaveTextContent(/Year 1, week 10.*Year 1, week 20/)
    expect(rows()[0]).toHaveTextContent(/Pay tax.*\$6\.70.*\$0\.00.*▼ \$6\.70/)
    expect(rows()[1]).toHaveTextContent(/want a job.*0.*0.*same/)
    expect(outcome()).toHaveTextContent(/Jobs.*year 1, week 8/)
  })
  it('honors a rewind, offers a deliberate seek and never reads beyond the played week', async () => {
    await recorded(123)
    X.clock.live = 128.7
    card().querySelectorAll('button.rul')[4].click()
    expect(outcome()).toHaveTextContent('3 weeks later')
    expect(outcome()).not.toHaveTextContent('$30.62')
    showWeek(119)
    expect(outcome()).not.toHaveTextContent('$47.29')
    outcome().querySelector('button').click()
    expect(X.clock.t).toBe(128)
    expect(outcome()).toHaveTextContent('9 weeks later')
    showWeek(120.9)
    expect(outcome()).toHaveTextContent('$47.29')
    expect(outcome()).not.toHaveTextContent(/later|▼|▲|same/)
  })
  it('keeps a decision off the notice board until the week it starts', async () => {
    await apply({ wage_tax_rate: 0 }, 11)
    const board = () => X.hall.Hall.shown({ id: 'mine' })
    showWeek(20)
    expect(board()?.t).toBe(10)
    showWeek(11)
    expect(board()?.t).toBe(10)
    for (const week of [10, 3, 1]) {
      showWeek(week)
      expect(outcome()).toHaveTextContent('This decision is ahead of the slider.')
      expect(board(), `week ${week}`).toBeNull()
    }
  })
  it('keeps only context for a decision that changed nothing', async () => {
    await recorded(260)
    ;[...card().querySelectorAll('button.rul')].at(-1).click()
    expect(text()).toContain('No rule changed')
    expect(rows()).toHaveLength(3)
    expect(outcome()).toHaveTextContent('10 weeks later')
    expect(outcome()).not.toHaveTextContent(/Service price|Typical pay|Starts/)
  })
  it('keeps the notice board on the original decision when seeking to the next boundary', async () => {
    await recorded(120)
    X.hall.Hall.to('leader', 'now')
    outcome().querySelector('button').click()
    expect(X.clock.t).toBe(145)
    expect(rows()[0]).toHaveTextContent(/Service price.*\$47\.27.*\$30\.62/)
    expect(outcome()).toHaveTextContent(/year 3, week 16.*\$47\.29/)
    expect(outcome()).toHaveTextContent('26 weeks later')
    card().querySelector('[aria-label="Later decision"]').click()
    expect(outcome()).toHaveTextContent('Decision week')
    expect(outcome()).not.toHaveTextContent('Service price')
  })
  it('measures typical weekly pay, independent of the floor and future readings', async () => {
    await apply({ minimum_wage_policy: 'high' })
    town.w.pay[14] = 38.2
    town.w.pay[15] = 50
    town.w.pay[16] = 51.4
    town.w.pay[17] = 800
    showWeek(17.8)
    expect(text()).toMatch(/Minimum wage.*\$36 a week.*\$50 a week/)
    expect(rows()[0]).toHaveTextContent(/Typical pay.*\$38\.20.*\$51\.40.*▲ \$13\.20/)
    expect(outcome()).toHaveTextContent('1 week later')
  })
  it('uses housing prices even with arrears, and distinguishes zero from a missing endpoint', async () => {
    await apply({ rent_stabilization_level: 'strict' })
    expect(rows()[0]).toHaveTextContent(/Weekly rent.*\$10\.00.*\$10\.00.*same/)
    town.w.ph[14] = null
    town.w.ph[19] = 0
    showWeek(20)
    expect(rows()[0]).toHaveTextContent(/—.*\$0\.00/)
    expect(rows()[0]).not.toHaveTextContent(/same|▼|▲/)
    town.w.ph[14] = 10
    town.w.ph[20] = Infinity
    showWeek(21)
    expect(rows()[0]).toHaveTextContent(/\$10\.00.*—/)
    expect(rows()[0]).not.toHaveTextContent(/same|▼|▲|\$0\.00/)
    expect(text()).not.toMatch(bad)
  })
  it('shows no reading for a missing service price, even with a real food price', async () => {
    await apply({ price_stabilization_target: 'services', price_stabilization_level: 'strict' })
    expect(rows()[0]).toHaveTextContent(/Service price.*—.*—/)
    expect(rows()[0]).not.toHaveTextContent(/same|▼|▲|\$/)
  })
  it('does not join prices across a gap or count an interpolated jobs reading', async () => {
    await apply({ rent_stabilization_level: 'soft' })
    town.w.ph[17] = null
    showWeek(19)
    expect(rows()[0]).toHaveTextContent(/\$10\.00.*\$10\.00/)
    expect(rows()[0].querySelector('path').getAttribute('d').match(/M/g)).toHaveLength(2)
    expect(rows()[1]).toHaveTextContent(/want a job.*0.*—/)
    showWeek(20)
    expect(rows()[1]).toHaveTextContent(/want a job.*0.*0.*same/)
  })
  it('prioritizes a changed sector over tax and never substitutes a care price', async () => {
    await apply({ wage_tax_rate: 0.2, price_stabilization_target: 'food', price_stabilization_level: 'strict' })
    expect(rows()[0]).toHaveTextContent(/Food price.*\$5\.13.*\$5\.13/)
    town.ingest({ type: 'CONFIG_APPLIED', effectiveTick: 21, applied: { price_stabilization_target: 'healthcare' } })
    X.towns.grew('mine')
    X.kit.upd()
    card().querySelector('[aria-label="Later decision"]').click()
    expect(outcome()).not.toHaveTextContent(/Food price|Service price|Weekly rent|Pay tax/)
    expect(rows()).toHaveLength(3)
  })
})

describe('what came of the town hall hiring people', () => {
  // One transfer in week 10 and one person at $54.14 a week, as the server sends it.
  const hired = (tick, start = 10) => ({
    ...frame(tick),
    firms: [...frame(tick).firms, ...(tick >= start ? [shop(26, { name: 'PublicWorks26', sector: 'PublicWorks', isBaseline: true, staff: 1 })] : [])],
    curated: {
      townHallCash: 900000 - (tick >= start ? 200000 : 0) - 10 * tick,
      ...(tick >= start ? { publicWorks: { moved: tick === start ? 200000 : 0, paid: 54.14, left: 200000 - 54.14 * (tick - start + 1), staff: 1 } } : {}),
    },
  })
  const works = (many = 1, start = 10) => (tick) => (i) => (tick >= start && i >= N - many ? { firm: 26 } : person(tick)(i))
  const play = async (to, { rule = [], frames = hired, people = works() } = {}) => {
    const inForce = (tick) => Object.assign({ ...DEFAULT_POLICY }, ...rule.filter(([from]) => from <= tick).map(([, applied]) => applied))
    for (const m of weeksOf(week + 1, to, N, { frame: (tick) => ({ ...frames(tick), policy: inForce(tick) }), person: people })) {
      if (m.type !== 'PEOPLE') for (const [tick, applied] of rule) if (tick === m.tick) town.ingest({ type: 'CONFIG_APPLIED', effectiveTick: tick, applied, rejected: {} })
      town.ingest(m)
    }
    week = to
    X.towns.grew('mine')
    await look()
  }
  const at = (tick) => {
    X.clock.t = tick - 1
    X.kit.upd()
  }
  const came = () => card().querySelector('.came')
  const amounts = () => [...came().querySelectorAll('.sums p')].map((p) => [...p.children].map((n) => n.textContent))
  const openChange = (n = 0) => {
    X.kit.dig({ hall: 1, id: 'mine' })
    tab('leader')
    card().querySelector('.flip').click()
    card().querySelectorAll('button.rul')[n].click()
  }
  const ON = { public_works: 'on' }, OFF = { public_works: 'off' }

  it('names the person first, then three amounts with their own dates', async () => {
    await play(24, { rule: [[10, ON]] })
    openChange()
    expect(came().querySelector('.team strong').textContent).toBe('1 person works there')
    expect(came().querySelector('.team u').textContent).toBe(town.hh[N - 1].name)
    expect(came().querySelector('.team time').textContent).toBe('year 1, week 24')
    expect(amounts()).toEqual([
      ['$200,000', 'moved to the crew', 'year 1, week 10'],
      ['$812', 'paid in wages', 'weeks 10 to 24'],
      ['$199,188', 'still with the crew', 'year 1, week 24'],
    ])
    expect(came().previousElementSibling.className).toBe('chg')
    expect(text()).not.toMatch(bad)
  })
  it('accounts for every dollar that was moved, in every week', async () => {
    const frames = (tick) => {
      const made = hired(tick), crew = made.curated.publicWorks
      if (crew) Object.assign(crew, { paid: 64.25, left: 200000 - 64.25 * (tick - 9) }) // half dollars, every second week
      return made
    }
    await play(24, { rule: [[10, ON]], frames })
    openChange()
    for (let week = 10; week <= 24; week++) {
      at(week)
      const [moved, paid, left] = amounts().map(([amount]) => Number(amount.replace(/\D/g, '')))
      expect([week, paid + left]).toEqual([week, moved])
    }
  })
  it('opens the person, and Back returns to the same decision, week, scroll and link', async () => {
    await play(24, { rule: [[10, ON], [14, { wage_tax_rate: 0.3 }]] })
    openChange(0)
    expect(came().hidden).toBe(false)
    at(13)
    const said = came().textContent
    card().scrollTop = 40
    came().querySelector('button').click()
    expect(card().querySelector('h2').textContent).toContain(town.hh[N - 1].name)
    card().querySelector('.shead .b').click()
    expect(came().textContent).toBe(said)
    expect(X.clock.t).toBe(12)
    expect(card().scrollTop).toBe(40)
    expect(document.activeElement).toBe(came().querySelector('button'))
    // Closing the hall and opening it again starts from its first page, as before.
    card().querySelector('.shead .x').click()
    X.kit.dig({ hall: 1, id: 'mine' })
    expect(came()).toBeNull()
  })
  it('opens the staff chart of a larger crew and comes back', async () => {
    await play(24, { rule: [[10, ON]], people: works(3) })
    openChange()
    expect(came().querySelector('strong').textContent).toBe('3 people work there')
    came().querySelector('button').click()
    expect(card().querySelector('h2').textContent).toContain(town.firms.find((f) => f.k === 'PublicWorks').n)
    expect(X.kit.sel.staff).toBe(true)
    card().querySelector('.shead .b').click()
    expect(document.activeElement).toBe(came().querySelector('button'))
  })
  it('shows nothing before the decision, and only its own weeks after a rewind', async () => {
    await play(24, { rule: [[10, ON]] })
    openChange()
    at(9)
    expect(came()?.textContent ?? '').toBe('')
    expect(text()).not.toMatch(/\$200,000|person works there/)
    at(10)
    expect(amounts()).toEqual([['$200,000', 'moved to the crew', 'year 1, week 10'], ['$54', 'paid in wages', 'week 10'], ['$199,946', 'still with the crew', 'year 1, week 10']])
    at(24)
    expect(amounts()[1][2]).toBe('weeks 10 to 24')
  })
  it('says when the hall has not started a crew', async () => {
    await play(24, { rule: [[10, ON]], frames: (tick) => hired(tick, tick >= 24 ? 24 : 99), people: works(1, 24) })
    openChange()
    at(20)
    expect(came().textContent).toBe('No crew yet. The hall has not moved money for one.')
  })
  it('says who and what is left once the rule is off, and does not call anyone hired when it is on again', async () => {
    await play(28, { rule: [[10, ON], [16, OFF], [22, ON]] })
    openChange(1)
    at(20)
    expect(came().querySelector('strong').textContent).toBe('1 person still works there')
    expect(amounts()).toEqual([['$199,404', 'still with the crew', 'year 1, week 20']])
    card().querySelector('[aria-label="Later decision"]').click()
    at(28)
    expect(came().querySelector('strong').textContent).toBe('1 person works there')
    expect(amounts().map(([, what]) => what)).toEqual(['paid in wages', 'still with the crew'])
    card().querySelector('[aria-label="Earlier decision"]').click()
    card().querySelector('[aria-label="Earlier decision"]').click()
    expect(amounts()[1]).toEqual(['$325', 'paid in wages', 'weeks 10 to 15'])
  })
  it('leaves out what an older server never sent', async () => {
    await play(24, { rule: [[10, ON]], frames: (tick) => ({ ...hired(tick), curated: {} }) })
    openChange()
    expect(came().querySelector('strong').textContent).toBe('1 person works there')
    expect(amounts()).toEqual([])
    expect(came().textContent).not.toContain('$')
  })
  it('sits below every change of a decision that made several, and keeps the button that moves the week', async () => {
    await play(24, { rule: [[10, { wage_tax_rate: 0.3, ...ON }]] })
    openChange()
    expect(card().querySelectorAll('.chg > div')).toHaveLength(2)
    at(12)
    expect(came().querySelectorAll('.sums p')).toHaveLength(3)
    card().querySelector('.then [data-jump]').click()
    expect(X.clock.t).toBe(23)
    expect(amounts()[1][2]).toBe('weeks 10 to 24')
  })
  it('gives the headcount in the list of rules and leads to the same facts', async () => {
    const rule = [[10, ON], [14, { wage_tax_rate: 0.3 }]]
    await play(24, { rule })
    openChange(1)
    expect(came().hidden).toBe(true)
    const row = card().querySelector('.rules [data-hiring]')
    expect(row.parentElement.querySelector('em').textContent).toBe('1 person')
    row.click()
    expect(amounts()).toHaveLength(3)
    expect(document.activeElement).toBe(came().querySelector('button'))
  })
  it('leads nowhere from the list of rules until a town that began with the rule has a crew', async () => {
    Object.assign(town.pt[0][1], ON)
    await play(28, { rule: [[0, ON], [14, { wage_tax_rate: 0.3 }]], frames: (tick) => hired(tick, 20), people: works(1, 20) })
    openChange()
    const row = () => [...card().querySelectorAll('.rules > div')].find((n) => n.textContent.startsWith('Town hall hires people'))
    at(18)
    expect(row().textContent).toContain('No one yet')
    expect(row().querySelector('button')).toBeNull()
    at(28)
    expect(row().textContent).toContain('1 person')
    row().querySelector('button').click()
    expect(X.kit.sel.staff).toBe(true)
    card().querySelector('.shead .b').click()
    expect(document.activeElement).toBe(row().querySelector('button'))
  })
  it('writes the name of a person as text', async () => {
    await play(24, { rule: [[10, ON]] })
    vi.spyOn(town.hh[N - 1], 'name', 'get').mockReturnValue('<i>Mo</i>')
    openChange()
    expect(came().querySelector('u').textContent).toBe('<i>Mo</i>')
    expect(came().querySelector('u i')).toBeNull()
  })
  it('gives a recorded town its people without money it never recorded', async () => {
    const { fromFile } = await import('../recorded.js')
    X.towns.add(fromFile(JSON.parse(readFileSync('public/island/halden.json', 'utf8'))))
    X.clock.live = X.clock.last = 259
    X.clock.t = 200
    X.kit.dig({ hall: 1, id: 'halden' })
    tab('leader')
    const n = X.decisionsOf('halden').findIndex((d) => d.list.some((c) => c.kind === 'Public jobs'))
    card().querySelectorAll('button.rul')[n].click()
    expect(came().textContent).not.toMatch(/\$|hired|moved/)
    expect(text()).toMatch(/people now work for it/)
    came().querySelector('button').click()
    expect(X.kit.sel.staff).toBe(true)
    card().querySelector('.shead .b').click()
    expect(document.activeElement).toBe(came().querySelector('button'))
  })

  describe('and the hall’s weekly money', () => {
    // 50 comes in a week and the hall falls by 10, so 60 goes out, also in the weeks around the transfer.
    it('leaves the transfer out of the weekly spending and dates it beside the estimate', async () => {
      await play(44, { rule: [[20, ON]], frames: (tick) => hired(tick, 20), people: works(1, 20) })
      const H = X.hall.Hall
      for (const tick of [19, 20, 21, 27, 28, 44]) {
        const b = H.budget('mine', tick - 1)
        expect([b.in, b.out, b.gap], `week ${tick}`).toEqual([50, 60, -10])
      }
      const lines = (tick) => H.budget('mine', tick - 1).moved
      expect(lines(19)).toEqual([])
      expect(lines(20)).toEqual([{ t: 19, amount: 200000 }])
      expect(lines(27)).toEqual([{ t: 19, amount: 200000 }])
      expect(lines(28)).toEqual([])
      X.kit.dig({ hall: 1, id: 'mine' })
      tab('money')
      const once = () => [...card().querySelectorAll('.once p > *')].map((n) => n.textContent)
      at(22)
      expect(once()).toEqual(['$200,000', 'moved to the crew, once', 'year 1, week 20'])
      at(19)
      expect(once()).toEqual([])
      at(44)
      expect(once()).toEqual([])
    })
    it('keeps the numbers of a town that never recorded it', async () => {
      await play(28, { rule: [[20, ON]], frames: (tick) => ({ ...hired(tick, 20), curated: { townHallCash: hired(tick, 20).curated.townHallCash } }), people: works(1, 20) })
      expect(X.hall.Hall.budget('mine', 18)).toMatchObject({ out: 60, moved: [] })
      expect(X.hall.Hall.budget('mine', 21)).toMatchObject({ out: 25060, moved: [] })
    })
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
