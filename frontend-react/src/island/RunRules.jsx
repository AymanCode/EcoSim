import { useCallback, useState, useSyncExternalStore } from 'react'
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
  const { pending, failed, later } = now.rules[at] ?? {}
  const next = now.over[at] ?? null
  const [missed, setMissed] = useState(null) // changes the town could not take, because it is not running
  const keep = useCallback((changes) => session.keepLater(at, changes), [at])
  const no = missed ?? (later ? null : failed)
  const news = pending ? { changes: pending, error: null } : no ? { changes: no, error: 'refused' } : later ? { changes: later, error: null, later: true } : null
  return (
    <Rules
      town={town}
      rules={town.pol}
      pending={news}
      next={next}
      notes={notesOf(town, shown)}
      onApply={(changes) => {
        const took = next === 'year' ? session.addYearWith(at, changes) : session.setRules(at, changes)
        setMissed(took ? null : changes)
      }}
      onDraft={keep}
      onUndo={() => session.forgetLater(at)}
    />
  )
}
