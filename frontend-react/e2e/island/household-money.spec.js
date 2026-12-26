import process from 'node:process'
import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const SHOTS = process.env.ISLAND_SHOTS

for (const [mode, width, height] of [['3d', 1366, 768], ['2d', 1280, 640]]) {
  test(`${mode} says why a resident's savings changed and leads to the shop that paid`, async ({ page }) => {
    const sessions = []
    const register = new ExperimentRegister()
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const session = new Session({ text(data) { ws.send(data); return true } }, { speed: 12 }, register)
      sessions.push(session)
      ws.onMessage(data => session.receive(data))
      ws.onClose(() => session.end())
    })
    const shot = name => SHOTS && page.screenshot({ path: `${SHOTS}/money-${mode}-${name}.png` })
    try {
      await page.setViewportSize({ width, height })
      await page.goto(`/?mode=${mode}`)
      await page.locator('.island:not(.waiting) #begin').click({ timeout: 60_000 })
      await page.getByLabel('Exact households').fill('100')
      await page.getByRole('button', { name: '1 year', exact: true }).click()
      await page.locator('.st-dock .st-go').click()
      await expect(page).toHaveURL(/#live\d+x\d+$/, { timeout: 20_000 })
      const track = page.locator('.trk')
      const now = async () => Number(await track.getAttribute('aria-valuenow'))
      await expect.poll(now, { timeout: 90_000 }).toBeGreaterThan(20)

      const card = page.locator('#sheet')
      const sum = card.locator('.gain .sum')
      const meet = page.getByRole('button', { name: /^Meet / }).first()
      await meet.press('Enter')
      // Opening a card stops the clock.
      const week = await now()
      const end = Math.floor(week / 4) * 4
      await expect(sum).toContainText(`in savings, weeks ${end - 3} to ${end}`)
      // The made-up server pays every fifth household through a shop.
      const link = card.locator('[data-back="money-shop"]')
      for (let i = 0; i < 100 && !(await link.count()); i += 1) await card.getByRole('button', { name: 'Next resident' }).click()
      await shot('rest')
      const words = await sum.innerText()

      await sum.focus()
      await page.keyboard.press('Enter')
      await expect(sum).toHaveAttribute('aria-expanded', 'true')
      const last = card.locator('.steps li').last()
      await expect(last).toBeInViewport({ ratio: 1 })
      await expect(sum).toBeInViewport({ ratio: 1 })
      await shot('open')
      // The lines lead from the savings before to the savings after.
      const amounts = await card.locator('.steps li b').allInnerTexts()
      const [before, ...rest] = amounts.map(text => Number(text.replace('−', '-').replace(/[^\d-]/g, '')))
      const after = rest.pop()
      expect(Math.abs(before + rest.reduce((all, one) => all + one, 0) - after)).toBeLessThanOrEqual(6)
      const wide = await card.evaluate(node => node.scrollWidth - node.clientWidth)
      expect(wide).toBeLessThanOrEqual(0)

      const shop = await link.innerText()
      await link.press('Enter')
      await expect(card.locator('h2')).toContainText(shop)
      expect(await now()).toBe(week)
      await page.keyboard.press('Escape')
      await expect(link).toBeFocused()
      await expect(sum).toHaveAttribute('aria-expanded', 'true')
      expect(await sum.innerText()).toBe(words)

      // One press goes back four weeks.
      await track.press('ArrowLeft')
      await expect(track).toHaveAttribute('aria-valuenow', String(week - 4))
      await expect(sum).toContainText(`weeks ${end - 7} to ${end - 4}`)
      await page.keyboard.press('Escape')
      await expect(card).not.toHaveClass(/\bon\b/)
      await expect(meet).toBeFocused()
    } finally {
      for (const session of sessions) session.end()
    }
  })
}

test('a recorded town gives the change and says the reasons were not recorded', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 })
  await page.goto('/?mode=2d#halden')
  await expect(page.locator('.island:not(.waiting) .trk')).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: /^Meet / }).first().click()
  const sum = page.locator('#sheet .gain .sum')
  await expect(sum).toContainText('The reasons were not recorded')
  await expect(sum).toBeDisabled()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/money-recorded.png` })
})
