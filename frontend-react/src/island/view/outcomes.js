import { PEOPLE_EVERY, tickOfStep } from '../codes.js'
import { $, Cap, clock, esc, fit, grow, money, stepOf, when, yearWeek } from './core.js'
import { mini } from './folk.js'
import { hiringAt, staffAt } from './hiring.js'
import { dollars } from './money.js'
import { knownFirm } from './resident.js'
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
  const jump = t < end ? `<button type="button" data-jump>See through ${when(end)}</button>` : ''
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

// ---- what came of the town hall hiring people

const TEAM = 5 // people drawn; the number beside them counts everyone
const people = (n) => (n === 1 ? 'person' : 'people')
const spell = (from, to) => {
  const a = yearWeek(from), b = yearWeek(to)
  if (a.y !== b.y) return `${when(from)} to ${when(to)}`
  return from === to ? `week ${a.w}` : `weeks ${a.w} to ${b.w}`
}

// An amount, what became of it and when. Each date belongs to its own amount.
const sums = (rows) =>
  rows.length
    ? `<div class="sums">${rows.map(([amount, what, date]) => `<p><b>${dollars(Math.round(amount))}</b><span>${what}</span><time>${date}</time></p>`).join('')}</div>`
    : ''

// Who is there in the week read. It is not the number ever hired: people can leave.
function headline({ on, before, closed }, n) {
  if (!n) return on && !before && !closed ? 'No one hired yet' : 'No one works there now'
  return `<b>${n.toLocaleString('en-US')}</b> ${people(n)} ${on ? '' : 'still '}${n === 1 ? 'works' : 'work'} there`
}

function hiringHtml(id, facts) {
  const town = T(id), { on, known, any, crew, staff, transfers, paid, left } = facts
  // A recording already gives the headcount beside the rule itself.
  const told = town.recorded
  if (!any) {
    if (told || !staff) return ''
    if (!on) return known ? '<p class="none">The town has no crew.</p>' : ''
    return `<p class="none">${known ? 'No crew yet. The hall has not moved money for one.' : 'No one hired yet'}</p>`
  }
  const n = Math.round((staff?.count ?? 0) * grow(id))
  const one = n === 1 && facts.people.length === 1
  const link = one ? esc(facts.people[0].name) : crew && knownFirm(town, crew, stepOf(clock.t)) ? 'See the staff' : ''
  const drawn = Math.min(TEAM, facts.people.length)
  const inside =
    (drawn ? `<canvas style="width:${drawn * 30 + 14}px" aria-hidden="true"></canvas>` : '') +
    `<span>${told || !staff ? '' : `<strong>${headline(facts, n)}</strong>`}${link ? `<u>${link}</u>` : ''}</span>` +
    (staff ? `<time>${when(staff.t)}</time>` : '')
  const team = drawn > 1 ? 'team crowd' : 'team'
  const top = link
    ? `<button type="button" class="${team}" data-back="hiring" data-open="${one ? 'person' : 'staff'}">${inside}</button>`
    : staff && !told
      ? `<div class="${team}">${inside}</div>`
      : ''
  // Rounded one by one, wages and cash could add up to a dollar more than what was moved.
  const moved = transfers.reduce((all, { amount }) => all + Math.round(amount), 0)
  const whole = moved && paid && left && Math.abs(moved - paid.amount - left.amount) < 1
  const wages = whole ? moved - Math.round(left.amount) : paid?.amount
  return top + sums([
    ...transfers.map(({ t, amount }) => [amount, 'moved to the crew', when(t)]),
    ...(on && paid ? [[wages, 'paid in wages', spell(paid.from, paid.to)]] : []),
    ...(left ? [[left.amount, 'still with the crew', when(left.t)]] : []),
  ])
}

// Fills `host` for a decision about the town hall hiring people and leaves it empty for any other. `open` shows the
// card of a person or of the crew, and gets the button that asked for it.
export function came(host, id, d, t, open) {
  const facts = hiringAt(T(id), d, t)
  const html = facts ? hiringHtml(id, facts) : ''
  if (host.said === html) return
  host.said = html
  const held = host.contains(document.activeElement)
  host.innerHTML = html
  host.hidden = !html
  const button = $('[data-open]', host)
  if (button) {
    button.onclick = () =>
      open(button.dataset.open === 'person' ? { h: facts.people[0], id } : { f: facts.crew, id, staff: true }, button)
    if (held) button.focus({ preventScroll: true })
  }
  const canvas = $('canvas', host)
  if (!canvas) return
  const g = fit(canvas)
  facts.people.slice(0, TEAM).forEach((h, i) => mini(g.c, 22 + i * 30, g.h - 2, g.h - 6, h, facts.k, 0.5))
}

// The headcount for the list of rules, '' when nobody knows it.
export function headcount(id, t) {
  const n = staffAt(T(id), Math.min(Math.floor(t), T(id).live)).count
  if (n == null) return ''
  const all = Math.round(n * grow(id))
  return all ? `${all.toLocaleString('en-US')} ${people(all)}` : 'No one yet'
}

// Money the town hall moved once, beside an estimate that leaves it out.
export const oneOff = (transfers) => sums(transfers.map(({ t, amount }) => [amount, 'moved to the crew, once', when(t)]))
