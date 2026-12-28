import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'

const goal = 'Keep groceries affordable for renters while keeping independent shops open.'
const fakeCredential = 'mock-sensitive-credential-one'
const objective = 'What should it achieve?'
const ai = 'Test an AI mayor'
const townB = 'Government of Town B'

async function setup(page) {
  await page.goto('/?view=next&governments')
  await page.getByRole('button', { name: ai }).click()
  const editor = page.getByRole('dialog', { name: townB })
  await expect(editor.getByRole('heading', { name: 'Give it a goal' })).toBeVisible()
  return editor
}

async function connect(editor) {
  await editor.locator('summary').filter({ hasText: 'Model and API access' }).click()
  await editor.getByLabel('Provider and shared account').selectOption('groq')
  await editor.getByLabel('Model ID').fill('openai/gpt-oss-20b')
  await editor.getByLabel('Groq API key').fill(fakeCredential)
  await editor.getByRole('button', { name: 'Link shared key' }).click()
}

for (const length of [390, 320, 1280]) {
  test(`enters and returns to the island with keyboard at ${length}px`, async ({ page }) => {
    await page.setViewportSize({ width: length, height: 844 })
    await page.emulateMedia({ reducedMotion: length === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/?mode=2d')
    await page.locator('#begin').click()
    await page.getByRole('link', { name: /Compare governments, including AI/ }).click()
    const tile = page.getByRole('button', { name: ai })
    await tile.click()
    const editor = page.getByRole('dialog', { name: townB })
    await expect(editor.getByLabel(objective)).toBeVisible()
    expect(await editor.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true)
    for (let i = 0; i < 11; i++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => Boolean(document.activeElement.closest('dialog[open]')))).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(editor).toBeHidden()
    await expect(tile).toBeFocused()
    await page.getByRole('link', { name: /Island setup/ }).click()
    await expect(page.getByRole('dialog', { name: 'Start a town' })).toBeVisible()
  })
}

test('a versioned type survives reload and import, while a bad file leaves the library intact', async ({ page }) => {
  let editor = await setup(page)
  await editor.getByLabel(objective).fill(goal)
  await editor.getByLabel('Name this type').fill('Groceries first')
  await editor.getByRole('button', { name: 'Save type' }).click()
  await editor.getByRole('button', { name: 'Saved', exact: true }).click()
  await expect(editor.getByLabel('Type name')).toHaveValue('Groceries first')
  await page.reload()
  await page.getByRole('button', { name: ai }).click()
  editor = page.getByRole('dialog', { name: townB })
  await editor.getByRole('button', { name: 'Saved', exact: true }).click()
  await editor.getByLabel('Import a type').setInputFiles({
    name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1,"credential":"invalid"}'),
  })
  await expect(editor.getByRole('status')).toContainText('version 1')
  await expect(editor.getByLabel('Type name')).toHaveCount(1)
  const exporting = page.waitForEvent('download')
  await editor.getByRole('button', { name: 'Export' }).click()
  const download = await exporting
  const stream = await download.createReadStream()
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  const exported = Buffer.concat(chunks)
  expect(JSON.parse(exported.toString())).toEqual({ version: 1, name: 'Groceries first', profile: { objective: goal } })
  await editor.getByLabel('Import a type').setInputFiles({ name: 'good.json', mimeType: 'application/json', buffer: exported })
  await expect(editor.getByLabel('Type name')).toHaveCount(2)
  await editor.getByRole('button', { name: 'Use type' }).last().click()
  await expect(editor.getByLabel(objective)).toHaveValue(goal)
})

test('copies the goal without editing starting rules and plans a smaller four-town run', async ({ page }) => {
  const editor = await setup(page)
  await editor.getByLabel(objective).fill(goal)
  await connect(editor)
  await editor.getByRole('button', { name: 'Copy type' }).click()
  await editor.getByRole('button', { name: 'Compare', exact: true }).click()
  const listA = page.getByRole('listitem', { name: 'Town A', exact: true })
  const listB = page.getByRole('listitem', { name: 'Town B', exact: true })
  await expect(listA.getByText(goal)).toBeVisible()
  await expect(listB.getByText('A higher minimum wage.')).toBeVisible()
  for (const name of ['Town A', 'Town C', 'Town D']) {
    if (name !== 'Town A') await page.getByRole('button', { name: 'Add a town' }).click()
    const row = page.getByRole('listitem', { name, exact: true })
    await row.getByRole('button', { name: /AI government/ }).click()
    const dialog = page.getByRole('dialog', { name: `Government of ${name}` })
    await dialog.getByLabel(objective).fill(goal)
    await dialog.locator('summary').filter({ hasText: 'Model and API access' }).click()
    await dialog.getByLabel('Provider and shared account').selectOption('groq')
    await dialog.getByLabel('Model ID').fill('openai/gpt-oss-20b')
    await dialog.getByRole('button', { name: 'Compare', exact: true }).click()
    await expect(dialog).toBeHidden()
  }
  await expect(page.getByText('76 scheduled reviews')).toBeVisible()
  await expect(page.getByText('152 attempts', { exact: true })).toBeVisible()
  await page.getByLabel('Estimated calls left on Groq').fill('50')
  await expect(page.getByRole('button', { name: /Keep Town A and Town B.*38 reviews/ })).toBeVisible()
  await page.getByRole('button', { name: /Use 2 years.*28 reviews/ }).click()
  await expect(page.getByText('28 scheduled reviews')).toBeVisible()
  await expect(page.getByRole('button', { name: /Remove Town [CD]/ })).toHaveCount(2)
})

