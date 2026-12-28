import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_POLICY } from '../catalog.js'
import { createExperiment } from '../live/experiment.js'
import { trustedComparisonSocket } from '../live/endpoint.js'
import { policyChanges, samePolicyValue } from '../live/plan.js'
import { defaultFoodCreditBudget, startingRuleProblems } from '../policyRules.js'
import { importType, readLibrary, reviewEstimate, validateType, validModel, writeLibrary } from '../government/profile.js'
import { fakeSocketFactory } from './fakeSocket.js'

const baseType = { version: 1, name: 'Groceries', profile: { objective: 'Help renters afford food.', favor: ['renters'] } }
const government = { provider: 'groq', model: 'openai/gpt-oss-20b', wait_seconds: 60, profile: baseType.profile }
const credential = 'sentinel-provider-token-01'
const localhost = 'ws://localhost:5173/ws'

function boot({ hosted = true, url = localhost, onMessage } = {}) {
  const { FakeSocket, sockets } = fakeSocketFactory()
  const plan = {
    mode: 'compare', households: 1000, years: 1, seed: 42,
    towns: [
      { label: 'Town A', policy: DEFAULT_POLICY },
      { label: 'Town B', policy: DEFAULT_POLICY, ...(hosted && { government }) },
    ],
  }
  const credentials = new Map([['groq', credential]])
  const release = vi.fn()
  const experiment = createExperiment({ plan, url, experimentId: 'test-run', owner: 'test-owner', WebSocketImpl: FakeSocket, credentials, onCredentialRelease: release, onMessage })
  experiment.connect()
  sockets.forEach(socket => socket.open())
  return { experiment, sockets, plan, credentials, release }
}

const session = (socket, generation) => socket.receive({ type: 'SESSION', government_protocol: 1, government_generation: generation })
const ready = (socket, generation, type) => socket.receive({
  type: 'SETUP_COMPLETE', government_protocol: 1, generation, government: type,
  config: { applied_policy: { ...DEFAULT_POLICY, food_credit_weekly_budget: 500 } },
})

function stoppedComparison(options) {
  const run = boot(options)
  const { experiment, sockets } = run
  const [first, second] = sockets
  session(first, 'a')
  session(second, 'b')
  ready(first, 'a')
  ready(second, 'b', government)
  first.receive({ generation: 'a', tick: 14, metrics: {}, curated: {} })
  second.receive({ generation: 'b', tick: 16, metrics: {}, curated: {} })
  experiment.pause()
  experiment.finish()
  first.receive({ type: 'FINISHED', generation: 'a', tick: 15, horizonTick: 15 })
  second.receive({ type: 'FINISHED', generation: 'b', tick: 18, horizonTick: 18 })
  return run
}

function acknowledgeExtension(sockets, index, horizonTick = 67) {
  sockets[index].receive({ type: 'EXTENDED', generation: ['a', 'b'][index], tick: [15, 18][index], horizonTick })
}

const commandsSinceExtend = socket => socket.commands().slice(socket.commands().indexOf('EXTEND'))

afterEach(() => vi.restoreAllMocks())

