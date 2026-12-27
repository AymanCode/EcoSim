import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NOT_WORKING } from '../codes.js'
import { bootCards } from '../view/cards.js'
import { $, $$, avg, clock, count, kOf, money, setRoot } from '../view/core.js'
import { bootFolk } from '../view/folk.js'
import { bootGraph } from '../view/graph.js'
import { bootHall } from '../view/hall.js'
import { bootKit, eco } from '../view/kit.js'
import { closeLease, lease, openLease } from '../view/lease.js'
import { fromFile, PLACES } from '../view/recorded.js'
import { towns } from '../view/towns.js'

const paint = () => vi.advanceTimersByTime(120)
const report = () => $('#say button[aria-label="How the town is doing"]')

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('Path2D', class {
    moveTo() {}
    lineTo() {}
    bezierCurveTo() {}
    closePath() {}
    rect() {}
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (kind) {
    expect(kind).toBe('2d')
    return new Proxy(
      { canvas: this, measureText: (s) => ({ width: String(s).length * 8 }) },
      { get: (obj, key) => obj[key] ?? (() => ({ addColorStop() {} })) },
    )
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 320, height: 568, left: 0 })
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(360)
  history.replaceState(null, '', '#halden')
  setRoot(document.body.appendChild(document.createElement('div')))
  openLease()
  clock.reset()
  for (const { id } of PLACES) towns.add(fromFile(JSON.parse(readFileSync(`public/island/${id}.json`, 'utf8'))))
  bootKit()
  bootFolk()
  bootGraph()
  bootHall(true)
  bootCards()
  const { bootRush } = await import('./rush.js')
  bootRush(() => {})
  paint()
})

