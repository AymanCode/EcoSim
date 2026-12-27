import { samePolicyValue } from '../live/plan.js'
// Read-side helpers over arms from session.js: align towns by tick and look
// values up "as of" a tick (the last recorded tick at or before it). An arm's
// inner arrays are shared and append-only (see session.js): these helpers only
// read them.
import { COUNTED_EVERY_5, DEFAULT_POLICY, LEVER_GROUPS, WARMUP_TICKS } from '../catalog.js'

// Index of the last entry in the ascending `ticks` that is <= tick, or -1.
function indexAtOrBefore(ticks, tick) {
  let lo = 0
  let hi = ticks.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (ticks[mid] <= tick) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

export function commonTicks(arms) {
  if (!arms?.length) return []
  const [first, ...rest] = arms
  const others = rest.map(arm => new Set(arm.ticks))
  return first.ticks.filter(tick => others.every(set => set.has(tick)))
}

export function valueAt(arm, key, tick) {
  const index = indexAtOrBefore(arm?.ticks ?? [], tick)
  if (index < 0) return null
  return arm.series?.[key]?.[index] ?? null
}

export function snapshotAt(arm, tick) {
  const index = indexAtOrBefore(arm?.ticks ?? [], tick)
  if (index < 0) return null
  return arm.snapshots?.[arm.ticks[index]] ?? null
}

// [{ tick, value }] through `tick`; a missing value stays null.
export function seriesUpTo(arm, key, tick) {
  const index = indexAtOrBefore(arm?.ticks ?? [], tick)
  const values = arm?.series?.[key] ?? []
  const points = []
  for (let i = 0; i <= index; i += 1) points.push({ tick: arm.ticks[i], value: values[i] ?? null })
  return points
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value)

// Counted-every-5-weeks figures (COUNTED_EVERY_5) repeat between counts; the
// frame's `wealthAsOfTick` names the week of the count. A recorded week shows
// a new count when the figure changed or `wealthAsOfTick` moved (a recount can
// repeat the value); the first recorded week does too.
const COUNTED = new Set(COUNTED_EVERY_5)
const AS_OF = 'wealthAsOfTick'

function isCount(arm, key, index) {
  if (index === 0) return true
  const values = arm.series?.[key] ?? []
  const asOf = arm.series?.[AS_OF] ?? []
  return (values[index] ?? null) !== (values[index - 1] ?? null) || (asOf[index] ?? null) !== (asOf[index - 1] ?? null)
}

// The week a count shown at recorded index `index` was made: the server's
// `wealthAsOfTick` when the frame carries it, so a missing or late week cannot
// move it; else the recorded week that first showed it.
function countWeek(arm, key, index) {
  const asOf = arm.series?.[AS_OF]?.[index]
  if (isNumber(asOf)) return asOf
  let at = index
  while (!isCount(arm, key, at)) at -= 1
  return arm.ticks[at]
}

// A figure as of `tick`, with the week it describes: { value, asOfTick }. For
// a COUNTED_EVERY_5 key that is the last count at or before `tick` (at week 72,
// the week-70 count); for any other key, the last recorded week. Null when
// nothing is recorded yet or the value is missing.
export function countedAt(arm, key, tick) {
  const index = indexAtOrBefore(arm?.ticks ?? [], tick)
  if (index < 0) return null
  const value = arm.series?.[key]?.[index] ?? null
  if (value === null) return null
  return { value, asOfTick: COUNTED.has(key) ? countWeek(arm, key, index) : arm.ticks[index] }
}

// [{ tick, value }] at the weeks a figure was counted, through `tick`: what a
// chart draws. A COUNTED_EVERY_5 key has a point at each count, at the week it
// was made; any other key at every recorded week. Missing recorded readings
// remain null gaps, while unchanged valid carries are not extra samples.
export function countedSeriesUpTo(arm, key, tick) {
  const index = indexAtOrBefore(arm?.ticks ?? [], tick)
  const values = arm?.series?.[key] ?? []
  const counted = COUNTED.has(key)
  const points = []
  for (let i = 0; i <= index; i += 1) {
    const value = values[i] ?? null
    if (!isNumber(value)) points.push({ tick: arm.ticks[i], value: null })
    else if (!counted) points.push({ tick: arm.ticks[i], value })
    else if (isCount(arm, key, i)) {
      const countedWeek = countWeek(arm, key, i)
      // A resumed carry must not be backdated across a real missing reading.
      // Keep its arrival week in that case; ordinary counts keep their date.
      const recovering = i > 0 && !isNumber(values[i - 1]) && arm.ticks[i - 1] >= countedWeek
      const week = recovering ? arm.ticks[i] : countedWeek
      if (points.length && points[points.length - 1].tick === week) points[points.length - 1] = { tick: week, value }
      else points.push({ tick: week, value })
    }
  }
  return points
}

// Whether any town recorded a value of `key` in any week. An older recording
// that never carried a number reads "Not measured in this run", never zero.
export function everMeasured(arms, key) {
  return (arms ?? []).some(arm => (arm?.series?.[key] ?? []).some(isNumber))
}

// { min, max } of every town's recorded values of `key` after warm-up, up to
// `tick`; null during warm-up or when none was measured. A COUNTED_EVERY_5
// number spans its counts made after warm-up, so the week-10 count that the
// frames of weeks 11 to 14 still carry is left out, as the charts leave it out.
export function rangeSoFar(arms, key, tick) {
  let min = Infinity
  let max = -Infinity
  if (COUNTED.has(key)) {
    for (const arm of arms ?? []) {
      for (const point of countedSeriesUpTo(arm, key, tick)) {
        if (point.tick <= WARMUP_TICKS || !isNumber(point.value)) continue
        min = Math.min(min, point.value)
        max = Math.max(max, point.value)
      }
    }
    return min <= max ? { min, max } : null
  }
  for (const arm of arms ?? []) {
    const values = arm?.series?.[key] ?? []
    for (let i = indexAtOrBefore(arm?.ticks ?? [], tick); i >= 0 && arm.ticks[i] > WARMUP_TICKS; i -= 1) {
      if (!isNumber(values[i])) continue
      min = Math.min(min, values[i])
      max = Math.max(max, values[i])
    }
  }
  return min <= max ? { min, max } : null
}

// The sum of a weekly figure over every recorded week up to `tick` (loans
// written off so far). A missing weekly contribution makes the total unknown,
// including after later readings resume. Null before the first recorded week.
export function cumulativeUpTo(arm, key, tick) {
  const values = arm?.series?.[key] ?? []
  const index = indexAtOrBefore(arm?.ticks ?? [], tick)
  if (index < 0) return null
  let sum = 0
  for (let i = index; i >= 0; i -= 1) {
    if (!isNumber(values[i])) return null
    sum += values[i]
  }
  return sum
}

// The town-wide event counts (session.js `eventCounts`) for each of the
// `weeks` weeks ending at `tick`, oldest first: [{ tick, [key]: n }]. A week
// with no counts (not recorded, or before week 1) reads null, never zero.
export function weeklyCounts(arm, keys, tick, weeks = 26) {
  const last = Math.floor(Number(tick))
  if (!(last >= 1)) return []
  const rows = []
  for (let week = Math.max(1, last - weeks + 1); week <= last; week += 1) {
    const counts = arm?.eventCounts?.[week]
    const row = { tick: week }
    for (const key of keys ?? []) row[key] = isNumber(counts?.[key]) ? counts[key] : null
    rows.push(row)
  }
  return rows
}

// The open firms by how they are doing, from the curated counts:
// { growing, steady, struggling }, or null when any count is missing.
export function firmStatesAt(arm, tick) {
  const growing = valueAt(arm, 'firmsGrowing', tick)
  const steady = valueAt(arm, 'firmsSteady', tick)
  const struggling = valueAt(arm, 'firmsStruggling', tick)
  return [growing, steady, struggling].every(isNumber) ? { growing, steady, struggling } : null
}

export function compareAt(arms, key, tick) {
  const first = arms?.length ? valueAt(arms[0], key, tick) : null
  return (arms ?? []).map((arm, i) => {
    const value = valueAt(arm, key, tick)
    const deltaVsFirst = i === 0 || value == null || first == null ? null : value - first
    return { label: arm.label, color: arm.color, value, deltaVsFirst }
  })
}

// Index in `arm.ticks` of the last recorded week at or before `tick`, or -1.
export function tickIndexAt(arm, tick) {
  return indexAtOrBefore(arm?.ticks ?? [], tick)
}

// Index in `arm.events` (tick order) of the newest event at or before `tick`, or -1.
export function eventIndexAt(arm, tick) {
  const events = arm?.events ?? []
  let lo = 0
  let hi = events.length - 1
  let last = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (events[mid].tick <= tick) {
      last = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return last
}

// Events at or before `tick`, newest first; `limit` caps the count.
export function eventsUpTo(arm, tick, limit = Infinity) {
  const events = arm?.events ?? []
  const out = []
  for (let i = eventIndexAt(arm, tick); i >= 0 && out.length < limit; i -= 1) out.push(events[i])
  return out
}

// The events recorded for exactly `tick`, in arrival order.
export function eventsAt(arm, tick) {
  const events = arm?.events ?? []
  const out = []
  for (let i = eventIndexAt(arm, tick); i >= 0 && events[i].tick === tick; i -= 1) out.push(events[i])
  return out.reverse()
}

// A policy change's value arrives as text ("wage_tax_rate=0.2"): a lever whose
// schema value is a number reads it back as one.
function leverValue(lever, value) {
  if (lever === 'food_price_ceiling' || lever === 'public_grocer') {
    if (typeof value !== 'string') return value
    try { return JSON.parse(value) } catch { return undefined }
  }
  if ((typeof DEFAULT_POLICY[lever] !== 'number' && lever !== 'food_credit_weekly_budget') || typeof value === 'number') return value
  const number = Number(value)
  return String(value).trim() !== '' && Number.isFinite(number) ? number : value
}

const sameValue = samePolicyValue

const policyHistory = new WeakMap()

function policyChangesAt(arm) {
  const events = arm?.policyChanges ?? []
  const decisions = arm?.governmentDecisionChanges ?? []
  if (!decisions.length) return events
  const cached = policyHistory.get(events)
  if (cached?.count === events.length && cached.decisions === decisions) return cached.changes
  const seen = new Set(decisions.map(change => `${change.tick}:${change.policy}`))
  const changes = [...events.filter(change => !seen.has(`${change.tick}:${change.policy}`)), ...decisions].sort((a, b) => a.tick - b.tick)
  policyHistory.set(events, { count: events.length, decisions, changes })
  return changes
}

// An observed weekly value supersedes earlier changes. Older recordings
// without a cap cannot tell us how many dollars the government authorized.
function groceryRuleAt(arm, tick, lever) {
  const isBudget = lever === 'food_credit_weekly_budget'
  const observations = (isBudget ? arm?.foodCreditBudgets : arm?.foodCreditStatuses) ?? {}
  const openingStatus = arm?.setup?.payment_food_credit_enabled ? 'on' : 'off'
  let value = arm?.setup?.initial_policy?.[lever] ?? (isBudget ? null : openingStatus)
  let snapshotTick = -Infinity
  for (const week of arm?.ticks ?? []) {
    if (week > tick) break
    if (Object.hasOwn(observations, week)) {
      value = observations[week]
      snapshotTick = week
    }
  }
  for (const change of policyChangesAt(arm)) {
    if (change.tick > tick) break
    if (change.policy === lever && change.tick > snapshotTick) value = leverValue(lever, change.value)
  }
  return value
}

// The rules a town has in force at `tick`: DEFAULT_POLICY, then the rules it
// was set up with, then every change the town hall made up to that week.
export function rulesAt(arm, tick) {
  const rules = { ...DEFAULT_POLICY }
  for (const [lever, value] of Object.entries(arm?.setup?.initial_policy ?? {})) {
    if (value !== undefined) rules[lever] = leverValue(lever, value)
  }
  for (const change of policyChangesAt(arm)) {
    if (change.tick > tick) break
    rules[change.policy] = leverValue(change.policy, change.value)
  }
  rules.food_credit_policy = groceryRuleAt(arm, tick, 'food_credit_policy')
  return rules
}

// Per lever, the town hall's last change up to `tick`: { changedAt, was }, the
// week and the value in force before that week. Changes of one lever in the
// same week read as one; a week that leaves the value as it was is no change.
function lastChanges(arm, tick) {
  const rules = rulesAt(arm, -Infinity)
  const history = {}
  for (const change of policyChangesAt(arm)) {
    if (change.tick > tick) break
    const lever = change.policy
    const value = leverValue(lever, change.value)
    const changes = history[lever] ?? (history[lever] = [])
    const last = changes[changes.length - 1]
    if (last?.changedAt !== change.tick && (lever === 'food_credit_weekly_budget' || lever === 'food_credit_policy')) {
      rules[lever] = groceryRuleAt(arm, change.tick - 1, lever)
    }
    if (last?.changedAt === change.tick) {
      if (sameValue(value, last.was)) changes.pop()
    } else if (!sameValue(value, rules[lever])) {
      changes.push({ changedAt: change.tick, was: rules[lever] ?? null })
    }
    rules[lever] = value
  }
  const last = {}
  for (const [lever, changes] of Object.entries(history)) if (changes.length) last[lever] = changes[changes.length - 1]
  return last
}

// Older recordings do not name every lever, and an assumed value could be wrong.
const names = (arm, lever) => arm?.policy?.[lever] !== undefined || arm?.setup?.initial_policy?.[lever] !== undefined
// A town on another payment sequence cannot charge the land tax.
const LISTED_WHEN = {
  land_tax: arm => (arm?.setup?.payment_sequence ?? 'income_first') === 'income_first' && names(arm, 'land_tax'),
  surplus_distribution: arm => names(arm, 'surplus_distribution'),
}

// The rules in force at `tick` in every town, by LEVER_GROUPS group:
// [{ group, same, rows: [{ lever, values, differs, changedAt, was, changes }] }].
// `values` holds each town's value in arm order and `differs` says whether any
// town's value differs from the first town's; `same` is true when no row
// differs. `changes` holds each town's last change of the lever up to `tick`,
// { changedAt, was } or null, for its own column; `changedAt` and `was` repeat
// the latest of them (null when no town changed the lever).
export function rulesTable(arms, tick) {
  const towns = arms ?? []
  const rules = towns.map(arm => rulesAt(arm, tick))
  const changes = towns.map(arm => lastChanges(arm, tick))
  return LEVER_GROUPS.map(({ id, levers }) => {
    const named = levers.filter(lever => !LISTED_WHEN[lever] || towns.some(LISTED_WHEN[lever]))
    const withBudget = named.flatMap(lever => lever === 'food_credit_policy' ? [lever, 'food_credit_weekly_budget'] : [lever])
    if (id === 'prices') withBudget.push(...['food_price_ceiling', 'public_grocer'].filter(lever => towns.some(arm => names(arm, lever))))
    const rows = withBudget.map(lever => {
      const values = lever === 'food_credit_weekly_budget'
        ? towns.map(arm => groceryRuleAt(arm, tick, lever))
        : rules.map(townRules => townRules[lever])
      const known = values.filter(value => value !== undefined && value !== null)
      const incomplete = lever === 'food_credit_weekly_budget' && known.length > 0 && known.length < values.length
      const own = changes.map(townChanges => townChanges[lever] ?? null)
      const latest = own.reduce((best, change) => (change && (!best || change.changedAt > best.changedAt) ? change : best), null)
      return {
        lever,
        values,
        differs: lever === 'food_credit_weekly_budget'
          ? known.some(value => !sameValue(value, known[0]))
          : values.some(value => !sameValue(value, values[0])),
        ...(lever === 'food_credit_weekly_budget' ? { incomplete } : {}),
        changedAt: latest?.changedAt ?? null,
        was: latest ? latest.was : null,
        changes: own,
      }
    })
    return { group: id, same: rows.every(row => !row.differs && !row.incomplete), rows }
  })
}

// The levers of `rules` whose value differs from `base` (DEFAULT_POLICY by
// default), with the value from `rules`.
export function rulesDiff(rules, base = DEFAULT_POLICY) {
  const diff = {}
  for (const [lever, value] of Object.entries(rules ?? {})) {
    const baseline = base?.[lever] ?? (lever === 'food_price_ceiling' || lever === 'public_grocer' ? null : undefined)
    if (!sameValue(value, baseline)) diff[lever] = value
  }
  return diff
}

// A tracked household's situation: 'home' (lost their home), 'work', 'look'
// (able to work, no job) or 'idle' (not able to work).
export function householdState(subject) {
  if (subject?.housingSecurity === false) return 'home'
  if (subject?.isEmployed) return 'work'
  if (subject?.canWork) return 'look'
  return 'idle'
}

// The newest event about one household at or before `tick`, or null.
export function latestEventFor(arm, householdId, tick) {
  const events = arm?.events ?? []
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (event.tick <= tick && event.householdId === householdId) return event
  }
  return null
}
