// Plays a real town through src/island/live and compares it with what the server's messages said, worked out
// here a second time from the raw messages. Needs Node 22 and a running server:
//   python -m uvicorn backend.server:app --port 8122
//   node scripts/island/live-check.mjs [--url ws://127.0.0.1:8122/ws] [--homes 200] [--years 2] [--seed 42] [--towns 1] [--policy '{}']
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { DEFAULT_POLICY } from '../../src/next/catalog.js'
import { startRun } from '../../src/island/live/run.js'

const { values: args } = parseArgs({ options: {
  url: { type: 'string', default: 'ws://127.0.0.1:8122/ws' },
  homes: { type: 'string', default: '200' },
  years: { type: 'string', default: '2' },
  seed: { type: 'string', default: '42' },
  towns: { type: 'string', default: '1' },
  policy: { type: 'string', default: '{}' }, // rules of every town, as JSON, on top of the usual ones
} })

const logs = []
class Tapped extends globalThis.WebSocket {
  constructor(url) {
    super(url)
    const log = []
    logs.push(log)
    this.addEventListener('message', event => log.push(JSON.parse(event.data)))
  }
}

// ---- play it, the way a screen would: it moves on as weeks come in, and changes one rule on the way
const began = Date.now()
const rules = { ...DEFAULT_POLICY, ...JSON.parse(args.policy) }
const policies = [rules, { ...rules, minimum_wage_policy: 'high' }]
let changed = false
let furthest = 0
const run = await new Promise((resolve, reject) => {
  const late = setTimeout(() => reject(new Error(`No end in sight after ten minutes`)), 600_000)
  startRun({
    households: Number(args.homes), years: Number(args.years), seed: Number(args.seed),
    towns: Array.from({ length: Number(args.towns) }, (_, i) => ({ label: `Town ${'ABCD'[i]}`, name: `Town ${i + 1}`, rule: '', policy: policies[i % 2] })),
  }, {
    url: args.url,
    WebSocketImpl: Tapped,
    onChange(now) {
      if (now.state === 'lost' || now.state === 'failed') {
        clearTimeout(late)
        reject(new Error(`${now.state}: ${now.message} (${now.error})`))
        return
      }
      const live = Math.min(...now.towns.map(town => town.live))
      const newest = Math.max(...now.towns.map(town => town.w.pay.length - 1))
      furthest = Math.max(furthest, newest - Math.max(0, live))
      if (!changed && live >= 31) {
        changed = true
        now.setRules(0, { benefit_level: rules.benefit_level === 'high' ? 'neutral' : 'high' })
      }
      if (now.state === 'done') {
        clearTimeout(late)
        // The land of the last weeks is still being worked out: look once it is in.
        setTimeout(() => resolve(now), 2000)
      } else {
        now.shown(Math.max(0, live))
      }
    },
  })
})
const took = (Date.now() - began) / 1000

// ---- compare
const width = { work: 1, firm: 4, savings: 4, pay: 2, owes: 2, rent: 2, mood: 1, health: 1, home: 1 }
const column = (message, name) => {
  const bytes = Buffer.from(message.columns[name], 'base64')
  return Array.from({ length: message.count }, (_, i) => bytes.readUIntLE(i * width[name], width[name]))
}
const tally = {}
const series = {}
const wrong = []
// Rounded numbers may differ by half of their last digit from the exact one.
function same(group, where, got, want, room = 0) {
  const row = tally[group] ??= { compared: 0, worst: 0, wrong: 0 }
  row.compared += 1
  const gap = typeof want === 'number' && typeof got === 'number' ? Math.abs(got - want) : got === want ? 0 : Infinity
  row.worst = Math.max(row.worst, gap)
  if (gap > room + 1e-9) {
    row.wrong += 1
    if (wrong.length < 20) wrong.push(`${group} ${where}: town has ${got}, server said ${want}`)
  }
}

// One line per weekly number, so a number that was 0 all along does not pass for one that was checked.
function weeklySame(group, key, week, got, want, room) {
  same(group, `${key} week ${week}`, got, want, room)
  const row = series[`${group}.${key}`] ??= { weeks: 0, 'not 0': 0, 'server, most': -Infinity, 'worst gap': 0 }
  row.weeks += 1
  if (want) row['not 0'] += 1
  row['server, most'] = Math.max(row['server, most'], Math.round((want ?? 0) * 100) / 100)
  row['worst gap'] = Math.max(row['worst gap'], Math.round(Math.abs((got ?? 0) - (want ?? 0)) * 1000) / 1000)
}

