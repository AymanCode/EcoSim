import process from 'node:process'
import { expect, test } from '@playwright/test'
import { ExperimentRegister } from '../../scripts/island/made-up-rules.mjs'
import { Session } from '../../scripts/island/made-up-server.mjs'

const SAYS = 'This year is already worked out. The change can start next year.'
const SIZES = [[1366, 768], [1280, 640]]
const SHOTS = process.env.ISLAND_SHOTS

// A one-year town, its hall open some weeks before the end and all 52 weeks worked out on the server.
async function openAtYearEnd(page, mode, [width, height]) {
  const sent = []
  const said = []
  const connections = []
  const register = new ExperimentRegister()
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const session = new Session({
      text(data) {
        const type = data.match(/"type":"(\w+)"/)?.[1]
        if (/^(FINISHED|EXTENDED|CONFIG_APPLIED)$/.test(type)) said.push(JSON.parse(data))
        ws.send(data)
        return true
      },
    }, { speed: 12 }, register)
    connections.push(session)
    ws.onMessage((data) => {
      const message = JSON.parse(data)
      if (message.command === 'EXTEND' || message.command === 'CONFIG') sent.push(message.command)
      // Long enough to look at what the panel says while it waits.
      if (message.command === 'EXTEND') setTimeout(() => session.receive(data), 2500)
      else session.receive(data)
    })
    ws.onClose(() => session.end())
  })
  await page.setViewportSize({ width, height })
  // The year goes by in 2D: without a graphics card 3D takes minutes for it. The town moves to 3D as it is.
  await page.goto('/?mode=2d')
  await page.locator('.island:not(.waiting) #begin').click({ timeout: 60_000 })
  await page.getByRole('button', { name: '1 year', exact: true }).click()
  await page.locator('.st-dock .st-go').click()
  await expect(page).toHaveURL(/#live\d+x\d+$/, { timeout: 20_000 })
  const track = page.locator('.trk')
  const week = async () => Number(await track.getAttribute('aria-valuenow'))
  const next = page.getByRole('button', { name: 'Next stop', exact: true })
  const action = page.locator('#explore-action')
  await next.click()
  await next.click()
  await expect(action).toHaveAccessibleName('See rules')
  await expect.poll(() => said.some(({ type }) => type === 'FINISHED'), { timeout: 90_000, intervals: [50] }).toBe(true)
  await page.locator('#play[aria-label=Pause]').click()
  if (mode === '3d') {
    await page.getByRole('button', { name: '3D islands', exact: true }).click()
    await expect(page.locator('.island:not(.waiting):not(.rush) #explore')).toBeVisible({ timeout: 60_000 })
    await expect(action).toHaveAccessibleName('See rules')
  }
  await action.press('Enter')
  const panel = page.locator('#sheet.on .ru-panel')
  await expect(panel).toBeVisible()
  expect(await week()).toBeLessThan(52)
  return { sent, said, connections, track, week, action, panel, end: () => connections.forEach((session) => session.end()) }
}

