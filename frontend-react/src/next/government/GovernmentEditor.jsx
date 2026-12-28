import { useId, useRef, useState } from 'react'
import { Ban, BookOpen, ChevronDown, Copy, KeyRound, Save, SlidersHorizontal, Users } from 'lucide-react'
import { BANS, GROUPS, PROVIDERS, importType, readLibrary, scheduledReviews, validateType, writeLibrary } from './profile.js'
import market from './market.svg'
import './government.css'
import GovernmentDialog from './GovernmentDialog.jsx'

function CheckChoices({ legend, options, chosen = [], onChange }) {
  return (
    <fieldset className="nx-gov-choices">
      <legend>{legend}</legend>
      {Object.entries(options).map(([id, label]) => (
        <label key={id}><input type="checkbox" checked={chosen.includes(id)}
          onChange={event => onChange(event.target.checked ? [...chosen, id] : chosen.filter(item => item !== id))} />{label}</label>
      ))}
    </fieldset>
  )
}

function OptionTitle({ icon: Icon, children, value }) {
  return (
    <summary>
      <Icon size={18} aria-hidden="true" />
      {children}
      <span>{value}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
  )
}

function Traits({ profile, patch }) {
  const [priorities, setPriorities] = useState(() => profile.priorities?.join('\n') ?? '')
  const option = (key, value) => {
    const next = { ...profile, [key]: value }
    if (!value) delete next[key]
    patch(next)
  }
  return (
    <>
      <details className="nx-gov-option">
        <OptionTitle icon={BookOpen} value={profile.priorities?.length || (profile.beliefs ? 'Set' : 'Optional')}>Beliefs and priorities</OptionTitle>
        <label className="nx-gov-field">Core beliefs
          <textarea rows={2} maxLength={800} value={profile.beliefs ?? ''} onChange={event => option('beliefs', event.target.value)} />
        </label>
        <label className="nx-gov-field">Priorities (up to six, one per line)
          <textarea rows={3} value={priorities} maxLength={486} onChange={event => {
            setPriorities(event.target.value)
            patch({ ...profile, priorities: event.target.value.split('\n').map(line => line.trim()).filter(Boolean) })
          }} />
        </label>
      </details>
      <details className="nx-gov-option">
        <OptionTitle icon={Users} value={profile.favor?.length ? profile.favor.map(key => GROUPS[key]).join(', ') : 'Optional'}>Who comes first</OptionTitle>
        <CheckChoices legend="Groups to favor" options={GROUPS} chosen={profile.favor} onChange={favor => patch({ ...profile, favor })} />
        <p>Groups can overlap. The review shows the outcomes the town can observe.</p>
      </details>
      <details className="nx-gov-option">
        <OptionTitle icon={SlidersHorizontal} value={[profile.patience, profile.risk].filter(Boolean).join(', ') || 'Optional'}>Temperament</OptionTitle>
        <div className="nx-gov-pair">
          <label className="nx-gov-field">Patience
            <select value={profile.patience ?? ''} onChange={event => option('patience', event.target.value)}>
              <option value="">Let the government decide</option><option value="quick">Act quickly</option><option value="patient">Patient</option>
            </select>
          </label>
          <label className="nx-gov-field">Risk tolerance
            <select value={profile.risk ?? ''} onChange={event => option('risk', event.target.value)}>
              <option value="">Let the government decide</option><option value="cautious">Cautious</option><option value="balanced">Balanced</option><option value="bold">Bold</option>
            </select>
          </label>
        </div>
      </details>
      <details className="nx-gov-option">
        <OptionTitle icon={Ban} value={profile.forbidden?.length ? `${profile.forbidden.length} chosen` : 'None'}>Policy bans</OptionTitle>
        <CheckChoices legend="Policies to prohibit" options={BANS} chosen={profile.forbidden} onChange={forbidden => patch({ ...profile, forbidden })} />
      </details>
    </>
  )
}

