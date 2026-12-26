import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { Geo } from '../../land/geo.js'
import { openStage } from './stage.js'

test('river crossings follow the island shape while the clinic bridge can move', async () => {
  const stage = await openStage()
  try {
    const { fromFile } = await import('../recorded.js')
    stage.show(fromFile(JSON.parse(readFileSync('public/island/salt.json', 'utf8'))))
    const crowd = stage.crowd()
    for (const st of Object.keys(Geo.FORM)) {
      const island = { st }
      const spans = Geo.SPANS.filter((x) => {
        const y = Geo.midY(x)
        return Math.hypot(x, y) < Geo.outR(st, Math.atan2(y, x)) * 0.93
      })
      expect(crowd.bridges(island)).toEqual(spans)
      for (const x of spans) {
        const y = Geo.midY(x) + Geo.wig(st, x)
        expect(crowd.side(island, x, y)).toBe(1)
        expect(crowd.side(island, x + 1.25, y)).toBe(-1)
        expect(crowd.side(island, x + 2.31, y)).toBe(0)
      }
      island.span = [0, 20, 1, 0, 4]
      expect(crowd.side(island, 2, 20)).toBe(1)
      island.span[1] = 24
      expect(crowd.side(island, 2, 20)).toBe(0)
      expect(crowd.side(island, 2, 24)).toBe(1)
    }
  } finally {
    stage.close()
  }
}, 60000)
