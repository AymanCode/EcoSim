// The made-up server against the contract in docs/ISLAND.md and docs/WEBSOCKET_PROTOCOL.md, and against the
// client that already speaks to the real one. Run from frontend-react/:
//   npx vitest run --maxWorkers=2 scripts/island/made-up.test.mjs
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { MessageChannel } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { createExperiment } from '../../src/next/live/experiment.js'
import { setupConfigs } from '../../src/next/live/plan.js'
import { ExperimentRegister, sortChanges } from './made-up-rules.mjs'
import { Session, startServer } from './made-up-server.mjs'
import { createTown, toBase64 } from './made-up-town.mjs'

const TYPES = { work: Uint8Array, firm: Uint32Array, savings: Uint32Array, pay: Uint16Array, owes: Uint16Array, rent: Uint16Array, mood: Uint8Array, health: Uint8Array, home: Uint8Array }
const LEAN = { frame_profile: 'lean', payment_sequence: 'income_first' }
const lean = config => createTown({ num_households: 400, seed: 7, people_every: 4, ...LEAN, ...config })
const total = (list, get) => list.reduce((sum, item) => sum + get(item), 0)

function decode({ columns, count }) {
  expect(Object.keys(columns)).toEqual(Object.keys(TYPES))
  return Object.fromEntries(Object.entries(columns).map(([name, text]) => {
    const bytes = Uint8Array.from(atob(text), letter => letter.charCodeAt(0))
    expect(bytes.length).toBe(count * TYPES[name].BYTES_PER_ELEMENT)
    return [name, new TYPES[name](bytes.buffer)]
  }))
}

const run = (town, weeks) => Array.from({ length: weeks }, () => town.step())
const digest = value => createHash('sha1').update(JSON.stringify(value)).digest('hex')

