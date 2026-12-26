import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const WEEKS = [1, 3, 5, 8, 12]
test.use({ actionTimeout: 15_000 })
// The picture of week 20 is made from the reading of week 21.
test('a week before week 20 does not offer the picture of week 20', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/?check#halden')
  await expect(page.locator('.island:not(.waiting) #more')).toBeVisible({ timeout: 60_000 })
  const lens = name => page.locator('#ask').getByRole('button', { name, exact: true })
  await trk(page).press('End')
  await lens('Week 20').click()
  await expect(lens('Week 20')).toHaveAttribute('aria-pressed', 'true')
  await trk(page).press('Home')
  await expect(trk(page)).toHaveAttribute('aria-valuenow', '13')
  await expect(lens('Week 20')).toHaveCount(0)
  await expect(lens('All')).toHaveAttribute('aria-pressed', 'true')
  await clickWeek(page, 30)
  await expect(lens('Week 20')).toBeVisible()
  await expect(lens('All')).toHaveAttribute('aria-pressed', 'true')
})

const LAPTOPS = [[1366, 768], [1280, 640]]
const trk = page => page.locator('.trk')

// A made-up town of our own, played far enough to look back. `pay` is what the server sent for each week.
async function ownTown(page, flat) {
  const pay = []
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.routeWebSocket(/\/ws$/, ws => {
    const text = data => {
      const message = JSON.parse(data)
      if (message.curated) pay[message.tick] = message.curated.typicalWeeklyPay
      ws.send(data)
      return true
    }
    const run = new Session({ text }, { speed: 20 }, new ExperimentRegister())
    ws.onMessage(data => run.receive(data))
    ws.onClose(() => run.end())
  })
  await page.goto(flat ? '/?check&mode=2d' : '/?check')
  await page.locator('.island:not(.waiting) #begin').click({ timeout: 60_000 })
  await page.locator('.st-seed input').fill('72903')
  await page.locator('.st-dock > .st-go').click()
  await page.waitForURL(/#live/)
  await expect(page.locator('.start-host')).toHaveCount(0, { timeout: 60_000 })
  // Play on without waiting for a headless browser to draw every week.
  await expect.poll(() => page.evaluate(() => {
    const { clock, T } = window.__island
    clock.live = clock.t = T(clock.ids[0]).live
    return clock.live
  }), { timeout: 30_000 }).toBeGreaterThanOrEqual(19)
  if (await page.locator('#play').getAttribute('aria-label') === 'Pause') await page.locator('#play').click()
  return week => {
    const last = pay.slice(Math.max(1, week - 3), week + 1)
    return '$' + Math.round(last.reduce((a, b) => a + b, 0) / last.length)
  }
}
async function clickWeek(page, week) {
  const box = await trk(page).boundingBox(), last = await page.evaluate(() => window.__island.clock.last)
  await page.mouse.click(box.x + ((week - 0.5) / last) * box.width, box.y + 18)
}
async function shows(page, week) {
  await expect(trk(page)).toHaveAttribute('aria-valuenow', String(week))
  const setting = week <= 10
  await expect(trk(page)).toHaveAttribute('aria-valuetext', `Year 1, week ${week}${setting ? ', setting up' : ''}`)
  await expect(page.locator('.trk .at')).toHaveText(`Year 1, week ${week}${setting ? ' · setting up' : ''}`)
}
// The sentence has room of its own: inside the slider, clear of the week and of the year names.
async function noteFits(page) {
  expect(await page.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect(), why = box('.trk .lead-in'), bar = box('.trk'), at = box('.trk .at')
    const years = [...document.querySelectorAll('.trk span:not(.off)')].map(n => n.getBoundingClientRect())
    return why.width > 0 && why.left >= at.right && why.right <= bar.right + 1 && why.bottom <= innerHeight &&
      years.every(y => y.right <= why.left || y.left >= why.right)
  })).toBe(true)
}

for (const mode of ['3d', '2d']) {
  for (const [width, height] of LAPTOPS) test(`every early week of a town you run opens by mouse and keyboard in ${mode} at ${width}`, async ({ page }, info) => {
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.setViewportSize({ width, height })
    const payAt = await ownTown(page, mode === '2d')
    await expect(trk(page)).toHaveAttribute('aria-valuemin', '1')
    await expect(trk(page)).toHaveAccessibleDescription(/Weeks 1 to 10: the town is setting up\. The co-ops hire almost everyone\./)
    for (const week of WEEKS) {
      await clickWeek(page, week)
      await shows(page, week)
      if (week === 3 || week === 5) {
        await expect(page.locator('.trk .lead-in')).toHaveText('The town is setting up. The co-ops hire almost everyone.')
        await noteFits(page)
        await page.screenshot({ path: info.outputPath(`week-${week}-${mode}-${width}x${height}.png`) })
      }
    }
    await expect(page.locator('.trk .lead-in')).toBeHidden()
    await page.getByRole('button', { name: 'How the town is doing' }).click()
    await page.getByRole('tab', { name: 'Pay', exact: true }).click()
    const sheet = page.locator('#sheet.on'), chart = sheet.locator('.his')
    // Up from week 1 with the slider's keys, then with the graph's.
    for (const hand of [trk(page), chart]) {
      await hand.press('Home')
      let now = 1
      for (const week of WEEKS) {
        for (; now < week; now++) await page.keyboard.press('ArrowUp')
        await shows(page, week)
        await expect(sheet.locator('.cut b')).toHaveText(payAt(week))
        // The graph counts from zero.
        await expect(chart).toHaveAttribute('aria-valuenow', String(week - 1))
        await expect(chart).toHaveAttribute('aria-valuetext', `year 1, week ${week}. ${payAt(week)}`)
      }
      await page.keyboard.press('PageDown')
      await shows(page, 1)
    }
    await clickWeek(page, 5)
    await page.screenshot({ path: info.outputPath(`week-5-pay-${mode}-${width}x${height}.png`) })
    const box = await chart.boundingBox()
    await page.mouse.click(box.x + 6, box.y + 60)
    await shows(page, 1)
    expect(errors).toEqual([])
  })

  test(`a recording says why it starts in week 13 in ${mode}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto((mode === '2d' ? '/?check&mode=2d' : '/?check') + '#halden')
    await expect(page.locator('.island:not(.waiting) #more')).toBeVisible({ timeout: 60_000 })
    for (const [width, height] of LAPTOPS) {
      await page.setViewportSize({ width, height })
      await expect(trk(page)).toHaveAttribute('aria-valuemin', '13')
      await expect(trk(page)).toHaveAccessibleDescription(
        /The recording starts in week 13\. In weeks 1 to 10 the town was setting up, and the co-ops hired almost everyone\./)
      await trk(page).press('End')
      await expect(page.locator('.trk .lead-in')).toBeHidden()
      await clickWeek(page, 3)
      await expect(trk(page)).toHaveAttribute('aria-valuenow', '13')
      await expect(page.locator('.trk .lead-in')).toContainText('The recording starts in week 13')
      await noteFits(page)
      await page.screenshot({ path: info.outputPath(`recorded-${mode}-${width}x${height}.png`) })
      await trk(page).press('End')
      await trk(page).press('Home')
      await expect(trk(page)).toHaveAttribute('aria-valuenow', '13')
    }
  })
}