const rule = (panel) => panel.locator('[data-rule=public_works]')
async function hire(panel) {
  await panel.getByRole('tab', { name: 'Builds' }).click()
  await rule(panel).locator('.ru-switch label').last().click()
}
// Everything in the footer can be read and pressed.
async function look(page, name) {
  await page.waitForTimeout(700)
  const { width } = page.viewportSize()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` })
  const wrong = await page.locator('.ru-foot').evaluate((foot) => {
    const bad = []
    if (foot.inert) return bad
    for (const part of foot.querySelectorAll('button, .ru-on span, .ru-wait b, .ru-changes b')) {
      const r = part.getBoundingClientRect()
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (!foot.contains(top) || r.bottom > innerHeight || r.right > innerWidth || part.scrollHeight > part.clientHeight + 2) bad.push(part.textContent || part.ariaLabel)
    }
    const row = foot.querySelector('.ru-changes')
    if (row.scrollWidth > row.clientWidth + 1) bad.push('the change is cut off')
    return bad
  })
  expect(wrong, `${name} at ${width}`).toEqual([])
}

for (const [mode, size] of ['3d', '2d'].flatMap((mode) => SIZES.map((size) => [mode, size]))) {
  test(`${mode} at ${size.join('x')}: a rule chosen after the year is worked out starts in the next one`, async ({ page }) => {
    const { sent, said, track, week, action, panel, end } = await openAtYearEnd(page, mode, size)
    try {
      await hire(panel)
      const sentence = panel.locator('.ru-said.ru-on')
      const add = panel.getByRole('button', { name: 'Add a year and apply', exact: true })
      await expect(sentence).toHaveText(SAYS)
      await expect(panel.getByRole('button', { name: /Start this rule|Try again/ })).toHaveCount(0)
      await look(page, `${mode}-1-chosen`)

      // The choice outlives the panel: another part of the hall, Escape, and later the other map. Undo ends it.
      const on = rule(panel).getByRole('radio', { name: 'On' })
      const reopen = async () => {
        await expect(page.locator('#sheet.on')).toHaveCount(0)
        await action.press('Enter')
        await panel.getByRole('tab', { name: 'Builds' }).click()
      }
      const still = async () => {
        await panel.getByRole('tab', { name: 'Builds' }).click()
        await expect(on).toBeChecked()
        await expect(sentence).toHaveText(SAYS)
        await expect(add).toBeVisible()
      }
      await page.locator('#sheet [data-v="money"]').click()
      await expect(panel).toHaveCount(0)
      await page.locator('#sheet [data-v="leader"]').click()
      await still()
      await page.keyboard.press('Escape')
      await reopen()
      await still()
      await panel.getByRole('button', { name: 'Undo' }).click()
      await page.keyboard.press('Escape')
      await reopen()
      await expect(on).not.toBeChecked()
      await expect(panel).not.toHaveClass(/ru-drafting/)
      await hire(panel)
      await still()

      // The draft stays while the town plays to its last week, and its rules open again there.
      await page.locator('#play').click()
      await expect(track).toHaveAttribute('aria-valuenow', '52', { timeout: 60_000 })
      await expect(page.getByRole('button', { name: 'Add a year', exact: true })).toBeVisible()
      await expect(sentence).toHaveText(SAYS)
      await expect(rule(panel).getByRole('radio', { name: 'On' })).toBeChecked()
      await look(page, `${mode}-2-at-the-end`)
      expect(sent).toEqual([])
      await page.locator('#sheet.on .shead .x').click()
      await expect(page.locator('#sheet.on')).toHaveCount(0)
      await page.getByRole('button', { name: mode === '3d' ? '2D map' : '3D islands', exact: true }).click()
      await expect(action).toHaveAccessibleName('See rules', { timeout: 60_000 })
      await reopen()
      await still()

      // From the press to the last frame the footer offers nothing else.
      await panel.evaluate((node) => {
        window.offered = []
        new MutationObserver(() => window.offered.push(node.querySelector('.ru-do').textContent)).observe(node, { childList: true, subtree: true, characterData: true })
      })
      await add.dblclick()
      await expect(panel.getByRole('status')).toHaveText('Starts soon')
      await expect(sentence).toHaveCount(0)
      await look(page, `${mode}-3-waiting`)
      expect(sent).toEqual(['EXTEND'])
      const note = rule(panel).locator('.ru-note.ru-open')
      await expect(note).toHaveText(/^(Starts in|Since) year 2, week \d+$/, { timeout: 15_000 })
      const { effectiveTick } = said.find(({ type }) => type === 'CONFIG_APPLIED')
      expect(effectiveTick).toBeGreaterThan(52)
      await expect(note).toHaveText(new RegExp(`year 2, week ${effectiveTick - 52}$`))
      await expect(panel).not.toHaveClass(/ru-drafting/)
      await look(page, `${mode}-4-dated`)
      expect((await page.evaluate(() => window.offered)).filter((words) => /Start this rule|Try again/.test(words))).toEqual([])
      expect(sent).toEqual(['EXTEND', 'CONFIG'])
      expect(await week()).toBeGreaterThanOrEqual(52)
    } finally {
      end()
    }
  })
}

test('the keyboard alone can add the year, with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { sent, panel, week, end } = await openAtYearEnd(page, '2d', SIZES[0])
  try {
    const inPanel = () => page.evaluate(() => Boolean(document.activeElement.closest('.ru-panel')))
    const before = await week()
    await panel.getByRole('tab', { name: 'Takes' }).focus()
    await page.keyboard.press('End')
    const on = rule(panel).getByRole('radio', { name: 'On' })
    for (let i = 0; i < 20 && !(await rule(panel).evaluate((node) => node.contains(document.activeElement))); i += 1) await page.keyboard.press('Tab')
    await page.keyboard.press('ArrowRight')
    await expect(on).toBeChecked()
    const add = panel.getByRole('button', { name: 'Add a year and apply', exact: true })
    for (let i = 0; i < 20 && !(await add.evaluate((node) => node === document.activeElement)); i += 1) await page.keyboard.press('Tab')
    await expect(add).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(panel.getByRole('status')).toHaveText('Starts soon')
    expect(await inPanel()).toBe(true)
    await expect(rule(panel).locator('.ru-note.ru-open')).toHaveText(/year 2, week \d+$/, { timeout: 15_000 })
    await expect(on).toBeFocused()
    expect(await week()).toBe(before) // the week on screen did not move
    expect(sent).toEqual(['EXTEND', 'CONFIG'])
  } finally {
    end()
  }
})