describe('the town', () => {
  test('everyone adds up to the totals of the same week', () => {
    const town = lean({ num_households: 1000 })
    let checked = 0
    for (const frame of run(town, 60)) {
      if (frame.tick !== 60) continue
      const people = decode(town.people())
      const { curated, firms } = frame
      const staff = new Map()
      for (const id of people.firm) if (id) staff.set(id, (staff.get(id) ?? 0) + 1)
      for (const firm of firms) expect(firm.staff).toBe(staff.get(firm.id) ?? 0)
      expect(total(firms, firm => firm.staff)).toBe(people.work.filter(code => code === 0).length)
      expect(people.home.filter(bits => bits & 1).length).toBe(curated.homelessHouseholds)
      expect(people.home.filter(bits => bits & 4).length).toBe(people.owes.filter(Boolean).length)
      const pays = Array.from(people.pay).filter(Boolean).sort((a, b) => a - b)
      expect(Math.abs(pays[pays.length >> 1] - curated.typicalWeeklyPay)).toBeLessThan(1.5)
      expect(total(firms.filter(firm => firm.sector !== 'Housing'), firm => firm.lastRevenue)).toBeCloseTo(curated.salesExceptRentThisWeek, 4)
      expect(total(firms.filter(firm => firm.sector === 'Food'), firm => firm.lastRevenue) / 1000).toBeCloseTo(curated.foodSpendPerHousehold, 4)
      expect(frame.metrics.govRevenue).toBeCloseTo(curated.townHallIncome / 1e6, 9)
      for (const subject of frame.metrics.trackedSubjects) {
        expect(people.savings[subject.id]).toBe(Math.round(subject.savings))
        expect(people.mood[subject.id]).toBe(Math.round(100 * subject.happiness))
        expect(people.work[subject.id]).toBe(subject.isEmployed ? 0 : subject.canWork ? 1 : 2)
      }
      checked += 1
    }
    expect(checked).toBe(1)
  })

  test('jobs change hands exactly as the counts say, and people only work at open shops', () => {
    const town = lean()
    let before = 0
    for (const { tick, eventCounts, firms } of run(town, 80)) {
      const now = total(firms, firm => firm.staff)
      expect(now - before, `week ${tick}`).toBe(eventCounts.hired - eventCounts.laidOff)
      before = now
    }
  })

  test('has the trouble a town has: shops come and go, some owe rent, have no home, are ill', () => {
    const town = lean({ num_households: 2000 })
    const frames = run(town, 156)
    const seen = key => total(frames, frame => frame.eventCounts[key])
    for (const key of ['firmsOpened', 'firmsClosed', 'loanDefaults', 'careCompleted', 'careDenied', 'hired', 'laidOff', 'shocks']) expect(seen(key), key).toBeGreaterThan(0)
    const people = decode(town.people())
    const share = test_ => people.work.filter((_, i) => test_(i)).length / 2000
    expect(share(i => people.work[i] === 2)).toBeGreaterThan(0.02)
    expect(share(i => people.home[i] & 4)).toBeGreaterThan(0.005)
    expect(share(i => people.home[i] & 1)).toBeGreaterThan(0)
    expect(share(i => people.home[i] & 1)).toBeLessThan(0.1)
    expect(total(frames, frame => frame.metrics.payment.rent.evictions_this_tick)).toBeGreaterThan(0)
    expect(frames[0].firms.length).toBeLessThan(25)
    expect(frames.at(-1).firms.length).toBeGreaterThan(50)
    expect(frames.at(-1).firms.length).toBeLessThan(70)
    for (const { firms } of frames) {
      expect(new Set(firms.map(firm => firm.id)).size).toBe(firms.length)
      for (const firm of firms) for (const key of ['cash', 'price', 'lastRevenue', 'lastProfit']) expect(Number.isFinite(firm[key])).toBe(true)
    }
  })

  test('the same seed gives the same town, with people on or off, and twins part only when a rule changes', () => {
    const strip = frame => digest(frame)
    const a = lean()
    const b = lean({ people_every: undefined })
    expect(run(a, 30).map(strip)).toEqual(run(b, 30).map(strip))
    expect(b.setupComplete()).not.toHaveProperty('people')
    expect(b.setupComplete().config).not.toHaveProperty('people_every')
    a.configure({ public_works: 'on' })
    expect(strip(a.step())).not.toBe(strip(b.step()))
    expect(strip(lean({ seed: 8 }).step())).not.toBe(strip(lean().step()))
  })

  test('rules move what they are about', () => {
    const after = changes => {
      const town = lean({ num_households: 1000 })
      run(town, 40)
      const receipt = town.configure(changes)
      expect(receipt.rejected).toEqual({})
      return run(town, 20).at(-1)
    }
    const same = after({})
    const works = after({ public_works: 'on' })
    expect(works.curated.publicWorksJobs).toBeGreaterThan(30)
    expect(works.curated.peopleOutOfWorkPer100).toBeLessThan(same.curated.peopleOutOfWorkPer100)
    expect(after({ minimum_wage_policy: 'high' }).curated.typicalWeeklyPay).toBeGreaterThan(same.curated.typicalWeeklyPay)
    expect(after({ benefit_level: 'crisis' }).curated.familySupportPaid).toBeGreaterThan(1.3 * same.curated.familySupportPaid)
    expect(after({ wage_tax_rate: 0.3 }).curated.townHallIncome).toBeGreaterThan(1.3 * same.curated.townHallIncome)
    expect(after({ price_stabilization_target: 'food', price_stabilization_level: 'strict' }).curated.priceFood).toBeLessThan(0.9 * same.curated.priceFood)
    expect(same.metrics.payment.fiscal).not.toHaveProperty('food_credit')
    expect(after({ food_credit_policy: 'on', food_credit_weekly_budget: 300 }).metrics.payment.fiscal.food_credit.issued).toBe(300)
    expect(after({ food_credit_policy: 'on' }).metrics.payment.fiscal.food_credit.issued).toBe(500)
  })

  test('the town hall starts one crew with one transfer, and the crew stays while the rule is off', () => {
    const town = lean()
    const [first] = run(town, 1)
    expect(first.curated).not.toHaveProperty('publicWorks')
    expect(town.setupComplete().people.setupWeeks).toBe(10)
    const weeks = []
    for (const value of ['on', 'off', 'on']) {
      town.configure({ public_works: value })
      weeks.push(...run(town, 10).map(frame => frame.curated.publicWorks))
    }
    expect(weeks.map(week => week.moved)).toEqual([160 * 400, ...Array(29).fill(0)])
    let left = 0
    for (const week of weeks) {
      left += week.moved - week.paid
      expect(week.left).toBeCloseTo(left, 6)
      expect(week.staff).toBeGreaterThan(0)
    }
    expect(weeks[19].staff).toBeLessThanOrEqual(weeks[9].staff)
  })

  test('a town hall that overspends goes into debt, sent in millions', () => {
    const rules = { wage_tax_rate: 0, profit_tax_rate: 0, benefit_level: 'crisis', social_spending: 'high', infrastructure_spending: 'high', technology_spending: 'high', public_works: 'on' }
    const { curated, metrics } = run(lean({ initial_policy: rules }), 40).at(-1)
    expect(curated.townHallCash).toBeLessThan(0)
    expect(metrics.govDebt).toBeCloseTo(-curated.townHallCash / 1e6, 9)
  })

  test('without income_first there is no land tax and no grocery card', () => {
    const town = lean({ payment_sequence: 'legacy' })
    expect(town.setupComplete().config.applied_policy).not.toHaveProperty('land_tax')
    expect(town.configure({ land_tax: 1, food_credit_policy: 'on' })).toMatchObject({
      applied: {}, rejected: { land_tax: 'the land tax requires income_first', food_credit_policy: 'Grocery credit requires income_first' },
    })
  })

  test('packs little-endian bytes the same way with and without Buffer', () => {
    const values = Uint32Array.from({ length: 40000 }, (_, i) => i * 104729)
    const node = toBase64(values)
    const { Buffer } = globalThis
    try {
      globalThis.Buffer = undefined
      expect(toBase64(values)).toBe(node)
    } finally {
      globalThis.Buffer = Buffer
    }
    expect(toBase64(Uint16Array.of(1, 256))).toBe('AQAAAQ==')
  })

  test('10,000 people keep up with 10 weeks a second', () => {
    const town = lean({ num_households: 10000 })
    const started = performance.now()
    for (let week = 0; week < 40; week += 1) {
      JSON.stringify(town.step())
      if (town.peopleDue()) JSON.stringify(town.people())
    }
    const each = (performance.now() - started) / 40
    console.log(`10,000 people: ${each.toFixed(1)} ms a week`)
    expect(each).toBeLessThan(100)
  }, 20000)
})

