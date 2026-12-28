import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

const objective = 'Keep groceries affordable for renters, even if it costs the town money.'
const sharedObjective = 'Make food easier to afford for the group I favor.'
const plans = {
  groq: { model: 'openai/gpt-oss-20b', width: 390, outcomes: [[15, 'enacted', 2], [28, 'handoff', 3]] },
  anthropic: { model: 'claude-haiku-5-5', width: 1366, outcomes: [[15, 'held', 1], [28, 'held', 2], [41, 'held', 3]] },
  openai: { model: 'gpt-4o-mini', width: 320, outcomes: [[15, 'missed', 2], [28, 'held', 3], [41, 'held', 4]] },
  openrouter: { model: 'openai/gpt-oss-20b:free', width: 1280, outcomes: [[15, 'handoff', 1]] },
}
const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })

// Observe the real sockets without intercepting them. Never retain the setup envelope.
function observe(page, credential, captureMetrics = false) {
  const towns = {}
  const problems = []
  page.on('pageerror', () => problems.push('browser error'))
  page.on('console', event => {
    if (event.text().includes(credential)) problems.push('credential in console')
  })
  page.on('websocket', socket => {
    if (!socket.url().endsWith('/ws')) return
    const town = { tick: 0, reviews: [], periods: [], statuses: [] }
    if (captureMetrics) town.metrics = []
    socket.on('framesent', ({ payload }) => {
      const message = JSON.parse(payload)
      if (message.command !== 'SETUP') return
      const { config, government, government_protocol: protocol } = message
      towns[config.arm_label] = town
      town.config = config
      town.government = government
      town.protected = protocol === 1 && Boolean(message.generation)
      town.correctAccess = government ? message.credential === credential : !Object.hasOwn(message, 'credential')
    })
    socket.on('framereceived', ({ payload }) => {
      if (String(payload).includes(credential)) problems.push('credential returned')
      const message = JSON.parse(payload)
      if (message.error) problems.push('server error')
      if (message.tick != null) town.tick = message.tick
      if (captureMetrics && message.metrics && message.tick > 0) {
        // Check elapsed time separately. A second town changes the server's workload.
        const { tickComputeMs, ...economy } = message.metrics
        if (!Number.isFinite(tickComputeMs) || tickComputeMs < 0) problems.push('invalid tick time')
        town.metrics.push([message.tick, economy])
      }
      if (message.type === 'GOVERNMENT_PERIOD') town.periods.push(message.period)
      if (message.type === 'GOVERNMENT_STATUS') town.statuses.push([message.week, message.status])
      if (message.type === 'GOVERNMENT_REVIEW') town.reviews.push(message.review)
      if (message.type === 'GOVERNMENT_STATUS' || message.type === 'GOVERNMENT_REVIEW') {
        if ((message.review?.week ?? message.week) !== town.tick) problems.push('advanced during review')
      }
    })
  })
  return { towns, problems }
}

async function configure(page, provider, model, credential, paired = false) {
  await page.goto('/?view=next&governments')
  await button(page, 'Test an AI mayor').click()
  const editor = page.getByRole('dialog', { name: 'Government of Town B' })
  await editor.getByLabel('What should it achieve?').fill(paired ? sharedObjective : objective)
  await editor.locator('summary').filter({ hasText: 'Who comes first' }).click()
  await editor.getByLabel('Renters', { exact: true }).check()
  await editor.locator('summary').filter({ hasText: 'Model and API access' }).click()
  await editor.getByLabel('Provider and shared account').selectOption(provider)
  await editor.getByLabel('Model ID').fill(model)
  await editor.getByLabel(/API key/).fill(credential)
  await button(editor, 'Link shared key').click()
  await expect(editor.getByLabel(/API key/)).toHaveValue('')
  if (paired) {
    await button(editor, 'Save type').click()
    await editor.getByLabel(/Use the same model/).check()
    await button(editor, 'Copy type').click()
  }
  await button(editor, 'Compare').click()
  await expect(editor).toBeHidden()
  if (paired) {
    await button(page, 'Edit AI government for Town A').click()
    const copy = page.getByRole('dialog', { name: 'Government of Town A' })
    await copy.locator('summary').filter({ hasText: 'Who comes first' }).click()
    await copy.getByLabel('Renters', { exact: true }).uncheck()
    await copy.getByLabel('Landlords', { exact: true }).check()
    await button(copy, 'Compare').click()
    await expect(copy).toBeHidden()
  }
  await button(page, /Give Town B Town A.s starting rules/).click()
  await chooseWorld(page)
  await expect(page.getByText(paired ? '6 scheduled reviews' : '3 scheduled reviews', { exact: true })).toBeVisible()
  await button(page, 'Start the experiment').click()
}

async function chooseWorld(page) {
  const seed = page.getByRole('spinbutton', { name: 'Town number' })
  await seed.fill('42')
  await seed.blur()
  await page.getByRole('slider', { name: 'Households per town' }).press('Home')
  await button(page, '1 year').click()
}

