import { useEffect, useId, useRef, useState } from 'react'
import { COPY, DEFAULT_POLICY, NO_CHANGES, QUESTIONS, TOWN_COLORS, capitalise, describePolicy, leverName, leverValuePhrase } from '../catalog.js'
import { HOUSEHOLD_STEP, TOWN_LABELS, YEARS, estimatePhrase, estimateSeconds, householdCap, policyChanges, samePolicyValue } from '../live/plan.js'
import { policyProblems, resolveStartingRules, startingRuleProblems } from '../policyRules.js'
import GovernmentEditor from '../government/GovernmentEditor.jsx'
import ReviewEstimate from '../government/ReviewEstimate.jsx'
import { newGovernment, PROVIDERS, validModel, validateProfile } from '../government/profile.js'
import LeverEditor from '../components/LeverEditor.jsx'
import '../next.css'

const THUMB = 16
const along = fraction => `calc(${THUMB / 2}px + (100% - ${THUMB}px) * ${fraction})`
const MAX_SEED = 2147483647

const MODES = ['compare', 'ai', 'play']
const MODE_ICONS = {
  compare: <path d="M4 18h16M6 18V9M12 18V5M18 18v-7" />,
  ai: (
    <>
      <rect x="4" y="7" width="16" height="12" rx="3" />
      <path d="M12 3v4M9 13h.01M15 13h.01" />
    </>
  ),
  play: <path d="M5 12h14M12 5v14" />,
}

// A card's town as a chip: the rules it changes, or "No changes".
function chipText(levers) {
  const phrase = describePolicy(levers)
  return phrase === NO_CHANGES ? COPY.setup.noChanges : capitalise(phrase)
}

// A town tile's sentence about its rules.
function rulesSentence(policy, mode) {
  const changes = policyChanges(policy)
  for (const name of ['food_price_ceiling', 'public_grocer']) if (changes[name] === null) delete changes[name]
  const phrase = describePolicy(changes)
  if (phrase === NO_CHANGES) return mode === 'play' ? COPY.setup.usual : COPY.setup.control
  return COPY.setup.townRules(phrase)
}

function StepHead({ id, number, title, note }) {
  return (
    <div className="nx-stephead">
      <h2 id={id}><b aria-hidden="true">{number}</b>{title}</h2>
      {note && <p>{note}</p>}
    </div>
  )
}

function ModeCard({ uid, mode, pressed, onPick }) {
  const copy = COPY.setup.modes[mode]
  const ids = { title: `${uid}-mode-${mode}`, blurb: `${uid}-mode-${mode}-d` }
  return (
    <button
      type="button"
      className="nx-mode"
      aria-pressed={mode === 'ai' ? undefined : pressed}
      aria-haspopup={mode === 'ai' ? 'dialog' : undefined}
      aria-labelledby={ids.title}
      aria-describedby={ids.blurb}
      onClick={onPick}
    >
      {mode !== 'ai' && <span className="nx-pick" aria-hidden="true" />}
      <span className={`nx-mode-ic is-${mode}`} aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false">{MODE_ICONS[mode]}</svg>
      </span>
      <span className="nx-mode-t" id={ids.title}>{copy.title}</span>
      <span className="nx-mode-d" id={ids.blurb}>{copy.blurb}</span>
    </button>
  )
}

function QuestionCard({ uid, question, pressed, onPick }) {
  const ids = { title: `${uid}-q-${question.id}`, towns: `${uid}-q-${question.id}-towns`, blurb: `${uid}-q-${question.id}-d` }
  const towns = question.towns.map((levers, i) => ({ label: TOWN_LABELS[i], color: TOWN_COLORS[i], text: chipText(levers) }))
  return (
    <button
      type="button"
      className="nx-q"
      aria-pressed={pressed}
      aria-labelledby={ids.title}
      aria-describedby={`${ids.towns} ${ids.blurb}`}
      onClick={onPick}
    >
      <span className="nx-q-t" id={ids.title}>{question.title}</span>
      <span className="nx-arms" aria-hidden="true">
        {towns.map(town => (
          <span key={town.label}><i style={{ background: town.color }} />{town.text}</span>
        ))}
      </span>
      <span className="nx-sr" id={ids.towns}>{COPY.setup.cardTowns(towns)}</span>
      <span className="nx-q-d" id={ids.blurb}>{question.blurb}</span>
    </button>
  )
}