describe('the rules', () => {
  test('a bad value refuses its own lever, a broken group rule only its group', () => {
    const { applied, rejected, requested } = sortChanges({}, { wage_tax_rate: 0.9, benefit_level: 'high', sector_subsidy_level: 25, nonsense: 1 })
    expect(applied).toEqual({ benefit_level: 'high' })
    expect(requested).toEqual({ wage_tax_rate: 0.9, benefit_level: 'high', sector_subsidy_level: 25 })
    expect(rejected).toEqual({
      wage_tax_rate: 'wage_tax_rate must be between 0.0 and 0.5, got 0.9',
      sector_subsidy_level: "sector_subsidy_level above 0 needs a sector_subsidy_target other than 'none'",
    })
  })
})

// A frame recorded from the real server: ours must have every key it has.
const RECORDED = 'src/test/fixtures/session-compare-small.jsonl'
test.runIf(existsSync(RECORDED))('frames have the shape of recorded ones', () => {
  const real = readFileSync(RECORDED, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line).message).filter(Boolean)
  const town = lean({ payment_sequence: 'legacy' })
  const setup = real.find(message => message.type === 'SETUP_COMPLETE')
  const ours = town.setupComplete()
  expect(Object.keys(ours.config)).toEqual(expect.arrayContaining(Object.keys(setup.config)))
  const frames = run(town, 40)
  const kind = value => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)
  const compare = (mine, theirs, path) => {
    for (const [key, value] of Object.entries(theirs)) {
      expect(mine, `${path}.${key}`).toHaveProperty(key)
      if (value === null || mine[key] === null) continue
      expect(kind(mine[key]), `${path}.${key}`).toBe(kind(value))
      if (kind(value) === 'object') compare(mine[key], value, `${path}.${key}`)
      else if (kind(value) === 'array' && value.length && mine[key].length && kind(value[0]) === 'object') compare(mine[key][0], value[0], `${path}.${key}[0]`)
    }
  }
  compare(frames.at(-1), real.filter(message => message.metrics).at(-1), 'frame')
})

