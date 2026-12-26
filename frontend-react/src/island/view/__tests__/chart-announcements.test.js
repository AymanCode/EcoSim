import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { openStage } from './stage.js'

it('announces the selected town trend at the same week and after rewinding', async () => {
  const stage = await openStage()
  const { fromFile } = await import('../recorded.js')
  const { clock } = await import('../core.js')
  const { dig } = await import('../kit.js')
  const before = location.href
  try {
    Path2D.prototype.bezierCurveTo = () => {}
    stage.show(fromFile(JSON.parse(readFileSync('public/island/halden.json', 'utf8'))))
    clock.set(16, true)
    dig({ town: 1, id: 'halden' })
    const sheet = document.querySelector('#sheet')
    const chart = sheet.querySelector('[role="slider"]')
    expect(chart).toHaveAttribute('aria-valuetext', 'year 1, week 17. 43 of 100')
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    stage.pass(0.1)
    expect(chart).toHaveAttribute('aria-valuetext', 'year 1, week 13. 33 of 100')
    for (const key of ['jobs', 'pay', 'food', 'rent', 'saved', 'mood']) {
      sheet.querySelector(`[data-v="${key}"]`).click()
      const value = sheet.querySelector('.cut b').textContent
      const unit = key === 'jobs' || key === 'mood' ? ' of 100' : ''
      expect(chart).toHaveAttribute('aria-valuenow', '12')
      expect(chart).toHaveAttribute('aria-valuetext', `year 1, week 13. ${value}${unit}`)
    }
  } finally {
    stage.close()
    history.replaceState(null, '', before)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}, 60_000)
