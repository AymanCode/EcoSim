import { Fragment } from 'react'
import {
  COPY, DEFAULT_POLICY, FOOD_RULE_COPY, LEVER_GROUPS, LEVER_OPTIONS, LEVERS, capitalise, landTaxBills, leverName, leverValuePhrase,
} from '../catalog.js'
import { samePolicyValue as same } from '../live/plan.js'
import { defaultFoodCreditBudget, PROBLEM_LEVERS, policyProblems } from '../policyRules.js'
import CurrencyInput from '../../ui/CurrencyInput.jsx'
import { FOOD_CREDIT_BUDGET_HELP } from '../../foodCredit.js'
import '../next.css'

// Levers with this many options or fewer are a row of buttons, more a select.
const MAX_BUTTONS = 5
const THUMB = 16

// Where the slider's fill ends, measured the way a range input places its thumb.
const along = fraction => `calc(${THUMB / 2}px + (100% - ${THUMB}px) * ${fraction})`

// A lever's value as the schema holds it: rates and the integer levers as
// numbers, the rest as their option.
function asOption(lever, value) {
  const options = LEVER_OPTIONS[lever]
  if (!Array.isArray(options)) {
    const number = Number(value)
    return Number.isFinite(number) ? number : value
  }
  return options.find(option => String(option) === String(value)) ?? value
}

// All catalogued levers: DEFAULT_POLICY under whatever the vector sets.
function complete(vector) {
  const full = { ...DEFAULT_POLICY }
  for (const lever of Object.keys(DEFAULT_POLICY)) {
    if (vector?.[lever] !== undefined) full[lever] = asOption(lever, vector[lever])
  }
  return full
}

// The bailout rule (policyRules.js), kept as the choice changes: off lends
// nothing, and bailouts for any business name no sector.
const BAILOUT_RESETS = {
  off: { bailout_target: 'none', bailout_budget: 0 },
  all: { bailout_target: 'none' },
}

// Whether a lever's control shows under these rules: the sector only for
// bailouts for one sector, the budget only while bailouts are on. A hidden
// lever keeps its value in the vector.
function shows(lever, rules, landTaxAvailable) {
  if (lever === 'land_tax') return landTaxAvailable
  if (lever === 'bailout_target') return rules.bailout_policy === 'sector'
  if (lever === 'bailout_budget') return rules.bailout_policy !== 'off'
  return true
}

const toCents = value => Math.round(value * 100) / 100

// The lever's name and, when it differs from the base, a dot. Controls take
// their name from the name plus the hidden "(changed)" through
// aria-labelledby, which joins the two with a space.
function LeverName({ lever, changed, as: Tag = 'span', labelId, changedId, htmlFor }) {
  return (
    <>
      <Tag className="nx-lname" id={labelId} htmlFor={htmlFor}>
        {capitalise(leverName(lever))}
        {changed && <i className="nx-ldot" aria-hidden="true" />}
      </Tag>
      {changed && <span className="nx-sr" id={changedId}>{COPY.levers.changed}</span>}
    </>
  )
}

// What the land tax on the slider would cost each week, by business and in all.
function LandTaxBills({ rate, households, id }) {
  const { bills, town } = landTaxBills(rate, households)
  const { before, after } = COPY.levers.landTax
  return (
    <div className="nx-bills" id={id}>
      <ul>
        {bills.map(bill => <li key={bill.id}><b>{bill.amount}</b> <span>{bill.who}</span></li>)}
      </ul>
      <p>{before}<b>{town}</b>{after}</p>
    </div>
  )
}

