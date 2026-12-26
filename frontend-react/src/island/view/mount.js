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
  const flat = new URLSearchParams(location.search).get('mode') === '2d'
  if (flat) root.classList.add('rush')
  bootKit()
  if (!flat) bootGX()
  if (flat) {
    import('../rush/rush.js').then(({ bootRush }) => {
      if (lease.signal.aborted) return
      bootFolk()
      bootGraph()
      bootRecord()
      bootHall(true)
      bootCards()
      bootRush(() => {
        root.classList.remove('waiting')
        later(() => root.querySelector('.water')?.remove(), 500)
        onReady?.()
      })
    }).catch((error) => {
      if (lease.signal.aborted) return
      console.error(error)
      root.innerHTML = '<main class="no-gl"><div>Could not open the 2D island.<a href="">Reload</a></div></main>'
    })
  } else if (!GX) {
    // Replace the loading screen and its controls so Tab only reaches usable links.
    root.classList.remove('waiting')
    root.innerHTML = `<main class="no-gl">
      <div>
        <svg viewBox="0 0 150 54" width="150" aria-hidden="true">
          <path d="M9 43q66-11 132 0M37 49q31 3 65 0" fill="none" stroke="#65adba" stroke-width="2" stroke-linecap="round"/>
          <path d="M19 40q20-30 54-21t56 21" fill="#81be92"/>
          <path fill="#fdf8ea" d="M47 33V18l12-9 12 9v15zm31 2V24l9-7 9 7v11z"/>
          <path fill="#f7cf6b" d="m42 19 17-13 17 13zm32 6 13-10 13 10z"/>
          <path fill="#245969" d="M56 33V23h6v10zm29 2v-7h4v7z"/>
        </svg>
        <h1>Explore EcoSim in 2D</h1>
        <p>This browser can’t draw the 3D island.</p>
        <a href="?view=next&amp;demo" aria-describedby="demo-info">Watch the 2D demo</a>
        <p id="demo-info">Two recorded sample towns, separate from the island.</p>
        <a class="own-run" href="?view=next" aria-describedby="run-info">Set up a 2D run</a>
        <p id="run-info">Start your own town with a running EcoSim server.</p>
        <a class="own-run" href="?view=island&amp;mode=2d">Open the island in 2D</a>
      </div>
    </main>`
    root.querySelector('a:last-child').hash = location.hash
  } else {
    for (const boot of PARTS) boot()
    bootIsle(arrive(root, onReady))
  }
  if (new URLSearchParams(location.search).has('check'))
    import('./check.js').then(({ expose }) => !lease.signal.aborted && expose())
  return { dispose, clock, go, towns }
}
