import { useEffect, useState } from 'react'
import { capitalise, leverName, leverValuePhrase } from '../catalog.js'
import { samePolicyValue } from '../live/plan.js'
import { GROUPS, PROVIDERS } from './profile.js'
import { comparisonRows, format, periodLabel } from './measurements.js'
import GovernmentDialog from './GovernmentDialog.jsx'
import './government.css'

const statusNames = {
  queued: 'Queued for the provider', waiting: 'Waiting for the model', retrying: 'Retrying this review',
  invalid: 'The proposal was rejected', rate_wait: 'Waiting for provider quota', connection_error: 'Provider access failed',
  missed: 'Review missed', held: 'Chose to keep the rules', enacted: 'Policy changes enacted', handoff: 'Switched to fixed rules',
}
const pending = new Set(['queued', 'waiting', 'retrying', 'invalid', 'rate_wait'])
const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`
const recorded = data => data && Object.keys(data).length > 0
const caption = key => GROUPS[key] ?? capitalise(key.replaceAll('_', ' '))

function Countdown({ status, onHandoff }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const duration = status.remaining_seconds ?? status.wait_seconds ?? 0
  const seconds = Math.ceil(Math.max(0, duration - Math.max(0, now - status.receivedAt) / 1000))
  return (
    <div className="nx-gov-wait">
      <progress aria-label="Seconds left in this wait" max={Math.max(duration, 1)} value={seconds} />
      <span aria-label="Provider quota countdown">{seconds > 0 ? `${seconds}s remaining` : 'Waiting for server confirmation'}</span>
      <p>This town is paused. Switching keeps its current rules for the rest of the run.</p>
      {onHandoff && <button type="button" onClick={() => onHandoff(status.week)}>Switch to fixed rules now</button>}
    </div>
  )
}

function lastDecision(arm) {
  return arm.governmentReviews.findLast(review => ['enacted', 'held'].includes(review.status))?.week
}

export function GovernmentSummary({ arm, onInspect, onHandoff, notice, history = false }) {
  const status = arm.governmentStatus
  const last = arm.governmentReviews.at(-1)
  if (!arm.governmentComparison) return null
  if (!arm.government) return <p>Fixed rules · 0 AI calls</p>
  const provider = PROVIDERS[arm.government.provider]?.name ?? arm.government.provider
  const waiting = pending.has(status?.status)
  const previousAI = lastDecision(arm)
  return (
    <div className="nx-government nx-gov-summary">
      <p>{provider} · {arm.government.model}</p>
      <p className="nx-gov-status" role="status">
        {waiting && <i className="nx-gov-pulse" aria-hidden="true" />}
        {status ? `Week ${status.week} · ${statusNames[status.status] ?? 'Review updated'}` : 'First review in week 15'}
        {status?.message && <small>{status.message}</small>}
        {arm.governmentHandoff != null && <small>Fixed since week {arm.governmentHandoff}. {previousAI != null ? `Last AI decision in week ${previousAI}.` : 'Opening rules continue.'}</small>}
        {last?.status === 'connection_error' && <small>Fixed rules continue. Start a new run with working provider access to resume AI calls.</small>}
      </p>
      {notice && <p role="status">{notice}</p>}
      {status?.status === 'rate_wait' && <Countdown status={status} onHandoff={onHandoff} />}
      {status?.calls != null && <p>{count(status.calls, 'call')} so far · {count(status.attempts ?? 0, 'attempt')} this review</p>}
      {recorded(status?.usage) && <details><summary>Reported token usage</summary><Readings data={status.usage} /></details>}
      {recorded(status?.quota) && <details><summary>Reported quota</summary><Readings data={status.quota} /></details>}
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

function Readings({ data, codes, money = false }) {
  if (!data || !Object.keys(data).length) return <p>Unobserved</p>
  return (
    <dl className="nx-gov-readings">{Object.entries(data).map(([key, value]) => (
      <div key={key}><dt>{caption(key)}</dt>
        <dd>{value && typeof value === 'object' ? (
          Array.isArray(value) ? <ul>{value.map((item, index) => <li key={index}>{typeof item === 'object' && item ? <Readings data={item} /> : format(item)}</li>)}</ul> : <Readings data={value} money={money} />
        ) : reading(value, key, codes, money)}</dd>
      </div>
    ))}</dl>
  )
}

function reading(value, key, codes, money) {
  if (key === 'public_shortfall_reason' && value != null && codes) {
    const reason = Object.keys(codes).find(name => codes[name] === value)
    if (reason) return caption(reason)
  }
  return format(value, key, money)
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

function OutcomeTable({ columns, periods, group, label }) {
  const sections = comparisonRows(periods, group)
  if (!sections.length) return null
  return (
    <div className="nx-gov-outcomes">
      <div className="nx-gov-scroll" tabIndex={columns.length > 2 ? 0 : undefined}>
        <table aria-label={label} style={{ '--town-count': columns.length }}>
          <thead><tr>
            <th scope="col">Measure</th>
            {columns.map(column => <th key={column.label} scope="col" style={{ '--town-color': column.color }}>{column.label}</th>)}
          </tr></thead>
          {sections.map(({ title, measures }) => (
            <tbody key={title}>
              <tr><th scope="rowgroup" colSpan={columns.length + 1}>{caption(title)}</th></tr>
              {measures.map(({ key, label: name, cells, money }) => {
                const peak = Math.max(0, ...cells)
                const comparable = peak > 0 && cells.every(value => value != null && value >= 0)
                return <tr key={key}>
                  <th scope="row">{name}</th>
                  {cells.map((value, i) => (
                    <td key={columns[i].label}>
                      {format(value, key, money)}
                      {comparable && <span aria-hidden="true" style={{ background: columns[i].color, width: `${100 * value / peak}%` }} />}
                    </td>
                  ))}
                </tr>
              })}
            </tbody>
          ))}
        </table>
      </div>
      <p className="nx-gov-note">Counts are weekly averages. Bars compare values within each row. Unobserved means a reading is missing.</p>
    </div>
  )
}

function Period({ period }) {
  if (!period) return <p>No observations for this period yet.</p>
  return (
    <div className="nx-gov-evidence">
      <p><strong>{periodLabel(period)}</strong></p>
      <Definitions legend={period.read_as} />
      <details><summary>Households and groups</summary><Readings data={period.town} /><Readings data={period.groups} /></details>
      <details open>
        <summary>Treasury recorded in this period</summary>
        {period.treasury && <Readings money data={Object.fromEntries(Object.entries(period.treasury).filter(([key]) => ['spending', 'revenue', 'available_now', 'debt'].includes(key)))} />}
        <details><summary>All treasury entries</summary>
          <Readings money data={Object.fromEntries(Object.entries(period.treasury ?? {}).filter(([key]) => !['spending', 'revenue', 'available_now', 'debt'].includes(key)))} />
        </details>
      </details>
      <details><summary>Food prices, purchases and output</summary><Readings data={period.food} codes={period.read_as?.public_shortfall_codes} /></details>
      <details><summary>Businesses by sector</summary><Readings data={period.sectors} /></details>
    </div>
  )
}

function Exchange({ review }) {
  const sent = review.attempts !== 0
  return <details>
    <summary>Full report and public answer</summary>
    {sent ? <>
      <h3>Instructions</h3><pre>{review.system || 'Unobserved'}</pre>
      <h3>Report sent to the provider</h3><pre>{JSON.stringify(review.request_report ?? review.report ?? null, null, 2)}</pre>
      {review.correction && <><h3>Correction on the second attempt</h3><pre>{review.correction}</pre></>}
    </> : <p>No request was sent.</p>}
    {(!sent || review.request_report) && <><h3>Complete town report</h3><pre>{JSON.stringify(review.report ?? null, null, 2)}</pre></>}
    <h3>Public answer</h3>
    {review.decision ? <pre>{JSON.stringify(review.decision, null, 2)}</pre> : <p>No valid answer was received.</p>}
  </details>
}

function Forecast({ title, budget }) {
  if (!budget) return null
  return (
    <details>
      <summary>{title}</summary>
      <p>Estimated cash needs for one week. See the following period for actual payments.</p>
      <Readings money data={budget} />
    </details>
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
            <p><strong>{statusNames[review.status] ?? review.status}</strong> · {count(review.attempts ?? 0, 'attempt')} · {count(review.calls ?? 0, 'total call')}</p>
            {review.message && <p>{review.message}</p>}
            {decision && (
              <section className="nx-gov-decision">
                <h3>Public explanation</h3><p>{decision.reason}</p>
                <h4>What it expected</h4><p>{decision.expected}</p>
                <h4>Who or what was at risk</h4><p>{decision.risk}</p>
                <h4>Evidence cited</h4>
                <ul>{decision.evidence?.map(path => {
                  const value = path.split('.').reduce((source, segment) => source && Object.hasOwn(source, segment) ? source[segment] : undefined, review.request_report ?? report)
                  return <li key={path}>{path.split('.').map(caption).join(' / ')} · {format(value, path.split('.').at(-1), path.startsWith('treasury.'))}</li>
                })}</ul>
              </section>
            )}
            <details><summary>Rules before the decision</summary><PolicyReadings rules={report?.policy} /></details>
            {decision && <details><summary>Proposed policy changes</summary><PolicyReadings rules={decision.changes} /></details>}
            <details open><summary>Changes applied{review.status === 'enacted' && review.effective_week != null ? ` from week ${review.effective_week}` : ''}</summary><PolicyReadings rules={review.applied} /></details>
            {review.rejections?.length > 0 && <details open><summary>Rejected attempts ({review.rejections.length})</summary>
              <ol>{review.rejections.map((rejection, index) => <li key={index}>
                Attempt {rejection.attempt ?? index + 1} · {caption(rejection.code ?? 'invalid')}
                {recorded(rejection.proposed) && <PolicyReadings rules={rejection.proposed} />}
                <Forecast title="Funding check for this rejected plan" budget={rejection.proposal_budget} />
              </li>)}</ol>
            </details>}
            <Forecast title="Forecast under the opening rules" budget={report?.budget} />
            {recorded(decision?.changes) && <Forecast title="Forecast with the proposed changes" budget={review.proposal_budget} />}
            {report && followup && <section>
              <h3>Before and after week {week}</h3>
              <p className="nx-gov-note">The town kept changing. These observations alone cannot tell us what caused the difference.</p>
              <OutcomeTable label="Before and after this review" periods={[report, followup]} group={arm.government?.profile?.favor?.[0]}
                columns={[{ label: 'Before', color: '#4d6a83' }, { label: 'After', color: arm.color ?? '#ba621f' }]} />
            </section>}
            <details open><summary>Observed before the decision</summary><Period period={report} /></details>
            <details open><summary>What followed</summary><Period period={followup} /></details>
            <details><summary>Reported usage and quotas</summary><Readings data={review.usage} /><Readings data={review.quota} /></details>
            <Exchange review={review} />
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
    if (applied.some(rule => !samePolicyValue(rule, applied[0]))) {
      const decisions = records.flatMap((review, i) => ['held', 'enacted'].includes(review?.status) ? [i] : [])
      return { week, decisions }
    }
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
  const periods = alignment && arms.map(arm => arm.governmentPeriods.find(item => item.from_week === alignment.from_week && item.to_week === alignment.to_week))
  const differentStart = arms.some(arm => !samePolicyValue(arm.setup?.initial_policy, arms[0].setup?.initial_policy))
  return (
    <section className="nx-government nx-gov-results" aria-label="Government comparison">
      <h3>Compare governments</h3>
      {differentStart && <p>These towns started with different rules. Their outcomes can reflect those differences too.</p>}
      {split ? <div className="nx-gov-actions"><strong>First differing policy decision · Week {split.week}</strong>
        {split.decisions.map(index => <button type="button" key={index} onClick={() => onInspect(index, split.week)}>Inspect {arms[index].label} decision</button>)}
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
      {periods && <>
        {group && <p className="nx-gov-note">{group === 'private_grocers'
          ? 'Independent grocers are businesses. Counts cover active shops and exclude the public grocer.'
          : 'Households can belong to more than one group. They also count toward town totals.'}</p>}
        <OutcomeTable label="Town and group outcomes" columns={arms} periods={periods} group={group} />
        <Definitions legend={alignment.read_as} />
      </>}
      <div className="nx-gov-comparison">
        {arms.map((arm, index) => {
          const period = periods?.[index]
          const last = arm.governmentReviews.at(-1)
          const lastAI = lastDecision(arm)
          const missed = arm.governmentReviews.filter(review => review.status === 'missed').length
          return (
            <article key={arm.label} style={{ '--town-color': arm.color }}>
              <h4>{arm.label}</h4>
              <p>{arm.government?.profile?.objective || 'Fixed rules'}</p>
              {arm.government?.profile?.favor?.length > 0 && <p>Favors {arm.government.profile.favor.map(item => GROUPS[item]).join(', ')}</p>}
              {arm.government && <p>{PROVIDERS[arm.government.provider]?.name ?? arm.government.provider} · {arm.government.model}</p>}
              {arm.government && <p>{lastAI != null ? `Last AI decision in week ${lastAI}.` : 'No AI decision took effect.'} {count(last?.calls ?? 0, 'call')}.</p>}
              {last && <button type="button" onClick={() => onInspect(index, last.week)}>Week {last.week} · {statusNames[last.status] ?? last.status}</button>}
              {missed > 0 && <p>{missed} missed {missed === 1 ? 'review' : 'reviews'}</p>}
              {arm.governmentHandoff != null && <p>Fixed since week {arm.governmentHandoff}</p>}
              {last?.status === 'connection_error' && <p>Access failed in week {last.week}. The rules stayed fixed.</p>}
              {period && <details>
                <summary>All measurements for {arm.label}</summary>
                {group && <Readings data={period.groups?.[group]} />}
                <Readings data={period.town} />
                <details><summary>Actual treasury flows and balances</summary><Readings money data={period.treasury} /></details>
                <details><summary>Actual food spending and delivery</summary><Readings data={period.food} codes={period.read_as?.public_shortfall_codes} /></details>
                <details><summary>Businesses by sector</summary><Readings data={period.sectors} /></details>
              </details>}
            </article>
          )
        })}
      </div>
    </section>
  )
}
