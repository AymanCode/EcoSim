// The street plan depends on the town and the screen, never on later weeks.
import { clamp, lerp } from '../view/core.js'
import { rnd } from '../view/kit.js'

const WATER = {
  halden: ['row', 0.5],
  verity: ['row', 1],
  quill: ['col', 0.34],
  brack: ['row', 0.28],
  salt: ['col', 1],
  L: ['row', 0.72],
}
const inPoly = (P_, x, y) => {
  let r = false
  for (let i = 0, j = P_.length - 1; i < P_.length; j = i++) {
    const a = P_[i],
      b = P_[j]
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) r = !r
  }
  return r
}
const segD = (p, a, b) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    u = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1)
  return [Math.hypot(p[0] - a[0] - dx * u, p[1] - a[1] - dy * u), u]
}
const len = (L) => {
  let n = 0
  for (let i = 1; i < L.length; i++) n += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1])
  return n
}
export const SAMPLE = 64
export const STORES = 42

export function streets({ id, seed: townSeed, form }, portrait) {
  const [cols, rows] = portrait ? [5, 7] : [8, 5]
  const places = Object.keys(WATER)
  const shape = id.startsWith('L_') ? 'L' : WATER[id] ? id : WATER[form] ? form : places[townSeed % 5]
  const seed = id.startsWith('L_') ? 41 : id === shape ? places.indexOf(id) * 17 + 5 : townSeed % 10007
  const r = (n) => rnd(n * 1.37 + seed)
  const Wt = WATER[shape] || WATER.L,
    isRow = Wt[0] === 'row',
    band = clamp(Math.round((isRow ? rows : cols) * Wt[1]), 1, isRow ? rows : cols),
    coast = Wt[1] === 1
  const xs = [0],
    ys = [0]
  for (let i = 0; i < cols + (isRow ? 0 : 1); i++) xs.push(xs[i] + (!isRow && i === band ? 62 : 88 + r(i + 3) * 40))
  for (let j = 0; j < rows + (isRow ? 1 : 0); j++) ys.push(ys[j] + (isRow && j === band ? 62 : 88 + r(j + 61) * 36))
  const nx = xs.length,
    ny = ys.length,
    w = xs[nx - 1],
    h = ys[ny - 1],
    [s1, s2, s3, s4] = [1, 2, 3, 4].map((n) => r(n * 91) * 6.28)
  const warp = (x, y) => [
    x + 15 * Math.sin(y / 165 + s1) + 6 * Math.sin(y / 70 + s2),
    y + 14 * Math.sin(x / 150 + s3) + 6 * Math.sin(x / 64 + s4),
  ]
  const wetC = (i, j) => (isRow ? j === band : i === band),
    N = []
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const edge = !i || !j || i === nx - 1 || j === ny - 1,
        bank = isRow ? j === band || j === band + 1 : i === band || i === band + 1
      N.push({
        i,
        j,
        p: warp(
          xs[i] + (edge || bank ? 0 : (r(i * 7 + j * 31) - 0.5) * 30),
          ys[j] + (edge || bank ? 0 : (r(i * 13 + j * 17) - 0.5) * 30),
        ),
        sea: coast && (isRow ? j > band : i > band),
      })
    }
  const at = (i, j) => j * nx + i,
    mj = (() => {
      let b = 0,
        v = 1e9
      ys.forEach((y, j) => {
        const d = Math.abs(y - h * 0.52) + (isRow && (j === band || j === band + 1) ? 60 : 0)
        if (j && j < ny - 1 && d < v) {
          v = d
          b = j
        }
      })
      return b
    })(),
    mi = (() => {
      let b = 0,
        v = 1e9
      xs.forEach((x, i) => {
        const d = Math.abs(x - w * 0.5) + (!isRow && (i === band || i === band + 1) ? 60 : 0)
        if (i && i < nx - 1 && d < v) {
          v = d
          b = i
        }
      })
      return b
    })()
  // cells that hold no water; removing a street joins the two blocks beside it
  const cell = {},
    cells = []
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++)
      if (!wetC(i, j)) {
        const q_ = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)].map((n) => N[n].p),
          c = { i, j, q: q_, c: [q_.reduce((a, p) => a + p[0], 0) / 4, q_.reduce((a, p) => a + p[1], 0) / 4], g: null }
        c.g = { cells: [c] }
        cell[i + ',' + j] = c
        cells.push(c)
      }
  let E = []
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      for (const [di, dj] of [
        [1, 0],
        [0, 1],
      ]) {
        const a = at(i, j),
          b = at(i + di, j + dj)
        if (i + di >= nx || j + dj >= ny || N[a].sea || N[b].sea) continue
        const over = isRow ? dj && j === band : di && i === band,
          A = di ? cell[i + ',' + (j - 1)] : cell[i - 1 + ',' + j],
          B = cell[i + ',' + j]
        E.push({ a, b, over, main: di ? j === mj : i === mi, rim: !A || !B, sides: [A, B] })
      }
  const linked = (L) => {
    const go_ = {}
    for (const e of L) {
      ;(go_[e.a] ||= []).push(e.b)
      ;(go_[e.b] ||= []).push(e.a)
    }
    const all = N.map((n, i) => i).filter((i) => !N[i].sea),
      seen = new Set([all[0]]),
      st = [all[0]]
    while (st.length)
      for (const n of go_[st.pop()] || [])
        if (!seen.has(n)) {
          seen.add(n)
          st.push(n)
        }
    return all.filter((i) => go_[i]).every((i) => seen.has(i))
  }
  let bridges = 0
  ;[...E]
    .map((e, n) => [r(n * 3.3 + 7), e, n])
    .sort((x, y) => x[0] - y[0])
    .forEach(([, e, n]) => {
      if (e.main) return
      if (e.over && bridges < 1) {
        bridges++
        return
      }
      const p = e.over ? 1 : e.rim ? 0.72 : 0.36
      if (r(n * 5.1 + 300) > p) return
      const [A, B] = e.sides
      if (!e.over && A && B && (A.g === B.g || A.g.cells.length + B.g.cells.length > 3)) return
      const L = E.filter((x) => x !== e)
      if (!linked(L)) return
      E = L
      if (!e.over && A && B) {
        const g = A.g
        for (const c of B.g.cells) {
          g.cells.push(c)
          c.g = g
        }
      }
    })
  E.forEach((e, n) => {
    const a = N[e.a].p,
      b = N[e.b].p,
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      l = Math.hypot(dx, dy),
      bend = e.over ? 0 : (r(n * 9.7 + 11) - 0.5) * (e.main ? 12 : 34),
      m = [(a[0] + b[0]) / 2 - (dy / l) * bend, (a[1] + b[1]) / 2 + (dx / l) * bend]
    e.pts = Array.from({ length: 9 }, (_, i) => {
      const t = i / 8
      return [0, 1].map((z) => (1 - t) * (1 - t) * a[z] + 2 * t * (1 - t) * m[z] + t * t * b[z])
    })
    e.w = e.main ? 15 : 10
  })
  const segs = () => E.flatMap((e) => e.pts.slice(1).map((p, i) => [e.pts[i], p, e, i]))
  const S = segs()
  const road = (x, y) => {
    let b = null
    for (const s of S) {
      if (s[2].path || s[2].over) continue
      const [d, u] = segD([x, y], s[0], s[1]),
        v = d - s[2].w / 2
      if (!b || v < b.v) b = { v, d, e: s[2], u: s[3] + u, x: lerp(s[0][0], s[1][0], u), y: lerp(s[0][1], s[1][1], u) }
    }
    return b
  }
  cells.forEach((c) => {
    c.r = road(...c.c).v
    c.d = Math.hypot((c.c[0] - w / 2) / w, (c.c[1] - h / 2) / h) + r(c.i * 7 + c.j * 31) * 0.06
  })
  const byD = [...cells].sort((a, b) => a.d - b.d)
  const pl = {
      id,
      w,
      h,
      N,
      E,
      cells,
      homes: [],
      lots: [],
      parks: [],
      isRow,
      band,
      coast,
      xs,
      ys,
      warp,
      seed,
      solid: [],
    },
    fits = (x, y, hw, hh) => pl.solid.every((s) => Math.abs(s[0] - x) > s[2] + hw || Math.abs(s[1] - y) > s[3] + hh)
  const hc = byD.find((c) => c.r > 40) || byD[0]
  hc.use = 'hall'
  pl.hall = { x: hc.c[0], y: hc.c[1] }
  pl.solid.push([hc.c[0], hc.c[1], 40, 34])
  const gs = [...new Set(cells.map((c) => c.g))]
    .filter((g) => g.cells.every((c) => !c.use))
    .map((g, n) => [
      g,
      g.cells.length * 0.5 + r(n * 7.7 + 40) - (g.cells.reduce((a, c) => a + c.d, 0) / g.cells.length < 0.16 ? 1 : 0),
    ])
    .sort((a, b) => b[1] - a[1])
  let left = Math.round(cells.length * 0.27)
  for (const [g] of gs) {
    if (left <= 0) break
    if (g.cells.length > left + 1) continue
    left -= g.cells.length
    g.cells.forEach((c) => (c.use = 'park'))
    pl.parks.push(g)
  }
  pl.parks.forEach((g, n) => {
    g.kind = ['pond', 'wood', 'field', 'orchard', 'meadow'][(n + seed) % 5]
    const c = g.cells
    if (g.kind === 'pond' && c.some((z) => Math.abs((isRow ? z.j : z.i) - band) < 2)) g.kind = 'wood'
    g.c =
      g.kind === 'pond'
        ? [...c].sort((a, b) => b.r - a.r)[0].c
        : [c.reduce((a, z) => a + z.c[0], 0) / c.length, c.reduce((a, z) => a + z.c[1], 0) / c.length]
    const co = [
      ...new Set(c.flatMap((z) => [at(z.i, z.j), at(z.i + 1, z.j), at(z.i + 1, z.j + 1), at(z.i, z.j + 1)])),
    ].filter((i) => E.some((e) => !e.path && (e.a === i || e.b === i)))
    let best = null
    for (const a of co)
      for (const b of co)
        if (a < b) {
          const d = Math.hypot(N[a].p[0] - N[b].p[0], N[a].p[1] - N[b].p[1])
          if (!best || d > best[0]) best = [d, a, b]
        }
    if (best && g.kind !== 'pond' && c.length === 1) {
      const a = N[best[1]].p,
        b = N[best[2]].p,
        m = [
          g.c[0] * 2 - (a[0] + b[0]) / 2 + (r(n + 5) - 0.5) * 44,
          g.c[1] * 2 - (a[1] + b[1]) / 2 + (r(n + 8) - 0.5) * 44,
        ]
      E.push({
        a: best[1],
        b: best[2],
        path: 1,
        w: 4,
        sides: [],
        pts: Array.from({ length: 9 }, (_, i) => {
          const t = i / 8
          return [0, 1].map((z) => (1 - t) * (1 - t) * a[z] + 2 * t * (1 - t) * m[z] + t * t * b[z])
        }),
      })
    }
  })
  E.forEach((e) => (e.L = len(e.pts)))
  const front = (step, hw, hd, test) => {
    const L = []
    E.forEach((e, n) => {
      if (e.path || e.over) return
      const k = Math.max(1, Math.floor(e.L / step))
      for (let i = 0; i < k; i++)
        for (const side of [-1, 1]) {
          const u = ((i + 0.5 + (r(n * 3 + i * 11 + side) - 0.5) * 0.3) / k) * 8,
            a = Math.floor(u),
            p = e.pts[a],
            q_ = e.pts[Math.min(8, a + 1)],
            dx = q_[0] - p[0],
            dy = q_[1] - p[1],
            l = Math.hypot(dx, dy) || 1,
            nx_ = (-dy / l) * side,
            ny_ = (dx / l) * side,
            off = e.w / 2 + Math.abs(nx_) * hw + Math.abs(ny_) * hd + 3,
            bx = lerp(p[0], q_[0], u - a),
            by = lerp(p[1], q_[1], u - a),
            x = bx + nx_ * off,
            y = by + ny_ * off
          L.push({ x, y, door: { e, u, x: bx, y: by }, up: ny_ < -0.5, n: n * 40 + i * 2 + side })
        }
    })
    return L.map((z) => ({ ...z, cell: cells.find((c) => inPoly(c.q, z.x, z.y)) })).filter((z) => z.cell && test(z))
  }
  // A conservative circle around each building leaves room for travellers
  // on every bend, including the far side of a T junction.
  const clear = (z, radius) => {
    if (!fits(z.x, z.y, radius, radius)) return false
    for (const [a, b, e] of S) {
      if (Math.abs(a[0] - z.x) > radius + 35 || Math.abs(a[1] - z.y) > radius + 35) continue
      if (segD([z.x, z.y], a, b)[0] < e.w / 2 + radius) return false
    }
    return true
  }
  pl.dry = (x, y, r) => {
    const shore = isRow ? ys : xs
    const mid = (shore[band] + shore[band + 1]) / 2
    const offset = isRow ? y - warp(x, mid)[1] : x - warp(mid, y)[0]
    return coast ? offset < -r - 6 : Math.abs(offset) > r + 19
  }
  const usable = (z) => !z.cell.use && pl.dry(z.x, z.y, 24)
  // Reserve the same amount of room even for shops that haven't opened.
  // Only occupied sites get a building. Never spill into a park or water.
  for (const z of front(42, 24, 24, usable).sort((a, b) => a.cell.d - b.cell.d)) {
    if (pl.lots.length >= STORES) break
    if (!clear(z, 23)) continue
    pl.lots.push({ cx: z.x, cy: z.y, door: z.door, max: 38 })
    pl.solid.push([z.x, z.y, 22, 22])
  }
  for (const z of front(28, 15, 15, usable).sort((a, b) => r(a.n) - r(b.n))) {
    if (pl.homes.length >= SAMPLE) break
    if (!clear(z, 14)) continue
    pl.homes.push({
      ...z,
      t: Math.floor(r(z.n + 21) * 3),
      v: Math.floor(r(z.n + 11) * 3),
      c: Math.floor(r(z.n + 22) * 6),
    })
    pl.solid.push([z.x, z.y, 14, 14])
  }
  // the shortest way along the lanes between any two doors
  const G_ = {}
  for (const e of E) {
    if (e.path) continue
    ;(G_[e.a] ||= []).push([e.b, e])
    ;(G_[e.b] ||= []).push([e.a, e])
  }
  const trees = {}
  const tree_ = (s) => {
    if (trees[s]) return trees[s]
    const D = { [s]: 0 },
      from = {},
      open = new Set([s])
    while (open.size) {
      let u = null
      for (const n of open) if (u == null || D[n] < D[u]) u = n
      open.delete(u)
      for (const [v, e] of G_[u] || []) {
        const d = D[u] + e.L * (e.main ? 0.9 : 1)
        if (D[v] == null || d < D[v]) {
          D[v] = d
          from[v] = [u, e]
          open.add(v)
        }
      }
    }
    return (trees[s] = { D, from })
  }
  pl.route = (A, B, off) => {
    const cutE = (d, end) => {
      const { e, u } = d,
        out = [[d.x, d.y]]
      if (end === e.a) for (let i = Math.floor(u); i >= 0; i--) out.push(e.pts[i])
      else for (let i = Math.ceil(u); i < 9; i++) out.push(e.pts[i])
      return out
    }
    let mid_
    if (A.door.e === B.door.e) {
      const [a, b] = [A.door.u, B.door.u],
        P_ = A.door.e.pts
      mid_ = [[A.door.x, A.door.y]]
      if (a < b) for (let i = Math.ceil(a); i <= b; i++) mid_.push(P_[i])
      else for (let i = Math.floor(a); i >= b; i--) mid_.push(P_[i])
      mid_.push([B.door.x, B.door.y])
    } else {
      let best = null
      for (const p of [A.door.e.a, A.door.e.b]) {
        const t = tree_(p)
        for (const q_ of [B.door.e.a, B.door.e.b]) {
          if (t.D[q_] == null) continue
          const x = cutE(A.door, p),
            y = cutE(B.door, q_),
            d = len(x) + t.D[q_] + len(y)
          if (!best || d < best.d) best = { d, p, q_, x, y, t }
        }
      }
      if (!best) return null
      const m = []
      let n = best.q_
      while (n !== best.p) {
        const [u, e] = best.t.from[n]
        m.unshift(e.a === u ? e.pts : [...e.pts].reverse())
        n = u
      }
      mid_ = [...best.x, ...m.flat(), ...best.y.reverse()]
    }
    return smooth(mid_, off)
  }
  pl.road = road
  return pl
}
// Corners are rounded, points are evenly spaced, and people keep to their own side of the lane.
function smooth(P_, off) {
  let L = P_.filter((p, i) => !i || Math.hypot(p[0] - P_[i - 1][0], p[1] - P_[i - 1][1]) > 0.5)
  if (L.length < 2) return null
  for (let n = 0; n < 2; n++) {
    const o = [L[0]]
    for (let i = 0; i < L.length - 1; i++) {
      const a = L[i],
        b = L[i + 1]
      o.push([lerp(a[0], b[0], 0.25), lerp(a[1], b[1], 0.25)], [lerp(a[0], b[0], 0.75), lerp(a[1], b[1], 0.75)])
    }
    o.push(L[L.length - 1])
    L = o
  }
  const T_ = len(L),
    n = Math.max(2, Math.ceil(T_ / 5)),
    R = []
  let i = 1,
    d = 0
  for (let s = 0; s <= n; s++) {
    const want = (T_ * s) / n
    while (i < L.length - 1 && d + Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]) < want) {
      d += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1])
      i++
    }
    const g = Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]) || 1,
      u = clamp((want - d) / g, 0, 1)
    R.push([lerp(L[i - 1][0], L[i][0], u), lerp(L[i - 1][1], L[i][1], u)])
  }
  const Q = R.map((p, s) => {
      const a = R[Math.max(0, s - 2)],
        b = R[Math.min(R.length - 1, s + 2)],
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        l = Math.hypot(dx, dy) || 1,
        z = off * clamp(Math.min(s, R.length - 1 - s) / 5, 0, 1)
      return [p[0] - (dy / l) * z, p[1] + (dx / l) * z]
    }),
    seg = [0]
  for (let s = 1; s < Q.length; s++) seg.push(seg[s - 1] + Math.hypot(Q[s][0] - Q[s - 1][0], Q[s][1] - Q[s - 1][1]))
  return { pts: Q, seg, L: seg[seg.length - 1] }
}
export const along = (q_, d) => {
  const { pts, seg } = q_
  let a = 0,
    b = seg.length - 1
  while (b - a > 1) {
    const m = (a + b) >> 1
    seg[m] <= d ? (a = m) : (b = m)
  }
  const u = clamp((d - seg[a]) / (seg[b] - seg[a] || 1), 0, 1)
  return [
    lerp(pts[a][0], pts[b][0], u),
    lerp(pts[a][1], pts[b][1], u),
    Math.atan2(pts[b][1] - pts[a][1], pts[b][0] - pts[a][0]),
  ]
}
