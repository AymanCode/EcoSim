import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  GROUPS, changesBetween, isWatched, levelOf, patchFor, patchWho, ruleChanges, ruleHelp, stepOf, valueOf, whoOf, whoOptions,
} from './levers.js'
import { Pic } from './pics.jsx'
import './rules.css'

const NOTHING = []
const TOOK_MS = 1700

// "$2.50 a week" as the amount and its unit, so the amount can be the large part.
function Value({ text, off }) {
  const cut = /^[$\d]/.test(text) ? text.search(/ /) : -1
  return (
    <span className={`ru-value${off ? ' ru-off' : ''}`}>
      {cut < 0 ? <b className={/^[$\d]/.test(text) ? '' : 'ru-word'}>{text}</b> : <><b>{text.slice(0, cut)}</b>{text.slice(cut)}</>}
    </span>
  )
}

// A row of steps that fills up to a handle. A real range input lies over it, so touch, mouse and keys all work.
function Scale({ rule, rules, draft, text, locked, onStep }) {
  const slots = rule.steps.length, last = slots - 1
  // A watched rule sits just off nothing, so that nothing can still be chosen.
  const spot = policy => (isWatched(rule, policy) ? 0.5 : stepOf(rule, policy))
  const at = spot(draft), was = spot(rules), moved = Math.abs(at - was) > 1e-9
  const left = step => ({ left: `${((step + 0.5) / slots) * 100}%` })
  const go = step => {
    const to = Math.max(0, Math.min(last, step))
    if (to !== at) onStep(to)
  }
  const onKeyDown = event => {
    const to = {
      ArrowRight: Math.floor(at) + 1, ArrowUp: Math.floor(at) + 1, PageUp: Math.floor(at) + 1,
      ArrowLeft: Math.ceil(at) - 1, ArrowDown: Math.ceil(at) - 1, PageDown: Math.ceil(at) - 1,
      Home: 0, End: last,
    }[event.key]
    if (to === undefined) return
    event.preventDefault()
    if (!locked) go(to)
  }
  // Some phones only move a range from its handle. A tap on any step should do.
  const onClick = event => {
    const { left: edge, width } = event.currentTarget.getBoundingClientRect()
    if (event.detail && width && !locked) go(Math.floor(((event.clientX - edge) / width) * slots))
  }
  return (
    <span className="ru-scale" style={{ '--slots': slots }}>
      <input
        type="range" className="ru-range" min="0" max={last} step="any" value={at} disabled={locked}
        aria-label={rule.name} aria-valuetext={text}
        onChange={event => go(Math.round(Number(event.target.value)))} onKeyDown={onKeyDown} onClick={onClick}
      />
      <span className="ru-steps" aria-hidden="true">
        {rule.steps.map((step, i) => {
          const fill = value => Math.max(0, Math.min(1, value - i + 0.5))
          return (
            <i key={step} className={rule.zero && i === 0 ? 'ru-none' : undefined}>
              <s className="ru-had" style={{ transform: `scaleX(${fill(was)})` }} />
              <s style={{ transform: `scaleX(${fill(at)})` }} />
            </i>
          )
        })}
      </span>
      <span className={`ru-was${moved ? ' ru-on' : ''}`} style={left(was)} aria-hidden="true" />
      <span className="ru-grip" style={left(at)} aria-hidden="true" />
    </span>
  )
}

function Switch({ rule, rules, draft, locked, onStep }) {
  const name = useId(), at = stepOf(rule, draft), was = stepOf(rule, rules)
  return (
    <span className="ru-switch" data-on={at || undefined} role="radiogroup" aria-label={rule.name}>
      <i aria-hidden="true" />
      {['Off', 'On'].map((word, i) => (
        <label key={word} className={at === i ? 'ru-chosen' : was === i ? 'ru-old' : undefined}>
          <input type="radio" name={name} checked={at === i} disabled={locked} onChange={() => onStep(i)} />
          <span>{word}</span>
        </label>
      ))}
    </span>
  )
}

