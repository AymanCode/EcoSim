import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// A painter that takes everything and draws nothing, so the whole view can run without a screen.
const lost = vi.fn()
const answers = {
  getExtension: () => ({ loseContext: lost }),
  getProgramParameter: () => 1,
  getShaderParameter: () => 1,
  getActiveUniform: () => ({ name: 'uVP', type: 0, size: 1 }),
  checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
  getShaderInfoLog: () => '',
  getProgramInfoLog: () => '',
  measureText: (s) => ({ width: String(s).length * 8 }),
  getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
}
const painter = (canvas) =>
  new Proxy(
    { canvas },
    {
      get: (o, k) =>
        k in o
          ? o[k]
          : (answers[k] ?? (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => ({ addColorStop() {} }))),
      set: (o, k, v) => ((o[k] = v), true),
    },
  )

let frames, listeners, observers, now
const step = async (n) => {
  for (let i = 0; i < n; i++) {
    now += 16
    const L = [...frames.values()]
    frames.clear()
    L.forEach((fn) => fn(now))
    await new Promise((r) => setTimeout(r, 0))
  }
}
// Draws until the water has lifted.
const settled = (host) =>
  vi.waitFor(
    async () => {
      await step(5)
      expect(host.querySelector('.island.waiting')).toBeNull()
    },
    { timeout: 40_000, interval: 5 },
  )

beforeEach(() => {
  let id = 0
  frames = new Map()
  listeners = 0
  observers = 0
  now = 1000
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('requestAnimationFrame', (fn) => (frames.set(++id, fn), id))
  vi.stubGlobal('cancelAnimationFrame', (i) => frames.delete(i))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        observers++
      }
      disconnect() {
        observers--
      }
    },
  )
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      rect() {}
      closePath() {}
      bezierCurveTo() {}
    },
  )
  vi.stubGlobal('fetch', async (url) => ({
    ok: true,
    json: async () => JSON.parse(readFileSync(`public${url}`, 'utf8')),
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
    return (this.painter_ ||= painter(this))
  })
  const add = window.addEventListener
  vi.spyOn(window, 'addEventListener').mockImplementation(function (type, fn, o) {
    listeners++
    o?.signal?.addEventListener('abort', () => listeners--)
    return add.call(window, type, fn, o)
  })
  lost.mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  location.hash = ''
  document.body.innerHTML = ''
})

