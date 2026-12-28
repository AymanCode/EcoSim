const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

const dollars = new Set([
  'output', 'median_pay', 'median_rent', 'checkout_cash', 'checkout_credit', 'rent_arrears', 'profit',
  'rental_profit', 'lowest_ask', 'receipts', 'private_receipts', 'public_receipts', 'credit_redeemed',
  'private_payroll', 'recovered_wages', 'ordinary_support', 'expansion_support', 'public_price',
  'public_payroll', 'attempted_highest_price', 'highest_price',
])

export function format(value, key = '', money = false) {
  if (value == null) return 'Unobserved'
  if (typeof value === 'number') {
    if (['unemployment_rate', 'happiness', 'mean_health'].includes(key)) return `${whole.format(value * 100)}%`
    if (money || dollars.has(key) || key.endsWith('_paid') || key === 'revenue') return usd.format(value)
    return whole.format(value)
  }
  return String(value)
}

export function periodLabel({ from_week: start, to_week: end, weeks }) {
  if (start === end) return `Week ${start}`
  return `Weeks ${start}–${end}${weeks != null ? ` · ${weeks} weeks observed` : ''}`
}

// Compare flows per week because opening and final periods can have different lengths.
// Stock readings are closing values. Headcounts are means across the observed weeks.
const memberLabels = {
  renters: 'Renting households', workers: 'Working households', landlords: 'Landlord households',
  unemployed: 'Unemployed households', private_grocers: 'Active private grocers',
}
const householdRows = [
  ['short_of_food', 'Short of food'], ['homeless', 'Without a home'],
]
const groupRows = group => group === 'private_grocers'
  ? [['staff', 'Workers'], ['losing_money', 'Shops losing money'], ['profit', 'Profit / week', true], ['closed', 'Closures / week', true]]
  : [...householdRows, ['rent_in_arrears', 'Behind on rent'], ['unemployed', 'Without work'],
      ['happiness', 'Happiness'], ['mean_health', 'Health'],
      ['consumed_units', 'Food consumed / week', true], ['unfilled_affordable_orders_units', 'Unfilled units / week', true],
      ...(group === 'landlords' ? [['rental_profit', 'Rental profit / week', true]] : [])]

export function comparisonRows(periods, group) {
  const rows = []
  function add(title, source, fields, money = false) {
    const values = periods.map(source)
    const measures = []
    for (const [key, label, weekly] of fields) {
      const cells = values.map((entry, i) => {
        const value = entry?.[key]
        if (!Number.isFinite(value)) return null
        return !weekly ? value : periods[i].weeks > 0 ? value / periods[i].weeks : null
      })
      if (cells.some(value => value != null) || key === 'members') {
        measures.push({ key, label, cells, money })
      }
    }
    if (measures.length) rows.push({ title, measures })
  }
  if (group) add(group, period => period.groups?.[group], [['members', memberLabels[group]], ...groupRows(group)])
  add('town', period => period.town, [
    ['households', 'All households'], ...householdRows, ['unemployment_rate', 'Unemployment'],
    ['happiness', 'Happiness'], ['median_pay', 'Median pay at close'], ['output', 'Sales / week', true],
  ])
  add('treasury', period => period.treasury, [
    ['spending', 'Spending / week', true], ['revenue', 'Revenue / week', true], ['available_now', 'Free cash at close'],
    ['debt', 'Debt at close'],
  ], true)
  add('food', period => period.food, [
    ['lowest_ask', 'Lowest price at close'], ['unfilled_affordable_orders_units', 'Unfilled units / week', true],
    ['expansion_support', 'Extra support / week', true], ['public_produced', 'Public output / week', true],
    ['public_units_sold', 'Public sales in units / week', true], ['public_unsold', 'Public stock at close'],
  ])
  return rows
}
