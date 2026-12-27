import { useEffect, useState } from 'react'
import { capitalise, leverName, leverValuePhrase } from '../catalog.js'
import { samePolicyValue } from '../live/plan.js'
import { GROUPS, PROVIDERS } from './profile.js'
import GovernmentDialog from './GovernmentDialog.jsx'
import './government.css'

const statusNames = {
  queued: 'Queued for the provider', waiting: 'Waiting for the model', retrying: 'Retrying this review',
  invalid: 'The proposal was rejected', rate_wait: 'Waiting for provider quota', connection_error: 'Provider access failed',
  missed: 'Review missed', held: 'Chose to keep the rules', enacted: 'Policy changes enacted', handoff: 'Switched to fixed rules',
}
const pending = new Set(['queued', 'waiting', 'retrying', 'invalid', 'rate_wait'])
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const format = (value, key = '') => {
  if (value == null) return 'Unobserved'
  if (typeof value === 'number') {
    if (['unemployment_rate', 'happiness', 'mean_health'].includes(key)) return `${whole.format(value * 100)}%`
    if (['cash', 'available_now', 'debt', 'spending', 'revenue'].includes(key)) return usd.format(value)
    return whole.format(value)
  }
  return String(value)
}
const caption = key => GROUPS[key] ?? capitalise(key.replaceAll('_', ' '))

function Countdown({ status, onHandoff }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.ceil(Math.max(0, (status.remaining_seconds ?? status.wait_seconds ?? 0) - Math.max(0, now - status.receivedAt) / 1000))
  return (
    <div className="nx-gov-actions">
      <span aria-label="Provider quota countdown">{seconds > 0 ? `${seconds}s remaining` : 'Waiting for server confirmation'}</span>
      {onHandoff && <button type="button" onClick={() => onHandoff(status.week)}>Switch to fixed rules now</button>}
    </div>
  )
}

export function GovernmentSummary({ arm, onInspect, onHandoff, notice, history = false }) {
  const status = arm.governmentStatus
  const last = arm.governmentReviews.at(-1)
  if (!arm.governmentComparison) return null
  if (!arm.government) return <p>Fixed rules · 0 AI calls</p>
  const provider = PROVIDERS[arm.government.provider]?.name ?? arm.government.provider
  const waiting = pending.has(status?.status)
  const previousAI = arm.governmentReviews.findLast(review => review.status !== 'handoff' && review.decision != null)?.week
  return (
    <div className="nx-government nx-gov-summary">
      <p>{provider} · {arm.government.model}</p>
      <p className="nx-gov-status" role="status">
        {waiting && <i className="nx-gov-pulse" aria-hidden="true" />}
        {status ? `Week ${status.week} · ${statusNames[status.status] ?? 'Review updated'}` : 'First review in week 15'}
        {status?.message && <small>{status.message}</small>}
        {arm.governmentHandoff != null && <small>Fixed since week {arm.governmentHandoff}. {previousAI != null ? `Last AI decision in week ${previousAI}.` : 'Opening rules continue.'}</small>}
        {status?.status === 'connection_error' && <small>Start a new run with working provider access to resume AI calls.</small>}
      </p>
      {notice && <p role="status">{notice}</p>}
      {status?.status === 'rate_wait' && <Countdown status={status} onHandoff={onHandoff} />}
      {status?.calls != null && <p>{status.calls} calls so far · {status.attempts ?? 0} attempts this review</p>}
      {status?.usage && <details><summary>Reported token usage</summary><Readings data={status.usage} /></details>}
      {status?.quota && <details><summary>Reported quota</summary><Readings data={status.quota} /></details>}
      {last && <button type="button" onClick={() => onInspect(last.week)}>Inspect week {last.week} review</button>}
      {history && arm.governmentReviews.length > 1 && (
        <details><summary>All reviews ({arm.governmentReviews.length})</summary>
          <ul className="nx-gov-history">
            {arm.governmentReviews.map(review => <li key={review.week}><button type="button" onClick={() => onInspect(review.week)}>
              Week {review.week} · {statusNames[review.status] ?? review.status}
            </button></li>)}
          </ul>
        </details>
      )}
    </div>
  )
}

function Readings({ data, codes }) {
  if (!data || !Object.keys(data).length) return <p>Unobserved</p>
  return (
    <dl className="nx-gov-readings">{Object.entries(data).map(([key, value]) => (
      <div key={key}><dt>{caption(key)}</dt>
        <dd>{value && typeof value === 'object' ? (
          Array.isArray(value) ? <ul>{value.map((item, index) => <li key={index}>{typeof item === 'object' && item ? <Readings data={item} /> : format(item)}</li>)}</ul> : <Readings data={value} />
        ) : reading(value, key, codes)}</dd>
      </div>
    ))}</dl>
  )
}

