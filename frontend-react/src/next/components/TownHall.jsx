import { useEffect, useId, useRef, useState } from 'react'
import { COPY, DEFAULT_POLICY, describePolicy, leverName, townTextColor } from '../catalog.js'
import { weekLabel } from '../narration.js'
import { policyProblems } from '../policyRules.js'
import { samePolicyValue as same } from '../live/plan.js'
import { GovernmentSummary, PolicyReadings } from '../government/GovernmentEvidence.jsx'
import LeverEditor from './LeverEditor.jsx'
import '../next.css'

const MAX_RECEIPTS = 5

// The rules a town's hall has in force: the latest week's lever vector (with
// any change it has applied since), or, before any week has run, the rules it
// was set up with. Most pending edits stay visible; grocery benefit controls
// show confirmed server state and wait for their receipt before another edit.
function currentRules(arm) {
  const opening = arm?.setup?.initial_policy ?? {}
  const rules = {
    ...DEFAULT_POLICY,
    ...(arm?.setup?.payment_food_credit_enabled ? { food_credit_policy: 'on' } : {}),
    ...opening,
    ...(arm?.policy ?? {}),
  }
  for (const receipt of arm?.receipts ?? []) {
    if (receipt.status === 'sending' || receipt.status === 'queued') {
      for (const [key, value] of Object.entries(receipt.requested ?? {})) {
        if (key !== 'food_credit_policy' && key !== 'food_credit_weekly_budget') rules[key] = value
      }
    }
  }
  return rules
}

// The levers of `draft` that differ from `current`.
function changesFrom(draft, current) {
  const changed = {}
  for (const [lever, value] of Object.entries(draft ?? {})) {
    if (!same(value, current[lever])) changed[lever] = value
  }
  return changed
}

// How many weeks after the week on screen a change starts: only past one week
// (towns run ahead of the screen, which shows the slowest). Worked out at render.
function weeksAhead(effectiveTick, tick) {
  if (typeof effectiveTick !== 'number' || typeof tick !== 'number') return 0
  const gap = effectiveTick - tick
  return gap > 1 ? gap : 0
}

function ReceiptLines({ receipt, tick }) {
  if (receipt.status === 'sending' || receipt.status === 'queued') return <span>{COPY.hall.waiting}</span>
  if (receipt.status === 'failed') return <span>{COPY.hall.failed(receipt.message ?? '')}</span>
  const rejected = Object.entries(receipt.rejected ?? {})
  // A change the town hall refused outright reads as its reasons alone.
  const showApplied = Object.keys(receipt.applied ?? {}).length > 0 || rejected.length === 0
  return (
    <>
      {showApplied && <span>{COPY.hall.applied(weekLabel(receipt.effectiveTick), describePolicy(receipt.applied), weeksAhead(receipt.effectiveTick, tick))}</span>}
      {rejected.map(([lever, reason]) => (
        <span key={lever} className="is-rejected">{COPY.hall.rejected(leverName(lever), reason)}</span>
      ))}
    </>
  )
}