describe('the server', () => {
  // jsdom swaps in its own Event, which Node's WebSocket refuses to send. Node's own is behind any message it makes.
  const { Event: jsdomEvent } = globalThis
  beforeAll(async () => {
    const { port1, port2 } = new MessageChannel()
    const message = await new Promise(done => {
      port2.onmessage = done
      port1.postMessage('')
    })
    port1.close()
    globalThis.Event = Object.getPrototypeOf(message.constructor)
  })
  afterAll(() => {
    globalThis.Event = jsdomEvent
  })

  const open = []
  afterEach(async () => {
    for (const end of open.splice(0)) await end()
  })

  async function serve(options) {
    const server = await startServer({ port: 0, speed: 0, ...options })
    open.push(server.close)
    return server
  }

  // A plain client: sends commands, and waits for messages in the order they came.
  function client(url) {
    const socket = new WebSocket(url)
    const log = []
    let wake = () => {}
    let read = 0
    socket.onmessage = event => {
      log.push(JSON.parse(event.data))
      wake()
    }
    const closed = new Promise(done => {
      socket.onclose = event => {
        done(event)
        wake()
      }
    })
    open.unshift(() => socket.close())
    return {
      log, closed, socket,
      send: message => socket.send(JSON.stringify(message)),
      async until(match) {
        for (;;) {
          while (read < log.length) {
            const message = log[read]
            read += 1
            if (typeof match === 'string' ? message.type === match : match(message)) return message
          }
          await new Promise(done => {
            wake = done
          })
        }
      },
    }
  }

  const isFrame = message => Boolean(message.metrics)
  const name = message => (isFrame(message) ? 'frame' : message.type ?? 'error')

  test('sends a week, then everyone, then the horizon, and answers commands in the real order', async () => {
    const { url } = await serve()
    const town = client(url)
    await town.until('SESSION')
    town.send({ command: 'SETUP', config: { num_households: 300, seed: 3, horizon_ticks: 8, people_every: 4, ...LEAN } })
    const setup = await town.until('SETUP_COMPLETE')
    expect(setup.people.every).toBe(4)
    expect(setup.people.ids).toEqual(Array.from({ length: 300 }, (_, i) => i))
    expect(setup.people.ages).toHaveLength(300)
    town.send({ command: 'CONFIG', config: { public_works: 'on' } })
    expect(await town.until('CONFIG_APPLIED')).toMatchObject({ applied: { public_works: 'on' }, rejected: {}, effectiveTick: 1 })
    town.send({ command: 'START' })
    await town.until('HORIZON_REACHED')
    const order = town.log.slice(town.log.findIndex(message => message.type === 'STARTED'))
    expect(order.map(message => `${name(message)} ${message.tick ?? ''}`.trim())).toEqual([
      'STARTED', 'frame 1', 'PEOPLE 1', 'frame 2', 'frame 3', 'frame 4', 'PEOPLE 4', 'frame 5', 'frame 6', 'frame 7', 'frame 8', 'PEOPLE 8', 'HORIZON_REACHED 8',
    ])
    expect(order[1].events).toContainEqual(expect.objectContaining({ type: 'policy_changed', text: 'public_works=on' }))
    decode(order[2])

    town.send({ command: 'START' })
    expect([(await town.until(() => true)).type, (await town.until(() => true)).type]).toEqual(['STARTED', 'HORIZON_REACHED'])
    town.send({ command: 'FINISH' })
    expect(await town.until('FINISHED')).toEqual({ type: 'FINISHED', tick: 8, analysisReady: false, runId: null, drained: 0 })
    town.send({ command: 'CONFIG', config: { public_works: 'off' } })
    expect((await town.until(message => message.error)).error).toBe('CONFIG failed: the run is finished; send EXTEND to continue, or START if it finished before its horizon')
    town.send({ command: 'EXTEND', ticks: 4 })
    expect(await town.until('EXTENDED')).toEqual({ type: 'EXTENDED', horizonTick: 12, tick: 8, resumed: true })
    expect(await town.until('HORIZON_REACHED')).toEqual({ type: 'HORIZON_REACHED', tick: 12 })
  })

  test('a running town queues a change and applies it before its next week; nothing follows STOPPED', async () => {
    const { url } = await serve({ speed: 20 })
    const town = client(url)
    await town.until('SESSION')
    town.send({ command: 'SETUP', config: { num_households: 200, horizon_ticks: 5000, ...LEAN } })
    town.send({ command: 'START' })
    await town.until(message => message.tick === 3)
    town.send({ command: 'CONFIG', config: { benefit_level: 'high' } })
    const queued = await town.until('CONFIG_QUEUED')
    const applied = await town.until('CONFIG_APPLIED')
    expect(applied.actionId).toBe(queued.actionId)
    const next = await town.until(isFrame)
    expect(next.tick).toBe(applied.effectiveTick)
    expect(next.metrics.governmentPolicy.benefit_level).toBe('high')
    town.send({ command: 'STOP' })
    await town.until('STOPPED')
    await new Promise(done => setTimeout(done, 150))
    expect(town.log.at(-1).type).toBe('STOPPED')
    town.send({ command: 'NOPE' })
    expect((await town.until(message => message.error)).validCommands).toContain('SETUP')
  })

  test('a client that falls behind, stops and starts again still gets one week at a time', async () => {
    const sent = []
    const waiting = []
    const channel = { text: text => sent.push(JSON.parse(text)) < 0, drained: next => waiting.push(next) }
    const session = new Session(channel, { speed: 0 }, new ExperimentRegister())
    const settle = () => new Promise(done => setTimeout(done, 60))
    const weeks = () => sent.filter(isFrame).length
    await session.receive(JSON.stringify({ command: 'SETUP', config: { num_households: 100, ...LEAN } }))
    await session.receive('{"command":"START"}')
    await settle()
    expect(weeks()).toBe(1)
    await session.receive('{"command":"STOP"}')
    await session.receive('{"command":"START"}')
    await settle()
    expect(weeks()).toBe(2)
    waiting[0]() // the first run's
    await settle()
    expect(weeks()).toBe(2)
    waiting[1]()
    await settle()
    expect(weeks()).toBe(3)
    session.end()
  })

  const PLAN = { households: 300, years: 1, seed: 11, towns: [{ label: 'Town A', color: 'red', policy: {} }, { label: 'Town B', color: 'blue', policy: { benefit_level: 'high' } }] }

  // The Run screen's own controller, unchanged.
  function experiment(url, id = 'exp-test', plan = PLAN) {
    const waiting = new Set()
    const controller = createExperiment({
      plan, url, experimentId: id, owner: 'me', WebSocketImpl: WebSocket,
      onChange: state => {
        for (const check of waiting) check(state)
      },
    })
    open.unshift(() => controller.close())
    controller.until = match => new Promise(done => {
      const check = state => {
        if (!match(state)) return
        waiting.delete(check)
        done(state)
      }
      waiting.add(check)
      check(controller.getState())
    })
    controller.connect()
    return controller
  }

  test('runs the real client from start to finish and on, twice at once', async () => {
    const { url } = await serve()
    const both = [experiment(url, 'exp-1'), experiment(url, 'exp-2')]
    for (const one of both) {
      await one.until(state => state.liveTick > 2)
      one.configure(0, { minimum_wage_policy: 'high' })
    }
    for (const one of both) {
      const state = await one.until(({ phase }) => phase === 'finished')
      expect(state.error).toBeNull()
      expect(state.arms.map(arm => arm.ticks.length)).toEqual([52, 52])
      expect(state.arms[0].receipts).toEqual([expect.objectContaining({ status: 'applied', applied: { minimum_wage_policy: 'high' } })])
      one.extend(8)
      expect((await one.until(({ phase, liveTick }) => phase === 'finished' && liveTick === 60)).arms[1].horizon).toBe(60)
    }
  }, 20000)

  test('a full server and a cut line reach the client as they would for real', async () => {
    const full = client((await serve({ full: true })).url)
    expect((await full.closed).code).toBe(1013)
    expect(full.log).toEqual([{ error: 'Maximum active simulation sessions reached (8)' }])

    const cut = experiment((await serve({ dropAt: 5 })).url)
    const { error, arms } = await cut.until(({ phase }) => phase === 'lost')
    expect(error.kind).toBe('lost')
    expect(Math.max(...arms.map(arm => arm.ticks.at(-1)))).toBe(5)
  })

  test('holds an experiment to one world and 10,000 people, and gives places back', async () => {
    const server = await serve()
    const configs = setupConfigs(PLAN, { experimentId: 'exp-shared', owner: 'me' })
    const ask = async config => {
      const town = client(server.url)
      await town.until('SESSION')
      town.send({ command: 'SETUP', config })
      return [town, await town.until(message => message.error || message.type === 'SETUP_COMPLETE')]
    }
    const [first, reply] = await ask(configs[0])
    expect(reply.config.experiment).toEqual({ id: 'exp-shared', armLabel: 'Town A', armCount: 2, householdCap: 5000 })
    expect((await ask({ ...configs[1], seed: 12 }))[1].error).toBe('SETUP failed: experiment exp-shared uses a different world (seed, firms, payment rules)')
    expect((await ask({ ...configs[1], num_households: 6000 }))[1].error).toBe('SETUP failed: 6000 households exceeds the per-arm cap of 5000 for 2 arms')
    expect((await ask(configs[0]))[1].error).toContain("arm label 'Town A' is already taken")
    first.socket.close()
    await first.closed
    expect((await ask(configs[0]))[1].type).toBe('SETUP_COMPLETE')
  })
})
