import { expect, test } from '@playwright/test'

for (const reducedMotion of ['reduce', 'no-preference']) {
  test('resident and shop cards respect motion on open and close: ' + reducedMotion, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.emulateMedia({ reducedMotion })
    await page.goto('/?check&mode=3d#halden')
    await page.waitForFunction(() => window.__i?.isl.halden?.ready && !document.querySelector('.island.waiting'),
      undefined, { timeout: 60_000 })
    const sheet = page.locator('#sheet')
    const reduced = reducedMotion === 'reduce'
    for (const subject of ['resident', 'shop']) {
      const name = await page.evaluate((subject) => {
        const { T, eco, clock, kOf, sells, alive } = window.__island
        const id = 'halden'
        const town = T(id)
        const k = kOf(id, clock.t)
        const f = town.firms.find((shop) => sells(shop) && alive(shop, k))
        eco.dig(subject === 'resident' ? { id, h: town.hh[5] } : { id, f })
        return subject === 'resident' ? town.hh[5].name : f?.n
      }, subject)
      // Read the style before Playwright can wait out a slide on the way to a click.
      const open = await sheet.evaluate((node) => getComputedStyle(node).transitionDuration)
      expect(name, subject).toBeTruthy()
      await expect(sheet.locator('.shead h2')).toContainText(name)
      expect.soft(open, subject + ' opening').toBe(reduced ? '0s' : '0.42s')
      await expect(sheet.locator('.shead .x')).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
      const exit = await sheet.evaluate((node) => {
        const style = getComputedStyle(node)
        return [style.transitionDuration, style.transitionDelay]
      })
      expect.soft(exit, subject + ' closing').toEqual(reduced ? ['0s', '0s'] : ['0.36s, 0s', '0s, 0.36s'])
      await expect(sheet).toBeHidden()
    }
  })
}
