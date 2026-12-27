// Start a town. The same size, seed and duration apply to both islands.
// Only the selected town receives an edit to its starting rules.
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { Check, ChevronLeft, Dices, Pencil, Plus, RotateCw, Shuffle, Unplug, X } from 'lucide-react'
import { DEFAULT_POLICY } from '../../next/catalog.js'
import { householdCap, rollSeed } from '../../next/live/plan.js'
import { ART_SIZES, artFor, nearestArt } from './art.js'
import { Hall, IdeaPic, Tree } from './drawings.jsx'
import { RULES, ruleChanges, valueOf } from './levers.js'
import { RuleBoard } from './Rules.jsx'
import {
  IDEAS, MAX_SEED, NAME_MAX, YEARS, ideaOf, initSetup, pickName, planOf, ruleOf, sameRules,
  MIN_HOUSEHOLDS, canStartSize, setupReducer, tagOf, troubleOf, validSeed,
} from './town.js'
import './start.css'

const LEAVE_MS = 260
const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const count = n => n.toLocaleString('en-US')
const PANES = ['Households', 'Rules', 'Years', 'Seed']
const QUICK = IDEAS.filter(idea => idea.id !== 'own').map(idea => idea.id)
const SHORT = { usual: 'Usual', wage: 'Wages', notax: 'No tax', net: 'Safety net', jobs: 'Jobs', limits: 'Limits', loans: 'Loans', own: 'Custom' }

// All five views share a frame. Keep the last shore until the new one has loaded.
// The flag is planted on the dome of the town hall in each drawing.
function Island({ households, idea }) {
  const size = nearestArt(households)
  const [ready, setReady] = useState([])
  const loaded = n => setReady(list => (list.includes(n) ? list : [...list, n]))
  const shown = ready.includes(size) ? size : ready.at(-1)
  return (
    <span className="st-isle" data-size={shown} aria-hidden="true">
      {ART_SIZES.map(n => (ready.length > 0 || n === size) && (
        <img key={n} src={artFor(n)} alt="" draggable="false" className={n === shown ? 'on' : ''} onLoad={() => loaded(n)} />
      ))}
      <span className="st-mast">
        <span className="st-flag" key={idea}><IdeaPic id={idea} size={26} /></span>
      </span>
    </span>
  )
}

function TownName({ town, index, dispatch, others, disabled }) {
  const name = town.name
  return (
    <div className="st-name">
      <label className="st-grow">
        <span aria-hidden="true">{name || ' '}</span>
        <input
          value={name} maxLength={NAME_MAX} size={1} aria-label={`Name of town ${index + 1}`}
          spellCheck="false" autoComplete="off" enterKeyHint="done" disabled={disabled}
          onFocus={() => dispatch({ type: 'select', index })}
          onChange={event => dispatch({ type: 'name', index, name: event.target.value })}
          onBlur={() => { if (!name.trim()) dispatch({ type: 'name', index, name: pickName(others) }) }}
        />
        <Pencil size={16} aria-hidden="true" />
      </label>
      <button type="button" className="st-again" aria-label="Another name" disabled={disabled} onClick={() => {
        dispatch({ type: 'select', index })
        dispatch({ type: 'name', index, name: pickName([name, ...others]) })
      }}><Shuffle size={19} aria-hidden="true" /></button>
    </div>
  )
}

function Choices({ options, value, choose, children, kind }) {
  return (
    <div className={`st-options ${kind}`}>
      {options.map((option, index) => {
        const selected = option === value
        return (
          <button key={option} type="button" aria-pressed={selected} onClick={() => choose(option)}>
            {children(option, index)}
            {selected && <Check size={14} strokeWidth={3} aria-hidden="true" />}
          </button>
        )
      })}
    </div>
  )
}