run.towns.forEach((town, at) => {
  const log = logs[at]
  const setup = log.find(message => message.type === 'SETUP_COMPLETE')
  const frames = log.filter(message => message.metrics && !message.type)
  const people = log.filter(message => message.type === 'PEOPLE')
  const n = setup.people.ids.length
  const weeks = Number(args.years) * 52
  same('length', 'weeks', frames.length, weeks)
  same('length', 'live', town.live, weeks - 1)
  same('length', 'readings', people.length, town.steps)

  const figures = people.map(message => {
    const { curated } = frames[message.tick - 1]
    const [work, savings, home] = ['work', 'savings', 'home'].map(name => column(message, name))
    const rich = savings.slice().sort((a, b) => a - b)
    const total = list => list.reduce((a, b) => a + b, 0)
    const count = kind => work.filter(code => code === kind).length
    return {
      tick: message.tick,
      out: curated.peopleOutOfWorkPer100, work: (100 * count(0)) / n, ill: (100 * count(2)) / n,
      late: home.filter(bits => bits & 4).length, mid: rich[Math.floor(n / 2)], lo: rich[Math.floor(n / 10)], hi: rich[Math.floor((n * 9) / 10)],
      top: (100 * total(rich.slice(-Math.floor(n / 10)))) / total(rich), bot: (100 * total(rich.slice(0, Math.floor(n / 2)))) / total(rich),
    }
  })

  for (const frame of frames) {
    const t = frame.tick - 1
    const C = frame.curated
    const P = frame.metrics.payment
    const Q = frame.eventCounts
    const weekly = {
      pay: [C.typicalWeeklyPay, 0.05], mood: [C.happiness, 0.05], food: [C.foodSpendPerHousehold, 0.05],
      pf: [C.priceFood, 0.005], ph: [C.priceHousing, 0.005], ps: [C.priceServices, 0.005], hall: [C.townHallCash, 0.5],
      sales: [C.salesExceptRentThisWeek / n, 0.05], tax: [C.townHallIncome / n, 0.05], help: [C.familySupportPaid / n, 0.05],
      open: [C.firmsOpen, 0], weak: [C.firmsStruggling, 0], nohome: [C.homelessHouseholds, 0.5],
      wages: [P.income.ordinary_net / n, 0.05], wtax: [P.income.ordinary_tax / n, 0.05],
      rent: [(P.rent.current_paid + P.rent.arrears_paid) / n, 0.05], card: [(P.fiscal.food_credit?.issued ?? 0) / n, 0.005],
    }
    const next = figures.findIndex(row => row.tick >= frame.tick)
    const b = figures[next]
    const a = figures[Math.max(0, next - 1)]
    const u = a === b ? 0 : (frame.tick - a.tick) / (b.tick - a.tick)
    for (const key of ['out', 'work', 'ill', 'late', 'mid', 'lo', 'hi', 'top', 'bot']) {
      weekly[key] = [a[key] + (b[key] - a[key]) * u, ['mid', 'lo', 'hi'].includes(key) ? 0.5 : 0.05]
    }
    for (const [key, [want, room]] of Object.entries(weekly)) weeklySame('w', key, frame.tick, town.w[key][t], want, room)
    same('w', 'keys', Object.keys(weekly).length, Object.keys(town.w).length)
    const hall = {
      inc: C.townHallIncome, sup: C.familySupportPaid, hired: Q.hired, laid: Q.laidOff, out: P.rent.evictions_this_tick,
      no: P.care.funding_denials + Q.careDenied, seen: Q.careCompleted, bad: Q.loanDefaults, debt: frame.metrics.govDebt * 1e6,
    }
    for (const [key, want] of Object.entries(hall)) weeklySame('g', key, frame.tick, town.g[key][t], want, 0.5)
    const rules = town.pt.filter(([tick]) => tick <= frame.tick).at(-1)[1]
    for (const [lever, value] of Object.entries(frame.metrics.governmentPolicy)) same('rules', `${lever} week ${frame.tick}`, rules[lever], value)
  }

  // Twenty people, from the frames' own sample of households rather than from the people messages.
  const samples = people.map(message => new Map(frames[message.tick - 1].metrics.trackedSubjects.map(one => [one.id, one])))
  const followed = [...samples[0].keys()].filter(id => samples.every(sample => sample.has(id))).slice(0, 20)
  same('length', 'people followed', followed.length, 20)
  for (const id of followed) {
    const person = town.hh[setup.people.ids.indexOf(id)]
    samples.forEach((sample, k) => {
      const one = sample.get(id)
      const frame = frames[people[k].tick - 1]
      const where = `${id} reading ${k}`
      const employer = one.isEmployed ? frame.firms.find(firm => firm.name === one.employer)?.id : 0
      same('person', `work of ${where}`, person.s[k], one.isEmployed ? 'w' : one.canWork ? 'l' : 'o')
      same('person', `employer of ${where}`, person.j[k], employer)
      same('person', `savings of ${where}`, person.c[k], one.savings, 0.5)
      same('person', `pay of ${where}`, person.pay[k], one.isEmployed ? one.wage : 0, 0.5)
      same('person', `mood of ${where}`, person.m[k], one.happiness * 100, 0.5)
      same('person', `health of ${where}`, person.he[k], one.health * 100, 0.5)
      same('person', `rent owed by ${where}`, person.owe[k], Math.max(0, Math.ceil(one.rentArrears - 0.01)))
      same('person', `home of ${where}`, person.noHome(k), !one.housingSecurity)
    })
  }

  // The town as a whole, against figures the server works out by itself.
  const J = (i, k) => town.folk.J[i * town.steps + k]
  people.forEach((message, k) => {
    const frame = frames[message.tick - 1]
    const staff = new Map()
    let homeless = 0
    let looking = 0
    for (let i = 0; i < n; i += 1) {
      staff.set(J(i, k), (staff.get(J(i, k)) ?? 0) + 1)
      homeless += town.hh[i].noHome(k)
      looking += town.hh[i].s[k] === 'l'
    }
    same('no home', `reading ${k}`, homeless, frame.curated.homelessHouseholds)
    // Somebody can keep a job they are no longer fit for, so the people looking are at most the server's share of everyone.
    same('out of work', `reading ${k}`, looking <= Math.ceil((frame.curated.peopleOutOfWorkPer100 * n) / 100), true)
    same('out of work', `behind on rent, reading ${k}`, town.hh.filter(one => one.late(k)).length, town.w.late[message.tick - 1])
    town.firms.forEach((shop, position) => {
      const row = frame.firms.find(firm => firm.id === shop.id)
      if (k < shop.from_) return
      const q = k - shop.from_
      same('shops', `staff of ${shop.n} reading ${k}`, shop.st[q], row?.staff ?? 0)
      same('shops', `people at ${shop.n} reading ${k}`, staff.get(position) ?? 0, row?.staff ?? 0)
      same('shops', `cash of ${shop.n} reading ${k}`, shop.cash[q], row?.cash ?? 0, 0.5)
      same('shops', `sales of ${shop.n} reading ${k}`, shop.rv[q], row?.lastRevenue ?? 0, 0.5)
      same('shops', `profit of ${shop.n} reading ${k}`, shop.pf[q], row?.lastProfit ?? 0, 0.5)
      same('shops', `price of ${shop.n} reading ${k}`, shop.pr[q], row?.price ?? 0, 0.005)
      same('shops', `state of ${shop.n} reading ${k}`, shop.z[q], row ? { struggling: 's', growing: 'g', steady: 'y' }[row.state] : 'x')
    })
    same('shops', `open reading ${k}`, frame.firms.every(firm => town.firms.some(shop => shop.id === firm.id)), true)
  })
  same('land', 'every open shop with land has a full row', Object.values(town.sites).filter(site => site.w.length === town.steps && site.a.length === town.steps).length, Object.keys(town.sites).length)
  same('land', 'banks are handed out in full', ['Food', 'Services'].every(kind => {
    const given = Object.values(town.sites).filter(site => site.bank === kind).reduce((sum, site) => sum + site.a.at(-1), 0)
    return Math.abs(given - 1000) <= 20
  }), true)
  same('names', 'shops with a name of their own', new Set(town.firms.map(shop => shop.n)).size, town.firms.length)
  if (at === 0) same('decisions', 'the rule changed on the way', town.ai.filter(one => one.mine && one.ok).length, 1)
  const closed = town.firms.filter(shop => shop.z.endsWith('x')).length
  console.log(`${town.name}: ${n} people, ${frames.length} weeks, ${people.length} readings, ${town.firms.length} shops (${closed} closed), rule change ${JSON.stringify(town.ai[0]?.ch ?? null)} after week ${town.ai[0]?.t ?? '-'}`)
})

run.close()
console.log(`${took.toFixed(0)} s, at most ${furthest} weeks ahead of the screen`)
console.table(tally)
console.table(series)
const never = Object.entries(series).filter(([, row]) => !row['not 0']).map(([key]) => key)
console.log(never.length ? `Always 0 in this run, so not checked: ${never.join(', ')}` : 'Every weekly number was something other than 0 at least once')
for (const line of wrong) console.log(line)
process.exit(wrong.length ? 1 : 0)
