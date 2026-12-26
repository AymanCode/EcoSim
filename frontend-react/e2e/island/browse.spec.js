import { expect, test } from '@playwright/test'

test('a health symbol at map scale opens that resident and Escape returns to Health', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/?check#halden')
  await expect(page.locator('.island:not(.waiting) #dock')).toBeVisible({ timeout: 60_000 })
  const lens = page.getByRole('button', { name: 'Health', exact: true })
  const time = page.locator('.trk')
  for (const key of ['Home', 'PageUp', 'PageUp']) await time.press(key)
  await lens.click()
  await page.waitForFunction(() => window.__i?.isl.halden?.healthHits?.some((m) => m.state === 0))
  for (const state of [0, 1, 2]) {
    // Find an unobstructed center in the actual drawing, then click with the mouse.
    await page.waitForFunction(() => window.__i.isl.halden.healthHits.length > 0)
    const point = await page.evaluate((state) => {
      const { healthHits, c } = window.__i.isl.halden
      const m = healthHits.find((p, i) => {
        if (p.state !== state || document.elementFromPoint(p.x, p.y)?.id !== 'cv') return false
        return !healthHits.slice(i + 1).some((q) => Math.hypot(p.x - q.x, p.y - q.y) < q.radius + 2)
      })
      return { x: m.x, y: m.y, i: m.h.i, scale: c.s }
    }, state)
    await page.mouse.move(point.x, point.y)
    expect(await page.evaluate(() => window.__eco.sel)).toBeNull()
    await page.mouse.click(point.x, point.y)
    await expect(page.locator('#sheet.on .who [data-health]')).toHaveAttribute('data-health', String(state))
    expect(await page.evaluate(() => window.__eco.sel.h.i)).toBe(point.i)
    await expect.poll(() => page.evaluate(() => window.__i.isl.halden.c.s)).toBeGreaterThan(point.scale)
    await page.keyboard.press('Escape')
    await expect(lens).toHaveAttribute('aria-pressed', 'true')
    await expect(time).toHaveAttribute('aria-valuenow', '117')
  }
})

for (const mode of ['3d', '2d']) {
  test(`move directly between shops and residents on the ${mode} map`, async ({ page }) => {
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize({ width: 1200, height: 700 })
    await page.goto('/?check&mode=' + mode + '#halden')
    await expect(page.locator('.island:not(.waiting) #dock')).toBeVisible({ timeout: 60_000 })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const action = page.locator('#explore-action')
    const time = page.locator('.trk')
    const card = page.locator('#sheet.on')
    const title = card.locator('h2')
    const arrow = (name) => card.getByRole('button', { name, exact: true })
    for (const key of ['Home', 'PageUp', 'PageUp']) await time.press(key)
    await expect(time).toHaveAttribute('aria-valuenow', '117')
    if (mode === '3d') {
      await button('Business').click()
      await expect(action).toHaveAccessibleName(/^Visit /)
      await expect(page.locator('#explore-result')).toContainText('of 29')
      await button('Next business').click()
    } else await button('Next stop').click()

    for (const subject of ['business', 'resident']) {
      const name = (await page.locator('#explore-title').innerText()).replace(/^(Visit|Meet) /, '')
      await action.click()
      await expect(title).toContainText(name)
      const next = arrow('Next ' + subject)
      await expect(next).toBeInViewport({ ratio: 1 })
      await next.click()
      await expect(title).not.toContainText(name)
      await expect(next).toBeFocused()
      await next.press('ArrowLeft')
      await expect(title).toContainText(name)
      await expect(card.locator('.shead .b')).toHaveCount(0)
      if (subject === 'resident') {
        await arrow('See their home').click()
        await arrow('Back outside').click()
      }
      await page.keyboard.press('Escape')
      await expect(action).toBeFocused()
      await expect(time).toHaveAttribute('aria-valuenow', '117')
      if (subject === 'business') {
        if (mode === '3d') {
          await expect(button('Business')).toHaveAttribute('aria-pressed', 'true')
          await button('All').click()
        } else await button('Previous stop').click()
      }
    }
    expect(errors).toEqual([])
  })
}