test('a mock protected run shows the stalled town, sends quota handoff, and opens its review', async ({ page }) => {
  let generation = 0
  const protectedSetups = []
  let handoff = false
  await page.routeWebSocket(/\/ws$/, ws => {
    const id = 'generation-' + ++generation
    const send = message => ws.send(JSON.stringify({ ...message, generation: id }))
    let hosted = false
    let publicSetup
    ws.onMessage(data => {
      const message = JSON.parse(data)
      if (message.generation !== id) return
      if (message.command === 'SETUP') {
        hosted = Boolean(message.government)
        publicSetup = message.government
        if (hosted) {
          protectedSetups.push({
            version: message.government_protocol, keyMatched: message.credential === fakeCredential,
            timing: message.config.payment_sequence, households: message.config.num_households, seed: message.config.seed,
          })
        }
        send({ type: 'SETUP_COMPLETE', government_protocol: 1, config: message.config, government: publicSetup })
      }
      if (message.command === 'START') {
        send({ tick: 15, metrics: {}, curated: {}, firms: [], horizonTick: 260 })
        if (hosted) {
          send({ type: 'GOVERNMENT_REVIEW', review: {
            week: 15, status: 'held', calls: 1, applied: {},
            report: { from_week: 1, to_week: 15, weeks: 15, groups: { renters: { members: 820, short_of_food: 45 } }, treasury: { spending: 412 } },
            decision: { changes: {}, reason: 'Check what happens next.', evidence: ['groups.renters.short_of_food'], expected: 'Observe food use.', risk: 'Families may go short.' },
          } })
          send({ type: 'GOVERNMENT_FOLLOWUP', week: 15, followup: {
            from_week: 16, to_week: 28, weeks: 13, groups: { renters: { members: 820, short_of_food: 42 } }, treasury: { spending: 513 },
          } })
          send({ type: 'GOVERNMENT_STATUS', week: 28, status: 'rate_wait', remaining_seconds: 45, calls: 2, attempts: 1 })
        }
      }
      if (message.command === 'GOVERNMENT_HANDOFF' && hosted) {
        handoff = message.week === 28
        send({ type: 'GOVERNMENT_REVIEW', review: { week: 28, status: 'handoff', calls: 2, applied: {} } })
      }
    })
    ws.send(JSON.stringify({ type: 'SESSION', government_protocol: 1, government_generation: id }))
  })
  const editor = await setup(page)
  await editor.getByLabel(objective).fill(goal)
  await connect(editor)
  await editor.getByRole('button', { name: 'Compare', exact: true }).click()
  // The page behind the modal stays inert until its last exit frame.
  await expect(editor).toBeHidden()
  const seed = page.getByRole('spinbutton', { name: 'Town number' })
  await seed.fill('42')
  await seed.blur()
  await expect(seed).toHaveValue('42')
  await page.getByRole('button', { name: 'Start the experiment' }).click()
  const activity = page.getByRole('region', { name: 'Government activity' })
  await expect(activity.getByLabel('Provider quota countdown')).toBeVisible()
  expect(protectedSetups).toEqual([{ version: 1, keyMatched: true, timing: 'income_first', households: 1000, seed: 42 }])
  await activity.getByRole('button', { name: 'Switch to fixed rules now' }).click()
  await expect(activity.getByText('Fixed since week 28.', { exact: false })).toBeVisible()
  expect(handoff).toBe(true)
  const reviewButton = activity.getByRole('button', { name: 'Inspect week 28 review' })
  await reviewButton.click()
  const report = page.getByRole('dialog', { name: 'Town B government review' })
  await report.getByLabel('Review week').selectOption('15')
  await expect(report.getByText('Check what happens next.', { exact: true })).toBeVisible()
  await expect(report.getByText('$412.00')).toBeVisible()
  await expect(report.getByText('$513.00')).toBeVisible()
  await expect(report.getByText('Weeks 16–28 · 13 weeks observed')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(report).toBeHidden()
  await expect(reviewButton).toBeFocused()
  expect(await page.evaluate(sentinel => JSON.stringify([localStorage, sessionStorage]).includes(sentinel), fakeCredential)).toBe(false)
})

test('saves a goal alone, makes a copy and keeps session exports when local storage is unavailable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 704 })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('unavailable') } })
  })
  const editor = await setup(page)
  await editor.getByLabel(objective).fill(goal)
  await editor.getByRole('button', { name: 'Save type' }).click()
  await expect(editor.getByRole('status')).toContainText('during this visit')
  await editor.getByRole('button', { name: 'Saved', exact: true }).click()
  const names = editor.getByLabel('Type name')
  await expect(names).toHaveValue(goal)
  await editor.getByRole('button', { name: 'Duplicate' }).click()
  await expect(names).toHaveCount(2)
  await names.last().fill('Renters first')
  await names.last().press('Enter')
  await expect(names.last()).toHaveValue('Renters first')
  await editor.getByRole('button', { name: 'Delete' }).first().click()
  await expect(names).toHaveValue('Renters first')
  await page.keyboard.press('Escape')
  await expect(editor).toBeHidden()
  await page.getByRole('button', { name: 'Edit AI government for Town B' }).click()
  await editor.getByRole('button', { name: 'Saved', exact: true }).click()
  await expect(names).toHaveValue('Renters first')
  const exporting = page.waitForEvent('download')
  await editor.getByRole('button', { name: 'Export' }).click()
  expect((await exporting).suggestedFilename()).toBe('Renters first.json')
  await editor.getByRole('button', { name: 'Use type' }).click()
  await expect(editor.getByLabel(objective)).toHaveValue(goal)
  await expect(editor.getByLabel(objective)).toBeInViewport()
})

