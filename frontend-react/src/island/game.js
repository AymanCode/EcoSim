// The one town, or pair of towns, the player runs. It outlives the drawing, so leaving the island view and coming back keeps it.
import { startRun } from './live/run.js'
import { createSession } from './play/session.js'
import { towns } from './view/towns.js'

const storage = () => {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined // blocked: a reload will not be explained, and nothing else changes
  }
}
export const session = createSession({ startRun, towns, storage: storage() })

// Towns of this visit, newest run first. Finished ones can still be looked at, but only a few: a big town takes a lot of memory.
const MOST = 3
export const myTowns = () => {
  const now = session.current().towns.map((t) => t.id),
    all = towns.list().filter((t) => !t.recorded)
  return [...all.filter((t) => now.includes(t.id)), ...all.filter((t) => !now.includes(t.id)).reverse()]
}
towns.on((what) => {
  if (what === 'add') for (const old of myTowns().slice(MOST)) towns.remove(old.id)
})
// At the end of a year the rules stay open for as long as another year can take them.
export const canRule = (id) => {
  const { state, towns: running, canAddYear, addingYear } = session.current()
  return (state === 'running' || state === 'paused' || (state === 'finished' && (canAddYear || addingYear))) && running.some((t) => t.id === id)
}