// Put changes first, then fill the remaining lines with the town's starting rates.
const BASE_RULES = ['minimum_wage_policy', 'wage_tax_rate', 'benefit_level']
function Policy({ town, households, edit }) {
  const changes = ruleChanges(DEFAULT_POLICY, town.policy, households)
  const ids = [...new Set([...changes.map(change => change.id), ...BASE_RULES])].slice(0, 3)
  return (
    <div className="st-policy">
      <button type="button" aria-haspopup="dialog" aria-description={town.name} onClick={edit}>
        <IdeaPic id="own" size={34} />{ideaOf('own').label}
      </button>
      <dl aria-label={`Current policy of ${town.name}`}>
        {ids.map(id => {
          const rule = RULES.find(item => item.id === id)
          return (
            <div key={id}>
              <dt>{id === 'benefit_level' ? rule.name : rule.kind}</dt>
              <dd>{valueOf(rule, town.policy, households)}</dd>
            </div>
          )
        })}
      </dl>
    </div>
  )
}

function Households({ state, size, pane, dispatch }) {
  const { households, towns, soloSize } = state
  const cap = householdCap(towns.length)
  const two = towns.length > 1
  const valid = canStartSize(state)
  const change = event => dispatch({ type: 'households', value: event.target.value })
  const total = count(householdCap(1))
  let note = two ? `At least ${MIN_HOUSEHOLDS} each, up to ${total} across both towns.` : `At least ${MIN_HOUSEHOLDS} households to start.`
  if (soloSize) note = two
    ? `Reduced from ${count(soloSize)} to ${count(cap)} each to share ${total}.`
    : `Restored your original ${count(soloSize)} households.`
  if (!valid) note = Number.isInteger(households) && households < MIN_HOUSEHOLDS
    ? `Each town needs at least ${MIN_HOUSEHOLDS} households to start.`
    : `Enter a whole number from ${MIN_HOUSEHOLDS} to ${count(cap)}${two ? ' per town' : ''}.`
  return (
    <section className={`st-pane st-size${pane === 'Households' ? ' on' : ''}`} aria-label="Town size">
      <label>
        {two ? 'Households per town' : 'Households'}
        <input type="text" inputMode="numeric" autoComplete="off" enterKeyHint="done"
          aria-label="Exact households" aria-describedby="st-size-note" aria-invalid={!valid}
          value={households} onFocus={event => event.target.select()} onChange={change} />
      </label>
      <input type="range" min={0} max={cap} step={1} value={size} onChange={change}
        aria-label="Households" aria-describedby="st-size-note" aria-invalid={!valid}
        style={{ '--share': `${100 * size / cap}%` }} />
      <div className="st-ends" aria-hidden="true"><span>0</span><span>{count(cap)}</span></div>
      <p id="st-size-note" role="status">{note}</p>
    </section>
  )
}

function News({ trouble, two, names, households, change, retry, onCancel }) {
  if (trouble) return (
    <div className="st-news" role="alert">
      <Unplug size={36} aria-hidden="true" />
      <h2>{trouble.title}</h2>
      <p>{trouble.fix}</p>
      <div className="st-pair">
        <button type="button" className="st-second" onClick={change}>{two ? 'Change the towns' : 'Change the town'}</button>
        <button type="button" className="st-go" onClick={retry}><RotateCw size={18} aria-hidden="true" />Try again</button>
      </div>
    </div>
  )
  return (
    <div className="st-news" role="status">
      <Crossing />
      <h2>Getting {names} ready</h2>
      <p><strong>{count(households)}</strong> households{two ? ' per town' : ''} are moving in.</p>
      {onCancel && <button type="button" className="st-second" onClick={onCancel}>Stop</button>}
    </div>
  )
}

