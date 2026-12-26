import { expect, test } from '@playwright/test'

for (const mode of ['3d', '2d']) {
  test(`${mode} traces a jobseeker and a News item to the same staff history`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 })
    await page.goto(`/?mode=${mode}#halden`)
    const track = page.locator('.island:not(.waiting) .trk')
    await expect(track).toBeVisible({ timeout: 60_000 })
    await track.press('Home')
    // The recorded town has 260 weeks. Pick the middle of week 16.
    const box = await track.boundingBox()
    await page.mouse.click(box.x + box.width * 15.5 / 259, box.y + box.height / 2)
    await expect(track).toHaveAttribute('aria-valuenow', '16')
    const count = page.getByRole('button', { name: /440\s*want a job/i })
    const card = page.locator('#sheet')
    const back = card.locator('.shead .b')
    const change = card.locator('[data-job-staff]').filter({ hasText: 'Town Food Co-op' })
    const staff = async () => {
      await expect(card.locator('h2')).toContainText('Town Food Co-op')
      await expect(card.locator('[data-v="staff"]')).toHaveAttribute('aria-selected', 'true')
      await expect(card.locator('.cut b')).toHaveText('384')
      await expect(track).toHaveAttribute('aria-valuenow', '16')
      await expect(back).toBeFocused()
    }

    await expect(count).toBeVisible()
    await count.press('Enter')
    await expect(card.locator('h2')).toContainText('Waiting for work')
    const ravi = card.locator('.crew button').filter({ hasText: 'Ravi N.' }).first()
    await ravi.press('Enter')
    const last = card.getByRole('button', { name: /Town Food Co-op/ })
    await expect(last).toBeVisible()
    await last.press('Enter')
    await staff()
    await back.press('Enter')
    await expect(last).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(ravi).toBeFocused()
    await expect(change).toContainText(/12.*16/)
    await change.click()
    await staff()
    await back.click()
    await expect(change).toBeFocused()
    await card.locator('.shead .x').click()
    await expect(count).toBeFocused()

    if (mode === '2d') await page.locator('.hall-link').click()
    else {
      const next = page.getByRole('button', { name: 'Next stop' })
      await next.click()
      await next.click()
      await page.locator('#explore-action').click()
    }
    await card.locator('[data-v="news"]').click()
    await expect(card.locator('.pair b')).toHaveText(['12', '15'])
    await expect(change).toContainText(/12.*16/)
    await change.press('Enter')
    await staff()
    await back.press('Enter')
    await expect(card.locator('[data-v="news"]')).toHaveAttribute('aria-selected', 'true')
    await expect(change).toBeFocused()
    await expect(track).toHaveAttribute('aria-valuenow', '16')
  })
}
