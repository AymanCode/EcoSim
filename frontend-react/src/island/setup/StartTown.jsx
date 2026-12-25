// Start a town: your island in the middle of the sea, and under it what makes it different, how many
// people live there and how long it runs. Every choice changes the island.
//
//   onStart(plan)  the plan of src/next/live/plan.js, with a name and a rule for each town
//   onClose()      after the screen has left
//   status         null while choosing, then what the run says: 'connecting', 'running', 'unreachable', 'full',
//                  'lost', 'failed' (the words of live/experiment.js work too)
//   onCancel()     the wait was stopped, or a problem was put aside to change the town
//   onDone()       after the screen has left because the run is 'running'; without it onClose is called
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { DEFAULT_POLICY } from '../../next/catalog.js'
import { artFor } from './art.js'
import { Hall, IdeaPic, Tree } from './drawings.jsx'
import { RuleBoard } from './Rules.jsx'
import { IDEAS, NAME_MAX, YEARS, ideaOf, initSetup, pickName, planOf, ruleOf, sameRules, setupReducer, sizesFor, tagOf, troubleOf } from './town.js'
import './start.css'

const LEAVE_MS = 300
const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const count = n => n.toLocaleString('en-US')
const PANES = [['rules', 'Rules', 'Its rules'], ['people', 'People', 'How many people'], ['years', 'Years', 'How long']]

