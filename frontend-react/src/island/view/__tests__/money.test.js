import { describe, expect, it } from 'vitest'
import { everyoneOf, flowsOf, frameOf, peopleOf, setupOf, shop } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { labelOf, moneyAt, reason, signed, strip, weeksOf } from '../money.js'
import { growingTown } from './growing.js'

const isReading = tick => tick === 1 || tick % 4 === 0
const startOf = tick => (tick === 1 ? 1 : tick === 4 ? 2 : tick - 3)

// Two households. `saved[k]` and `money[k]` belong to the first one, at reading k.
function townWith(saved, money, { weeks = 52, firms = [shop(7)], more = {} } = {}) {
  const town = createLiveTown({ id: 'elm', name: 'Elm', setup: setupOf(2, weeks), people: everyoneOf(2), ...more })
  const last = saved.length === 1 ? 1 : (saved.length - 1) * 4
  for (let tick = 1; tick <= last; tick += 1) {
    town.ingest(frameOf(tick, { firms }))
    if (!isReading(tick)) continue
    const k = tick === 1 ? 0 : tick / 4
    const flows = money[k] && flowsOf(money[k].from ?? startOf(tick), 2, i => {
      const { from: _, ...amounts } = i ? {} : money[k]
      return amounts
    })
    town.ingest({ ...peopleOf(tick, 2, i => ({ firm: firms[0].id, ...(i ? {} : { savings: saved[k] }) })), ...(flows && { flows }) })
  }
  return town
}

describe('why savings changed', () => {
  it('lists the money in, then the money out, each largest first, and adds up to the change', () => {
    const town = townWith([100, 1531], [{}, { paid: 7, hall: 178, share: 1546, shop: -225, rent: -80, once: 4, bank: 1, firm: 7 }])
    const money = moneyAt(town, town.hh[0], 1)
    expect(money).toMatchObject({ state: 'ok', from: 2, to: 4, before: 100, after: 1531, change: 1431 })
    expect(money.lines.map(({ kind, amount }) => [kind, amount])).toEqual([
      ['share', 1546], ['hall', 178], ['paid', 7], ['once', 4], ['bank', 1], ['shop', -225], ['rent', -80],
    ])
    expect(labelOf(money.lines[0])).toBe('Their business')
    expect(reason(money, town)).toBe(`Main source: their business, ${town.firms[0].n}`)
    expect(weeksOf(money, 3)).toBe('weeks 2 to 4')
    const { start, end, bars } = strip(money)
    expect(bars[0][0]).toBeCloseTo(start)
    expect(bars.at(-1)[1]).toBeCloseTo(end)
    for (let i = 1; i < bars.length; i += 1) expect(bars[i][0]).toBe(bars[i - 1][1])
    expect(Math.min(...bars.flat())).toBeGreaterThanOrEqual(0)
    expect(Math.max(...bars.flat())).toBeLessThanOrEqual(100)
  })

  it('leads with the largest cost when savings fell', () => {
    const town = townWith([900, 400], [{}, { paid: 100, shop: -200, rent: -80, own: -320 }])
    const money = moneyAt(town, town.hh[0], 1)
    expect(signed(money.change)).toBe('−$500')
    expect(reason(money, town)).toBe('Main cost: a new business')
  })

  it('names a business only when one of theirs paid it all', () => {
    const several = townWith([0, 50], [{}, { share: 50 }])
    expect(reason(moneyAt(several, several.hh[0], 1), several)).toBe('Main source: business payouts')
    // Opened and closed between two readings, so the town never drew it.
    const unknown = townWith([0, 50], [{}, { share: 50, firm: 999 }])
    expect(moneyAt(unknown, unknown.hh[0], 1).lines[0].firm).toBeUndefined()
  })

  it('has a line for the rest only when rounding cannot explain it', () => {
    const near = townWith([0, 56], [{}, { paid: 50 }])
    expect(moneyAt(near, near.hh[0], 1).lines).toEqual([{ kind: 'paid', amount: 56 }])
    const far = townWith([0, 57], [{}, { paid: 50 }])
    expect(moneyAt(far, far.hh[0], 1).lines.at(-1)).toEqual({ kind: 'other', amount: 7 })
  })

  it('adds up to the dollar on the card, whatever was rounded', () => {
    // Every column and both savings are rounded one by one, so these make $174 of a change of $175.
    const town = townWith([100, 275], [{}, { share: 213, hall: 177, paid: 7, once: 4, shop: -147, rent: -80 }])
    const { change, lines } = moneyAt(town, town.hh[0], 1)
    expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(change)
    expect(lines[0]).toEqual({ kind: 'share', amount: 214 })
    expect(lines).toHaveLength(6)
    // The largest is a cost here, and stays one.
    const down = townWith([500, 399], [{}, { paid: 20, shop: -122 }])
    expect(moneyAt(down, down.hh[0], 1).lines).toEqual([{ kind: 'paid', amount: 20 }, { kind: 'shop', amount: -121 }])
  })

  it('keeps apart: first reading, not recorded, let go, and nothing happened', () => {
    const room = 2 * 11 * 4 * 2 // two readings of two households
    const town = townWith([10, 10, 30, 30, 30], [{}, {}, { paid: 20 }, {}, { paid: 5, shop: -5 }], { more: { flowsRoom: room } })
    const at = k => moneyAt(town, town.hh[0], k)
    expect(at(0).state).toBe('first')
    expect(at(1)).toMatchObject({ state: 'dropped', change: 0, lines: [] })
    expect(at(2)).toMatchObject({ state: 'dropped', change: 20, lines: [] })
    expect(reason(at(2), town)).toBe('Reasons are kept from year 1, week 9')
    expect(at(3)).toMatchObject({ state: 'ok', change: 0, lines: [] })
    expect(reason(at(3), town)).toBe('No money came in or went out')
    expect(reason(at(4), town)).toBe('As much came in as went out')

    const old = townWith([10, 30], [])
    expect(moneyAt(old, old.hh[0], 1)).toMatchObject({ state: 'none', change: 20, lines: [] })
    expect(reason(moneyAt(old, old.hh[0], 1), old)).toBe('The reasons were not recorded')
    const recorded = { ...old, flows: undefined }
    expect(moneyAt(recorded, old.hh[0], 1).state).toBe('none')
  })

  it('never explains a change with the money of other weeks', () => {
    const short = townWith([10, 10, 500], [{}, {}, { from: 7, paid: 40 }])
    expect(moneyAt(short, short.hh[0], 2)).toMatchObject({ state: 'none', from: 5, to: 8, lines: [] })
    const long = townWith([10, 10, 500], [{}, {}, { from: 2, paid: 490 }])
    expect(moneyAt(long, long.hh[0], 2).state).toBe('none')
  })

  it('goes on after a year is added', () => {
    const town = townWith(Array(14).fill(40), Array(14).fill({ paid: 9, shop: -9 }), { weeks: 52 })
    town.ingest({ type: 'EXTENDED', horizonTick: 104 })
    for (let tick = 53; tick <= 56; tick += 1) town.ingest(frameOf(tick, { firms: [shop(7)] }))
    town.ingest({ ...peopleOf(56, 2, i => ({ firm: 7, ...(i ? {} : { savings: 45 }) })), flows: flowsOf(53, 2, i => (i ? {} : { paid: 5 })) })
    expect(moneyAt(town, town.hh[0], 13)).toMatchObject({ state: 'ok', change: 0 })
    const money = moneyAt(town, town.hh[0], 14)
    expect(money).toMatchObject({ state: 'ok', change: 5 })
    expect(weeksOf(money, 55)).toBe('weeks 1 to 4')
    // In the first weeks of a year the newest reading is still last year's.
    expect(weeksOf(moneyAt(town, town.hh[0], 13), 54)).toBe('weeks 49 to 52 of year 1')
  })
})

