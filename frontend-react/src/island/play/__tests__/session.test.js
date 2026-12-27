import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AWAY_MS, createSession, FINISH_MS, RECEIPT_MS } from '../session.js'
import { fakeStart, fakeStorage, fakeTowns, planOf } from './fakeRun.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup(options = {}) {
  const startRun = fakeStart(options)
  const towns = fakeTowns()
  const storage = options.storage ?? fakeStorage()
  const session = createSession({ startRun, towns, clock: globalThis, storage })
  const now = () => session.current()
  const play = (plan = planOf(), live = 10) => {
    session.start(plan)
    const run = startRun.runs.at(-1)
    run.begin()
    run.week(live)
    session.at(run.towns[0].id)
    return run
  }
  return { session, startRun, runs: startRun.runs, towns, storage, now, play }
}

function page() {
  const doc = new EventTarget()
  doc.visibilityState = 'visible'
  const win = new EventTarget()
  const show = state => { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')) }
  return { document: doc, window: win, show, hide: () => win.dispatchEvent(new Event('pagehide')) }
}

describe('starting', () => {
  it('goes from connecting to running and registers the town with its first week', () => {
    const { session, runs, towns, now } = setup()
    expect(now().state).toBe('none')
    expect(session.start(planOf())).toBe(true)
    expect(now()).toMatchObject({ state: 'connecting', name: 'Halden', weeks: 104 })
    runs[0].begin()
    expect(now().state).toBe('running')
    expect(towns.list()).toEqual([])
    runs[0].week(0)
    expect(towns.list()).toHaveLength(1)
    expect(towns.grown).toEqual([])
    runs[0].week(1)
    expect(towns.grown).toEqual([runs[0].towns[0].id])
  })

  it('keeps one snapshot while only weeks go by', () => {
    const { session, now, play } = setup()
    const run = play()
    const before = now()
    const fn = vi.fn()
    session.subscribe(fn)
    run.week(11)
    expect(now()).toBe(before)
    expect(fn).not.toHaveBeenCalled()
  })

  it('does not start the same plan twice', () => {
    const { session, runs } = setup()
    const plan = planOf()
    session.start(plan)
    session.start(plan)
    session.start(structuredClone(plan))
    expect(runs).toHaveLength(1)
  })

  it.each([
    ['Maximum active simulation sessions reached (8)', 'full'],
    ['unreachable', 'offline'],
    ['dropped', 'offline'],
    [{ kind: 'full' }, 'full'],
    ['bad plan', 'failed'],
  ])('reports %j as %s, even before startRun returns', (error, state) => {
    const { session, now, towns, runs } = setup({ sync: { state: 'failed', error } })
    session.start(planOf())
    expect(now().state).toBe(state)
    expect(towns.list()).toEqual([])
    session.again()
    expect(runs).toHaveLength(2)
  })

  it('survives a startRun that throws', () => {
    const session = createSession({ startRun() { throw new Error('no') }, towns: fakeTowns(), storage: fakeStorage() })
    session.start(planOf())
    expect(session.current().state).toBe('failed')
  })
})

describe('ending', () => {
  it('ends while connecting and ignores what comes later', () => {
    const { session, runs, towns, now, storage } = setup()
    session.start(planOf())
    session.end()
    expect(runs[0].calls).toEqual(['close'])
    runs[0].begin()
    runs[0].week(3)
    expect(now().state).toBe('none')
    expect(towns.list()).toEqual([])
    expect(storage.map.size).toBe(0)
  })

  it('closes a run that is ended from inside startRun', () => {
    const { session, runs, now } = setup()
    let once = true
    session.subscribe(() => { if (once && now().state === 'connecting') { once = false; session.end() } })
    session.start(planOf())
    expect(runs[0].calls).toContain('close')
    expect(now().state).toBe('none')
  })

  it('ignores a receipt after the end', () => {
    const { session, now, play } = setup()
    const run = play()
    session.setRules(0, { tax: 0.2 })
    session.end()
    run.receipt(0, [['tax', 0.1, 0.2]])
    vi.advanceTimersByTime(RECEIPT_MS)
    expect(now()).toMatchObject({ state: 'none', rules: [] })
  })

  it('keeps the town, marked as finished', () => {
    const { session, towns, play } = setup()
    const run = play()
    session.end()
    expect(towns.get(run.towns[0].id).done).toBe(true)
  })

  it('finishes early without offering a year', () => {
    const { session, now, play } = setup()
    const run = play()
    session.finish()
    session.finish()
    expect(run.calls.filter(call => call === 'finish')).toHaveLength(1)
    expect(now().finishing).toBe(true)
    expect(session.setRules(0, { tax: 0.3 })).toBe(false)
    run.done()
    expect(now()).toMatchObject({ state: 'finished', week: 11, canAddYear: false, finishing: false })
  })

  it('says finished only when the screen gets there', () => {
    const { session, now, play } = setup()
    const run = play(planOf(), 103)
    session.shown(97)
    run.done()
    expect(now().state).toBe('running')
    session.shown(103)
    expect(now()).toMatchObject({ state: 'finished', week: 104, canAddYear: true })
    session.shown(20)
    expect(now().state).toBe('finished')
  })
})

describe('rules', () => {
  it('is pending until the receipt, for that town only', () => {
    const { session, runs, now } = setup()
    session.start({ ...planOf(), towns: [{ name: 'A' }, { name: 'B' }] })
    expect(session.setRules(1, { tax: 0.2 })).toBe(false)
    runs[0].begin()
    runs[0].week(4)
    expect(session.setRules(1, { tax: 0.2, wage: 10 })).toBe(true)
    expect(runs[0].calls.at(-1)).toEqual(['rules', 1, { tax: 0.2 }])
    expect(now().rules).toEqual([{ pending: null, failed: null }, { pending: { tax: 0.2 }, failed: null }])
    runs[0].towns[1].ai.push({ ch: [['tax', 0.1, 0.4]], ok: true, mine: false })
    runs[0].week(5)
    expect(now().rules[1].pending).toEqual({ tax: 0.2 })
    runs[0].receipt(1, [['tax', 0.1, 0.2]])
    expect(now().rules[1]).toEqual({ pending: null, failed: null })
  })

  it('matches receipts to the changes they answer, and lets a change be taken back', () => {
    const { session, now, play } = setup()
    const run = play()
    session.setRules(0, { tax: 0.2 })
    session.setRules(0, { wage: 12 })
    expect(session.setRules(0, { tax: 0.1 })).toBe(true)
    run.receipt(0, [['wage', 10, 12]])
    expect(now().rules[0].pending).toEqual({ tax: 0.1 })
    run.receipt(0, [['tax', 0.1, 0.2]])
    run.receipt(0, [['tax', 0.2, 0.1]])
    expect(now().rules[0].pending).toBeNull()
  })

  it('sends nothing when nothing would change', () => {
    const { session, now, play } = setup()
    const run = play()
    expect(session.setRules(0, { tax: 0.1 })).toBe(false)
    expect(run.calls.some(call => call[0] === 'rules')).toBe(false)
    expect(now().rules[0].pending).toBeNull()
  })

  it('fails on a refusal, on a lost connection and on silence, and forgives a late receipt', () => {
    const { session, now, play } = setup()
    const run = play()
    session.setRules(0, { tax: 0.2 })
    run.receipt(0, [], false)
    expect(now().rules[0]).toEqual({ pending: null, failed: { tax: 0.2 } })
    session.setRules(0, { tax: 0.3 })
    expect(now().rules[0].failed).toBeNull()
    vi.advanceTimersByTime(RECEIPT_MS)
    expect(now().rules[0]).toEqual({ pending: null, failed: { tax: 0.3 } })
    run.receipt(0, [['tax', 0.1, 0.3]])
    expect(now().rules[0].failed).toBeNull()
    session.setRules(0, { wage: 11 })
    run.drop()
    expect(now().rules[0]).toEqual({ pending: null, failed: { wage: 11 } })
  })

  it('takes a promise that says no', async () => {
    const { session, now, play } = setup()
    const run = play()
    run.setRules = () => Promise.resolve({ ok: false })
    session.setRules(0, { tax: 0.2 })
    await vi.advanceTimersByTimeAsync(0)
    expect(now().rules[0].failed).toEqual({ tax: 0.2 })
  })
})

describe('another year', () => {
  it('keeps a dismissal through redraws and other towns until this town returns to its end', () => {
    const { session, now, play } = setup()
    const run = play(planOf(), 103)
    const id = run.towns[0].id
    session.shown(103)
    run.done()
    session.atEnd(id)
    session.dismiss()
    const closed = now()
    session.at(id)
    session.shown(103)
    session.atEnd(id)
    expect(now()).toBe(closed)
    session.atEnd(null)
    session.atEnd('another')
    expect(now()).toBe(closed)
    session.atEnd(id)
    expect(now()).toMatchObject({ state: 'finished', canAddYear: true, quiet: false })
    expect(run.calls.some(call => call[0] === 'extend')).toBe(false)
  })

  it.each([
    ['a capped town', { years: 100 }, 5199],
    ['an early stop near the end', {}, 101],
    ['a pair of towns', { towns: [{ name: 'A' }, { name: 'B' }] }, 103],
    ['a lost connection', {}, 103, 'lost'],
  ])('keeps a closed notice hidden for %s', (_, plan, week, state) => {
    const { session, now, play } = setup()
    const run = play(planOf('Halden', plan), week)
    session.shown(week)
    if (state === 'lost') run.drop()
    else run.done()
    const id = run.towns[0].id
    session.atEnd(id)
    session.dismiss()
    session.atEnd(null)
    session.atEnd(id)
    expect(now().quiet).toBe(true)
  })

  it('is only for a town at its end, and only once at a time', () => {
    const { session, now, play } = setup()
    const run = play()
    expect(session.addYear()).toBe(false)
    run.week(103)
    session.shown(103)
    run.done()
    expect(session.addYear()).toBe(true)
    expect(session.addYear()).toBe(false)
    expect(run.calls.filter(call => call[0] === 'extend')).toEqual([['extend', 52]])
    expect(now()).toMatchObject({ state: 'finished', addingYear: true })
    run.extended(0)
    expect(now()).toMatchObject({ state: 'running', addingYear: false, weeks: 156 })
  })

  it('waits for the end when asked just before it', () => {
    const { session, now, play } = setup()
    const run = play(planOf(), 98)
    expect(session.addYear()).toBe(true)
    expect(run.calls.some(call => call[0] === 'extend')).toBe(false)
    run.week(103)
    session.shown(103)
    run.done()
    expect(run.calls.filter(call => call[0] === 'extend')).toHaveLength(1)
    expect(now().state).toBe('running')
  })

  it('waits for every town', () => {
    const { session, runs, now } = setup()
    session.start({ ...planOf(), towns: [{ name: 'A' }, { name: 'B' }] })
    runs[0].begin()
    runs[0].week(103)
    runs[0].done()
    session.addYear()
    runs[0].extended(0)
    expect(now().addingYear).toBe(true)
    runs[0].extended(1)
    expect(now().addingYear).toBe(false)
  })

  it('stops at the longest run the server allows', () => {
    const { session, now, play } = setup()
    const run = play(planOf('Halden', { years: 100 }), 5199)
    run.done()
    expect(now().canAddYear).toBe(false)
    expect(session.addYear()).toBe(false)
  })

  it('gives up when the connection drops', () => {
    const { session, now, play } = setup()
    const run = play(planOf(), 103)
    run.done()
    session.addYear()
    run.drop()
    expect(now()).toMatchObject({ state: 'lost', addingYear: false, week: 104 })
  })

  it('stays paused when added while away', () => {
    const { session, now, play } = setup()
    const run = play(planOf(), 103)
    session.shown(103)
    run.done()
    session.addYear()
    session.at(null)
    vi.advanceTimersByTime(AWAY_MS)
    run.extended(0)
    expect(now().state).toBe('paused')
    expect(run.isPaused()).toBe(true)
  })
})

describe('being somewhere else', () => {
  it('pauses after a moment and continues from the same week', () => {
    const { session, now, play } = setup()
    const run = play()
    session.shown(6)
    session.at(null)
    vi.advanceTimersByTime(AWAY_MS - 1)
    expect(now().state).toBe('running')
    vi.advanceTimersByTime(1)
    expect(now()).toMatchObject({ state: 'paused', here: false })
    session.shown(60) // a recorded town's week
    session.at(run.towns[0].id)
    expect(now()).toMatchObject({ state: 'running', here: true })
    expect(run.calls.at(-1)).toEqual(['shown', 6])
    expect(session.week()).toBe(6)
  })

  it('does nothing for a quick look', () => {
    const { session, play } = setup()
    const run = play()
    session.at('halden')
    vi.advanceTimersByTime(AWAY_MS - 1)
    session.at(run.towns[0].id)
    vi.advanceTimersByTime(AWAY_MS * 2)
    expect(run.calls).not.toContain('pause')
  })

  it('stays paused when the tab shows again on another place', () => {
    const { session, now, play } = setup()
    const tab = page()
    session.attach(tab)
    const run = play()
    tab.show('hidden')
    vi.advanceTimersByTime(AWAY_MS)
    expect(now().state).toBe('paused')
    session.at(null)
    tab.show('visible')
    expect(now().state).toBe('paused')
    session.at(run.towns[0].id)
    expect(now().state).toBe('running')
  })

  it('pauses a town that was still connecting when the tab was hidden', () => {
    const { session, runs, now } = setup()
    const tab = page()
    session.attach(tab)
    session.start(planOf())
    tab.show('hidden')
    vi.advanceTimersByTime(AWAY_MS)
    expect(runs[0].calls).not.toContain('pause')
    runs[0].begin()
    expect(now().state).toBe('paused')
  })

  it('leaves the weeks alone while paused, so a held server is not let go', () => {
    const { session, now, play } = setup()
    const run = play()
    const tab = page()
    session.attach(tab)
    session.shown(1) // the server is now far ahead and held
    tab.show('hidden')
    vi.advanceTimersByTime(AWAY_MS)
    const calls = run.calls.length
    session.shown(9)
    expect(run.calls).toHaveLength(calls)
    expect(now().state).toBe('paused')
    tab.show('visible')
    expect(run.calls.slice(calls)).toEqual(['resume', ['shown', 9]])
  })
})

describe('starting another town', () => {
  it('asks once, and staying changes nothing', () => {
    const { session, runs, now, play } = setup()
    play()
    expect(session.start(planOf('Quill'))).toBe(false)
    expect(session.start(planOf('Brack'))).toBe(false)
    expect(now().ask).toMatchObject({ name: 'Halden', next: 'Brack' })
    session.answer(false)
    expect(now()).toMatchObject({ ask: null, state: 'running', name: 'Halden' })
    expect(runs).toHaveLength(1)
  })

  it('finishes the old one, then starts, and keeps both', () => {
    const { session, runs, towns, now, play } = setup()
    const old = play()
    session.start(planOf('Quill'))
    session.answer(true)
    expect(now()).toMatchObject({ state: 'connecting', name: 'Quill' })
    expect(old.calls).toContain('finish')
    expect(runs).toHaveLength(1)
    old.done()
    expect(old.calls).toContain('close')
    expect(runs).toHaveLength(2)
    runs[1].begin()
    runs[1].week(0)
    expect(towns.list().map(town => town.name)).toEqual(['Halden', 'Quill'])
    expect(now()).toMatchObject({ state: 'running', name: 'Quill' })
  })

  it.each([['silent', () => vi.advanceTimersByTime(FINISH_MS)], ['lost', run => run.drop()]])('goes on when the old one is %s', (_, happen) => {
    const { session, runs, towns, play } = setup()
    const old = play()
    session.start(planOf('Quill'))
    session.answer(true)
    happen(old)
    expect(runs).toHaveLength(2)
    expect(towns.get(old.towns[0].id).done).toBe(true)
    vi.advanceTimersByTime(FINISH_MS * 2)
    expect(runs).toHaveLength(2)
  })

  it('can be called off while the old one finishes', () => {
    const { session, runs, now, play } = setup()
    const old = play()
    session.start(planOf('Quill'))
    session.answer(true)
    session.end()
    old.done()
    vi.advanceTimersByTime(FINISH_MS)
    expect(runs).toHaveLength(1)
    expect(now().state).toBe('none')
  })

  it('does not ask when there is nothing to lose', () => {
    const { session, runs, play } = setup()
    session.start(planOf())
    expect(session.start(planOf('Quill'))).toBe(true)
    expect(runs[0].calls).toContain('close')
    session.end()
    const done = play(planOf('Brack'), 103)
    done.done()
    expect(session.start(planOf('Salt'))).toBe(true)
    expect(runs).toHaveLength(4)
  })
})

describe('losing the run', () => {
  it('keeps every week after a lost connection', () => {
    const { towns, now, play } = setup()
    const run = play()
    run.drop()
    expect(now()).toMatchObject({ state: 'lost', crashed: false, week: 11 })
    expect(towns.get(run.towns[0].id).live).toBe(10)
    expect(run.calls).not.toContain('close')
  })

  it('tells a stopped server from a lost connection', () => {
    const { now, play } = setup()
    play().drop('lost', 'Simulation stopped: oops')
    expect(now().crashed).toBe(true)
  })

  it('keeps the weeks when a run fails halfway', () => {
    const { now, play } = setup()
    play().drop('failed', 'unreadable')
    expect(now()).toMatchObject({ state: 'lost', crashed: true })
  })

  it('closes when the page is left, and says so if it comes back', () => {
    const { session, now, play } = setup()
    const tab = page()
    session.attach(tab)
    const run = play()
    tab.hide()
    expect(run.calls.at(-1)).toBe('close')
    expect(now()).toMatchObject({ state: 'left', week: 11 })
  })

  it('explains a reload, and can start the same town over', () => {
    const { session, play, storage } = setup()
    const tab = page()
    session.attach(tab)
    play()
    tab.hide()
    const next = setup({ storage })
    setup({ storage }) // StrictMode makes a second one
    expect(next.now()).toMatchObject({ state: 'reloaded', name: 'Halden' })
    next.session.again()
    expect(next.runs[0].plan).toMatchObject({ seed: 7, years: 2 })
    expect(next.now().state).toBe('connecting')
  })

  it('stops explaining once it is put away or ended', () => {
    const storage = fakeStorage({ 'ecosim-island-run': JSON.stringify(planOf()) })
    const { session, now } = setup({ storage })
    session.dismiss()
    expect(now().state).toBe('none')
    expect(storage.map.size).toBe(0)
    const { play, session: other } = setup({ storage })
    play()
    other.end()
    expect(setup({ storage }).now().state).toBe('none')
  })

  it('says so when the address names a town that is gone, until a new one starts', () => {
    const { session, now, play } = setup()
    session.missing()
    expect(now().state).toBe('gone')
    session.dismiss()
    expect(now().state).toBe('none')
    session.missing()
    play()
    session.end()
    expect(now().state).toBe('none')
  })

  it('works without storage', () => {
    const blocked = { getItem() { throw new Error('no') }, setItem() { throw new Error('no') }, removeItem() { throw new Error('no') } }
    const { play, session, now } = setup({ storage: blocked })
    play()
    session.end()
    expect(now().state).toBe('none')
  })
})
