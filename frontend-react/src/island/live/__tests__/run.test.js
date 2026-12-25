import { describe, expect, it, vi } from 'vitest'
import { fakeSocketFactory } from '../../../next/__tests__/fakeSocket.js'
import { DEFAULT_POLICY } from '../../../next/catalog.js'
import { startRun } from '../run.js'
import { everyoneOf, setupOf, weeksOf } from './madeUp.js'

const N = 5
const planOf = count => ({
  households: N, years: 1, seed: 7,
  towns: Array.from({ length: count }, (_, i) => ({ label: `Town ${'ABCD'[i]}`, name: `Name ${i}`, rule: `rule ${i}`, policy: { ...DEFAULT_POLICY } })),
})

function boot(count = 1, set = true, options = { createLandPlan: null }) {
  const { FakeSocket, sockets } = fakeSocketFactory()
  const states = []
  const run = startRun(planOf(count), { onChange: r => states.push(r.state), WebSocketImpl: FakeSocket, url: 'ws://test/ws', ...options })
  if (set) {
    sockets.forEach((socket, i) => { socket.open(); socket.receive({ type: 'SESSION', sessionId: `s${i}` }) })
    sockets.forEach(socket => socket.receive({ type: 'SETUP_COMPLETE', config: setupOf(N, 52), people: everyoneOf(N) }))
  }
  return { run, sockets, states }
}
const weeks = (socket, from, to) => weeksOf(from, to, N).forEach(message => socket.receive(message))
const since = (socket, mark) => socket.commands().slice(mark)

