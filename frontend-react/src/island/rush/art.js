// Overhead street art. Paint fields, lanes, trees and masonry only when
// the map or scale changes. Traffic and lights have their own clock.
import { clamp, ease, lerp, ramp } from '../view/core.js'
import { disc, mixh, rnd, rr, SICK } from '../view/kit.js'
import { mini } from '../view/folk.js'

const C3 = {
  ground: ['#54708c', '#3f5644', '#6b7c37'],
  soft: ['#617d99', '#486049', '#7a8a3f'],
  lane: ['#8597ad', '#77756a', '#a8935f'],
  kerb: ['#6d829b', '#5f6457', '#8b8148'],
  dirt: ['#93a6bb', '#7d745c', '#b39a62'],
  leaf: ['#a9c1d4', '#5b8a63', '#93b84a'],
  leaf2: ['#8ba7bf', '#446f52', '#6f9a3c'],
  pave: ['#7c90a8', '#7f7c70', '#b3a071'],
  water: ['#9ab7cd', '#3a6f7e', '#3193a3'],
  wave: ['#b7cee0', '#4d8796', '#58aebb'],
  sand: ['#b6c6d6', '#a3966f', '#dcc084'],
  crop: ['#6f8aa6', '#7c7a45', '#c2a446'],
  crop2: ['#64809c', '#5d6b41', '#93973d'],
  soil: ['#5c7690', '#5d5443', '#8a7440'],
}
const COATS_ = ['#f3e5c8', '#dba777', '#a9b98a', '#93adc0', '#d2937f', '#c2a9bf', '#e6ca78', '#f0d5bd'],
  shade = 'rgba(10,18,22,.3)'
const SKIN = ['#f3c9a4', '#d9a27a', '#a86f4c', '#7b4d36']
const blob = (c, P_, r = 14) => {
  c.beginPath()
  const n = P_.length
  for (let i = 0; i < n; i++) {
    const a = P_[i],
      b = P_[(i + 1) % n]
    i ? 0 : c.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    const d = P_[(i + 2) % n]
    c.arcTo(b[0], b[1], (b[0] + d[0]) / 2, (b[1] + d[1]) / 2, r)
  }
  c.closePath()
}
const line = (c, P_) => {
  c.beginPath()
  c.moveTo(P_[0][0], P_[0][1])
  for (let i = 1; i < P_.length - 1; i++)
    c.quadraticCurveTo(P_[i][0], P_[i][1], (P_[i][0] + P_[i + 1][0]) / 2, (P_[i][1] + P_[i + 1][1]) / 2)
  c.lineTo(P_[P_.length - 1][0], P_[P_.length - 1][1])
}
const ROOF = [
    ['#a9644f', '#86503f'],
    ['#76828c', '#5b666f'],
    ['#b08752', '#8d6b41'],
    ['#8a7291', '#6c5a72'],
    ['#7f8f6b', '#65735a'],
    ['#98766a', '#785c53'],
  ],
  PLAST = ['#e4d2b4', '#d3cfc2', '#ead9b6', '#d9cbd3', '#dfe0c6', '#e6cbb8']
