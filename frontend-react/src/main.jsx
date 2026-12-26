import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { pickView } from './next/pickView.js'

const root = createRoot(document.getElementById('root'))

// The islands own the homepage and its hash links. Load the classic dashboard
// and its global styles only when explicitly requested.
const view = pickView(window.location.search)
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