describe('protected government comparison', () => {
  it('refuses external destinations and unsupported peers before building a credential payload', () => {
    const attack = boot({ url: 'wss://example.test/ws' })
    expect(attack.sockets).toHaveLength(0)
    expect(attack.experiment.getState().error.kind).toBe('compatibility')
    const { experiment, sockets, credentials, release } = boot()
    session(sockets[1], 'b')
    expect(sockets[1].sent).toHaveLength(0)
    sockets[0].receive({ type: 'SESSION' })
    expect(sockets.flatMap(socket => socket.sent)).toHaveLength(0)
    expect(experiment.getState().error.kind).toBe('compatibility')
    expect(credentials.size).toBe(0)
    expect(release).toHaveBeenCalledOnce()
  })

  it('applies the protected handshake independently and ignores every stale reply, including frames and errors', () => {
    const { experiment, sockets, plan, credentials, release } = boot()
    const [fixed, hosted] = sockets
    session(fixed, 'a')
    session(hosted, 'b')
    expect(fixed.sent[0]).toMatchObject({ generation: 'a', government_protocol: 1, config: { payment_sequence: 'income_first' } })
    expect(fixed.sent[0]).not.toHaveProperty('credential')
    expect(hosted.sent[0].credential === credential).toBe(true)
    expect(JSON.stringify(plan).includes(credential)).toBe(false)
    expect(JSON.stringify(experiment.getState()).includes(credential)).toBe(false)
    ready(fixed, 'a')
    ready(hosted, 'stale', government)
    expect(fixed.commands()).toEqual(['SETUP'])
    ready(hosted, 'b', government)
    expect(hosted.sent.at(-1)).toEqual({ command: 'START', generation: 'b' })
    const frame = { tick: 15, metrics: {}, curated: {} }
    hosted.receive({ ...frame, generation: 'stale' })
    hosted.receive({ ...frame })
    hosted.receive({ error: 'stale error', generation: 'stale' })
    expect(experiment.getState().towns[1].lastTick).toBe(0)
    expect(experiment.getState().phase).toBe('running')
    hosted.receive({ type: 'GOVERNMENT_STATUS', week: 15, generation: 'b', status: 'rate_wait', remaining_seconds: 8 })
    expect(experiment.getState().arms[1].governmentStatus.status).toBe('rate_wait')
    expect(experiment.getState().liveTick).toBe(0)
    experiment.handoff(1, 28)
    expect(hosted.sent.at(-1).command).toBe('START')
    experiment.pause()
    expect(hosted.sent.at(-1)).toEqual({ command: 'STOP', generation: 'b' })
    experiment.handoff(1, 15)
    expect(hosted.sent.at(-1)).toEqual({ command: 'GOVERNMENT_HANDOFF', week: 15, generation: 'b' })
    experiment.configure(0, { minimum_wage_policy: 'low' })
    expect(fixed.commands()).not.toContain('CONFIG')
    hosted.receive({ type: 'GOVERNMENT_REVIEW', generation: 'a', review: { week: 15, status: 'enacted' } })
    expect(experiment.getState().arms[1].governmentReviews).toHaveLength(0)
    hosted.receive({ type: 'GOVERNMENT_REVIEW', generation: 'b', review: { week: 15, status: 'handoff', applied: {} } })
    expect(experiment.getState().arms[1].governmentHandoff).toBe(15)
    hosted.serverClose()
    expect(credentials.size).toBe(0)
    expect(release).toHaveBeenCalledOnce()
    expect(experiment.getState().phase).toBe('lost')
  })

  it('extends once from the common acknowledged finish even when the final frames lag', () => {
    const { experiment, sockets } = stoppedComparison()
    expect(experiment.getState().liveTick).toBe(15)
    expect(experiment.getState().arms.map(a => a.horizon)).toEqual([15, 18])
    experiment.extend(52)
    experiment.extend(52)
    acknowledgeExtension(sockets, 1)
    experiment.extend(52)
    acknowledgeExtension(sockets, 0)
    expect(sockets.map(s => s.sent.filter(m => m.command === 'EXTEND').map(m => m.ticks))).toEqual([[52], [49]])
    expect(experiment.getState().arms.map(a => a.horizon)).toEqual([67, 67])
    expect(experiment.getState().phase).toBe('running')
    sockets[1].receive({ type: 'HORIZON_REACHED', generation: 'b', tick: 67 })
    expect(commandsSinceExtend(sockets[1])).toEqual(['EXTEND'])
    sockets[0].receive({ type: 'HORIZON_REACHED', generation: 'a', tick: 67 })
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'FINISH'], ['EXTEND', 'FINISH']])
    sockets.forEach((socket, index) => socket.receive({ type: 'FINISHED', generation: ['a', 'b'][index], tick: 67, horizonTick: 67 }))
    expect(experiment.getState()).toMatchObject({ phase: 'finished', liveTick: 67 })
    experiment.close()
  })

  it('drops unexpected acknowledgements before updating the arm or calling its listener', () => {
    const onMessage = vi.fn()
    const { experiment, sockets } = stoppedComparison({ onMessage })
    onMessage.mockClear()
    const finished = experiment.getState()
    acknowledgeExtension(sockets, 1)
    expect(experiment.getState()).toBe(finished)
    experiment.extend(52)
    const pending = experiment.getState()
    acknowledgeExtension(sockets, 0, 70)
    sockets[1].receive({ type: 'EXTENDED', generation: 'b' })
    expect(experiment.getState()).toBe(pending)
    expect(onMessage).not.toHaveBeenCalled()
    acknowledgeExtension(sockets, 0)
    const accepted = experiment.getState()
    acknowledgeExtension(sockets, 0)
    acknowledgeExtension(sockets, 0, 70)
    expect(experiment.getState()).toBe(accepted)
    expect(onMessage).toHaveBeenCalledOnce()
    acknowledgeExtension(sockets, 1)
    expect(experiment.getState().arms.map(arm => arm.horizon)).toEqual([67, 67])
    experiment.close()
  })

  it.each([0, 1])('preserves Pause when town %i acknowledges first', first => {
    const { experiment, sockets } = stoppedComparison()
    experiment.extend(52)
    acknowledgeExtension(sockets, first)
    experiment.pause()
    experiment.pause()
    acknowledgeExtension(sockets, 1 - first)
    expect(experiment.getState()).toMatchObject({ phase: 'paused', towns: [{ status: 'stopped' }, { status: 'stopped' }] })
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP'], ['EXTEND', 'STOP']])
    experiment.resume()
    experiment.resume()
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP', 'START'], ['EXTEND', 'STOP', 'START', 'STOP']])
    experiment.close()
  })

  it.each([
    ['before both acknowledgements', []],
    ['after town A acknowledges', [0]],
    ['after town B acknowledges', [1]],
  ])('orders a Resume %s', (_timing, acknowledged) => {
    const { experiment, sockets } = stoppedComparison()
    experiment.extend(52)
    experiment.pause()
    acknowledged.forEach(index => acknowledgeExtension(sockets, index))
    expect(experiment.getState().phase).toBe('paused')
    experiment.resume()
    for (const index of [0, 1]) {
      if (!acknowledged.includes(index)) acknowledgeExtension(sockets, index)
    }
    experiment.resume()
    expect(experiment.getState()).toMatchObject({ phase: 'running', towns: [{ status: 'running' }, { status: 'held' }] })
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP', 'START'], ['EXTEND', 'STOP', 'START', 'STOP']])
    experiment.close()
  })

  it.each([true, false])('preserves hold across staggered acknowledgements (held before extension: %s)', heldBeforeExtension => {
    const { experiment, sockets } = stoppedComparison()
    if (heldBeforeExtension) experiment.hold(true)
    experiment.extend(52)
    acknowledgeExtension(sockets, 1)
    experiment.hold(true)
    experiment.hold(true)
    acknowledgeExtension(sockets, 0)
    expect(experiment.getState().towns.map(town => town.status)).toEqual(['held', 'held'])
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP'], ['EXTEND', 'STOP']])
    experiment.hold(false)
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP', 'START'], ['EXTEND', 'STOP']])
    sockets[0].receive({ generation: 'a', tick: 18, metrics: {}, curated: {} })
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP', 'START'], ['EXTEND', 'STOP', 'START']])
    experiment.close()
  })

  it('orders Pause and Finish after both extensions before either acknowledgement', () => {
    const { experiment, sockets } = stoppedComparison()
    experiment.extend(52)
    experiment.pause()
    experiment.finish()
    experiment.finish()
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP', 'FINISH'], ['EXTEND', 'STOP', 'FINISH']])
    acknowledgeExtension(sockets, 1)
    acknowledgeExtension(sockets, 0)
    expect(experiment.getState().towns.map(town => town.status)).toEqual(['finishing', 'finishing'])
    experiment.resume()
    expect(sockets.map(commandsSinceExtend)).toEqual([['EXTEND', 'STOP', 'FINISH'], ['EXTEND', 'STOP', 'FINISH']])
    sockets.forEach((socket, index) => {
      const tick = [15, 18][index]
      socket.receive({ type: 'FINISHED', generation: ['a', 'b'][index], tick, horizonTick: tick })
    })
    expect(experiment.getState()).toMatchObject({ phase: 'finished', liveTick: 15 })
    experiment.close()
  })

  it('uses aligned periods for capable fixed comparisons and supports an older fixed server', () => {
    const current = boot({ hosted: false })
    session(current.sockets[0], 'a')
    session(current.sockets[1], 'b')
    expect(current.sockets[1].sent[0]).toHaveProperty('government_protocol', 1)
    expect(current.sockets[1].sent[0]).not.toHaveProperty('government')
    current.sockets.forEach((socket, index) => ready(socket, ['a', 'b'][index]))
    const fixed = current.sockets[0]
    for (const end of [19, 28]) fixed.receive({ type: 'GOVERNMENT_PERIOD', generation: 'a', period: { from_week: 16, to_week: end } })
    expect(current.experiment.getState().arms[0].governmentPeriods).toEqual([{ from_week: 16, to_week: 28 }])
    current.experiment.close()
    const old = boot({ hosted: false })
    old.sockets[0].receive({ type: 'SESSION' })
    expect(old.sockets[0].sent[0]).not.toHaveProperty('generation')
    expect(old.sockets[0].sent[0]).not.toHaveProperty('government_protocol')
    old.experiment.close()
  })

  it('requires the exact origin, path and encrypted transport outside loopback', () => {
    const publicPage = new URL('https://ecosim.example:8443/?view=next')
    expect(trustedComparisonSocket('wss://ecosim.example:8443/ws', publicPage)).toBe(true)
    for (const url of ['wss://ecosim.example/ws', 'wss://ecosim.example:8443/ws?x=1', 'ws://ecosim.example:8443/ws', 'wss://anywhere.example/ws']) {
      expect(trustedComparisonSocket(url, publicPage)).toBe(false)
    }
    expect(trustedComparisonSocket(localhost, new URL('http://localhost:5173/'))).toBe(true)
    expect(trustedComparisonSocket('ws://192.168.1.10/ws', new URL('http://192.168.1.10/'))).toBe(false)
  })
})

