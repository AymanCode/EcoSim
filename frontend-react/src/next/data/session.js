// Turns frame-2 server messages, recorded (JSON Lines from
// scripts/record_session.py) or live, into one "arm" per town. A raw frame is
// never kept: `ingest` copies out what the Run screen reads and drops the rest.
//
// Kept per tick, because scrubbing goes back to any week:
//   - every `curated` figure, as one array per key (`series`, aligned to `ticks`);
//   - grocery benefit status and budget when the frame actually reported them;
//   - the open firms: id, name, sector, cash, staff, state, isBaseline;
//   - the tracked households: id, age, isEmployed, canWork, housingSecurity,
//     employer, employerCategory, wage, cash, rentArrears, unemploymentDuration
//     (cash is what they have saved, bank money included when the frame sends it);
//   - firms closed in the last year: id, name, sector, closedTick, lastStaff;
//   - the town-wide `eventCounts` (`eventCounts[tick]`).
// Kept across ticks: every event in tick order, the policy changes, a directory
// of every firm seen, the tracked households' profiles, the setup and the horizon.
// Kept as the latest value only: `policy`, the lever vector in force (the
// highest tick's `metrics.governmentPolicy`, null before any frame). A
// CONFIG_APPLIED merges the levers it applied into `policy` at once: the server
// has already set them, and the next frame carries the same values.
// Also kept: `receipts`, one per CONFIG in send order. A live client adds a
// 'sending' receipt as it sends (`addPendingConfig`); CONFIG_QUEUED and
// CONFIG_APPLIED fill it in, and a `CONFIG failed` error fails it
// (`failPendingConfig`). A recording's CONFIG replies make their own receipts.
// A receipt that changes is replaced, never edited, and so is the `receipts`
// array, so a reader memoised on either sees the change.
//
// Shared, append-only inner data. `ingest` grows an arm in place: `ticks`,
// every `series` array, `snapshots`, `eventCounts`, `events`, `policyChanges`,
// `profiles` and `firmDirectory` keep their identity from frame to frame (a
// late or repeated week is spliced into place). The live controller publishes
// shallow copies of each arm, so every copy shares these same objects. Treat
// them as shared: never edit them outside `ingest`, and memoise
// a reader on the frame revision when it needs to see corrections, or on `arm.ticks.length` (or the latest tick), never on their identity.
// Only `receipts` and `policy` are replaced when they change.

// A tick frame is the only server message with both `tick` and `metrics`.
export function isFrame(message) {
  return Boolean(message) && typeof message.tick === 'number' && Boolean(message.metrics) && !message.type
}

// JSON Lines -> { header, messages }. `messages` are the payloads of the
// `message` lines in wire order; `sent` lines and the footer are left out.
export function parseSession(text) {
  let header = null
  const messages = []
  const source = String(text ?? '')
  let start = 0
  let index = 0
  while (start < source.length) {
    const newline = source.indexOf('\n', start)
    const end = newline < 0 ? source.length : newline
    const line = source.slice(start, end)
    start = end + 1
    index += 1
    if (line[0] !== '{' && !line.trim()) continue
    let record
    try {
      record = JSON.parse(line)
    } catch (error) {
      throw new Error(`Recorded session line ${index} is not valid JSON: ${error.message}`, { cause: error })
    }
    if (record?.kind === 'header') header = record
    else if (record?.kind === 'message' && record.message) messages.push(record.message)
  }
  return { header, messages }
}

// The run screen can trust these histories to be written only by ingest.
const histories = new WeakMap()
const replayViews = new WeakSet()
let nextHistoryId = 0

export function sessionHistory(arm) {
  const history = histories.get(arm?.ticks)
  return history?.series === arm?.series && history?.snapshots === arm?.snapshots ? history : undefined
}

export function sceneArm(arm) {
  if (!sessionHistory(arm)) return arm
  const view = { ...arm }
  replayViews.add(view)
  return view
}

export function replayRevision(arm) {
  return replayViews.has(arm) ? sessionHistory(arm)?.rewrite : undefined
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value)
const numberOrNull = value => (isNumber(value) ? value : null)

// The setup keys SETUP_COMPLETE confirms; the recording's header is the fallback.
const WIRE_SETUP = ['initial_policy', 'seed', 'num_households', 'horizon_ticks', 'payment_sequence', 'payment_food_credit_enabled']

