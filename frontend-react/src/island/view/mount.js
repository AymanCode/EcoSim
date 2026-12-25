// Opens the island view inside an element and closes it again.
import './base.css'
import './island.css'
import { bootCards } from './cards.js'
import { bootCity } from './city.js'
import { clock, go, setRoot, setSize } from './core.js'
import { bootCrowd } from './crowd.js'
import { bootFolk } from './folk.js'
import { GX, bootGX } from './gl.js'
import { bootGraph } from './graph.js'
import { bootHall } from './hall.js'
import { bootIsle } from './isle.js'
import { bootKit } from './kit.js'
import { bootLand } from './land.js'
import { closeLease, openLease } from './lease.js'
import { bootPeople } from './people.js'
import { bootPlanet } from './planet.js'
import { bootRecord } from './record.js'
import { bootSolid } from './solid.js'
import { towns } from './towns.js'

// Each file builds its part from the ones before it, so the order matters.
const PARTS = [
  bootFolk,
  bootPlanet,
  bootPeople,
  bootLand,
  bootCity,
  bootSolid,
  bootCrowd,
  bootGraph,
  bootRecord,
  bootHall,
  bootCards,
]

// One island at a time: its parts are shared by every file here.
let open = null

export function mountIsland(host, { onReady } = {}) {
  open?.()
  const root = document.createElement('div'),
    lease = openLease()
  root.className = 'island'
  host.append(root)
  setRoot(root)
  setSize(0)
  clock.reset()
  const dispose = () => {
    if (open !== dispose) return
    open = null
    closeLease(lease)
    for (const name of ['__island', '__eco', '__i']) delete window[name]
    root.remove()
  }
  open = dispose
  bootKit()
  bootGX()
  if (GX) {
    for (const boot of PARTS) boot()
    bootIsle(onReady)
  }
  if (new URLSearchParams(location.search).has('check'))
    import('./check.js').then(({ expose }) => !lease.signal.aborted && expose())
  return { dispose, clock, go, towns }
}