test('reading Town hall in Free play leaves every week equal to a fixed town', async ({ page }) => {
  const { towns, problems } = observe(page, randomUUID(), true)
  await page.goto('/?view=next&governments')
  await button(page, 'Compare policies').click()
  await button(page, 'Build my own').click()
  await chooseWorld(page)
  await button(page, 'Start the experiment').click()
  await expect(button(page, 'Add a year')).toBeVisible({ timeout: 65_000 })
  const fixed = towns['Town A']
  expect(fixed.protected).toBe(true)
  expect(fixed.metrics.map(([week]) => week)).toEqual(Array.from({ length: 52 }, (_, i) => i + 1))
  expect(towns['Town B'].reviews).toEqual([])
  expect(towns['Town B'].statuses).toEqual([])

  await page.goto('/?view=next&governments')
  await button(page, 'Build my own').click()
  await chooseWorld(page)
  await button(page, 'Free play').click()
  await expect(page.getByText('Town #42', { exact: true })).toBeVisible()
  await button(page, 'Start the run').click()
  const hall = page.getByRole('complementary', { name: 'Town hall' })
  await expect(button(hall, 'Change from next week')).toBeDisabled()
  await button(hall, 'Close the town hall').click()
  await expect(button(page, 'Town hall')).toBeFocused()
  await expect(button(page, 'Add a year')).toBeVisible({ timeout: 65_000 })
  const manual = towns['Town A']
  expect(manual.protected).toBe(false)
  for (const town of [fixed, manual]) {
    expect(town.correctAccess).toBe(true)
    expect(town.government).toBeUndefined()
    expect(town.config).toMatchObject({
      initial_policy: {}, seed: 42, num_households: 100, horizon_ticks: 52,
      payment_sequence: 'income_first', enable_llm_government: false,
    })
    expect(town.statuses).toEqual([])
    expect(town.reviews).toEqual([])
  }
  expect(manual.metrics).toEqual(fixed.metrics)
  expect(problems).toEqual([])
})

