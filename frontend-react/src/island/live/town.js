// A live town: the same object a recorded town is (docs/ISLAND.md, "A town"), filled from the server's messages.
//
// Totals come every week and people every fourth. A reading is written only when both are in, and `live` moves
// last, so whoever draws the town never sees half of one.
//
// Working out the land takes longer than a frame. A reading only starts it; whoever owns the town then calls
// `work(ms)` between frames until it returns true, and `live` moves when the land is ready.
import { DEFAULT_POLICY } from '../../next/catalog.js'
import { isFrame } from '../../next/data/session.js'
import { firmDisplayName } from '../../next/names.js'
import { BEHIND_ON_RENT, GONE, LOOKING, NOT_WORKING, PEOPLE_EVERY, UNABLE, stepsFor, tickOfStep } from '../codes.js'
import { landBanks } from '../land/growing.js'
import { decodePeople } from './people.js'
import { countNames, Person } from './person.js'

const FOLK = { J: Uint16Array, E: Uint8Array, M: Uint8Array, C: Uint32Array, W: Uint16Array, O: Uint16Array, X: Uint8Array, R: Uint16Array }
const WEEKLY = [
  'pay', 'mood', 'food', 'pf', 'ph', 'ps', 'hall', 'sales', 'tax', 'help', 'open', 'weak', 'nohome',
  'wages', 'wtax', 'rent', 'card',
]
// Read from the people, with the decimals each is kept to.
const FROM_PEOPLE = { out: 1, work: 1, ill: 1, late: 1, mid: 0, lo: 0, hi: 0, top: 1, bot: 1 }
const HALL = ['inc', 'sup', 'hired', 'laid', 'out', 'no', 'seen', 'bad', 'debt']
// The town hall's own crew, and what the server calls each number.
const CREW = { moved: 'moved', wagesPaid: 'paid', crewCash: 'left', crewStaff: 'staff' }
const STATE = { struggling: 's', growing: 'g' }
const FIRM_ROWS = ['st', 'cash', 'rv', 'pr', 'pf']
const SHORT = 90
// Room for where everyone's money came from: 57 readings of 10,000 households, more than ten years of 1,000.
const FLOWS_ROOM = 24 * 2 ** 20

const round = (value, places = 0) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}
const whole = value => round(value) ?? 0
const isReading = tick => tick === 1 || tick % PEOPLE_EVERY === 0
const stepOfTick = tick => (tick === 1 ? 0 : tick / PEOPLE_EVERY)
const sameRules = (a, b) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key])
}

// The first sentence of a leader's reason, for tight places. The server sends no shorter version.
function shorten(text) {
  const first = text.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? text
  if (first.length <= SHORT) return first
  return `${first.slice(0, SHORT).replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}…`
}

