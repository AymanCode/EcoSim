import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { openStage } from './stage.js'

const id = 'elm'
const find = selector => document.querySelector(selector)
const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
const lastJob = () => find('.cap button.employer')
const tab = key => find(`[data-v="${key}"]`)
let stage, core, kit, leases, lease, town

beforeEach(async () => {
  stage = await openStage()
  vi.stubGlobal('Path2D', class extends Path2D { bezierCurveTo() {} rect() {} })
  core = await import('../core.js')
  kit = await import('../kit.js')
  leases = await import('../lease.js')
  lease = leases.openLease()
  core.setRoot(document.body.appendChild(document.createElement('div')))
  core.clock.reset()
  kit.bootKit()
  const { bootGraph } = await import('../graph.js')
  const { bootCards } = await import('../cards.js')
  bootGraph()
  bootCards()
  town = createLiveTown({ id, name: 'Elm', setup: setupOf(4, 52), people: everyoneOf(4) })
  for (const message of weeksOf(1, 16, 4, {
    frame: tick => ({ firms: [shop(7, { staff: 1 }), ...(tick < 12 ? [shop(29, { staff: 1 })] : []), shop(44)] }),
    person: tick => i => {
      if (i === 3) return { firm: 7 }
      if (tick === 1 && i !== 0) return { firm: 44 }
      if (tick === 4 && i !== 0) return { firm: i === 1 ? 7 : 29 }
      if (tick === 16) return { firm: 44 }
      return { work: 1, firm: 0, pay: 0 }
    },
  })) town.ingest(message)
  stage.towns.add(town)
  history.replaceState(null, '', '/#' + id)
  kit.start(null, {
    loop() {}, labels: () => [{ html: '<b data-n="l:elm"></b>', go() {} }],
    num: () => 3, title: () => null, say: () => '', brand: () => ({ awn: '#336699' }),
    select: kit.relabel, unselect: kit.relabel,
  })
  core.clock.live = town.live
  core.clock.t = 11
})

