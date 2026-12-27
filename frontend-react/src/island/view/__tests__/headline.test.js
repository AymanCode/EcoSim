import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { everyoneOf, setupOf, shop, weeksOf } from '../../live/__tests__/madeUp.js'
import { createLiveTown } from '../../live/town.js'
import { headlineLoss, newsLoss } from '../staffing.js'
import { openStage } from './stage.js'

const firm = (id, st, from_ = 0, z = 'y'.repeat(st.length)) => ({ id, n: `Shop ${id}`, st, from_, z })
const town = (firms, extra = {}) => ({ firms, n: 100, steps: 8, k: 7, live: 27, ...extra })

describe('the loss that leads a town', () => {
  it.each([[100, 4, false], [100, 5, true], [140, 6, false], [140, 7, true], [141, 7, false], [141, 8, true], [20, 1, false]])(
    'in a town of %i households, %i fewer staff leads: %s', (n, loss, leads) => {
      expect(Boolean(headlineLoss(town([firm(1, [loss, 0])], { n }), 3))).toBe(leads)
    })

  it('takes the newest reading on screen, then the largest loss in it, and lets go after eight weeks', () => {
    const t = town([firm(1, [80, 80, 20, 12, 12, 12, 12]), firm(2, [30, 30, 30, 20, 20, 20, 20])])
    expect(headlineLoss(t, 6.99)).toBeNull()
    expect(headlineLoss(t, 7)).toMatchObject({ firm: t.firms[0], from: 4, to: 8, before: 80, after: 20 })
    expect(headlineLoss(t, 11)).toMatchObject({ firm: t.firms[1], from: 8, to: 12 })
    expect(headlineLoss(t, 18.99)).toMatchObject({ firm: t.firms[1], to: 12 })
    expect(headlineLoss(t, 19)).toBeNull()
    expect(headlineLoss(t, 7)).toMatchObject({ to: 8 })
  })

  it('never reads a week that has not arrived', () => {
    const t = town([firm(1, [80, 80, 20])], { k: 1, live: 6 })
    expect(headlineLoss(t, 27)).toBeNull()
    expect(headlineLoss({ ...t, k: 2, live: 6 }, 27)).toBeNull()
    expect(headlineLoss({ ...t, k: 2, live: 7 }, 27)).toMatchObject({ to: 8 })
  })

  it('leaves a loss inside setup to News, because the town is only being arranged', () => {
    // Weeks 1, 4, 8, 12, 16.
    const t = town([firm(1, [90, 40, 10, 10, 10])], { setupWeeks: 10 })
    for (const at of [3, 7, 10, 11, 14]) expect(headlineLoss(t, at)).toBeNull()
    expect(newsLoss(t, 3)).toMatchObject({ from: 1, to: 4, before: 90, after: 40 })
    expect(newsLoss(t, 7)).toMatchObject({ from: 4, to: 8, before: 40, after: 10 })
    // A town that does not say how long setup took cannot tell.
    expect(headlineLoss({ ...t, setupWeeks: null }, 7)).toMatchObject({ from: 4, to: 8, setup: false })
  })

  it('knows the end of setup from a later loss, and says neither without the length of setup', () => {
    const t = town([firm(1, [80, 80, 80, 40, 10, 10])], { setupWeeks: 10 })
    expect(headlineLoss(t, 11)).toMatchObject({ from: 8, to: 12, setup: true })
    expect(headlineLoss(t, 15)).toMatchObject({ from: 12, to: 16, setup: false })
    expect(headlineLoss({ ...t, setupWeeks: 8 }, 11).setup).toBe(true)
    expect(headlineLoss({ ...t, setupWeeks: 12 }, 11)).toBeNull()
    for (const setupWeeks of [undefined, null]) expect(headlineLoss({ ...t, setupWeeks }, 11).setup).toBe(false)
  })
})