afterEach(() => {
  closeLease(lease)
  for (const { id } of PLACES) towns.remove(id)
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('opens the list of people looking for work from the displayed week, separately from Town trends', () => {
  clock.set(15, true)
  paint()
  const button = $('#corner [data-jobless]')
  expect(button).toHaveAccessibleName('440 want a job')
  expect(report()).toHaveAccessibleDescription('560 in work out of 1,000')
  button.focus()
  button.click()
  paint()
  expect($('#sheet.on h2')).toHaveTextContent('Waiting for work')
  expect($('#sheet .cut b')).toHaveTextContent('440')
  expect($('#sheet .crew button')).toHaveTextContent('Ravi N.')
  $('#sheet .x').click()
  paint()
  expect(button).toHaveFocus()
  $('.trk').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
  paint()
  expect(clock.t).toBe(12)
  expect(button).toHaveAccessibleName(`${count('halden', 12, 'l')} want a job`)
  expect(button).toHaveFocus()
})

it('opens the six town graphs separately from Follow, then returns to the scrubbed week and button', () => {
  const button = report()
  expect(button).toHaveTextContent('Town trends')
  expect(button).toHaveAccessibleDescription(`${count('halden', clock.t, 'w')} in work out of 1,000`)
  expect($('#more')).not.toHaveAttribute('hidden')
  expect($('.hall-link')).toHaveTextContent('Town hall')
  button.focus()
  const opened = clock.t
  expect(clock.on).toBe(true)
  button.click()
  paint()
  expect(eco.sel).toEqual({ town: 1, id: 'halden' })
  expect(clock.on).toBe(false)
  expect(clock.t).toBe(opened)
  expect($('#sheet.on h2')).toHaveTextContent('How Halden is doing')
  const tabs = $$('#sheet [role="tab"]')
  expect(tabs.map((b) => b.textContent)).toEqual(['Jobs', 'Pay', 'Food', 'Rent', 'Savings', 'Mood'])
  expect(tabs[0]).toHaveFocus()
  const graph = $('#sheet .his')
  graph.setPointerCapture = vi.fn()
  graph.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', clientX: 260, bubbles: true }))
  graph.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', clientX: 160, buttons: 1, bubbles: true }))
  graph.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', clientX: 160, bubbles: true }))
  paint()
  const scrubbed = clock.t
  expect(scrubbed).toBeLessThan(opened)
  graph.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  paint()
  const week = scrubbed - 4
  const at = (key) => avg('halden', key, week)
  const expected = [
    String(Math.round(at('out'))), money(at('pay')), '$' + at('pf').toFixed(2),
    '$' + at('ph').toFixed(2), money(at('mid')), String(Math.round(at('mood'))),
  ]
  for (const [i, tab] of tabs.entries()) {
    tab.click()
    expect(tab).toHaveAttribute('aria-selected', 'true')
    expect(graph).toHaveAttribute('aria-valuenow', String(Math.floor(week)))
    expect($('.cut b').textContent).toBe(expected[i])
    expect($('#sheet')).not.toHaveTextContent(/Other places|Verity|Quillmoor|Brackwater|Saltmere/)
    expect($('#sheet .cmp')).toBeNull()
  }
  expect($('.cut b')).toHaveTextContent(String(Math.round(avg('halden', 'mood', week))))
  $('#sheet .x').click()
  paint()
  expect(clock.t).toBe(week)
  expect(clock.on).toBe(false)
  expect(report()).toBe(button)
  expect(button).toHaveFocus()
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(button).toHaveAccessibleDescription(`${count('halden', week, 'w')} in work out of 1,000`)
  $('#more').click()
  expect(eco.sel.h).toBeTruthy()
})

it('shows the requested pair in Compare and just the chosen town after entering it', () => {
  location.hash = '#compare-quill-salt'
  paint()
  expect($$('#labels .switch-town').map((b) => b.textContent)).toEqual(['Quillmoor', 'Saltmere'])
  $('#labels [aria-label="Explore Saltmere"]').click()
  paint()
  report().click()
  paint()
  expect($('#sheet.on h2')).toHaveTextContent('How Saltmere is doing')
  expect($('#sheet .his')).toHaveAccessibleName('Saltmere, week by week')
  expect($('#sheet')).not.toHaveTextContent(/Quillmoor|Verity|Brackwater|Halden|Other places/)
})

it('keeps the report available without a commuter', () => {
  towns.get('halden').folk.J.fill(NOT_WORKING)
  towns.grew('halden')
  paint()
  expect($('#more')).toHaveAttribute('hidden')
  expect(report()).toHaveTextContent('0 in work out of 1,000')
  report().click()
  expect($('#sheet.on .his')).toHaveAccessibleName('Halden, week by week')
  expect(eco.trail).toHaveLength(0)
})

it('opens the resident, trading shop, town rules and matching pay graph from the same week', () => {
  clock.set(156, true)
  paint()
  const action = $('#explore-action')
  const next = $('[aria-label="Next stop"]')
  const close = () => {
    $('#sheet.on .x').click()
    paint()
    expect(action).toHaveFocus()
    expect(clock.t).toBe(156)
  }
  action.click()
  const { h } = eco.sel
  const k = kOf('halden', clock.t)
  expect(action).toHaveAccessibleName('Meet ' + h.name)
  expect(action).toHaveAccessibleDescription(money(h.pay[k]) + ' weekly pay')
  close()
  next.click()
  action.click()
  const { f } = eco.sel
  expect(action).toHaveAccessibleName('Visit ' + f.n)
  expect(action).toHaveAccessibleDescription(money(f.rv[k - f.from_]) + ' in sales')
  expect($('#sheet.on h2')).toHaveTextContent(f.n)
  close()
  next.click()
  action.click()
  expect($('#sheet.on [data-v="leader"]')).toHaveAttribute('aria-selected', 'true')
  close()
  next.click()
  expect(action).toHaveAccessibleName('Explore pay')
  action.click()
  expect($('#sheet.on [data-v="pay"]')).toHaveAttribute('aria-selected', 'true')
  expect($('#sheet .cut b')).toHaveTextContent(money(avg('halden', 'pay', 156)))
  close()
  next.click()
  expect(action).toHaveAccessibleName('Meet ' + h.name)
})

it('puts a large loss of staff beside the people who want a job, and gives the focus back', () => {
  const at = (week) => {
    clock.set(week - 1, true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })) // a map at rest draws again on input
    paint()
  }
  const loss = () => $('#corner [data-loss]')
  at(16)
  expect(loss()).toHaveAccessibleName('438 to 384 staff at Town Food Co-op, weeks 12 to 16')
  expect(loss().nextElementSibling).toBe($('#corner [data-jobless]'))
  loss().focus()
  loss().click()
  paint()
  expect(eco.sel).toMatchObject({ id: 'halden', staff: true })
  expect($('#sheet [data-v="staff"]')).toHaveAttribute('aria-selected', 'true')
  expect($('#sheet .cut b')).toHaveTextContent('384')
  expect(clock.t).toBe(15)
  expect(loss()).toHaveAttribute('hidden')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  paint()
  expect(loss()).toHaveFocus()
  loss().click()
  at(60)
  $('#sheet .x').click()
  paint()
  expect(loss()).toHaveAttribute('hidden')
  expect(report()).toHaveFocus()
  at(13)
  expect(loss()).toHaveAccessibleName('Setup is over. Town Food Co-op: 925 to 438 staff, weeks 8 to 12')
  // A town that does not say how long setup took gets the usual words.
  const { setupWeeks } = towns.get('halden')
  for (const [weeks, words] of [[null, /^925 to 438 staff/], [setupWeeks, /^Setup is over/]]) {
    towns.get('halden').setupWeeks = weeks
    towns.grew('halden')
    paint()
    expect(loss()).toHaveAccessibleName(words)
  }
})