// `people` is SETUP_COMPLETE's, and may come later through ingest(). `createLandPlan` and `form` (the outline of
// the island) are optional: without them the town has no sites.
export function createLiveTown({ id, name, rule = '', setup, people, form = 'home', createLandPlan, flowsRoom = FLOWS_ROOM }) {
  const horizon = setup.horizon_ticks
  const town = {
    id, name, rule, form,
    n: setup.num_households,
    seed: setup.seed,
    horizon,
    steps: stepsFor(horizon),
    recorded: false,
    live: -1,
    k: -1,
    done: false,
    setupWeeks: null, // how many weeks it spends setting up, if the server says
    pol: { ...DEFAULT_POLICY, ...setup.initial_policy },
    pt: [],
    w: Object.fromEntries([...WEEKLY, ...Object.keys(FROM_PEOPLE)].map(key => [key, []])),
    g: Object.fromEntries([...HALL, ...Object.keys(CREW)].map(key => [key, []])),
    firms: [], ev: [], loan: [], shock: [], ai: [],
    hh: [],
    folk: { ids: [], ages: [] },
    // Reading -> what people.js read of everyone's money. `dropped` is the newest reading let go to save room.
    flows: { by: new Map(), dropped: -1 },
    sites: {},
  }
  town.pt.push([1, { ...town.pol }])
  for (const [key, Type] of Object.entries(FOLK)) town.folk[key] = new Type(0)

  const land = createLandPlan?.({ banks: landBanks(form, town.n), form, steps: town.steps })
  if (land) town.sites = land.sites

  const names = new Map() // firm id -> the name it has in this town
  const taken = new Set()
  const position = new Map() // firm id -> its place in town.firms
  let started = false
  let weeks = 0 // weeks of totals that are in
  let waiting = {} // the shops and the people of a reading, until both are in
  let written = -1 // the newest reading in the arrays; town.k follows once its land is ready
  let last = null // the people figures of the newest reading, not rounded
  let lastDecision = null
  let flowBytes = 0
  let savings = new Float64Array(0) // everyone's savings of one reading, only while they are being sorted
  let tellsCrew = false // the server says when there is a crew, so a week without one is a real none

  // Shops far apart in the server's numbering can get the same name; the later one is told apart by a number.
  function firmName(firm) {
    const known = names.get(firm.id)
    if (known) return known
    const base = firmDisplayName(firm)
    let own = base
    for (let i = 2; taken.has(own); i += 1) own = `${base} No. ${i}`
    names.set(firm.id, own)
    taken.add(own)
    return own
  }

  function begin(everyone) {
    if (started) return
    if (!Array.isArray(everyone?.ids) || !Array.isArray(everyone.ages)) throw new Error('The server did not say who lives in the town')
    if (everyone.every !== PEOPLE_EVERY) throw new Error(`The server sends people every ${everyone.every} weeks, expected ${PEOPLE_EVERY}`)
    if (everyone.ids.length !== town.n || everyone.ages.length !== town.n) {
      throw new Error(`The server named ${everyone.ids.length} people and ${everyone.ages.length} ages, expected ${town.n}`)
    }
    started = true
    if (Number.isInteger(everyone.setupWeeks) && everyone.setupWeeks > 0) town.setupWeeks = everyone.setupWeeks
    tellsCrew = everyone.setupWeeks !== undefined // servers that send this also send curated.publicWorks
    const { folk } = town
    const seen = countNames(everyone.ids)
    for (let i = 0; i < town.n; i += 1) {
      folk.ids.push(everyone.ids[i])
      folk.ages.push(everyone.ages[i])
      town.hh.push(new Person(town, i, seen))
    }
    for (const [key, Type] of Object.entries(FOLK)) folk[key] = new Type(town.n * town.steps)
    folk.J.fill(GONE)
  }

  // A longer run has more readings a person, so every row moves. The only time the arrays are made again.
  function extendTo(tick) {
    if (!Number.isInteger(tick) || tick < town.horizon) throw new Error(`EXTENDED has no usable last week: ${tick}`)
    town.horizon = tick
    town.done = false
    const from = town.steps
    const to = stepsFor(tick)
    if (to === from) return
    if (started) {
      for (const [key, Type] of Object.entries(FOLK)) {
        const old = town.folk[key]
        const next = new Type(town.n * to)
        if (key === 'J') next.fill(GONE)
        for (let i = 0; i < town.n; i += 1) next.set(old.subarray(i * from, (i + 1) * from), i * to)
        town.folk[key] = next
      }
    }
    town.steps = to
  }

  function addTotals(frame) {
    const at = frame.tick - 1
    const { w, g, n } = town
    const curated = frame.curated ?? {}
    const { payment = {}, govDebt } = frame.metrics
    const counts = frame.eventCounts ?? {}
    const { income = {}, rent = {}, fiscal = {}, care = {} } = payment
    const each = (value, places = 1) => round(value / n, places)
    w.pay[at] = round(curated.typicalWeeklyPay, 1)
    w.mood[at] = round(curated.happiness, 1)
    w.food[at] = round(curated.foodSpendPerHousehold, 1)
    w.pf[at] = round(curated.priceFood, 2)
    w.ph[at] = round(curated.priceHousing, 2)
    w.ps[at] = round(curated.priceServices, 2)
    w.hall[at] = round(curated.townHallCash)
    w.sales[at] = each(curated.salesExceptRentThisWeek)
    w.tax[at] = each(curated.townHallIncome)
    w.help[at] = each(curated.familySupportPaid)
    w.open[at] = curated.firmsOpen
    w.weak[at] = curated.firmsStruggling
    w.nohome[at] = round(curated.homelessHouseholds)
    w.wages[at] = each(income.ordinary_net)
    w.wtax[at] = each(income.ordinary_tax)
    w.rent[at] = each(rent.current_paid + rent.arrears_paid)
    w.card[at] = each(fiscal.food_credit?.issued ?? 0, 2)

    g.inc[at] = whole(curated.townHallIncome)
    g.sup[at] = whole(curated.familySupportPaid)
    g.hired[at] = counts.hired ?? 0
    g.laid[at] = counts.laidOff ?? 0
    g.out[at] = whole(rent.evictions_this_tick)
    g.no[at] = whole(care.funding_denials) + (counts.careDenied ?? 0)
    g.seen[at] = counts.careCompleted ?? 0
    g.bad[at] = counts.loanDefaults ?? 0
    g.debt[at] = whole(govDebt * 1e6) // the frame sends millions
    const crew = curated.publicWorks
    for (const [key, sent] of Object.entries(CREW)) {
      if (crew && !tellsCrew) g[key].fill(0, 0, at)
      g[key][at] = crew ? round(crew[sent], 2) : tellsCrew ? 0 : null
    }
    if (crew) tellsCrew = true
  }

  function addEvents(frame) {
    const closed = new Map((frame.firmsClosed ?? []).map(firm => [firm.id, firm]))
    for (const event of frame.events ?? []) {
      const tick = event.tick ?? frame.tick
      const shop = () => firmName({ id: event.firmId, name: event.firmName, sector: event.sector })
      if (event.type === 'firm_opened') town.ev.push([tick, 'open', shop(), event.value])
      else if (event.type === 'firm_closed') town.ev.push([tick, 'close', shop(), closed.get(event.firmId)?.lastStaff ?? null])
      else if (event.type === 'policy_changed') town.ev.push([tick, 'rule', event.text])
      else if (event.type === 'loan_default' && event.firmId != null) town.loan.push([tick, event.firmId, whole(event.value)])
      else if (event.type === 'shock') town.shock.push([tick, event.text, round(event.value, 2) ?? 0])
    }
  }

  // A leader's newest decision comes with every frame until the next one.
  function addDecision(metrics) {
    const full = metrics.latestGovernmentDecision
    const made = full?.appliedTick == null ? metrics.llmGovernment?.latestDecision : full
    if (made?.appliedTick == null || made.appliedTick === lastDecision) return
    lastDecision = made.appliedTick
    const why = String(made.rationale ?? made.reasoning ?? '')
    const before = made.current_policy_before ?? town.pol
    town.ai.push({
      t: made.appliedTick,
      s: made.snapshotTick ?? made.appliedTick,
      why,
      ok: Boolean(made.parse_ok),
      ch: Object.entries(made.decisions ?? {}).map(([lever, value]) => [lever, before[lever], value]),
      short: shorten(why),
      mine: false,
    })
  }

  function addRules(tick, rules) {
    if (!rules) return
    const now = { ...rules }
    if (tick === 1) town.pt[0][1] = now
    else if (!sameRules(town.pt.at(-1)[1], now)) town.pt.push([tick, now])
    town.pol = now
  }

  // The player's own change. A leader's decision made after week t is dated t, and so is this one.
  function addReceipt({ applied = {}, rejected = {}, effectiveTick }) {
    const ch = Object.entries(applied).filter(([lever, value]) => town.pol[lever] !== value)
      .map(([lever, value]) => [lever, town.pol[lever], value])
    town.pol = { ...town.pol, ...applied }
    const refused = !Object.keys(applied).length && Object.keys(rejected).length > 0
    if (!ch.length && !refused) return
    const t = Math.max(0, (effectiveTick ?? weeks + 1) - 1)
    town.ai.push({ t, s: t, why: '', ok: !refused, ch, short: '', mine: true })
  }

  // `open` is the same rows by shop id.
  function addShops(k, rows, open) {
    // The frame lists the richest first; new shops join in the order they were founded.
    for (const row of rows.filter(one => !position.has(one.id)).sort((a, b) => a.id - b.id)) {
      if (position.has(row.id)) continue
      if (town.firms.length >= NOT_WORKING) throw new Error('Too many shops for one town')
      position.set(row.id, town.firms.length)
      town.firms.push({
        id: row.id, n: firmName(row), k: row.sector, b: row.isBaseline ? 1 : 0, from_: k, st: [], cash: [], rv: [], pr: [], pf: [], z: '',
      })
    }
    for (const shop of town.firms) {
      const row = open.get(shop.id)
      if (!row) {
        for (const key of FIRM_ROWS) shop[key].push(0)
        shop.z += 'x'
        continue
      }
      shop.st.push(row.staff)
      shop.cash.push(whole(row.cash))
      shop.rv.push(whole(row.lastRevenue))
      shop.pr.push(round(row.price, 2) ?? 0)
      shop.pf.push(whole(row.lastProfit))
      shop.z += STATE[row.state] ?? 'y'
    }
  }

  // Writes everyone's reading and returns the figures that come from it. Out of work comes from the week's totals:
  // a few people keep a job they are no longer fit for, and only the server can leave them out of the count.
  function addPeople(k, people, jobless) {
    const { folk, n, steps } = town
    const { J, E, M, C, W, O, X, R } = folk
    if (savings.length < n) savings = new Float64Array(n)
    let here = 0
    let working = 0
    let unable = 0
    let late = 0
    for (let i = 0, at = k; i < n; i += 1, at += steps) {
      const work = people.work[i]
      if (work === 3) continue // gone: J already says so and the rest stays 0
      if (work === 0) {
        J[at] = position.get(people.firm[i])
        W[at] = people.pay[i]
        working += 1
      } else if (work === 1) {
        J[at] = LOOKING
      } else {
        J[at] = UNABLE
        unable += 1
      }
      E[at] = people.health[i]
      M[at] = people.mood[i]
      C[at] = people.savings[i]
      O[at] = people.owes[i]
      X[at] = people.home[i]
      R[at] = people.rent[i]
      if (people.home[i] & BEHIND_ON_RENT) late += 1
      savings[here] = people.savings[i]
      here += 1
    }
    const v = savings.subarray(0, here).sort()
    const tenth = Math.floor(here / 10)
    const half = Math.floor(here / 2)
    const sum = (from, to) => {
      let total = 0
      for (let i = from; i < to; i += 1) total += v[i]
      return total
    }
    const all = sum(0, here) || 1
    const per = count => (here ? (100 * count) / here : 0)
    return {
      out: jobless,
      work: per(working),
      ill: per(unable),
      late,
      mid: v[half] ?? 0,
      lo: v[tenth] ?? 0,
      hi: v[Math.floor((here * 9) / 10)] ?? 0,
      top: (100 * sum(here - tenth, here)) / all,
      bot: (100 * sum(0, half)) / all,
    }
  }

  // The oldest go first when the room is full, so a long run cannot fill the browser.
  function keepFlows(k, flows) {
    if (!flows) return
    const { by } = town.flows
    const sizeOf = one => Object.values(one).reduce((sum, column) => sum + (column.byteLength ?? 0), 0)
    by.set(k, flows)
    flowBytes += sizeOf(flows)
    for (const [old, one] of by) {
      if (flowBytes <= flowsRoom || old === k) break
      flowBytes -= sizeOf(one)
      by.delete(old)
      town.flows.dropped = old
    }
  }

  function addReading({ tick, rows, jobless }, people) {
    const k = stepOfTick(tick)
    if (k !== written + 1) throw new Error(`Week ${tick} is reading ${k}, expected ${written + 1}`)
    if (k >= town.steps) throw new Error(`Week ${tick} is past the town's last week, ${town.horizon}`)
    work() // the reading before this one, if its land is still being worked out
    // Nothing is written until the whole reading makes sense.
    // Only the shops of this week: `position` also has every shop that has closed.
    const open = new Map(rows.map(row => [row.id, row]))
    for (let i = 0; i < people.count; i += 1) {
      const firm = people.firm[i]
      if (people.work[i] === 0 && !open.has(firm)) {
        throw new Error(`PEOPLE week ${tick}: person ${town.folk.ids[i]} works for shop ${firm}, which is not open`)
      }
    }
    addShops(k, rows, open)
    keepFlows(k, people.flows)
    const now = addPeople(k, people, jobless)
    const before = last ?? now
    const from = k === 0 ? 1 : tickOfStep(k - 1)
    for (const [key, places] of Object.entries(FROM_PEOPLE)) {
      for (let week = k === 0 ? 1 : from + 1; week <= tick; week += 1) {
        const u = tick === from ? 1 : (week - from) / (tick - from)
        town.w[key][week - 1] = round(before[key] * (1 - u) + now[key] * u, places)
      }
    }
    last = now
    written = k
    if (land) land.begin(k, town.firms)
    else show()
  }

  function show() {
    town.k = written
    town.live = tickOfStep(written) - 1
  }

  // Gets on with the land for about `ms` milliseconds. True once every reading that came in can be drawn.
  function work(ms) {
    if (town.k === written) return true
    if (!land.work(ms)) return false
    show()
    return true
  }

  function completeReading() {
    const { shops, people } = waiting
    if (!shops || !people) return
    if (shops.tick !== people.tick) throw new Error(`People of week ${people.tick} came with the totals of week ${shops.tick}`)
    waiting = {}
    addReading(shops, people)
  }

  function ingestFrame(frame) {
    const { tick } = frame
    if (tick <= weeks) return // sent again
    if (tick !== weeks + 1) throw new Error(`Week ${tick} came after week ${weeks}`)
    if (weeks > 0 && isReading(weeks) && written !== stepOfTick(weeks)) throw new Error(`The people of week ${weeks} never came`)
    if (!started) throw new Error('The server did not say who lives in the town')
    addTotals(frame)
    addEvents(frame)
    addDecision(frame.metrics)
    addRules(tick, frame.metrics.governmentPolicy)
    weeks = tick
    if (isReading(tick)) {
      waiting.shops = { tick, rows: frame.firms ?? [], jobless: frame.curated?.peopleOutOfWorkPer100 ?? 0 }
      completeReading()
    }
  }

  function ingest(message) {
    switch (message?.type) {
      case 'SETUP_COMPLETE': begin(message.people); break
      case 'PEOPLE':
        if (!started) throw new Error('The server did not say who lives in the town')
        if (stepOfTick(message.tick) <= written) break // sent again
        waiting.people = decodePeople(message, town.n)
        completeReading()
        break
      case 'CONFIG_APPLIED': addReceipt(message); break
      case 'EXTENDED': extendTo(message.horizonTick); break
      case 'HORIZON_REACHED':
      case 'FINISHED':
        work() // the last week can be drawn before the town says it is done
        town.done = true
        break
      default: if (isFrame(message)) ingestFrame(message)
    }
    return town
  }

  if (people) begin(people)
  // Not part of the town's data, so it does not show up when a town is copied or listed.
  Object.defineProperties(town, { ingest: { value: ingest }, work: { value: work } })
  return town
}
