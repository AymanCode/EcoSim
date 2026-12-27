import { useState } from 'react'
import { PROVIDERS, reviewEstimate } from './profile.js'
import { YEARS } from '../live/plan.js'

export default function ReviewEstimate({ towns, years, onYears, onRemove }) {
  const [allowances, setAllowances] = useState({})
  const [confirm, setConfirm] = useState(false)
  const estimate = reviewEstimate(towns, years)
  const exceeds = ({ groups }) => groups.some(group => {
    const allowance = allowances[group.provider]
    return allowance != null && allowance !== '' && group.scheduled > Number(allowance)
  })
  const lower = YEARS.filter(candidate => candidate < years && !exceeds(reviewEstimate(towns, candidate))).at(-1)
  const two = reviewEstimate(towns.slice(0, 2), years)
  if (!estimate.scheduled) return null
  return (
    <section className="nx-government nx-gov-estimate" aria-label="Estimated AI usage">
      <h3>AI reviews to plan for</h3>
      <p><strong>{estimate.scheduled} scheduled reviews</strong> · up to <strong>{estimate.attempts} attempts</strong></p>
      {estimate.groups.map(group => (
        <div key={group.provider}>
          <p><strong>{PROVIDERS[group.provider]?.name ?? 'Provider to choose'}</strong> · {group.scheduled} scheduled · up to {group.scheduled * 2} attempts</p>
          <ul>{group.towns.map(town => <li key={town.label}>{town.label} · {town.model || 'model to choose'} · {town.reviews} reviews · {town.wait || 0}s maximum quota wait</li>)}</ul>
          {group.provider && <label className="nx-gov-field">Estimated calls left on {PROVIDERS[group.provider].name}
            <input type="number" min={0} step={1} placeholder="Unknown" value={allowances[group.provider] ?? ''}
              onChange={event => setAllowances(current => ({ ...current, [group.provider]: event.target.value }))} />
          </label>}
        </div>
      ))}
      <p>Each review can use one retry. Fixed towns use no AI calls. The provider may also limit tokens.</p>
      {estimate.groups.some(group => {
        const left = allowances[group.provider]
        return left !== '' && left != null && group.scheduled <= Number(left) && group.scheduled * 2 > Number(left)
      }) && <p role="status">Scheduled calls fit, but retries could use up the remaining allowance.</p>}
      {exceeds(estimate) && (
        <div>
          <p role="status">The schedule exceeds your estimated allowance. {lower || (towns.length > 2 && !exceeds(two))
            ? 'Try a smaller comparison.' : 'Switch an AI town to fixed rules to reduce calls.'}</p>
          <div className="nx-gov-actions">
            {lower != null && <button type="button" onClick={() => onYears(lower)}>
              Use {lower} {lower === 1 ? 'year' : 'years'} · {reviewEstimate(towns, lower).scheduled} reviews
            </button>}
            {towns.length > 2 && !exceeds(two) && <button type="button" onClick={() => setConfirm(true)}>
              Keep {towns[0].label} and {towns[1].label} · {two.scheduled} reviews
            </button>}
          </div>
          {confirm && towns.length > 2 && !exceeds(two) && (
            <div>
              <p>Remove {towns.slice(2).map(town => town.label).join(' and ')}?</p>
              <div className="nx-gov-actions">
                <button type="button" onClick={() => { onRemove(); setConfirm(false) }}>Remove the extra towns</button>
                <button type="button" onClick={() => setConfirm(false)}>Keep all towns</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