export function house(c, h, snow, tint) {
  const { x, y, t, v, c: ci } = h,
    w = [14.5, 18.5, 24][t],
    d = [9, 11, 12][t],
    f = [5, 6, 10.5][t],
    [a, b] = tint ? [tint, mixh(tint, '#3a1828', 0.22)] : ROOF[ci],
    top = y - d / 2 - f * 0.5,
    x0 = x - w / 2,
    by = y + d / 2 + f * 0.5
  c.fillStyle = shade
  c.beginPath()
  c.moveTo(x0 + w, top + 2)
  c.lineTo(x0 + w + 5, top + 6)
  c.lineTo(x0 + w + 5, by + 1)
  c.lineTo(x0 + 3, by + 1)
  c.lineTo(x0 + 3, by)
  c.lineTo(x0 + w, by)
  c.fill()
  c.fillStyle = PLAST[ci]
  c.fillRect(x0 + 0.8, by - f, w - 1.6, f)
  c.fillStyle = 'rgba(40,24,20,.18)'
  c.fillRect(x0 + 0.8, by - f, w - 1.6, 1.1)
  c.fillStyle = '#4b3a34'
  const dx = v === 1 ? w * 0.24 : 0
  c.fillRect(x + dx - 1.4, by - 3.9, 2.8, 3.9)
  for (const [wx, wy] of wins(h)) {
    c.fillStyle = '#53616b'
    c.fillRect(wx, wy, 2.6, 2.1)
  }
  if (v === 2) {
    c.fillStyle = a
    c.beginPath()
    c.moveTo(x0 - 0.6, top + d)
    c.lineTo(x0 + w * 0.2, top)
    c.lineTo(x0 + w * 0.8, top)
    c.lineTo(x0 + w + 0.6, top + d)
    c.fill()
    c.fillStyle = b
    c.beginPath()
    c.moveTo(x0 + w * 0.8, top)
    c.lineTo(x0 + w + 0.6, top + d)
    c.lineTo(x0 + w * 0.72, top + d)
    c.fill()
  } else {
    c.fillStyle = a
    c.fillRect(x0 - 0.6, top, w + 1.2, d * 0.5)
    c.fillStyle = b
    c.fillRect(x0 - 0.6, top + d * 0.5, w + 1.2, d * 0.5)
    if (v === 1) {
      const g = x0 + w * 0.3
      c.fillStyle = PLAST[ci]
      c.beginPath()
      c.moveTo(g - w * 0.22, by - f)
      c.lineTo(g, top + d * 0.38)
      c.lineTo(g + w * 0.22, by - f)
      c.fill()
      c.strokeStyle = a
      c.lineWidth = 1.5
      c.beginPath()
      c.moveTo(g - w * 0.27, by - f + 0.6)
      c.lineTo(g, top + d * 0.28)
      c.lineTo(g + w * 0.27, by - f + 0.6)
      c.stroke()
    }
  }
  if (snow > 0.02) {
    c.fillStyle = `rgba(240,247,253,${snow * 0.92})`
    v === 2
      ? (c.beginPath(),
        c.moveTo(x0 + 1, top + d * 0.72),
        c.lineTo(x0 + w * 0.2, top),
        c.lineTo(x0 + w * 0.8, top),
        c.lineTo(x0 + w - 1, top + d * 0.72),
        c.fill())
      : c.fillRect(x0 - 0.6, top, w + 1.2, d * (0.42 + snow * 0.3))
  }
  c.fillStyle = '#5b4640'
  c.fillRect(x + w * 0.22, top - 2.4, 2.6, 4.6)
}
const wins = (h) => {
  const w = [14.5, 18.5, 24][h.t],
    f = [5, 6, 10.5][h.t],
    by = h.y + [9, 11, 12][h.t] / 2 + f * 0.5,
    x = h.x,
    L =
      h.v === 1
        ? [
            [x - w * 0.3 - 1.3, by - 3.6],
            [x + w * 0.02 - 1.3, by - 3.6],
          ]
        : [
            [x - w * 0.3 - 1.3, by - 3.6],
            [x + w * 0.3 - 1.3, by - 3.6],
          ]
  if (h.t === 2) L.push([x - w * 0.3 - 1.3, by - 8.2], [x - 1.3, by - 8.2], [x + w * 0.3 - 1.3, by - 8.2])
  return L
}
function tree(c, x, y, r, a, b, snow = 0, kind = 0) {
  c.fillStyle = 'rgba(8,16,18,.26)'
  c.beginPath()
  c.ellipse(x + r * 0.55, y + r * 0.5, r, r * 0.8, 0.5, 0, 7)
  c.fill()
  if (kind === 1) {
    c.fillStyle = b
    c.beginPath()
    c.ellipse(x, y - r * 0.5, r * 0.56, r * 1.4, 0, 0, 7)
    c.fill()
    c.fillStyle = a
    c.beginPath()
    c.ellipse(x - r * 0.14, y - r * 0.7, r * 0.34, r * 1.05, 0, 0, 7)
    c.fill()
  } else if (kind === 2)
    for (let i = 0; i < 3; i++) {
      c.fillStyle = i === 1 ? a : b
      c.beginPath()
      c.moveTo(x - r * (0.95 - i * 0.24), y + r * 0.55 - i * r * 0.62)
      c.lineTo(x, y - r * 0.75 - i * r * 0.5)
      c.lineTo(x + r * (0.95 - i * 0.24), y + r * 0.55 - i * r * 0.62)
      c.fill()
    }
  else {
    disc(c, x, y, r, b)
    disc(c, x + r * 0.5, y - r * 0.1, r * 0.62, b)
    disc(c, x - r * 0.2, y - r * 0.26, r * 0.7, a)
  }
  if (snow > 0.1)
    disc(c, x - r * 0.16, y - r * (kind ? 1 : 0.36), r * (kind ? 0.34 : 0.56) * snow, 'rgba(244,249,255,.85)')
}