it('adds up for everyone in a whole made-up town, with nothing left over', () => {
  const { town, end, upTo } = growingTown({ n: 200, weeks: 104, from: 1 })
  upTo(end)
  let paidByShop = 0
  for (let k = 1; k <= end; k += 1) {
    for (const h of town.hh) {
      const { state, lines, change } = moneyAt(town, h, k)
      expect(state).toBe('ok')
      expect(lines.some(line => line.kind === 'other')).toBe(false)
      const sum = lines.reduce((all, line) => all + line.amount, 0)
      if (lines.some(line => Math.abs(line.amount) > 6)) expect(sum).toBe(change)
      else expect(Math.abs(sum - change)).toBeLessThanOrEqual(6)
      paidByShop += lines.some(line => line.firm)
    }
  }
  expect(paidByShop).toBeGreaterThan(0)
})

it('keeps the newest money of ten thousand people and lets the oldest go', () => {
  const n = 10000
  const town = createLiveTown({ id: 'big', name: 'Big', setup: setupOf(n, 260), people: everyoneOf(n) })
  const flows = flowsOf(1, n)
  for (let tick = 1; tick <= 240; tick += 1) {
    town.ingest(frameOf(tick, { firms: [shop(1)] }))
    if (isReading(tick)) town.ingest({ ...peopleOf(tick, n), flows: { ...flows, from: startOf(tick) } })
  }
  const bytes = [...town.flows.by.values()].reduce((sum, one) => sum + Object.values(one).reduce((all, column) => all + (column.byteLength ?? 0), 0), 0)
  expect(bytes).toBeLessThanOrEqual(24 * 2 ** 20)
  expect(town.flows.by.size).toBe(57)
  expect(town.flows.dropped).toBe(town.k - 57)
  expect(moneyAt(town, town.hh[9999], town.k).state).toBe('ok')
  expect(moneyAt(town, town.hh[9999], town.k - 57).state).toBe('dropped')
})
