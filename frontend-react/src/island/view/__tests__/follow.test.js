import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fakeSocketFactory } from '../../../next/__tests__/fakeSocket.js'
import { DEFAULT_POLICY } from '../../../next/catalog.js'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { startRun } from '../../live/run.js'
import { openStage } from './stage.js'

const find = selector => document.querySelector(selector)
const action = () => find('#explore-action')
const sheet = () => find('#sheet')
const next = noun => find(`[aria-label="Next ${noun}"]`).click()
const close = () => find('.shead .x').click()
const runs = []
let stage, core, kit, lease, leases

function launch(ids = ['elm', 'birch']) {
  const { FakeSocket, sockets } = fakeSocketFactory()
  const plan = {
    mode: ids.length === 2 ? 'compare' : 'play', seed: 7, households: 4, years: 1,
    towns: ids.map(id => ({ id, name: id.toUpperCase(), policy: DEFAULT_POLICY })),
  }
  const run = startRun(plan, { WebSocketImpl: FakeSocket, url: 'ws://test/ws', createLandPlan: null })
  runs.push(run)
  sockets.forEach((socket, i) => {
    socket.open()
    socket.receive({ type: 'SESSION', sessionId: ids[i] })
  })
  sockets.forEach((socket, i) => {
    const people = everyoneOf(4)
    if (i) {
      people.ids.reverse()
      people.ages.reverse()
    }
    socket.receive({ type: 'SETUP_COMPLETE', config: setupOf(4, 52), people })
    for (const message of weeksOf(1, 8, 4, {
      frame: tick => ({
        firms: [shop(1, { lastRevenue: 10 }), shop(12), shop(19, { lastRevenue: 20 })],
        policy: { ...DEFAULT_POLICY, benefit_level: tick < 5 ? 'low' : 'crisis' },
      }),
      person: tick => row => {
        if (i) return { savings: 100 * tick + row, pay: 40 + row }
        if (row === 1) return tick === 8 ? { work: 3 } : { firm: tick < 4 ? 1 : 12 }
        if (row === 2) return { work: 1, firm: 0 }
        if (row === 3) return { work: 2, firm: 0 }
        return {}
      },
    })) socket.receive(message)
  })
  run.towns.forEach(town => stage.towns.add(town))
  return run.towns
}

function show(path = 'elm', drawing = {}) {
  history.replaceState(null, '', '/#' + path)
  kit.start(null, {
    loop() {}, labels: () => [], title: () => null, say: () => '',
    select: kit.relabel, unselect: kit.relabel, brand: () => ({ awn: '#336699' }),
    ...drawing,
  })
  core.clock.live = 7
  seek(3)
}

function seek(t) {
  core.clock.t = t
  kit.words(true)
  kit.upd?.()
}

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
})