// The seed field of "Build my own". It keeps what is being typed until it
// leaves the field, so clearing it to type a new number works.
function SeedField({ id, seed, onSeed }) {
  const [draft, setDraft] = useState(null)
  return (
    <div className="nx-seed">
      <label htmlFor={id}>{COPY.setup.seedLabel}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_SEED}
        step={1}
        value={draft ?? String(seed)}
        onChange={event => {
          const text = event.target.value
          setDraft(text)
          if (text.trim() !== '' && Number.isFinite(Number(text))) onSeed(Number(text))
        }}
        onBlur={() => setDraft(null)}
      />
    </div>
  )
}

function Problem({ problem, onWatchExample }) {
  const kind = COPY.setup.problems[problem.kind] ? problem.kind : 'setup'
  return (
    <div className="nx-problem" role="alert">
      <p className="nx-problem-t">{COPY.setup.problems[kind]}</p>
      {kind === 'unreachable' ? (
        <>
          <p>{COPY.setup.startWith}</p>
          <code>{COPY.setup.command}</code>
          <button type="button" className="nx-abtn" onClick={onWatchExample}>{COPY.setup.watchInstead}</button>
        </>
      ) : (
        problem.message && <p className="nx-detail">{COPY.app.detail(problem.message)}</p>
      )}
    </div>
  )
}

