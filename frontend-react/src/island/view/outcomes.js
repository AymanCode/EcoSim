import { PEOPLE_EVERY, tickOfStep } from '../codes.js'
import { Cap, grow, money, stepOf, when } from './core.js'
import { T } from './towns.js'

// Repeating the population scales the hall balance. The same shops serve more people.
const prices = { food: 'pf', services: 'ps', housing: 'ph' }
const measures = {
  pf: 'Food price',
  ph: 'Weekly rent',
  ps: 'Service price',
  pay: 'Typical pay a week',
  wtax: 'Pay tax per household',
  help: 'All support per household',
  food: 'Food spend per household',
  tax: 'Hall income per household',
  weak: 'Struggling firms',
  out: 'want a job per 100',
  mood: 'mood out of 100',
  hall: 'hall money',
}
const byRule = {
  'Rent cap': 'ph',
  'Minimum wage': 'pay',
  'Tax on pay': 'wtax',
  'Weekly help': 'help',
  'Grocery card': 'food',
  'Rescue fund': 'weak',
  'Tax on profits': 'tax',
  'Tax on new ideas': 'tax',
  'Tax on land': 'tax',
  'Spare money': 'help',
}

function sector(town, d, key) {
  const change = town.ai[d.n].ch.find(([k]) => k === key)
  if (change && change[2] !== 'none') return change[2]
  if (change?.[1]) return change[1]
  // A level-only decision inherits the sector in force that week.
  return town.pt?.findLast(([week]) => week <= d.t + (change ? 0 : 1))?.[1][key]
}

function targets(town, d) {
  const keys = new Set()
  for (const { kind } of d.list) {
    if (kind === 'Price cap') keys.add(prices[sector(town, d, 'price_stabilization_target')])
    if (kind === 'Shop help') keys.add(prices[sector(town, d, 'sector_subsidy_target')])
    if (kind === 'Rent cap' || kind === 'Minimum wage') keys.add(byRule[kind])
  }
  for (const { kind } of d.list) keys.add(byRule[kind])
  return [...keys].filter((key) => Object.hasOwn(measures, key)).slice(0, 2)
}

const cents = (v) => '$' + v.toFixed(2)
const count = (v) => String(Math.round(v))
const date = (t) => Cap(when(t))

function spark(values, color) {
  const points = values.filter(Number.isFinite)
  if (!points.length || values.length === 1) return '<i></i>'
  const low = Math.min(...points), high = Math.max(...points)
  const x = (i) => 5 + 90 * i / (values.length - 1)
  const y = (v) => high === low ? 17 : 28 - 22 * (v - low) / (high - low)
  let line = '', dots = ''
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return
    const start = !Number.isFinite(values[i - 1])
    line += `${start ? 'M' : 'L'}${x(i)},${y(v)}`
    if (start || !Number.isFinite(values[i + 1])) dots += `<circle cx="${x(i)}" cy="${y(v)}" r="3.5"/>`
  })
  return `<svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true" fill="${color}"><path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>${dots}</svg>`
}

function row(town, key, from, to) {
  const whole = ['out', 'mood', 'weak'].includes(key)
  const format = whole ? count : key === 'hall' ? money : cents
  const scale = key === 'hall' ? grow(town.id) : 1
  const values = []
  for (let i = from; i <= to; i++) {
    // Live job counts between people readings are interpolated from a later week.
    const sampled = key !== 'out' || town.recorded || i === 0 || (i + 1) % PEOPLE_EVERY === 0
    const v = town.w[key]?.[i]
    values.push(sampled && Number.isFinite(v) ? v * scale : null)
  }
  const first = values[0], last = values.at(-1)
  const show = (v) => v == null ? '<span aria-label="No reading">—</span>' : format(v)
  let change = '', color = 'var(--ink)'
  if (from < to && first != null && last != null) {
    const delta = whole ? Math.round(last) - Math.round(first) : last - first
    if (delta === 0) change = 'same'
    else {
      const good = { out: -1, mood: 1, hall: 1 }[key]
      color = good ? delta * good > 0 ? '#7fe39a' : 'var(--bad)' : 'var(--acc)'
      change = `${delta > 0 ? '▲' : '▼'} ${format(Math.abs(delta))}`
    }
  }
  return `<div><span>${measures[key]}</span><span>${show(first)}</span>${spark(values, color)}<b>${from < to ? show(last) : ''}</b><em style="color:${color}">${change}</em></div>`
}

export function outcomes(id, d, t, end) {
  const town = T(id), weeks = t - d.t
  const jump = t < end ? `<button type="button">See through ${when(end)}</button>` : ''
  if (weeks < 0) return `<p>This decision is ahead of the slider.</p>${jump}`
  // The decision week already includes the new tax or wage. Once a later
  // week is available, compare with the last observation under the old rule.
  const before = weeks > 0 && !d.kept && d.t > 0
  const from = before ? d.t - 1 : d.t
  const jobsFrom = before && !town.recorded ? tickOfStep(stepOf(from)) - 1 : from
  const title = weeks ? `${before ? 'Before → ' : ''}${weeks} week${weeks === 1 ? '' : 's'} later` : 'Decision week'
  const dates = date(from) + (weeks ? ` → ${date(t)}` : '')
  const targeted = targets(town, d)
  const keys = [...targeted, 'out', 'mood', 'hall']
  const rows = keys.map((key) => row(town, key, key === 'out' ? jobsFrom : from, t)).join('')
  const notes = []
  // Keep the price at the start of a cap visible alongside the comparison.
  for (const key of targeted) {
    if (before && Object.values(prices).includes(key) && Number.isFinite(town.w[key]?.[d.t])) {
      notes.push(`${measures[key]} in ${when(d.t)} · ${cents(town.w[key][d.t])}`)
    }
  }
  if (jobsFrom !== from) notes.push(`Jobs measured from ${when(jobsFrom)}`)
  if (rows.includes('No reading')) notes.push('— No reading that week')
  return `<p>${title}</p><time>${dates}</time>${rows}${notes.map(note => `<small>${note}</small>`).join('')}${jump}`
}