afterEach(() => {
  leases.closeLease(lease)
  stage.towns.remove(id)
  stage.close()
  core.root.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('Waiting opens the latest employer in slot zero at this week and returns to the same seeker', () => {
  const sheet = kit.sheet
  kit.openFrom(find('#labels button'), () => kit.dig({ id, beach: 1 }))
  const crew = find('.crew')
  const seeker = crew.children[1]
  sheet.scrollTop = 121
  crew.scrollLeft = 87
  seeker.focus()
  seeker.click()
  expect(kit.sel.h).toBe(town.hh[1])
  expect(sheet.scrollTop).toBe(0)
  expect(find('.shead .b')).toHaveFocus()
  expect(lastJob()).toHaveAccessibleName(town.firms[0].n)
  sheet.scrollTop = 67
  lastJob().focus()
  lastJob().click()
  expect(kit.sel.f).toBe(town.firms[0])
  expect(core.clock.t).toBe(11)
  expect(sheet.scrollTop).toBe(0)
  expect(find('.shead .b')).toHaveFocus()
  expect(tab('staff')).toHaveAttribute('aria-selected', 'true')
  expect(find('.his').getAttribute('aria-valuetext')).toContain('Staff 1')
  tab('price').click()
  expect(tab('price')).toHaveAttribute('aria-selected', 'true')
  escape()
  expect(lastJob()).toHaveFocus()
  expect(sheet.scrollTop).toBe(67)
  // The list can reorder before Back. The original seeker is now first.
  town.hh[0].J[3] = 0
  find('.shead .b').click()
  expect(find('.crew').children[0]).toHaveFocus()
  expect(document.activeElement).toHaveTextContent(town.hh[1].name)
  expect(find('.crew').scrollLeft).toBe(87)
  expect(sheet.scrollTop).toBe(121)
  escape()
  stage.pass(0.1)
  expect(find('#labels button')).toHaveFocus()
  kit.dig({ id, f: town.firms[0] })
  expect(tab('sales')).toHaveAttribute('aria-selected', 'true')
})

test('Escape restores the replacement jobless button in the street map corner', () => {
  const corner = find('#corner')
  corner.innerHTML = '<button data-jobless>Waiting for work</button>'
  kit.openFrom(corner.firstChild, () => kit.dig({ id, beach: 1 }))
  corner.innerHTML = '<button data-jobless>Waiting for work</button>'
  escape()
  stage.pass(0.1)
  expect(corner.firstChild).toHaveFocus()
})

test('News preserves scaled totals without attaching a real loss to a sample or repeated crowd', async () => {
  const { bootHall } = await import('../hall.js')
  const hall = bootHall(true)
  Object.assign(core.route, { v: 'place', a: id })
  town.recorded = true
  core.clock.t = 15
  town.g.hired[15] = 1
  town.g.laid[15] = 2
  town.ev = [[16, 'close', 'South Garage', 1]]
  town.firms[0].st[3] = 4
  town.firms[0].st[4] = 2
  hall.to('news')
  for (const size of [40, 2, 4]) {
    core.setSize(size)
    kit.dig({ id, hall: 1 })
    const scale = size === 40 ? 10 : 1
    expect(find('.pair b')).toHaveTextContent(String(scale))
    expect(find('.pair p:nth-child(2) b')).toHaveTextContent(String(2 * scale))
    expect(find('.news')).toHaveTextContent(scale === 10 ? '10 jobs gone' : '1 job gone')
    expect(Boolean(find('.news [data-job-staff]'))).toBe(size === 4)
    kit.shut()
  }
  core.setSize(0)
})

test('Back restores the focused News row and its scroll container, even for repeated firm IDs', async () => {
  const { bootHall } = await import('../hall.js')
  const hall = bootHall(true)
  vi.spyOn(hall, 'open').mockImplementation(() => {
    const row = '<button data-job-staff="7">Northside Bakery</button>'
    kit.show(kit.head('Town hall', 'News') + `<div id="ask5"><div class="news">${row}${row}</div></div>`)
  })
  kit.dig({ id, hall: 1 })
  find('#ask5').scrollTop = 62
  kit.sheet.scrollTop = 90
  find('.news button:last-child').focus()
  kit.openStaff(id, { ...town.firms[0] })
  expect(kit.sel.hall).toBe(1)
  kit.openStaff(id, town.firms[0])
  expect(tab('staff')).toHaveAttribute('aria-selected', 'true')
  find('.shead .b').click()
  expect(find('.news button:last-child')).toHaveFocus()
  expect(find('#ask5').scrollTop).toBe(62)
  expect(kit.sheet.scrollTop).toBe(90)
})

test('a former employer can close without losing its staff history or changing the selected week', () => {
  kit.dig({ id, h: town.hh[2] })
  expect(lastJob()).toHaveAccessibleName(town.firms[1].n)
  lastJob().click()
  expect(kit.sel.f).toBe(town.firms[1])
  expect(find('.dn_')).toHaveTextContent('Closed')
  expect(find('.his').getAttribute('aria-valuetext')).toContain('Staff')
  expect(find('.fate')).toHaveTextContent('out of work')
  expect(core.clock.t).toBe(11)
})

test('a later job never leaks into an earlier reading or replaces the current employer', () => {
  kit.dig({ id, h: town.hh[0] })
  expect(find('.cap')).not.toHaveTextContent('Last job')
  core.clock.t = 15
  kit.upd()
  expect(lastJob()).toBeNull()
  expect(find('.dn_ .employer')).toHaveAccessibleName(town.firms[2].n)
})

test('a gap in a shop record is not proof it closed', () => {
  town.firms[0].z = town.firms[0].z.slice(0, 3)
  kit.dig({ id, h: town.hh[1] })
  expect(lastJob()).toBeNull()
})

test.each(['unknown slot', 'duplicate id', 'future founding'])('no older job substitutes for a latest job with %s', problem => {
  if (problem === 'unknown slot') town.hh[1].J[1] = 91
  if (problem === 'duplicate id') town.firms[1].id = town.firms[0].id
  if (problem === 'future founding') town.firms[0].from_ = 2
  kit.dig({ id, h: town.hh[1] })
  expect(find('.cap')).not.toHaveTextContent('Last job')
})