function Connection({ town, government, onChange, accounts }) {
  const id = useId()
  const provider = PROVIDERS[government.provider]
  const keyField = useRef(null)
  const [issue, setIssue] = useState('')
  const [, redrawAccess] = useState(0)
  const linked = Boolean(accounts.get(government.provider))

  const link = () => {
    const value = keyField.current.value.trim()
    if (!/^[!-~]{1,4096}$/.test(value)) {
      setIssue('Enter an API key for the selected provider.')
      return
    }
    accounts.set(government.provider, value)
    keyField.current.value = ''
    setIssue('')
    redrawAccess(n => n + 1)
  }
  return (
    <details className="nx-gov-option">
      <OptionTitle icon={KeyRound} value={provider?.name ?? 'Choose provider'}>Model and API access</OptionTitle>
      <div className="nx-gov-pair">
        <label className="nx-gov-field">Provider and shared account
          <select value={government.provider} onChange={event => {
            if (keyField.current) keyField.current.value = ''
            setIssue('')
            onChange({ ...government, provider: event.target.value, model: '' })
          }}>
            <option value="">Choose a provider</option>
            {Object.entries(PROVIDERS).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}
          </select>
        </label>
        <label className="nx-gov-field">Model ID
          <input type="text" maxLength={128} list={id} disabled={!provider} value={government.model}
            onChange={event => onChange({ ...government, model: event.target.value })} autoComplete="off" spellCheck={false} />
          <datalist id={id}>{provider?.models.map(model => <option key={model} value={model} />)}</datalist>
        </label>
      </div>
      {provider && (
        <div className="nx-gov-access">
          <label className="nx-gov-field">{provider.name} API key
            <input key={government.provider} ref={keyField} type="password" autoComplete="new-password" spellCheck={false}
              maxLength={4096} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); link() } }} />
          </label>
          <div className="nx-gov-actions">
            <button type="button" onClick={link}>{linked ? 'Replace shared key' : 'Link shared key'}</button>
            {linked && <button type="button" onClick={() => { accounts.delete(government.provider); redrawAccess(n => n + 1) }}>Remove key</button>}
          </div>
          <p>{linked ? `${town} will use the linked ${provider.name} account.` : 'Link a key before starting.'} Towns that select this provider share its key and allowance.</p>
          {issue && <p role="alert">{issue}</p>}
        </div>
      )}
      <label className="nx-gov-field">Maximum quota wait (seconds)
        <input type="number" min={0} max={600} step={1} value={government.wait_seconds}
          onChange={event => onChange({ ...government, wait_seconds: event.target.value === '' ? '' : Number(event.target.value) })} />
      </label>
      <p>On Start, the key goes to the EcoSim server to call your chosen provider. Provider charges apply to your account. EcoSim may learn the remaining quota only after a call.</p>
    </details>
  )
}

