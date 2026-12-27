// Why a household's savings changed between two readings. The server adds up its ledger week by week
// (docs/ISLAND.md, "flows"), so the lines below add up to the change itself. Nothing here is worked out from prices.
import { tickOfStep } from '../codes.js'
import { knownFirm } from './resident.js'

// What each kind of money is called when it comes in and when it goes out, then the same inside a sentence.
const KINDS = {
  paid: ['Pay after tax', 'Taxes', 'pay after tax', 'taxes'],
  hall: ['Town hall support', 'Paid back to the town hall', 'town hall support', 'the town hall'],
  share: ['Business payouts', 'Business payouts', 'business payouts', 'business payouts'],
  own: ['From a business that closed', 'Put into a new business', 'a business that closed', 'a new business'],
  pool: ['New premises and projects', 'New premises and projects', 'money from new premises and projects', 'new premises and projects'],
  once: ['One-off payments', 'One-off costs', 'one-off payments', 'one-off costs'],
  shop: ['Refunds from shops', 'Food and services', 'refunds from shops', 'food and services'],
  rent: ['Rent paid back', 'Rent', 'rent paid back', 'rent'],
  care: ['Care and training', 'Care and training', 'care and training', 'care and training'],
  bank: ['Loans and interest', 'Loan repayments', 'loans and interest', 'loan repayments'],
  other: ['Everything else', 'Everything else', 'something else', 'something else'],
}
// Ten columns and two savings readings, each rounded to a dollar, can be this far apart and still agree. The largest
// line takes those few dollars, so the lines on the card add up to the change on the card.
const ROUNDING = 6

// The weeks between reading k and the one before it.
export const spanOf = (k) => ({ from: k < 1 ? 1 : tickOfStep(k - 1) + 1, to: tickOfStep(k) })

// -> { state, k, from, to, before, after, change, lines, lead }. `state` is
//   'first'    the first reading, so there is no change yet
//   'none'     nobody recorded where the money came from (recorded towns, older servers, a gap in the weeks)
//   'dropped'  it was recorded and has been let go to save room
//   'ok'       `lines` holds the money that came in, largest first, then the money that went out
// Never reads past reading k, and only 'ok' can say that nothing changed.
export function moneyAt(town, h, k) {
  const after = h.c[k]
  if (k < 1) return { state: 'first', k, to: tickOfStep(0), after, lines: [] }
  const { from, to } = spanOf(k)
  const before = h.c[k - 1]
  const change = after - before
  const base = { k, from, to, before, after, change, lines: [] }
  const flows = town.flows?.by.get(k)
  if (!flows) return { ...base, state: k <= (town.flows?.dropped ?? -1) ? 'dropped' : 'none' }
  // Other weeks than the ones between the two readings would not explain this change.
  if (flows.from !== from || flows.to !== to) return { ...base, state: 'none' }
  const lines = []
  let sum = 0
  for (const kind of Object.keys(KINDS)) {
    const amount = kind === 'other' ? 0 : flows[kind][h.i]
    if (!amount) continue
    sum += amount
    lines.push({ kind, amount })
  }
  const rest = change - sum
  const largest = lines.reduce((most, line) => (Math.abs(line.amount) > Math.abs(most?.amount ?? 0) ? line : most), null)
  if (Math.abs(rest) > ROUNDING) lines.push({ kind: 'other', amount: rest })
  else if (Math.abs(largest?.amount ?? 0) > Math.abs(rest)) largest.amount += rest
  const paidBy = flows.firm[h.i]
  const share = paidBy ? lines.find((line) => line.kind === 'share') : null
  const firm = share && town.firms.find((f) => f.id === paidBy)
  if (firm && knownFirm(town, firm, k)) share.firm = firm
  lines.sort((a, b) => (b.amount > 0) - (a.amount > 0) || Math.abs(b.amount) - Math.abs(a.amount))
  const side = lines.filter((line) => (change < 0 ? line.amount < 0 : line.amount > 0))
  return { ...base, state: 'ok', lines, lead: change ? side[0] : undefined }
}

export const labelOf = ({ kind, amount, firm }) =>
  firm ? 'Their business' : KINDS[kind][amount < 0 ? 1 : 0]
const phraseOf = ({ kind, amount, firm }) => (firm ? `their business, ${firm.n}` : KINDS[kind][amount < 0 ? 3 : 2])

export const dollars = (v) => `$${Math.abs(v).toLocaleString('en-US')}`
export const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${dollars(v)}`

const weekOfYear = (tick) => ((tick - 1) % 52) + 1
const yearOf = (tick) => Math.floor((tick - 1) / 52) + 1
// The weeks of one reading never cross a year: 52 divides by 4. The year is said only when it is not the one on screen.
export const weeksOf = ({ from, to }, t) =>
  `weeks ${weekOfYear(from)} to ${weekOfYear(to)}${yearOf(to) === yearOf(Math.floor(t) + 1) ? '' : ` of year ${yearOf(to)}`}`

// One short line for the card at rest.
export function reason(money, town) {
  if (money.state === 'none') return 'The reasons were not recorded'
  if (money.state === 'dropped') {
    const from = tickOfStep(town.flows.dropped) + 1
    return `Reasons are kept from year ${yearOf(from)}, week ${weekOfYear(from)}`
  }
  if (!money.change) return money.lines.length ? 'As much came in as went out' : 'No money came in or went out'
  if (!money.lead) return 'Too small to break down'
  return `${money.change > 0 ? 'Main source' : 'Main cost'}: ${phraseOf(money.lead)}`
}

// Where each line starts and ends on a strip that runs from the savings before to the savings after, in per cent.
export function strip({ before, after, lines }) {
  const ends = [before]
  for (const { amount } of lines) ends.push(ends.at(-1) + amount)
  const low = Math.min(after, ...ends)
  const room = Math.max(after, ...ends) - low || 1
  const at = (v) => (100 * (v - low)) / room
  return { start: at(before), end: at(after), bars: lines.map((_, i) => [at(ends[i]), at(ends[i + 1])]) }
}