export function paint(p, density, m, w, snow) {
  const o = document.createElement('canvas')
  o.width = Math.ceil((p.w + m * 2) * density)
  o.height = Math.ceil((p.h + m * 2) * density)
  const c = o.getContext('2d')
  c.setTransform(density, 0, 0, density, 0, 0)
  c.translate(m, m)
  c.lineJoin = c.lineCap = 'round'
  const K = (n) => ramp(C3[n], w),
    sun = clamp((w - 0.55) / 0.4, 0, 1),
    leaf = K('leaf'),
    leaf2 = K('leaf2'),
    R = (n) => rnd(n * 1.9 + p.seed),
    items = [],
    tr = (x, y, r, k = 0) => items.push({ y: y + r, f: () => tree(c, x, y, r, leaf, leaf2, snow, k) }),
    mixK = p.seed % 3,
    dry = (x, y, g) => p.road(x, y).v > g && p.dry(x, y, 6)
  c.fillStyle = K('ground')
  c.fillRect(-m, -m, p.w + m * 2, p.h + m * 2)
  for (let i = 0; i < 26; i++) {
    c.fillStyle = i % 2 ? K('soft') : ramp(C3.crop2, w)
    c.globalAlpha = 0.32
    c.beginPath()
    c.ellipse(
      -m + R(i) * (p.w + m * 2),
      -m + R(i + 50) * (p.h + m * 2),
      40 + R(i + 9) * 80,
      26 + R(i + 5) * 46,
      R(i) * 3,
      0,
      7,
    )
    c.fill()
  }
  c.globalAlpha = 1
  // fields beyond the last lane
  const field = (P_, n, ang) => {
    c.save()
    blob(c, P_, 16)
    c.fillStyle = [K('crop'), K('crop2'), K('soil'), K('soft')][n % 4]
    c.fill()
    c.clip()
    const [x, y] = P_.reduce((a, q_) => [a[0] + q_[0] / P_.length, a[1] + q_[1] / P_.length], [0, 0])
    c.translate(x, y)
    c.rotate(ang)
    c.strokeStyle = n % 4 === 2 ? 'rgba(255,240,210,.12)' : 'rgba(20,30,12,.16)'
    c.lineWidth = 2
    for (let i = -12; i < 13; i++) {
      c.beginPath()
      c.moveTo(-120, i * 7.5)
      c.quadraticCurveTo(0, i * 7.5 + 5, 120, i * 7.5)
      c.stroke()
    }
    if (snow > 0.1) {
      c.fillStyle = `rgba(236,244,252,${snow * 0.4})`
      c.fillRect(-130, -130, 260, 260)
    }
    c.restore()
  }
  if (m > 20) {
    const X_ = [-112, ...p.xs, p.w + 112],
      Y_ = [-112, ...p.ys, p.h + 112]
    for (let j = 0; j < Y_.length - 1; j++)
      for (let i = 0; i < X_.length - 1; i++) {
        if (i && j && i < X_.length - 2 && j < Y_.length - 2) continue
        const n = i * 5 + j * 3
        if (R(n) > 0.8) continue
        const in_ = 7,
          P_ = [
            [X_[i] + in_, Y_[j] + in_],
            [X_[i + 1] - in_, Y_[j] + in_],
            [X_[i + 1] - in_, Y_[j + 1] - in_],
            [X_[i] + in_, Y_[j + 1] - in_],
          ].map((q_) => p.warp(...q_))
        field(P_, n, R(n + 4) * 1.2 - 0.6)
        if (n % 3 === 0)
          for (let u = 0; u < 5; u++)
            tr(lerp(P_[0][0], P_[1][0], R(n + u)), P_[0][1] + 4 + R(u) * 6, 5 + R(u + n) * 3, mixK)
      }
  }
  // water: a river that wanders, or the open sea with a beach
  const a0 = p.isRow ? p.ys : p.xs,
    mid_ = (a0[p.band] + a0[p.band + 1]) / 2,
    span = p.isRow ? p.w : p.h,
    shore = (off) =>
      Array.from({ length: 25 }, (_, i) => {
        const z = -m - 20 + ((span + m * 2 + 40) * i) / 24,
          q_ = p.isRow ? p.warp(z, mid_ + off) : p.warp(mid_ + off, z)
        return q_
      })
  const wash = (P_, wd, col) => {
    line(c, P_)
    c.lineWidth = wd
    c.strokeStyle = col
    c.stroke()
  }
  if (p.coast) {
    const sea = (off) => {
      const L = shore(off),
        e = p.isRow
          ? [
              [p.w + m + 90, p.h + m + 90],
              [-m - 90, p.h + m + 90],
            ]
          : [
              [p.w + m + 90, p.h + m + 90],
              [p.w + m + 90, -m - 90],
            ]
      c.beginPath()
      L.forEach((q_, i) => (i ? c.lineTo(...q_) : c.moveTo(...q_)))
      e.forEach((q_) => c.lineTo(...q_))
      c.closePath()
    }
    sea(-16)
    c.fillStyle = K('sand')
    c.fill()
    sea(-5)
    c.fillStyle = K('wave')
    c.fill()
    sea(0)
    c.fillStyle = K('water')
    c.fill()
  } else {
    wash(shore(0), 40, K('sand'))
    wash(shore(0), 34, K('wave'))
    wash(shore(0), 30, K('water'))
  }
  c.strokeStyle = K('wave')
  c.lineWidth = 1.5
  for (let i = 0; i < (p.coast ? 46 : 34); i++) {
    const q_ = p.isRow
      ? p.warp(-m + R(i) * (p.w + m * 2), mid_ + (p.coast ? 10 + R(i + 7) * 110 : (R(i + 7) - 0.5) * 20))
      : p.warp(mid_ + (p.coast ? 10 + R(i + 7) * 110 : (R(i + 7) - 0.5) * 20), -m + R(i) * (p.h + m * 2))
    c.beginPath()
    if (snow > 0.5) {
      c.moveTo(q_[0], q_[1])
      c.lineTo(q_[0] + 7, q_[1] + 4)
      c.lineTo(q_[0] + 12, q_[1] - 2)
    } else {
      c.moveTo(q_[0], q_[1])
      c.quadraticCurveTo(q_[0] + 5, q_[1] - 3, q_[0] + 10, q_[1])
    }
    c.stroke()
  }
  // paved ground round the shops and the town hall
  const pave = (x, y, rx, ry) => {
    c.beginPath()
    c.ellipse(x, y, rx, ry, 0, 0, 7)
    c.fill()
  }
  c.fillStyle = K('pave')
  c.globalAlpha = 0.62
  pave(p.hall.x, p.hall.y + 4, 47, 40)
  p.lots.forEach(
    (l) =>
      l &&
      (l.max > 40
        ? rr(c, l.cx - l.max / 2 - 7, l.cy - l.max / 2 - 5, l.max + 14, l.max + 14, 16, K('pave'))
        : pave(l.cx, l.cy + 5, 21, 17)),
  )
  c.globalAlpha = 1
  // parks, each its own kind
  p.parks.forEach((g, n) => {
    const cs = g.cells,
      [x, y] = g.c
    if (g.kind === 'field' || g.kind === 'orchard')
      cs.forEach((z, u) => {
        const P_ = z.q.map((q_) => [lerp(q_[0], z.c[0], 0.22), lerp(q_[1], z.c[1], 0.22)])
        g.kind === 'field' ? field(P_, n * 3 + u, 0.2 + R(n + u)) : 0
        if (g.kind === 'orchard')
          for (let a = -2; a < 3; a++)
            for (let b = -2; b < 3; b++) {
              const X_ = z.c[0] + a * 15 + (b % 2) * 5,
                Y_ = z.c[1] + b * 14
              if (dry(X_, Y_, 7)) tr(X_, Y_, 4.6, 0)
            }
      })
    if (g.kind === 'pond') {
      const P_ = Array.from({ length: 11 }, (_, i) => {
        const a = (i / 11) * 6.283,
          r = 23 + R(n * 5 + i) * 8
        return [x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 0.8]
      })
      blob(
        c,
        P_.map((q_) => [x + (q_[0] - x) * 1.18, y + (q_[1] - y) * 1.2]),
        14,
      )
      c.fillStyle = K('sand')
      c.fill()
      blob(c, P_, 14)
      c.fillStyle = K('water')
      c.fill()
      g.pond = P_
    }
    const N_ = { wood: 26, pond: 9, meadow: 6, field: 5, orchard: 3 }[g.kind] * Math.min(2, cs.length)
    for (let i = 0; i < N_; i++) {
      const z = cs[i % cs.length],
        X_ = z.c[0] + (R(i * 7 + n) - 0.5) * 92,
        Y_ = z.c[1] + (R(i * 13 + n) - 0.5) * 84
      if (
        !dry(X_, Y_, 8) ||
        !p.solid.every(([sx, sy, w, h]) => Math.abs(sx - X_) > w + 6 || Math.abs(sy - Y_) > h + 6) ||
        (g.pond && Math.hypot((X_ - x) / 1.3, Y_ - y) < 34)
      )
        continue
      tr(X_, Y_, 5 + R(i + n) * 4.6, g.kind === 'wood' ? (i % 3 ? 2 : 0) : (i + mixK) % 3 === 1 ? 1 : 0)
    }
    if (g.kind === 'meadow' || sun > 0.1)
      for (let i = 0; i < 40; i++) {
        const z = cs[i % cs.length],
          X_ = z.c[0] + (R(i * 3 + n) - 0.5) * 84,
          Y_ = z.c[1] + (R(i * 5 + n) - 0.5) * 78
        if (p.road(X_, Y_).v > 5)
          disc(
            c,
            X_,
            Y_,
            1.3,
            snow > 0.3 ? 'rgba(255,255,255,.5)' : ['#ffd76a', '#ff9d7a', '#fff3d0', '#d9a6d8'][i % 4],
          )
      }
  })
  // lanes: one soft surface, wide on the high street, narrow at the edges, bare earth through the parks
  const out = []
  p.N.forEach((n, i) => {
    const e = p.E.filter((e) => !e.path && (e.a === i || e.b === i))
    if (n.sea || !e.length || m < 20) return
    const dx = n.i === 0 ? -1 : n.i === p.xs.length - 1 ? 1 : 0,
      dy = n.j === 0 ? -1 : n.j === p.ys.length - 1 ? 1 : 0
    if ((dx && dy) || (!dx && !dy) || R(i * 3) > 0.55) return
    out.push({
      w: 9,
      pts: [
        n.p,
        [n.p[0] + dx * 60 + dy * 10, n.p[1] + dy * 60 + dx * 12],
        [n.p[0] + dx * 150 - dy * 10, n.p[1] + dy * 150],
      ],
    })
  })
  const L_ = [...p.E, ...out]
  for (const e of L_) {
    line(c, e.pts)
    if (e.path) {
      c.setLineDash([])
      c.lineWidth = 4
      c.strokeStyle = K('dirt')
      c.globalAlpha = 0.75
      c.stroke()
      c.globalAlpha = 1
    } else {
      c.lineWidth = e.w + 3
      c.strokeStyle = K('kerb')
      c.stroke()
    }
  }
  for (const e of L_)
    if (!e.path) {
      line(c, e.pts)
      c.lineWidth = e.w
      c.strokeStyle = K('lane')
      c.stroke()
    }
  for (const e of p.E)
    if (e.over) {
      const a = e.pts[0],
        b = e.pts[8],
        g = Math.atan2(b[1] - a[1], b[0] - a[0]),
        l = Math.hypot(b[0] - a[0], b[1] - a[1])
      c.save()
      c.translate(a[0], a[1])
      c.rotate(g)
      c.fillStyle = shade
      c.fillRect(l * 0.16, e.w / 2, l * 0.68, 4)
      c.fillStyle = '#a98e6b'
      c.fillRect(l * 0.14, -e.w / 2 - 1.5, l * 0.72, e.w + 3)
      c.strokeStyle = 'rgba(60,40,24,.4)'
      c.lineWidth = 1
      for (let i = 0; i < 9; i++) {
        c.beginPath()
        c.moveTo(l * (0.16 + i * 0.085), -e.w / 2)
        c.lineTo(l * (0.16 + i * 0.085), e.w / 2)
        c.stroke()
      }
      c.fillStyle = '#d8c39b'
      c.fillRect(l * 0.12, -e.w / 2 - 2.5, l * 0.76, 2)
      c.fillRect(l * 0.12, e.w / 2 + 0.5, l * 0.76, 2)
      c.restore()
    }
  // front paths, vegetable beds, hedges and street trees
  p.homes.forEach((h, i) => {
    c.strokeStyle = K('dirt')
    c.globalAlpha = 0.7
    c.lineWidth = 2.4
    c.beginPath()
    c.moveTo(h.x, h.y + 6)
    c.lineTo(h.door.x, h.door.y)
    c.stroke()
    c.globalAlpha = 1
    const gx = h.x + (i % 2 ? 1 : -1) * 15,
      gy = h.y + (h.up ? -11 : 12)
    if (
      h.t &&
      dry(gx, gy, 6) &&
      p.solid.every(
        (z) => Math.abs(z[0] - gx) > z[2] + 5 || Math.abs(z[1] - gy) > z[3] + 4 || (z[0] === h.x && z[1] === h.y),
      )
    ) {
      if (i % 3) tr(gx, gy, 4 + R(i) * 2.6, i % 5 === 1 ? 1 : 0)
      else {
        rr(c, gx - 6, gy - 4, 12, 8, 1.5, K('soil'))
        c.fillStyle = leaf
        for (let u = 0; u < 3; u++) c.fillRect(gx - 5, gy - 3 + u * 2.4, 10, 1.1)
      }
    }
  })
  p.E.forEach((e, n) => {
    if (!e.main || e.over) return
    for (const [i, sd] of [
      [2, 1],
      [4, -1],
      [6, 1],
    ]) {
      const a = e.pts[i],
        b = e.pts[i + 1],
        g = Math.atan2(b[1] - a[1], b[0] - a[0]) + 1.571 * sd,
        X_ = a[0] + Math.cos(g) * 14,
        Y_ = a[1] + Math.sin(g) * 14
      if (dry(X_, Y_, 3) && p.solid.every((z) => Math.abs(z[0] - X_) > z[2] + 4 || Math.abs(z[1] - Y_) > z[3] + 5))
        tr(X_, Y_, 4.4 + R(n + i) * 1.4, p.seed % 2 ? 1 : 0)
    }
  })
  if (snow > 0.1) {
    c.fillStyle = `rgba(236,244,252,${snow * 0.34})`
    for (let i = 0; i < 90; i++) {
      const X_ = -m + R(i * 3.7) * (p.w + m * 2),
        Y_ = -m + R(i * 9.1) * (p.h + m * 2)
      if (p.road(X_, Y_).v < 9) continue
      c.beginPath()
      c.ellipse(X_, Y_, 7 + R(i) * 17, 4 + R(i + 2) * 8, 0, 0, 7)
      c.fill()
    }
  }
  {
    const { x, y } = p.hall
    items.push({
      y: y + 20,
      f: () => {
        c.fillStyle = shade
        c.fillRect(x - 24, y - 6, 58, 34)
        c.fillStyle = '#c9bfa9'
        c.fillRect(x - 29, y + 8, 58, 15)
        c.fillStyle = '#efe7d4'
        c.fillRect(x - 29, y - 17, 58, 26)
        c.fillStyle = 'rgba(80,66,44,.14)'
        c.fillRect(x - 29, y - 4, 58, 13)
        c.fillStyle = '#8d8470'
        for (let i = 0; i < 9; i++) c.fillRect(x - 26 + i * 6.2, y + 11, 2.4, 12)
        c.fillStyle = '#e4dac4'
        c.fillRect(x - 20, y + 23, 40, 2.4)
        disc(c, x, y - 7, 12.5, '#46806f')
        disc(c, x - 3, y - 10, 7, '#69a592')
        disc(c, x, y - 7, 2, '#f3ecdb')
        if (snow > 0.1) {
          c.fillStyle = `rgba(240,247,255,${snow * 0.8})`
          c.fillRect(x - 29, y - 17, 58, 6)
          disc(c, x - 2, y - 12, 7, c.fillStyle)
        }
      },
    })
    ;[
      [-40, 20],
      [40, 20],
      [-40, -14],
      [40, -14],
    ].forEach(([a, b]) => tr(x + a, y + b, 5, 1))
  }
  items.sort((a, b) => a.y - b.y).forEach((i) => i.f())
  c.fillStyle = `rgba(96,150,220,${clamp(0.4 - w, 0, 0.4) * 0.3})`
  c.fillRect(-m, -m, p.w + m * 2, p.h + m * 2)
  c.fillStyle = `rgba(255,176,70,${clamp(w - 0.5, 0, 0.5) * 0.2})`
  c.fillRect(-m, -m, p.w + m * 2, p.h + m * 2)
  return o
}
const GLOW = ['255,206,120', '255,140,186'].map((col) => {
    const o = document.createElement('canvas')
    o.width = o.height = 64
    const c = o.getContext('2d'),
      g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, `rgba(${col},.85)`)
    g.addColorStop(0.35, `rgba(${col},.34)`)
    g.addColorStop(1, `rgba(${col},0)`)
    c.fillStyle = g
    c.fillRect(0, 0, 64, 64)
    return o
  }),
  glow = (c, x, y, r, n, a) => {
    const was = c.globalAlpha
    c.globalAlpha = a
    c.drawImage(GLOW[n], x - r, y - r, r * 2, r * 2)
    c.globalAlpha = was
  }
