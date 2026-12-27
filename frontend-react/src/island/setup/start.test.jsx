import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_POLICY, LEVER_OPTIONS } from '../../next/catalog.js'
import { setupConfigs } from '../../next/live/plan.js'
import { policyProblems } from '../../next/policyRules.js'
import StartButton from './StartButton.jsx'
import StartTown from './StartTown.jsx'
import { ART_SIZES, nearestArt } from './art.js'
import { IDEAS, NAMES, NAME_MAX, initSetup, pickName, planOf, policyOf, ruleOf, sameRules, setupReducer, tagOf, troubleOf } from './town.js'

const fixed = () => 0
const run = (...actions) => actions.reduce(setupReducer, initSetup(fixed))
const allowed = (lever, value) => {
  const options = LEVER_OPTIONS[lever]
  return Array.isArray(options) ? options.includes(value) : value >= options.min && value <= options.max
}

describe('the plan', () => {
  test('a town nobody changed runs on the usual rules', () => {
    const plan = planOf(run())
    expect(plan).toMatchObject({ mode: 'play', questionId: null, households: 1000, years: 5, seed: 1 })
    expect(plan.towns).toEqual([{ label: 'Town A', color: expect.any(String), policy: DEFAULT_POLICY, name: NAMES[0], rule: 'The usual rules' }])
    expect(setupConfigs(plan, { experimentId: 'e', owner: 'o' })[0]).toMatchObject({ num_households: 1000, horizon_ticks: 260, initial_policy: {}, arm_count: 1, payment_sequence: 'income_first' })
  })

  test.each(IDEAS.map(idea => [idea.id]))('the server accepts every value of "%s"', id => {
    const policy = policyOf(id)
    expect(policyProblems(policy)).toEqual({})
    for (const [lever, value] of Object.entries(policy)) expect(allowed(lever, value), `${lever} ${value}`).toBe(true)
  })

  test('only what differs from the usual rules is sent', () => {
    const plan = planOf(run({ type: 'idea', id: 'wage' }))
    expect(setupConfigs(plan, {})[0].initial_policy).toEqual({ minimum_wage_policy: 'high' })
    expect(plan.towns[0].rule).toBe('High minimum wage')
  })

  test('two towns share people, years and seed, and differ in one thing', () => {
    const plan = planOf(run({ type: 'add', random: fixed }))
    expect(plan.mode).toBe('compare')
    expect(plan.towns.map(town => town.label)).toEqual(['Town A', 'Town B'])
    expect(plan.towns[0].policy).toEqual(DEFAULT_POLICY)
    expect(plan.towns[1].policy).toEqual({ ...DEFAULT_POLICY, minimum_wage_policy: 'high' })
    expect(new Set(plan.towns.map(town => town.name)).size).toBe(2)
  })

  test('a second town keeps the usual rules when the first has its own idea', () => {
    expect(run({ type: 'idea', id: 'notax' }, { type: 'add', random: fixed }).towns.map(town => town.idea)).toEqual(['notax', 'usual'])
  })

  test('stops at two towns', () => {
    const two = run({ type: 'add', random: fixed })
    expect(setupReducer(two, { type: 'add', random: fixed })).toBe(two)
  })

  test('the biggest size is what the server holds for one town or two', () => {
    expect(ART_SIZES).toEqual([100, 250, 1000, 2500, 5000, 10000])
    const city = run({ type: 'households', value: 10000 }, { type: 'add', random: fixed })
    expect(city.households).toBe(5000)
    expect(setupReducer(city, { type: 'remove', index: 1 }).households).toBe(10000)
  })

  test.each([[3, 100], [100, 100], [174, 100], [176, 250], [250, 250], [624, 250], [626, 1000], [1379, 1000], [2331, 2500], [4999, 5000], [5000, 5000], [5001, 5000], [9999, 10000]])(
    'only the artwork rounds %i households to %i', (value, art) => {
      const single = run({ type: 'households', value })
      expect(nearestArt(value)).toBe(art)
      expect(planOf(single).households).toBe(value)
      const pair = setupReducer(single, { type: 'add', random: fixed })
      const configs = setupConfigs(planOf(pair), {})
      expect(configs.map(c => c.num_households)).toEqual([Math.min(5000, value), Math.min(5000, value)])
      expect(setupReducer(pair, { type: 'remove', index: 1 }).households).toBe(value)
    })

  test('every picture states its own scale, and a bigger town is never drawn smaller', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/island/setup/start.css'), 'utf8')
    const scales = ART_SIZES.map(size => Number(css.match(new RegExp(`\\.st-isle\\[data-size="${size}"\\] \\{ --scale: ([\\d.]+);`))?.[1]))
    expect(scales.every(scale => scale > 0 && scale <= 1)).toBe(true)
    expect(scales).toEqual([...scales].sort((a, b) => a - b))
    // the town hall is drawn smaller in a bigger town, so the mast comes down to meet its dome
    const feet = ART_SIZES.map(size => Number(css.match(new RegExp(`\\.st-isle\\[data-size="${size}"\\] \\{[^}]*--foot: ([\\d.]+)%;`))?.[1]))
    expect(feet.every(foot => foot >= 6 && foot <= 9)).toBe(true)
    expect(feet).toEqual([...feet].sort((a, b) => b - a))
  })

  test('an invalid count cannot make a start plan', () => {
    for (const value of [0, 1, 2, '', '1e3', -1, 3.5, 10001]) expect(planOf(run({ type: 'households', value }))).toBeNull()
    expect(planOf(run({ type: 'add' }, { type: 'households', value: 5001 }))).toBeNull()
  })

  test('removing the first town keeps the second as it was', () => {
    const two = run({ type: 'add', random: fixed })
    expect(setupReducer(two, { type: 'remove', index: 0 })).toMatchObject({ towns: [two.towns[1]], on: 0 })
  })

  test('only offered lengths are taken', () => {
    expect(run({ type: 'years', value: 10 }).years).toBe(10)
    expect(run({ type: 'years', value: 7 }).years).toBe(5)
  })

  test('names are trimmed, never empty and never shared', () => {
    const plan = planOf(run({ type: 'add', random: fixed }, { type: 'name', index: 0, name: '  Oak  ' }, { type: 'name', index: 1, name: 'Oak' }), fixed)
    expect(plan.towns[0].name).toBe('Oak')
    expect(plan.towns[1].name).toBe(NAMES[0])
    expect(planOf(run({ type: 'name', index: 0, name: '   ' }), fixed).towns[0].name).toBe(NAMES[0])
    expect(NAMES.every(name => name.length <= NAME_MAX)).toBe(true)
    expect(pickName([NAMES[0]], fixed)).toBe(NAMES[1])
  })
})

