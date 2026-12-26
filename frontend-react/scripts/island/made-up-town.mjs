// A made-up town that looks alive, for building the island without the simulator.
// It is not economics: numbers move in believable ways and agree with each other,
// nothing more. Never judge a rule by it.
//
//   import { createTown } from './made-up-town.mjs'
//   const town = createTown({ num_households: 10000, seed: 7, people_every: 4 })
//   town.setupComplete()            // the SETUP_COMPLETE message
//   const frame = town.step()       // one week, as a tick frame in the lean profile
//   const people = town.people()    // the PEOPLE message for that week
//   town.configure({ public_works: 'on' }, 'my-action')   // the CONFIG_APPLIED receipt
//
// In the browser console, with the Vite dev server running:
//   const { createTown } = await import('/scripts/island/made-up-town.mjs')
//
// Every draw comes from the seed, the week and who it is about, so a seed always
// gives the same town, and two towns that share one are identical until their rules differ.
import { DEFAULT_RULES, checkRules, ruleText, sortChanges } from './made-up-rules.mjs'

const SECTORS = ['Food', 'Housing', 'Services', 'Healthcare']
const PRICE_KEY = { Food: 'priceFood', Housing: 'priceHousing', Services: 'priceServices', Healthcare: 'priceHealthcare' }
const BASE_PRICE = { Food: 7.5, Housing: 16, Services: 18, Healthcare: 14, PublicWorks: 5 }
const STAFF_PER_SALE = { Food: 1, Housing: 0.3, Services: 1.1, Healthcare: 2.2 }
const BENEFIT = { low: 14, neutral: 20, high: 28, crisis: 38 }
const WAGE_FLOOR = { low: 26, neutral: 32, high: 48 }
const SPEND = { none: 0, low: 1, medium: 2, high: 4 }
const CAP = { off: 1, monitor: 0.98, soft: 0.9, strict: 0.78 }
const FIRMS_PER_PERSON = 0.03
const HISTORY_EVERY = 25
const WEALTH_EVERY = 5
const EVENT_CAP = 50
const PINNED_MAX = 8
const NOWHERE = -1
const SETUP_WEEKS = 10

const COUNTS = ['hired', 'laidOff', 'careDenied', 'careCompleted', 'firmsOpened', 'firmsClosed', 'loanDefaults', 'policyChanges', 'shocks', 'regime', 'detailed', 'dropped']
// Where a household's money comes from and goes, as in PEOPLE.flows.
const MONEY = ['paid', 'hall', 'share', 'own', 'pool', 'once', 'shop', 'rent', 'care', 'bank']
const HISTORIES = ['gdp', 'unemployment', 'wage', 'medianWage', 'happiness', 'health', 'govProfit', 'govDebt', 'firmCount', 'netWorth', 'gini', 'top10Share', 'bottom50Share']

// SETUP's payment fields, with the server's defaults.
const PAYMENT = {
  payment_sequence: 'legacy', payment_care_mode: 'patient_pay', payment_assistance: 'reserve', payment_care_request_slope: 0.5,
  payment_lease_term_ticks: 52, payment_renewal_soft_cap: 0.05, payment_renewal_strict_cap: 0.02, payment_construction_unit_cost: 1000,
  payment_construction_project_cap: 4, payment_construction_lag_ticks: 4, payment_household_default_misses: 8, payment_firm_default_misses: 8,
  payment_default_cooldown_ticks: 26, payment_annual_quote_shift: 0, payment_benefit_wage_floor_multiplier: 1.5,
  payment_bank_startup_loans_enabled: true, payment_owned_bank_enabled: true, payment_loan_guarantee_share: 0.8,
  payment_services_project_enabled: false, payment_food_credit_enabled: false, payment_services_project_cost: 1000,
  payment_services_project_lag_ticks: 1, payment_debt_service_share: 0.35,
}

const clamp = (value, low, high) => (value < low ? low : value > high ? high : value)
const sum = (list, get) => list.reduce((total, item) => total + get(item), 0)

