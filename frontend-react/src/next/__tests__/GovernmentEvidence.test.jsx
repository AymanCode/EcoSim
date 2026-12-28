import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GovernmentResults, GovernmentSummary, ReviewDetails } from '../government/GovernmentEvidence.jsx'

// The definitions are nested objects in governance.report.summarize_period.
const report = {
  from_week: 1, to_week: 15, weeks: 15, town: { households: 100, happiness: 0.75 },
  groups: { renters: { members: 80 } }, food: { public_shortfall_reason: 2 },
  read_as: {
    missing: 'Null means unavailable, unobserved or without a denominator. Group counts can overlap.',
    town: { happiness: '0 to 1, mean across weeks' },
    public_shortfall_codes: { no_workers: 2 },
    sectors: { Food: { staff: 'workers, mean across weeks' } },
  },
}
const arm = {
  label: 'Town A', governmentComparison: true, governmentPeriods: [report], governmentFollowups: {},
  governmentReviews: [{ week: 15, report, status: 'held' }],
}

function expectDefinitions(scope) {
  const toggle = scope.getByText('How to read these numbers')
  const definitions = within(toggle.closest('details'))
  expect(definitions.getByText(/Group counts can overlap/)).toBeInTheDocument()
  expect(definitions.getByText('0 to 1, mean across weeks')).toBeInTheDocument()
  expect(definitions.getByText('workers, mean across weeks')).toBeInTheDocument()
  expect(scope.queryByText(/\[object Object\]/)).not.toBeInTheDocument()
}

