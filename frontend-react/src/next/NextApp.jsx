import { useEffect, useMemo, useRef, useState } from 'react'
import { COPY, TOWN_COLORS } from './catalog.js'
import { commonTicks } from './data/derive.js'
import { buildArm, parseSession } from './data/session.js'
import { useExperiment } from './live/useExperiment.js'
import { useLiveClock } from './live/useLiveClock.js'
import { experimentQuestion } from './narration.js'
import { pickScreen } from './pickScreen.js'
import useSetup from './setup/useSetup.js'
import SetupScreen from './setup/SetupScreen.jsx'
import useReplay from './useReplay.js'
import RunScreen from './RunScreen.jsx'
import './next.css'

// The two recorded demo towns, served from public/demo/.
const DEMO_FILES = ['town-a.jsonl', 'town-b.jsonl']
const DEMO_IDLE = { status: 'idle', arms: null, reason: null }

const parsedPreloads = new WeakMap()

function loadTown(file, index) {
  const url = `${import.meta.env.BASE_URL}demo/${file}`
  const preload = globalThis.__ecosimDemoPreload
  const pending = preload?.get(file)
  if (pending) {
    const cached = parsedPreloads.get(pending)
    if (cached) return cached
  }
  const req = (pending
    ? pending
    : fetch(url).then(response => {
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      return response.text()
    })
  ).then(text => {
    const arm = buildArm(parseSession(text), { label: COPY.app.townLabel(index), color: TOWN_COLORS[index] })
    if (!arm.ticks.length) throw new Error(`${url} has no recorded weeks`)
    return arm
  })
  if (pending) {
    parsedPreloads.set(pending, req)
    req.catch(() => {
      parsedPreloads.delete(pending)
      if (preload?.get(file) === pending) preload.delete(file)
    })
  }
  return req
}

// The recorded demo on the Run screen, with its own replay clock;
// `numbersOpen` opens it on all the numbers.
function DemoRun({ arms, numbersOpen = false }) {
  const ticks = useMemo(() => commonTicks(arms), [arms])
  const maxTick = ticks.length ? ticks[ticks.length - 1] : 1
  const clock = useReplay({ maxTick })
  return (
    <RunScreen
      arms={arms}
      tick={clock.tick}
      maxTick={maxTick}
      playing={clock.playing}
      onToggle={clock.toggle}
      onScrub={clock.scrub}
      numbersOpen={numbersOpen}
    />
  )
}

// Live towns on the Run screen. The live clock follows the newest week every
// town has reached, unless the viewer scrubs back.
function LiveRun({ state, experiment, hallOpen, onHall, onRestart, onNewExperiment }) {
  const clock = useLiveClock(state.liveTick)
  const playing = state.phase === 'running'
  return (
    <RunScreen
      arms={state.arms}
      tick={clock.tick}
      maxTick={state.liveTick}
      playing={playing}
      onToggle={playing ? experiment.pause : experiment.resume}
      onScrub={clock.scrub}
      live={{
        phase: state.phase,
        towns: state.towns,
        error: state.error,
        following: clock.following,
        onFollow: clock.follow,
        hallOpen,
        onHall,
        onConfigure: experiment.configure,
        onHandoff: experiment.handoff,
        onTrack: experiment.track,
        onExtend: experiment.extend,
        onFinish: experiment.finish,
        onRestart,
        onNewExperiment,
      }}
    />
  )
}

// The new app at ?view=next: Set up, live towns on the Run screen, or the
// recorded demo (?view=next&demo), opened on all the numbers with
// ?view=next&demo&numbers. Sockets open only when Start is pressed.
function freezePlan(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezePlan(child)
    Object.freeze(value)
  }
  return value
}

