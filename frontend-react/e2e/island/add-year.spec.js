import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

test.use({ viewport: { width: 1280, height: 640 } })

for (const mode of ['3d', '2d']) {
  test(`${mode} can add a year after closing the notice and returning to the town or its end`, async ({ page }) => {
    const connections = []
    const extensions = []
    const register = new ExperimentRegister()
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const session = new Session({ text(data) { ws.send(data); return true } }, { speed: 12 }, register)
      connections.push(session)
      ws.onMessage((data) => {
        const message = JSON.parse(data)
        if (message.command === 'EXTEND') extensions.push(message.ticks)
        session.receive(data)
      })
      ws.onClose(() => session.end())
    })
    try {
      await page.goto(`/?mode=${mode}`)
      await page.locator('.island:not(.waiting) #begin').click({ timeout: 60_000 })
      const name = await page.locator('.st-name input').inputValue()
      await page.getByRole('button', { name: '1 year', exact: true }).click()
      await page.locator('.st-dock .st-go').click()
      await expect(page).toHaveURL(/#live\d+x\d+$/, { timeout: 20_000 })
      const address = page.url()
      const add = page.getByRole('button', { name: 'Add a year', exact: true })
      const track = page.locator('.trk')
      await expect(add).toBeVisible({ timeout: 90_000 })
      await expect(track).toHaveAttribute('aria-valuenow', '52')

      const revisit = async () => {
        await page.locator('#back').click()
        await page.locator('#labels button').filter({ hasText: name }).click()
        await expect(page).toHaveURL(address)
      }
      const rewind = async () => {
        await track.press('ArrowLeft')
        await expect(track).toHaveAttribute('aria-valuenow', '48')
        await expect(add).toBeHidden()
        await track.press('End')
      }
      // Exercise both ways back and continue from a different one in each drawing.
      for (const back of mode === '3d' ? [rewind, revisit] : [revisit, rewind]) {
        await page.locator('.play-status .shut').click()
        await track.press('End')
        await expect(page.locator('.play-status .band')).toHaveCount(0)
        await back()
        await expect(track).toHaveAttribute('aria-valuenow', '52')
        await expect(add).toBeVisible()
        expect(extensions).toEqual([])
      }
      await add.click()
      await expect.poll(async () => Number(await track.getAttribute('aria-valuenow')), { timeout: 15_000 }).toBeGreaterThan(52)
      expect(extensions).toEqual([52])
      expect(connections).toHaveLength(1)
    } finally {
      for (const session of connections) session.end()
    }
  })
}
