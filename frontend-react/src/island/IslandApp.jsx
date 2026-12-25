import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { canRule, myTowns, session } from './game.js'
import { Status } from './play/Status.jsx'
import { mountRules } from './rules.js'
import StartTown from './setup/StartTown.jsx'
import { provideRules } from './view/hall.js'
import { mountIsland } from './view/mount.js'
import { player, resetPlayer } from './view/player.js'
import { towns } from './view/towns.js'
import './app.css'

provideRules((host, town) => (canRule(town.id) ? mountRules(host, town) : null))

const addressOf = (ids) => (ids.length > 1 ? `compare-${ids[0]}-${ids[1]}` : ids[0])
const idsNow = () => session.current().towns.map((t) => t.id)
const everyoneIsIn = () => idsNow().every((id) => Boolean(towns.get(id)))
// What the start screen calls the states of a run.
const SAID = { connecting: 'connecting', offline: 'unreachable', full: 'full', failed: 'failed', lost: 'lost' }

// The screen where a town is made. It stays until the town has its first week, so nobody ever sees an empty island.
function Start({ onClose }) {
  const now = useSyncExternalStore(session.subscribe, session.current)
  const [before] = useState(() => idsNow()[0]) // the town that was running when this opened
  const [sent, setSent] = useState(false)
  const first = now.towns[0]?.id
  const fresh = Boolean(first) && first !== before
  // The first week can come after the run says it is running, and only the list of towns hears of it.
  const here = useSyncExternalStore(towns.on, everyoneIsIn)
  const born = fresh && here
  const said = fresh && (now.state === 'running' || now.state === 'paused') ? 'connecting' : SAID[now.state]
  const status = !sent || now.ask ? null : born ? 'running' : (said ?? null)
  return (
    <StartTown
      status={status}
      onStart={(plan) => {
        setSent(true)
        session.start(plan)
      }}
      onCancel={() => {
        setSent(false)
        // The town that was running before is only let go once a new one was really on its way.
        if (status) session.end()
      }}
      onClose={onClose}
    />
  )
}

// The island draws and listens for itself. React gives it a place, starts towns and says how the run is doing.
export default function IslandApp() {
  const host = useRef(null)
  const status = useRef(null)
  const [setup, setSetup] = useState(false)
  const openSetup = useCallback(() => setSetup(true), [])
  const closeSetup = useCallback(() => setSetup(false), [])

  useEffect(() => {
    const fresh = new Set()
    Object.assign(player, {
      ready: true,
      setup: openSetup,
      mine: () => myTowns().map((t) => t.id),
      fresh: (id) => fresh.delete(id),
      at: (id) => session.at(id),
      dock: (px) => status.current?.style.setProperty('--play-bottom', `${px}px`),
    })
    // After a reload the towns in the address are gone, and a new one may get the same id.
    const gone = location.hash.slice(1).split('-').some((id) => /^live\d+x\d+$/.test(id) && !towns.get(id))
    if (gone) {
      history.replaceState(null, '', '#places')
      session.missing()
    }
    const view = mountIsland(host.current)
    // A new town is shown as soon as all of its towns have a first week.
    let shown = idsNow().filter((id) => towns.get(id))
    const stop = towns.on((what, id) => {
      const ids = idsNow()
      if (what !== 'add' || shown.includes(id) || !ids.includes(id) || !ids.every((x) => towns.get(x))) return
      shown = ids
      ids.forEach((x) => fresh.add(x))
      view.go(addressOf(ids))
    })
    // The server is held just ahead of the week that has been shown.
    const quiet = view.clock.onWeek((week) => session.shown(week))
    const detach = session.attach()
    return () => {
      stop()
      quiet()
      detach()
      view.dispose()
      resetPlayer()
    }
  }, [openSetup])

  return (
    <>
      <div ref={host} inert={setup} />
      <div className={setup ? 'play-host asking' : 'play-host'} ref={status}>
        <Status session={session} onNew={openSetup} />
      </div>
      {setup && (
        <div className="island start-host">
          <Start onClose={closeSetup} />
        </div>
      )}
    </>
  )
}
