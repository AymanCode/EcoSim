import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

test('a matched pair on the street map can follow one household without leaving Compare', async ({ page }) => {
  const registry = new ExperimentRegister()
  const sessions = []
  await page.routeWebSocket(/\/ws$/, ws => {
    const session = new Session({ text(data) { ws.send(data); return true } }, { speed: 12 }, registry)
    sessions.push(session)
    ws.onMessage(data => session.receive(data))
    ws.onClose(() => session.end())
  })
  try {
    await page.setViewportSize({ width: 1280, height: 640 })
    await page.goto('/?mode=2d#compare')
    const meet = page.getByRole('button', { name: 'Meet a resident' })
    await expect(page.getByRole('button', { name: 'Change Halden' })).toBeVisible()
    await expect(meet).toHaveCount(0)
    await page.locator('a[href="#places"]').click()
    await page.locator('#begin').click()
    await page.getByRole('button', { name: 'Add a second town to compare' }).click()
    await page.getByLabel('Exact households').fill('100')
    await page.getByLabel('Name of town 1').fill('Bayview')
    await page.getByLabel('Name of town 2').fill('Cedar')
    await page.locator('.st-seed input').fill('42')
    await page.locator('.start-host').getByText('Big safety net', { exact: true }).first().click()
    await page.locator('.st-dock .st-go').click()
    await expect(page.locator('.start-host')).toHaveCount(0)
    await expect(meet).toBeInViewport({ ratio: 1 })
    await meet.press('Enter')
    const other = page.locator('#sheet .counterpart')
    await expect(other).toContainText(/In Cedar, year 1, week \d+.*saved/)
    const week = await page.locator('.trk').getAttribute('aria-valuenow')
    await page.getByRole('button', { name: 'Next resident' }).click()
    await expect(other).toContainText('In Cedar')
    await expect(page.locator('.trk')).toHaveAttribute('aria-valuenow', week)
    await page.keyboard.press('Escape')
    await expect(meet).toBeFocused()
    await page.getByRole('button', { name: 'Explore Bayview' }).click()
    await page.locator('#explore-action').click()
    await expect(page.locator('#sheet.on')).toBeVisible()
    await expect(page.locator('#sheet')).not.toContainText('Cedar')
  } finally {
    for (const session of sessions) session.end()
  }
})