export const dark = (p) => Math.max(clamp(1 - p / 0.07, 0, 1), ease(clamp((p - 0.8) / 0.14, 0, 1))),
  dusk = (p) => Math.max(0, 1 - Math.abs(p - 0.77) / 0.13)

export function shop(c, lot, a, f, col, snow, night) {
  const r = a.r,
    h = a.h,
    x = lot.cx - r / 2,
    by = lot.cy + r / 2,
    d = r * 0.74,
    ry = by - h - d,
    wall = mixh(mixh(col, '#f4e6cb', 0.55), '#2a2420', 0.12),
    n = Math.max(2, Math.round(r / 9)),
    m = Math.max(1, Math.floor((h - 5) / 8))
  c.fillStyle = wall
  c.fillRect(x, by - h, r, h)
  c.fillStyle = 'rgba(40,24,20,.2)'
  c.fillRect(x, by - h, r, 1.6)
  if (r > 15)
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++) {
        c.fillStyle = night > 0.3 && rnd(i * 3 + j * 7 + f.id) > 0.45 ? '#ffd98c' : 'rgba(58,64,70,.55)'
        c.fillRect(x + ((i + 0.27) * r) / n, by - h + 2.4 + j * 8, (r / n) * 0.46, 4)
      }
  c.fillStyle = '#33292a'
  c.fillRect(lot.cx - 2.4, by - 5.2, 4.8, 5.2)
  if (f.k === 'Food') {
    const s_ = Math.max(4, Math.round(r / 5))
    for (let i = 0; i < s_; i++) {
      c.fillStyle = i % 2 ? '#fbf1dc' : col
      c.fillRect(x + (i * r) / s_, by - 8.4, r / s_ + 0.2, 3.4)
    }
  }
  c.fillStyle = col
  c.fillRect(x - 0.6, ry, r + 1.2, d)
  if (f.k === 'Services') {
    const q_ = Math.max(2, Math.round(r / 12))
    for (let i = 0; i < q_; i++) {
      c.fillStyle = mixh(col, '#ffffff', 0.22)
      c.fillRect(x - 0.6 + (i * (r + 1.2)) / q_, ry, ((r + 1.2) / q_) * 0.42, d)
      c.fillStyle = mixh(col, '#2a1c10', 0.24)
      c.fillRect(x - 0.6 + ((i + 0.86) * (r + 1.2)) / q_, ry, ((r + 1.2) / q_) * 0.14, d)
    }
  } else if (f.k === 'Healthcare') {
    c.fillStyle = '#eef2ea'
    c.fillRect(x - 0.6, ry, r + 1.2, d)
    const e = d * 0.3
    c.fillStyle = col
    c.fillRect(lot.cx - e * 0.3, ry + d / 2 - e, e * 0.6, e * 2)
    c.fillRect(lot.cx - e, ry + d / 2 - e * 0.3, e * 2, e * 0.6)
  } else if (f.k === 'Food') {
    c.fillStyle = mixh(col, '#3a1a14', 0.2)
    c.fillRect(x + r * 0.07, ry + d * 0.1, r * 0.86, d * 0.8)
    c.fillStyle = mixh(col, '#ffffff', 0.1)
    c.fillRect(x + r * 0.11, ry + d * 0.16, r * 0.78, d * 0.68)
    if (r > 26) {
      c.fillStyle = 'rgba(255,248,232,.5)'
      const q_ = Math.max(2, Math.round(r / 15))
      for (let i = 0; i < q_; i++) c.fillRect(x + r * (0.17 + (i * 0.7) / q_), ry + d * 0.28, (r * 0.36) / q_, d * 0.42)
    }
  } else {
    c.fillStyle = mixh(col, '#241a2a', 0.22)
    c.fillRect(x - 0.6, ry + d / 2, r + 1.2, d / 2)
  }
  if (snow > 0.1) {
    c.fillStyle = `rgba(240,247,255,${snow * 0.7})`
    c.fillRect(x - 0.6, ry, r + 1.2, d * 0.16)
    c.fillRect(x - 0.6, ry, r * 0.06, d)
    c.fillRect(x + r * 0.3, ry + d * 0.7, r * 0.55, d * 0.14)
  }
  c.globalAlpha = 1
}