// onStart gets a next/live plan with names and rules. The caller keeps us here until
// the first week is ready, or sends a problem that can be retried with the same plan.
export default function StartTown({ onStart, onClose, onCancel, onDone, status = null, random }) {
  const [state, dispatch] = useReducer(setupReducer, random, initSetup)
  const [pane, setPane] = useState('Households')
  const [board, setBoard] = useState(false)
  const [opened, setOpened] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [aside, setAside] = useState(null)
  const [draft, setDraft] = useState(null)
  const root = useRef(null)
  const opener = useRef(null)
  const policyOpener = useRef(null)
  const done = useRef(null)
  const doneRef = useRef(null)
  const seedRef = useRef(null)
  const sent = useRef(null)
  const previousIsland = useRef(null)

  const { towns, on, households, years, seed } = state
  const town = towns[on]
  const two = towns.length > 1
  const size = Number.isInteger(households) ? Math.min(households, householdCap(towns.length)) : 0
  const validSize = canStartSize(state)
  const same = sameRules(towns)
  const waiting = status === 'connecting'
  const trouble = aside === status ? null : troubleOf(status)
  const busy = waiting || Boolean(trouble) || status === 'running'
  const invalid = draft !== null && !validSeed(draft)
  const names = two ? 'both towns' : town.name.trim() || 'your town'
  const values = [Number.isInteger(households) ? count(households) : 'Check', SHORT[town.idea], years, invalid ? 'Check' : seed]

  if (aside !== null && aside !== status) setAside(null)

  const leave = then => {
    if (done.current) return
    done.current = then
    setLeaving(true)
  }
  useEffect(() => {
    if (!leaving) return undefined
    const timer = setTimeout(() => done.current?.(), still() ? 0 : LEAVE_MS)
    return () => clearTimeout(timer)
  }, [leaving])

  const finish = useRef(null)
  useEffect(() => { finish.current = () => leave(() => (onDone ?? onClose)?.()) })
  useEffect(() => { if (status === 'running') finish.current() }, [status])

  // Put focus back after the island beneath us is no longer inert.
  useLayoutEffect(() => {
    const dialog = root.current
    opener.current ??= document.activeElement
    const before = opener.current
    dialog.focus({ preventScroll: true })
    return () => queueMicrotask(() => {
      if (!dialog.isConnected) before?.focus?.({ preventScroll: true })
    })
  }, [])

  useLayoutEffect(() => {
    const dialog = root.current
    if (board) doneRef.current.focus({ preventScroll: true })
    else if (opened && dialog.querySelector('.st-board').contains(document.activeElement)) {
      policyOpener.current?.focus({ preventScroll: true })
    } else if (!dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true })
  }, [board, opened, busy, trouble, two])

  // Keep the island that survives a comparison under the eye as it moves
  // between the centre of the sea and its half of the map.
  const compare = action => {
    if (!validSize || state.soloSize || households > householdCap(2)) setPane('Households')
    const keep = action.index === 0 ? 1 : 0
    previousIsland.current = root.current.querySelectorAll('.st-isle')[keep].getBoundingClientRect()
    dispatch(action)
  }
  useLayoutEffect(() => {
    const from = previousIsland.current
    previousIsland.current = null
    if (!from?.width || still()) return
    const island = root.current.querySelector('.st-isle')
    const to = island.getBoundingClientRect()
    if (!to.width) return
    const x = from.left - to.left + (from.width - to.width) / 2
    const y = from.top - to.top + (from.height - to.height) / 2
    island.animate([
      { transform: `translate(${x}px, ${y}px) scale(${from.width / to.width})` },
      { transform: 'none' },
    ], { duration: 340, easing: 'cubic-bezier(.23, 1, .32, 1)' })
  }, [two])

  const back = () => {
    if (board) setBoard(false)
    else if (waiting) onCancel?.()
    else leave(() => onClose?.())
  }
  const onKeyDown = event => {
    // The island beneath also listens for Space and Escape on the window.
    if (event.key === ' ' || event.key === 'Escape') event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if ((event.key === 'Escape' || event.key === 'Enter') && event.target.matches('.st-name input, .st-seed input, .st-size input')) {
      event.preventDefault()
      root.current.focus({ preventScroll: true })
    } else if (event.key === 'Escape') {
      back()
    } else if (event.key === 'Tab') {
      const inside = [...root.current.querySelectorAll('button, input, a[href]')].filter(node =>
        !node.disabled && node.tabIndex >= 0 && !node.closest('[inert]') && node.getClientRects().length &&
        getComputedStyle(node).visibility === 'visible' && (node.type !== 'radio' || node.checked))
      const first = inside[0], last = inside.at(-1)
      const at = document.activeElement
      if (event.shiftKey ? at === first || at === root.current : at === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      }
    }
  }

  const openPolicy = (event, index = on) => {
    policyOpener.current = event.currentTarget
    if (index !== on) dispatch({ type: 'select', index })
    setOpened(true)
    setBoard(true)
  }
  const start = () => {
    if (!validSize) return
    if (invalid) {
      setPane('Seed')
      requestAnimationFrame(() => seedRef.current?.focus())
      return
    }
    setAside(null)
    if (!trouble || !sent.current) sent.current = planOf(state, random)
    onStart?.(sent.current)
  }
  const change = () => {
    setAside(status)
    if (status === 'full') setPane('Households')
    onCancel?.()
  }
  const editSeed = value => {
    setDraft(value)
    if (validSeed(value)) dispatch({ type: 'seed', value })
  }
  const reroll = () => {
    const next = rollSeed(random)
    setDraft(null)
    dispatch({ type: 'seed', value: next === seed ? next + 1 : next })
  }

  return (
    <div className={`start-town${two ? ' two' : ''}${board ? ' board' : ''}${busy ? ' busy' : ''}${trouble ? ' off' : ''}${leaving ? ' leaving' : ''}`}
      role="dialog" aria-modal="true" aria-label="Start a town" tabIndex={-1} ref={root} onKeyDown={onKeyDown}>
      <div className="st-sea" />
      <header className="st-top" inert={board || leaving}>
        <button type="button" className="st-back" aria-label={waiting ? 'Stop' : 'Back'} onClick={back}>
          <ChevronLeft size={26} aria-hidden="true" />
        </button>
        <h1>{two ? 'Start two towns' : 'Start a town'}</h1>
        {!two && !busy && (
          <button type="button" className="st-add" aria-label="Add a second town to compare" onClick={() => compare({ type: 'add' })}>
            <Plus size={19} aria-hidden="true" />Compare
          </button>
        )}
        {two && <p className={same ? 'same' : ''}>{same ? 'Both towns have the same rules.' : 'Same households, different rules'}</p>}
      </header>

      <div className="st-stage" inert={board || leaving || busy}>
        {towns.map((each, i) => {
          const tag = tagOf(each)
          const rule = ruleOf(each)
          return (
            <section key={i} className={`st-town t${i}${i === on ? ' on' : ''}`} aria-label={each.name}>
              <TownName town={each} index={i} dispatch={dispatch} disabled={busy} others={towns.filter((_, j) => j !== i).map(other => other.name)} />
              <label className="st-rule" key={rule} title={rule} htmlFor={two ? `st-map-${i}` : undefined}>{each.idea === 'own' ? rule : tag || rule}</label>
              <div className="st-view">
                <Island households={size} idea={each.idea} />
                {two && <button type="button" id={`st-map-${i}`} className="st-hit" aria-pressed={i === on}
                  aria-label={`Set the rules of ${each.name}`} onClick={() => dispatch({ type: 'select', index: i })} />}
              </div>
              {two && (
                <div className="st-actions">
                  <button type="button" className="st-edit" aria-haspopup="dialog" aria-label={`Edit policy for ${each.name}`}
                    onClick={event => openPolicy(event, i)}><Pencil size={16} aria-hidden="true" />Edit policy</button>
                  <button type="button" className="st-drop" onClick={() => compare({ type: 'remove', index: i })}
                    aria-label={`Remove ${each.name}`}><X size={18} aria-hidden="true" /></button>
                </div>
              )}
            </section>
          )
        })}
      </div>

      <div className="st-dock" inert={board || leaving}>
        {busy ? (
          <News trouble={trouble} two={two} names={names} households={households} change={change} retry={start} onCancel={onCancel} />
        ) : (
          <>
            <Policy town={town} households={size} edit={openPolicy} />
            <div className="st-ask">
              {PANES.map((label, i) => (
                <button key={label} type="button" aria-label={label} aria-description={String(values[i])}
                  aria-invalid={label === 'Households' && !validSize} aria-pressed={label === pane} onClick={() => setPane(label)}>
                  {label}<b className={label === 'Seed' && String(seed).length > 7 ? 'long' : ''}>{values[i]}</b>
                </button>
              ))}
            </div>
            <div className="st-panes">
              <Households state={state} size={size} pane={pane} dispatch={dispatch} />
              <section className={`st-pane${pane === 'Rules' ? ' on' : ''}`} aria-label={`Rules of ${town.name}`}>
                <h2>{two ? <>Quick rules for <em>{town.name}</em></> : 'Quick rules'}</h2>
                <Choices kind="ideas" options={QUICK} value={town.idea} choose={id => dispatch({ type: 'idea', id })}>
                  {id => <><IdeaPic id={id} size={42} /><span>{ideaOf(id).label}</span></>}
                </Choices>
              </section>
              <section className={`st-pane${pane === 'Years' ? ' on' : ''}`} aria-label="How long">
                <h2>How long</h2>
                <Choices kind="years" options={YEARS} value={years} choose={value => dispatch({ type: 'years', value })}>
                  {(n, i) => <><Tree age={i} /><b>{n}</b>{' '}<span>{n === 1 ? 'year' : 'years'}</span></>}
                </Choices>
              </section>
              <section className={`st-pane st-seed${pane === 'Seed' ? ' on' : ''}`} aria-label="Starting seed">
                <label>
                  {two ? 'Shared seed' : 'Seed'}
                  <input ref={seedRef} type="text" inputMode="numeric" autoComplete="off" enterKeyHint="done"
                    value={draft ?? seed} aria-invalid={invalid} aria-describedby="st-seed-note"
                    onFocus={event => event.target.select()}
                    onChange={event => editSeed(event.target.value)}
                    onBlur={() => { if (!invalid) setDraft(null) }} />
                </label>
                <button type="button" className="st-again" aria-label="Another seed" onClick={reroll}>
                  <Dices size={24} aria-hidden="true" />
                </button>
                <p id="st-seed-note">{invalid ? `Enter a whole number from 0 to ${count(MAX_SEED)}.` : 'Use the same seed and size to start with the same households.'}</p>
              </section>
            </div>
            <button type="button" className="st-go" disabled={!validSize} onClick={start}>
              {!validSize && pane !== 'Households' ? 'Choose a valid household count' : invalid && validSize ? 'Check seed' : `Start ${names}`}
            </button>
            <a className="st-gov-link" href="?view=next&governments">Compare governments, including AI ?</a>
          </>
        )}
      </div>

      <div className="st-shade" onClick={() => setBoard(false)} />
      <div className="st-board" role="dialog" aria-label={`Rules of ${town.name}`} inert={!board} aria-hidden={!board}>
        <div className="st-bhead">
          <Hall size={44} />
          <h2>{town.name}<small>{tagOf(town) || 'Change what you like'}</small></h2>
          <button type="button" className="st-go" ref={doneRef} onClick={() => setBoard(false)}>Done</button>
        </div>
        {opened && <RuleBoard rules={DEFAULT_POLICY} draft={town.policy} people={size} onChange={patch => dispatch({ type: 'policy', patch })} />}
      </div>
    </div>
  )
}

// Boats bringing people over while the town is made.
function Crossing() {
  return (
    <div className="st-cross" aria-hidden="true">
      {[0, 1, 2].map(i => (
        <svg key={i} viewBox="0 0 60 40" width="60" height="40">
          <path d="M29 4v22" stroke="#e8dcc0" strokeWidth="2.4" />
          <path d="M31 5c11 4 16 11 17 19H31z" fill="#fff6e4" /><path d="M27 9c-7 4-11 9-12 15h12z" fill={['#e8644f', '#58b57c', '#f7c440'][i]} />
          <path d="M8 26h44c-3 7-8 10-14 10H20c-6 0-10-4-12-10z" fill="#a9693a" /><path d="M8 26h44l-1 3H9z" fill="#d99a58" />
        </svg>
      ))}
    </div>
  )
}
