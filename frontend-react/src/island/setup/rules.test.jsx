import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_POLICY, LEVER_OPTIONS } from '../../next/catalog.js'
import { policyProblems } from '../../next/policyRules.js'
import { GROUPS, RULES, changesBetween, patchFor, patchWho, ruleChanges, stepOf, valueOf, whoOf, whoOptions } from './levers.js'
import Rules from './Rules.jsx'

const FULL = {
  wage_tax_rate: 0.5, profit_tax_rate: 0.5, investment_tax_rate: 0.3, land_tax: 5, benefit_level: 'crisis', food_credit_policy: 'on',
  surplus_distribution: 'on', public_works: 'on', minimum_wage_policy: 'high', sector_subsidy_target: 'healthcare', sector_subsidy_level: 50,
  infrastructure_spending: 'high', technology_spending: 'high', social_spending: 'high', price_stabilization_target: 'services',
  price_stabilization_level: 'strict', rent_stabilization_level: 'strict', bailout_policy: 'sector', bailout_target: 'housing', bailout_budget: 50000,
}
const allowed = patch => Object.entries(patch).every(([lever, value]) => {
  const options = LEVER_OPTIONS[lever]
  return Array.isArray(options) ? options.includes(value) : value >= options.min && value <= options.max
})
const rule = id => RULES.find(r => r.id === id)

describe('the rules', () => {
  it('covers every lever exactly once', () => {
    expect(RULES.flatMap(r => r.levers).sort()).toEqual(Object.keys(DEFAULT_POLICY).sort())
    expect(GROUPS.map(g => g.name)).toEqual(['Takes', 'Gives', 'Limits', 'Builds'])
  })

  it.each([['the usual rules', DEFAULT_POLICY], ['everything on', FULL]])('only ever sets what the server takes, from %s', (_, start) => {
    expect(policyProblems(start)).toEqual({})
    for (const r of RULES) {
      r.steps.forEach((_step, step) => {
        const patch = patchFor(r, step, start), next = { ...start, ...patch }
        expect(Object.keys(patch).sort()).toEqual([...r.levers].sort())
        expect(allowed(patch), `${r.id} step ${step}`).toBe(true)
        expect(policyProblems(next)).toEqual({})
        expect(stepOf(r, next)).toBe(step)
        if (!whoOf(r, next)) return
        for (const { id } of whoOptions(r, next)) {
          const moved = patchWho(r, id, next)
          expect(allowed(moved)).toBe(true)
          expect(policyProblems({ ...next, ...moved })).toEqual({})
          expect(whoOf(r, { ...next, ...moved })).toBe(id)
          expect(stepOf(r, { ...next, ...moved })).toBe(step)
        }
      })
    }
  })

  it('finds no change between equal rules', () => {
    expect(changesBetween(DEFAULT_POLICY, { ...DEFAULT_POLICY })).toEqual({})
    expect(changesBetween(DEFAULT_POLICY, { ...DEFAULT_POLICY, wage_tax_rate: 0.15 + 1e-12 })).toEqual({})
    expect(ruleChanges(DEFAULT_POLICY, DEFAULT_POLICY)).toEqual([])
    for (const r of RULES) expect(changesBetween(DEFAULT_POLICY, patchFor(r, stepOf(r, DEFAULT_POLICY), DEFAULT_POLICY))).toEqual({})
  })

  it('shows what lies between or outside the steps as it is', () => {
    const odd = { ...DEFAULT_POLICY, wage_tax_rate: 0.173, land_tax: 3.2, rent_stabilization_level: 'monitor' }
    expect(valueOf(rule('wage_tax_rate'), odd)).toBe('17.3%')
    expect(stepOf(rule('wage_tax_rate'), odd)).toBeCloseTo(3.46)
    expect(valueOf(rule('land_tax'), odd)).toBe('$3.20 a space')
    expect(valueOf(rule('rent_stabilization_level'), odd)).toBe('Watched')
    const card = { ...DEFAULT_POLICY, food_credit_policy: 'on', food_credit_weekly_budget: 200 }
    expect(valueOf(rule('food_credit_policy'), card, 1000)).toBe('$1.00 a week')
    expect(valueOf(rule('food_credit_policy'), { ...card, food_credit_weekly_budget: 500 }, 1000)).toBe('$2.50 a week')
    expect(whoOptions(rule('sector_subsidy'), FULL).map(w => w.id)).toEqual(['food', 'services', 'healthcare'])
  })
})

