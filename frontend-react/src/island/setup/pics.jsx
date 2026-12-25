import { useEffect, useRef } from 'react'

// The small drawings that stand for a rule, on a 32 by 32 square. Each takes `v`, how far the rule goes:
// 0 to 1 along its scale (a tax takes its real share, so 0.15 cuts 15% out of the coin). Without `v` the
// drawing is the plain sign for the rule, as used in lists.
const GOLD = '#f7cf6b', RED = '#ff7d66', LOOK = '#b9d2ff', DARK = '#12303a'

const lerp = (a, b, t) => a + (b - a) * t
const part = (v, from, to) => Math.max(0, Math.min(1, (v - from) / (to - from)))
const rr = (c, x, y, w, h, r, col) => {
  c.beginPath()
  c.roundRect(x, y, w, h, Array.isArray(r) ? r : Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2))
  c.fillStyle = col
  c.fill()
}
const disc = (c, x, y, r, col) => {
  c.beginPath()
  c.arc(x, y, Math.max(0, r), 0, 7)
  c.fillStyle = col
  c.fill()
}
const trace = (c, pts) => {
  c.beginPath()
  pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)))
}
const line = (c, pts, col, w = 2) => {
  c.strokeStyle = col
  c.lineWidth = w
  c.lineCap = c.lineJoin = 'round'
  trace(c, pts)
  c.stroke()
}
const poly = (c, pts, col) => {
  trace(c, pts)
  c.closePath()
  c.fillStyle = col
  c.fill()
}
const coin = (c, x, y, r) => {
  if (r < 0.3) return
  disc(c, x, y, r, '#a86f16')
  disc(c, x, y - r * 0.1, r * 0.88, '#f7c440')
  c.strokeStyle = '#c98d22'
  c.lineWidth = r * 0.16
  c.beginPath()
  c.arc(x, y - r * 0.1, r * 0.5, 0, 7)
  c.stroke()
}
// Coins lying flat on each other. The last one drops in as n passes a whole number.
const stack = (c, x, y, n, w = 13, h = 5) => {
  for (let i = 0; i < Math.ceil(n - 1e-6); i++) {
    const landed = Math.min(1, n - i), top = y - (i + 1) * (h - 0.8) - (1 - landed) * 7
    c.globalAlpha = Math.min(1, landed * 2)
    rr(c, x, top, w, h, h / 2, '#a86f16')
    rr(c, x, top, w, h * 0.7, h * 0.35, '#f7c440')
  }
  c.globalAlpha = 1
}
const shop = (c, x, y, w) => {
  const h = w * 0.62, s = w / 5
  rr(c, x, y - h, w, h, w * 0.05, '#f3e3c6')
  rr(c, x + w * 0.56, y - h * 0.62, w * 0.26, h * 0.62, 1, '#5a4132')
  rr(c, x + w * 0.14, y - h * 0.6, w * 0.3, h * 0.34, 1, '#8cd0e0')
  for (let i = 0; i < 5; i++) {
    rr(c, x - w * 0.04 + i * s * 1.08, y - h * 1.3, s * 1.1, h * 0.46, [0, 0, s * 0.5, s * 0.5], i % 2 ? '#fff6e4' : '#e8644f')
  }
}
const bust = (c, x, y, z, coat) => {
  rr(c, x - z * 0.42, y - z * 0.62, z * 0.84, z * 0.62, [z * 0.36, z * 0.36, z * 0.08, z * 0.08], coat)
  disc(c, x, y - z * 0.82, z * 0.3, '#e6b48a')
  c.fillStyle = '#4a3226'
  c.beginPath()
  c.arc(x, y - z * 0.86, z * 0.31, Math.PI, 0)
  c.fill()
}
const bulb = (c, x, y, z) => {
  c.save()
  c.translate(x, y)
  c.scale(z, z)
  disc(c, 0, -17, 10, '#ffe38a')
  rr(c, -4, -9, 8, 5, 1, '#ffe38a')
  rr(c, -4, -5, 8, 5, 1.5, '#b9ccd0')
  c.restore()
}
// A coin with the tax cut out of it, in red.
const slice = (c, share = 0.207) => {
  const x = 17, y = 14, r = 12, out = share > 0.002 ? 1 : 0, mid = -0.8, half = share * Math.PI, a = mid - half, b = mid + half
  const cake = (px, py, pr, from, to, col) => {
    c.beginPath()
    if (out) c.moveTo(px, py)
    c.arc(px, py, pr, from, to)
    c.closePath()
    c.fillStyle = col
    c.fill()
  }
  cake(x, y + 1.6, r, b, a + Math.PI * 2, '#a86f16')
  cake(x, y, r, b, a + Math.PI * 2, '#f7c440')
  if (out) cake(x + 2.6, y - 2.6, r * 0.98, a, b, RED)
}
const hat = c => {
  c.fillStyle = '#f7c440'
  c.beginPath()
  c.arc(16, 22, 11, Math.PI, 0)
  c.fill()
  rr(c, 13.4, 8.5, 5.2, 13, 2.2, '#ffe08a')
  rr(c, 7.4, 13.5, 2, 8, 1, '#d99a25')
  rr(c, 22.6, 13.5, 2, 8, 1, '#d99a25')
  rr(c, 2, 21, 28, 5, 2.5, '#e8ab30')
}
const home = (c, x, y, w) => {
  const h = w * 0.5
  rr(c, x + w * 0.1, y - h, w * 0.8, h, 1, '#fff1cf')
  poly(c, [[x + w / 2, y - h - w * 0.42], [x + w, y - h + w * 0.05], [x, y - h + w * 0.05]], '#c96a4a')
  rr(c, x + w * 0.56, y - h * 0.72, w * 0.2, h * 0.72, 0.8, '#5a4132')
  rr(c, x + w * 0.22, y - h * 0.72, w * 0.22, h * 0.4, 0.8, '#8cd0e0')
}
// The red bar that holds a price down, and what sits under it. It comes down as the limit gets tighter.
const press = (c, v, under) => {
  const low = v === undefined ? 0 : lerp(-7, 4.5, v), squash = v === undefined ? 0 : Math.max(0, low)
  c.save()
  c.translate(16, 30)
  c.scale(1 + squash * 0.012, 1 - squash / 22)
  c.translate(-16, -30)
  under(c)
  c.restore()
  rr(c, 1.5, 2 + low, 29, 4.4, 2, RED)
}

