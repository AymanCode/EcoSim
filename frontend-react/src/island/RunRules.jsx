import { useSyncExternalStore } from 'react'
import { session } from './game.js'
import Rules from './setup/Rules.jsx'

// The rules of a town the player runs, kept in step with the run.
export default function RunRules({ town }) {
  const now = useSyncExternalStore(session.subscribe, session.current)
  const at = now.towns.findIndex((t) => t.id === town.id)
  const { pending, failed } = now.rules[at] ?? {}
  return (
    <Rules
      town={town}
      rules={town.pol}
      pending={pending ? { changes: pending, error: null } : failed ? { changes: failed, error: 'refused' } : null}
      onApply={(changes) => session.setRules(at, changes)}
    />
  )
}
