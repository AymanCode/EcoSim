// The whole island view without a graphics card: drawing goes nowhere, everything else runs as on the page.
// Time moves only when a test moves it.
import { vi } from 'vitest'

const nothing = (known) => {
  const p = new Proxy(
    {},
    {
      get: (_, key) =>
        key in known ? known[key] : typeof key === 'string' && /^[A-Z][A-Z0-9_]+$/.test(key) ? 1 : () => p,
      set: () => true,
    },
  )
  return p
}

// keeps counting from one stage to the next, as a page's clock does
let ms = 1000

export async function openStage() {
  let queue = []
  vi.spyOn(performance, 'now').mockImplementation(() => (ms += 0.01))
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', (fn) => queue.push(fn))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} arc() {} closePath() {} })
  HTMLElement.prototype.setPointerCapture = () => {}
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844,
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (kind) {
    return kind === '2d'
      ? nothing({
          canvas: this,
          measureText: () => ({ width: 10 }),
          getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        })
      : nothing({
          canvas: this,
          getExtension: () => null,
          LINK_STATUS: 0x8b82,
          getProgramParameter: (_, key) => key === 0x8b82 ? true : 0,
          getShaderParameter: () => true,
          isContextLost: () => false,
        })
  })
  vi.spyOn(console, 'error').mockImplementation((...a) => {
    throw new Error(a.join(' '))
  })
  const { mountIsland } = await import('../mount.js'),
    { towns } = await import('../towns.js'),
    { Isle } = await import('../isle.js').then((m) => ({ Isle: () => m.Isle })),
    { Crowd } = await import('../crowd.js').then((m) => ({ Crowd: () => m.Crowd }))
  const host = document.createElement('div')
  document.body.append(host)
  let view = null
  return {
    towns,
    crowd: Crowd,
    show(town) {
      towns.add(town)
      location.hash = town.id
      view = mountIsland(host)
      this.pass(0.1)
      return Isle().isl[town.id]
    },
    // straight to the newest week, without playing up to it
    catchUp(town) {
      view.clock.live = view.clock.t = town.live
    },
    pass(sec, each) {
      for (let n = Math.round(sec * 30); n > 0; n--) {
        ms += 1000 / 30
        const now = queue
        queue = []
        for (const fn of now) fn(ms)
        each?.(ms / 1000)
      }
    },
    close() {
      view?.dispose()
      host.remove()
    },
  }
}
