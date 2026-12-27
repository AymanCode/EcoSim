// The line under the town's name on its own page says "changed since" only from the week the first change starts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { everyoneOf, setupOf, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { openStage } from './stage.js'

const PLAIN = 'The usual rules'
const CHANGED = 'The usual rules, changed since'

let stage, core, kit

beforeEach(async () => {
  stage = await openStage()
  vi.stubGlobal('Path2D', class extends Path2D { bezierCurveTo() {} rect() {} })
  core = await import('../core.js')
  kit = await import('../kit.js')
})
afterEach(() => {
  stage.close()
  for (const t of stage.towns.list()) stage.towns.remove(t.id)
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// Forty weeks played. A change is [week it starts at, on or off], made by the player or by an AI leader.
const open = (changes, mine = true) => {
  const town = createLiveTown({ id: 'elm', name: 'Elm', rule: PLAIN, setup: setupOf(20, 52), people: everyoneOf(20) })
  for (const message of weeksOf(1, 40, 20)) town.ingest(message)
  for (const [t, to] of changes)
    town.ai.push({ t, s: t, why: '', short: '', ok: true, mine, ch: [['public_works', to === 'on' ? 'off' : 'on', to]] })
  stage.show(town)
  core.clock.live = town.live
  return town
}
const at = (week) => {
  core.clock.t = week
  core.clock.on = false
  stage.pass(0.1)
}
const line = () => document.querySelector('#h1 small').textContent
// Words the line keeps room for without showing them.
const held = () => document.querySelector('#h1 small').getAttribute('data-hold')

describe('the line under the name of the town on screen', () => {
  it('says the starting rules alone before the change, and changed since from its week', () => {
    open([[20, 'on']])
    at(30)
    expect(line()).toBe(CHANGED)
    at(19)
    expect(line()).toBe(PLAIN)
    at(19.9)
    expect(line()).toBe(PLAIN)
    at(20)
    expect(line()).toBe(CHANGED)
    at(39)
    expect(line()).toBe(CHANGED)
    at(0)
    expect(line()).toBe(PLAIN)
  })

  it('keeps changed since from the first change on when the rule is later switched off', () => {
    open([[12, 'on'], [24, 'off']])
    at(11)
    expect(line()).toBe(PLAIN)
    for (const week of [12, 23, 24, 39]) {
      at(week)
      expect(line()).toBe(CHANGED)
    }
  })

  it('follows the arrow keys, and is rewritten only when its words change', () => {
    open([[20, 'on']])
    at(20)
    const node = document.querySelector('#h1 small')
    at(21)
    expect(document.querySelector('#h1 small')).toBe(node)
    const press = (key) => {
      document.querySelector('.trk').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      stage.pass(0.1)
    }
    for (const [key, said] of [['ArrowDown', CHANGED], ['ArrowDown', PLAIN], ['ArrowUp', CHANGED], ['ArrowLeft', PLAIN], ['End', CHANGED], ['Home', PLAIN]]) {
      press(key)
      expect(line(), key).toBe(said)
    }
  })

  it('leaves the town picker saying changed since while the page is rewound', () => {
    open([[20, 'on']])
    at(5)
    const host = document.body.appendChild(document.createElement('div'))
    core.choosePlace(host, 'halden', null, () => {})
    expect(host.querySelector('[data-p="elm"] small').textContent).toBe(CHANGED)
    expect(line()).toBe(PLAIN)
    host.remove()
  })

  it('keeps what a town with an AI leader says', () => {
    open([[20, 'on']], false)
    at(30)
    at(5)
    expect(line()).toBe(CHANGED)
    kit.words(true)
    expect(line()).toBe(CHANGED)
  })

  it('keeps room for changed since until the week the change starts', () => {
    open([[20, 'on']])
    for (const week of [0, 19]) {
      at(week)
      expect([line(), held()]).toEqual([PLAIN, ', changed since'])
    }
    for (const week of [20, 30]) {
      at(week)
      expect([line(), held()]).toEqual([CHANGED, null])
    }
  })

  it('keeps the room from the moment the change is made', () => {
    const town = open([])
    at(10)
    expect(held()).toBe(null)
    // dated past the newest week, as a change the player has just made can be
    town.ai.push({ t: 44, s: 44, why: '', short: '', ok: true, mine: true, ch: [['public_works', 'off', 'on']] })
    stage.towns.grew('elm')
    expect([line(), held()]).toEqual([PLAIN, ', changed since'])
  })

  it.each([
    ['a town with no change', [], true, false],
    ['a recorded town', [[20, 'on']], true, true],
    ['a town with an AI leader', [[20, 'on']], false, false],
  ])('keeps no room in %s', (_, changes, mine, recorded) => {
    open(changes, mine).recorded = recorded
    for (const week of [30, 5]) {
      at(week)
      kit.words(true)
      expect(held()).toBe(null)
    }
  })
})
