import { expect, test } from '@playwright/test'

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-gpu', '--disable-accelerated-2d-canvas'] } })

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`the work count opens all six charts and returns to the chosen week at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      window.graphicsRequests = []
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (kind !== '2d') window.graphicsRequests.push(kind)
        return get.call(this, kind, ...args)
      }
    })
    await page.goto('/?mode=2d')
    await page.locator('#begin').click()
    await page.locator('.st-back').click()
    await page.getByRole('button', { name: 'Explore Halden' }).click()
    const summary = page.getByRole('button', { name: 'How the town is doing' })
    await summary.press('Enter')
    const chart = page.locator('#sheet .his')
    await expect(chart).toBeInViewport()
    for (const [name, caption] of [
      ['Jobs', 'want a job'], ['Pay', 'typical pay'], ['Food', 'average food price'],
      ['Rent', 'a week.'], ['Savings', 'middle household'], ['Mood', 'how life feels'],
    ]) {
      const tab = page.getByRole('tab', { name, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('#sheet .cut')).toContainText(caption)
    }
    await chart.press('Home')
    await chart.press('ArrowRight')
    // The graph counts from zero. Its spoken week and the dock both count from one.
    await expect(chart).toHaveAttribute('aria-valuenow', '16')
    await expect(chart).toHaveAttribute('aria-valuetext', /year 1, week 17/i)
    await page.keyboard.press('Escape')
    await expect(summary).toBeFocused()
    await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
    await expect(page.locator('.trk')).toHaveAttribute('aria-valuenow', '17')
    await page.getByRole('button', { name: 'Follow a commuter' }).click()
    await expect(page.locator('.trip')).toBeVisible()
    expect(await page.evaluate(() => window.graphicsRequests)).toEqual([])
  })
}

test('a commuter stays selected across rotation and the week can be paused and rewound', async ({ page }) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    window.contexts = new Set()
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      window.contexts.add(kind)
      return get.call(this, kind, ...args)
    }
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?view=island&mode=2d')
  await page.getByRole('button', { name: 'Explore Halden' }).click()
  await expect(page.locator('#say')).toContainText('1,000')
  await page.getByRole('button', { name: 'Follow a commuter' }).click()
  const title = page.locator('#sheet.on h2')
  const name = await title.innerText()
  await page.locator('.trip').click()
  await expect(page.locator('.trip')).toContainText('Resume trip')
  for (const [width, height] of [[844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await expect(title).toHaveText(name, { useInnerText: true })
    await expect(page.locator('.trip')).toBeInViewport()
  }
  await page.locator('#sheet .x').click()
  await expect(title).toHaveCount(0)
  await page.getByRole('slider', { name: 'Week', exact: true }).press('Home')
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
  await expect(page.locator('.trk')).toHaveAttribute('aria-valuenow', '13')
  await page.locator('#back').click()
  await page.getByRole('link', { name: 'Compare' }).click()
  await expect(page.locator('.switch-town')).toHaveCount(2)
  await page.getByRole('link', { name: 'Leaders' }).click()
  await page.getByRole('button', { name: 'Read decisions for The Spender' }).click()
  await page.locator('.says').click()
  await expect(page.locator('.says')).toHaveAttribute('aria-expanded', 'true')
  expect(await page.evaluate(() => Array.from(window.contexts))).toEqual(['2d'])
  expect(errors).toEqual([])
})

test('the 3D fallback preserves a recorded address in 2D with motion reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/?view=island#verity')
  await page.getByRole('link', { name: 'Open the island in 2D' }).click()
  await expect(page).toHaveURL(/\?view=island&mode=2d#verity$/)
  await expect(page.locator('#h1')).toContainText('Port Verity')
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
  await page.locator('#more').click()
  await expect(page.locator('.trip')).toContainText('Route to')
  await expect(page.locator('.trip')).toBeDisabled()
})
