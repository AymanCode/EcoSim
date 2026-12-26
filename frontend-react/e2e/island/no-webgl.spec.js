import { expect, test } from '@playwright/test'

test.use({ launchOptions: { args: ['--disable-webgl'] } })

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`without WebGL the island map and both Run links work by keyboard at ${width}`, async ({ page }, testInfo) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewportSize({ width, height })
    await page.goto('/?view=island#halden')
    const here = page.url()
    expect(await page.evaluate(() => document.createElement('canvas').getContext('webgl2') === null)).toBe(true)
    const island = page.getByRole('link', { name: 'Open the island in 2D' })
    const demo = page.getByRole('link', { name: 'Watch the 2D demo' })
    const run = page.getByRole('link', { name: 'Set up a 2D run' })
    await expect(demo).toHaveAccessibleDescription(/sample towns, separate from the island/)
    await expect(run).toHaveAccessibleDescription(/running EcoSim server/)
    await expect(page.locator('canvas, button')).toHaveCount(0)
    for (const link of [island, demo, run]) {
      await expect(link).toBeInViewport({ ratio: 1 })
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44)
    }
    await page.keyboard.press('Tab')
    await expect(island).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath(`fallback-${width}.png`) })
    await page.keyboard.press('Tab')
    await expect(demo).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\?view=next&demo$/)
    await expect(page.locator('.lt-towns')).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(here)
    await run.click()
    await expect(page).toHaveURL(/\?view=next$/)
    await expect(page.getByRole('button', { name: 'Start the experiment', exact: true })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(here)
    await expect(demo).toBeVisible()
    await expect(run).toBeVisible()
    await island.press('Enter')
    await expect(page).toHaveURL(/\?view=island&mode=2d#halden$/)
    await expect(page.locator('#h1')).toContainText('Halden')
    await expect(page.getByRole('button', { name: '2D map' })).toBeFocused()
    expect(errors).toEqual([])
  })
}
