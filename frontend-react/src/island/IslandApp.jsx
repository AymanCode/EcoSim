import { useCallback, useEffect, useRef } from 'react'
import { session } from './game.js'
import { Status } from './play/Status.jsx'
import { mountIsland } from './view/mount.js'
import { player, resetPlayer } from './view/player.js'
import { towns } from './view/towns.js'

const addressOf = (ids) => (ids.length > 1 ? `compare-${ids[0]}-${ids[1]}` : ids[0])

// The island draws and listens for itself. React gives it a place, starts towns and says how the run is doing.
export default function IslandApp() {
  const host = useRef(null)
  const status = useRef(null)
  const setup = useCallback(() => {
    session.start({
      households: 200,
      years: 5,
      seed: 7,
      towns: [{ name: 'New Haven', rule: 'The usual rules', policy: {} }],
    })
  }, [])

  useEffect(() => {
    Object.assign(player, {
      ready: true,
      setup,
      mine: () => session.current().towns.map((t) => t.id).filter((id) => towns.get(id)),
      at: (id) => session.at(id),
      week: (t) => session.shown(t),
      dock: (px) => status.current?.style.setProperty('--play-bottom', `${px}px`),
    })
    // After a reload the towns in the address are gone, and a new one may get the same id.
    const gone = location.hash.slice(1).split('-').some((id) => /^live\d+x\d+$/.test(id) && !towns.get(id))
    if (gone) history.replaceState(null, '', '#places')
    const view = mountIsland(host.current)
    // A new town is shown as soon as all of its towns have a first week.
    let shown = new Set(player.mine())
    const stop = towns.on((what, id) => {
      if (what !== 'add' || shown.has(id)) return
      const ids = session.current().towns.map((t) => t.id)
      if (!ids.length || !ids.includes(id) || !ids.every((x) => towns.get(x))) return
      shown = new Set(ids)
      view.go(addressOf(ids))
    })
    const detach = session.attach()
    return () => {
      stop()
      detach()
      view.dispose()
      resetPlayer()
    }
  }, [setup])

  return (
    <>
      <div ref={host} />
      <div ref={status}>
        <Status session={session} onNew={setup} />
      </div>
    </>
  )
}