test('keeps all starting rules independent of copied traits and prevents a prohibited start', async ({ page }) => {
  const editor = await setup(page)
  await editor.getByLabel(objective).fill(goal)
  const section = text => editor.locator('summary').filter({ hasText: text })
  await section('Beliefs and priorities').click()
  await editor.getByLabel('Core beliefs').fill('Let shopkeepers decide how much to make.')
  await editor.getByLabel(/Priorities/).fill('Rent before food\nAvoid debt')
  await section('Who comes first').click()
  await editor.getByLabel('Renters', { exact: true }).check()
  await section('Temperament').click()
  await editor.getByLabel('Patience').selectOption('patient')
  await editor.getByLabel('Risk tolerance').selectOption('bold')
  await section('Policy bans').click()
  await editor.getByLabel('Food price ceiling', { exact: true }).check()
  await connect(editor)
  await editor.getByLabel('Maximum quota wait (seconds)').fill('20')
  await editor.getByLabel(/Use the same model/).check()
  await editor.getByRole('button', { name: 'Copy type' }).click()
  await editor.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(editor).toBeHidden()
  await page.getByRole('button', { name: 'Edit AI government for Town A' }).click()
  const copy = page.getByRole('dialog', { name: 'Government of Town A' })
  await expect(copy.getByLabel(objective)).toHaveValue(goal)
  await copy.locator('summary').filter({ hasText: 'Who comes first' }).click()
  await copy.getByLabel('Renters', { exact: true }).uncheck()
  await copy.getByLabel('Landlords', { exact: true }).check()
  await expect(copy.getByLabel('Patience')).toHaveValue('patient')
  await expect(copy.getByLabel('Risk tolerance')).toHaveValue('bold')
  await expect(copy.getByLabel('Maximum quota wait (seconds)')).toHaveValue('20')
  await expect(copy.getByLabel(/Priorities/)).toHaveValue('Rent before food\nAvoid debt')
  await expect(copy.getByLabel('Core beliefs')).toHaveValue('Let shopkeepers decide how much to make.')
  await copy.getByRole('button', { name: 'Compare' }).click()
  await expect(copy).toBeHidden()
  const start = page.getByRole('button', { name: 'Start the experiment' })
  await expect(start).toBeEnabled()
  await page.getByRole('button', { name: 'Change rules for Town B' }).click()
  await page.getByText('All starting rules', { exact: true }).click()
  await expect(page.locator('.nx-gov-starting dt')).toHaveCount(23)
  await page.getByRole('button', { name: 'Set a ceiling' }).click()
  await page.getByLabel('Highest food price per unit ($)').fill('4.25')
  await page.getByRole('button', { name: 'Set up expansion' }).click()
  await page.getByLabel('Weekly production target (units)').fill('240')
  await page.getByLabel('Selling price per unit ($)').fill('3.80')
  await page.getByLabel('Weekly expansion allowance ($)').fill('400')
  await expect(start).toBeDisabled()
  await expect(page.getByText(/Town B .*Starting rules conflict.*Food price ceiling/)).toBeVisible()
  await page.getByRole('button', { name: 'Edit AI government for Town B' }).click()
  await expect(editor.getByLabel('Renters', { exact: true })).toBeChecked()
  await expect(editor.getByLabel('Landlords', { exact: true })).not.toBeChecked()
  await section('Policy bans').click()
  await editor.getByLabel('Food price ceiling', { exact: true }).uncheck()
  await editor.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(editor).toBeHidden()
  await expect(start).toBeEnabled()
  await expect(page.getByLabel('Highest food price per unit ($)')).toHaveValue('4.25')
  await expect(page.getByLabel('Weekly production target (units)')).toHaveValue('240')
  await page.getByRole('button', { name: 'Use fixed rules for Town B' }).click()
  await expect(page.getByLabel('Weekly expansion allowance ($)')).toHaveValue('400')
  await page.getByRole('button', { name: 'Lift the ceiling' }).click()
  await page.getByRole('button', { name: 'Repeal expansion' }).click()
  await expect(start).toBeEnabled()
})