describe('mountIsland', () => {
  test('browses every open shop and returns to Business at the same week', async () => {
    const { mountIsland } = await import('../mount.js')
    const { T } = await import('../towns.js')
    const { alive, eco, sells } = await import('../kit.js')
    const host = document.body.appendChild(document.createElement('div'))
    const find = (s) => host.querySelector(s)
    const before = location.href
    history.replaceState(null, '', '/#halden')
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(600)
    const view = mountIsland(host)
    try {
      await settled(host)
      const key = (node, key) => node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      for (const k of ['Home', 'PageUp', 'PageUp']) key(find('.trk'), k)
      await step(3)
      const lens = () => find('[data-q="biz"]')
      lens().click()
      const action = find('#explore-action')
      expect(action).toHaveAccessibleName(/^Visit /)
      const expected = T('halden').firms.filter((f) => sells(f) && alive(f, 29))
      expect(expected).toHaveLength(29)
      const first = action.textContent
      key(action, 'ArrowLeft')
      expect(action.textContent).not.toBe(first)
      key(action, 'ArrowRight')
      action.click()
      const original = eco.sel.f
      const seen = new Set()
      for (let i = 0; i < expected.length; i++) {
        expect(find('.shead h2')).toHaveTextContent(eco.sel.f.n)
        seen.add(eco.sel.f.id)
        find('#sheet [aria-label="Next business"]').click()
      }
      expect(seen).toEqual(new Set(expected.map((f) => f.id)))
      expect(eco.sel.f).toBe(original)
      expect(eco.trail).toHaveLength(0)
      const next = find('#sheet [aria-label="Next business"]')
      expect(next).toHaveFocus()
      key(next, 'Escape')
      await step(3)
      expect(action).toHaveFocus()
      expect(lens()).toHaveAttribute('aria-pressed', 'true')
      expect(view.clock.t).toBe(116)
    } finally {
      view.dispose()
      history.replaceState(null, '', before)
    }
  }, 60_000)

  test('explores a named town and keeps the stop and paused week across both maps and Back', async () => {
    const { mountIsland } = await import('../mount.js')
    const { avg, money } = await import('../core.js')
    const { eco } = await import('../kit.js')
    const host = document.body.appendChild(document.createElement('div'))
    const find = (selector) => host.querySelector(selector)
    const before = location.href
    history.replaceState(null, '', '/#places')
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(600)
    const view = mountIsland(host)
    const key = (node, key) => node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    try {
      await settled(host)
      const action = find('#explore-action')
      expect(action).toHaveAccessibleName('Enter Halden')
      expect(action).toHaveAccessibleDescription(money(avg('halden', 'pay', view.clock.t)) + ' typical weekly pay')
      find('[aria-label="Previous town"]').click()
      expect(action).toHaveAccessibleName('Enter Saltmere')
      key(action, 'ArrowRight')
      find('[aria-label="Next town"]').click()
      expect(action).toHaveAccessibleName('Enter Port Verity')
      expect(find('[data-featured]').dataset.town).toBe('verity')
      key(find('.trk'), 'Home')
      await step(4)
      expect(action).toHaveAccessibleDescription(money(avg('verity', 'pay', 12)) + ' typical weekly pay')
      action.focus()
      action.click()
      await step(6)
      expect(action).toHaveAccessibleName(/^Meet /)
      expect(action).toHaveFocus()
      action.click()
      await step(3)
      expect(find('#sheet.on h2')).toHaveTextContent(eco.sel.h.name)
      expect(find('.shead .x')).toHaveFocus()
      key(find('.shead .x'), 'Escape')
      await step(3)
      expect(action).toHaveFocus()
      const trends = find('#more')
      expect(trends).toHaveTextContent('Town trends')
      expect(trends).toHaveAccessibleName('How the town is doing')
      trends.click()
      await step(3)
      expect(find('#sheet.on h2')).toHaveTextContent('How Port Verity is doing')
      find('.shead .x').click()
      await step(3)
      expect(trends).toHaveFocus()
      find('[aria-label="Next stop"]').click()
      expect(action).toHaveAccessibleName(/^Visit /)
      const shop = action.textContent
      find('[aria-label="2D map"]').click()
      await settled(host)
      expect(find('#explore-action').textContent).toBe(shop)
      expect(view.clock.t).toBe(12)
      expect(view.clock.on).toBe(false)
      find('#back').click()
      await step(6)
      expect(find('#explore-action')).toHaveAccessibleName('Enter Port Verity')
      expect(find('[data-featured]').dataset.town).toBe('verity')
      expect(find('[aria-label="2D map"]')).toHaveAttribute('aria-pressed', 'true')
      expect(view.clock.t).toBe(12)
    } finally {
      view.dispose()
      history.replaceState(null, '', before)
    }
  }, 60_000)

  test('a failed shader link releases 3D and offers the same island in 2D', async () => {
    const { mountIsland } = await import('../mount.js')
    const host = document.body.appendChild(document.createElement('div'))
    const messages = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(answers, 'getProgramParameter').mockImplementation((_, key) => key !== 'LINK_STATUS')
    location.hash = '#salt'
    const view = mountIsland(host)
    try {
      await settled(host)
      expect(messages).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/WebGL link failed/) }))
      expect(host.querySelector('#open-map').href).toMatch(/mode=2d#salt$/)
      expect(lost).toHaveBeenCalledOnce()
      expect([frames.size, listeners, observers]).toEqual([0, 0, 0])
    } finally {
      view.dispose()
    }
  })

  test('draws Places once all towns stand and keeps time without painting under setup', async () => {
    const { mountIsland } = await import('../mount.js')
    const gl = await import('../gl.js')
    const islands = await import('../isle.js')
    const host = document.body.appendChild(document.createElement('div'))
    location.hash = '#places'
    const onReady = vi.fn()
    const view = mountIsland(host, { onReady })
    try {
      const draw = gl.GX.scene
      const scene = vi.spyOn(gl.GX, 'scene')
      let completeAtFirstDraw
      scene.mockImplementation(function (...args) {
        completeAtFirstDraw ??= Object.values(islands.Isle.isl).every((i) => i.ready && i.c)
        return draw.apply(this, args)
      })
      await settled(host)
      expect(onReady).toHaveBeenCalledOnce()
      expect(completeAtFirstDraw).toBe(true)
      scene.mockClear()
      host.inert = true
      view.clock.on = true
      const week = view.clock.t
      await step(6)
      expect(scene).not.toHaveBeenCalled()
      expect(view.clock.t).toBeGreaterThan(week)
      host.inert = false
      await step(3)
      expect(scene).toHaveBeenCalled()
      expect(onReady).toHaveBeenCalledOnce()
    } finally {
      view.dispose()
    }
    expect([frames.size, listeners, observers]).toEqual([0, 0, 0])
  }, 60_000)

  test('2D opens the same town and cards without asking for a graphics context or spinning when still', async () => {
    const { mountIsland } = await import('../mount.js')
    const { eco } = await import('../kit.js')
    const host = document.body.appendChild(document.createElement('div'))
    const before = location.href
    history.replaceState(null, '', '?view=island&mode=2d#halden')
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 800)
    vi.stubGlobal('matchMedia', (query) => ({
      get matches() {
        return query.includes('prefers-reduced-motion') || (innerWidth >= 660 && innerHeight <= 540)
      },
    }))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      width: innerWidth, height: innerHeight,
    }))
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(620)
    const m = mountIsland(host)
    try {
      await settled(host)
      expect(eco.hits.some((hit) => hit.kind === 'person')).toBe(true)
      expect(host.querySelector('#say').textContent).toContain('1,000')
      host.querySelector('#more').click()
      await step(6)
      expect(host.querySelector('#sheet h2').textContent).toContain(eco.sel.h.name)
      expect(host.querySelector('.trip').textContent).toContain('Route to')
      const selected = eco.sel.h
      for (const [w, h] of [[390, 844], [844, 390], [390, 844]]) {
        vi.stubGlobal('innerWidth', w)
        vi.stubGlobal('innerHeight', h)
        window.dispatchEvent(new Event('resize'))
        await step(6)
        expect(eco.sel.h).toBe(selected)
        expect(host.querySelector('#sheet.on h2').textContent).toContain(selected.name)
      }
      host.querySelector('.shead .x').click()
      for (const kind of ['shop', 'hall']) {
        // Closing a card restores the full map and its hit targets on the next paint.
        await step(6)
        const target = eco.hits.find((hit) => hit.kind === kind)
        expect(target).toBeDefined()
        eco.dig(target)
        await step(6)
        expect(host.querySelector('#sheet.on h2')).toBeTruthy()
        host.querySelector('.shead .x').click()
      }
      await step(10)
      expect(frames.size).toBe(0)
      expect(new Set(HTMLCanvasElement.prototype.getContext.mock.calls.map(([kind]) => kind))).toEqual(new Set(['2d']))
    } finally {
      m.dispose()
      history.replaceState(null, '', before)
    }
    expect([frames.size, listeners, observers]).toEqual([0, 0, 0])
  }, 60_000)

  test('opens a place, looks into it, and leaves nothing running when it closes', async () => {
    const { mountIsland } = await import('../mount.js'),
      { eco } = await import('../kit.js'),
      host = document.body.appendChild(document.createElement('div')),
      onReady = vi.fn()
    location.hash = '#salt'
    const m = mountIsland(host, { onReady })
    expect(host.querySelector('.water')).not.toBeNull()
    await settled(host)
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(host.querySelector('#h1').textContent).toContain('Saltmere')

    const id = 'salt',
      t = m.towns.get(id),
      shop = t.firms.find((f) => f.k === 'Food' && !f.z.includes('x') && f.from_ === 0)
    for (const z of [{ town: 1 }, { f: shop }, { h: t.hh[3] }, { home: 2 }, { hall: 1 }, { beach: 1 }, { care: 1 }]) {
      eco.dig({ ...z, id })
      await step(3)
      expect(host.querySelector('#sheet').classList.contains('on')).toBe(true)
      host.querySelector('.shead .x').click()
    }

    // more people, chosen with the button in the corner
    host.querySelector('#many').click()
    const more = [...host.querySelectorAll('#sizes button')].find((b) => +b.dataset.n > t.hh.length)
    expect(() => more.onclick()).not.toThrow()
    expect(host.querySelector('#many b').textContent).toBe((+more.dataset.n).toLocaleString('en-US'))

    m.dispose()
    expect(host.children).toHaveLength(0)
    expect(lost).toHaveBeenCalledTimes(1)
    expect([frames.size, listeners, observers]).toEqual([0, 0, 0])
  }, 60_000)

  test('survives being opened twice in a row, as React does while developing', async () => {
    const { mountIsland } = await import('../mount.js'),
      host = document.body.appendChild(document.createElement('div'))
    location.hash = '#salt'
    mountIsland(host).dispose()
    const m = mountIsland(host)
    await settled(host)
    expect(host.querySelectorAll('.island')).toHaveLength(1)
    expect(host.querySelector('#h1').textContent).toContain('Saltmere')
    m.dispose()
    expect([frames.size, listeners, observers]).toEqual([0, 0, 0])
  }, 60_000)
})
