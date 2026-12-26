import { StrictMode, useEffect } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '../session.js'
import { Status } from '../Status.jsx'
import { fakeStart, fakeStorage, fakeTowns, planOf } from './fakeRun.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const wait = (ms = 1000) => act(() => vi.advanceTimersByTime(ms))
const said = () => screen.getByRole('status').querySelector('p')?.textContent ?? ''
const press = name => fireEvent.click(screen.getByRole('button', { name }))

function setup(options = {}, props = {}) {
  const startRun = fakeStart(options)
  const session = createSession({ startRun, towns: fakeTowns(), clock: globalThis, storage: options.storage ?? fakeStorage() })
  render(<Status session={session} {...props} />)
  const play = live => act(() => {
    session.start(planOf())
    startRun.runs[0].begin()
    startRun.runs[0].week(live)
    session.shown(live)
  })
  return { session, runs: startRun.runs, play }
}

describe('Status', () => {
  it('says nothing while a town runs, or for one that is ready at once', () => {
    const { play } = setup()
    play(4)
    wait()
    expect(said()).toBe('')
  })

  it('shows connecting after a moment and can be cancelled', () => {
    const { session } = setup()
    act(() => { session.start(planOf()) })
    wait(100)
    expect(said()).toBe('')
    wait(400)
    expect(said()).toBe('Halden is getting ready.')
    press('Cancel')
    wait()
    expect(session.current().state).toBe('none')
    expect(said()).toBe('')
  })

  it.each([
    ['unreachable', 'Halden can’t start because the server isn’t running.'],
    ['Maximum active simulation sessions reached (8)', 'Halden has to wait, because the server is full.'],
  ])('%s: explains it and tries again', (error, sentence) => {
    const { session, runs } = setup({ sync: { state: 'failed', error } })
    act(() => { session.start(planOf()) })
    wait()
    expect(said()).toBe(sentence)
    press('Try again')
    expect(runs).toHaveLength(2)
  })

  it('keeps the week right when the last weeks come in after the connection is lost', () => {
    const { play, runs } = setup()
    play(35)
    act(() => runs[0].drop())
    wait()
    expect(screen.getByText('Week 36')).toBeInTheDocument()
    act(() => runs[0].week(39))
    wait()
    expect(screen.getByText('Week 40')).toBeInTheDocument()
  })

  it('a lost connection says what is left, and can be put away', () => {
    const { runs, play } = setup()
    play(39)
    act(() => runs[0].drop())
    wait()
    expect(said()).toBe('Halden lost the connection, but you can still look back at it.')
    expect(screen.getByText('Week 40')).toBeInTheDocument()
    press('Close')
    wait()
    expect(said()).toBe('')
  })

  it('adds a year once and closes when the town goes on', () => {
    const { runs, play } = setup()
    play(103)
    act(() => runs[0].done())
    wait()
    expect(said()).toBe('Halden reached the end of year 2.')
    press('Add a year')
    wait(50)
    expect(screen.getByRole('button', { name: 'Add a year' })).toBeDisabled()
    act(() => runs[0].extended(0))
    wait()
    expect(said()).toBe('')
    expect(runs[0].calls.filter(call => call[0] === 'extend')).toHaveLength(1)
  })

  it('offers a new town after an early stop', () => {
    const onNew = vi.fn()
    const { session, runs, play } = setup({}, { onNew })
    play(29)
    act(() => { session.finish(); runs[0].done() })
    wait()
    expect(said()).toBe('Halden stopped in week 30.')
    press('Start a new town')
    expect(onNew).toHaveBeenCalledOnce()
  })

  it('asks before another town ends this one', () => {
    const { session, play } = setup()
    play(20)
    act(() => { session.start(planOf('Quill')) })
    wait()
    expect(said()).toBe('Halden will stop here if you start Quill, but you can still look back at it.')
    press('Stay with Halden')
    wait()
    expect(session.current()).toMatchObject({ ask: null, state: 'running' })
    expect(said()).toBe('')
  })

  it('explains a reload', () => {
    setup({ storage: fakeStorage({ 'ecosim-island-run': JSON.stringify(planOf()) }) })
    wait()
    expect(said()).toBe('Halden ended when the page was reloaded.')
    expect(screen.getByRole('button', { name: 'Start over' })).toBeEnabled()
  })

  it('starts one run under StrictMode', () => {
    const startRun = fakeStart()
    const session = createSession({ startRun, towns: fakeTowns(), storage: fakeStorage() })
    const plan = planOf()
    function App() {
      useEffect(() => {
        const detach = session.attach()
        session.start(plan)
        return detach
      }, [])
      return <Status session={session} />
    }
    render(<StrictMode><App /></StrictMode>)
    wait()
    expect(startRun.runs).toHaveLength(1)
    expect(startRun.runs[0].calls).toEqual([])
    expect(said()).toBe('Halden is getting ready.')
  })
})
