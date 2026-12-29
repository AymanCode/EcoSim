import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createCells } from '../land/cells.js'
import { Inflate } from '../view/inflate.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('review-finding regressions', () => {
  test('IslandApp keeps the running map mounted and recovers if lazy StartTown chunk fails to load', async () => {
    vi.resetModules()
    const dispose = vi.fn()
    vi.doMock('../view/mountCore.js', () => ({
      mountIslandCore: (host) => {
        const el = document.createElement('div')
        el.dataset.testid = 'live-map'
        host.append(el)
        return { dispose, clock: { onWeek: () => () => {} }, go: vi.fn() }
      },
      register3D: vi.fn(),
    }))
    vi.doMock('../setup/StartTown.jsx', () => {
      throw new Error('ChunkLoadError: network offline')
    })

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { default: IslandApp } = await import('../IslandApp.jsx')
    const { player } = await import('../view/player.js')

    const { container, unmount } = render(<IslandApp />)
    expect(container.querySelector('[data-testid="live-map"]')).not.toBeNull()

    await act(async () => {
      player.setup()
      await Promise.resolve()
      await Promise.resolve()
    })

    // The running map must stay mounted and never be disposed.
    expect(dispose).not.toHaveBeenCalled()
    expect(container.querySelector('[data-testid="live-map"]')).not.toBeNull()
    const closeBtn = await screen.findByRole('button', { name: /close/i })
    fireEvent.click(closeBtn)
    expect(container.querySelector('.start-host')).toBeNull()
    expect(container.querySelector('[data-testid="live-map"]')).not.toBeNull()

    unmount()
    errSpy.mockRestore()
    vi.doUnmock('../view/mountCore.js')
    vi.doUnmock('../setup/StartTown.jsx')
  })

  test('mountIslandCore shows water screen and 1.8s recovery link when 3D renderer stalls', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      setTransform() {},
      clearRect() {},
    })
    const { mountIslandCore } = await import('../view/mountCore.js')
    const host = document.body.appendChild(document.createElement('div'))
    const never = new Promise(() => {})
    const view = mountIslandCore(host, { load3D: () => never })
    try {
      expect(host.querySelector('.island.waiting')).not.toBeNull()
      expect(host.querySelector('.water')).not.toBeNull()
      vi.advanceTimersByTime(1900)
      expect(host.querySelector('.water p')?.textContent).toContain('Open the island in 2D')
    } finally {
      view.dispose()
      vi.unstubAllGlobals()
    }
  })

  test('timebar re-measures pill width when document.fonts.ready resolves after initial draw', async () => {
    vi.resetModules()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    let resolveFonts
    const fontsReady = new Promise((r) => { resolveFonts = r })
    Object.defineProperty(document, 'fonts', { value: { ready: fontsReady }, configurable: true })

    const { openLease, closeLease } = await import('../view/lease.js')
    const { clock, setRoot, timebar } = await import('../view/core.js')
    const lease = openLease()
    const root = document.body.appendChild(document.createElement('div'))
    const host = root.appendChild(document.createElement('div'))
    setRoot(root)
    clock.reset()
    clock.live = 100
    clock.last = 100
    clock.t = 12
    clock.dirty = true

    let pillW = 60
    const tb = timebar(host)
    const trk = host.querySelector('.trk')
    const pill = host.querySelector('.at')
    Object.defineProperty(trk, 'clientWidth', { get: () => 400, configurable: true })
    Object.defineProperty(pill, 'offsetWidth', { get: () => pillW, configurable: true })
    // Place t near the left edge so x = clamp(p/100 * w, h, w - h) clamps to h = pillW / 2.
    clock.t = 0
    tb.draw()
    const leftBefore = pill.style.left

    // Simulate webfont finishing load and widening the pill without resizing track.
    pillW = 140
    clock.dirty = true
    resolveFonts()
    await Promise.resolve()
    await Promise.resolve()
    tb.draw()

    expect(pill.style.left).not.toBe(leftBefore)
    closeLease(lease)
    vi.unstubAllGlobals()
  })

  test('Inflate throws cleanly on empty or truncated deflate streams instead of looping forever', () => {
    expect(() => Inflate('', 4)).toThrow()
    // Zlib header (0x78 0x9c) + truncated dynamic block byte (0x05)
    expect(() => Inflate(btoa(String.fromCharCode(0x78, 0x9c, 0x05)), 8)).toThrow()
    // Zlib header + uncompressed block claiming 100 bytes with none present
    expect(() => Inflate(btoa(String.fromCharCode(0x78, 0x9c, 0x01, 100, 0, 155, 255)), 100)).toThrow()
  })

  test('createCells rejects NaN areas from a zero-area bank instead of reporting off = 0', () => {
    const flatBank = [[0, 0], [1, 0], [2, 0]]
    const cells = createCells(flatBank)
    const gen = cells.solve([[0, 0], [1, 0]], [0, 0], [0.5, 0.5], [[1], [0]])
    let res = gen.next()
    while (!res.done) res = gen.next()
    expect(Number.isFinite(res.value.off)).toBe(false)
  })
})