// The Town hall drawer: pick a town, change its rules from next week, and see
// what the town hall did with each change. `locked` (a sentence) disables the
// editor and change button and says why. With `autoFocus` (opened from its
// toggle) focus moves to the drawer's heading when it opens.
export default function TownHall({ id, arms, tick, onConfigure, onClose, onInspect, onHandoff, towns, locked = null, autoFocus = false }) {
  const uid = useId()
  const headingRef = useRef(null)
  // Only on opening: the drawer keeps whatever focus it has after that.
  const focusOnOpen = useRef(autoFocus)
  useEffect(() => {
    if (focusOnOpen.current) headingRef.current?.focus()
  }, [])
  const [selected, setSelected] = useState(0)
  const [drafts, setDrafts] = useState({})
  const [invalidBudget, setInvalidBudget] = useState({})
  const [editorRevision, setEditorRevision] = useState(0)
  const index = Math.min(selected, Math.max(0, arms.length - 1))
  const arm = arms[index]
  const governmentComparison = arm?.governmentComparison || arm?.fixedComparison
  const foodCreditAvailable = arm?.setup?.payment_sequence === 'income_first'
  const current = currentRules(arm)
  const changed = changesFrom(drafts[index], current)
  if (!foodCreditAvailable) {
    if (changed.food_credit_policy === 'on') delete changed.food_credit_policy
    delete changed.food_credit_weekly_budget
  }
  const proposed = locked ? current : { ...current, ...changed }
  const ready = !governmentComparison && !locked && !invalidBudget[index] && Object.keys(changed).length > 0 && Object.keys(policyProblems(proposed)).length === 0
  const receipts = (arm?.receipts ?? []).map((receipt, i) => ({ receipt, key: receipt.actionId ?? `r${i}` })).reverse().slice(0, MAX_RECEIPTS)
  const pending = key => (arm?.receipts ?? []).some(receipt =>
    (receipt.status === 'sending' || receipt.status === 'queued') && Object.hasOwn(receipt.requested ?? {}, key))
  const titleId = `${uid}-title`

  const edit = policy => {
    if (!locked) {
      const next = changesFrom(policy, current)
      if (Object.hasOwn(changed, 'food_credit_weekly_budget')) next.food_credit_weekly_budget = changed.food_credit_weekly_budget
      setDrafts(all => ({ ...all, [index]: next }))
    }
  }
  const editBudget = amount => {
    if (locked || !foodCreditAvailable || pending('food_credit_weekly_budget')) return
    setDrafts(all => ({ ...all, [index]: changesFrom({ ...changed, food_credit_weekly_budget: amount }, current) }))
  }
  const selectTown = next => {
    if (next !== index && invalidBudget[index]) {
      setDrafts(all => {
        const townDraft = { ...all[index] }
        delete townDraft.food_credit_weekly_budget
        return { ...all, [index]: townDraft }
      })
      setInvalidBudget(all => ({ ...all, [index]: false }))
    }
    setSelected(next)
  }
  const apply = () => {
    if (!ready) return
    onConfigure(index, changed)
    setDrafts(all => ({ ...all, [index]: {} }))
    setEditorRevision(revision => revision + 1)
  }

  return (
    <aside
      id={id}
      className="nx-hall"
      aria-label={COPY.hall.title}
      onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) onClose() }}
    >
      <div className="nx-hall-top">
        <div className="nx-hall-head">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>{COPY.hall.title}</h2>
          <button type="button" className="nx-abtn" aria-label={COPY.hall.closeLabel} onClick={onClose}>{COPY.hall.close}</button>
        </div>
        <div className="nx-hall-tabs" role="group" aria-label={COPY.hall.towns}>
          {arms.map((town, i) => (
            <button
              key={town.label}
              type="button"
              aria-pressed={i === index}
              style={{ '--nx-tab': town.color, color: townTextColor(town.color) }}
              onClick={() => selectTown(i)}
            >
              <i style={{ background: town.color }} aria-hidden="true" />
              {town.label}
            </button>
          ))}
        </div>
        <p className="nx-hall-note">{governmentComparison ? (locked ? 'The run has stopped. Its rules and reviews are available below.' : 'Review the decisions and the rules in force.') : locked ?? COPY.hall.note(arms.length)}</p>
      </div>

      <div className="nx-hall-body">
        {governmentComparison ? (
          <div className="nx-government nx-gov-hall">
            {!arm.governmentComparison && <p>Fixed rules · 0 AI calls</p>}
            <GovernmentSummary arm={arm} history onInspect={week => onInspect(index, week)}
              onHandoff={onHandoff && (week => onHandoff(index, week))} notice={towns?.[index]?.notice} />
            <details open><summary>Rules in force</summary><PolicyReadings rules={current} /></details>
          </div>
        ) : <>
        {receipts.length > 0 && (
          <section className="nx-receipts" aria-labelledby={`${uid}-receipts`}>
            <h3 id={`${uid}-receipts`}>{COPY.hall.receipts}</h3>
            <ul aria-live="polite">
              {receipts.map(({ receipt, key }) => (
                <li key={key} className={`is-${receipt.status}`}><ReceiptLines receipt={receipt} tick={tick} /></li>
              ))}
            </ul>
          </section>
        )}
        <fieldset disabled={Boolean(locked)} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <LeverEditor
            key={`${index}-${editorRevision}`}
            value={proposed}
            base={current}
            onChange={edit}
            idPrefix={`${uid}-town-${index}`}
            foodCreditAvailable={foodCreditAvailable}
            landTaxAvailable={arm?.setup?.payment_sequence === 'income_first'}
            households={arm?.setup?.num_households ?? null}
            foodCreditPending={pending('food_credit_policy')}
            foodCreditBudget={{
              value: proposed.food_credit_weekly_budget,
              pending: pending('food_credit_weekly_budget'),
              onChange: editBudget,
              onValidityChange: valid => setInvalidBudget(all => ({ ...all, [index]: !valid })),
            }}
          />
        </fieldset>
        </>}
      </div>

      {!governmentComparison && <div className="nx-hall-foot">
        {locked && <p className="nx-hall-locked" role="status">{locked}</p>}
        <button type="button" className="nx-abtn is-dark nx-hall-apply" disabled={!ready} onClick={apply}>{COPY.hall.apply}</button>
      </div>}
    </aside>
  )
}
