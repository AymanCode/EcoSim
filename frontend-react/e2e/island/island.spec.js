import { expect, test } from '@playwright/test'
import { open, ready } from '../../scripts/island/page.mjs'
import { pickView } from '../../src/next/pickView.js'

// The short check of the island for every day: it opens, a shop, a person and the town hall open and close,
// the week moves, and leaving and coming back works. The long ones are in scripts/island/check.mjs.
const TOWN = 'halden'

test.skip(pickView('?view=island') !== 'island', 'The app has no island view yet')

test('the island opens, answers to touch and survives leaving', async ({ browser, baseURL }) => {
  const { page, errors, close } = await open(browser, `${baseURL}/?view=island`, TOWN)
  await ready(page, TOWN)
  await page.evaluate(() => window.__chk.week(110))
  await page.waitForTimeout(1500)

  const cards = await page.evaluate((id) => {
    const { isl, T } = window.__chk
    const shop = isl[id].shops.find((s) => s.live && s.bays.size)
    return { shop: shop.f.n, shopId: shop.f.id, person: T(id).hh[5].name }
  }, TOWN)
  const card = page.locator('#sheet')
  const title = page.locator('#sheet h2')
  const openings = [
    ['shop', cards.shop, false],
    ['person', cards.person, true],
    ['hall', 'Town hall', false],
  ]
  for (const [kind, name, byKey] of openings) {
    await page.evaluate(
      ([id, kind, shopId]) => {
        const { eco, isl, T } = window.__chk
        if (kind === 'shop') eco.dig({ f: isl[id].shops.find((s) => s.f.id === shopId).f, id })
        else eco.dig(kind === 'person' ? { h: T(id).hh[5], id } : { hall: 1, id })
      },
      [TOWN, kind, cards.shopId],
    )
    await expect(title).toContainText(name)
    if (byKey) await page.keyboard.press('Escape')
    else await card.locator('.shead .x').click()
    await expect(card).not.toHaveClass(/\bon\b/)
  }

  // the clock runs by itself, and stops where it is put
  const before = await page.evaluate(() => {
    window.__chk.clock.on = true
    return window.__chk.clock.t
  })
  // (without a graphics card frames are slow, and the clock with them)
  await expect.poll(() => page.evaluate(() => window.__chk.clock.t), { timeout: 30_000 }).toBeGreaterThan(before + 1)
  await page.evaluate(() => window.__chk.week(40))
  expect(await page.evaluate(() => Math.round(window.__chk.clock.t))).toBe(40)

  // away to another page of the island and back, then to the app's other screen and back
  await page.evaluate(() => (location.hash = '#compare'))
  await page.waitForTimeout(600)
  await page.evaluate((id) => (location.hash = '#' + id), TOWN)
  await ready(page, TOWN)
  const here = page.url()
  await page.goto(`${baseURL}/?view=next`)
  await page.goto(here)
  await expect(page.locator('canvas').first()).toBeVisible()

  expect(errors).toEqual([])
  await close()
})
