import process from 'node:process'
import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const SHOTS = process.env.ISLAND_SHOTS

for (const mode of ['3d', '2d']) for (const [width, height] of [[1366, 768], [1280, 640]]) {
  const size = `${mode}-${width}x${height}`

  // Brackwater's food co-op goes from 105 to 70 staff in weeks 36 to 40, exactly one in twenty households.
  async function open(page, change) {
    if (change) await page.route('**/island/brack.json', async (route) => {
      const response = await route.fetch()
      const town = await response.json()
      change(town)
      await route.fulfill({ response, json: town })
    })
    await page.setViewportSize({ width, height })
    await page.goto(`/?mode=${mode}#brack`)
    const track = page.locator('.island:not(.waiting) .trk')
    await expect(track).toBeVisible({ timeout: 90_000 })
    await track.press('Home')
    // The label follows on a later frame, and the street map draws up to 20 a second. Read it once it is still.
    const settled = async () => {
      let last, same = 0
      await expect.poll(async () => {
        const now = await track.getAttribute('aria-valuenow')
        same = now === last ? same + 1 : 0
        last = now
        return same
      }, { intervals: [60] }).toBeGreaterThan(2)
      return Number(last)
    }
    const at = async (week) => {
      const box = await track.boundingBox()
      await page.mouse.click(box.x + (box.width * (week - 1)) / 259, box.y + box.height / 2)
      for (let i = 0; i < 6; i++) {
        const now = await settled()
        if (now === week) break
        await track.press(now < week ? 'ArrowUp' : 'ArrowDown')
      }
      expect(await settled()).toBe(week)
    }
    // Everything a player can press or read stays on the screen, in its own place.
    const fits = () => page.evaluate(() => {
      const shown = (s) => [...document.querySelectorAll(s)].filter((n) => n.offsetWidth && getComputedStyle(n).visibility !== 'hidden')
      const nodes = shown('#h1, #corner > *, #back, #explore, #say > *, #key, #ask, #tb, #dock nav')
      const wrong = []
      const box = nodes.map((n) => n.getBoundingClientRect())
      nodes.forEach((n, i) => {
        const a = box[i], name = n.id || n.className || n.tagName + JSON.stringify(n.dataset)
        if (a.left < -1 || a.right > innerWidth + 1 || a.bottom > innerHeight + 1 || a.top < -1) wrong.push(name + ' leaves the screen')
        if (n.scrollWidth > n.clientWidth + 1 && n.matches('[data-loss], #h1')) wrong.push(name + ' is cut')
        nodes.slice(i + 1).forEach((m, j) => {
          const b = box[i + 1 + j]
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1)
            wrong.push(`${name} over ${m.id || m.className || m.tagName + JSON.stringify(m.dataset)}`)
        })
      })
      return wrong
    })
    const edges = () => page.evaluate(() => [document.querySelector('header').offsetHeight, document.querySelector('#dock').offsetTop])
    const shot = async (name, week) => {
      expect(await settled()).toBe(week)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/headline-${size}-${name}.png` })
    }
    return { track, at, fits, edges, shot, loss: page.locator('[data-loss]'), card: page.locator('#sheet') }
  }

  test(`${size} leads with a loss of staff and opens its chart`, async ({ page }) => {
    const { track, at, fits, edges, shot, loss, card } = await open(page)
    const jobless = page.locator('#corner [data-jobless]')
    const place = async () => mode === '2d' && Math.round((await jobless.boundingBox()).x + (await jobless.boundingBox()).width)
    await at(36)
    await expect(loss).toBeHidden()
    const quiet = await edges()
    const beside = await place()
    await shot('quiet', 36)

    await at(40)
    await expect(loss).toHaveAccessibleName('105 to 70 staff at Town Food Co-op, weeks 36 to 40')
    const words = await loss.textContent()
    if (mode === '3d') await expect(page.locator('#say p')).toContainText('of every $100')
    await page.waitForTimeout(400)
    await shot('loss', 40)
    expect(await fits()).toEqual([])
    expect(await edges()).toEqual(quiet)
    expect(await place()).toBe(beside)

    const staff = async () => {
      await expect(card.locator('h2')).toContainText('Town Food Co-op')
      await expect(card.locator('[data-v="staff"]')).toHaveAttribute('aria-selected', 'true')
      await expect(card.locator('.cut b')).toHaveText('70')
      await expect(track).toHaveAttribute('aria-valuenow', '40')
    }
    await loss.click()
    await staff()
    await page.waitForTimeout(600)
    await shot('staff', 40)
    // The dock under an open card keeps its height, whether or not a loss is in it.
    const open_ = await edges()
    await track.press('ArrowDown')
    await expect(track).toHaveAttribute('aria-valuenow', '39')
    await expect(loss).toBeHidden()
    expect(await edges()).toEqual(open_)
    await track.press('ArrowUp')
    await expect(track).toHaveAttribute('aria-valuenow', '40')
    await card.locator('.shead .x').click()
    await expect(loss).toBeFocused()
    await loss.press('Enter')
    await staff()
    await page.keyboard.press('Escape')
    await expect(loss).toBeFocused()

    await at(39)
    await expect(loss).toBeHidden()
    await at(40)
    expect(await loss.textContent()).toBe(words)
    await at(48)
    await expect(loss).toBeHidden()
    expect(await edges()).toEqual(quiet)

    if (mode === '3d') {
      await at(40)
      for (const lens of ['Health', 'Business', 'Mood']) {
        await page.locator('#ask').getByRole('button', { name: lens, exact: true }).click()
        await expect(loss).toBeHidden()
      }
    }
  })

  test(`${size} has room for the longest name and the largest numbers`, async ({ page }) => {
    const { at, fits, edges, shot, loss } = await open(page, (town) => {
      const f = town.firms.find((firm) => firm.n === 'Town Food Co-op')
      f.n = 'Town Healthcare Co-op'
      f.st[9 - f.from_] = 9250
      f.st[10 - f.from_] = 4380
      f.st[11 - f.from_] = 4380
      f.st[12 - f.from_] = 4380
    })
    await at(36)
    const quiet = await edges()
    await at(40)
    await expect(loss).toHaveAccessibleName('9,250 to 4,380 staff at Town Healthcare Co-op, weeks 36 to 40')
    await page.waitForTimeout(400)
    await shot('longest', 40)
    expect(await fits()).toEqual([])
    expect(await edges()).toEqual(quiet)
  })

  test(`${size} says that setup is over when a town of mine lets its first staff go`, async ({ page }) => {
    const sessions = []
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const text = (data) => {
        // The food co-op holds 227 people while the town sets up and 106 from week 12.
        const message = JSON.parse(data)
        const firm = message.firms?.find((f) => f.sector === 'Food' && f.isBaseline)
        if (firm) firm.staff = message.tick < 12 ? 227 : 106
        ws.send(JSON.stringify(message))
        return true
      }
      const session = new Session({ text }, { speed: 12 }, new ExperimentRegister())
      sessions.push(session)
      ws.onMessage((data) => session.receive(data))
      ws.onClose(() => session.end())
    })
    try {
      await page.setViewportSize({ width, height })
      await page.goto(`/?mode=${mode}`)
      await page.locator('.island:not(.waiting) #begin').click({ timeout: 60_000 })
      await page.getByRole('button', { name: '1 year', exact: true }).click()
      await page.locator('.st-dock .st-go').click()
      const track = page.locator('.trk'), loss = page.locator('[data-loss]'), card = page.locator('#sheet')
      const now = async () => Number(await track.getAttribute('aria-valuenow'))
      await expect(page).toHaveURL(/#live/, { timeout: 20_000 })
      await expect.poll(now, { timeout: 60_000 }).toBeGreaterThan(24)
      await page.locator('#play[aria-label=Pause]').click()
      const at = async (week) => {
        for (let i = 0; i < 60 && await now() !== week; i++) {
          const was = await now()
          await track.press(was < week ? 'ArrowUp' : 'ArrowDown')
          await expect.poll(now).not.toBe(was)
        }
      }
      const words = 'Setup is over. Town Food Co-op: 227 to 106 staff, weeks 8 to 12'
      await at(12)
      await expect(loss).toHaveAccessibleName(words)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/headline-${size}-setup-over.png` })
      // The longest name and four digits fit too, and stay clear of the town's name.
      expect(await loss.evaluate((n) => {
        const said = n.innerHTML
        n.innerHTML = said.replace('Food', 'Healthcare').replace('227', '1,000')
        const box = n.getBoundingClientRect(), name = document.querySelector('#h1').getBoundingClientRect()
        const wrong = [n.scrollWidth > n.clientWidth + 1 && 'cut', n.scrollHeight > n.clientHeight + 1 && 'too tall',
          box.top < name.bottom && box.left < name.right && 'over the name'].filter(Boolean)
        n.innerHTML = said
        return wrong
      })).toEqual([])
      await loss.click()
      await expect(card.locator('[data-v="staff"]')).toHaveAttribute('aria-selected', 'true')
      await expect(card.locator('.cut b')).toHaveText('106')
      await expect(track).toHaveAttribute('aria-valuenow', '12')
      await page.keyboard.press('Escape')
      await expect(loss).toBeFocused()
      // The week before, nobody can know it yet. The clinic loses staff in weeks 1 to 4, inside setup, so that never leads.
      for (const week of [11, 8, 4]) {
        await at(week)
        await expect(loss).toBeHidden()
      }
      await at(12)
      await expect(loss).toHaveAccessibleName(words)
      await at(20)
      await expect(loss).toBeHidden()
    } finally {
      for (const session of sessions) session.end()
    }
  })

  if (height === 640) test(`${size} fits the co-ops' words on a Places card`, async ({ page }) => {
    // A town whose private shops have not opened.
    await page.route('**/island/brack.json', async (route) => {
      const response = await route.fetch()
      const town = await response.json()
      for (const f of town.firms) if (!f.b) f.z = 'x'.repeat(f.z.length)
      await route.fulfill({ response, json: town })
    })
    await page.setViewportSize({ width, height })
    await page.goto(`/?mode=${mode}#places`)
    const card = page.locator('.island:not(.waiting) #labels [data-town="brack"]').first()
    await expect(card).toBeVisible({ timeout: 90_000 })
    if (mode === '3d') await expect(card).toContainText('The town co-ops make every sale')
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/headline-${size}-places.png` })
    const over = await page.evaluate(() => {
      const box = [...document.querySelectorAll('#labels [data-town] :is(b, span)')].map((n) => {
        const r = document.createRange()
        r.selectNodeContents(n)
        return [n.closest('[data-town]').dataset.town, r.getBoundingClientRect()]
      })
      return box.flatMap(([id, a], i) => box.slice(i + 1).filter(([other, b]) => other !== id &&
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1).map(([other]) => id + other))
    })
    expect(over).toEqual([])
  })
}
