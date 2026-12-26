import { describe, expect, it } from 'vitest'
import { GONE, LOOKING, UNABLE } from '../../codes.js'
import { newsLoss, waitingLoss } from '../staffing.js'

const shop = (id, st, from_ = 0, z = 'y'.repeat(st.length)) => ({ id, n: `Shop ${id}`, st, from_, z })
const town = (firms, n = 250, rows = []) => {
  const steps = 8
  const J = new Uint16Array(n * steps).fill(GONE)
  rows.forEach((row, i) => J.set(row, i * steps))
  return { firms, n, steps, k: steps - 1, live: 27, folk: { J } }
}

describe('Town hall staffing news', () => {
  it('does not offer dead ends for missing, ambiguous or incomplete shops', () => {
    const valid = shop(5, [12, 6])
    const t = town([undefined, shop(1, [25, 0]), shop(1, [9, 2]), { id: 2, n: 'Unknown', from_: 0 }, valid])
    expect(newsLoss(t, 3)?.firm).toBe(valid)
    expect(newsLoss(t, 7)).toBeNull()
    expect(waitingLoss({ ...t, folk: null }, 3)).toBeNull()
  })

  it('prefers the latest completed loss even after a much bigger one, including on rewind', () => {
    const firm = shop(1, [500, 925, 925, 438, 384, 326])
    const t = town([firm], 1000)
    expect(newsLoss(t, 15)).toEqual({ firm, from: 12, to: 16, before: 438, after: 384 })
    expect(newsLoss(t, 14.999)).toEqual({ firm, from: 8, to: 12, before: 925, after: 438 })
    expect(newsLoss(t, 10.999)).toBeNull()
    expect(newsLoss({ ...t, live: 14 }, 19).to).toBe(12)
    expect(newsLoss({ ...t, k: 3 }, 15).to).toBe(12)
  })

  it('uses local indices, the largest loss and then the lowest firm id, even with no staff left', () => {
    const firm = shop(17, [108, 74, 0], 3, 'gss')
    const t = town([shop(81, [34, 0, 1], 3), shop(2, [20, 3, 1], 3), firm])
    expect(newsLoss(t, 11)).toBeNull()
    expect(newsLoss(t, 15).firm).toBe(firm)
    expect(newsLoss(t, 19)).toEqual({ firm, from: 16, to: 20, before: 74, after: 0 })
  })

  it('expires a dated loss after eight weeks and never reuses it in another town', () => {
    const t = town([shop(8, [22, 17, 26, 26])])
    expect(newsLoss(t, 2.99)).toBeNull()
    expect(newsLoss(t, 3)).toMatchObject({ from: 1, to: 4 })
    expect(newsLoss(town([shop(8, [1, 2])]), 3)).toBeNull()
    expect(newsLoss(t, 10.99)).toMatchObject({ from: 1, to: 4 })
    expect(newsLoss(t, 11)).toBeNull()
  })

  it.each([
    [[20, 0], 'yx'], [[20, 0], 'xy'], [[20, 0], 'y'], [[20, null, 0], 'yyy'],
    [[20, NaN, 0], 'yyy'], [[Infinity, 0], 'yy'], [[20, undefined], 'yy'],
  ])('never bridges a gap or treats a closure as a staff change (%j, %s)', (counts, states) => {
    expect(newsLoss(town([shop(1, counts, 0, states)]), 7)).toBeNull()
  })

  it.each([[20, 1, false], [20, 2, true], [200, 2, true], [201, 2, false], [250, 3, true]])(
    'requires two people and at least one percent of %i residents for a loss of %i',
    (n, loss, shown) => {
      expect(Boolean(newsLoss(town([shop(1, [loss, 0])], n), 3))).toBe(shown)
    },
  )
})

describe('Waiting for work', () => {
  it('matches the previous employer by position, only for people now looking', () => {
    const firm = shop(82, [18, 9, 12], 1)
    const t = town([shop(1, [40, 10], 1), firm], 100, [
      [1, 0, UNABLE], [0, 0, GONE], [0, 1, LOOKING, LOOKING],
    ])
    expect(waitingLoss(t, 6.99)).toBeNull()
    expect(waitingLoss(t, 7)).toEqual({ firm, from: 4, to: 8, before: 18, after: 9 })
    expect(waitingLoss(t, 11)).toBeNull()
    expect(waitingLoss(town(t.firms, 100, [[1, LOOKING, LOOKING]]), 7)).toBeNull()
    expect(waitingLoss(t, 10.99).firm).toBe(firm)
  })

  it('requires a material change at an open firm, even for someone who just started looking', () => {
    for (const firm of [shop(1, [12, 10]), shop(1, [12, 0], 0, 'yx'), shop(1, [12, null])])
      expect(waitingLoss(town([firm], 250, [[0, LOOKING]]), 3)).toBeNull()
  })
})