// One number in [0, 1) for a seed, a week, a kind of draw and who it is about.
export function draw(seed, tick, kind, who) {
  let h = seed ^ Math.imul(tick + 1, 0x9e3779b1) ^ Math.imul(kind + 1, 0x85ebca77)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h ^= Math.imul(who + 1, 0xc2b2ae3d)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

// Little-endian bytes as base64, in Node and in a browser.
export function toBase64(array) {
  const size = array.BYTES_PER_ELEMENT
  const bytes = new Uint8Array(array.length * size)
  const view = new DataView(bytes.buffer)
  const write = { 1: 'setUint8', 2: 'setUint16', 4: 'setUint32' }[size]
  for (let i = 0; i < array.length; i += 1) view[write](i * size, array[i], true)
  if (globalThis.Buffer) return globalThis.Buffer.from(bytes.buffer).toString('base64')
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

const whole = (from, Type, top) => Type.from(from, value => clamp(Math.round(value), 0, top))

export class MadeUpTown {
  constructor(config = {}) {
    const n = config.num_households ?? 1000
    const lean = config.frame_profile === 'lean'
    this.n = n
    this.seed = config.seed ?? 0
    this.lean = lean
    this.every = config.people_every || 0
    this.horizon = config.horizon_ticks ?? (lean ? 260 : null)
    this.trackedCount = config.tracked_households ?? (lean ? 40 : 12)
    this.tick = 0
    this.payment = { ...PAYMENT }
    for (const key of Object.keys(PAYMENT)) if (config[key] !== undefined) this.payment[key] = config[key]
    // Only income_first towns can have a grocery card, whose budget waits ready while it is off, and a land tax.
    this.incomeFirst = this.payment.payment_sequence === 'income_first'
    this.rules = { ...DEFAULT_RULES, food_credit_weekly_budget: this.incomeFirst ? 2.5 * this.fifth() : 0, ...checkRules(config.initial_policy) }
    if (!this.incomeFirst) delete this.rules.land_tax
    if (this.payment.payment_food_credit_enabled && config.initial_policy?.food_credit_policy === undefined) this.rules.food_credit_policy = 'on'
    this.arm = { experimentId: config.experiment_id ?? null, armLabel: config.arm_label ?? null, armCount: config.arm_count ?? 1 }
    this.setup = this.echo(config)
    this.policyChanges = []
    this.newRules = []
    this.closed = []
    this.defaults = 0
    this.creditLeft = 0
    this.lift = this.ruleLift()
    this.mood = 0
    this.priceCap = Object.fromEntries(SECTORS.map(sector => [sector, 1]))
    this.supplyShock = 0
    this.index = 1
    this.townHall = 220 * n
    this.crewShare = 0.07 // how many of those able to work the town hall's crew wants
    this.histories = Object.fromEntries(HISTORIES.map(name => [name, []]))
    this.priceHistory = Object.fromEntries(SECTORS.map(sector => [sector.toLowerCase(), []]))
    this.supplyHistory = Object.fromEntries(SECTORS.map(sector => [sector.toLowerCase(), []]))
    this.makeFirms()
    this.makePeople()
    this.tracked = this.sample(this.trackedCount, 0)
    this.pinned = []
    this.reshuffles = 0
    this.subjects = new Map(this.tracked.map(id => [id, this.newSubject()]))
    this.measureWealth()
  }

  // ---- making the town

  rnd(kind, who) {
    return draw(this.seed, this.tick, kind, who)
  }

  // Around 0, mostly within -1 and 1.
  bell(kind, who) {
    return this.rnd(kind, who) + this.rnd(kind + 1000, who) + this.rnd(kind + 2000, who) - 1.5
  }

  fifth() {
    return Math.min(this.n, Math.max(1, Math.floor(this.n / 5)))
  }

  echo(config) {
    const { experimentId: id, armLabel, armCount } = this.arm
    const echo = {
      num_households: this.n, num_firms: config.num_firms ?? 5, seed: this.seed, enable_llm_government: config.enable_llm_government ?? false,
      disable_stabilizers: config.disable_stabilizers ?? false, disabled_agents: config.disabled_agents ?? [], experiment_id: id,
      arm_label: armLabel, arm_count: armCount, experiment_owner: config.experiment_owner ?? null, initial_policy: checkRules(config.initial_policy),
      horizon_ticks: this.horizon, tracked_households: this.trackedCount, frame_profile: this.lean ? 'lean' : 'legacy', ...this.payment,
      experiment: id == null ? null : { id, armLabel, armCount, householdCap: Math.floor(10000 / armCount) },
      applied_policy: { ...this.rules },
    }
    if (this.every) echo.people_every = this.every
    return echo
  }

  makeFirms() {
    this.firms = []
    this.byId = [null] // firm ids start at 1
    this.fullCount = Math.max(8, Math.round(this.n * FIRMS_PER_PERSON))
    this.firstCount = 4 + Math.max(2, Math.round(this.fullCount * 0.2))
    for (const sector of SECTORS) this.addFirm(sector, `Baseline${sector}`, true)
    const made = { Food: 0, Housing: 0, Services: 0, Healthcare: 0 }
    while (this.firms.length < this.firstCount) {
      const sector = this.firms.length % 2 ? 'Services' : 'Food'
      made[sector] += 1
      this.addFirm(sector, `${sector}Co${made[sector]}`)
    }
  }

  addFirm(sector, name, baseline = false) {
    const id = this.byId.length
    const size = baseline ? 0.6 : 1.1 * this.bell(1, id)
    const firm = {
      id, name: name ?? `${sector}Product${id}`, sector, baseline, opened: this.tick,
      cash: baseline ? 30 * this.n : 2500 + 9000 * this.rnd(2, id), loan: baseline ? 0 : 1500 + 4000 * this.rnd(3, id),
      usual: size, draw: size, price: BASE_PRICE[sector] * (sector === 'PublicWorks' ? 1 : 0.8 + 0.4 * this.rnd(4, id)),
      wage: 50 * (0.85 + 0.35 * this.rnd(5, id)), margin: baseline ? -0.03 : 0.055 + 0.1 * this.bell(6, id),
      staff: 0, wanted: 0, sales: 0, usualSales: 0, profit: 0, broke: 0, state: 'steady', share: 0,
    }
    this.byId.push(firm)
    this.firms.push(firm)
    return firm
  }

  makePeople() {
    const { n } = this
    const floats = () => new Float64Array(n)
    Object.assign(this, {
      age: new Uint8Array(n), skill: floats(), able: new Uint8Array(n), owns: new Uint8Array(n), landlord: new Int32Array(n),
      size: floats(), rent: floats(), savings: floats(), owes: floats(), pay: floats(), firm: new Int32Array(n), idle: new Uint16Array(n),
      health: floats(), moods: floats(), usualHealth: floats(), food: floats(),
    })
    const landlords = this.firms.filter(firm => firm.sector === 'Housing')
    for (let i = 0; i < n; i += 1) {
      this.age[i] = 22 + Math.floor(50 * this.rnd(10, i) ** 1.2)
      const luck = this.rnd(11, i)
      this.skill[i] = 0.25 + 0.5 * luck + 0.9 * luck ** 9
      this.able[i] = this.rnd(12, i) < (this.age[i] > 64 ? 0.55 : 0.985) ? 1 : 0
      this.owns[i] = this.rnd(13, i) < 0.05 + this.age[i] / 260 ? 1 : 0
      this.size[i] = 0.7 + 0.8 * this.rnd(14, i)
      this.landlord[i] = this.owns[i] ? NOWHERE : landlords[Math.floor(this.rnd(15, i) * landlords.length)].id
      this.rent[i] = this.owns[i] ? 0 : BASE_PRICE.Housing * this.size[i]
      this.savings[i] = 120 + 900 * this.rnd(16, i) * (0.4 + this.skill[i])
      this.usualHealth[i] = clamp(1.02 - (this.age[i] - 20) / 170 - 0.12 * this.rnd(17, i), 0.4, 1)
      this.health[i] = this.usualHealth[i]
      this.moods[i] = 0.6 + 0.2 * this.rnd(18, i)
    }
  }

  // Some households, picked without touching anything else.
  sample(count, round, keep = []) {
    const kept = new Set(keep)
    const order = []
    for (let id = 0; id < this.n; id += 1) if (!kept.has(id)) order.push([draw(this.seed, round, 900, id), id])
    return order.sort((a, b) => a[0] - b[0]).slice(0, Math.max(0, count - keep.length)).map(([, id]) => id)
  }

  newSubject() {
    return { events: [], cash: [], wage: [], happiness: [], health: [], netWorth: [] }
  }

  traits(id) {
    const at = kind => draw(this.seed, 0, 800 + kind, id)
    return {
      spendingTendency: 0.5 + at(0), frugality: 0.5 + at(1), savingTendency: at(2), qualityLavishness: 0.6 + 0.8 * at(3),
      priceSensitivity: 0.6 + 0.8 * at(4), skillGrowthRate: 0.0005 + 0.0015 * at(5), healthDecayPerYear: 0.05 + 0.25 * at(6),
      healthcareSeekBasePct: 3 + 30 * at(7), minFoodPerTick: 1.5 + at(8), minServicesPerTick: 0.8 + 0.6 * at(9),
    }
  }

  profiles(ids) {
    return Object.fromEntries(ids.map(id => [String(id), this.traits(id)]))
  }

  setupComplete() {
    const message = { type: 'SETUP_COMPLETE', config: this.setup, trackedProfiles: this.profiles(this.tracked) }
    if (this.every) message.people = { every: this.every, setupWeeks: SETUP_WEEKS, ids: Array.from({ length: this.n }, (_, i) => i), ages: Array.from(this.age) }
    return message
  }

  // ---- commands

  // Sets the rules now and answers with the receipt.
  configure(config, actionId = 'made-up') {
    const { requested, applied, rejected } = sortChanges(this.rules, config, { lean: this.lean })
    if (!this.incomeFirst) {
      const needs = { land_tax: 'the land tax requires income_first', food_credit_policy: 'Grocery credit requires income_first', food_credit_weekly_budget: 'Grocery credit requires income_first' }
      for (const [lever, reason] of Object.entries(needs)) {
        if (!applied[lever] || applied[lever] === 'off') continue
        rejected[lever] = reason
        delete applied[lever]
      }
    }
    for (const [policy, value] of Object.entries(applied)) {
      this.rules[policy] = value
      const change = { tick: this.tick, policy, value, reason: `User updated ${policy} to ${value}`, actionId }
      this.newRules.push(change)
      this.policyChanges = [change, ...this.policyChanges].slice(0, 5)
    }
    return { type: 'CONFIG_APPLIED', actionId, requested, applied, rejected, effectiveTick: this.tick + 1 }
  }

  // Pin, unpin, follow or reshuffle the families whose details travel in each frame.
  track(rawAction, householdId) {
    const action = String(rawAction ?? '').toLowerCase()
    const before = new Set(this.tracked)
    if (['pin', 'unpin', 'follow'].includes(action)) {
      if (householdId == null) throw new Error(`TRACK ${action} needs householdId`)
      if (!Number.isInteger(householdId)) throw new Error('householdId must be an integer')
      if (householdId < 0 || householdId >= this.n) throw new Error(`household ${householdId} does not exist`)
    }
    if (action === 'pin') {
      if (!before.has(householdId)) throw new Error(`household ${householdId} is not in the sample; follow it first`)
      if (!this.pinned.includes(householdId)) {
        if (this.pinned.length >= PINNED_MAX) throw new Error(`at most ${PINNED_MAX} households can be pinned`)
        this.pinned.push(householdId)
      }
    } else if (action === 'unpin') {
      this.pinned = this.pinned.filter(id => id !== householdId)
    } else if (action === 'follow') {
      if (!before.has(householdId)) {
        if (this.tracked.length >= this.trackedCount) {
          const out = this.tracked.find(id => !this.pinned.includes(id))
          if (out === undefined) throw new Error('every tracked household is pinned; unpin one first')
          this.tracked = this.tracked.filter(id => id !== out)
        }
        this.tracked = [...this.tracked, householdId]
      }
    } else if (action === 'reshuffle') {
      const keep = this.tracked.filter(id => this.pinned.includes(id))
      this.tracked = [...keep, ...this.sample(this.trackedCount, (this.reshuffles += 1), keep)]
    } else throw new Error(`unknown TRACK action '${action}'`)
    this.subjects = new Map(this.tracked.map(id => [id, this.subjects.get(id) ?? this.newSubject()]))
    const added = this.tracked.filter(id => !before.has(id))
    return { type: 'TRACKED', tracked: [...this.tracked], pinned: [...this.pinned], tick: this.tick, profiles: this.profiles(added) }
  }

  // ---- one week

  step() {
    if (!this.tick || this.peopleDue()) this.countMoney()
    this.tick += 1
    this.counts = Object.fromEntries(COUNTS.map(name => [name, 0]))
    this.news = []
    this.familyNews = []
    this.applyRules()
    this.shock()
    this.closeFirms()
    this.openFirms()
    this.jobs()
    this.homes()
    this.books()
    if (this.tick === 1 || this.tick % WEALTH_EVERY === 0) this.measureWealth()
    return this.frame()
  }

  event(type, key, fields) {
    return { id: `${this.tick}:${type}:${key}`, tick: this.tick, type, householdId: null, firmId: null, firmName: null, sector: null, value: null, text: null, ...fields }
  }

  familyEvent(type, who, key, fields) {
    if (this.subjects.has(who)) this.familyNews.push(this.event(type, `${who}:${key}`, { householdId: who, ...fields }))
  }

  // How many more of those able to work have a job under the rules in force.
  ruleLift() {
    const r = this.rules
    return 0.012 * SPEND[r.infrastructure_spending] + 0.008 * SPEND[r.technology_spending] + 0.0006 * r.sector_subsidy_level
      - 0.25 * (r.wage_tax_rate - 0.15) - 0.2 * (r.profit_tax_rate - 0.2) - (r.minimum_wage_policy === 'high' ? 0.035 : 0)
      - (r.benefit_level === 'crisis' ? 0.02 : 0)
  }

  applyRules() {
    const r = this.rules
    for (const [index, change] of this.newRules.entries()) {
      this.counts.policyChanges += 1
      this.news.push(this.event('policy_changed', `${change.actionId ?? 'auto'}:${change.policy}:${index}`, {
        text: ruleText(change.policy, change.value), value: typeof change.value === 'number' ? change.value : null,
      }))
    }
    this.newRules = []
    this.lift += 0.12 * (this.ruleLift() - this.lift)
    this.mood += 0.1 * (0.02 * (SPEND[r.social_spending] - 2) - 0.15 * (r.wage_tax_rate - 0.15) - this.mood)
    for (const sector of SECTORS) {
      const capped = sector === 'Housing' ? r.rent_stabilization_level : sector.toLowerCase() === r.price_stabilization_target ? r.price_stabilization_level : 'off'
      const helped = sector.toLowerCase() === r.sector_subsidy_target ? 1 - 0.004 * r.sector_subsidy_level : 1
      this.priceCap[sector] += 0.15 * (CAP[capped] * helped - this.priceCap[sector])
    }
    this.index *= 1 + 0.0004 + 0.0008 * this.bell(20, 0)
  }

  shock() {
    this.supplyShock *= 0.85
    this.gift = 0
    if (this.tick < 12 || this.rnd(21, 0) > 1 / 45) return
    const kind = ['shock_demand', 'shock_supply', 'shock_health'][Math.floor(3 * this.rnd(22, 0))]
    let value = 25 + 70 * this.rnd(23, 0)
    if (kind === 'shock_demand') this.gift = value
    else if (kind === 'shock_supply') {
      value = 0.8 + 0.12 * this.rnd(23, 0)
      this.supplyShock = 0.5 * (1 - value)
    } else {
      value = -0.05 - 0.07 * this.rnd(23, 0)
      for (let i = 0; i < this.n; i += 1) this.health[i] = Math.max(0.05, this.health[i] + value)
    }
    this.counts.shocks += 1
    this.news.push(this.event('shock', `${kind}:0`, { value, text: kind }))
  }

  closeFirms() {
    const r = this.rules
    this.rescued = 0
    const leaves = firm => {
      if (firm.baseline || firm.broke < 4) return false
      const covered = r.bailout_policy === 'all' || r.bailout_target === firm.sector.toLowerCase()
      if (covered && r.bailout_budget - this.rescued >= 1500) {
        this.rescued += 1500
        firm.cash += 1500
        firm.broke = 0
        return false
      }
      return this.rnd(24, firm.id) < 0.15
    }
    const gone = this.firms.filter(leaves)
    if (!gone.length) return
    const ids = new Set(gone.map(firm => firm.id))
    this.firms = this.firms.filter(firm => !ids.has(firm.id))
    for (const firm of gone) {
      this.counts.firmsClosed += 1
      this.closed.push({ id: firm.id, name: firm.name, sector: firm.sector, closedTick: this.tick, lastStaff: firm.staff })
      this.news.push(this.event('firm_closed', firm.id, { firmId: firm.id, firmName: firm.name, sector: firm.sector, text: firm.baseline ? null : 'zero_cash_streak' }))
      if (firm.loan > 50) {
        this.counts.loanDefaults += 1
        this.defaults += 1
        this.writtenOff = (this.writtenOff ?? 0) + firm.loan
        this.news.push(this.event('loan_default', `loan-${firm.id}`, { firmId: firm.id, firmName: firm.name, value: firm.loan }))
      }
    }
    const landlords = this.firms.filter(firm => firm.sector === 'Housing')
    for (let i = 0; i < this.n; i += 1) {
      if (ids.has(this.firm[i])) this.loseJob(i)
      if (ids.has(this.landlord[i])) this.landlord[i] = landlords[Math.floor(this.rnd(25, i) * landlords.length)].id
    }
  }

  openFirms() {
    const r = this.rules
    this.invested = 0
    const open = (sector, name, baseline) => {
      const firm = this.addFirm(sector, name, baseline)
      this.counts.firmsOpened += 1
      return firm
    }
    // The town hall starts one crew with one transfer. The crew then stays, also while the rule is off.
    this.crewMoved = 0
    if (r.public_works === 'on' && !this.firms.some(firm => firm.sector === 'PublicWorks')) {
      this.crewMoved = 160 * this.n
      this.townHall -= this.crewMoved
      open('PublicWorks', `PublicWorks${this.byId.length}`, true).cash = this.crewMoved
    }
    const climate = 1 - 0.6 * (r.profit_tax_rate - 0.2) - 0.3 * (r.investment_tax_rate - 0.1)
    const wanted = this.firstCount + (this.fullCount * climate - this.firstCount) * (1 - Math.exp(-this.tick / 28))
    const count = Math.floor(Math.max(0, wanted - this.firms.length) * 0.2 + this.rnd(26, 0))
    if (wanted < this.firms.length) return
    for (let k = 0; k < count; k += 1) {
      const pick = this.rnd(27, k)
      const firm = open(pick < 0.42 ? 'Food' : pick < 0.86 ? 'Services' : pick < 0.93 ? 'Housing' : 'Healthcare')
      this.invested += firm.cash
      if (firm.sector !== 'Housing') continue
      // A new landlord takes tenants over from the others.
      for (let i = 0; i < this.n; i += 1) if (this.landlord[i] > 0 && this.rnd(28, i + k) < 0.12) this.landlord[i] = firm.id
    }
  }

  loseJob(i) {
    const firm = this.byId[this.firm[i]]
    this.counts.laidOff += 1
    this.familyEvent('laid_off', i, this.counts.laidOff, { firmId: firm.id, firmName: firm.name, value: this.pay[i] })
    this.firm[i] = 0
    this.pay[i] = 0
    this.idle[i] = 0
  }

  jobs() {
    const { n, firms, byId } = this
    let able = 0
    for (let i = 0; i < n; i += 1) able += this.able[i]
    this.ableCount = able
    const level = clamp(0.9 + this.lift - this.supplyShock + 0.03 * Math.sin(this.tick / 17 + this.seed) - 0.12 * Math.exp(-this.tick / 8), 0.4, 0.985)
    for (const firm of firms) firm.pull = firm.sector === 'PublicWorks' ? 0 : Math.max(firm.usualSales, 0.0005 * n * 40) * STAFF_PER_SALE[firm.sector]
    const pull = sum(firms, firm => firm.pull)
    for (const firm of firms) {
      firm.staff = 0
      firm.wanted = firm.sector === 'PublicWorks' ? Math.max(1, Math.round(this.crewShare * able)) : Math.max(1, Math.round(able * level * (firm.pull / pull)))
    }
    for (let i = 0; i < n; i += 1) if (this.firm[i]) byId[this.firm[i]].staff += 1
    // With the rule off the crew takes on nobody new.
    if (this.rules.public_works === 'off') for (const firm of firms) if (firm.sector === 'PublicWorks') firm.wanted = firm.staff
    for (const firm of firms) firm.spare = Math.max(0, Math.ceil((firm.staff - firm.wanted * 1.06 - 1) * 0.35))

    // Start somewhere else each week, so the same people are not always first in line.
    const start = Math.floor(this.rnd(30, 0) * n)
    const looking = []
    for (let j = 0; j < n; j += 1) {
      const i = (start + j) % n
      if (this.firm[i]) {
        const firm = byId[this.firm[i]]
        if (!this.able[i] || (firm.spare > 0 && this.rnd(31, i) < 0.5) || this.rnd(32, i) < 0.004) {
          if (firm.spare > 0) firm.spare -= 1
          firm.staff -= 1
          this.loseJob(i)
        }
      } else if (this.able[i]) looking.push(i)
      if (!this.firm[i]) this.idle[i] = Math.min(65535, this.idle[i] + 1)
    }
    const floor = WAGE_FLOOR[this.rules.minimum_wage_policy] * this.index
    const first = this.tick === 1
    let next = 0
    const line = firms.length ? Math.floor(this.rnd(33, 0) * firms.length) : 0
    for (let j = 0; j < firms.length; j += 1) {
      const firm = firms[(line + j) % firms.length]
      const open = firm.wanted - firm.staff
      const hires = first ? open : Math.min(open, Math.ceil(open * 0.4))
      for (let k = 0; k < hires && next < looking.length; k += 1, next += 1) {
        const i = looking[next]
        this.firm[i] = firm.id
        this.idle[i] = 0
        this.pay[i] = Math.max(floor, firm.wage * this.index * (0.55 + this.skill[i]))
        firm.staff += 1
        this.counts.hired += 1
        this.familyEvent('hired', i, this.counts.hired, { firmId: firm.id, firmName: firm.name, value: this.pay[i] })
      }
      firm.short = firm.wanted - firm.staff
    }
    for (let i = 0; i < n; i += 1) {
      if (!this.firm[i]) continue
      const fair = Math.max(floor, byId[this.firm[i]].wage * this.index * (0.55 + this.skill[i]))
      this.pay[i] = Math.max(floor, this.pay[i] + 0.03 * (fair - this.pay[i]))
    }
  }

  homes() {
    const { n, byId, rules: r } = this
    for (const firm of this.firms) firm.sales = 0
    const flow = { net: 0, tax: 0, gross: 0, support: 0, food: 0, services: 0, care: 0, rent: 0, back: 0, evicted: 0, credit: 0, refused: 0 }
    const carePrice = this.meanPrice('Healthcare')
    const landlords = this.firms.filter(firm => firm.sector === 'Housing')
    const credit = r.food_credit_policy === 'on' ? Math.min(r.food_credit_weekly_budget, 2.5 * this.fifth()) : 0
    let cards = credit > 0 ? this.fifth() : 0
    const grant = cards ? credit / cards : 0
    if (r.food_credit_policy === 'on' || this.creditLeft) flow.credit = credit
    this.creditSeen ||= flow.credit > 0
    const welcome = this.tick > 4 && this.tick <= 10 ? 14 - this.tick : 0
    const surplus = r.surplus_distribution === 'on' && this.townHall > 60 * n ? 4 : 0
    const foodPrice = this.priceCap.Food
    for (let i = 0; i < n; i += 1) {
      const moved = this.moved
      let money = this.savings[i] + this.gift
      moved.once[i] += this.gift
      let net = 0
      if (this.firm[i]) {
        const tax = this.pay[i] * r.wage_tax_rate
        net = this.pay[i] - tax
        flow.gross += this.pay[i]
        flow.net += net
        flow.tax += tax
      }
      const support = (this.firm[i] ? 0 : (this.able[i] ? 0 : 9) + BENEFIT[r.benefit_level]) + welcome + surplus
      flow.support += support
      money += net + support
      moved.paid[i] += net
      moved.hall[i] += support

      const card = cards > 0 && this.savings[i] <= this.poorLine ? (cards -= 1, grant) : 0
      const plate = (9.5 + 0.11 * net + 5 * Math.min(1, money / 700)) * (0.85 + 0.3 * this.rnd(40, i)) * this.index * (0.5 + 0.5 * foodPrice)
      const fromPocket = Math.min(Math.max(0, plate - 0.4 * card), Math.max(0, money * 0.6))
      money -= fromPocket
      moved.shop[i] -= fromPocket
      this.food[i] = fromPocket + card
      flow.food += this.food[i]

      if (this.landlord[i] > 0) {
        const landlord = byId[this.landlord[i]]
        // Leases renew once a year, spread over the weeks; a cap on rents reaches everyone as it bites.
        if ((i + this.tick) % 52 === 0) this.rent[i] += clamp(landlord.price * this.size[i] - this.rent[i], -this.rent[i], 0.05 * this.rent[i])
        const due = this.rent[i] * this.priceCap.Housing
        const paid = Math.min(due, money)
        money -= paid
        const back = Math.min(this.owes[i], Math.max(0, money - 25) * 0.5)
        money -= back
        moved.rent[i] -= paid + back
        this.owes[i] += due - paid - back
        flow.rent += paid
        flow.back += back
        landlord.sales += paid + back
        if (this.owes[i] > due * 9 && this.rnd(41, i) < 0.12) {
          this.landlord[i] = NOWHERE
          this.owes[i] = 0
          this.moods[i] = Math.max(0, this.moods[i] - 0.3)
          flow.evicted += 1
          this.familyEvent('regime', i, `eviction:${flow.evicted}`, { text: 'eviction', value: 1 })
        }
      } else if (!this.owns[i]) {
        const wantsRent = BASE_PRICE.Housing * this.size[i]
        if (money > 5 * wantsRent && this.rnd(42, i) < 0.25) {
          this.landlord[i] = landlords[Math.floor(this.rnd(43, i) * landlords.length)].id
          this.rent[i] = wantsRent
        }
      }

      const fun = Math.min(money * 0.5, (0.12 * net * Math.min(1, money / 250) + 0.014 * money) * (0.7 + 0.6 * this.rnd(44, i)))
      money -= fun
      moved.shop[i] -= fun
      flow.services += fun
      this.savings[i] = money

      money = this.careFor(i, money, carePrice, flow)
      moved.care[i] += money - this.savings[i]
      this.savings[i] = money
      const homeless = !this.owns[i] && this.landlord[i] < 0
      const goal = 0.3 + (this.firm[i] ? 0.2 : this.able[i] ? -0.08 : 0.1) + 0.045 * Math.log10(1 + money) + 0.25 * (this.health[i] - 0.5)
        - (homeless ? 0.3 : 0) - (this.owes[i] > 1 ? 0.12 : 0) + this.mood + (card ? 0.04 : 0)
      this.moods[i] = clamp(this.moods[i] + 0.09 * (goal - this.moods[i]) + 0.03 * (this.rnd(45, i) - 0.5), 0, 1)
    }
    this.counts.regime += flow.evicted
    this.creditLeft = this.creditSeen ? 0.4 * this.creditLeft + 0.1 * flow.credit : 0
    this.flow = flow
  }

  careFor(i, money, price, flow) {
    let health = this.health[i] + 0.02 * (this.usualHealth[i] - this.health[i]) + 0.012 * (this.rnd(50, i) - 0.5)
    if (this.rnd(51, i) < 0.0025 + 0.006 * (1 - this.usualHealth[i])) health -= 0.3 + 0.4 * this.rnd(52, i)
    if (health < 0.62 && this.rnd(53, i) < 0.12) {
      const clinic = this.firms.find(firm => firm.sector === 'Healthcare')
      const fields = { firmId: clinic.id, firmName: clinic.name, value: price }
      if (money >= price) {
        money -= price
        flow.care += price
        health += 0.16
        this.counts.careCompleted += 1
        this.familyEvent('care_completed', i, this.counts.careCompleted, { ...fields, text: 'visit_completed' })
      } else if (i % 2) flow.refused += 1
      else {
        this.counts.careDenied += 1
        this.familyEvent('care_denied', i, this.counts.careDenied, { ...fields, text: 'visit_denied_unaffordable' })
      }
    }
    this.health[i] = clamp(health, 0.03, 1)
    // Too ill to work, until they are well again. Those who never could work stay out.
    if (this.able[i] === 1 && this.health[i] < 0.28) this.able[i] = 0
    else if (this.able[i] === 0 && this.health[i] > 0.45 && draw(this.seed, 0, 12, i) < (this.age[i] > 64 ? 0.55 : 0.985)) this.able[i] = 1
    return money
  }

  meanPrice(sector) {
    let total = 0
    let count = 0
    for (const firm of this.firms) if (firm.sector === sector) (total += firm.price), (count += 1)
    return count ? total / count : null
  }

  // Split what people spent between the shops, then settle every shop and the town hall.
  books() {
    const { firms, flow, rules: r, n } = this
    const spent = { Food: flow.food, Services: flow.services, Healthcare: flow.care }
    for (const firm of firms) {
      const age = this.tick - firm.opened
      // A shop is on the way up or down for half a year at a time.
      const season = Math.floor((this.tick + firm.id * 7) / 26)
      const trend = firm.baseline ? -0.03 : 0.035 * (draw(this.seed, season, 60, firm.id) + draw(this.seed, season, 61, firm.id) - 1)
      firm.usual = clamp(firm.usual + trend, -2.4, 2)
      firm.draw += 0.2 * (firm.usual - firm.draw) + 0.08 * this.bell(62, firm.id)
      firm.weight = Math.exp(firm.draw) * (firm.baseline || firm.opened === 0 ? 1 : 1 - 0.85 * Math.exp(-age / 9))
      if (firm.sector !== 'PublicWorks') {
        const base = BASE_PRICE[firm.sector] * (0.85 + 0.3 * draw(this.seed, 0, 63, firm.id)) * this.index * this.priceCap[firm.sector]
        firm.price = Math.max(0.5, firm.price + 0.08 * (base - firm.price) + 0.01 * base * this.bell(64, firm.id))
      }
    }
    const weights = {}
    for (const sector of Object.keys(spent)) weights[sector] = sum(firms, firm => (firm.sector === sector ? firm.weight : 0))
    let profitTax = 0
    let landTax = 0
    let subsidies = 0
    for (const firm of firms) {
      if (spent[firm.sector] !== undefined) firm.sales = spent[firm.sector] * (firm.weight / weights[firm.sector])
      const fresh = firm.usualSales === 0
      const swing = fresh || !firm.sales ? 0 : clamp(firm.sales / firm.usualSales - 1, -0.3, 0.3)
      const luck = firm.baseline ? 0 : 0.24 * (draw(this.seed, Math.floor((this.tick + firm.id * 11) / 26), 65, firm.id) - 0.55)
      if (firm.sector === 'PublicWorks') {
        // It sells nothing: wages come out of what the town hall moved.
        let wages = 0
        for (let i = 0; i < n; i += 1) if (this.firm[i] === firm.id) wages += this.pay[i]
        firm.paid = Math.min(firm.cash, wages)
        firm.cash -= firm.paid
        firm.profit = -firm.paid
        firm.state = 'steady'
        continue
      }
      let profit = firm.sales * (firm.margin + luck + 1.2 * swing) - (firm.baseline ? 0 : 12)
      firm.usualSales = fresh ? firm.sales : firm.usualSales + 0.15 * (firm.sales - firm.usualSales)
      if (firm.sector === 'Housing') {
        const levy = (r.land_tax ?? 0) * (firm.sales / BASE_PRICE.Housing)
        profit -= levy
        landTax += levy
      }
      if (firm.sector.toLowerCase() === r.sector_subsidy_target) {
        const help = 0.002 * r.sector_subsidy_level * firm.sales
        profit += help
        subsidies += help
      }
      if (profit > 0) {
        profitTax += profit * r.profit_tax_rate
        profit *= 1 - r.profit_tax_rate
      }
      firm.profit = profit
      const repaid = Math.min(firm.loan, 0.012 * firm.loan + 5)
      firm.loan -= repaid
      firm.cash += profit - repaid
      const enough = 10 * firm.usualSales + 3000
      if (firm.cash > enough) firm.cash -= 0.04 * (firm.cash - enough)
      if (firm.cash < 0) firm.cash = 0
      firm.broke = firm.cash <= 0 ? firm.broke + 1 : 0
      firm.state = firm.cash <= 0 || (swing < -0.2 && firm.cash < 4 * firm.usualSales) ? 'struggling' : firm.short > 0.02 * firm.wanted ? 'growing' : 'steady'
    }
    const invested = 2.2 * n * (SPEND[r.infrastructure_spending] + SPEND[r.technology_spending])
    const income = flow.tax + profitTax + landTax + r.investment_tax_rate * this.invested
    const spending = flow.support + flow.credit + subsidies + this.rescued + invested + n * (1 + SPEND[r.social_spending])
    this.townHall += income - spending
    this.public = { income, spending, invested, balance: income - spending }
    this.writtenOffNow = this.writtenOff ?? 0
    this.writtenOff = 0
  }

  measureWealth() {
    const sorted = Float64Array.from(this.savings).sort()
    const { n } = this
    let total = 0
    let ranked = 0
    let top = 0
    let bottom = 0
    const tenth = Math.max(1, Math.floor(n / 10))
    for (let i = 0; i < n; i += 1) {
      total += sorted[i]
      ranked += (i + 1) * sorted[i]
      if (i >= n - tenth) top += sorted[i]
      if (i < Math.floor(n / 2)) bottom += sorted[i]
    }
    const at = share => sorted[Math.min(n - 1, Math.floor(share * n))]
    this.poorLine = at(0.2)
    this.wealth = {
      gini: total > 0 ? (2 * ranked) / (n * total) - (n + 1) / n : 0, wealthP10: at(0.1), wealthP50: at(0.5), wealthP90: at(0.9), wealthAsOfTick: this.tick,
      topTenthShare: total > 0 ? (100 * top) / total : 0, bottomHalfShare: total > 0 ? (100 * bottom) / total : 0,
    }
    this.totalSavings = total
  }

  // ---- messages

  curated(stats) {
    const { firms, n, flow } = this
    const states = { struggling: 0, growing: 0, steady: 0 }
    for (const firm of firms) states[firm.state] += 1
    const { topTenthShare, bottomHalfShare, ...wealth } = this.wealth
    const curated = {
      householdsTotal: n, peopleOutOfWorkPer100: stats.outOfWork, typicalWeeklyPay: stats.medianPay, foodSpendPerHousehold: flow.food / n,
      ...wealth, townHallCash: this.townHall, homelessHouseholds: stats.homeless, careDenials: this.counts.careDenied,
      firmsOpen: firms.length, firmsStruggling: states.struggling, firmsGrowing: states.growing, firmsSteady: states.steady,
      bankActiveLoans: firms.filter(firm => firm.loan > 0).length, bankDefaultAmountThisTick: this.writtenOffNow, bankDefaultsTotal: this.defaults,
      publicWorksJobs: sum(firms, firm => (firm.sector === 'PublicWorks' ? firm.staff : 0)), happiness: 100 * stats.mood,
      salesExceptRentThisWeek: sum(firms, firm => (firm.sector === 'Housing' ? 0 : firm.sales)), townHallIncome: this.public.income,
      familySupportPaid: flow.support, topTenthShare, bottomHalfShare,
    }
    for (const sector of SECTORS) curated[PRICE_KEY[sector]] = this.meanPrice(sector)
    const crew = firms.find(firm => firm.sector === 'PublicWorks')
    if (crew) curated.publicWorks = { moved: this.crewMoved, paid: crew.paid, left: crew.cash, staff: crew.staff }
    return curated
  }

  stats() {
    const { n } = this
    const pays = []
    let looking = 0
    let able = 0
    let homeless = 0
    let mood = 0
    let health = 0
    let arrears = 0
    let late = 0
    for (let i = 0; i < n; i += 1) {
      if (this.firm[i]) pays.push(this.pay[i])
      else if (this.able[i]) looking += 1
      // Someone who fell ill this week still has the job until next week.
      if (this.able[i]) able += 1
      if (!this.owns[i] && this.landlord[i] < 0) homeless += 1
      mood += this.moods[i]
      health += this.health[i]
      arrears += this.owes[i]
      if (this.owes[i] > 0) late += 1
    }
    const sorted = Float64Array.from(pays).sort()
    const half = sorted.length >> 1
    const medianPay = sorted.length ? (sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2) : 0
    return {
      outOfWork: able ? (100 * looking) / able : 0, medianPay, meanPay: pays.length ? sum(pays, pay => pay) / pays.length : 0,
      homeless, mood: mood / n, health: health / n, arrears, late,
    }
  }

  paymentSnapshot(stats) {
    const { flow, payment } = this
    const scenario = { timing: payment.payment_sequence, care: payment.payment_care_mode, assistance: payment.payment_assistance }
    if (payment.payment_sequence === 'legacy') return { scenario, parameters: payment, coverage: 'legacy_sequence_no_payment_book' }
    const fiscal = { restricted_cash: {}, total_restricted_cash: 0 }
    // Absent until the town has had a program, as on the server.
    if (this.creditSeen) fiscal.food_credit = { issued: flow.credit, redeemed: 0.9 * flow.credit, outstanding: this.creditLeft }
    const loans = this.firms.filter(firm => firm.loan > 0)
    return {
      scenario, parameters: payment, coverage: 'settled_tick_and_live_claims',
      income: {
        ordinary_gross: flow.gross, ordinary_net: flow.net, ordinary_tax: flow.tax, benefits_paid: flow.support, ceo_paid: 0,
        benefits_denied: 0, unpaid_employed_count: 0, unpaid_employed_shortfall: 0, wage_claim_count: 0, wage_claim_outstanding: 0,
      },
      rent: {
        current_paid: flow.rent, arrears_paid: flow.back, relief_paid: 0, evictions_this_tick: flow.evicted,
        arrears_outstanding: stats.arrears, households_in_arrears: stats.late,
      },
      care: {
        completed_visits: this.counts.careCompleted, consent_or_budget_deferrals: 0, funding_denials: flow.refused, physical_waits: 0,
        due_age_buckets: { '0_3': 0, '4_12': 0, '13_51': 0, '52_plus': 0 }, due_age_255_plus: 0,
      },
      fiscal,
      loans: {
        v1_active: 0, v2_active: loans.length, v1_outstanding: 0, v2_outstanding: sum(loans, firm => firm.loan), v2_missed_claims: 0,
        defaults_total: this.defaults, defaults_retained: this.defaults, cooldown_active: 0, new_annual_quote_shift: payment.payment_annual_quote_shift,
      },
      projects: { housing_active: 0, housing_by_status: {}, services_active: false, services_status: 'none', services_payables: 0 },
    }
  }

  subject(id) {
    const firm = this.byId[this.firm[id]]
    const secure = Boolean(this.owns[id] || this.landlord[id] > 0)
    const renting = this.landlord[id] > 0
    const cash = 0.35 * this.savings[id]
    const wage = this.pay[id]
    const hoped = wage || 50 * this.index * (0.55 + this.skill[id]) * Math.max(0.6, 1 - 0.01 * this.idle[id])
    const row = {
      id, name: `Subject-${id}`, age: this.age[id], state: firm ? 'WORKING' : 'UNEMPLOYED', medicalStatus: 'none',
      employer: firm?.name ?? 'Unemployed', employerCategory: firm?.sector ?? null, wage, expectedWage: hoped, reservationWage: 0.95 * hoped,
      isEmployed: Boolean(firm), cash, savings: this.savings[id], netWorth: this.savings[id], happiness: this.moods[id], health: this.health[id],
      morale: this.moods[id], skills: Math.min(1, this.skill[id]), medicalDebt: 0, unemploymentDuration: firm ? 0 : this.idle[id],
      canWork: Boolean(this.able[id]), ownsHousing: Boolean(this.owns[id]), hasRental: renting, metHousingNeed: secure, housingSecurity: secure,
      monthlyRent: renting ? this.rent[id] * this.priceCap.Housing : 0, rentArrears: this.owes[id],
      leaseRenewalTick: renting ? this.tick + (52 - ((id + this.tick) % 52)) : -1,
      needs: { food: this.food[id] / 7.5, housing: secure ? 1 : 0, healthcare: 0 },
    }
    if (this.lean && !this.pinned.includes(id)) return row
    const { events, ...history } = this.subjects.get(id)
    return {
      ...row,
      ...(this.creditSeen ? { groceryCardBalance: 0, groceryCardSpent: 0 } : {}),
      expectedWageReason: {
        mode: firm ? 'EMPLOYED_ANCHOR' : 'UNEMPLOYED_DECAY', gapToCurrentWage: hoped - wage, wageExpectationAlpha: 0.1, durationPressure: 0,
        cashPressure: 0, healthPressure: 0, decayFactor: 1, marketAnchorEstimate: hoped, unemploymentDuration: row.unemploymentDuration,
        tags: firm ? ['current_wage_anchor'] : ['unemployment_duration_pressure'],
      },
      traits: this.traits(id),
      history: Object.fromEntries(Object.entries(history).map(([key, points]) => [key, points.slice()])),
      recentEvents: events.slice(-5),
    }
  }

  remember(stats) {
    if (this.tick !== 1 && this.tick % HISTORY_EVERY) return
    const { tick } = this
    const values = {
      gdp: stats.sales / 1e6, unemployment: stats.outOfWork, wage: stats.meanPay, medianWage: stats.medianPay, happiness: 100 * stats.mood,
      health: 100 * stats.health, govProfit: this.public.balance / 1e6, govDebt: Math.max(0, -this.townHall) / 1e6, firmCount: this.firms.length,
      netWorth: this.totalSavings / 1e6, gini: this.wealth.gini, top10Share: this.wealth.topTenthShare, bottom50Share: this.wealth.bottomHalfShare,
    }
    for (const name of HISTORIES) this.histories[name].push({ tick, value: values[name] })
    for (const sector of SECTORS) {
      this.priceHistory[sector.toLowerCase()].push({ tick, value: this.meanPrice(sector) ?? 0 })
      this.supplyHistory[sector.toLowerCase()].push({ tick, value: sector === 'Housing' ? this.n : 0 })
    }
    for (const [id, memory] of this.subjects) {
      const now = { cash: 0.35 * this.savings[id], wage: this.pay[id], happiness: 100 * this.moods[id], health: 100 * this.health[id], netWorth: this.savings[id] }
      for (const [key, value] of Object.entries(now)) memory[key].push({ tick, value })
    }
  }

  frame() {
    const { tick, firms, counts } = this
    const stats = this.stats()
    const curated = this.curated(stats)
    stats.sales = curated.salesExceptRentThisWeek
    this.remember(stats)

    // Opened now, but they only have staff once the week's hiring is done.
    for (const firm of firms) {
      if (firm.opened === tick) this.news.push(this.event('firm_opened', firm.id, { firmId: firm.id, firmName: firm.name, sector: firm.sector, value: firm.staff }))
    }
    const order = ['firm_closed', 'firm_opened', 'policy_changed', 'loan_default', 'shock', 'regime']
    const all = [...this.news.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type)), ...this.familyNews]
    const events = all.slice(0, EVENT_CAP)
    counts.detailed = events.length
    counts.dropped = all.length - events.length
    for (const { householdId, type, firmName, value } of events) {
      if (householdId != null) this.subjects.get(householdId).events.push({ tick, type, firmName, value })
    }
    this.closed = this.closed.filter(firm => tick - firm.closedTick <= 52)

    const debt = Math.max(0, -this.townHall) / 1e6
    const list = points => points.slice()
    const metrics = {
      unemployment: stats.outOfWork, gdp: stats.sales / 1e6, govDebt: debt, govProfit: this.public.balance / 1e6, govRevenue: this.public.income / 1e6,
      govTransfers: this.flow.support / 1e6, govInvestments: this.public.invested / 1e6, govOwnedFirms: firms.filter(firm => firm.baseline).length,
      activeLoans: 0, payment: this.paymentSnapshot(stats), bondPurchases: this.public.invested / 1e6, policyChanges: [...this.policyChanges],
      latestGovernmentDecision: null,
      llmGovernment: {
        enabled: false, status: 'disabled', provider: null, model: '', snapshotTick: null, appliedTick: null, latestDecision: {}, lastError: null,
        acceptedChangeCount: 0, rejectedChangeCount: 0,
      },
      governmentPolicy: { ...this.rules }, happiness: curated.happiness, avgWage: stats.meanPay,
      inflation: {
        definition: 'ecosim.posted-consumer-prices.v1', tick, index: 100 * this.index, weekly_rate: 0.0004, annual_rate: 0.02, matched_basket_share: 1,
        basket_weights: {}, category_indices: {},
      },
      avgRealWage: stats.meanPay / this.index, avgExpectedWage: stats.meanPay, avgExpectedWageUnemployed: 0.8 * stats.meanPay,
      netWorth: this.totalSavings / 1e6, giniCoefficient: curated.gini, top10Share: curated.topTenthShare, bottom50Share: curated.bottomHalfShare,
      tickComputeMs: 0,
      ...Object.fromEntries(HISTORIES.map(name => [`${name}History`, list(this.histories[name])])),
      priceHistory: Object.fromEntries(Object.entries(this.priceHistory).map(([key, points]) => [key, list(points)])),
      supplyHistory: Object.fromEntries(Object.entries(this.supplyHistory).map(([key, points]) => [key, list(points)])),
      trackedSubjects: this.tracked.map(id => this.subject(id)),
      pinnedHouseholdIds: [...this.pinned],
    }
    return {
      tick, metrics, logs: [{ tick, type: 'SYS', txt: `Tick ${tick} completed in 0.00s (0 ms).` }],
      schemaVersion: 'frame-2', frameProfile: this.lean ? 'lean' : 'legacy', arm: { ...this.arm }, horizonTick: this.horizon,
      events, eventCounts: { ...counts }, firmsClosed: this.closed.map(firm => ({ ...firm })), projectionMs: 0, curated,
      firms: firms.map(firm => ({
        id: firm.id, name: firm.name, sector: firm.sector, cash: firm.cash, staff: firm.staff, price: firm.price, lastRevenue: firm.sales,
        lastProfit: firm.profit, state: firm.state, isBaseline: firm.baseline,
      })).sort((a, b) => b.cash - a.cash),
      frameBytesPrev: 0, serializeMsPrev: 0,
    }
  }

  // Whether this week's frame is followed by a PEOPLE message.
  peopleDue() {
    return this.every > 0 && this.tick > 0 && (this.tick === 1 || this.tick % this.every === 0)
  }

  people() {
    const { n } = this
    const each = get => Array.from({ length: n }, (_, i) => get(i))
    const owes = whole(each(i => Math.ceil(this.owes[i] - 0.01)), Uint16Array, 65535)
    const columns = {
      work: Uint8Array.from(each(i => (this.firm[i] ? 0 : this.able[i] ? 1 : 2))),
      firm: Uint32Array.from(this.firm),
      savings: whole(this.savings, Uint32Array, 4294967295),
      pay: whole(this.pay, Uint16Array, 65535),
      owes,
      rent: whole(each(i => (this.landlord[i] > 0 ? this.rent[i] * this.priceCap.Housing : 0)), Uint16Array, 65535),
      mood: whole(each(i => 100 * this.moods[i]), Uint8Array, 100),
      health: whole(each(i => 100 * this.health[i]), Uint8Array, 100),
      home: Uint8Array.from(each(i => (this.owns[i] ? 2 : this.landlord[i] > 0 ? 0 : 1) + (owes[i] ? 4 : 0))),
    }
    const pack = all => Object.fromEntries(Object.entries(all).map(([name, values]) => [name, toBase64(values)]))
    // Help that reaches every fifth household counts as payouts from the oldest shop that is not the town's.
    const shop = this.firms.find(firm => !firm.baseline && (firm.sector === 'Food' || firm.sector === 'Services'))
    const money = Object.fromEntries(MONEY.map(name => [name, Int32Array.from(this.moved[name], Math.round)]))
    if (shop) for (let i = 2; i < n; i += 5) (money.share[i] = money.hall[i]), (money.hall[i] = 0)
    const flows = { from: this.movedFrom, columns: pack({ ...money, firm: Uint32Array.from(money.share, paid => (paid ? shop.id : 0)) }) }
    return { type: 'PEOPLE', tick: this.tick, count: n, columns: pack(columns), flows }
  }

  // Starts adding up everyone's money again, from next week.
  countMoney() {
    this.moved = Object.fromEntries(MONEY.map(name => [name, new Float64Array(this.n)]))
    this.movedFrom = this.tick + 1
  }
}

export const createTown = config => new MadeUpTown(config)
