import { useState, useSyncExternalStore } from 'react'
import { session } from './game.js'
import Rules from './setup/Rules.jsx'
import { notesOf } from './notes.js'
import { clock } from './view/core.js'

// The rules of a town the player runs, kept in step with the run.
export default function RunRules({ town }) {
  const now = useSyncExternalStore(session.subscribe, session.current)
  const shown = useSyncExternalStore(
    (fn) => clock.onWeek(fn),
    () => Math.floor(clock.live),
  )
  const at = now.towns.findIndex((t) => t.id === town.id)
  const { pending, failed } = now.rules[at] ?? {}
  const [missed, setMissed] = useState(null) // changes the town could not take, because it is not running
  const no = failed ?? missed
  return (
    <Rules
      town={town}
      rules={town.pol}
      pending={pending ? { changes: pending, error: null } : no ? { changes: no, error: 'refused' } : null}
      notes={notesOf(town, shown)}
      onApply={(changes) => setMissed(session.setRules(at, changes) ? null : changes)}
    />
  )
}