export default function NextApp({ search = window.location.search, WebSocketImpl = globalThis.WebSocket }) {
  const [screen, setScreen] = useState(() => pickScreen(search))
  // The link's `numbers` applies to the demo it opens, not to a later one.
  const [demoOnNumbers, setDemoOnNumbers] = useState(() => new URLSearchParams(search ?? '').has('numbers'))
  const [problem, setProblem] = useState(null)
  const [plan, setPlan] = useState(null)
  const [accounts] = useState(() => new Map())
  const releaseCredentials = () => accounts.clear()
  useEffect(() => {
    const clear = () => accounts.clear()
    window.addEventListener('pagehide', clear)
    return () => { window.removeEventListener('pagehide', clear); clear() }
  }, [accounts])
  const [hallOpen, setHallOpen] = useState(false)
  const [demo, setDemo] = useState(DEMO_IDLE)
  const [leaving, setLeaving] = useState(false)
  const leaveButton = useRef(null)
  const stayButton = useRef(null)
  const refocusLeave = useRef(false)
  const setup = useSetup()
  const experiment = useExperiment({ WebSocketImpl })
  const { state } = experiment

  // A start that fails while connecting goes back to Set up with the reason;
  // the plan stays as it was. (Adjusting state during render, not in an effect.)
  if (screen === 'live' && state?.phase === 'failed') {
    setScreen('setup')
    setProblem(state.error)
    setLeaving(false)
  }

  // The demo files load only once the demo opens.
  useEffect(() => {
    if (screen !== 'demo' || demo.status !== 'idle') return undefined
    let current = true
    Promise.all(DEMO_FILES.map(loadTown))
      .then(arms => { if (current) setDemo({ status: 'ready', arms, reason: null }) })
      .catch(error => { if (current) setDemo({ status: 'error', arms: null, reason: error?.message ?? String(error) }) })
    return () => { current = false }
  }, [screen, demo.status])

  // The header's New experiment asks before it throws a run away: Stay is
  // focused, Escape or Stay puts the button back and focus returns to it.
  useEffect(() => {
    if (leaving) {
      stayButton.current?.focus()
      const onKey = event => {
        if (event.key !== 'Escape') return
        refocusLeave.current = true
        setLeaving(false)
      }
      document.addEventListener('keydown', onKey)
      return () => document.removeEventListener('keydown', onKey)
    }
    if (refocusLeave.current) {
      refocusLeave.current = false
      leaveButton.current?.focus()
    }
    return undefined
  }, [leaving])

  // The page behind the app takes the new screen's colour while it is open.
  useEffect(() => {
    const page = document.documentElement
    page.classList.add('nx-page')
    return () => page.classList.remove('nx-page')
  }, [])

  const start = next => {
    setProblem(null)
    const snapshot = freezePlan(structuredClone(next))
    setPlan(snapshot)
    setHallOpen(next.mode === 'play')
    experiment.start(snapshot, accounts, releaseCredentials)
    setScreen('live')
  }
  const restart = () => {
    if (!plan) return
    if (plan.towns.some(town => town.government && !accounts.has(town.government.provider))) {
      experiment.leave()
      setProblem({ kind: 'setup', message: 'Link the provider keys again before restarting your comparison.' })
      setScreen('setup')
      return
    }
    experiment.start(plan, accounts, releaseCredentials)
  }
  const newExperiment = () => {
    setLeaving(false)
    releaseCredentials()
    experiment.leave()
    setProblem(null)
    setScreen('setup')
  }
  const watchExample = () => {
    releaseCredentials()
    experiment.leave()
    setProblem(null)
    setDemoOnNumbers(false)
    setScreen('demo')
  }

  const live = screen === 'live' ? state : null
  const demoStatus = demo.status === 'idle' ? 'loading' : demo.status
  const question = live ? experimentQuestion(live.arms) : screen === 'demo' && demo.arms ? experimentQuestion(demo.arms) : null

  return (
    <div className={`nx nx-app${live && hallOpen ? ' has-hall' : ''}`}>
      <header className="nx-appbar">
        <div className="nx-brand">{COPY.app.brand}</div>
        {screen === 'setup' && <a className="nx-abtn is-link nx-island-return" href="?start=town">‹ Island setup</a>}
        {question && <h1 className="nx-question">{question}</h1>}
        <div className="nx-sp" />
        {screen === 'live' && !leaving && (
          <button type="button" className="nx-abtn" ref={leaveButton} onClick={() => setLeaving(true)}>{COPY.live.newExperiment}</button>
        )}
        {screen === 'live' && leaving && (
          <>
            <span role="status">{COPY.live.leaveAsk}</span>
            <button type="button" className="nx-abtn is-dark" onClick={newExperiment}>{COPY.live.leaveYes}</button>
            <button
              type="button"
              className="nx-abtn"
              ref={stayButton}
              onClick={() => { refocusLeave.current = true; setLeaving(false) }}
            >{COPY.live.leaveStay}</button>
          </>
        )}
        {screen === 'demo' && <button type="button" className="nx-abtn" onClick={() => setScreen('setup')}>{COPY.live.setUp}</button>}
        {screen !== 'demo' && <button type="button" className="nx-abtn is-link" onClick={watchExample}>{COPY.live.watchExample}</button>}
      </header>

      {screen === 'setup' && <SetupScreen setup={setup} onStart={start} onWatchExample={watchExample} problem={problem} sharedAccounts={accounts} />}

      {live && (
        <LiveRun
          key={live.experimentId}
          state={live}
          experiment={experiment}
          hallOpen={hallOpen}
          onHall={setHallOpen}
          onRestart={restart}
          onNewExperiment={newExperiment}
        />
      )}

      {screen === 'demo' && demoStatus === 'ready' && <DemoRun arms={demo.arms} numbersOpen={demoOnNumbers} />}
      {screen === 'demo' && demoStatus === 'loading' && (
        <main className="nx-wrap nx-status"><p role="status">{COPY.app.loading}</p></main>
      )}
      {screen === 'demo' && demoStatus === 'error' && (
        <main className="nx-wrap nx-status">
          <p className="nx-error" role="alert">{COPY.app.missing}</p>
          <p className="nx-detail">{COPY.app.detail(demo.reason)}</p>
        </main>
      )}
    </div>
  )
}