function downloadType(type) {
  const file = new Blob([JSON.stringify(validateType(type), null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = `${type.name.replace(/[^a-z0-9 -]/gi, '').trim() || 'government'}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Library({ types, update, applyType, secrets, report }) {
  const upload = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try { update(await importType(file, secrets())) } catch (error) { report(error.message) }
  }
  return (
    <section className="nx-gov-library">
      <h2>Saved government types</h2>
      <label className="nx-gov-field">Import a type
        <input type="file" accept=".json,application/json" onChange={upload} />
      </label>
      {types.length === 0 && <p>Save the current goal and traits to reuse them in another town.</p>}
      {types.map((type, index) => (
        <article key={index}>
          <label className="nx-gov-field">Type name
            <input key={type.name} defaultValue={type.name} maxLength={80}
              onBlur={event => {
                if (event.target.value.trim() !== type.name) update({ ...type, name: event.target.value }, index)
                event.target.value = type.name
              }}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
          </label>
          <p>{type.profile.objective}</p>
          <div className="nx-gov-actions">
            <button type="button" onClick={() => applyType(type)}>Use type</button>
            <button type="button" onClick={() => update({ ...type, name: `${type.name.slice(0, 75)} copy` })}>Duplicate</button>
            <button type="button" onClick={() => {
              try { downloadType(validateType(type, secrets())) } catch (error) { report(error.message) }
            }}>Export</button>
            <button type="button" onClick={() => update(null, index)}>Delete</button>
          </div>
        </article>
      ))}
    </section>
  )
}

export default function GovernmentEditor({ town, index, towns, years, onChange, onCopy, onClose, accounts, temporaryLibrary, onTemporaryLibrary }) {
  const government = town.government
  const { profile } = government
  const [pane, setPane] = useState('goal')
  const [library, setLibrary] = useState(() => temporaryLibrary ?? readLibrary())
  const typesRef = useRef(null)
  const showTown = useRef(false)
  const [message, setMessage] = useState('')
  const [name, setName] = useState('')
  const goalId = useId()
  const [copyConnection, setCopyConnection] = useState(false)
  const [destination, setDestination] = useState(() => index === 0 ? 1 : 0)
  const [revision, setRevision] = useState(0)
  const goals = ['Keep groceries affordable for renters while keeping independent shops open.', 'Help builders add homes without pricing families out.', 'Get more people into paid work, even if taxes need to rise.']
  const secrets = () => [...accounts.values()]
  const patch = profile => onChange({ ...government, profile })
  const update = (type, index) => {
    try {
      const types = [...(typesRef.current ?? library.types)]
      if (type === null) types.splice(index, 1)
      else if (index == null) types.push(validateType(type, secrets()))
      else types[index] = validateType(type, secrets())
      typesRef.current = types
      const next = { types, warning: writeLibrary(types) }
      setLibrary(next)
      onTemporaryLibrary(next.warning ? next : null)
      setMessage(type === null ? 'Type deleted.' : 'Type saved.')
    } catch (error) { setMessage(error.message) }
  }
  const applyType = type => {
    patch(structuredClone(type.profile))
    setName(type.name)
    setRevision(n => n + 1)
    setPane('goal')
    setMessage(`Using ${type.name}.`)
  }
  const defaultName = Array.from(profile.objective.trim().replace(/\s+/g, ' ')).slice(0, 80).join('')
  const saveType = () => update({ version: 1, name: name.trim() || defaultName, profile })
  return (
    <GovernmentDialog label={`Government of ${town.label}`} onClose={() => onClose(showTown.current)}>
      {close => (
        <>
          <nav className="nx-gov-bar" aria-label="Government editor">
            <button type="button" data-initial-focus onClick={close}>‹ Setup</button>
            <span style={{ '--town-color': town.color }}>{town.label}</span>
            <button type="button" aria-pressed={pane === 'goal'} onClick={() => setPane('goal')}>Goal</button>
            <button type="button" aria-pressed={pane === 'library'} onClick={() => setPane('library')}>Saved</button>
            <button type="button" onClick={() => { showTown.current = true; close() }}>Compare</button>
          </nav>
          {pane === 'library' ? (
            <Library types={library.types} update={update} applyType={applyType} secrets={secrets} report={setMessage} />
          ) : (
            <>
              <div className="nx-gov-hero">
                <img src={market} alt="" width="146" height="96" />
                <div><p>{town.label} · AI government</p><h2>Give it a goal</h2><p>It chooses how to get there.</p></div>
              </div>
              <div className="nx-gov-body nx-gov-compose">
                <section className="nx-gov-goal">
                  <label htmlFor={goalId}>What should it achieve?</label>
                  <div className="nx-gov-writing">
                    <textarea id={goalId} maxLength={1200} rows={3} value={profile.objective} placeholder="Give this government a goal."
                      onChange={event => patch({ ...profile, objective: event.target.value })} />
                    <div className="nx-gov-actions">
                      <span>Only the goal is required</span>
                      <button type="button" onClick={() => patch({ ...profile, objective: goals[(goals.indexOf(profile.objective) + 1) % goals.length] })}>Try an example</button>
                    </div>
                  </div>
                </section>
                <div className="nx-gov-options">
                  <Traits key={revision} profile={profile} patch={patch} />
                  <Connection town={town.label} government={government} onChange={onChange} accounts={accounts} />
                </div>
                <section className="nx-gov-use">
                  <div className="nx-gov-strip"><span><strong>{scheduledReviews(years * 52)}</strong> reviews in {years} {years === 1 ? 'year' : 'years'}</span><span>First in <strong>week 15</strong></span></div>
                  <div className="nx-gov-actions">
                    <button type="button" disabled={!profile.objective.trim()} onClick={saveType}><Save size={16} aria-hidden="true" />Save type</button>
                    <button type="button" className="nx-gov-primary" disabled={!profile.objective.trim()} onClick={() => { showTown.current = true; close() }}>Use for {town.label} ›</button>
                  </div>
                </section>
                <section className="nx-gov-tools">
                  <div className="nx-gov-pair">
                    <label className="nx-gov-field">Name this type
                      <input value={name} placeholder={defaultName || 'Optional'} maxLength={80} onChange={event => setName(event.target.value)}
                        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); saveType() } }} />
                    </label>
                    <label className="nx-gov-field">Copy this type to
                      <select value={destination} onChange={event => setDestination(Number(event.target.value))}>
                        {towns.map((item, i) => i !== index && <option value={i} key={item.label}>{item.label}</option>)}
                      </select>
                    </label>
                  </div>
                  {government.provider && <label><input type="checkbox" checked={copyConnection} onChange={event => setCopyConnection(event.target.checked)} /> Use the same model and shared provider account in the other town</label>}
                  <button type="button" disabled={!profile.objective.trim()} onClick={() => {
                    try {
                      const type = validateType({ version: 1, name: 'Copy', profile }, secrets())
                      onCopy(destination, type.profile, copyConnection)
                      setMessage(`Copied the type to ${towns[destination].label}.`)
                    } catch (error) { setMessage(error.message) }
                  }}><Copy size={15} aria-hidden="true" />Copy type</button>
                </section>
              </div>
            </>
          )}
          {(message || library.warning) && <p className="nx-gov-feedback" role="status">{[message, library.warning].filter(Boolean).join(' ')}</p>}
        </>
      )}
    </GovernmentDialog>
  )
}