describe('rules picked by hand', () => {
  test('start from the idea on screen and get their own words', () => {
    const own = run({ type: 'idea', id: 'wage' }, { type: 'idea', id: 'own' }, { type: 'policy', patch: { public_works: 'on' } })
    expect(own.towns[0]).toMatchObject({ idea: 'own', policy: { minimum_wage_policy: 'high', public_works: 'on' } })
    expect(ruleOf(own.towns[0])).toBe('Minimum wage, town hall hires people')
    expect(tagOf(own.towns[0])).toBe('2 new rules')
  })

  test('say so when nothing was changed', () => {
    const [town] = run({ type: 'idea', id: 'own' }).towns
    expect(ruleOf(town)).toBe('The usual rules')
    expect(tagOf(town)).toBe('')
  })

  test('two towns with the same rules are noticed', () => {
    const two = run({ type: 'add', random: fixed })
    expect(sameRules(two.towns)).toBe(false)
    expect(sameRules(setupReducer(two, { type: 'idea', id: 'usual' }).towns)).toBe(true)
    expect(sameRules(run().towns)).toBe(false)
  })
})

test('every problem says what happened and what to do, in the words of the run too', () => {
  for (const status of ['unreachable', 'full', 'lost', 'dropped', 'crashed', 'setup', 'failed']) expect(troubleOf(status)).toEqual({ title: expect.any(String), fix: expect.any(String) })
  expect(troubleOf(null)).toBeNull()
  expect(troubleOf('connecting')).toBeNull()
})

