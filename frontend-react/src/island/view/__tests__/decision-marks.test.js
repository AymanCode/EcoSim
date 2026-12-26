import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let clock, bar, host, slider, lease, close
beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const core = await import('../core.js')
  const { openLease, closeLease } = await import('../lease.js')
  lease = openLease()
  close = closeLease
  clock = core.clock
  clock.reset()
  host = document.createElement('div')
  document.body.replaceChildren(host)
  bar = core.timebar(host)
  slider = host.querySelector('[role="slider"]')
  Object.defineProperty(slider, 'clientWidth', { value: 400 })
  clock.set(19, true)
})
afterEach(() => {
  close(lease)
  vi.unstubAllGlobals()
})

it('keeps a dense group readable and announces each decision on the week slider', () => {
  bar.marks([{ t: 19, kept: true }, { t: 20 }, { t: 21 }, { t: 100 }, { t: 157 }])
  bar.draw()
  expect(host).toHaveTextContent('Hall decisions')
  expect(host.querySelectorAll('.mk i')).toHaveLength(2)
  expect(slider).toHaveAccessibleDescription(/4 .*decisions/i)
  expect(slider).toHaveAttribute('aria-valuetext', expect.stringMatching(/week 20.*no rule changed/i))
  slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
  bar.draw()
  expect(clock.t).toBe(20)
  expect(slider).toHaveAttribute('aria-valuetext', expect.stringMatching(/week 21.*decision/i))
  expect(slider.getAttribute('aria-valuetext')).not.toMatch(/no rule changed/i)
  slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  bar.draw()
  expect(clock.t).toBe(24)
  expect(slider).toHaveAttribute('aria-valuetext', 'Year 1, week 25')
  expect(host.querySelectorAll('button')).toHaveLength(2)
})

it('updates at the live edge and clears the key and announcement on a route change', () => {
  bar.marks([{ t: 157 }])
  bar.draw()
  expect(host).not.toHaveTextContent('Hall decisions')
  clock.live = clock.t = 157
  bar.draw()
  expect(host).toHaveTextContent('Hall decisions')
  expect(slider.getAttribute('aria-valuetext')).toMatch(/decision/i)
  bar.marks([])
  bar.draw()
  expect(host).not.toHaveTextContent('Hall decisions')
  expect(slider).not.toHaveAttribute('aria-describedby')
  expect(slider).toHaveAttribute('aria-valuetext', 'Year 4, week 2')
})
