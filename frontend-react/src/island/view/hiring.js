// What the town hall's own crew came to after the rule that starts it. Only the weeks of one decision are read, and
// nothing here says that jobs, mood or prices moved because of it.
import { stepOf, tickOfStep } from '../codes.js'

const isCrew = (firm) => firm?.k === 'PublicWorks'
const openAt = (firm, k) => k >= firm.from_ && Boolean(firm.z[k - firm.from_]) && firm.z[k - firm.from_] !== 'x'

// The part of a decision that is about the town hall hiring people.
export const hiringOf = (d) => d?.list?.find((change) => change.kind === 'Public jobs')

// The crew and the people in it at reading k.
function crewAt(town, k) {
  const { firms, folk, hh, steps } = town
  const crews = firms.filter((firm) => isCrew(firm) && firm.from_ <= k)
  const people = crews.length ? hh.filter((_, i) => isCrew(firms[folk.J[i * steps + k]])) : []
  return { crew: crews.findLast((firm) => openAt(firm, k)) ?? crews.at(-1) ?? null, people, k }
}

// A week the server told us about and in which there was a crew.
const hasCrew = ({ g }, i) => g.crewStaff?.[i] > 0 || g.crewCash?.[i] > 0 || g.wagesPaid?.[i] > 0 || g.moved?.[i] > 0

// Transfers from the town hall to the crew in the weeks from..to.
export function transfersIn(town, from, to) {
  const out = []
  for (let t = Math.max(0, from); t <= to; t++) if (town.g.moved?.[t] > 0) out.push({ t, amount: town.g.moved[t] })
  return out
}

// The crew in week t: how many work there, and the week that was read. Everyone is read every fourth week. The
// week's own count stands in while the crew, or the decision made in week `since`, is younger than that reading.
export function staffAt(town, t, since = 0) {
  const k = Math.min(stepOf(t, town.steps), town.k)
  const read = tickOfStep(k) - 1
  let start = since
  while (start <= t && !hasCrew(town, start)) start++
  const here = crewAt(town, k)
  if (start <= t && Number.isFinite(town.g.moved?.[t]) && !hasCrew(town, t)) return { ...here, people: [], count: 0, t } // it closed
  if (read >= since && !(start <= t && start > read)) return { ...here, count: here.people.length, t: read }
  const count = town.g.crewStaff?.[t]
  return { ...here, people: [], count: count ?? null, t }
}

// -> null when the decision is about something else or still ahead of week t, otherwise
// { on, before, known, any, closed, crew, k, people, staff: { count, t }, transfers: [{ t, amount }], paid, left }.
//   before  there was a crew the week before the decision
//   known   the server says what the town hall moved; a recording and an older server do not
//   any     there was a crew in at least one of these weeks
//   closed  there was one and it is gone again
//   paid    wages, { from, to, amount }, over weeks that are all known; null otherwise
//   left    the crew's cash, { t, amount }; null when it is not known or there is no crew any more
// Weeks are week indexes. The span ends the week before the rule is switched the other way.
export function hiringAt(town, d, t) {
  const change = hiringOf(d)
  if (!change) return null
  const on = change.b > change.a
  let end = Math.min(Math.floor(t), town.live)
  const turned = town.pt?.find(([tick, rules]) => tick - 1 > d.t && rules.public_works && (rules.public_works === 'on') !== on)
  if (turned) end = Math.min(end, turned[0] - 2)
  if (end < d.t) return null
  const { g } = town
  const { crew, k, people, count, t: read } = staffAt(town, end, d.t)

  let first = d.t
  while (first <= end && !hasCrew(town, first)) first++
  let last = end
  while (last >= first && !hasCrew(town, last)) last--
  let from = last + 1
  while (from > first && Number.isFinite(g.wagesPaid?.[from - 1])) from--
  let wages = 0
  for (let i = from; i <= last; i++) wages += g.wagesPaid[i]

  const lately = d.t > 0 ? crewAt(town, Math.min(stepOf(d.t - 1, town.steps), town.k)) : null
  return {
    on,
    before: d.t > 0 && (hasCrew(town, d.t - 1) || lately.people.length > 0),
    known: Number.isFinite(g.moved?.[end]),
    any: first <= last || count > 0,
    closed: first <= last && last < end,
    crew, k, people,
    staff: count == null ? null : { count, t: read },
    // While the rule is off nothing is moved. A crew that is still there lives on what it has.
    transfers: on ? transfersIn(town, d.t, end) : [],
    paid: from <= last ? { from, to: last, amount: wages } : null,
    left: first <= last && last === end && Number.isFinite(g.crewCash?.[end]) ? { t: end, amount: g.crewCash[end] } : null,
  }
}