// The Set up screen: the kind of experiment, a question, the towns and their
// rules, and the world they share. NextApp owns `setup` (useSetup) so the plan
// survives a trip to the Run screen and back.
export default function SetupScreen({ setup, onStart, onWatchExample, problem = null, sharedAccounts }) {
  const uid = useId()
  const { state, actions, plan } = setup
  const { mode, questionId, towns, households, years, seed, editing } = state
  const [localAccounts] = useState(() => new Map())
  const accounts = sharedAccounts ?? localAccounts
  const [governmentEditor, setGovernmentEditor] = useState(null)
  const [selectedTown, setSelectedTown] = useState(1)
  const townList = useRef(null)
  const revealTown = useRef(false)
  useEffect(() => {
    if (governmentEditor != null || !revealTown.current) return
    revealTown.current = false
    const row = townList.current?.children[selectedTown]
    row?.querySelector('button')?.focus({ preventScroll: true })
    row?.scrollIntoView?.({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }, [governmentEditor, selectedTown])
  const compare = mode === 'compare'
  const aiTowns = towns.filter(town => town.government).length
  const cap = householdCap(towns.length)
  const issues = towns.map(town => {
    const government = town.government
    const errors = compare ? startingRuleProblems(town.policy, households, government?.profile) : Object.values(policyProblems(town.policy))
    if (!government) return errors
    const secrets = [...accounts.values()]
    try { validateProfile(government.profile, secrets) } catch (error) { errors.push(error.message) }
    if (!Object.hasOwn(PROVIDERS, government.provider)) errors.push('Choose a provider.')
    else if (!accounts.get(government.provider)) errors.push(`Link the ${PROVIDERS[government.provider].name} API key.`)
    if (!validModel(government.model, government.provider) || secrets.some(key => government.model.includes(key))) errors.push('Choose a valid model ID.')
    if (!Number.isInteger(government.wait_seconds) || government.wait_seconds < 0 || government.wait_seconds > 600) errors.push('Choose a whole quota wait from 0 to 600 seconds.')
    return errors
  })
  const broken = towns.filter((_, index) => issues[index].length).map(town => town.label)
  const openGovernment = index => {
    if (!compare) actions.setMode('compare')
    actions.ensureGovernment(index)
    setSelectedTown(index)
    setGovernmentEditor(index)
  }
  const start = () => {
    if (broken.length) return
    const secrets = [...accounts.values()]
    const next = { ...plan, towns: plan.towns.map(town => town.government ? {
      ...town, government: { ...town.government, profile: validateProfile(town.government.profile, secrets) },
    } : town) }
    if (next.towns.some(town => town.government)) onStart(next, accounts)
    else onStart(next)
  }
  const estimate = estimatePhrase(estimateSeconds({ households, towns: towns.length, years }))
  const open = editing != null ? towns[editing] : null

  // The editor opens below the towns, often out of sight: bring it into view
  // when it opens or moves to another town.
  const editorRef = useRef(null)
  useEffect(() => {
    const node = editorRef.current
    if (editing == null || typeof node?.scrollIntoView !== 'function') return
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    node.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' })
  }, [editing])

  const ids = {
    mode: `${uid}-step-mode`,
    question: `${uid}-step-question`,
    towns: `${uid}-step-towns`,
    world: `${uid}-step-world`,
    editor: `${uid}-editor`,
    editorTitle: `${uid}-editor-title`,
    add: `${uid}-add`,
    addNote: `${uid}-add-note`,
    households: `${uid}-households`,
    householdsCap: `${uid}-households-cap`,
    householdsNote: `${uid}-households-note`,
    years: `${uid}-years`,
    seed: `${uid}-seed`,
  }
  // Step numbers: the question step is there only when comparing.
  const steps = { mode: 1, question: 2, towns: compare ? 3 : 2, world: compare ? 4 : 3 }

  return (
    <main className="nx-wrap nx-setup">
      <h1 className="nx-setup-lead">{COPY.setup.title}</h1>
      <p className="nx-setup-sub">{COPY.setup.subhead}</p>
      <button type="button" className="nx-more nx-watch" onClick={onWatchExample}>{COPY.setup.watchFirst}</button>

      <section className="nx-step" aria-labelledby={ids.mode}>
        <StepHead id={ids.mode} number={steps.mode} title={COPY.setup.steps.mode} />
        <div className="nx-modes">
          {MODES.map(value => (
            <ModeCard key={value} uid={uid} mode={value} pressed={mode === value}
              onPick={() => value === 'ai' ? openGovernment(compare ? Math.min(selectedTown, towns.length - 1) : 1) : actions.setMode(value)} />
          ))}
        </div>
      </section>

      {compare && (
        <section className="nx-step" aria-labelledby={ids.question}>
          <StepHead id={ids.question} number={steps.question} title={COPY.setup.steps.question} />
          <div className="nx-qs">
            {QUESTIONS.map(question => (
              <QuestionCard
                key={question.id}
                uid={uid}
                question={question}
                pressed={questionId === question.id}
                onPick={() => actions.pickQuestion(question.id)}
              />
            ))}
            <button
              type="button"
              className="nx-q is-custom"
              aria-pressed={questionId === 'custom'}
              aria-labelledby={`${uid}-q-custom`}
              aria-describedby={`${uid}-q-custom-d`}
              onClick={() => actions.pickQuestion('custom')}
            >
              <span className="nx-q-t" id={`${uid}-q-custom`}>{COPY.setup.custom.title}</span>
              <span className="nx-q-d" id={`${uid}-q-custom-d`}>{COPY.setup.custom.blurb}</span>
            </button>
          </div>
        </section>
      )}

      <section className="nx-step" aria-labelledby={ids.towns}>
        <StepHead id={ids.towns} number={steps.towns} title={compare ? COPY.setup.steps.towns : COPY.setup.steps.town} />
        <ul className="nx-towns" ref={townList}>
          {towns.map((town, i) => {
            const editingThis = editing === i
            const needsFix = broken.includes(town.label)
            return (
              <li key={town.label} className={`nx-tw${editingThis ? ' is-editing' : ''}`} aria-label={town.label}>
                <i className="nx-tw-dot" style={{ background: town.color }} aria-hidden="true" />
                <div className="nx-tw-text">
                  <div className="nx-tw-n">
                    {town.label}
                    {needsFix && <span className="nx-fixtag">{COPY.setup.needsFix}</span>}
                  </div>
                  {compare && <div className="nx-gov-mode">{town.government ? 'AI government' : 'Fixed rules'}</div>}
                  <div className="nx-tw-r">{rulesSentence(town.policy, town.government ? 'play' : mode)}</div>
                  {town.government?.profile.objective && <p className="nx-gov-objective">{town.government.profile.objective}</p>}
                </div>
                <div className="nx-tw-act">
                  {compare && (
                    <div className="nx-gov-town-controls">
                      {town.government ? (
                        <>
                          <button type="button" className="nx-abtn" onClick={() => openGovernment(i)} aria-label={`Edit AI government for ${town.label}`}>Edit AI government</button>
                          <button type="button" className="nx-more" onClick={() => actions.setGovernment(i, null)} aria-label={`Use fixed rules for ${town.label}`}>Use fixed rules</button>
                        </>
                      ) : <button type="button" className="nx-abtn" onClick={() => openGovernment(i)} aria-label={`Choose AI government for ${town.label}`}>Choose AI government</button>}
                    </div>
                  )}
                  <button
                    type="button"
                    className="nx-more"
                    aria-label={COPY.setup.changeRulesFor(town.label)}
                    aria-expanded={editingThis}
                    aria-controls={editingThis ? ids.editor : undefined}
                    onClick={() => {
                      setSelectedTown(i)
                      if (editingThis) actions.closeEditor()
                      else actions.editTown(i)
                    }}
                  >
                    {COPY.setup.changeRules}
                  </button>
                  {aiTowns > 0 && i > 0 && !samePolicyValue(policyChanges(town.policy), policyChanges(towns[0].policy)) && (
                    <button type="button" className="nx-more" aria-label={`Give ${town.label} Town A’s starting rules`}
                      onClick={() => actions.setTownPolicy(i, structuredClone(towns[0].policy))}>Match Town A’s rules</button>
                  )}
                  {compare && i > 0 && <button type="button" className="nx-more" aria-label={`Move ${town.label} earlier`} onClick={() => { actions.moveTown(i, i - 1); setSelectedTown(i - 1) }}>Move earlier</button>}
                  {compare && i >= 2 && (
                    <button
                      type="button"
                      className="nx-more"
                      aria-label={COPY.setup.removeTown(town.label)}
                      onClick={() => { actions.removeTown(i); setSelectedTown(1) }}
                    >
                      {COPY.setup.remove}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
          {compare && towns.length < TOWN_LABELS.length && (
            <li className="nx-tw is-add">
              <button type="button" aria-labelledby={ids.add} aria-describedby={ids.addNote} onClick={actions.addTown}>
                <b id={ids.add}>{COPY.setup.addTown}</b>
                <small id={ids.addNote}>{COPY.setup.addTownNote}</small>
              </button>
            </li>
          )}
        </ul>

        {open && (
          <section className="nx-editor" id={ids.editor} ref={editorRef} aria-labelledby={ids.editorTitle}>
            <div className="nx-editor-head">
              <i style={{ background: open.color }} aria-hidden="true" />
              <h3 id={ids.editorTitle}>{COPY.setup.editorTitle(open.label)}</h3>
              <div className="nx-sp" />
              <button type="button" className="nx-abtn is-dark" onClick={actions.closeEditor}>{COPY.setup.done}</button>
            </div>
            {compare && (
              <details className="nx-gov-starting">
                <summary>All starting rules</summary>
                <dl>{Object.entries(resolveStartingRules(open.policy, households)).map(([key, value]) => (
                  <div key={key}><dt>{capitalise(leverName(key))}</dt><dd>{leverValuePhrase(key, value)}</dd></div>
                ))}</dl>
              </details>
            )}
            {open.government?.profile.forbidden?.includes('food_credit') && (
              <button type="button" className="nx-abtn" onClick={() => actions.setTownPolicy(editing, { ...open.policy, food_credit_policy: 'off', food_credit_weekly_budget: 0 })}>
                Turn off the grocery benefit and set its budget to $0
              </button>
            )}
            <LeverEditor
              value={open.policy}
              base={DEFAULT_POLICY}
              households={households}
              comparison={compare}
              onChange={policy => actions.setTownPolicy(editing, policy)}
              idPrefix={`${uid}-town-${editing}`}
            />
          </section>
        )}
      </section>

      <section className="nx-step" aria-labelledby={ids.world}>
        <StepHead id={ids.world} number={steps.world} title={COPY.setup.steps.world} note={compare ? COPY.setup.worldNote : null} />
        <div className="nx-world">
          <div className="nx-f">
            <div className="nx-f-k">
              <label htmlFor={ids.households}>{COPY.setup.households}</label>
              <output className="nx-f-v" htmlFor={ids.households}>{COPY.setup.householdsValue(households)}</output>
            </div>
            <div className="nx-f-range">
              <span className="nx-f-cap" id={ids.householdsCap}>{COPY.setup.householdsCap(cap, towns.length)}</span>
              <input
                type="range"
                className="nx-range"
                id={ids.households}
                min={HOUSEHOLD_STEP}
                max={cap}
                step={HOUSEHOLD_STEP}
                value={households}
                aria-describedby={`${ids.householdsCap} ${ids.householdsNote}`}
                style={{ '--nx-fill': along(cap > HOUSEHOLD_STEP ? (households - HOUSEHOLD_STEP) / (cap - HOUSEHOLD_STEP) : 1) }}
                onChange={event => actions.setHouseholds(Number(event.target.value))}
              />
            </div>
            <p className="nx-f-d" id={ids.householdsNote}>{COPY.setup.householdsNote}</p>
          </div>

          <div className="nx-f">
            <div className="nx-f-k">
              <span id={ids.years}>{COPY.setup.years}</span>
              <span className="nx-f-v">{COPY.setup.yearsValue(years)}</span>
            </div>
            <div className="nx-seg" role="group" aria-labelledby={ids.years}>
              {YEARS.map(value => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={value === years}
                  aria-label={COPY.setup.yearsValue(value)}
                  onClick={() => actions.setYears(value)}
                >
                  {value}
                </button>
              ))}
            </div>
            <p className="nx-f-d">{COPY.setup.yearsNote}</p>
          </div>

          <div className="nx-f">
            <div className="nx-f-k">
              <span>{COPY.setup.town}</span>
              <span className="nx-f-v">{COPY.setup.townNumber(seed)}</span>
            </div>
            <button type="button" className="nx-abtn nx-reroll" onClick={actions.rerollSeed}>{COPY.setup.reroll}</button>
            {questionId === 'custom' && <SeedField id={ids.seed} seed={seed} onSeed={actions.setSeed} />}
            <p className="nx-f-d">{COPY.setup.townNote}</p>
          </div>
        </div>
      </section>

      {compare && (
        <ReviewEstimate towns={towns} years={years} onYears={actions.setYears}
          onRemove={() => { for (let index = towns.length - 1; index >= 2; index -= 1) actions.removeTown(index); setSelectedTown(1) }} />
      )}
      <div className="nx-go">
        {problem && <Problem problem={problem} onWatchExample={onWatchExample} />}
        <div className="nx-go-row">
          <button type="button" className="nx-start" disabled={broken.length > 0} onClick={start}>
            {compare ? COPY.setup.start : COPY.setup.startPlay}
          </button>
          <p className="nx-est">
            <span>{COPY.setup.estimate({ towns: towns.length, households, years })}</span>{' '}
            {aiTowns > 0 && 'Simulation time only. '}<b>{estimate}</b>
            <br />
            {compare ? 'You can pause or stop. Starting rules are locked during a comparison.' : COPY.setup.anyTime}
            {aiTowns > 0 && ' Model calls and quota waits take extra time.'}
          </p>
        </div>
        {broken.length > 0 && <div className="nx-fix" role="status"><p>{COPY.setup.fixFirst(broken)}</p>
          <ul>{towns.flatMap((town, index) => issues[index].map((issue, n) => <li key={`${town.label}-${n}`}>{town.label} · {issue}</li>))}</ul>
        </div>}
      </div>
      {governmentEditor != null && compare && towns[governmentEditor]?.government && (
        <GovernmentEditor town={towns[governmentEditor]} index={governmentEditor} towns={towns} years={years} accounts={accounts}
          temporaryLibrary={setup.temporaryLibrary} onTemporaryLibrary={setup.setTemporaryLibrary}
          onChange={government => actions.setGovernment(governmentEditor, government)}
          onCopy={(destination, profile, copyConnection) => actions.setGovernment(destination, {
            ...(copyConnection ? towns[governmentEditor].government : towns[destination].government ?? newGovernment()), profile,
          })}
          onClose={showTown => { revealTown.current = Boolean(showTown); setGovernmentEditor(null) }} />
      )}
    </main>
  )
}
