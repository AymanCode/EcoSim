import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_POLICY, LEVER_OPTIONS } from '../../next/catalog.js'
import { setupConfigs } from '../../next/live/plan.js'
import { policyProblems } from '../../next/policyRules.js'
import StartButton from './StartButton.jsx'
import StartTown from './StartTown.jsx'
import { IDEAS, NAMES, NAME_MAX, initSetup, pickName, planOf, policyOf, ruleOf, sameRules, setupReducer, sizesFor, tagOf, troubleOf } from './town.js'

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
    expect(sizesFor(1).map(size => size.n)).toEqual([100, 1000, 2500, 10000])
    expect(sizesFor(2).map(size => size.n)).toEqual([100, 1000, 2500, 5000])
    const city = run({ type: 'households', value: 10000 }, { type: 'add', random: fixed })
    expect(city.households).toBe(5000)
    expect(setupReducer(city, { type: 'remove', index: 1 }).households).toBe(10000)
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
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('hands over the plan that was picked', () => {
    const onStart = vi.fn()
    render(<StartTown onStart={onStart} random={fixed} />)
    press('No taxes')
    press(/2,500/)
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

  test('picking the rules by hand opens the rules, and Escape comes back', () => {
    const onClose = vi.fn()
    const { container } = render(<StartTown onStart={() => {}} onClose={onClose} random={fixed} />)
    press('Pick them yourself')
    expect(container.querySelector('.start-town.board')).toBeTruthy()
    expect(within(container.querySelector('.st-board')).getAllByRole('tab')).toHaveLength(4)
    fireEvent.keyDown(container.querySelector('.start-town'), { key: 'Escape' })
    expect(container.querySelector('.start-town.board')).toBeNull()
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
