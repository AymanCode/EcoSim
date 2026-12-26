import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

async function openSetup(page, { pair = false, reduced = false } = {}) {
  const register = new ExperimentRegister()
  const setups = []
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
  await page.routeWebSocket(/\/ws$/, ws => {
    const run = new Session({ text(data) { ws.send(data); return true } }, { speed: 3 }, register)
    ws.onMessage(data => {
      const message = JSON.parse(data)
      if (message.command === 'SETUP') setups.push(message.config)
      run.receive(data)
    })
    ws.onClose(() => run.end())
  })
  await page.goto('/?check')
  await page.waitForFunction(() => window.__i && document.querySelector('.island:not(.waiting) #begin'))
  await page.locator('#begin').click()
  if (pair) await page.locator('.st-add').click()
  await page.locator('.st-seed input').fill('72903')
  return setups
}

for (const pair of [false, true]) {
  test('setup waits for the first complete 3D frame of ' + (pair ? 'both towns with reduced motion' : 'one town'), async ({ page }) => {
    const setups = await openSetup(page, { pair, reduced: pair })
    // Watch from before SETUP. A comparison can draw one island while still building the other.
    await page.evaluate(() => {
      const trace = window.arrival = { building: 0, exposed: 0, done: false }
      const watch = () => {
        const ids = location.hash.match(/live\d+x\d+/g)
        if (ids) {
          const hidden = document.querySelector('#gl')?.closest('[inert]')
          const cover = document.querySelector('.start-town:not(.leaving)')
          const ready = ids.every(id => {
            const town = window.__i?.isl[id]
            return town?.ready && town.c && town.cam
          })
          if (!ready) {
            trace.building++
            if (!hidden || !cover) trace.exposed++
          } else if (!document.querySelector('.start-host') && !hidden) {
            trace.done = true
            return
          }
        }
        requestAnimationFrame(watch)
      }
      requestAnimationFrame(watch)
    })
    await page.locator('.st-dock > .st-go').click()
    await page.waitForFunction(() => window.arrival.done)
    const trace = await page.evaluate(() => window.arrival)
    expect(trace.building).toBeGreaterThan(0)
    expect(trace.exposed).toBe(0)
    expect(setups).toHaveLength(pair ? 2 : 1)
    for (const config of setups) {
      expect(config).toMatchObject({ num_households: 1000, seed: 72903, payment_sequence: 'income_first' })
    }
    await expect(page.locator('#gl')).toBeVisible()
  })
}

test('losing 3D during startup leaves the 2D fallback usable without another setup', async ({ page }) => {
  const setups = await openSetup(page, { reduced: true })
  await page.evaluate(() => {
    window.addEventListener('hashchange', () => {
      document.querySelector('#gl').dispatchEvent(new Event('webglcontextlost'))
    }, { once: true })
  })
  await page.locator('.st-dock > .st-go').click()
  await page.locator('#open-map').click({ timeout: 30_000 })
  await expect(page.locator('.island.rush:not(.waiting) #dock')).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(/mode=2d#live\d+x\d+$/)
  await expect(page.locator('.start-host')).toHaveCount(0)
  expect(setups).toHaveLength(1)
})
