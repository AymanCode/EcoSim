import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { canRule, myTowns, session } from './game.js'
import { Status } from './play/Status.jsx'
import { mountRules } from './rules.js'
import { provideRules } from './view/hall.js'
import { mountIslandCore } from './view/mountCore.js'
import { player, resetPlayer } from './view/player.js'
import { towns } from './view/towns.js'
import './app.css'
import './setup/start.css'

let startTownModule = null
const loadStartTown = () =>
  startTownModule
    ? Promise.resolve(startTownModule)
    : import('./setup/StartTown.jsx').then((mod) => {
        startTownModule = mod.default
        return startTownModule
      })

provideRules((host, town) => (canRule(town.id) ? mountRules(host, town) : null))

const addressOf = (ids) => (ids.length > 1 ? `compare-${ids[0]}-${ids[1]}` : ids[0])
const idsNow = () => session.current().towns.map((t) => t.id)
// What the start screen calls the states of a run.
const SAID = { connecting: 'connecting', offline: 'unreachable', full: 'full', failed: 'failed', lost: 'lost' }

// Keep the map inert under setup until the new town has actually been drawn.
function Start({ StartTown, onClose, drawn }) {
  const now = useSyncExternalStore(session.subscribe, session.current)
  const [before] = useState(() => idsNow()[0]) // the town that was running when this opened
  const [sent, setSent] = useState(false)
  const first = now.towns[0]?.id
  const isNew = Boolean(first) && first !== before
  const waiting = SAID[now.state] ?? (isNew ? 'connecting' : null)
  const status = !sent || now.ask ? null : isNew && drawn === first ? 'running' : waiting
  return (
    <StartTown
      status={status}
      onStart={(plan) => {
        setSent(true)
        session.start(plan)
      }}
      onCancel={() => {
        player.onDraw = null
        setSent(false)
        // The town that was running before is only let go once a new one was really on its way.
        if (status) session.end()
      }}
      onClose={onClose}
    />
  )
}

// Loads StartTown lazily with local loading/error recovery so a failed setup
// download can never unmount the running map or detach session listeners.
function StartHost({ onClose, drawn }) {
  const [Component, setComponent] = useState(() => startTownModule)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (Component) return
    let active = true
    loadStartTown()
      .then((Comp) => {
        if (!active) return
        setComponent(() => Comp)
        setFailed(false)
      })
      .catch((error) => {
        if (!active) return
        console.error(error)
        setFailed(true)
      })
    return () => {
      active = false
    }
  }, [Component, attempt])

  if (Component) return <Start StartTown={Component} onClose={onClose} drawn={drawn} />
  if (failed) {
    return (
      <main className="no-gl" role="alert">
        <div>
          <h1>Could not open setup</h1>
          <p>The setup screen failed to load. Your town is still running underneath.</p>
          <button
            type="button"
            className="go"
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            Try again
          </button>
          <button type="button" className="own-run" onClick={onClose}>
            Close
          </button>
        </div>
      </main>
    )
  }
  return (
    <div className="water" role="status" aria-live="polite">
      <p>Loading setup</p>
    </div>
  )
}

// The island draws and listens for itself. React gives it a place, starts towns and says how the run is doing.
export default function IslandApp() {
  const host = useRef(null)
  const status = useRef(null)
  const [setup, setSetup] = useState(() => new URLSearchParams(location.search).get('start') === 'town')
  const [drawn, setDrawn] = useState(null)
  const openSetup = useCallback(() => setSetup(true), [])
  const closeSetup = useCallback(() => {
    player.onDraw = null
    setDrawn(null)
    setSetup(false)
  }, [])

  useEffect(() => {
    const fresh = new Set()
    Object.assign(player, {
      ready: true,
      setup: openSetup,
      mine: () => myTowns().map((t) => t.id),
      fresh: (id) => fresh.delete(id),
      at: (id) => session.at(id),
      atEnd: (id) => session.atEnd(id),
      dock: (px) => status.current?.style.setProperty('--play-bottom', `${px}px`),
    })
    // After a reload the towns in the address are gone, and a new one may get the same id.
    const gone = location.hash.slice(1).split('-').some((id) => /^live\d+x\d+$/.test(id) && !towns.get(id))
    if (gone) {
      history.replaceState(null, '', '#places')
      session.missing()
    }
    const view = mountIslandCore(host.current, { onFailed: closeSetup })
    // First weeks let the map start drawing. A comparison needs both towns in the same frame.
    let shown = idsNow().filter((id) => towns.get(id))
    const stop = towns.on((what, id) => {
      const ids = idsNow()
      if (what !== 'add' || shown.includes(id) || !ids.includes(id) || !ids.every((x) => towns.get(x))) return
      shown = ids
      ids.forEach((x) => fresh.add(x))
      player.onDraw = (visible) => {
        if (!ids.every(visible)) return
        player.onDraw = null
        setDrawn(ids[0])
      }
      view.go(addressOf(ids))
    })
    // Back can take us off the new map before it draws. Leave pausing to session.at.
    const navigated = () => {
      if (player.onDraw && location.hash.slice(1) !== addressOf(shown)) closeSetup()
    }
    window.addEventListener('hashchange', navigated)
    // The server is held just ahead of the week that has been shown.
    const quiet = view.clock.onWeek((week) => session.shown(week))
    const detach = session.attach()
    return () => {
      window.removeEventListener('hashchange', navigated)
      stop()
      quiet()
      detach()
      view.dispose()
      resetPlayer()
    }
  }, [openSetup, closeSetup])

  return (
    <>
      <div ref={host} inert={setup} />
      <div className={setup ? 'play-host asking' : 'play-host'} ref={status}>
        <Status session={session} onNew={openSetup} />
      </div>
      {setup && (
        <div className="island start-host">
          <StartHost onClose={closeSetup} drawn={drawn} />
        </div>
      )}
    </>
  )
}
