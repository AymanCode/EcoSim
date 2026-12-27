import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GovernmentResults, ReviewDetails } from '../government/GovernmentEvidence.jsx'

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
})