function Lever({ lever, value, changed, id, onPick, foodCreditAvailable, foodCreditPending, households }) {
  const spec = LEVERS[lever]
  const options = LEVER_OPTIONS[lever]
  const labelId = `${id}-label`
  const changedId = `${id}-changed`
  const helpId = `${id}-help`
  const labelledBy = changed ? `${labelId} ${changedId}` : labelId
  const nameProps = { lever, changed, labelId, changedId }
  const help = <p className="nx-lhelp" id={helpId}>{spec.help}</p>
  const unavailable = lever === 'food_credit_policy' && !foodCreditAvailable

  if (!Array.isArray(options)) {
    const { min, max } = options
    const shown = leverValuePhrase(lever, value)
    const billsId = lever === 'land_tax' && households > 0 ? `${id}-bills` : null
    const fraction = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0
    return (
      <div className="nx-lever" data-lever={lever}>
        <div className="nx-lhead">
          <LeverName {...nameProps} as="label" htmlFor={id} />
          <output className="nx-lval" htmlFor={id}>{shown}</output>
        </div>
        {help}
        <input
          type="range"
          className="nx-range"
          id={id}
          min={min}
          max={max}
          step={0.01}
          value={value}
          aria-labelledby={labelledBy}
          aria-valuetext={shown}
          aria-describedby={billsId ? `${helpId} ${billsId}` : helpId}
          style={{ '--nx-fill': along(fraction) }}
          onChange={event => onPick(toCents(Number(event.target.value)))}
        />
        {billsId && <LandTaxBills rate={value} households={households} id={billsId} />}
      </div>
    )
  }

  const optionLabel = option => spec.values?.[String(option)] ?? String(option)

  if (options.length > MAX_BUTTONS) {
    return (
      <div className="nx-lever" data-lever={lever}>
        <div className="nx-lhead">
          <LeverName {...nameProps} as="label" htmlFor={id} />
        </div>
        {help}
        <select
          className="nx-select"
          id={id}
          value={String(value)}
          aria-labelledby={labelledBy}
          aria-describedby={helpId}
          onChange={event => onPick(options.find(option => String(option) === event.target.value))}
        >
          {options.map(option => <option key={String(option)} value={String(option)}>{optionLabel(option)}</option>)}
        </select>
      </div>
    )
  }

  return (
    <div className="nx-lever" data-lever={lever}>
      <div className="nx-lhead">
        <LeverName {...nameProps} />
      </div>
      {help}
      {unavailable && <p className="nx-lhelp" id={`${id}-unavailable`}>Opening is available only when income arrives before bills.</p>}
      <div className="nx-seg" role="group" aria-labelledby={labelledBy} aria-describedby={unavailable ? `${helpId} ${id}-unavailable` : helpId}>
        {options.map(option => (
          <button key={String(option)} type="button" aria-pressed={same(option, value)} disabled={lever === 'food_credit_policy' && (foodCreditPending || (option === 'on' && !foodCreditAvailable))} onClick={() => onPick(option)}>
            {optionLabel(option)}
          </button>
        ))}
      </div>
    </div>
  )
}

// Every lever of the town hall in five sections. `value` is the rules being
// edited, `base` the rules to mark changes against; onChange always gets all
// catalogued levers, numbers as numbers. A group rule the rules break shows under its
// section. The bailout sector and budget show only when they apply, and the land
// tax only where the town can charge it, with its weekly bills for `households`.
function FoodAmount({ label, value, step = '0.01', min = 0.01, max = 1e9, onChange }) {
  return (
    <label className="nx-gov-field">
      {label}
      <input type="number" className="nx-select" min={min} max={max} step={step} value={value ?? ''}
        onChange={event => onChange(event.target.value === '' ? 0 : Number(event.target.value))} />
    </label>
  )
}

function FoodPrograms({ value, onPick }) {
  const ceiling = value?.food_price_ceiling
  const grocer = value?.public_grocer
  const fields = [
    ['weekly_units', 'Weekly production target (units)', '1', 1, 1e6],
    ['unit_price', 'Selling price per unit ($)', '0.01', 0.01, 1e9],
    ['weekly_budget', 'Weekly expansion allowance ($)', '0.01', 0.01, 1e9],
  ]
  return (
    <fieldset className="nx-lgroup">
      <legend>Food prices and supply</legend>
      <div className="nx-lever">
        <h4>Food price ceiling</h4>
        <p className="nx-lhelp">{FOOD_RULE_COPY.food_price_ceiling.help}</p>
        {ceiling == null ? (
          <button type="button" className="nx-abtn" onClick={() => onPick('food_price_ceiling')(0)}>Set a ceiling</button>
        ) : (
          <>
            <FoodAmount label="Highest food price per unit ($)" value={ceiling} onChange={onPick('food_price_ceiling')} />
            <button type="button" className="nx-abtn" onClick={() => onPick('food_price_ceiling')(null)}>Lift the ceiling</button>
          </>
        )}
      </div>
      <div className="nx-lever">
        <h4>Public grocer expansion</h4>
        <p className="nx-lhelp">{FOOD_RULE_COPY.public_grocer.help}</p>
        {grocer == null ? (
          <button type="button" className="nx-abtn" onClick={() => onPick('public_grocer')({ weekly_units: 0, unit_price: 0, weekly_budget: 0 })}>Set up expansion</button>
        ) : (
          <>
            {fields.map(([key, label, step, min, max]) => (
              <FoodAmount key={key} label={label} step={step} min={min} max={max} value={grocer[key]}
                onChange={next => onPick('public_grocer')({ ...grocer, [key]: next })} />
            ))}
            <button type="button" className="nx-abtn" onClick={() => onPick('public_grocer')(null)}>Repeal expansion</button>
          </>
        )}
      </div>
    </fieldset>
  )
}