export function traveller(c, a, h, k, z, poor) {
  const x = a.x,
    y = a.y,
    step = a.way ? a.d * 0.42 : 0,
    coat = poor ? SICK : COATS_[h.id % COATS_.length]
  if (a.way && a.mode === 2) {
    const l = z * 1.05,
      w = z * 0.58
    c.save()
    c.translate(x, y)
    c.fillStyle = shade
    c.beginPath()
    c.ellipse(1.4, 1.8, l * 0.56, w * 0.6, a.g, 0, 7)
    c.fill()
    c.rotate(a.g)
    rr(c, -l / 2, -w / 2, l, w, w * 0.3, coat)
    rr(c, -l * 0.26, -w * 0.4, l * 0.5, w * 0.8, w * 0.2, '#2c3a44')
    rr(c, -l * 0.2, -w * 0.36, l * 0.3, w * 0.72, w * 0.16, mixh(coat, '#ffffff', 0.25))
    c.restore()
    return
  }
  c.fillStyle = 'rgba(8,16,18,.3)'
  c.beginPath()
  c.ellipse(x + z * 0.1, y, z * 0.26, z * 0.1, 0, 0, 7)
  c.fill()
  if (a.way && a.mode === 1) {
    const f = Math.cos(a.g) < 0 ? -1 : 1
    c.strokeStyle = '#1d2a2e'
    c.lineWidth = z * 0.07
    for (const s of [-1, 1]) {
      c.beginPath()
      c.arc(x + s * z * 0.27, y - z * 0.17, z * 0.17, 0, 7)
      c.stroke()
    }
    c.save()
    c.translate(x - f * z * 0.04, y - z * 0.2)
    c.rotate(f * 0.2)
    rr(c, -z * 0.13, -z * 0.48, z * 0.26, z * 0.46, z * 0.11, coat)
    disc(c, f * z * 0.03, -z * 0.6, z * 0.14, SKIN[h.id % 4])
    c.restore()
    return
  }
  if (z > 9) return mini(c, x, y, z, h, k, step)
  rr(c, x - z * 0.19, y - z * 0.6, z * 0.38, z * 0.6, z * 0.16, coat)
  disc(c, x, y - z * 0.72, z * 0.2, SKIN[h.id % 4])
}