for (const width of [390, 1280, 320]) {
  test(`keeps the editor modal through its last frame and restores the town button at ${width}px`, async ({ page }) => {
    const reduced = width === 320
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
    await page.goto('/?view=next&governments')
    const open = page.getByRole('button', { name: 'Choose AI government for Town A' })
    await open.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await open.evaluate(button => button.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await open.focus()
    await page.evaluate(() => {
      const trace = { frames: [], animations: [] }
      window.transitionTrace = trace
      const selector = '.nx-gov-dialog'
      document.addEventListener('animationstart', event => {
        if (event.target.matches(selector)) trace.animations.push(event.animationName)
      })
      let wasOpen = false
      let after = 0
      function frame() {
        const dialog = document.querySelector(selector + '[open]')
        const control = document.querySelector('[aria-label="Edit AI government for Town A"]')
        if (dialog) {
          wasOpen = true
          const { x, y, width, height } = control.getBoundingClientRect()
          const target = document.elementFromPoint(x + width / 2, y + height / 2)
          trace.frames.push({
            open: true, closing: dialog.classList.contains('is-leaving'),
            inert: dialog.firstElementChild.inert,
            shielded: target === dialog || dialog.contains(target),
            opacity: Number(getComputedStyle(dialog).opacity),
            content: Boolean(dialog.querySelector('textarea') && dialog.querySelector('nav')),
          })
        } else if (wasOpen) {
          const rect = control.getBoundingClientRect()
          trace.frames.push({ open: false, focused: control === document.activeElement, x: rect.x, y: rect.y })
          after++
        }
        if (after < 5) requestAnimationFrame(frame)
        else trace.done = true
      }
      requestAnimationFrame(frame)
    })
    await page.keyboard.press('Enter')
    const editor = page.getByRole('dialog', { name: 'Government of Town A' })
    await expect(editor).toBeVisible()
    await expect(editor.getByRole('button', { name: /Setup/ })).toBeFocused()
    await page.waitForFunction(() => window.transitionTrace.frames.some(frame => frame.opacity === 1))
    await page.keyboard.press('Escape')
    await expect(editor).toBeHidden()
    await page.waitForFunction(() => window.transitionTrace.done)
    const trace = await page.evaluate(() => window.transitionTrace)
    const shown = trace.frames.filter(frame => frame.open)
    expect(shown.every(frame => frame.shielded && frame.content)).toBe(true)
    expect(shown.filter(frame => frame.closing).every(frame => frame.inert)).toBe(true)
    if (reduced) {
      expect(trace.animations).toEqual([])
      expect(shown.every(frame => frame.opacity === 1)).toBe(true)
    } else {
      expect(trace.animations).toContain('nx-gov-in')
      expect(trace.animations).toContain('nx-gov-out')
      expect(shown.some(frame => frame.closing)).toBe(true)
    }
    const restored = trace.frames.slice(-5)
    expect(restored.every(frame => !frame.open && frame.focused)).toBe(true)
    expect(restored.every(frame => frame.x === restored[0].x && frame.y === restored[0].y)).toBe(true)
    await expect(page.getByRole('button', { name: 'Edit AI government for Town A' })).toBeFocused()
  })
}