function reading(value, key, codes) {
  if (key === 'public_shortfall_reason' && value != null && codes) {
    const reason = Object.keys(codes).find(name => codes[name] === value)
    if (reason) return caption(reason)
  }
  return format(value, key)
}

function Definitions({ legend }) {
  if (!legend) return null
  if (typeof legend === 'string') return <p>{legend}</p>
  return (
    <details className="nx-gov-definitions">
      <summary>How to read these numbers</summary>
      {Object.entries(legend).map(([key, value]) => (
        value && typeof value === 'object'
          ? <details key={key}><summary>{caption(key)}</summary><Readings data={value} /></details>
          : <p key={key}>{format(value)}</p>
      ))}
    </details>
  )
}

export function PolicyReadings({ rules }) {
  if (!rules || !Object.keys(rules).length) return <p>No changes</p>
  return <dl className="nx-gov-readings">{Object.entries(rules).map(([key, value]) => (
    <div key={key}><dt>{capitalise(leverName(key))}</dt><dd>{leverValuePhrase(key, value)}</dd></div>
  ))}</dl>
}

function periodLabel(period) {
  return `Weeks ${period.from_week}–${period.to_week}${period.weeks != null ? ` · ${period.weeks} weeks observed` : ''}`
}

function Period({ period }) {
  if (!period) return <p>No observations for this period yet.</p>
  return (
    <div className="nx-gov-evidence">
      <p><strong>{periodLabel(period)}</strong></p>
      <Definitions legend={period.read_as} />
      <details open><summary>Households and groups</summary><Readings data={period.town} /><Readings data={period.groups} /></details>
      <details open><summary>Treasury recorded in this period</summary><Readings data={period.treasury} /></details>
      <details><summary>Food prices, purchases and output</summary><Readings data={period.food} codes={period.read_as?.public_shortfall_codes} /></details>
      <details><summary>Businesses by sector</summary><Readings data={period.sectors} /></details>
    </div>
  )
}

export function ReviewDetails({ arm, week, onWeek, onClose }) {
  const review = arm.governmentReviews.find(item => item.week === week)
  if (!review) return null
  const { report, decision } = review
  const followup = arm.governmentFollowups[week] ?? review.followup
  return (
    <GovernmentDialog label={`${arm.label} government review`} onClose={onClose}>
      {close => (
        <>
          <nav className="nx-gov-bar"><button type="button" data-initial-focus onClick={close}>‹ Back</button><span>{arm.label}</span></nav>
          <div className="nx-gov-body nx-gov-evidence">
            <h2>Government review · Week {week}</h2>
            <label className="nx-gov-field">Review week
              <select value={week} onChange={event => onWeek(Number(event.target.value))}>
                {arm.governmentReviews.map(item => <option key={item.week} value={item.week}>{item.week} · {statusNames[item.status] ?? item.status}</option>)}
              </select>
            </label>
            <p><strong>{statusNames[review.status] ?? review.status}</strong> · {review.attempts ?? 0} attempts · {review.calls ?? 0} total calls</p>
            {review.message && <p>{review.message}</p>}
            {decision && (
              <section className="nx-gov-decision">
                <h3>Public explanation</h3><p>{decision.reason}</p>
                <h4>What it expected</h4><p>{decision.expected}</p>
                <h4>Who or what was at risk</h4><p>{decision.risk}</p>
                <h4>Evidence cited</h4>
                <ul>{decision.evidence?.map(path => {
                  const value = path.split('.').reduce((source, segment) => source && Object.hasOwn(source, segment) ? source[segment] : undefined, report)
                  return <li key={path}>{path.split('.').map(caption).join(' / ')} · {format(value, path.split('.').at(-1))}</li>
                })}</ul>
              </section>
            )}
            <details><summary>Rules before the decision</summary><PolicyReadings rules={report?.policy} /></details>
            <details open><summary>Proposed policy changes</summary><PolicyReadings rules={decision?.changes} /></details>
            <details open><summary>Changes applied{review.effective_week != null ? ` from week ${review.effective_week}` : ''}</summary><PolicyReadings rules={review.applied} /></details>
            {review.rejections?.length > 0 && <details open><summary>Rejected attempts ({review.rejections.length})</summary>
              <ol>{review.rejections.map((rejection, index) => <li key={index}>
                Attempt {rejection.attempt ?? index + 1} · {caption(rejection.code ?? 'invalid')}
                {rejection.proposed && <PolicyReadings rules={rejection.proposed} />}
              </li>)}</ol>
            </details>}
            <details open><summary>Observed before the decision</summary><Period period={report} /></details>
            <details><summary>One-week funding forecast</summary><Readings data={report?.budget} /></details>
            <details open><summary>What followed</summary><Period period={followup} /></details>
            <details><summary>Reported usage and quotas</summary><Readings data={review.usage} /><Readings data={review.quota} /></details>
            <details><summary>Full report and public answer</summary>
              <h3>Instructions</h3><pre>{review.system || 'Unobserved'}</pre>
              <h3>Report</h3><pre>{JSON.stringify(report ?? null, null, 2)}</pre>
              <h3>Public answer</h3><pre>{JSON.stringify(decision ?? null, null, 2)}</pre>
            </details>
          </div>
        </>
      )}
    </GovernmentDialog>
  )
}