afterEach(() => {
  leases.closeLease(lease)
  for (const run of runs.splice(0)) {
    run.close()
    run.towns.forEach(town => stage.towns.remove(town.id))
  }
  stage.close()
  stage.towns.remove('halden')
  core.root.remove()
  core.setSize(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('Halden shows the stated rule when Tariq loses his job, then his employer on rewind', async () => {
  const { fromFile } = await import('../recorded.js')
  const town = stage.towns.add(fromFile(JSON.parse(readFileSync('public/island/halden.json', 'utf8'))))
  show('halden')
  core.clock.live = town.live
  seek(162)
  expect(action()).toHaveAccessibleName('Meet Tariq C.')
  action().click()
  expect(sheet()).toHaveTextContent(/Jobless pay rule.*\$60 a week/)
  expect(find('.dn_ button')).toBeNull()
  seek(156)
  expect(sheet()).not.toHaveTextContent('Jobless pay rule')
  const employer = town.firms[town.hh[0].J[39]]
  expect(find('.dn_ button')).toHaveAccessibleName(employer.n)
  const graph = find('.life [role="slider"]')
  graph.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  kit.upd()
  expect(core.clock.t).toBe(152)
  expect(kit.sel.h).toBe(town.hh[0])
  graph.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  kit.upd()
  expect(core.clock.t).toBe(156)
  find('.dn_ button').click()
  expect(kit.sel.f).toBe(employer)
  expect(find('.shead h2')).toHaveTextContent(employer.n)
  expect(find('.shead .b')).toHaveFocus()
  find('[data-v="price"]').click()
  expect(sheet()).not.toHaveTextContent(/undefined|NaN/)
  find('.shead .b').click()
  expect(kit.sel.h).toBe(town.hh[0])
  find('.dn_ button').click()
  close()
  expect(kit.eco.trail).toHaveLength(0)
  expect(core.clock.t).toBe(156)
})

test('Meet follows Next through work and Back, keeps the week, and skips a departed resident until rewind', () => {
  const [town] = launch()
  show()
  core.clock.on = true
  action().click()
  next('resident')
  const h = town.hh[1]
  const employer = () => find('.dn_ button')
  expect(employer()).toHaveAccessibleName(town.firms[1].n)
  seek(0)
  expect(employer()).toHaveAccessibleName(town.firms[0].n)
  seek(3)
  employer().click()
  expect(kit.sel.f).toBe(town.firms[1])
  expect(find('.shead .b')).toHaveFocus()
  next('business')
  find('.shead .b').click()
  expect(kit.sel.h).toBe(h)
  expect(core.clock.t).toBe(3)
  expect(core.clock.on).toBe(false)
  close()
  expect(core.clock.on).toBe(true)
  expect(action()).toHaveAccessibleName('Meet ' + h.name)
  seek(7)
  expect(action()).toHaveAccessibleName('Meet ' + town.hh[0].name)
  seek(3)
  action().click()
  expect(kit.sel.h).toBe(h)
  seek(7)
  expect(employer()).toBeNull()
  expect(sheet()).not.toHaveTextContent(/Jobless pay|BIRCH/)
})

test('staff to employer creates a real Back step and Close clears the entire trail', () => {
  const [town] = launch()
  show()
  const f = town.firms[1]
  kit.dig({ id: town.id, f })
  find('.crew button').click()
  const h = kit.sel.h
  find('.dn_ button').click()
  expect(kit.sel.f).toBe(f)
  find('.shead .b').click()
  expect(kit.sel.h).toBe(h)
  expect(find('.dn_ button')).toHaveFocus()
  find('.shead .b').click()
  expect(kit.sel.f).toBe(f)
  find('.crew button').click()
  find('.dn_ button').click()
  close()
  expect(kit.eco.trail).toHaveLength(0)
  expect(action()).toHaveAccessibleName('Meet ' + h.name)
})

test('Meet remembers the last person only within this town and the displayed population', () => {
  const [town] = launch()
  show()
  action().click()
  next('resident')
  close()
  expect(action()).toHaveAccessibleName('Meet ' + town.hh[1].name)
  core.setSize(1)
  seek(3)
  expect(action()).toHaveAccessibleName('Meet ' + town.hh[0].name)
  core.setSize(0)
  seek(3)
  expect(action()).toHaveAccessibleName('Meet ' + town.hh[1].name)
  stage.towns.remove(town.id)
  const [replacement] = launch(['elm'])
  seek(3)
  expect(action()).toHaveAccessibleName('Meet ' + replacement.hh[0].name)
})

test('a street map selection survives Next and Close before the next drawing frame', () => {
  const [town] = launch()
  show('elm', { select() {}, unselect() {}, beat: () => kit.sel?.h?.i })
  action().click()
  next('resident')
  close()
  kit.words()
  expect(action()).toHaveAccessibleName('Meet ' + town.hh[1].name)
})

test('the stated jobless rule follows policy weeks for looking and unable residents only', () => {
  launch(['elm'])
  show()
  action().click()
  expect(sheet()).not.toHaveTextContent(/Jobless pay/)
  next('resident')
  next('resident')
  expect(find('.dn_ button')).toBeNull()
  expect(sheet()).toHaveTextContent(/Jobless pay rule.*\$15 a week/)
  seek(4)
  expect(sheet()).toHaveTextContent(/Jobless pay rule.*\$60 a week/)
  next('resident')
  expect(sheet()).toHaveTextContent(/Jobless pay rule.*\$60 a week/)
  seek(0)
  expect(sheet()).toHaveTextContent(/Jobless pay rule.*\$15 a week/)
})

test('a paired card uses the matching ID in the other row and the same dated reading', () => {
  const [a, b] = launch()
  show('compare-elm-birch')
  kit.dig({ id: a.id, h: a.hh[1] })
  expect(sheet()).toHaveTextContent(/BIRCH.*week 4.*\$402 saved.*\$42/)
  seek(5)
  expect(sheet()).toHaveTextContent(/BIRCH.*week 4.*\$402 saved/)
  seek(0)
  expect(sheet()).toHaveTextContent(/BIRCH.*week 1.*\$102 saved/)
  seek(7)
  expect(sheet()).not.toHaveTextContent('BIRCH')
  kit.dig({ id: b.id, h: b.hh[2] })
  expect(sheet()).not.toHaveTextContent('ELM')
  seek(3)
  expect(sheet()).toHaveTextContent(/ELM.*week 4.*\$200 saved/)
  stage.towns.remove('elm')
  expect(sheet()).not.toHaveTextContent('ELM')
})

test('a missing, ambiguous or unavailable counterpart has no comparison', () => {
  const [a, b] = launch()
  show('compare-elm-birch')
  b.k = 0
  kit.dig({ id: a.id, h: a.hh[1] })
  expect(sheet()).not.toHaveTextContent('BIRCH')
  seek(0)
  expect(sheet()).toHaveTextContent('BIRCH')
  close()
  b.folk.ids[2] = 3
  kit.dig({ id: a.id, h: a.hh[1] })
  expect(sheet()).not.toHaveTextContent('BIRCH')
  next('resident')
  expect(sheet()).not.toHaveTextContent('BIRCH')
})

test('same seed and household IDs in a separate launch do not make a pair', () => {
  const [town] = launch()
  launch(['pine', 'fir'])
  show('compare-elm-fir')
  kit.dig({ id: town.id, h: town.hh[0] })
  expect(sheet()).not.toHaveTextContent(/BIRCH|FIR/)
})

test('Business starts at the leading shop and keeps a manual choice across readings', () => {
  const [town] = launch()
  show()
  kit.page.q = 'biz'
  kit.words(true)
  expect(action()).toHaveAccessibleName('Visit ' + town.firms[1].n)
  expect(action()).toHaveAccessibleDescription(/^2 of 3/)
  next('business')
  seek(7)
  action().click()
  expect(kit.sel.f).toBe(town.firms[2])
  next('business')
  close()
  expect(action()).toHaveAccessibleName('Visit ' + town.firms[0].n)
})