const pick = (source, keys) => {
  const out = {}
  for (const key of keys) out[key] = source?.[key] ?? null
  return out
}
const FIRM_FIELDS = ['id', 'name', 'sector', 'cash', 'staff', 'state', 'isBaseline']
const SUBJECT_FIELDS = [
  'id', 'age', 'isEmployed', 'canWork', 'housingSecurity', 'employer', 'employerCategory', 'wage', 'cash', 'rentArrears',
  'unemploymentDuration', 'health', 'happiness',
]
const CLOSED_FIELDS = ['id', 'name', 'sector', 'closedTick', 'lastStaff']
const list = value => (Array.isArray(value) ? value : [])

function registerFirm(directory, firm) {
  if (!firm || firm.id == null) return
  const known = directory.byId[firm.id] ?? {}
  const entry = {
    id: firm.id,
    name: firm.name ?? known.name ?? null,
    sector: firm.sector ?? known.sector ?? null,
    isBaseline: firm.isBaseline ?? known.isBaseline ?? (typeof firm.name === 'string' && firm.name.startsWith('Baseline')),
  }
  directory.byId[firm.id] = entry
  if (entry.name) directory.byName[entry.name] = entry
}

function parsePolicyText(text) {
  const raw = String(text ?? '')
  const at = raw.indexOf('=')
  if (at < 1) return null
  return { policy: raw.slice(0, at), value: raw.slice(at + 1) }
}

// First index in the ascending `values` (read through `get`) whose value is > limit.
function upperBound(values, limit, get = value => value) {
  let lo = 0
  let hi = values.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (get(values[mid]) <= limit) lo = mid + 1
    else hi = mid
  }
  return lo
}

function refreshHorizon(arm) {
  const last = arm.ticks.length ? arm.ticks[arm.ticks.length - 1] : 0
  arm.horizon = arm.horizonTick ?? numberOrNull(arm.setup.horizon_ticks) ?? last
}

// An empty town. `setup` is the recording's header setup, used until the
// server confirms its own.
export function createArm({ label, color, setup } = {}) {
  const arm = {
    label,
    color,
    setup: { ...(setup ?? {}) },
    horizon: 0,
    horizonTick: null,
    profiles: {},
    ticks: [],
    series: {},
    foodCreditBudgets: {},
    foodCreditStatuses: {},
    snapshots: {},
    eventCounts: {},
    events: [],
    policyChanges: [],
    firmDirectory: { byId: {}, byName: {} },
    policy: null,
    receipts: [],
    government: null,
    governmentComparison: false,
    governmentStatus: null,
    governmentHandoff: null,
    governmentReviews: [],
    governmentPeriods: [],
    governmentFollowups: {},
    governmentDecisionChanges: [],
  }
  histories.set(arm.ticks, { id: nextHistoryId++, series: arm.series, snapshots: arm.snapshots, rewrite: 0, revision: 0 })
  refreshHorizon(arm)
  return arm
}

// Receipt = { actionId, status: 'sending'|'queued'|'applied'|'failed', requested,
//             applied, rejected: { [lever]: reason }, effectiveTick, message }
function newReceipt(fields) {
  return {
    actionId: null, status: 'sending', requested: {}, applied: {}, rejected: {}, effectiveTick: null, message: null, ...fields,
  }
}

function replaceReceipt(arm, index, fields) {
  const receipt = { ...arm.receipts[index], ...fields }
  arm.receipts = arm.receipts.map((old, i) => (i === index ? receipt : old))
  return receipt
}

const oldestSending = arm => arm.receipts.findIndex(receipt => receipt.status === 'sending')
const plainObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {})

// A CONFIG the client is about to send: a 'sending' receipt at the end.
export function addPendingConfig(arm, levers) {
  const receipt = newReceipt({ requested: plainObject(levers) })
  arm.receipts = [...arm.receipts, receipt]
  return receipt
}

// A `CONFIG failed: <reason>` error answers the oldest CONFIG still waiting.
export function failPendingConfig(arm, message) {
  const index = oldestSending(arm)
  if (index < 0) return null
  return replaceReceipt(arm, index, { status: 'failed', message: String(message ?? '') })
}

// Match by actionId; else the oldest 'sending' receipt adopts it (the server
// answers in send order); else it is a receipt nobody here was waiting for.
function receiptIndex(arm, actionId) {
  const matched = actionId == null ? -1 : arm.receipts.findIndex(receipt => receipt.actionId === actionId)
  if (matched >= 0) return matched
  const adopted = oldestSending(arm)
  if (adopted >= 0) return adopted
  arm.receipts = [...arm.receipts, newReceipt({ actionId })]
  return arm.receipts.length - 1
}

