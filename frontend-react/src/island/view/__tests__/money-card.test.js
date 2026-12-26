import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { everyoneOf, flowsOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { openStage } from './stage.js'

const id = 'elm'
const find = selector => document.querySelector(selector)
const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
let stage, core, kit, leases, lease, town

function townOf(flowing = true) {
  const made = createLiveTown({ id, name: 'Elm', setup: setupOf(2, 52), people: everyoneOf(2) })
  for (const message of weeksOf(1, 16, 2, {
    frame: () => ({ firms: [shop(7), shop(44)] }),
    person: tick => i => ({ firm: 44, savings: i ? 50 : { 1: 100, 4: 100, 8: 400, 12: 280, 16: 280 }[tick] }),
  })) {
    if (flowing && message.type === 'PEOPLE') {
      const from = { 1: 1, 4: 2 }[message.tick] ?? message.tick - 3
      message.flows = flowsOf(from, 2, i => (i ? {} : { 8: { share: 330, shop: -30, firm: 7 }, 12: { paid: 20, rent: -140 } }[message.tick] ?? {}))
    }
    made.ingest(message)
  }
  return made
}

async function open(made) {
  town = made
  stage.towns.add(town)
  history.replaceState(null, '', '/#' + id)
  kit.start(null, {
    loop() {}, labels: () => [{ html: '<b data-n="l:elm"></b>', go() {} }],
    num: () => 3, title: () => null, say: () => '', brand: () => ({ awn: '#336699' }),
    select: kit.relabel, unselect: kit.relabel,
  })
  core.clock.live = town.live
  core.clock.t = 7
  kit.openFrom(find('#labels button'), () => kit.dig({ id, h: town.hh[0] }))
}
const go = t => {
  core.clock.t = t
  kit.upd()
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
  stage.towns.remove(id)
  stage.close()
  core.root.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const sum = () => find('.gain .sum')
const rows = () => [...document.querySelectorAll('.steps li')].map(li => li.textContent)

test('the card says what changed at rest and lists the money one tap away', async () => {
  await open(townOf())
  expect(sum()).toHaveTextContent('+$300')
  expect(sum()).toHaveTextContent('in savings, weeks 5 to 8')
  expect(sum()).toHaveTextContent(`Main source: their business, ${town.firms[0].n}`)
  expect(sum()).toHaveAttribute('aria-expanded', 'false')
  expect(find('.steps').inert).toBe(true)
  sum().click()
  expect(sum()).toHaveAttribute('aria-expanded', 'true')
  expect(find('.steps').inert).toBe(false)
  expect(rows()).toEqual(['Saved, week 4$100', `Their business${town.firms[0].n}+$330`, 'Food and services−$30', 'Saved, week 8$400'])
  sum().click()
  expect(sum()).toHaveAttribute('aria-expanded', 'false')
  // Stopped in the middle of week 8, the card and the list still agree.
  go(7.6)
  expect(find('.who b')).toHaveTextContent('$400')
})

test('the shop opens from the list, and Back returns to the same open list and link', async () => {
  await open(townOf())
  sum().click()
  const link = () => find('[data-back="money-shop"]')
  link().focus()
  link().click()
  expect(kit.sel.f).toBe(town.firms[0])
  expect(core.clock.t).toBe(7)
  escape()
  expect(kit.sel.h).toBe(town.hh[0])
  expect(sum()).toHaveAttribute('aria-expanded', 'true')
  expect(link()).toHaveFocus()
  escape()
  expect(kit.sel).toBeNull()
})

test('it follows the week both ways, with the list out, and never shows a later one', async () => {
  await open(townOf())
  sum().click()
  go(11)
  expect(sum()).toHaveTextContent('−$120')
  expect(sum()).toHaveTextContent('weeks 9 to 12')
  expect(sum()).toHaveTextContent('Main cost: rent')
  expect(rows()).toHaveLength(4)
  go(10)
  expect(sum()).toHaveTextContent('+$300')
  // Nothing happened in these weeks, which is not the same as nothing known.
  go(15)
  expect(sum()).toHaveTextContent('No change')
  expect(sum()).toHaveTextContent('No money came in or went out')
  expect(sum()).toBeDisabled()
  expect(sum()).toHaveAttribute('aria-expanded', 'false')
  // Week 1 is the first reading, so nothing can have changed yet.
  go(0)
  expect(find('.gain').hidden).toBe(true)
  go(7)
  expect(find('.gain').hidden).toBe(false)
  expect(sum()).toHaveAttribute('aria-expanded', 'true')
})

test('without a record it gives the change and says the reasons are missing', async () => {
  await open(townOf(false))
  expect(sum()).toHaveTextContent('+$300')
  expect(sum()).toHaveTextContent('The reasons were not recorded')
  expect(sum()).toBeDisabled()
  expect(find('.gain')).not.toHaveTextContent('$0')
})