export function lights(c, pl, p, lit, S, M) {
  const night = dark(p)
  const du = dusk(p)
  if (du > 0) {
    c.fillStyle = `rgba(255,150,80,${0.1 * du})`
    c.fillRect(-M * 2, -M * 2, pl.w + M * 4, pl.h + M * 4)
  }
  if (night > 0) {
    c.fillStyle = `rgba(14,20,46,${0.56 * night})`
    c.fillRect(-M * 2, -M * 2, pl.w + M * 4, pl.h + M * 4)
    for (const e of pl.E)
      if (e.main && !e.over) {
        const l = e.pts[4]
        glow(c, l[0], l[1], 27, 0, 0.62 * night)
        disc(c, l[0], l[1], 1.6, `rgba(255,232,180,${0.9 * night})`)
      }
    for (const { home: hm, h, poor } of lit) {
      if (!poor && p > 0.94 + rnd(h.i * 9) * 0.1) continue
      const col = poor ? SICK : '#ffdd92'
      c.globalAlpha = night
      glow(c, hm.x, hm.y + 7, 17, poor ? 1 : 0, 0.6 * night)
      c.fillStyle = col
      for (const [a, b] of wins(hm)) c.fillRect(a - 0.4, b - 0.3, 3.4, 2.8)
      c.globalAlpha = 1
    }
    for (const { lot, a } of S)
      if (a.r > 23) {
        glow(c, lot.cx, lot.cy + a.r * 0.55, a.r * 0.8, 0, 0.5 * night)
      }
  }
}
