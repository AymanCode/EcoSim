import { expect, test } from '@playwright/test'

// Stop at SETUP. The page writes its own plan, but even a maximum-size
// comparison never reaches a simulator.
async function openSetup(page) {
  const setups = []
  let sockets = 0
  await page.routeWebSocket(/\/ws$/, (ws) => {
    ws.onMessage((data) => {
      const message = JSON.parse(data)
      if (message.command === 'SETUP') setups.push(message.config)
    })
    ws.send(JSON.stringify({ type: 'SESSION', sessionId: String(++sockets) }))
  })
  await page.goto('/?mode=2d')
  await page.locator('#begin').click()
  const dialog = page.getByRole('dialog', { name: 'Start a town' })
  const exact = dialog.getByRole('textbox', { name: 'Exact households' })
  const slider = dialog.getByRole('slider', { name: 'Households' })
  const start = dialog.locator('.st-dock > .st-go')
  const compare = dialog.getByRole('button', { name: 'Add a second town to compare' })
  for (const control of [exact, slider, start, compare]) await expect(control).toBeInViewport()
  return { dialog, exact, slider, start, compare, setups, sockets: () => sockets }
}

test('a laptop can set a precise count and a custom policy before connecting', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  const { dialog, exact, slider, start, setups, sockets } = await openSetup(page)
  const custom = dialog.getByRole('button', { name: 'Custom policy', exact: true })
  await expect(custom).toBeInViewport()
  await expect(exact).toHaveValue('1000')
  await expect(slider).toHaveAttribute('step', '1')
  await slider.press('Home')
  for (const n of [0, 1, 2]) {
    await expect(exact).toHaveValue(String(n))
    await expect(start).toBeDisabled()
    await exact.press('Enter')
    await expect(start).toBeDisabled()
    await slider.press('ArrowRight')
  }
  await expect(exact).toHaveValue('3')
  await expect(start).toBeEnabled()
  await exact.fill('1379')
  await exact.blur()
  await expect(slider).toHaveValue('1379')
  await custom.click()
  await dialog.getByRole('tab', { name: /Limits/ }).click()
  await dialog.locator('[data-rule=minimum_wage_policy] input').press('End')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(exact).toHaveValue('1379')
  expect(sockets()).toBe(0)
  await start.click()
  await expect.poll(() => setups.length).toBe(1)
  expect(setups[0]).toMatchObject({
    num_households: 1379, arm_count: 1, payment_sequence: 'income_first',
    initial_policy: { minimum_wage_policy: 'high' },
  })
})

test('comparison shows the new limit and sends the same chosen count to both towns', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { dialog, exact, slider, start, compare, setups } = await openSetup(page)
  await slider.press('End')
  await expect(exact).toHaveValue('10000')
  await compare.click()
  await expect(slider).toHaveAttribute('max', '5000')
  await expect(exact).toHaveValue('5000')
  await dialog.getByRole('button', { name: /^Remove / }).last().click()
  await expect(exact).toHaveValue('10000')
  await exact.fill('1379')
  await compare.click()
  await expect(slider).toHaveValue('1379')
  await start.click()
  await expect.poll(() => setups.length).toBe(2)
  for (const setup of setups) {
    expect(setup).toMatchObject({
      num_households: 1379, seed: setups[0].seed, arm_count: 2, payment_sequence: 'income_first',
    })
  }
  expect(setups[0].initial_policy).not.toEqual(setups[1].initial_policy)
})