export default function LeverEditor({ value, base = DEFAULT_POLICY, onChange, idPrefix = 'levers', foodCreditAvailable = true, foodCreditPending = false, foodCreditBudget = null, landTaxAvailable = true, households = null, comparison = false }) {
  const current = complete(value)
  const baseline = complete(base)
  const problems = Object.entries(policyProblems(current))
  const pick = lever => next => {
    if (lever === 'food_credit_policy' && (foodCreditPending || (next === 'on' && !foodCreditAvailable))) return
    const option = Object.hasOwn(LEVER_OPTIONS, lever) ? asOption(lever, next) : next
    const resets = lever === 'bailout_policy' ? BAILOUT_RESETS[option] : null
    onChange({ ...(comparison ? value : null), ...current, [lever]: option, ...resets })
  }

  return (
    <div className="nx-levers">
      {LEVER_GROUPS.map(group => {
        const copy = COPY.levers.groups[group.id]
        const blurbId = `${idPrefix}-${group.id}-blurb`
        const shown = group.levers.filter(lever => shows(lever, current, landTaxAvailable))
        // A broken rule shows right after the last of its levers in view in this section.
        const after = lever => problems.filter(([key]) => {
          const tied = (PROBLEM_LEVERS[key] ?? []).filter(l => shown.includes(l))
          return tied[tied.length - 1] === lever
        })
        return (
          <fieldset key={group.id} className="nx-lgroup" aria-describedby={blurbId}>
            <legend>{copy.title}</legend>
            <p className="nx-lblurb" id={blurbId}>{copy.blurb}</p>
            {shown.map(lever => (
              <Fragment key={lever}>
                <Lever
                  lever={lever}
                  value={current[lever]}
                  changed={!same(current[lever], baseline[lever])}
                  id={`${idPrefix}-${lever}`}
                  onPick={pick(lever)}
                  foodCreditAvailable={foodCreditAvailable}
                  foodCreditPending={foodCreditPending}
                  households={households}
                />
                {lever === 'food_credit_policy' && comparison && (
                  <div className="nx-lever">
                    <FoodAmount label="Grocery benefit weekly cap ($)" min={0}
                      value={value?.food_credit_weekly_budget ?? defaultFoodCreditBudget(households ?? 0)}
                      onChange={pick('food_credit_weekly_budget')} />
                    <p className="nx-lhelp">{FOOD_CREDIT_BUDGET_HELP}</p>
                    {Object.hasOwn(value ?? {}, 'food_credit_weekly_budget') && (
                      <button type="button" className="nx-abtn" onClick={() => {
                        const next = { ...value }
                        delete next.food_credit_weekly_budget
                        onChange(next)
                      }}>Use the town-size default</button>
                    )}
                  </div>
                )}
                {lever === 'food_credit_policy' && foodCreditBudget && (
                  <div className="nx-lever">
                    <div className="nx-lhead"><label className="nx-lname" htmlFor={`${idPrefix}-food-credit-budget`}>Grocery benefit weekly cap ($)</label></div>
                    <p className="nx-lhelp" id={`${idPrefix}-food-credit-budget-help`}>{FOOD_CREDIT_BUDGET_HELP}</p>
                    <CurrencyInput
                      id={`${idPrefix}-food-credit-budget`}
                      aria-describedby={`${idPrefix}-food-credit-budget-help`}
                      className="nx-select"
                      value={foodCreditBudget.value}
                      placeholder="Awaiting policy"
                      disabled={!foodCreditAvailable || foodCreditBudget.pending}
                      onChange={foodCreditBudget.onChange}
                      onValidityChange={foodCreditBudget.onValidityChange}
                    />
                  </div>
                )}
                {after(lever).map(([key, text]) => <p key={key} className="nx-lproblem" role="status">{text}</p>)}
              </Fragment>
            ))}
          </fieldset>
        )
      })}
      {comparison && <FoodPrograms value={value} onPick={pick} />}
    </div>
  )
}