describe('government evidence from the comparison protocol', () => {
  it('keeps the units for a common period and the meaning of a missing reading', () => {
    render(<GovernmentResults arms={[arm, { ...arm, label: 'Town B' }]} />)
    expectDefinitions(within(screen.getByRole('region', { name: 'Government comparison' })))
  })

  it('keeps nested units and explains a public shop shortfall in the decision receipt', () => {
    render(<ReviewDetails arm={arm} week={15} />)
    const receipt = within(screen.getByRole('dialog'))
    expectDefinitions(receipt)
    expect(receipt.getByText('No workers', { selector: 'dd' })).toBeInTheDocument()
  })

  it('aligns group readings and exposes missing observations alongside the town totals', () => {
    const second = { ...arm, label: 'Town B', governmentPeriods: [{ ...report, groups: { renters: null } }] }
    render(<GovernmentResults arms={[arm, second]} />)
    fireEvent.change(screen.getByLabelText('Inspect a group'), { target: { value: 'renters' } })
    const row = within(screen.getByRole('row', { name: /Renting households/ }))
    expect(row.getAllByRole('cell').map(cell => cell.textContent)).toEqual(['80', 'Unobserved'])
    expect(screen.getByRole('row', { name: /All households 100 100/ })).toBeVisible()
  })

  it('shows household happiness and health as percentages without filling in missing values', () => {
    const households = { members: 80, happiness: 0.2, mean_health: 0.8 }
    const groups = Object.fromEntries(
      ['renters', 'landlords', 'workers', 'unemployed', 'private_grocers'].map(group => [group, households]),
    )
    const first = { ...arm, governmentPeriods: [{ ...report, groups }] }
    const second = {
      ...arm, label: 'Town B', governmentPeriods: [{
        ...report, groups: { renters: { members: 75, happiness: 0, mean_health: null } },
      }],
    }
    render(<GovernmentResults arms={[first, second]} />)
    for (const group of ['renters', 'landlords', 'workers', 'unemployed']) {
      fireEvent.change(screen.getByLabelText('Inspect a group'), { target: { value: group } })
      expect(screen.getByRole('row', { name: group === 'renters' ? 'Happiness 20% 0%' : 'Happiness 20% Unobserved' })).toBeVisible()
      expect(screen.getByRole('row', { name: 'Health 80% Unobserved' })).toBeVisible()
      expect(screen.getByRole('row', { name: 'Happiness 75% 75%' })).toBeVisible()
    }
    fireEvent.change(screen.getByLabelText('Inspect a group'), { target: { value: 'private_grocers' } })
    expect(screen.queryByRole('row', { name: /20%|80%/ })).toBeNull()
    expect(screen.getByRole('row', { name: 'Happiness 75% 75%' })).toBeVisible()
  })

  it('distinguishes choosing to hold from a failed review, with no invented policy difference', () => {
    const second = { ...arm, label: 'Town B', governmentReviews: [{ week: 15, status: 'missed', attempts: 2 }] }
    render(<GovernmentResults arms={[arm, second]} />)
    expect(screen.getByText('1 missed review')).toBeVisible()
    expect(screen.queryByText(/First differing policy decision/)).toBeNull()
    expect(screen.getByText(/Week 15 · Chose to keep the rules/)).toBeVisible()
    expect(screen.getByText(/Week 15 · Review missed/)).toBeVisible()
  })

  it('counts down on the same clock as incoming events and omits empty provider metadata', () => {
    const status = { week: 15, status: 'rate_wait', attempts: 1, calls: 1, receivedAt: performance.now(), remaining_seconds: 45, usage: {}, quota: {} }
    render(<GovernmentSummary arm={{ ...arm, government: { provider: 'groq' }, governmentStatus: status }} />)
    expect(screen.getByLabelText('Provider quota countdown')).toHaveTextContent('45s remaining')
    expect(screen.getByText('1 call so far · 1 attempt this review')).toBeVisible()
    expect(screen.queryByText('Reported token usage')).toBeNull()
    expect(screen.queryByText('Reported quota')).toBeNull()
  })

  it('distinguishes each one-week forecast from the following period’s actual spending', () => {
    const review = {
      week: 15, status: 'enacted', attempts: 2, effective_week: 16,
      report: { ...report, budget: { amount_tested: 15 } },
      decision: { changes: { wage_tax_rate: 0.19 }, evidence: ['treasury.available_now'] },
      proposal_budget: { amount_tested: 40, components: { expansion_grant: 25 } },
      rejections: [{ attempt: 1, code: 'insufficient_cash', proposal_budget: { shortfall_estimate: 108 } }],
      followup: { ...report, from_week: 16, to_week: 28, weeks: 13, treasury: { spending: 517 } },
    }
    render(<ReviewDetails arm={{ ...arm, governmentReviews: [review] }} week={15} />)
    for (const [heading, amount] of [
      ['Forecast under the opening rules', '$15.00'],
      ['Funding check for this rejected plan', '$108.00'],
      ['Forecast with the proposed changes', '$40.00'],
    ]) {
      const toggle = screen.getByText(heading)
      fireEvent.click(toggle)
      expect(within(toggle.closest('details')).getByText(amount)).toBeVisible()
    }
    expect(screen.getByText('$25.00')).toBeVisible()
    expect(screen.getByText('$517.00')).toBeVisible()
    expect(screen.getByText('Changes applied from week 16')).toBeVisible()
  })

  it('identifies businesses when comparing independent grocers with town totals', () => {
    render(<GovernmentResults arms={[arm, { ...arm, label: 'Town B' }]} />)
    fireEvent.change(screen.getByLabelText('Inspect a group'), { target: { value: 'private_grocers' } })
    expect(screen.getByText(/Independent grocers are businesses/)).toBeVisible()
    expect(screen.queryByText(/selected households/)).toBeNull()
  })

  it('shows the exact shortened request, retry addition and full observation as distinct evidence', () => {
    const review = { week: 15, status: 'held', attempts: 2, report, request_report: { read_as: 'Short legend' }, correction: 'Correct the amount.' }
    render(<ReviewDetails arm={{ ...arm, governmentReviews: [review] }} week={15} />)
    fireEvent.click(screen.getByText('Full report and public answer'))
    expect(screen.getByText(/Short legend/, { selector: 'pre' })).toBeVisible()
    expect(screen.getByText('Correct the amount.')).toBeVisible()
    expect(screen.getByText(/Group counts can overlap/, { selector: 'pre' })).toBeVisible()
  })
})