function ingestReceipt(arm, message) {
  const actionId = message.actionId ?? null
  const index = receiptIndex(arm, actionId)
  const receipt = arm.receipts[index]
  if (message.type === 'CONFIG_QUEUED') {
    // Never step back from a final answer.
    if (receipt.status === 'sending' || receipt.status === 'queued') replaceReceipt(arm, index, { actionId, status: 'queued' })
    return
  }
  const applied = plainObject(message.applied)
  replaceReceipt(arm, index, {
    actionId,
    status: 'applied',
    requested: Object.keys(receipt.requested).length ? receipt.requested : plainObject(message.requested),
    applied,
    rejected: plainObject(message.rejected),
    effectiveTick: numberOrNull(message.effectiveTick),
    message: null,
  })
  // The server has set these levers already (while paused, no frame follows
  // until the town runs again), so the rules in force include them now.
  if (Object.keys(applied).length) arm.policy = { ...(arm.policy ?? arm.setup?.initial_policy ?? {}), ...applied }
}

function insertAtFrameWeek(items, tick, additions) {
  if (!additions.length) return
  if (!items.length || items[items.length - 1].tick <= tick) items.push(...additions)
  else items.splice(upperBound(items, tick, item => item.tick), 0, ...additions)
}

function ingestFrame(arm, frame) {
  const tick = frame.tick
  const curated = frame.curated ?? {}
  const { ticks, series } = arm
  const append = !ticks.length || tick > ticks[ticks.length - 1]
  const at = append ? ticks.length - 1 : upperBound(ticks, tick) - 1
  const repeated = !append && at >= 0 && ticks[at] === tick
  const history = sessionHistory(arm)
  if (history) {
    history.revision += 1
    if (!append) history.rewrite += 1
  }

  for (const key of Object.keys(curated)) {
    if (!series[key]) series[key] = new Array(ticks.length).fill(null)
  }
  if (append) {
    ticks.push(tick)
    for (const key of Object.keys(series)) series[key].push(numberOrNull(curated[key]))
  } else if (repeated) {
    for (const key of Object.keys(arm.series)) arm.series[key][at] = numberOrNull(curated[key])
    // A repeated tick (a legacy RESET replay) keeps its latest frame only.
    arm.events = arm.events.filter(event => event.tick !== tick)
    arm.policyChanges = arm.policyChanges.filter(change => change.tick !== tick)
  } else {
    const index = at + 1
    arm.ticks.splice(index, 0, tick)
    for (const key of Object.keys(arm.series)) arm.series[key].splice(index, 0, numberOrNull(curated[key]))
  }
  // The rules in force are the highest tick's; a late older week leaves them be.
  const policy = frame.metrics?.governmentPolicy
  const budget = policy?.food_credit_weekly_budget
  const foodStatus = policy?.food_credit_policy
  arm.foodCreditBudgets ??= {}
  arm.foodCreditStatuses ??= {}
  if (typeof budget === 'number' && Number.isFinite(budget) && budget >= 0) arm.foodCreditBudgets[tick] = budget
  else delete arm.foodCreditBudgets[tick]
  if (foodStatus === 'on' || foodStatus === 'off') arm.foodCreditStatuses[tick] = foodStatus
  else delete arm.foodCreditStatuses[tick]
  if (policy && typeof policy === 'object' && tick === arm.ticks[arm.ticks.length - 1]) arm.policy = { ...policy }

  const firms = list(frame.firms)
  const firmsClosed = list(frame.firmsClosed)
  arm.snapshots[tick] = {
    firms: firms.map(firm => pick(firm, FIRM_FIELDS)),
    subjects: list(frame.metrics?.trackedSubjects).map(subject => ({ ...pick(subject, SUBJECT_FIELDS), cash: subject?.savings ?? subject?.cash ?? null })),
    firmsClosed: firmsClosed.map(firm => pick(firm, CLOSED_FIELDS)),
  }
  arm.eventCounts[tick] = frame.eventCounts ? { ...frame.eventCounts } : null
  for (const firm of firms) registerFirm(arm.firmDirectory, firm)
  for (const firm of firmsClosed) registerFirm(arm.firmDirectory, firm)

  const events = list(frame.events)
  const changes = []
  for (const event of events) {
    if (event.firmId != null && event.firmName) registerFirm(arm.firmDirectory, { id: event.firmId, name: event.firmName, sector: event.sector ?? undefined })
    if (event.type === 'policy_changed') {
      const parsed = parsePolicyText(event.text)
      if (parsed) changes.push({ id: event.id, tick: event.tick ?? tick, ...parsed })
    }
  }
  insertAtFrameWeek(arm.events, tick, events)
  insertAtFrameWeek(arm.policyChanges, tick, changes)

  if (isNumber(frame.horizonTick)) arm.horizonTick = frame.horizonTick
}