describe('startRun', () => {
  it('asks for everyone every four weeks and fills its towns', () => {
    const { run, sockets, states } = boot(2)
    expect(sockets[0].sent[0]).toMatchObject({ command: 'SETUP', config: { people_every: 4, payment_sequence: 'income_first', arm_label: 'Town A', arm_count: 2 } })
    expect(run.towns.map(town => [town.name, town.rule, town.recorded])).toEqual([['Name 0', 'rule 0', false], ['Name 1', 'rule 1', false]])
    expect(states[0]).toBe('connecting')
    expect(run.state).toBe('running')
    sockets.forEach(socket => weeks(socket, 1, 2))
    expect(run.towns.map(town => town.live)).toEqual([0, 0])
  })

  it('holds the server over 8 weeks ahead and lets it go under 4', () => {
    const { run, sockets: [socket] } = boot()
    weeks(socket, 1, 9) // week index 8, 8 ahead of the screen
    expect(socket.commands()).toEqual(['SETUP', 'START'])
    weeks(socket, 10, 10)
    expect(socket.commands().at(-1)).toBe('STOP')
    expect(run.state).toBe('running')
    weeks(socket, 11, 11) // already on its way
    expect(socket.commands()).toHaveLength(3)
    run.shown(6) // 4 ahead
    expect(socket.commands()).toHaveLength(3)
    run.shown(6.5)
    expect(socket.commands().slice(3)).toEqual(['START'])
  })

  it('works out the land between messages, then moves live and says so', async () => {
    const { run, sockets, states } = boot(2, true, {})
    sockets.forEach(socket => weeks(socket, 1, 4))
    expect(run.towns.map(town => town.live)).toEqual([0, 0]) // week 1's land had to be done for week 4 to begin
    const said = states.length
    await vi.waitFor(() => expect(run.towns.map(town => town.live)).toEqual([3, 3]))
    expect(states.length).toBeGreaterThan(said)
    expect(run.towns[0].sites[1]).toMatchObject({ bank: 'Food', a: [1000, 1000] })
    run.close()
  })

  it('never holds before the reading the screen waits for', () => {
    const { run, sockets: [socket] } = boot()
    for (let tick = 1; tick <= 52; tick += 1) {
      expect(socket.commands().filter(command => command !== 'SETUP').at(-1)).toBe('START')
      weeks(socket, tick, tick)
      run.shown(Math.max(0, run.towns[0].live))
    }
    expect(run.towns[0].live).toBe(51)
  })

  it('keeps the player’s pause apart from the hold', () => {
    const { run, sockets: [socket] } = boot()
    weeks(socket, 1, 10)
    const mark = socket.sent.length
    run.pause()
    expect(run.state).toBe('paused')
    run.shown(9) // caught up, but still paused
    expect(since(socket, mark)).toEqual([])
    run.resume()
    expect(run.state).toBe('running')
    expect(since(socket, mark)).toEqual(['START'])

    run.pause()
    run.shown(0) // looking back while paused: too far ahead again
    run.resume()
    expect(since(socket, mark)).toEqual(['START', 'STOP'])
    run.shown(9)
    expect(since(socket, mark)).toEqual(['START', 'STOP', 'START'])
  })

  it('keeps two towns in step, and neither gets stuck in a hold', () => {
    const { run, sockets: [a, b] } = boot(2)
    weeks(a, 1, 4)
    expect(a.commands().at(-1)).toBe('STOP') // three weeks ahead of the other town
    weeks(b, 1, 4)
    expect(a.commands().at(-1)).toBe('START')
    weeks(a, 5, 7)
    weeks(b, 5, 7)
    weeks(a, 8, 10) // over 8 ahead of the screen
    expect([a, b].map(socket => socket.commands().at(-1))).toEqual(['STOP', 'STOP'])
    weeks(b, 8, 8)
    run.shown(Math.min(...run.towns.map(town => town.live)))
    expect(b.commands().at(-1)).toBe('START') // the one behind goes first
    expect(a.commands().at(-1)).toBe('STOP')
    weeks(b, 9, 10)
    expect(a.commands().at(-1)).toBe('START')
  })

  it('does not hold a slow town because the other one ran far ahead', () => {
    const { run, sockets: [a, b] } = boot(2)
    weeks(b, 1, 4)
    weeks(a, 1, 10) // 9 ahead of the screen, while the other is 3 ahead
    expect(run.state).toBe('running')
    expect([a, b].map(socket => socket.commands().at(-1))).toEqual(['STOP', 'START'])
    expect(a.commands().length + b.commands().length).toBeLessThan(12)
  })

  it('sends a rule while held and lists it once it is in', () => {
    const { run, sockets: [socket] } = boot()
    weeks(socket, 1, 10)
    run.setRules(0, { minimum_wage_policy: 'high' })
    expect(socket.sent.at(-1)).toEqual({ command: 'CONFIG', config: { minimum_wage_policy: 'high' } })
    socket.receive({ type: 'CONFIG_APPLIED', actionId: 'x', applied: { minimum_wage_policy: 'high' }, rejected: {}, effectiveTick: 11 })
    expect(run.towns[0].ai).toMatchObject([{ t: 10, mine: true, why: '' }])
  })

  it('answers a change of rules with its receipt, in the order they were sent', async () => {
    const { run, sockets: [socket] } = boot()
    weeks(socket, 1, 2)
    const first = run.setRules(0, { minimum_wage_policy: 'high' })
    const second = run.setRules(0, { bailout_budget: 5000 })
    const third = run.setRules(0, { public_works: 'on' })
    socket.receive({ type: 'CONFIG_QUEUED', actionId: 'a', tick: 2 })
    socket.receive({ type: 'CONFIG_QUEUED', actionId: 'b', tick: 2 })
    socket.receive({ error: 'CONFIG failed: the run is finished' })
    socket.receive({ type: 'CONFIG_APPLIED', actionId: 'b', applied: {}, rejected: { bailout_budget: 'needs a policy' }, effectiveTick: 3 })
    socket.receive({ type: 'CONFIG_APPLIED', actionId: 'a', applied: { minimum_wage_policy: 'high' }, rejected: {}, effectiveTick: 3 })
    await expect(first).resolves.toMatchObject({ applied: { minimum_wage_policy: 'high' }, effectiveTick: 3 })
    await expect(second).rejects.toThrow('needs a policy')
    await expect(third).rejects.toThrow('the run is finished')
  })

  it('refuses a change of rules when the town is gone', async () => {
    const { run, sockets: [socket] } = boot()
    const waiting = run.setRules(0, { public_works: 'on' })
    socket.serverClose()
    await expect(waiting).rejects.toThrow('gone')
    await expect(run.setRules(0, { public_works: 'on' })).rejects.toThrow('not connected')
    const other = boot().run
    const left = other.setRules(0, { public_works: 'on' })
    other.close()
    await expect(left).rejects.toThrow('gone')
    await expect(other.setRules(0, { public_works: 'on' })).rejects.toThrow('not connected')
  })

  it('finishes at the horizon, and carries on when asked for more', () => {
    const { run, sockets: [socket] } = boot()
    run.shown(51)
    weeks(socket, 1, 52)
    socket.receive({ type: 'HORIZON_REACHED', tick: 52 })
    expect(run.state).toBe('done')
    expect(socket.commands().at(-1)).toBe('FINISH')
    socket.receive({ type: 'FINISHED', tick: 52 })
    run.extend(52)
    expect(socket.sent.at(-1)).toEqual({ command: 'EXTEND', ticks: 52 })
    socket.receive({ type: 'EXTENDED', horizonTick: 104, tick: 52, resumed: true })
    expect(run.state).toBe('running')
    weeks(socket, 53, 56)
    expect(run.towns[0]).toMatchObject({ live: 55, horizon: 104, steps: 27, done: false })
  })

  it('holds a longer run too, when the screen is far behind', () => {
    const { run, sockets: [socket] } = boot()
    run.shown(51)
    weeks(socket, 1, 52)
    socket.receive({ type: 'HORIZON_REACHED', tick: 52 })
    run.shown(10)
    run.extend(52)
    socket.receive({ type: 'EXTENDED', horizonTick: 104, tick: 52, resumed: true })
    expect(socket.commands().at(-1)).toBe('STOP')
  })

  it('ends early, and does not start a held town again', () => {
    const { run, sockets: [socket] } = boot()
    weeks(socket, 1, 10)
    run.finish()
    run.shown(9)
    expect(socket.commands().slice(-2)).toEqual(['STOP', 'FINISH'])
    socket.receive({ type: 'FINISHED', tick: 10 })
    expect(run.state).toBe('done')
    expect(run.towns[0]).toMatchObject({ done: true, live: 7 })
  })

  it('says so when the connection drops, and keeps the weeks', () => {
    const { run, sockets: [a, b] } = boot(2)
    weeks(a, 1, 2)
    weeks(b, 1, 2)
    a.serverClose()
    expect(run).toMatchObject({ state: 'lost', kind: 'lost', message: expect.stringMatching(/connection was lost/) })
    expect(b.commands().at(-1)).toBe('STOP')
    expect(run.towns[0].live).toBe(0)
  })

  it('stays done when the connection drops after the last week', () => {
    const { run, sockets: [socket] } = boot()
    run.shown(51)
    weeks(socket, 1, 52)
    socket.receive({ type: 'HORIZON_REACHED', tick: 52 })
    socket.receive({ type: 'FINISHED', tick: 52 })
    socket.serverClose()
    expect(run.state).toBe('done')
    run.extend(52)
    expect(run.state).toBe('lost')
  })

  it.each([
    ['full', socket => { socket.open(); socket.receive({ error: 'Maximum active simulation sessions reached (8)' }) }, /busy/],
    ['out of reach', socket => socket.fail(), /could not reach/],
    ['refusing the setup', socket => { socket.open(); socket.receive({ type: 'SESSION' }); socket.receive({ error: 'SETUP failed: too many' }) }, /could not set up/],
    ['too old to send people', socket => { socket.open(); socket.receive({ type: 'SESSION' }); socket.receive({ type: 'SETUP_COMPLETE', config: {} }) }, /could not read/],
  ])('fails with a sentence when the server is %s', (_, act, sentence) => {
    const { run, sockets: [socket], states } = boot(1, false)
    act(socket)
    expect(run.state).toBe('failed')
    expect(run.message).toMatch(sentence)
    expect(states.at(-1)).toBe('failed')
    expect(socket.readyState).toBe(3)
  })

  it('stops with a clear reason when people arrive broken', () => {
    const { run, sockets: [socket] } = boot()
    const [frame, people] = weeksOf(1, 1, N)
    socket.receive(frame)
    socket.receive({ ...people, columns: { ...people.columns, pay: 'AA==' } })
    expect(run.state).toBe('failed')
    expect(run.error).toMatch(/column "pay" has 1 bytes/)
    expect(socket.readyState).toBe(3)
  })
})
