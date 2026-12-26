import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const ready = (page) => expect(page.locator('.island:not(.waiting) #dock')).toBeVisible({ timeout: 60_000 })
const mode = (page, name) => page.getByRole('button', { name, exact: true })

// A single connection to a made-up town, even when switching the drawing twice.
// No simulator runs and no messages leave the test.
test('starting a town and changing maps keeps the same session', async ({ page }) => {
  const connections = []
  const commands = []
  const register = new ExperimentRegister()
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const session = new Session({ text(data) { ws.send(data); return true } }, { speed: 3 }, register)
    connections.push(session)
    ws.onMessage((data) => {
      commands.push(JSON.parse(data).command)
      session.receive(data)
    })
    ws.onClose(() => session.end())
  })
  try {
    await page.goto('/?mode=2d')
    await ready(page)
    await page.locator('#begin').click()
    await expect(page.getByRole('dialog', { name: 'Start a town' })).toBeVisible()
    expect(connections).toHaveLength(0)
    await page.locator('.st-dock .st-go').click()
    await expect(page).toHaveURL(/#live\d+x\d+$/, { timeout: 20_000 })
    await expect(page.locator('.start-host')).toHaveCount(0)
    const address = page.url()
    const name = await page.locator('#h1').innerText()
    await expect(page.locator('#classic')).toHaveAttribute('target', '_blank')
    await expect.poll(async () => Number(await page.locator('.trk').getAttribute('aria-valuenow')), { timeout: 20_000 }).toBeGreaterThan(2)
    await page.locator('.trk').press('Home')
    await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
    const week = await page.locator('.trk').getAttribute('aria-valuenow')
    for (const label of ['3D islands', '2D map']) {
      await mode(page, label).click()
      await ready(page)
      await expect(page.locator('#h1')).toContainText(name.split('\n')[0])
      await expect(page.locator('.trk')).toHaveAttribute('aria-valuenow', week)
      await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
      await expect(page.locator('#classic')).toHaveAttribute('target', '_blank')
      expect(connections).toHaveLength(1)
      expect(connections[0].gone).toBeFalsy()
    }
    expect(commands.filter((c) => c === 'SETUP')).toHaveLength(1)
    await expect(page).toHaveURL(address)
    await page.locator('#play').click()
    await expect.poll(async () => Number(await page.locator('.trk').getAttribute('aria-valuenow'))).toBeGreaterThan(Number(week))
  } finally {
    for (const session of connections) session.end()
  }
})

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`the homepage, setup and map switch at ${width}`, async ({ page }, testInfo) => {
    const errors = []
    let sockets = 0
    await page.routeWebSocket(/\/ws$/, () => { sockets++ })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await ready(page)
    await expect(page.locator('#gl')).toBeVisible()
    await expect(mode(page, '3D islands')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /Halden\. Top shop takes \d+% of (food|services) sales/ })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`places-${width}.png`) })
    await page.locator('#begin').click()
    await expect(page.getByRole('button', { name: 'Add a second town to compare' })).toBeInViewport()
    await page.screenshot({ path: testInfo.outputPath(`setup-${width}.png`) })
    await page.getByRole('button', { name: 'Add a second town to compare' }).click()
    await expect(page.getByText('Start two towns')).toBeVisible()
    await page.locator('.st-back').click()
    await expect(page.locator('.start-host')).toHaveCount(0)
    await page.getByRole('button', { name: /^Halden\./ }).click()
    await expect(page).toHaveURL(/#halden$/)
    await page.locator('.trk').press('Home')
    await expect(page.locator('.trk')).toHaveAttribute('aria-valuenow', '13')
    await page.evaluate(() => { window.sameVisit = true })
    for (const label of ['2D map', '3D islands']) {
      await mode(page, label).press('Enter')
      await ready(page)
      await expect(mode(page, label)).toBeFocused()
      await expect(mode(page, label)).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('#gl')).toHaveCount(label === '3D islands' ? 1 : 0)
      await expect(page.locator('.trk')).toHaveAttribute('aria-valuenow', '13')
      await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
      await expect(page.locator('#h1')).toContainText('Halden')
      await expect(page).toHaveURL(label === '2D map' ? /\?mode=2d#halden$/ : /\/#halden$/)
      expect(await page.evaluate(() => window.sameVisit)).toBe(true)
    }
    await page.goBack()
    await expect(page.locator('#begin')).toBeVisible()
    expect(sockets).toBe(0)
    await page.locator('#classic').click()
    await expect(page).toHaveURL(/\?view=classic$/)
    await expect(page.locator('.islands-link')).toHaveAttribute('href', '/')
    await expect(page.locator('.islands-link')).toHaveAttribute('target', '_blank')
    expect(errors).toEqual([])
  })
}

test('the places key and sector labels fit a short phone', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await ready(page)
  const key = page.locator('#labels .key')
  await expect(key).toHaveCount(4)
  const dock = await page.locator('#dock').boundingBox()
  const boxes = await page.locator('#labels .key, #labels .isl span').evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().toJSON()))
  expect(boxes).toHaveLength(9)
  for (const box of boxes) {
    expect(box.y + box.height).toBeLessThanOrEqual(dock.y)
    expect(box.height).toBeLessThan(25)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
  }
  await page.screenshot({ path: testInfo.outputPath('places-320.png') })
})