describe('the screen', () => {
  const press = name => fireEvent.click(screen.getByRole('button', { name }))
  const exact = () => screen.getByRole('textbox', { name: 'Exact households' })
  const slider = () => screen.getByRole('slider', { name: 'Households' })
  const edit = (field, value) => fireEvent.change(field, { target: { value: String(value) } })
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('hands over the plan that was picked', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    press('No taxes')
    edit(slider(), 2500)
    press('10 years')
    fireEvent.change(screen.getByLabelText('Name of town 1'), { target: { value: 'Oak' } })
    press('Start Oak')
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ households: 2500, years: 10, towns: [expect.objectContaining({ name: 'Oak', rule: 'No taxes' })] }))
  })

  test('two towns take their rules one at a time', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    press(/second town/)
    press('Town hall jobs')
    press(/^Set the rules of Brightwater/)
    press('Big safety net')
    press('Start both towns')
    expect(onStart.mock.calls[0][0].towns.map(town => town.rule)).toEqual(['Big safety net', 'Town hall hires people'])
  })

  test('one seed and length reach both setups, including a seed of zero', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    press('Seed')
    const field = screen.getByLabelText('Seed', { selector: 'input' })
    expect(field.value).toBe('1')
    press('Another seed')
    expect(field.value).not.toBe('1')
    fireEvent.change(field, { target: { value: '0' } })
    fireEvent.blur(field)
    press(/second town/)
    expect(screen.getByLabelText('Shared seed').value).toBe('0')
    press('Households')
    edit(exact(), 100)
    press('Years')
    press('2 years')
    press('Start both towns')
    const configs = setupConfigs(onStart.mock.calls[0][0], {})
    expect(configs).toHaveLength(2)
    for (const config of configs) {
      expect(config).toMatchObject({ num_households: 100, seed: 0, horizon_ticks: 104, payment_sequence: 'income_first', enable_llm_government: false })
    }
  })

  test('the slider and exact edit share every integer down to zero, but a town needs three', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    expect(slider()).toMatchObject({ min: '0', max: '10000', step: '1', value: '1000' })
    expect(exact().inputMode).toBe('numeric')
    for (const value of ['0', '1', '2']) {
      edit(slider(), value)
      expect(exact().value).toBe(value)
      expect(screen.getByText(/at least 3 households/)).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Start Brightwater' }).disabled).toBe(true)
      fireEvent.keyDown(exact(), { key: 'Enter' })
      press('Start Brightwater')
    }
    for (const value of ['', '-1', '3.5', '1e3', '10001']) {
      edit(exact(), value)
      fireEvent.blur(exact())
      expect(exact().value).toBe(value)
      expect(exact().getAttribute('aria-invalid')).toBe('true')
      press('Start Brightwater')
    }
    expect(onStart).not.toHaveBeenCalled()
    edit(exact(), 3)
    expect(slider().value).toBe('3')
    press('Start Brightwater')
    expect(onStart.mock.calls[0][0].households).toBe(3)
  })

  test('comparison explains a reduced size and preserves an intentional edit through removal', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    edit(exact(), 8391)
    press('Years')
    press(/second town/)
    expect(slider()).toMatchObject({ max: '5000', value: '5000' })
    expect(screen.getByText(/Reduced from 8,391 to 5,000 each/)).toBeTruthy()
    press('Remove Brightwater')
    expect(exact().value).toBe('8391')
    expect(screen.getByText(/Restored your original 8,391/)).toBeTruthy()
    press(/second town/)
    edit(exact(), 5001)
    expect(screen.getByRole('button', { name: 'Start both towns' }).disabled).toBe(true)
    edit(exact(), 1379)
    expect(slider().value).toBe('1379')
    press('Start both towns')
    expect(setupConfigs(onStart.mock.calls[0][0], {}).map(config => config.num_households)).toEqual([1379, 1379])
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove / })[0])
    expect(slider()).toMatchObject({ max: '10000', value: '1379' })
  })

  test('editing directly from either island targets that town and returns focus to its own control', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    press(/second town/)
    const controls = screen.getAllByRole('button', { name: /^Edit policy for / })
    expect(controls).toHaveLength(2)
    controls.forEach((button, i) => {
      fireEvent.click(button)
      edit(screen.getByLabelText('Tax on paychecks'), i + 1)
      press('Done')
      expect(document.activeElement).toBe(button)
    })
    press('Start both towns')
    expect(setupConfigs(onStart.mock.calls[0][0], {}).map(c => c.initial_policy.wage_tax_rate)).toEqual([0.05, 0.1])
  })

  test('the policy summary follows the selected town, its custom edits and reset', () => {
    const onStart = vi.fn()
    const { container } = render(<StartTown onStart={onStart} random={fixed} />)
    const summary = () => container.querySelector('.st-policy dl').textContent
    expect(summary()).toBe('Minimum wage$36 a weekTax on pay15%Jobless pay$30 a week')
    press('Custom policy')
    edit(screen.getByLabelText('Tax on paychecks'), 5)
    press('Done')
    expect(summary()).toContain('Tax on pay25%')
    press(/second town/)
    expect(summary()).toContain('Tax on pay15%')
    press('Minimum wage $50')
    press('Custom policy')
    edit(screen.getByLabelText('Tax on paychecks'), 0)
    press('Done')
    expect(summary()).toContain('Minimum wage$50 a week')
    expect(summary()).toContain('Tax on pay0%')
    press('Set the rules of Brightwater')
    expect(summary()).toContain('Tax on pay25%')
    press('Usual rules')
    expect(summary()).toContain('Tax on pay15%')
    press('Start both towns')
    expect(setupConfigs(onStart.mock.calls[0][0], {}).map(config => config.initial_policy)).toEqual([
      {}, { wage_tax_rate: 0, minimum_wage_policy: 'high' },
    ])
  })

  test('a mistyped seed cannot silently launch a different town', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    press('Seed')
    const field = screen.getByLabelText('Seed', { selector: 'input' })
    for (const value of ['', '-1', '7.5', '4e5', '2147483648']) {
      fireEvent.change(field, { target: { value } })
      fireEvent.blur(field)
      expect(field.getAttribute('aria-invalid')).toBe('true')
      press('Check seed')
    }
    expect(onStart).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: '2147483647' } })
    press('Start Brightwater')
    expect(onStart.mock.calls[0][0].seed).toBe(2147483647)
  })

  test('renaming a town by shuffle selects it for the next rule edit', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    press(/second town/)
    fireEvent.click(screen.getAllByRole('button', { name: 'Another name' })[0])
    press('No taxes')
    press('Start both towns')
    const [first, second] = onStart.mock.calls[0][0].towns
    expect(first.name).not.toBe('Brightwater')
    expect([first.rule, second.rule]).toEqual(['No taxes', 'High minimum wage'])
  })

  test('retry keeps the resolved names even when both towns were given the same name', () => {
    const onStart = vi.fn()
    const random = vi.fn(fixed)
    const { rerender } = render(<StartTown onStart={onStart} random={random} />)
    press(/second town/)
    fireEvent.change(screen.getByLabelText('Name of town 2'), { target: { value: 'Brightwater' } })
    press('Start both towns')
    rerender(<StartTown onStart={onStart} random={random} status="failed" />)
    random.mockReturnValue(0.8)
    press('Try again')
    expect(onStart.mock.calls[1][0]).toEqual(onStart.mock.calls[0][0])
  })

  test('picking the rules by hand opens the rules, and Escape comes back', () => {
    const onClose = vi.fn()
    const { container } = render(<StartTown onStart={() => {}} onClose={onClose} random={fixed} />)
    press('Custom policy')
    expect(container.querySelector('.start-town.board')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }))
    expect(within(container.querySelector('.st-board')).getAllByRole('tab')).toHaveLength(4)
    fireEvent.keyDown(container.querySelector('.start-town'), { key: 'Escape' })
    expect(container.querySelector('.start-town.board')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Custom policy' }))
    expect(onClose).not.toHaveBeenCalled()
  })

  test('closes after it has left', () => {
    const onClose = vi.fn()
    render(<StartTown onStart={() => {}} onClose={onClose} />)
    press('Back')
    expect(onClose).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(400))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('Escape leaves the field, then the dialog, and cancels a wait without leaving', () => {
    const onCancel = vi.fn(), onClose = vi.fn()
    const props = { onCancel, onClose, random: fixed }
    const { rerender } = render(<StartTown {...props} />)
    const dialog = screen.getByRole('dialog', { name: 'Start a town' })
    const escape = () => fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    const name = screen.getByLabelText('Name of town 1')
    act(() => name.focus())
    escape()
    expect(document.activeElement).toBe(dialog)
    rerender(<StartTown {...props} status="connecting" />)
    escape()
    expect(onCancel).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(400))
    expect(onClose).not.toHaveBeenCalled()
    rerender(<StartTown {...props} />)
    escape()
    act(() => vi.advanceTimersByTime(400))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('waits, shows a problem, and tries the same plan again', () => {
    const onStart = vi.fn(), onCancel = vi.fn(), onDone = vi.fn()
    const props = { onStart, onCancel, onDone, random: fixed }
    const { rerender } = render(<StartTown {...props} />)
    press('Start Brightwater')
    rerender(<StartTown {...props} status="connecting" />)
    expect(screen.getByRole('status').textContent).toContain('Getting Brightwater ready')
    rerender(<StartTown {...props} status="unreachable" />)
    expect(screen.getByRole('alert').textContent).toContain('The server is not running')
    press('Try again')
    expect(onStart.mock.calls[1][0]).toEqual(onStart.mock.calls[0][0])
    rerender(<StartTown {...props} status="full" />)
    press('Change the town')
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
    rerender(<StartTown {...props} status="running" />)
    act(() => vi.advanceTimersByTime(400))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  test('the button on the header opens it', () => {
    const onClick = vi.fn()
    render(<StartButton onClick={onClick} />)
    press('New town')
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
