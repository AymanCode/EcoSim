import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NOT_WORKING } from '../codes.js'
import { bootCards } from '../view/cards.js'
import { $, $$, avg, clock, count, setRoot } from '../view/core.js'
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

it('opens the six town graphs separately from Follow, then returns to the scrubbed week and button', () => {
  const button = report()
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
  for (const tab of tabs) {
    tab.click()
    expect(tab).toHaveAttribute('aria-selected', 'true')
    expect(graph).toHaveAttribute('aria-valuenow', String(Math.floor(week)))
    expect($('.cmp .me b').textContent).toBe($('.cut b').textContent)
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

it('keeps the report available without a commuter', () => {
  towns.get('halden').folk.J.fill(NOT_WORKING)
  towns.grew('halden')
  paint()
  expect($('#more')).toHaveAttribute('hidden')
  expect(report()).toHaveTextContent('0 in work out of 1,000')
  report().click()
  expect($('#sheet.on .cmp .me')).toHaveTextContent('Halden')
  expect(eco.trail).toHaveLength(0)
})