function firstDecisionDifference(arms) {
  const weeks = [...new Set(arms.flatMap(arm => arm.governmentReviews.map(review => review.week)))].sort((a, b) => a - b)
  for (const week of weeks) {
    const records = arms.map(arm => arm.governmentReviews.find(review => review.week === week))
    const applied = records.map(review => review?.applied ?? {})
    if (applied.some(rule => !samePolicyValue(rule, applied[0]))) return { week, changed: records.map((review, i) => review && Object.keys(applied[i]).length ? i : null).filter(i => i != null) }
  }
  return null
}

export function GovernmentResults({ arms, onInspect }) {
  const [from, setFrom] = useState(null)
  const [group, setGroup] = useState('')
  if (!arms.every(arm => arm.governmentComparison)) return null
  const shared = arms[0]?.governmentPeriods.filter(period => arms.every(arm => arm.governmentPeriods.some(item => item.from_week === period.from_week && item.to_week === period.to_week))) ?? []
  const alignment = shared.find(period => period.from_week === from) ?? shared.at(-1)
  const split = firstDecisionDifference(arms)
  return (
    <section className="nx-government nx-gov-results" aria-label="Government comparison">
      <h3>Compare governments</h3>
      {split ? <div className="nx-gov-actions"><strong>First differing policy decision · Week {split.week}</strong>
        {split.changed.map(index => <button type="button" key={index} onClick={() => onInspect(index, split.week)}>Inspect {arms[index].label} decision</button>)}
      </div> : <p>The review record shows no differing enacted decision yet.</p>}
      {alignment && (
        <div className="nx-gov-pair">
          <label className="nx-gov-field">Aligned period
            <select value={alignment.from_week} onChange={event => setFrom(Number(event.target.value))}>
              {shared.map(period => <option key={period.from_week} value={period.from_week}>{periodLabel(period)}</option>)}
            </select>
          </label>
          <label className="nx-gov-field">Inspect a group
            <select value={group} onChange={event => setGroup(event.target.value)}>
              <option value="">All households</option>
              {Object.entries(GROUPS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="nx-gov-comparison">
        {arms.map((arm, index) => {
          const period = arm.governmentPeriods.find(item => item.from_week === alignment?.from_week && item.to_week === alignment?.to_week)
          const last = arm.governmentReviews.at(-1)
          const missed = arm.governmentReviews.filter(review => review.status === 'missed').length
          return (
            <article key={arm.label} style={{ '--town-color': arm.color }}>
              <h4>{arm.label}</h4>
              <p>{arm.government?.profile?.objective || 'Fixed rules'}</p>
              {arm.government?.profile?.favor?.length > 0 && <p>Favors {arm.government.profile.favor.map(item => GROUPS[item]).join(', ')}</p>}
              {period && <>
                <Readings data={group ? period.groups?.[group] : period.town} />
                <details><summary>Actual treasury flows and balances</summary><Readings data={period.treasury} /></details>
                <details><summary>Actual food spending and delivery</summary><Readings data={period.food} codes={period.read_as?.public_shortfall_codes} /></details>
              </>}
              {last && <button type="button" onClick={() => onInspect(index, last.week)}>Week {last.week} · {statusNames[last.status] ?? last.status}</button>}
              {missed > 0 && <p>{missed} missed {missed === 1 ? 'review' : 'reviews'}</p>}
              {arm.governmentHandoff != null && <p>Fixed since week {arm.governmentHandoff}</p>}
            </article>
          )
        })}
      </div>
      <Definitions legend={alignment?.read_as} />
      {alignment && group && <p>Groups can overlap. Unobserved values are missing readings.</p>}
    </section>
  )
}
