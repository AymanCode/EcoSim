import process from 'node:process'
import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const SHOTS = process.env.ISLAND_SHOTS
const dollars = (text) => Number(text.replace(/[^\d]/g, ''))

for (const [mode, width, height, people] of [
  ['3d', 1366, 768, 1], ['3d', 1280, 640, 7], ['2d', 1366, 768, 7], ['2d', 1280, 640, 1],
]) {
  test(`${mode} at ${width}x${height} says what hiring ${people === 1 ? 'one person' : 'a crew'} came to`, async ({ page }) => {
    const sessions = []
    const register = new ExperimentRegister()
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const session = new Session({ text(data) { ws.send(data); return true } }, { speed: 12 }, register)
      sessions.push(session)
      ws.onMessage((data) => session.receive(data))
      ws.onClose(() => session.end())
    })
    const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/hiring-${mode}-${height}-${name}.png` })
    try {
      await page.setViewportSize({ width, height })
      await page.goto(`/?mode=${mode}`)
      await page.locator('.island:not(.waiting) #begin').click({ timeout: 60_000 })
      await page.getByLabel('Exact households').fill('100')
      await page.getByRole('button', { name: '1 year', exact: true }).click()
      await page.locator('.st-dock .st-go').click()
      const track = page.locator('.trk')
      const now = async () => Number(await track.getAttribute('aria-valuenow'))
      // The label follows a key press on a later frame, so each press waits for it.
      const to = async (week) => {
        for (let was = await now(); was !== week; was = await now()) {
          await track.press(week - was >= 4 ? 'ArrowRight' : was - week >= 4 ? 'ArrowLeft' : was < week ? 'ArrowUp' : 'ArrowDown')
          await expect.poll(now).not.toBe(was)
        }
      }
      const card = page.locator('#sheet')
      const back = card.locator('.shead .b')
      await expect.poll(now, { timeout: 60_000 }).toBeGreaterThan(4)
      sessions[0].town.crewShare = people / 100

      const hall = async () => {
        if (mode === '2d') await page.locator('.hall-link').click()
        else {
          for (let i = 0; i < 6 && !/hall|rules/i.test(await page.locator('#explore-action').innerText()); i += 1) await page.getByRole('button', { name: 'Next stop' }).click()
          await page.locator('#explore-action').click()
        }
        await expect(card.locator('h2')).toContainText('Town hall')
      }
      await hall()
      await card.locator('[data-v="leader"]').click()
      await card.getByRole('tab', { name: 'Builds' }).click()
      await card.getByRole('radiogroup', { name: 'Town hall hires people' }).getByRole('radio', { name: 'On' }).click()
      await card.getByRole('button', { name: 'Start this rule' }).click()
      await expect(card.locator('[data-rule=public_works] .ru-note.ru-open')).toHaveText(/^(Starts in|Since) week \d+$/)
      await shot('1-dated')
      await card.locator('.shead .x').click()
      await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Pause') // closing the card plays on
      await expect.poll(now, { timeout: 60_000 }).toBeGreaterThan(38)

      await hall()
      const week = await now()
      const list = async () => {
        await card.locator('[data-v="leader"]').click()
        await card.locator('.flip').click()
        await card.locator('button.rul').filter({ hasText: 'hires' }).first().click()
      }
      await list()
      const came = card.locator('.came')
      const link = came.locator('[data-back="hiring"]')
      const amounts = came.locator('.sums b')
      const dates = came.locator('.sums time')
      await expect(came.locator('strong')).toHaveText(people === 1 ? '1 person works there' : /^\d people work there$/)
      await expect(came.locator('.sums span')).toHaveText(['moved to the crew', 'paid in wages', 'still with the crew'])
      const start = Number((await dates.first().innerText()).match(/^year 1, week (\d+)$/)[1])
      await expect(dates).toHaveText([`year 1, week ${start}`, `weeks ${start} to ${week}`, `year 1, week ${week}`])
      const [moved, paid, left] = (await amounts.allInnerTexts()).map(dollars)
      expect(moved).toBe(16000)
      expect(Math.abs(moved - paid - left)).toBeLessThanOrEqual(1)
      // The headcount and all three amounts are there without scrolling, and nothing runs off the card.
      await expect(came).toBeInViewport({ ratio: 1 })
      expect(await card.evaluate((node) => node.scrollTop)).toBe(0)
      await expect.poll(() => card.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0) // once it has slid in
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44)
      // The count, the link and the week each keep to one line, however many people are drawn beside them.
      for (const [part, most] of [['strong', 40], ['u', 28], ['time', 28]]) {
        expect((await came.locator(`.team ${part}`).boundingBox()).height, part).toBeLessThanOrEqual(most)
      }
      // No word is broken in two, with this crew or with the largest one a town can have.
      const broken = () => came.evaluate((node) => {
        const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), found = []
        for (let text; (text = texts.nextNode());) for (const word of text.data.matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(text, word.index)
          range.setEnd(text, word.index + word[0].length)
          if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) found.push(word[0])
        }
        if (node.scrollWidth > node.clientWidth) found.push('wider than the card')
        return found
      })
      expect(await broken()).toEqual([])
      if (people > 1) {
        const count = came.locator('.team strong b')
        const few = await count.innerText()
        await count.evaluate((node) => { node.textContent = '1,000' })
        expect(await broken()).toEqual([])
        expect((await came.locator('.team strong').boundingBox()).height).toBeLessThanOrEqual(40)
        await shot('2-largest')
        await count.evaluate((node, was) => { node.textContent = was }, few)
      }
      const rights = await amounts.evaluateAll((all) => all.map((n) => Math.round(n.getBoundingClientRect().right)))
      expect(new Set(rights).size).toBe(1)
      await page.waitForTimeout(500)
      await shot('2-result')

      const words = await came.innerText()
      const who = await link.locator('u').innerText()
      const row = card.locator('.rules [data-hiring]')
      await expect(row.locator('xpath=..').locator('em')).toHaveText(people === 1 ? '1 person' : /^\d people$/)
      await row.scrollIntoViewIfNeeded()
      await shot('3-rules-now')
      await row.press('Enter')
      await expect(link).toBeFocused()
      await expect(came).toBeInViewport({ ratio: 1 })

      await link.press('Enter')
      if (people === 1) await expect(card.locator('h2')).toContainText(who)
      else await expect(card.locator('[data-v="staff"]')).toHaveAttribute('aria-selected', 'true')
      await expect(back).toBeFocused()
      await shot('4-opened')
      await page.keyboard.press('Escape')
      await expect(link).toBeFocused()
      expect(await came.innerText()).toBe(words)
      expect(await now()).toBe(week)

      // Back past the rule, where nothing of it is known, and forward again.
      await to(start - 1)
      await expect(came).toHaveText('')
      await expect(card).not.toContainText('$16,000')
      await shot('5-before')
      await to(start)
      await expect(dates.first()).toHaveText(`year 1, week ${start}`)
      await to(week)
      await expect.poll(() => came.innerText()).toBe(words)

      // The estimate leaves the transfer out and shows it with its own date for as long as it is among the weeks measured.
      await to(start + 2)
      await card.locator('[data-v="money"]').click()
      await expect(card.locator('.once')).toContainText('$16,000')
      await expect(card.locator('.once time')).toHaveText(`year 1, week ${start}`)
      await shot('6-money')
    } finally {
      for (const session of sessions) session.end()
    }
  })
}