const DRAW = {
  'Tax on pay': (c, v) => { slice(c, v); bust(c, 7.5, 31, 13, LOOK) },
  'Tax on profits': (c, v) => { slice(c, v); shop(c, 1, 30.5, 14.5) },
  'Tax on new ideas': (c, v) => { slice(c, v); bulb(c, 7, 30, 0.62) },
  'Tax on land': (c, v = 0.34) => {
    poly(c, [[1, 23.5], [16, 16], [31, 23.5], [31, 26], [16, 33], [1, 26]], '#8a5a34')
    poly(c, [[1, 23], [16, 15.5], [31, 23], [16, 30.5]], '#4fae6c')
    line(c, [[8.5, 19.3], [23.5, 26.7]], '#74cf8e', 1.3)
    line(c, [[23.5, 19.3], [8.5, 26.7]], '#74cf8e', 1.3)
    stack(c, 9.5, 25, v * 6)
  },
  'Public jobs': (c, v) => {
    if (v === undefined) return hat(c)
    if (v > 0.01) {
      c.save()
      c.beginPath()
      c.rect(0, 0, 32, 32)
      c.clip()
      bust(c, 16, 31 + (1 - v) * 24, 25, '#ffe2b8')
      c.restore()
    }
    c.save()
    c.translate(16, lerp(22, 9.2, v))
    c.scale(lerp(1, 0.74, v), lerp(1, 0.74, v))
    c.translate(-16, -22)
    hat(c)
    c.restore()
  },
  'Grocery card': (c, v = 1) => {
    const down = (1 - v) * 13
    c.save()
    c.beginPath()
    c.rect(0, 0, 32, 13)
    c.clip()
    c.save()
    c.translate(21, 8 + down * 1.2)
    c.rotate(0.35)
    rr(c, -2.6, -7, 5.2, 16, 2.6, '#e9b769')
    c.restore()
    disc(c, 11, 9.5 + down, 4.6, '#e8644f')
    for (const [x, y] of [[14, 5], [17.5, 7.5], [15.5, 10]]) disc(c, x, y + down, 3.2, '#5fbf7a')
    c.restore()
    poly(c, [[6, 11], [26, 11], [24.6, 30], [7.4, 30]], '#c8955c')
    poly(c, [[6, 11], [26, 11], [25.7, 14.4], [6.3, 14.4]], '#a97845')
    rr(c, 11, 19, 10, 6.4, 1.2, '#fff6e4')
    rr(c, 11, 20.6, 10, 1.7, 0, '#3f8fa8')
  },
  'Weekly help': (c, v) => {
    if (v !== undefined) stack(c, 15.5, 18, 1 + v * 3, 13, 4.6)
    rr(c, 2, 14 - (v === undefined ? 3 : 0), 25, 18, 2.4, '#fdf2d8')
    const y = v === undefined ? 0 : 3
    line(c, [[3.5, 13 + y], [14.5, 21.5 + y], [25.5, 13 + y]], '#c7a566', 2)
    if (v === undefined) coin(c, 23.5, 9.5, 7.2)
  },
  // The town hall's jar: shut it keeps everything, open the coins spill out to people.
  'Spare money': (c, v = 1) => {
    rr(c, 8, 9, 16, 21, 4, '#8cd0e0')
    rr(c, 9.6, 10.6, 12.8, 17.8, 3, '#d7f0f2')
    for (const [x, y] of [[12.5, 25.5], [19.5, 25.5], [16, 21], [12.4, 17.5], [19.6, 17.2]]) coin(c, x, y, 3.5)
    c.save()
    c.translate(24, 9)
    c.rotate(v * 0.85)
    rr(c, -17.5, -4, 19, 4.6, 1.6, '#c96a4a')
    c.restore()
    if (v < 0.02) return
    c.globalAlpha = v
    coin(c, lerp(15, 4.6, v), lerp(12, 14, v), 3.7)
    coin(c, lerp(15, 9, v), lerp(12, 4.6, v), 3.3)
    coin(c, lerp(15, 4.2, v), lerp(12, 27, v), 3.7)
    c.globalAlpha = 1
  },
  // The town hall's coin covers more of the shop as it pays more of the bill.
  'Shop help': (c, v) => { shop(c, 2.5, 29, 23); coin(c, 24.8, 24, v === undefined ? 6.8 : lerp(0, 8.6, Math.sqrt(v))) },
  'Rescue fund': (c, v) => {
    c.lineWidth = 7
    c.lineCap = 'butt'
    c.strokeStyle = '#fff8ea'
    c.beginPath()
    c.arc(16, 16, 10.4, 0, 7)
    c.stroke()
    c.strokeStyle = '#ee5a45'
    for (let i = 0; i < 4; i++) {
      c.beginPath()
      c.arc(16, 16, 10.4, i * 1.571 + 0.42, i * 1.571 + 1.15)
      c.stroke()
    }
    if (v) coin(c, 16, 16.4, lerp(3, 8.6, v))
  },
  // The gold floor under the lowest pay: it lifts the note as it rises.
  'Minimum wage': (c, v) => {
    const up = v === undefined ? 0 : lerp(-1, 6.5, v)
    rr(c, 2, 8 - up, 28, 16, 2, '#7fcf94')
    c.strokeStyle = '#3d8a55'
    c.lineWidth = 1.6
    c.strokeRect(4.8, 10.8 - up, 22.4, 10.4)
    disc(c, 16, 16 - up, 4, '#3d8a55')
    rr(c, 1.5, 26.4 - up, 29, 3.6 + up, 1.6, GOLD)
  },
  'Price cap': (c, v) => press(c, v, () => {
    poly(c, [[16, 8.6], [25, 14.6], [25, 30], [7, 30], [7, 14.6]], '#fff1cf')
    disc(c, 16, 14, 1.9, '#0f3743')
    c.fillStyle = DARK
    c.font = '700 13px Figtree, system-ui, sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'alphabetic'
    c.fillText('$', 16, 27.6)
  }),
  'Rent cap': (c, v) => press(c, v, () => home(c, 4, 30, 24)),
  'Community life': (c, v = 1) => {
    const z = lerp(0.42, 1, v)
    c.save()
    c.translate(10.8, 29)
    c.scale(z, z)
    c.translate(-10.8, -29)
    rr(c, 9, 15, 3.6, 14, 1, '#8a5a34')
    disc(c, 10.6, 10.5, 8.6, '#4fae6c')
    disc(c, 7.6, 8, 4.6, '#74cf8e')
    c.restore()
    c.globalAlpha = part(v, 0.05, 0.33)
    rr(c, 14.5, 18, 16, 2.6, 1, '#d99a58')
    rr(c, 14.5, 22.4, 16, 2.8, 1, '#e8ab68')
    rr(c, 16, 24, 2.2, 5.4, 0.6, '#6b4d36')
    rr(c, 27, 24, 2.2, 5.4, 0.6, '#6b4d36')
    c.globalAlpha = 1
  },
  // A narrow track that widens into a proper road.
  'Roads and tools': (c, v = 1) => {
    const z = lerp(0.36, 1, v), at = x => 16 + (x - 16) * z
    poly(c, [[at(12), 3], [at(20), 3], [at(30), 29.5], [at(2), 29.5]], v < 0.02 ? '#b08a5e' : '#7d8b92')
    c.globalAlpha = part(v, 0.1, 0.33)
    for (const [y, h, w] of [[5, 4, 1.2], [12, 5, 1.8], [21, 7, 2.6]]) rr(c, 16 - w * z / 2, y, w * z, h, 0.4, '#fff8ea')
    c.globalAlpha = 1
    poly(c, [[24.5, 14], [30.4, 28], [18.6, 28]], '#f58a3c')
    poly(c, [[22.8, 18.2], [26.2, 18.2], [27.6, 21.6], [21.4, 21.6]], '#fff8ea')
    rr(c, 17, 27.4, 15, 2.8, 1, '#d96f24')
  },
  'New technology': (c, v = 1) => {
    for (let i = 0; i < 3; i++) {
      const p = 9.5 + i * 5
      rr(c, p, 3, 3, 26, 1, '#b9ccd0')
      rr(c, 3, p, 26, 3, 1, '#b9ccd0')
    }
    rr(c, 6.5, 6.5, 19, 19, 3, '#2f5f7a')
    rr(c, 11, 11, 10, 10, 2, '#1c4358')
    const w = lerp(0, 5, v)
    if (w > 0.1) rr(c, 16 - w, 16 - w, w * 2, w * 2, 2, '#7ff0d8')
  },

  food: c => {
    disc(c, 11.5, 19.5, 9, '#e8644f')
    disc(c, 20.5, 19.5, 9, '#e8644f')
    rr(c, 9, 20, 14, 9.6, 5, '#e8644f')
    disc(c, 9.4, 16.8, 2.4, '#ff9d8a')
    line(c, [[16, 12], [17.2, 5]], '#8a5a34', 2.4)
    c.save()
    c.translate(21.5, 6.4)
    c.rotate(-0.5)
    c.beginPath()
    c.ellipse(0, 0, 4.8, 2.5, 0, 0, 7)
    c.fillStyle = '#74cf8e'
    c.fill()
    c.restore()
  },
  services: c => {
    line(c, [[9, 3.5], [20.5, 22]], '#d7e6ea', 3.4)
    line(c, [[23, 3.5], [11.5, 22]], '#b9ccd0', 3.4)
    c.lineWidth = 3
    c.strokeStyle = '#5cc1d6'
    for (const x of [9.2, 22.8]) {
      c.beginPath()
      c.arc(x, 25, 4, 0, 7)
      c.stroke()
    }
    disc(c, 16, 14.8, 1.5, DARK)
  },
  housing: c => home(c, 2, 29.5, 28),
  healthcare: c => {
    rr(c, 11, 3, 10, 26, 2.4, '#ff8f9c')
    rr(c, 3, 11, 26, 10, 2.4, '#ff8f9c')
    line(c, [[13.6, 5.6], [13.6, 11]], '#ffd0d5', 1.8)
  },
  all: c => shop(c, 2.6, 29, 27),
}