const Icon = ({ d, size = 24 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
)
const BACK = 'M15 4l-8 8 8 8'
const CLOSE = 'M5 5l14 14M19 5L5 19'
const AGAIN = 'M20 11a8 8 0 1 0-2.3 6.200M20 4v7h-7'

// The island at every size on top of each other, so a bigger place grows out of the smaller one.
function Island({ sizes, households, children }) {
  const at = Math.max(0, sizes.findIndex(size => size.n === households))
  const [ready, setReady] = useState([])
  const loaded = n => setReady(list => (list.includes(n) ? list : [...list, n]))
  // The one on screen loads first; the rest follow, so the next size is there when it is picked.
  const first = ready.length > 0
  const shown = ready.includes(households) ? households : ready.at(-1)
  return (
    <div className={`st-isle s${at}${first ? ' in' : ''}`}>
      {sizes.map(({ n }) => ((first || n === households) && (
        <img key={n} src={artFor(n)} alt="" draggable="false" className={n === shown ? 'on' : ''} ref={img => { if (img?.complete && img.naturalWidth) loaded(n) }} onLoad={() => loaded(n)} />
      )))}
      {children}
    </div>
  )
}

function TownName({ town, index, dispatch, others, disabled }) {
  return (
    <div className="st-name">
      <span className="st-grow" data-text={town.name || ' '}>
        <input
          value={town.name} maxLength={NAME_MAX} size={1} aria-label={`Name of town ${index + 1}`} spellCheck="false" autoComplete="off" enterKeyHint="done" disabled={disabled}
          onFocus={() => dispatch({ type: 'select', index })}
          onChange={event => dispatch({ type: 'name', index, name: event.target.value })}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
          onBlur={() => { if (!town.name.trim()) dispatch({ type: 'name', index, name: pickName(others) }) }}
        />
      </span>
      <button type="button" className="st-again" aria-label="Another name" disabled={disabled} onClick={() => dispatch({ type: 'name', index, name: pickName([town.name, ...others]) })}><Icon d={AGAIN} size={18} /></button>
    </div>
  )
}

export default function StartTown({ onStart, onClose, onCancel, onDone, status = null, random }) {
  const [state, dispatch] = useReducer(setupReducer, random, initSetup)
  const [pane, setPane] = useState('rules')
  const [board, setBoard] = useState(false)
  // The rules are drawn the first time they are opened, and kept so they can slide away.
  const [opened, setOpened] = useState(false)
  const [leaving, setLeaving] = useState(false)
  // A problem that was read and put aside, until the run says something new.
  const [aside, setAside] = useState(null)
  const root = useRef(null)
  const done = useRef(null)
  const ownRef = useRef(null)
  const doneRef = useRef(null)

  const { towns, on, households, years } = state
  const town = towns[on]
  const two = towns.length > 1
  const sizes = sizesFor(towns.length)
  const same = sameRules(towns)
  const waiting = status === 'connecting'
  const trouble = aside === status ? null : troubleOf(status)
  const busy = waiting || Boolean(trouble) || status === 'running'

  if (aside !== null && aside !== status) setAside(null)

  const leave = then => {
    if (done.current) return
    done.current = then
    setBoard(false)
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

  // Keyboard focus comes in with the screen and goes back to where it was.
  useLayoutEffect(() => {
    const before = document.activeElement
    root.current?.focus({ preventScroll: true })
    return () => before?.focus?.({ preventScroll: true })
  }, [])

  useEffect(() => { if (board) doneRef.current?.focus({ preventScroll: true }) }, [board])

  const closeBoard = () => {
    setBoard(false)
    ownRef.current?.focus({ preventScroll: true })
  }
  const back = () => {
    if (board) closeBoard()
    else if (waiting) onCancel?.()
    else leave(() => onClose?.())
  }
  const onKeyDown = event => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      // In the name, Escape only leaves the name.
      if (event.target.matches('.st-name input')) event.target.blur()
      else back()
    } else if (event.key === 'Tab') {
      const inside = [...root.current.querySelectorAll('button, input')].filter(node => !node.disabled && !node.closest('[inert]') && node.getClientRects().length)
      const [first, last] = [inside[0], inside.at(-1)]
      const at = document.activeElement
      if (event.shiftKey ? at === first || at === root.current : at === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      }
    }
  }

  const chooseIdea = id => {
    dispatch({ type: 'idea', id })
    if (id === 'own') {
      setOpened(true)
      setBoard(true)
    }
  }
  const start = () => {
    setBoard(false)
    setAside(null)
    onStart?.(planOf(state, random))
  }
  const change = () => {
    setAside(status)
    if (status === 'full') setPane('people')
    onCancel?.()
  }

  const names = two ? 'both towns' : town.name.trim() || 'your town'
  const ideaAt = IDEAS.findIndex(idea => idea.id === town.idea)
  const sizeAt = sizes.findIndex(size => size.n === households)
  const paneAt = PANES.findIndex(([id]) => id === pane)

  return (
    <div className={`start-town${two ? ' two' : ''}${board ? ' board' : ''}${busy ? ' busy' : ''}${trouble ? ' off' : ''}${leaving ? ' leaving' : ''}`} role="dialog" aria-modal="true" aria-label="Start a town" tabIndex={-1} ref={root} onKeyDown={onKeyDown}>
      <div className="st-sea" onClick={board ? closeBoard : undefined} />
      <header className="st-top">
        <button type="button" className="st-back" aria-label={waiting ? 'Stop' : 'Back'} onClick={back}><Icon d={BACK} /></button>
        <h1>{two ? 'Start two towns' : 'Start a town'}<small>{two ? 'Same people, different rules' : 'Give it rules and see what happens'}</small></h1>
      </header>

      <div className="st-stage" inert={board}>
        {towns.map((each, i) => {
          const tag = tagOf(each)
          return (
            <section key={i} className={`st-town t${i}${i === on ? ' on' : ''}`} aria-label={each.name}>
              <div className="st-words">
                <TownName town={each} index={i} dispatch={dispatch} disabled={busy} others={towns.filter((_, j) => j !== i).map(other => other.name)} />
                <p key={ruleOf(each)}>{ruleOf(each)}</p>
              </div>
              <Island sizes={sizes} households={households}>
                {tag && (
                  <span className="st-tag" key={each.idea + tag}>
                    <IdeaPic id={each.idea} size={24} />{!two && <span>{tag}</span>}
                  </span>
                )}
              </Island>
              {two && <button type="button" className="st-hit" aria-pressed={i === on} aria-label={`Set the rules of ${each.name}`} disabled={busy} onClick={() => dispatch({ type: 'select', index: i })} />}
              {two && !busy && <button type="button" className="st-drop" onClick={() => dispatch({ type: 'remove', index: i })} aria-label={`Remove ${each.name}`}><Icon d={CLOSE} size={18} /></button>}
            </section>
          )
        })}
        {!two && !busy && (
          <button type="button" className="st-add" onClick={() => dispatch({ type: 'add' })}>
            <img src={artFor(100)} alt="" draggable="false" />
            <span><b>+</b> Add a second town<br />to compare</span>
          </button>
        )}
      </div>

      <div className="st-dock" inert={board}>
        {busy ? (
          <div className="st-news" role={trouble ? 'alert' : 'status'} key={trouble ? trouble.title : 'wait'}>
            {trouble ? (
              <>
                <h2>{trouble.title}</h2>
                <p>{trouble.fix}</p>
                <div className="st-pair">
                  <button type="button" className="st-second" onClick={change}>{two ? 'Change the towns' : 'Change the town'}</button>
                  <button type="button" className="st-go" onClick={start}>Try again</button>
                </div>
              </>
            ) : (
              <>
                <Crossing />
                <h2>Getting {names} ready</h2>
                <p>{count(households)} people{two ? ' each' : ''} are moving in.</p>
                {onCancel && <button type="button" className="st-second" onClick={onCancel}>Stop</button>}
              </>
            )}
          </div>
        ) : (
          <>
            <div className="st-ask" style={{ '--at': paneAt }}>
              <i />
              {PANES.map(([id, label]) => <button key={id} type="button" aria-pressed={id === pane} onClick={() => setPane(id)}>{label}</button>)}
            </div>
            <div className="st-panes">
              <section className={`st-pane${pane === 'rules' ? ' on' : ''}`} aria-label={two ? `Rules of ${town.name}` : 'Its rules'}>
                <h2>{two ? `Rules of ${town.name}` : 'Its rules'}</h2>
                <div className="st-ideas" style={{ '--x': ideaAt % 4, '--y': Math.floor(ideaAt / 4) }}>
                  <i />
                  {IDEAS.map(idea => (
                    <button key={idea.id} type="button" ref={idea.id === 'own' ? ownRef : null} aria-pressed={idea.id === town.idea} aria-haspopup={idea.id === 'own' ? 'dialog' : undefined} onClick={() => chooseIdea(idea.id)}>
                      <IdeaPic id={idea.id} size={42} /><span>{idea.label}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section className={`st-pane${pane === 'people' ? ' on' : ''}`} aria-label="How many people">
                <h2>How many people{two && ' in each'}</h2>
                <div className="st-four sizes" style={{ '--x': sizeAt }}>
                  <i />
                  {sizes.map(({ n, word }, i) => (
                    <button key={i} type="button" aria-pressed={n === households} onClick={() => dispatch({ type: 'households', value: n })}>
                      <img src={artFor(n)} alt="" draggable="false" /><b>{count(n)}</b>{' '}<span>{word}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section className={`st-pane${pane === 'years' ? ' on' : ''}`} aria-label="How long">
                <h2>How long</h2>
                <div className="st-four years" style={{ '--x': YEARS.indexOf(years) }}>
                  <i />
                  {YEARS.map((n, i) => (
                    <button key={n} type="button" aria-pressed={n === years} onClick={() => dispatch({ type: 'years', value: n })}>
                      <Tree age={i} /><b>{n}</b>{' '}<span>{n === 1 ? 'year' : 'years'}</span>
                    </button>
                  ))}
                </div>
              </section>
            </div>
            <p className={`st-sum${same ? ' same' : ''}`}>
              {same ? 'Both towns have the same rules.' : <><b>{count(households)}</b> people{two && ' each'}, <b>{years}</b> {years === 1 ? 'year' : 'years'}</>}
            </p>
            <button type="button" className="st-go" onClick={start}>Start {names}</button>
          </>
        )}
      </div>

      <div className="st-board" role="dialog" aria-label={`Rules of ${town.name}`} inert={!board} aria-hidden={!board}>
        <div className="st-bhead">
          <Hall size={44} />
          <h2>{town.name}<small>{ideaOf(town.idea).id === 'own' && ruleOf(town) !== ideaOf('usual').rule ? ruleOf(town) : 'Change what you like'}</small></h2>
          <button type="button" className="st-go" ref={doneRef} onClick={closeBoard}>Done</button>
        </div>
        {opened && <RuleBoard rules={DEFAULT_POLICY} draft={town.policy} onChange={patch => dispatch({ type: 'policy', patch })} />}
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