describe('government types and opening rules', () => {
  it('accepts only versioned, keyless profiles and rejects malformed, oversized and unsafe imports', async () => {
    expect(validateType(baseType)).toEqual(baseType)
    expect(validateType(baseType)).not.toBe(baseType)
    for (const type of [
      { ...baseType, version: 2 },
      { ...baseType, name: 'xoxb-placeholder-value' },
      { ...baseType, profile: { ...baseType.profile, beliefs: 'xoxp-placeholder-value' } },
      { ...baseType, provider: 'groq' },
      { ...baseType, profile: { ...baseType.profile, endpoint: 'https://example.test' } },
      { ...baseType, profile: { ...baseType.profile, objective: 'Bearer secret-value-here' } },
      { ...baseType, profile: { ...baseType.profile, objective: 'Ask https://example.test/for-a-plan' } },
      { ...baseType, profile: { ...baseType.profile, beliefs: '<b>Do this</b>' } },
      { ...baseType, profile: { ...baseType.profile, priorities: ['Rent\u202Etext'] } },
      { ...baseType, profile: { ...baseType.profile, favor: ['renters', 'renters'] } },
      JSON.parse('{"version":1,"name":"Test","profile":{"objective":"Grow","__proto__":{}}}'),
    ]) expect(() => validateType(type)).toThrow()
    const text = vi.fn().mockResolvedValue('{}')
    await expect(importType({ size: 65537, text })).rejects.toThrow('64 KiB')
    expect(text).not.toHaveBeenCalled()
    await expect(importType({ size: 3, text: async () => 'bad' })).rejects.toThrow('valid government type JSON')
    await expect(importType({ size: 500, text: async () => JSON.stringify(baseType) })).resolves.toEqual(baseType)
  })

  it('requires an explicit provider model before sending any credential', () => {
    for (const model of ['openrouter/auto:free', 'other', 'auto-router', 'bad//id', 'openai/x:online', 'file:data']) {
      expect(validModel(model, 'openrouter')).toBe(false)
    }
    expect(validModel('openai/gpt-oss-20b:free', 'openrouter')).toBe(true)
    expect(validModel('openai/gpt-oss-20b', 'groq')).toBe(true)
    expect(validModel('claude-haiku-5-5', 'anthropic')).toBe(true)
  })

  it('reports storage failures without modifying the in-memory library', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(readLibrary()).toMatchObject({ types: [], warning: expect.any(String) })
    expect(writeLibrary([baseType])).toMatch(/during this visit/)
    expect(validateType(baseType)).toEqual(baseType)
  })

  it('uses the resolved cap, identifies paired rules, and compares nested laws structurally', () => {
    expect(defaultFoodCreditBudget(1000)).toBe(500)
    const profile = { forbidden: ['food_credit', 'higher_wage_tax'] }
    expect(startingRuleProblems(DEFAULT_POLICY, 1000, profile)).toHaveLength(1)
    expect(startingRuleProblems({ ...DEFAULT_POLICY, food_credit_weekly_budget: 0 }, 1000, profile)).toEqual([])
    expect(startingRuleProblems({ ...DEFAULT_POLICY, price_stabilization_target: 'food' }, 1000, {})).toHaveLength(1)
    expect(policyChanges({ food_price_ceiling: null, public_grocer: null })).toEqual({ food_price_ceiling: null, public_grocer: null })
    expect(samePolicyValue({ unit_price: 5, weekly_units: 10 }, { weekly_units: 10, unit_price: 5 })).toBe(true)
    expect(samePolicyValue({ unit_price: 5 }, { unit_price: 2 })).toBe(false)
  })

  it('counts only hosted schedules and gives the exact smaller comparisons', () => {
    const towns = Array.from({ length: 4 }, (_, i) => ({ label: 'Town ' + i, government }))
    expect(reviewEstimate(towns, 5)).toMatchObject({ scheduled: 76, attempts: 152 })
    expect(reviewEstimate(towns.slice(0, 2), 5).scheduled).toBe(38)
    expect(reviewEstimate(towns, 2).scheduled).toBe(28)
    expect(reviewEstimate([{ label: 'Fixed' }], 5)).toMatchObject({ scheduled: 0, attempts: 0 })
  })
})