const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches

function paint(canvas, kind, size, level) {
  const c = canvas.getContext?.('2d')
  if (!c || !DRAW[kind]) return
  const px = Math.round(size * Math.min(3, globalThis.devicePixelRatio || 1))
  if (canvas.width !== px) canvas.width = canvas.height = px
  c.setTransform(px / 32, 0, 0, px / 32, 0, 0)
  c.clearRect(0, 0, 32, 32)
  DRAW[kind](c, level)
}

// One drawing. Give it a `level` and it moves to a new one in a single short motion.
export function Pic({ kind, size = 32, level, className }) {
  const ref = useRef(null)
  const now = useRef({ kind, level })

  useEffect(() => {
    const canvas = ref.current, from = now.current.level, to = level
    let frame = 0
    const show = value => {
      now.current = { kind, level: value }
      paint(canvas, kind, size, value)
    }
    if (now.current.kind !== kind || from === undefined || to === undefined || from === to || still()) {
      show(to)
    } else {
      const start = performance.now()
      const step = time => {
        const t = Math.min(1, Math.max(0, (time - start) / 340))
        show(t < 1 ? lerp(from, to, 1 - (1 - t) ** 3) : to)
        if (t < 1) frame = requestAnimationFrame(step)
      }
      frame = requestAnimationFrame(step)
    }
    return () => cancelAnimationFrame(frame)
  }, [kind, size, level])

  // The price tag is written in the page's own face, which may arrive after the first paint.
  useEffect(() => {
    if (kind !== 'Price cap') return undefined
    let on = true
    document.fonts?.ready?.then(() => on && ref.current && paint(ref.current, kind, size, now.current.level))
    return () => { on = false }
  }, [kind, size])

  return <canvas ref={ref} className={className} aria-hidden="true" style={{ width: size, height: size, display: 'block', flex: 'none' }} />
}

export default Pic
