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
import { closeLease, frame, later, on, openLease } from './lease.js'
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
  const water = root.querySelector('.water')
  const lift = () => {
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

// A new drawing gets its own canvas and listeners. The registry, clock, React
// setup dialog and server session stay mounted while the drawing changes.
function address(flat) {
  const url = new URL(location.href)
  if (flat) url.searchParams.set('mode', '2d')
  else url.searchParams.delete('mode')
  return url
}

function switchLink(link, flat, draw) {
  link.href = address(flat)
  link.onclick = (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    draw(flat)
  }
}

function navigation(root, flat, draw) {
  const nav = root.querySelector('nav')
  nav.insertAdjacentHTML('beforeend', `
    <a id="classic" href="?view=classic" rel="noopener">Classic</a>
    <div class="maps" role="group" aria-label="Island view">
      <button aria-label="3D islands" title="3D islands" aria-pressed="${!flat}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/></svg>
        3D<span> islands</span>
      </button>
      <button aria-label="2D map" title="2D map · Lighter graphics" aria-pressed="${flat}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 6 7-3 6 3 7-3v15l-7 3-6-3-7 3zM9 3v15m6-12v15"/></svg>
        2D<span> map</span>
      </button>
    </div>`)
  nav.querySelector('.maps [aria-pressed="false"]').onclick = () => draw(!flat)
  // Earlier hash entries can still have the previous drawing in their query.
  on(window, 'popstate', () => {
    if ((new URLSearchParams(location.search).get('mode') === '2d') !== flat)
      history.replaceState(history.state, '', address(flat))
  })
}

let open = null

export function mountIsland(host, { onReady } = {}) {
  open?.()
  clock.reset()
  let close, first = true
  const dispose = () => {
    if (open !== dispose) return
    open = null
    close()
  }
  open = dispose
  function draw(flat) {
    if (open !== dispose) return
    const switching = !first
    first = false
    if (switching) {
      history.replaceState(history.state, '', address(flat))
      close()
    }
    const root = document.createElement('div')
    const lease = openLease()
    close = () => {
      closeLease(lease)
      for (const name of ['__island', '__eco', '__i']) delete window[name]
      root.remove()
    }
    root.className = flat ? 'island waiting rush' : 'island waiting'
    root.innerHTML = WATER
    host.append(root)
    setRoot(root)
    setSize(0)
    bootKit()
    navigation(root, flat, draw)
    const ready = () => {
      if (switching) root.querySelector('.maps [aria-pressed="true"]')?.focus({ preventScroll: true })
      onReady?.()
    }
    const failed = (error) => {
      if (lease.signal.aborted) return
      if (error) console.error(error)
      closeLease(lease)
      root.classList.remove('waiting')
      if (flat) {
        root.innerHTML = '<main class="no-gl"><div><h1>Could not open the 2D map</h1><button class="go">Try again</button><a class="own-run">Back to 3D</a></div></main>'
        root.querySelector('button').onclick = () => draw(true)
        switchLink(root.querySelector('a'), false, draw)
      } else {
        noGraphics(root, draw)
      }
      if (switching) root.querySelector('button, a')?.focus()
    }
    lease.onError = failed
    const water = root.querySelector('.water')
    later(() => {
      if (!root.classList.contains('waiting') || root.querySelector('.lost')) return
      const note = water.querySelector('p')
      note.textContent = flat ? 'Loading the 2D map' : 'Loading the 3D islands'
      const link = document.createElement('a')
      link.textContent = flat ? 'Try the map again' : 'Open the island in 2D'
      switchLink(link, true, draw)
      note.append(link)
    }, 1800)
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
          later(() => water.remove(), 500)
          ready()
        })
      }).catch(failed)
    } else {
      try {
        bootGX()
        if (!GX) return failed()
        on(GX.canvas, 'webglcontextlost', () => failed())
        for (const boot of PARTS) boot()
        bootIsle(arrive(root, ready))
      } catch (error) {
        failed(error)
      }
    }
    if (new URLSearchParams(location.search).has('check'))
      import('./check.js').then(({ expose }) => !lease.signal.aborted && expose())
  }
  draw(new URLSearchParams(location.search).get('mode') === '2d')
  return { dispose, clock, go, towns }
}

function noGraphics(root, draw) {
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
      <p>This browser can’t draw the 3D island. You can keep exploring the same towns on the 2D map.</p>
      <a id="open-map">Open the island in 2D</a>
      <a class="own-run" href="?view=next&amp;demo" aria-describedby="demo-info">Watch the 2D demo</a>
      <p id="demo-info">Two recorded sample towns, separate from the island.</p>
      <a class="own-run" href="?view=next" aria-describedby="run-info">Set up a 2D run</a>
      <p id="run-info">Start your own town with a running EcoSim server.</p>
    </div>
  </main>`
  switchLink(root.querySelector('#open-map'), true, draw)
  if (towns.list().some((t) => !t.recorded)) {
    for (const a of root.querySelectorAll('.own-run')) {
      a.target = '_blank'
      a.rel = 'noopener'
    }
  }
}
