import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { pickView } from './next/pickView.js'

const PLACE_IDS = ['halden', 'verity', 'quill', 'brack', 'salt']
const LEADER_IDS = ['L_fixed', 'L_builder', 'L_saver', 'L_fire']

function loadClassicFonts() {
  if (document.querySelector('link[data-ecosim-classic-fonts]')) return
  const preconnect = document.createElement('link')
  preconnect.rel = 'preconnect'
  preconnect.href = 'https://fonts.googleapis.com'
  const sheet = document.createElement('link')
  sheet.rel = 'stylesheet'
  sheet.dataset.ecosimClassicFonts = '1'
  sheet.href = 'https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Semi+Condensed:wght@500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap'
  document.head.append(preconnect, sheet)
}

function initialIslandIds(hash) {
  const parts = (hash.slice(1) || 'places').split('-').filter(Boolean)
  if (PLACE_IDS.includes(parts[0])) return [parts[0]]
  if (parts[0] === 'compare') {
    const a = PLACE_IDS.includes(parts[1]) ? parts[1] : 'halden'
    const b = PLACE_IDS.includes(parts[2]) ? parts[2] : a === 'halden' ? 'verity' : 'halden'
    return a === b ? [a] : [a, b]
  }
  if (parts[0] === 'leaders') {
    const picked = parts[1] ? 'L_' + parts[1] : null
    if (picked && LEADER_IDS.includes(picked)) return picked === 'L_fixed' ? [picked] : [picked, 'L_fixed']
    return LEADER_IDS
  }
  return PLACE_IDS
}

function preloadIsland(search, hash) {
  const preload = (globalThis.__ecosimIslandPreload = new Map())
  const base = `${import.meta.env.BASE_URL}island/`
  for (const id of initialIslandIds(hash)) {
    const req = fetch(`${base}${id}.json`).then((r) => {
      if (!r.ok) throw new Error(`The island ${id} answered ${r.status}`)
      return r.json()
    })
    req.catch(() => {})
    preload.set(id, req)
  }
  // Kick off the active map renderer chunk concurrently without blocking
  // IslandApp mount, so the water screen and 1.8s recovery link still appear
  // immediately if the renderer download stalls.
  const flat = new URLSearchParams(search).get('mode') === '2d'
  if (flat) import('./island/rush/rush.js').catch(() => {})
  else import('./island/view/boot3d.js').catch(() => {})
}

function preloadNextDemo(search) {
  if (!new URLSearchParams(search).has('demo')) return
  const preload = (globalThis.__ecosimDemoPreload = new Map())
  const base = `${import.meta.env.BASE_URL}demo/`
  for (const file of ['town-a.jsonl', 'town-b.jsonl']) {
    const url = `${base}${file}`
    const req = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url} answered ${r.status}`)
      return r.text()
    })
    req.catch(() => {})
    preload.set(file, req)
  }
}

const root = createRoot(document.getElementById('root'))

// The islands own the homepage and its hash links. Load the classic dashboard
// and its global styles only when explicitly requested.
const view = pickView(window.location.search)
if (view === 'classic') loadClassicFonts()
else if (view === 'island') preloadIsland(window.location.search, window.location.hash)
else if (view === 'next') preloadNextDemo(window.location.search)

const load = view === 'next'
  ? import('./next/NextApp.jsx')
  : view === 'classic'
  ? Promise.all([import('./index.css'), import('./App.jsx')]).then(([, app]) => app)
  : import('./island/IslandApp.jsx')

load
  .then(({ default: View }) => root.render(<StrictMode><View /></StrictMode>))
  .catch(error => {
    console.error(error)
    root.render(<p style={{ font: '15px system-ui, sans-serif', padding: 24 }}>EcoSim could not load. Reload the page to try again.</p>)
  })
