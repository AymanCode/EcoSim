import { expect, test } from '@playwright/test'

test('the policy note fits on two lines above the sales figures on the shortest screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await expect(page.locator('.island:not(.waiting) #dock')).toBeVisible({ timeout: 60_000 })
  const notes = page.locator('#labels .isl .town-policy')
  await expect(notes).toHaveCount(5)
  const boxes = await notes.evaluateAll(nodes => nodes.map(n => {
    const box = n.getBoundingClientRect()
    const sales = n.nextElementSibling.getBoundingClientRect()
    return { height: box.height, bottom: box.bottom, sales: sales.top, left: box.left, right: box.right }
  }))
  for (const box of boxes) {
    // A policy is a sentence fragment. Allow two 14px lines, keeping the separate sales row on one.
    expect(box.height).toBeGreaterThan(0)
    expect(box.height).toBeLessThanOrEqual(30)
    expect(box.bottom).toBeLessThanOrEqual(box.sales)
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(320)
  }
})

for (const [mode, width, height] of [['3d', 1280, 640], ['2d', 1366, 768]]) {
  test(`the policy follows a town from Places to Compare in ${mode}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/?mode=' + mode)
    await expect(page.locator('.island:not(.waiting) #dock')).toBeVisible({ timeout: 60_000 })
    const labels = page.locator('#labels')
    const choices = [['Halden', 'High taxes, big safety net'], ['Port Verity', 'Very low taxes']]
    for (const [name, policy] of choices) {
      const town = labels.getByRole('button').filter({ hasText: name })
      await expect(town).toContainText(policy)
      await expect(town).toHaveAccessibleDescription(new RegExp(policy))
    }
    await page.getByRole('link', { name: 'Compare', exact: true }).click()
    for (const [name, policy] of choices) {
      const swap = labels.getByRole('button', { name: 'Change ' + name })
      await expect(swap).toContainText(policy)
      await expect(swap).toHaveAccessibleDescription(new RegExp(policy))
      if (mode === '2d') {
        await expect(swap.locator('.switch-town')).toHaveCSS('font-size', '20px')
        const fits = await swap.evaluate((button) => {
          const box = button.getBoundingClientRect()
          return [...button.children].every(child => {
            const r = child.getBoundingClientRect()
            return r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right
          })
        })
        expect(fits).toBe(true)
      }
      await expect(swap.getByText(policy, { exact: true })).toBeInViewport({ ratio: 1 })
      await swap.getByText(policy, { exact: true }).click()
      await expect(page.getByRole('dialog', { name: 'Choose a place' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('#pick')).toBeHidden()
    }
    if (mode === '3d') {
      await expect(page.locator('#say')).toContainText('shop')
      await page.getByRole('button', { name: 'Mood', exact: true }).click()
      await expect(page.locator('#say')).toContainText(/mood/i)
    } else {
      await expect(labels.getByRole('button', { name: 'Explore Halden' })).toContainText(/in work.*Mood/)
    }
  })
}