const slide = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value: String(value) } })
const press = name => fireEvent.click(screen.getByRole('button', { name }))
const town = { name: 'Halden' }

describe('the panel', () => {
  it('says beside a rule when it starts and since when it holds', () => {
    const note = () => document.querySelector('[data-rule=minimum_wage_policy] .ru-note.ru-open')?.textContent
    const props = { town: { name: 'Pellam', n: 100 }, onApply: () => {} }, high = { minimum_wage_policy: 'high' }
    const { rerender } = render(<Rules {...props} rules={DEFAULT_POLICY} pending={null} />)
    expect(note()).toBeUndefined()
    rerender(<Rules {...props} rules={DEFAULT_POLICY} pending={{ changes: high, error: null }} />)
    expect(note()).toBe('Starts soon')
    rerender(<Rules {...props} rules={{ ...DEFAULT_POLICY, ...high }} pending={null} notes={{ minimum_wage_policy: 'Since week 8' }} />)
    expect(note()).toBe('Since week 8')
  })

  it('sends only what differs', () => {
    const onApply = vi.fn()
    render(<Rules town={town} rules={DEFAULT_POLICY} pending={null} onApply={onApply} />)
    expect(screen.queryByRole('button', { name: 'Start this rule' })).toBeNull()
    slide('Tax on paychecks', 5)
    slide('Shop loans', 2)
    press('Start this rule')
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ wage_tax_rate: 0.25, bailout_policy: 'all', bailout_budget: 10000 })
  })

  it('puts everything back', () => {
    render(<Rules town={town} rules={DEFAULT_POLICY} pending={null} onApply={() => {}} />)
    slide('Tax on paychecks', 5)
    press('Undo')
    expect(screen.getByLabelText('Tax on paychecks')).toHaveAttribute('aria-valuetext', '15%')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('has no draft once a rule is back where it was', () => {
    const rules = { ...DEFAULT_POLICY, sector_subsidy_target: 'services', sector_subsidy_level: 25 }
    render(<Rules town={town} rules={rules} pending={null} onApply={() => {}} />)
    slide('Discount at shops', 0)
    expect(screen.getByRole('button', { name: 'Start this rule' })).toBeInTheDocument()
    slide('Discount at shops', 2)
    fireEvent.click(screen.getByRole('tab', { name: 'Gives' }))
    expect(screen.getByRole('radio', { name: 'Services', checked: true })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start this rule' })).toBeNull()
  })

  it('moves by key from between two steps', () => {
    render(<Rules town={town} rules={{ ...DEFAULT_POLICY, wage_tax_rate: 0.173 }} pending={null} onApply={() => {}} />)
    const scale = screen.getByLabelText('Tax on paychecks')
    fireEvent.keyDown(scale, { key: 'ArrowRight' })
    expect(scale).toHaveAttribute('aria-valuetext', '20%')
    fireEvent.keyDown(scale, { key: 'ArrowLeft' })
    expect(scale).toHaveAttribute('aria-valuetext', '15%')
  })

  it('follows the rules in force where nothing was touched', () => {
    const { rerender } = render(<Rules town={town} rules={DEFAULT_POLICY} pending={null} onApply={() => {}} />)
    slide('Tax on paychecks', 5)
    rerender(<Rules town={town} rules={{ ...DEFAULT_POLICY, minimum_wage_policy: 'high' }} pending={null} onApply={() => {}} />)
    expect(screen.getByLabelText('Minimum wage')).toHaveAttribute('aria-valuetext', '$50 a week')
    expect(screen.getByLabelText('Tax on paychecks')).toHaveAttribute('aria-valuetext', '25%')
  })

  it('lets go of a rule that is back where it was, or that the town came to by itself', () => {
    const show = rate => <Rules town={town} rules={{ ...DEFAULT_POLICY, wage_tax_rate: rate }} pending={null} onApply={() => {}} />
    const { rerender } = render(show(0.15)), scale = screen.getByLabelText('Tax on paychecks')
    slide('Tax on paychecks', 5)
    slide('Tax on paychecks', 3)
    rerender(show(0.2))
    expect(scale).toHaveAttribute('aria-valuetext', '20%')
    slide('Tax on paychecks', 5)
    rerender(show(0.25))
    rerender(show(0.3))
    expect(scale).toHaveAttribute('aria-valuetext', '30%')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('waits, then shows it taken, then rests', async () => {
    vi.useFakeTimers()
    const onApply = vi.fn(), changes = { wage_tax_rate: 0.25 }
    const show = (rules, pending) => <Rules town={{ ...town }} rules={rules} pending={pending} onApply={onApply} />
    const { rerender, container } = render(show(DEFAULT_POLICY, null))
    slide('Tax on paychecks', 5)
    press('Start this rule')
    rerender(show(DEFAULT_POLICY, { changes, error: null }))
    expect(screen.getByRole('status')).toHaveTextContent('Starts soon')
    expect(screen.getByLabelText('Tax on paychecks')).toBeDisabled()
    rerender(show(DEFAULT_POLICY, { changes: { ...changes }, error: null }))
    rerender(show({ ...DEFAULT_POLICY, ...changes }, null))
    expect(container.querySelectorAll('.ru-took')).toHaveLength(1)
    expect(container.querySelector('.ru-drafting')).toBeNull()
    act(() => vi.advanceTimersByTime(2000))
    expect(container.querySelector('.ru-took')).toBeNull()
    expect(screen.getByLabelText('Tax on paychecks')).toHaveAttribute('aria-valuetext', '25%')
    vi.useRealTimers()
  })

  it('keeps the draft when it is refused', async () => {
    const onApply = vi.fn(), changes = { wage_tax_rate: 0.25 }
    const show = pending => <Rules town={town} rules={DEFAULT_POLICY} pending={pending} onApply={onApply} />
    const { rerender } = render(show({ changes, error: null }))
    rerender(show({ changes, error: 'wage_tax_rate rejected' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('could not make this change'))
    expect(screen.queryByText(/wage_tax_rate/)).toBeNull()
    press('Try again')
    expect(onApply).toHaveBeenCalledWith(changes)
    slide('Tax on paychecks', 6)
    rerender(show({ changes: { ...changes }, error: 'wage_tax_rate rejected' }))
    expect(screen.getByLabelText('Tax on paychecks')).toHaveAttribute('aria-valuetext', '30%')
    expect(screen.getByRole('button', { name: 'Start this rule' })).toBeInTheDocument()
  })

  describe('once the year is worked out', () => {
    const NEXT = 'This year is already worked out. The change can start next year.'
    const show = props => <Rules town={town} rules={DEFAULT_POLICY} pending={null} onApply={() => {}} {...props} />
    const said = () => document.querySelector('.ru-said.ru-on')?.textContent
    const buttons = () => [...document.querySelectorAll('.ru-do button')].map(b => b.getAttribute('aria-label') ?? b.textContent)

    it('says so before any press, and offers one year with the same choice', () => {
      const onApply = vi.fn()
      const { rerender } = render(show({ onApply }))
      slide('Tax on paychecks', 5)
      expect(buttons()).toEqual(['Undo', 'Start this rule'])
      expect(said()).toBeUndefined()
      rerender(show({ onApply, next: 'year' }))
      expect(said()).toBe(NEXT)
      expect(buttons()).toEqual(['Undo', 'Add a year and apply'])
      expect(screen.queryByRole('alert')?.textContent ?? '').toBe('')
      press('Add a year and apply')
      expect(onApply).toHaveBeenCalledExactlyOnceWith({ wage_tax_rate: 0.25 })
    })

    it('keeps a change that crossed the end as a draft, and lets it go with Undo', () => {
      const changes = { wage_tax_rate: 0.25 }, onUndo = vi.fn()
      const { rerender } = render(show({ pending: { changes, error: null } }))
      rerender(show({ pending: { changes, error: null, later: true }, next: 'year', onUndo }))
      expect(screen.queryByRole('status')).toBeNull()
      expect(screen.getByLabelText('Tax on paychecks')).toBeEnabled()
      expect(said()).toBe(NEXT)
      press('Undo')
      expect(onUndo).toHaveBeenCalledOnce()
      expect(screen.getByLabelText('Tax on paychecks')).toHaveAttribute('aria-valuetext', '15%')
    })

    it('hands out what is picked from then on, and not before', () => {
      const onDraft = vi.fn()
      const { rerender } = render(show({ onDraft }))
      slide('Tax on paychecks', 5)
      expect(onDraft).not.toHaveBeenCalled()
      rerender(show({ onDraft, next: 'year' }))
      expect(onDraft).toHaveBeenLastCalledWith({ wage_tax_rate: 0.25 })
      slide('Tax on paychecks', 6)
      expect(onDraft).toHaveBeenLastCalledWith({ wage_tax_rate: 0.3 })
      rerender(show({ onDraft, pending: { changes: { wage_tax_rate: 0.3 }, error: null, later: true } })) // the year came
      slide('Tax on paychecks', 5)
      expect(onDraft).toHaveBeenLastCalledWith({ wage_tax_rate: 0.25 })
    })

    it('keeps the words of the footer while it slides away', () => {
      const changes = { wage_tax_rate: 0.25 }
      const { rerender } = render(show({ next: 'year' }))
      const foot = () => document.querySelector('.ru-do')
      slide('Tax on paychecks', 5)
      press('Undo')
      expect(document.querySelector('.ru-foot')).toHaveAttribute('aria-hidden', 'true')
      expect(foot()).toHaveTextContent('Add a year and apply')
      slide('Tax on paychecks', 5)
      press('Add a year and apply')
      rerender(show({ pending: { changes, error: null } }))
      rerender(show({ rules: { ...DEFAULT_POLICY, ...changes } }))
      expect(document.querySelector('.ru-foot')).toHaveAttribute('aria-hidden', 'true')
      expect(foot()).toHaveTextContent('Starts soon')
    })

    it('puts the sentence in the place of a refusal, and gives the refusal back after a new one', () => {
      const pending = { changes: { wage_tax_rate: 0.25 }, error: 'refused' }
      const { rerender } = render(show({ pending, next: 'year' }))
      expect(said()).toBe(NEXT)
      expect(screen.getByRole('alert')).toBeEmptyDOMElement()
      rerender(show({ pending }))
      expect(said()).toBeUndefined()
      expect(screen.getByRole('alert')).toHaveTextContent('The town hall could not make this change.')
      expect(buttons()).toEqual(['Undo', 'Try again'])
    })

    it('has no way on at the last week a town can have', () => {
      render(show({ next: 'last' }))
      slide('Tax on paychecks', 5)
      expect(said()).toBe('This town has reached its last week, so its rules can no longer change.')
      expect(buttons()).toEqual(['Undo'])
    })

    it('keeps the focus in the panel from the press to the end', () => {
      const changes = { wage_tax_rate: 0.25 }
      const { rerender } = render(show({}))
      slide('Tax on paychecks', 5)
      const scale = screen.getByLabelText('Tax on paychecks')
      act(() => scale.focus())
      act(() => screen.getByLabelText('Tax on shop profits').focus()) // passed on the way to the button
      act(() => screen.getByRole('button', { name: 'Start this rule' }).focus())
      rerender(show({ next: 'year' }))
      expect(screen.getByRole('button', { name: 'Add a year and apply' })).toHaveFocus()
      press('Add a year and apply')
      rerender(show({ pending: { changes, error: null } }))
      expect(document.querySelector('.ru-foot')).toHaveFocus()
      rerender(show({ rules: { ...DEFAULT_POLICY, ...changes } }))
      expect(scale).toHaveFocus()
    })
  })
})
