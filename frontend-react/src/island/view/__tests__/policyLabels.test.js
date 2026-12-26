import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { ruleOf } from '../../setup/town.js'
import { DEFAULT_POLICY } from '../../../next/catalog.js'
import { clock } from '../core.js'
import { fromFile } from '../recorded.js'
import { towns } from '../towns.js'
import { comparisonStat, comparisonText, policyLabel } from '../policyLabels.js'

vi.mock('../land.js', () => ({ Land: {} }))
vi.mock('../gl.js', () => ({ GX: { gl: new Proxy({}, { get: () => () => {} }) } }))

function live(id, options = {}) {
  const { name = id, rule = 'The usual rules', policy = DEFAULT_POLICY } = options
  const { sales = 350, mood = [50], ill = 0, n = 10, gone = false } = options
  const town = createLiveTown({ id, name, rule, setup: setupOf(n, 52), people: everyoneOf(n) })
  const firms = [shop(1, { lastRevenue: 1000 - sales, isBaseline: true })]
  if (sales != null) firms.push(shop(2, { lastRevenue: sales }))
  for (const message of weeksOf(1, 4, n, {
    frame: (tick) => ({ firms, policy, curated: { happiness: mood[(tick - 1) % mood.length] } }),
    person: () => (i) => ({ health: i < ill ? 20 : 80, work: gone ? 3 : 0 }),
  })) town.ingest(message)
  return towns.add(town)
}

afterEach(() => {
  towns.list().forEach(({ id }) => towns.remove(id))
  clock.reset()
})

it('keeps a recorded town’s identity across its leader’s decisions', () => {
  towns.add(fromFile(JSON.parse(readFileSync('public/island/quill.json', 'utf8'))))
  for (const t of [13, 119, 156]) expect(policyLabel('quill', t)).toBe('High minimum wage, town jobs')
})

it('shows only changes in force at the selected week, even after playing ahead', () => {
  const town = live('a', { rule: 'Big safety net' })
  town.ingest({ type: 'CONFIG_APPLIED', effectiveTick: 2, applied: { minimum_wage_policy: 'high' } })
  town.ingest({ type: 'CONFIG_APPLIED', effectiveTick: 3, rejected: { land_tax: 3 } })
  town.ai.push({ t: 2, s: 2, ok: true, ch: [] })
  town.ingest({ type: 'CONFIG_APPLIED', effectiveTick: 4, applied: { wage_tax_rate: 0.2 } })
  towns.grew('a')
  clock.fronts.set('a', 3)
  expect(policyLabel('a', 3)).toMatch(/pay.*20%/i)
  for (const t of [1, 2.9]) expect(policyLabel('a', t)).toMatch(/minimum wage.*\$50/i)
  expect(policyLabel('a', 0.9)).toBe('Big safety net')
})

it('fits both parts of a long custom policy and keeps the target on a later price cap', () => {
  const policy = { ...DEFAULT_POLICY, food_credit_policy: 'on', public_works: 'on' }
  const town = live('a', { policy, rule: ruleOf({ idea: 'own', policy }) })
  town.ingest({
    type: 'CONFIG_APPLIED', effectiveTick: 4,
    applied: { price_stabilization_target: 'services', price_stabilization_level: 'strict' },
  })
  towns.grew('a')
  expect(policyLabel('a', 0)).toMatch(/food.*town jobs/i)
  expect(policyLabel('a', 0).length).toBeLessThanOrEqual(30)
  expect(policyLabel('a', 3)).toMatch(/price.*1%.*week.*services/i)
})

it.each(['all', 'biz', 'old'])('names the top shop share when %s rounds both to 35 percent', (q) => {
  live('a', { sales: 346 })
  live('b', { sales: 354, rule: 'Big safety net' })
  for (const id of ['a', 'b']) expect(comparisonStat('n', id, q, 3)).toBe('$35')
  expect(comparisonText('a', 'b', q, 3)).toMatch(/top shop.*share.*35%.*both/i)
})

it('names the selected measure on an exact tie, including a valid zero', () => {
  live('a')
  live('b', { rule: 'Big safety net' })
  expect(comparisonText('a', 'b', 'all', 3)).toMatch(/top shop.*share.*35%.*both/i)
  expect(comparisonText('a', 'b', 'mood', 3)).toMatch(/mood.*50.*both/i)
  expect(comparisonText('a', 'b', 'health', 3)).toMatch(/0.*poor health.*both/i)
})

it('keeps a missing top shop distinct from a measured zero share', () => {
  live('a', { sales: null })
  live('b', { sales: 0 })
  expect(comparisonStat('n', 'a', 'biz', 3)).toBe('')
  expect(comparisonStat('x', 'a', 'biz', 3)).toMatch(/no .*shop/i)
  expect(comparisonStat('n', 'b', 'biz', 3)).toBe('$0')
  expect(comparisonText('a', 'b', 'biz', 3)).toMatch(/no top shop in a/i)
  live('c', { sales: null })
  expect(comparisonText('a', 'c', 'biz', 3)).toMatch(/neither town.*top shop/i)
})

it('uses the four-week mood, rounding each town before comparing', () => {
  live('a', { mood: [60, 60, 60, 21] })
  live('b', { mood: [49.6] })
  expect(comparisonStat('n', 'a', 'mood', 3)).toBe(50)
  expect(comparisonText('a', 'b', 'mood', 3)).toMatch(/mood.*50.*both/i)
  expect(comparisonText('a', 'b', 'mood', 0)).toMatch(/<b>10<\/b>.*mood.*in a/i)
})

it('names poor health even when the underlying rates only tie after rounding', () => {
  live('a', { n: 201, ill: 40 })
  live('b', { n: 201, ill: 41 })
  expect(comparisonStat('n', 'b', 'health', 3)).toBe(20)
  expect(comparisonText('a', 'b', 'health', 3)).toMatch(/20.*poor health.*both/i)
  live('c', { n: 201, ill: 42 })
  expect(comparisonText('a', 'c', 'health', 3)).toMatch(/<b>1<\/b>.*poor health in c/i)
})

it('does not report zero poor health when nobody remains', () => {
  live('a', { gone: true })
  live('b')
  expect(comparisonStat('n', 'a', 'health', 3)).toBe('')
  expect(comparisonStat('n', 'b', 'health', 3)).toBe(0)
  expect(comparisonText('a', 'b', 'health', 3)).toMatch(/no residents in a/i)
})

it('escapes the town with the higher rounded share and leaves policy text for textContent', () => {
  live('a', { sales: 354 })
  live('b', { sales: 355, name: '<b>B & Co</b>', rule: 'A & B' })
  expect(policyLabel('b', 3)).toBe('A & B')
  const line = document.createElement('p')
  line.innerHTML = comparisonText('a', 'b', 'all', 3)
  expect(line.querySelectorAll('b')).toHaveLength(1)
  expect(line.textContent).toMatch(/\$1.*one shop in <b>B & Co<\/b>/)
})