// Which shops the rule is for. There only while the rule is on. Once open, the whole rule is brought into view.
function Who({ rule, rules, draft, active, locked, onWho }) {
  const name = useId(), who = whoOf(rule, draft), was = whoOf(rule, rules), open = who !== null
  const choices = whoOptions(rule, draft)
  const onTransitionEnd = event => {
    if (open && active && event.propertyName === 'grid-template-rows') {
      event.currentTarget.parentNode.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    }
  }
  return (
    <div className={`ru-fold${open ? ' ru-open' : ''}`} inert={!open} onTransitionEnd={onTransitionEnd}>
      <div className="ru-who" role="radiogroup" aria-label={`${rule.name}: which shops`} aria-hidden={!open || undefined}>
        {choices.map(({ id, kind, name: word }) => (
          <label key={id} className={who === id ? 'ru-chosen' : was === id && open ? 'ru-old' : undefined}>
            <input type="radio" name={name} checked={who === id} disabled={locked || !open} onChange={() => onWho(id)} />
            <Pic kind={kind} size={26} />
            <span>{word}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

function Rule({ rule, rules, draft, people, active, took, note, locked, onChange, onActive }) {
  // The words stay while the line folds away.
  const [said, setSaid] = useState(note)
  if (note && note !== said) setSaid(note)
  const text = valueOf(rule, draft, people), off = rule.zero && stepOf(rule, draft) === 0
  // The drawing hops each time the value moves, whoever moved it.
  const [seen, setSeen] = useState(text)
  const [hops, setHops] = useState(0)
  if (seen !== text) {
    setSeen(text)
    setHops(hops + 1)
  }
  // Turned back on, a rule goes to the shops it was for. Put back where it was, it is not a change at all.
  const send = patch => {
    const next = { ...draft, ...patch }
    const back = Math.abs(stepOf(rule, next) - stepOf(rule, rules)) < 1e-9 && whoOf(rule, next) === whoOf(rule, rules) && valueOf(rule, next) === valueOf(rule, rules)
    onActive(rule.id)
    onChange(back ? Object.fromEntries(rule.levers.map(lever => [lever, rules[lever] ?? patch[lever]])) : patch)
  }
  const onStep = step => {
    const known = rule.who && stepOf(rule, draft) === 0 && stepOf(rule, rules) > 0 ? rules : draft
    send(patchFor(rule, step, known))
  }
  const shared = { rule, rules, draft, locked }
  const hop = took ? 'ru-took' : hops ? `ru-hop${hops % 2}` : ''
  return (
    <div
      className={`ru-rule${active ? ' ru-active' : ''}`} data-rule={rule.id}
      onFocus={() => onActive(rule.id)} onPointerDown={() => onActive(rule.id)}
    >
      <span className={`ru-pic ${hop}`}><Pic kind={rule.kind} size={46} level={levelOf(rule, draft)} /></span>
      <span className="ru-name">{rule.name}</span>
      <Value text={text} off={off} />
      {rule.toggle ? <Switch {...shared} onStep={onStep} /> : <Scale {...shared} text={text} onStep={onStep} />}
      <p className={`ru-fold ru-note${note ? ' ru-open' : ''}`}><span key={said}>{said}</span></p>
      {rule.who && <Who {...shared} active={active} onWho={who => send(patchWho(rule, who, draft))} />}
    </div>
  )
}

// The editor alone. `rules` are in force, `draft` is what is shown, `onChange` gets the levers to change.
// `people` is how many live in the town, for the one amount that depends on it.
export function RuleBoard({ rules, draft, onChange, people, locked = false, took = NOTHING, noteOf }) {
  const [tab, setTab] = useState(0)
  const [active, setActive] = useState(null)
  const id = useId(), tabs = useRef([])
  const moved = ruleChanges(rules, draft)
  const group = GROUPS[tab], touched = group.rules.find(rule => rule.id === active)
  const help = touched ? ruleHelp(touched, draft) : group.help
  const onTabKey = event => {
    const to = { ArrowRight: tab + 1, ArrowLeft: tab - 1, Home: 0, End: GROUPS.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    const next = (to + GROUPS.length) % GROUPS.length
    setTab(next)
    tabs.current[next]?.focus()
  }
  return (
    <div className="ru-board">
      <div className="ru-tabs" role="tablist" aria-label="Kinds of rules" onKeyDown={onTabKey}>
        {GROUPS.map((g, i) => {
          const changed = moved.some(change => change.group === g.id)
          return (
            <button
              key={g.id} ref={node => { tabs.current[i] = node }} type="button" role="tab" id={`${id}t${i}`}
              aria-selected={i === tab} aria-controls={`${id}p${i}`} tabIndex={i === tab ? 0 : -1} onClick={() => setTab(i)}
            >
              <span>{g.name}<i className={changed ? 'ru-on' : undefined} aria-hidden="true" /></span>
              {changed && <span className="ru-sr">, changed</span>}
            </button>
          )
        })}
        <i className="ru-line" style={{ transform: `translateX(${tab * 100}%)` }} aria-hidden="true" />
      </div>
      <p className="ru-help" aria-live="polite"><span key={help}>{help}</span></p>
      <div className="ru-panes">
        {GROUPS.map((g, i) => (
          <div
            key={g.id} className="ru-pane" role="tabpanel" id={`${id}p${i}`} aria-labelledby={`${id}t${i}`}
            data-side={Math.sign(i - tab)} inert={i !== tab} aria-hidden={i !== tab || undefined}
          >
            {g.rules.map(rule => (
              <Rule
                key={rule.id} rule={rule} rules={rules} draft={draft} people={people} locked={locked}
                active={rule.id === active} took={took.includes(rule.id)} note={noteOf?.(rule)} onChange={onChange} onActive={setActive}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

const Undo = () => (
  <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 4 4 8l4 4M4.5 8H13a5 5 0 0 1 0 10H8" />
  </svg>
)

// The shops a rule newly goes to.
const Shops = ({ at }) => at && <><Pic kind={at.kind} size={22} /><span className="ru-sr"> {at.name}</span></>

// What is about to change: one change with its new value, more of them as their drawings.
const SHOWN = 4
function Changes({ list }) {
  const [only] = list, more = list.length - SHOWN
  return (
    <p className="ru-changes">
      <span className="ru-sr">{list.map(({ name, to }) => `${name}: ${to}`).join(', ')}</span>
      {list.length === 1
        ? <span aria-hidden="true"><Pic kind={only.kind} size={32} /><b>{only.to.replace(/ (a (week|year|space)|off)$/, '')}</b></span>
        : <span aria-hidden="true">{list.slice(0, SHOWN).map(({ id, kind }) => <Pic key={id} kind={kind} size={28} />)}{more > 0 && <b>+{more}</b>}</span>}
    </p>
  )
}

const YEAR_SAYS = {
  year: 'This year is already worked out. The change can start next year.',
  last: 'This town has reached its last week, so its rules can no longer change.',
}

// Rules for a town that is running: the board, a draft, and the way to start it.
// `pending` is { changes, error, later }: on its way, refused with `error`, or with `later` a draft again, because the
// year ended first. `next` is 'year' when the change needs another year and 'last' when there can be none.
// `notes` says for a lever that was changed since when that holds.
export default function Rules({ town, rules, pending, notes = {}, next = null, onApply, onDraft, onUndo }) {
  const [mine, setMine] = useState(() => pending?.changes ?? {})
  const [sent, setSent] = useState(() => pending?.changes ?? null)
  const [heard, setHeard] = useState(() => JSON.stringify(pending ?? null))
  const [quiet, setQuiet] = useState(false)
  const [took, setTook] = useState(NOTHING)
  const [kept, setKept] = useState(NOTHING)
  const box = useRef(null), foot = useRef(null), pressed = useRef(null)

  // The server's answer, read by content: the same answer may come as a new object every week.
  const news = JSON.stringify(pending ?? null)
  if (news !== heard) {
    setHeard(news)
    setQuiet(false)
    if (pending) {
      setMine({ ...mine, ...pending.changes })
      setSent(pending.changes)
    }
  }
  const waiting = Boolean(pending) && !pending.error && !pending.later
  const over = waiting ? null : next
  const refused = Boolean(pending?.error) && !quiet && !over

  const landed = sent && !pending && !Object.keys(changesBetween(rules, { ...rules, ...sent })).length
  if (landed) {
    // The rules as they were are gone by now, so the rules a change belongs to are found by its levers.
    setTook(GROUPS.flatMap(g => g.rules).filter(rule => rule.levers.some(lever => lever in sent)).map(rule => rule.id))
    setSent(null)
    setMine({})
  }

  useEffect(() => {
    if (!took.length) return undefined
    const timer = setTimeout(() => setTook(NOTHING), TOOK_MS)
    return () => clearTimeout(timer)
  }, [took])

  // A rule that stands as it does in force is no longer mine: from then on it follows the rules.
  const apart = changesBetween(rules, mine)
  const rest = Object.fromEntries(GROUPS.flatMap(g => g.rules).filter(rule => rule.levers.some(lever => lever in apart))
    .flatMap(rule => rule.levers.filter(lever => lever in mine).map(lever => [lever, mine[lever]])))
  if (Object.keys(rest).length !== Object.keys(mine).length) setMine(rest)

  // Once only another year can take it, a choice is kept outside the panel, so closing the panel does not lose it.
  const picked = JSON.stringify(rest), keep = over === 'year' || Boolean(pending?.later)
  useEffect(() => {
    if (keep) onDraft?.(JSON.parse(picked))
  }, [picked, keep, onDraft])

  const draft = { ...rules, ...rest }
  const list = ruleChanges(rules, draft, town?.n)
  const open = list.length > 0
  // The footer keeps its words while it slides away.
  if (open && JSON.stringify(list) !== JSON.stringify(kept)) setKept(list)

  // The sentence keeps its words while it folds away, and the footer its button.
  const [told, setTold] = useState(null)
  if (open && over && told !== over) setTold(over)
  const [last, setLast] = useState({ waiting, over, refused })
  const face = open ? { waiting, over, refused } : last
  if (open && (last.waiting !== waiting || last.over !== over || last.refused !== refused)) setLast(face)

  // The rule being changed stays in view when the footer comes up over the board.
  useLayoutEffect(() => {
    if (!open) return
    box.current?.querySelector('.ru-active')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [open])
  // The button in focus goes away, so focus moves to what took its place, and back to the rule at the end.
  useLayoutEffect(() => {
    const active = document.activeElement, there = foot.current
    if (!there || !(there.contains(active) || (active === document.body && pressed.current))) return
    // The rule that was changed, unless the player went on to another kind of rules.
    if (!open) {
      const rule = box.current.querySelector(`.ru-pane:not([inert]) [data-rule="${kept[0]?.id}"] :is(input[type=range], input:checked)`)
      ;(rule ?? box.current.querySelector('[role=tab][aria-selected=true]'))?.focus({ preventScroll: true })
    }
    else if (!there.contains(active)) (there.querySelector('.ru-start') ?? there).focus({ preventScroll: true })
  }, [waiting, over, open, kept])

  const noteOf = rule => waiting && rule.levers.some(lever => lever in pending.changes)
    ? 'Starts soon'
    : rule.levers.map(lever => notes[lever]).find(Boolean)

  const change = patch => {
    setQuiet(true)
    setSent(null)
    setMine({ ...mine, ...patch })
  }
  const start = () => {
    const changes = changesBetween(rules, draft)
    setSent(changes)
    onApply(changes)
  }
  const undo = () => {
    setQuiet(true)
    setSent(null)
    setMine({})
    onUndo?.()
    box.current?.querySelector('.ru-active input:not(:disabled)')?.focus({ preventScroll: true })
  }
  return (
    <section className={`ru-panel${open ? ' ru-drafting' : ''}`} ref={box} aria-label={town?.name ? `Rules of ${town.name}` : 'Rules'}>
      <RuleBoard rules={rules} draft={draft} people={town?.n} onChange={change} locked={waiting} took={took} noteOf={noteOf} />
      <div className="ru-foot" ref={foot} tabIndex={-1} inert={!open} aria-hidden={!open || undefined}
        onFocus={() => { pressed.current = true }} onBlur={event => { if (event.relatedTarget) pressed.current = false }}
      >
        <p className={`ru-refused${refused ? ' ru-on' : ''}`} role="alert">{refused ? 'The town hall could not make this change.' : ''}</p>
        <p className={`ru-said${open && over ? ' ru-on' : ''}`} aria-live="polite"><span>{YEAR_SAYS[told]}</span></p>
        <div className="ru-do">
          <Changes list={open ? list : kept} />
          {face.waiting ? (
            <p className="ru-wait" role="status">
              <b>Starts soon</b>
              <span aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6].map(day => <i key={day} style={{ animationDelay: `${day * 0.18}s` }} />)}</span>
            </p>
          ) : (
            <>
              <button type="button" className="ru-undo" aria-label="Undo" onClick={undo}><Undo /></button>
              {/* Each its own button: a press that began on one must not end on the other. */}
              {face.over === 'year' && <button key="year" type="button" className="ru-start" onClick={start}>Add a year and apply</button>}
              {!face.over && <button key="now" type="button" className="ru-start" onClick={start}>{face.refused ? 'Try again' : 'Start this rule'}</button>}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