test('isolates two beneficiaries, the saved type and the Town hall review history', async ({ page, context }) => {
  const credential = 'test-credential-' + randomUUID()
  const { towns, problems } = observe(page, credential)
  await configure(page, 'anthropic', plans.anthropic.model, credential, true)
  const activity = page.getByRole('region', { name: 'Government activity' })
  await expect(activity.getByText(/Waiting for the model/).first()).toBeVisible({ timeout: 30_000 })
  await button(page, 'Pause').click()
  await expect(button(page, 'Resume')).toBeVisible()

  // Change the persisted copy from the same origin while both runs are paused.
  const library = await context.newPage()
  await library.goto('/?view=next&governments')
  await button(library, 'Test an AI mayor').click()
  const editor = library.getByRole('dialog', { name: 'Government of Town B' })
  await button(editor, 'Saved').click()
  const name = editor.getByLabel('Type name')
  await expect(name).toHaveValue(sharedObjective)
  await name.fill('Another cabinet')
  await name.press('Enter')
  await expect(name).toHaveValue('Another cabinet')
  await button(editor, 'Delete').click()
  await expect(name).toHaveCount(0)
  await library.close()
  await page.bringToFront()
  await button(page, 'Resume').click()
  await expect(page.getByRole('region', { name: 'Government comparison' })).toBeVisible({ timeout: 65_000 })
  const a = towns['Town A']
  const b = towns['Town B']
  expect(a.config.initial_policy).toEqual(b.config.initial_policy)
  expect(a.periods[0]).toEqual(b.periods[0])
  for (const [town, group, first] of [[a, 'landlords', 'held'], [b, 'renters', 'enacted']]) {
    expect(town.protected && town.correctAccess).toBe(true)
    expect(town.tick).toBe(52)
    expect(town.reviews.map(r => [r.week, r.status, r.calls])).toEqual([
      [15, first, 1], [28, 'held', 2], [41, 'held', 3],
    ])
    for (const review of town.reviews) {
      expect(review.report.government).toMatchObject({ objective: sharedObjective, favor: [group] })
    }
  }
  expect(a.reviews[1].report.policy.food_price_ceiling).not.toBe(2)
  expect(b.reviews[1].report.policy.food_price_ceiling).toBe(2)
  expect(b.periods[1].food.highest_price).toBeLessThanOrEqual(2)
  const toggle = button(page, 'Town hall')
  await toggle.click()
  const hall = page.getByRole('complementary', { name: 'Town hall' })
  const townB = button(hall, 'Town B')
  await townB.click()
  await hall.getByText('All reviews (3)', { exact: true }).click()
  const first = button(hall, 'Week 15 · Policy changes enacted')
  await first.click()
  const receipt = page.getByRole('dialog', { name: 'Town B government review' })
  await expect(receipt.getByLabel('Review week')).toHaveValue('15')
  await expect(receipt.getByText('Weeks 16–28 · 13 weeks observed')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(first).toBeFocused()
  await expect(townB).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(hall).toBeHidden()
  await expect(toggle).toBeFocused()
  expect(problems).toEqual([])
})

for (const [provider, { width, model, outcomes }] of Object.entries(plans)) {
  test.describe(provider, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: width < 600, isMobile: width < 600 })

    test('runs two matched towns through the API with an offline provider', async ({ page }) => {
      const credential = 'test-credential-' + randomUUID()
      const { towns, problems } = observe(page, credential)
      await configure(page, provider, model, credential)
      const activity = page.getByRole('region', { name: 'Government activity' })
      await expect(activity.getByText(/Waiting for the model/)).toBeVisible({ timeout: 30_000 })
      const fixed = towns['Town A']
      const hosted = towns['Town B']
      for (const town of [fixed, hosted]) {
        expect(town.protected && town.correctAccess).toBe(true)
        expect(town.config).toMatchObject({
          seed: 42, num_households: 100, horizon_ticks: 52, payment_sequence: 'income_first',
          enable_llm_government: false, arm_count: 2,
        })
      }
      expect(hosted.tick).toBe(15)
      expect(hosted.config.initial_policy).toEqual(fixed.config.initial_policy)
      expect(hosted.government).toEqual({ provider, model, wait_seconds: 60, profile: { objective, favor: ['renters'] } })
      expect(fixed.government).toBeUndefined()
      if (provider === 'groq') {
        const clock = activity.getByLabel('Provider quota countdown')
        await expect(clock).toHaveText(/\d+s remaining/, { timeout: 30_000 })
        const first = parseInt(await clock.innerText())
        await expect.poll(async () => parseInt(await clock.innerText())).toBeLessThan(first)
        expect(hosted.tick).toBe(28)
        await button(activity, 'Switch to fixed rules now').click()
        await expect(activity.getByText(/Fixed since week 28/)).toBeVisible()
      }
      const results = page.getByRole('region', { name: 'Government comparison' })
      await expect(results).toBeVisible({ timeout: 65_000 })
      expect(fixed.reviews).toEqual([])
      expect(hosted.reviews.map(item => [item.week, item.status, item.calls])).toEqual(outcomes)
      for (const town of [fixed, hosted]) {
        expect(town.tick).toBe(52)
        expect(town.periods.map(p => [p.from_week, p.to_week])).toEqual([[1, 15], [16, 28], [29, 41], [42, 52]])
      }
      expect(hosted.periods[0]).toEqual(fixed.periods[0])
      const first = hosted.reviews[0]
      expect(first.report.government.objective).toEqual(objective)
      if (provider === 'groq') {
        expect(first.effective_week).toBe(16)
        expect(first.applied).toEqual({ food_price_ceiling: 2, wage_tax_rate: 0.19, profit_tax_rate: 0.24 })
        expect(first.rejections).toHaveLength(1)
        expect(hosted.statuses).toContainEqual([15, 'retrying'])
        expect(hosted.reviews[1].report.policy).toMatchObject(first.applied)
        for (const period of hosted.periods.slice(1)) expect(period.food.highest_price).toBeLessThanOrEqual(2)
      } else {
        expect(hosted.periods).toEqual(fixed.periods)
        if (provider === 'openai') {
          expect(first.rejections).toHaveLength(2)
          await expect(results.getByText('1 missed review')).toBeVisible()
        }
        if (provider === 'openrouter') expect(hosted.statuses).not.toContainEqual([15, 'rate_wait'])
      }
      await results.getByLabel('Inspect a group').selectOption('renters')
      await results.getByLabel('Aligned period').selectOption('16')
      await expect(results.getByRole('table', { name: 'Town and group outcomes' })).toBeVisible()
      const inspect = provider === 'groq' ? button(results, 'Inspect Town B decision') : button(activity, /Inspect week/)
      await inspect.click()
      const receipt = page.getByRole('dialog', { name: 'Town B government review' })
      await receipt.getByLabel('Review week').selectOption('15')
      await expect(receipt.getByText('Weeks 16–28 · 13 weeks observed')).toBeVisible()
      await receipt.getByText('Full report and public answer', { exact: true }).click()
      const sent = receipt.getByRole('heading', { name: 'Report sent to the provider' }).locator('+ pre')
      expect(JSON.parse(await sent.innerText())).toEqual(first.request_report ?? first.report)
      if (provider === 'groq') {
        await expect(receipt.getByText('Changes applied from week 16')).toBeVisible()
        await expect(receipt.getByText('Forecast with the proposed changes')).toBeVisible()
        await expect(receipt.getByText(first.correction, { exact: true })).toBeVisible()
      }
      await expect(receipt).not.toContainText('[object Object]')
      expect(await receipt.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
      await page.keyboard.press('Escape')
      await expect(receipt).toBeHidden()
      await expect(inspect).toBeFocused()
      await expect(results.getByLabel('Aligned period')).toHaveValue('16')
      await expect(results.getByLabel('Inspect a group')).toHaveValue('renters')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
      expect(await page.evaluate(key => JSON.stringify([localStorage, sessionStorage]).includes(key), credential)).toBe(false)
      expect(problems).toEqual([])
    })
  })
}
