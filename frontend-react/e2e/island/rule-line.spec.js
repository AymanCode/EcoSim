import process from 'node:process'
import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const PLAIN = 'The usual rules'
const CHANGED = 'The usual rules, changed since'
const SHOTS = process.env.ISLAND_SHOTS
const DESKTOP = [1366, 768]
const PHONES = [[390, 844], [360, 640]]

// The line under the town's name belongs to the week on screen, in both maps. On a phone the longer words take a second
// line, so the header keeps that room from the moment the change is made.
// A town starts on the usual rules, or on the ones picked when it is set up. `flip` is the Hire people switch after that.
const RUNS = ['3d', '2d'].flatMap((mode) => [
  { mode, size: DESKTOP, plain: PLAIN, flip: 'On' },
  ...PHONES.map((size) => ({ mode, size, pick: 'Town hall jobs', plain: 'Town hall hires people', flip: 'Off' })),
])
for (const { mode, size: [width, height_], pick, plain, flip } of RUNS) {
  test(`${mode} at ${width}x${height_}: rewinding over a rule change changes the line under the name`, async ({ page }) => {
    const changed = `${plain}, changed since`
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
      await page.setViewportSize({ width, height: height_ })
      // The same town name and seed on every run.
      await page.addInitScript(() => {
        let n = 7
        Math.random = () => (n = (n * 48271) % 2147483647) / 2147483647
      })
      // The weeks go by in 2D: without a graphics card 3D takes minutes for them. The town moves to 3D as it is.
      await page.goto('/?mode=2d')
      await page.locator('.island:not(.waiting) #begin').click({ timeout: 90_000 })
      if (pick) {
        await page.getByRole('button', { name: 'Rules', exact: true }).click()
        await page.getByRole('button', { name: pick }).click()
      }
      await page.locator('.st-dock .st-go').click()
      await expect(page).toHaveURL(/#live\d+x\d+$/, { timeout: 60_000 })
      const track = page.locator('.trk')
      const line = page.locator('#h1 small')
      const week = async () => Number(await track.getAttribute('aria-valuenow'))
      const height = () => page.locator('header').evaluate((node) => node.offsetHeight)
      await expect(line).toHaveText(plain)
      const next = page.getByRole('button', { name: 'Next stop', exact: true })
      const action = page.locator('#explore-action')
      await next.click()
      await next.click()
      await expect(action).toHaveAccessibleName('See rules')
      // Past setup, so the town has shops in the pictures.
      await expect.poll(week, { timeout: 90_000 }).toBeGreaterThanOrEqual(16)
      const bare = await height()
      await action.press('Enter')
      const panel = page.locator('#sheet.on .ru-panel')
      await panel.getByRole('tab', { name: 'Builds' }).click()
      await panel.locator('[data-rule=public_works] .ru-switch label').filter({ hasText: flip }).click()
      await panel.getByRole('button', { name: /Start this rule/ }).click()
      await expect.poll(() => said.length, { timeout: 30_000 }).toBe(1)
      const starts = said[0].effectiveTick
      await page.locator('#sheet.on .shead .x').click()
      // The one growth is on the press itself: the change has not started yet, and nothing grows when it does.
      await page.waitForTimeout(1500)
      const pressed = await height()
      // Short screens hide the line in 2D, so there is nothing to make room for.
      const shown = await line.isVisible()
      // Closing the hall sets the town going again by itself.
      await expect.poll(week, { timeout: 90_000 }).toBeGreaterThanOrEqual(starts + 3)
      await expect(line).toHaveText(changed)
      expect(await height()).toBe(pressed)
      if (width < DESKTOP[0] && shown) expect(pressed).toBeGreaterThan(bare)
      else expect(pressed).toBe(bare)
      if (await page.locator('#play[aria-label=Pause]').count()) await page.locator('#play').click()
      if (mode === '3d') {
        await page.getByRole('button', { name: '3D islands', exact: true }).click()
        await expect(page.locator('.island:not(.waiting):not(.rush) #explore')).toBeVisible({ timeout: 90_000 })
        await expect(line).toHaveText(changed)
      }

      const shot = async (name) => {
        await track.evaluate((node) => node.blur())
        await page.waitForTimeout(3000)
        await page.screenshot({ path: `${SHOTS}/${mode}-${width}-${name}.png` })
        await track.focus()
      }
      await track.focus()
      const to = async (wanted) => {
        // Up and down move one week a press; wait: the slider's number follows on the next picture.
        const now = await week()
        for (let n = Math.abs(wanted - now); n > 0; n--) await page.keyboard.press(wanted < now ? 'ArrowDown' : 'ArrowUp')
        await expect.poll(week, { timeout: 30_000 }).toBe(wanted)
      }
      await to(starts - 6)
      await expect(line).toHaveText(plain)
      // The same number from here to the end, in whichever map is on screen.
      const tall = await height()
      await to(starts - 1)
      await expect(line).toHaveText(plain)
      expect(await height()).toBe(tall)
      if (SHOTS) await shot('start-minus-1')
      await to(starts)
      await expect(line).toHaveText(changed)
      expect(await height()).toBe(tall)
      if (SHOTS) await shot('start')
      await expect(track).toBeFocused()
      await to(starts - 2)
      await expect(line).toHaveText(plain)
      // Playing forward again brings the words back on the week the rule starts.
      await page.locator('#play').click()
      await expect(line).toHaveText(changed, { timeout: 30_000 })
      expect(await height()).toBe(tall)
      expect(await week()).toBeGreaterThanOrEqual(starts)
    } finally {
      connections.forEach((session) => session.end())
    }
  })
}