function upsert(items, value, key) {
  return [...items.filter(item => item[key] !== value[key]), value].sort((a, b) => a[key] - b[key])
}

function ingestGovernment(arm, message) {
  if (message.type === 'GOVERNMENT_STATUS' && isNumber(message.week)) {
    const { week, status, calls, attempts, wait_seconds, remaining_seconds, quota, usage, message: detail } = message
    arm.governmentStatus = { week, status, calls, attempts, wait_seconds, remaining_seconds, quota, usage, message: detail, receivedAt: performance.now() }
    if (status === 'handoff') arm.governmentHandoff ??= week
  } else if (message.type === 'GOVERNMENT_REVIEW' && isNumber(message.review?.week)) {
    const review = message.review
    arm.governmentReviews = upsert(arm.governmentReviews, review, 'week')
    if ((arm.governmentStatus?.week ?? 0) <= review.week) arm.governmentStatus = { week: review.week, status: review.status, calls: review.calls, attempts: review.attempts, usage: review.usage, quota: review.quota, message: review.message }
    if (review.status === 'handoff') arm.governmentHandoff ??= review.week
    const applied = plainObject(review.applied)
    if (isNumber(review.effective_week)) {
      arm.governmentDecisionChanges = arm.governmentReviews.flatMap(item => isNumber(item.effective_week) ?
        Object.entries(plainObject(item.applied)).map(([policy, value]) => ({ tick: item.effective_week, policy, value })) : [])
    }
    if (Object.keys(applied).length) arm.policy = { ...(arm.policy ?? arm.setup.initial_policy), ...applied }
  } else if (message.type === 'GOVERNMENT_FOLLOWUP' && isNumber(message.week)) {
    arm.governmentFollowups = { ...arm.governmentFollowups, [message.week]: message.followup }
  } else if (message.type === 'GOVERNMENT_PERIOD' && isNumber(message.period?.from_week)) {
    arm.governmentPeriods = upsert(arm.governmentPeriods, message.period, 'from_week')
  }
}

// Folds one server message into the arm, in place, and returns the arm.
export function ingest(arm, message) {
  if (message?.type === 'SETUP_COMPLETE') {
    const config = message.config ?? {}
    for (const key of WIRE_SETUP) if (config[key] !== undefined) arm.setup[key] = config[key]
    Object.assign(arm.profiles, message.trackedProfiles ?? {})
    arm.governmentComparison = message.government_protocol === 1
    arm.government = message.government ?? null
    if (arm.governmentComparison && config.applied_policy) {
      arm.setup.initial_policy = { ...config.applied_policy }
      arm.policy = { ...config.applied_policy }
    }
  } else if (typeof message?.type === 'string' && message.type.startsWith('GOVERNMENT_')) {
    ingestGovernment(arm, message)
  } else if (message?.type === 'TRACKED') {
    Object.assign(arm.profiles, message.profiles ?? {})
  } else if (message?.type === 'EXTENDED' || (arm.governmentComparison && message?.type === 'FINISHED')) {
    if (isNumber(message.horizonTick)) arm.horizonTick = message.horizonTick
  } else if (message?.type === 'CONFIG_QUEUED' || message?.type === 'CONFIG_APPLIED') {
    ingestReceipt(arm, message)
  } else if (isFrame(message)) {
    ingestFrame(arm, message)
  } else {
    return arm
  }
  if (message.type === 'SETUP_COMPLETE' || message.type === 'GOVERNMENT_REVIEW') {
    const history = sessionHistory(arm)
    if (history) history.revision += 1
  }
  refreshHorizon(arm)
  return arm
}

// session = parseSession(...); meta = { label, color }.
export function buildArm(session, { label, color } = {}) {
  const arm = createArm({ label, color, setup: session?.header?.setup })
  for (const message of session?.messages ?? []) ingest(arm, message)
  return arm
}
