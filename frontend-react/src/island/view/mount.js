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
import { Isle, bootIsle } from './isle.js'
import { bootKit } from './kit.js'
import { bootLand } from './land.js'
import { closeLease, frame, later, openLease } from './lease.js'
import { bootPeople } from './people.js'
import { bootPlanet } from './planet.js'
import { bootRecord } from './record.js'
import { bootSolid } from './solid.js'
import { PLACES, need } from './recorded.js'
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

// Open water while the towns are on their way. The page comes up in one go once the first picture is drawn, so nothing
// moves into place while you look. Words only appear if it takes long.
const WATER = `<div class="water" role="status"><svg viewBox="0 0 400 200" aria-hidden="true">${[
  [70, 40, 34],
  [250, 26, 46],
  [150, 84, 40],
  [320, 96, 30],
  [40, 128, 44],
  [230, 150, 38],
]
  .map(([x, y, w], i) => `<path style="--i:${i}" d="M${x} ${y}q${w / 4}-5 ${w / 2} 0t${w / 2} 0"/>`)
  .join('')}</svg><p></p></div>`
function arrive(root, onReady) {
  const water = root.querySelector('.water'),
    slow = later(() => {
      if (!root.querySelector('.lost')) water.lastElementChild.textContent = 'Loading the island'
    }, 1500)
  const lift = () => {
    clearTimeout(slow)
    root.classList.remove('waiting')
    later(() => water.remove(), 500)
    onReady?.()
    // the other places, one after another, so opening them later is instant
    later(async () => {
      for (const { id } of PLACES) if (!(await need(id).catch(() => null))) return
    }, 1500)
  }
  // islands are raised one per frame and fade in under the water, which lifts when all of them stand
  return () => {
    let left = 90
    const look = () => (Object.values(Isle.isl).every((I) => I.c && I.a > 0.95) || !left-- ? lift() : frame(look))
    frame(look)
  }
}

// One island at a time: its parts are shared by every file here.
let open = null

export function mountIsland(host, { onReady } = {}) {
  open?.()
  const root = document.createElement('div'),
    lease = openLease()
  root.className = 'island waiting'
  root.innerHTML = WATER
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
  if (!GX) root.classList.remove('waiting')
  else {
    for (const boot of PARTS) boot()
    bootIsle(arrive(root, onReady))
  }
  if (new URLSearchParams(location.search).has('check'))
    import('./check.js').then(({ expose }) => !lease.signal.aborted && expose())
  return { dispose, clock, go, towns }
}