describe('on the page', () => {
  const $ = selector => document.querySelector(selector)
  const box = () => $('#say [data-loss]')
  const line = () => $('#say p').textContent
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

  // A co-op with 20 staff, 9 once setup ends, none in week 20. A food shop opens in week 9.
  const live = (setupWeeks = 10, name = 'Elm Shop <b>') => {
    const made = createLiveTown({ id: 'elm', name: 'Elm', setup: setupOf(20, 52), people: everyoneOf(20) })
    const staff = tick => (tick < 11 ? 20 : tick < 17 ? 9 : 0)
    for (const message of weeksOf(1, 40, 20, {
      person: () => () => ({ firm: 7 }),
      frame: tick => ({ firms: [shop(7, { name, staff: staff(tick) }), ...(tick > 8 ? [shop(9, { name: 'Oak & <i>', lastRevenue: 900 })] : [])] }),
    })) made.ingest(message)
    if (setupWeeks != null) made.setupWeeks = setupWeeks
    return made
  }
  const at = week => { core.clock.t = week - 1; core.clock.on = false; stage.pass(0.1) }
  const open = made => { stage.show(made); core.clock.live = made.live }

  it('leads with the loss, keeps the sales line, and says the same after a rewind', () => {
    open(live())
    at(20)
    const said = box().textContent
    expect(box()).toBeVisible()
    expect(box()).toHaveAccessibleName(/^9 to 0 staff at .+, weeks 16 to 20$/)
    expect(box().querySelector('i')).toBeNull()
    expect(line()).toMatch(/of every \$100 on food goes to/)
    expect($('#say p i')).toBeNull()
    at(19)
    expect(box().textContent).not.toBe(said)
    at(30)
    expect(box()).not.toBeVisible()
    expect(line()).toMatch(/of every \$100/)
    at(20)
    expect(box().textContent).toBe(said)
  })

  it('says that setup is over once, and only when its length is known', () => {
    const made = live()
    const name = made.firms[0].n
    open(made)
    at(13)
    expect(box()).toHaveAccessibleName(`Setup is over. ${name}: 20 to 9 staff, weeks 8 to 12`)
    delete made.setupWeeks
    kit.words(true)
    expect(box()).toHaveAccessibleName(/^20 to 9 staff at .+, weeks 8 to 12$/)
  })

  it('opens the Staff chart at the same week, then gives the focus and the camera back', async () => {
    const isle = await import('../isle.js')
    const made = live()
    open(made)
    at(20)
    const camera = JSON.stringify(isle.Isle.view)
    box().focus()
    box().click()
    expect(kit.sel).toMatchObject({ id: 'elm', f: made.firms[0], staff: true })
    expect($('#sheet [data-v="staff"]')).toHaveAttribute('aria-selected', 'true')
    expect(core.clock.t).toBe(19)
    expect(box()).toBeDisabled()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    stage.pass(0.1)
    expect(kit.sel).toBeNull()
    expect(box()).toHaveFocus()
    expect(JSON.stringify(isle.Isle.view)).toBe(camera)
    // From a week without a loss, the way back is the button beside it.
    box().click()
    at(35)
    expect(box()).not.toBeVisible()
    $('#sheet .x').click()
    stage.pass(0.1)
    expect($('#more')).toHaveFocus()
    expect(core.clock.t).toBe(34)
  })

  it('leaves the other lenses and a town of another size alone', async () => {
    const made = live()
    open(made)
    at(20)
    for (const lens of ['health', 'biz', 'mood']) {
      $(`#ask [data-q="${lens}"]`).click()
      expect(box()).not.toBeVisible()
    }
    $('#ask [data-q="all"]').click()
    expect(box()).toBeVisible()
    made.recorded = true
    core.setSize(200)
    kit.words(true)
    expect(box()).not.toBeVisible()
    expect(line()).toContain('recorded ones, repeated')
    core.setSize(5)
    kit.words(true)
    expect(box()).not.toBeVisible()
    core.setSize(0)
    kit.words(true)
    expect(box()).toBeVisible()
  })

  it('names the co-ops while they make every sale, and says no shops only when nothing is open', () => {
    const made = live()
    made.firms[1].z = made.firms[1].z.replaceAll('y', 'x')
    made.firms[0].b = 1
    open(made)
    at(30)
    const words = 'The town co-ops make every sale'
    expect(line()).toBe(words)
    expect(kit.noShops('elm', 7)).toBe(words)
    made.firms[0].k = 'Healthcare'
    expect(kit.noShops('elm', 7)).toBe('No shops yet')
    made.firms[0].k = 'Services'
    expect(kit.noShops('elm', 7)).toBe(words)
    made.firms[0].z = made.firms[0].z.replaceAll('y', 'x')
    kit.words(true)
    expect(line()).toBe('No shops yet')
    kit.page.q = 'biz'
    expect(kit.lensSay('elm', 29)).toBe('No businesses open this week')
  })

  it('uses the same words on a Places card', async () => {
    const { fromFile, PLACES } = await import('../recorded.js')
    for (const { id } of PLACES) stage.towns.add(fromFile(JSON.parse(readFileSync(`public/island/${id}.json`, 'utf8'))))
    for (const f of stage.towns.get('halden').firms) if (!f.b) f.z = 'x'.repeat(f.z.length)
    stage.show(live())
    location.hash = 'places'
    window.dispatchEvent(new Event('hashchange'))
    stage.pass(0.2)
    const card = $('#labels [data-town="halden"]')
    expect(card).toHaveTextContent('The town co-ops make every sale')
    expect(card).toHaveAccessibleName('Halden. The town co-ops make every sale')
  }, 60_000)
})
