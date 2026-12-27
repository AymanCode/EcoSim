import process from 'node:process'
import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const PLAIN = 'The usual rules'
const CHANGED = 'The usual rules, changed since'
const SHOTS = process.env.ISLAND_SHOTS

// The line under the town's name belongs to the week on screen, in both maps.
for (const mode of ['3d', '2d']) {
  test(`${mode}: rewinding over a rule change changes the line under the name`, async ({ page }) => {
    const said = []
    const connections = []
    const register = new ExperimentRegister()
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const session = new Session({
        text(data) {
          if (data.includes('"type":"CONFIG_APPLIED"')) said.push(JSON.parse(data))
          ws.send(data)
          return true
        },
      }, { speed: 12 }, register)
      connections.push(session)
      ws.onMessage((data) => session.receive(data))
      ws.onClose(() => session.end())
    })
    try {
      await page.setViewportSize({ width: 1366, height: 768 })
      // The same town name and seed on every run.
      await page.addInitScript(() => {
        let n = 7
        Math.random = () => (n = (n * 48271) % 2147483647) / 2147483647
      })
      // The weeks go by in 2D: without a graphics card 3D takes minutes for them. The town moves to 3D as it is.
      await page.goto('/?mode=2d')
      await page.locator('.island:not(.waiting) #begin').click({ timeout: 90_000 })
      await page.locator('.st-dock .st-go').click()
      await expect(page).toHaveURL(/#live\d+x\d+$/, { timeout: 60_000 })
      const track = page.locator('.trk')
      const line = page.locator('#h1 small')
      const week = async () => Number(await track.getAttribute('aria-valuenow'))
      const height = () => page.locator('header').evaluate((node) => node.offsetHeight)
      await expect(line).toHaveText(PLAIN)
      const next = page.getByRole('button', { name: 'Next stop', exact: true })
      const action = page.locator('#explore-action')
      await next.click()
      await next.click()
      await expect(action).toHaveAccessibleName('See rules')
      // Past setup, so the town has shops in the pictures.
      await expect.poll(week, { timeout: 90_000 }).toBeGreaterThanOrEqual(16)
      await action.press('Enter')
      const panel = page.locator('#sheet.on .ru-panel')
      await panel.getByRole('tab', { name: 'Builds' }).click()
      await panel.locator('[data-rule=public_works] .ru-switch label').last().click()
      await panel.getByRole('button', { name: /Start this rule/ }).click()
      await expect.poll(() => said.length, { timeout: 30_000 }).toBe(1)
      const starts = said[0].effectiveTick
      await page.locator('#sheet.on .shead .x').click()
      // Closing the hall sets the town going again by itself.
      await expect.poll(week, { timeout: 90_000 }).toBeGreaterThanOrEqual(starts + 3)
      await expect(line).toHaveText(CHANGED)
      if (await page.locator('#play[aria-label=Pause]').count()) await page.locator('#play').click()
      if (mode === '3d') {
        await page.getByRole('button', { name: '3D islands', exact: true }).click()
        await expect(page.locator('.island:not(.waiting):not(.rush) #explore')).toBeVisible({ timeout: 90_000 })
        await expect(line).toHaveText(CHANGED)
      }

      await track.focus()
      const to = async (wanted) => {
        // Up and down move one week a press; wait: the slider's number follows on the next picture.
        const now = await week()
        for (let n = Math.abs(wanted - now); n > 0; n--) await page.keyboard.press(wanted < now ? 'ArrowDown' : 'ArrowUp')
        await expect.poll(week, { timeout: 30_000 }).toBe(wanted)
      }
      await to(starts - 6)
      if (SHOTS) {
        await track.evaluate((node) => node.blur())
        await page.waitForTimeout(3000)
        await page.screenshot({ path: `${SHOTS}/${mode}-before-the-change.png` })
        await track.focus()
      }
      const tall = await height()
      await expect(line).toHaveText(PLAIN)
      await to(starts - 1)
      await expect(line).toHaveText(PLAIN)
      await to(starts)
      await expect(line).toHaveText(CHANGED)
      expect(await height()).toBe(tall)
      await expect(track).toBeFocused()
      await to(starts - 2)
      await expect(line).toHaveText(PLAIN)
      // Playing forward again brings the words back on the week the rule starts.
      await page.locator('#play').click()
      await expect(line).toHaveText(CHANGED, { timeout: 30_000 })
      expect(await week()).toBeGreaterThanOrEqual(starts)
    } finally {
      connections.forEach((session) => session.end())
    }
  })
}
