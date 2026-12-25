// What nobody can walk through, and how to get round it. The outline of everything solid, in map units, kept in small squares so that asking what is near costs almost nothing.
import { City } from './city.js'
import { Crowd } from './crowd.js'
import { Geo } from '../land/geo.js'
import { Land } from './land.js'
import { clamp, lerp } from './core.js'
import { now, rnd } from './kit.js'

export let Solid = null
export const bootSolid = () => (Solid = build())
const build = () => {
  const { U, HALL, CARE, CR, lands } = Land,
    { midY, wig, outR, inside, depth, TAU } = Geo,
    E = 66,
    C = 1.5,
    W = 88,
    PAD = 0.55
  const box = (x, y, w, d, yaw = 0, k = '', o = -1) => ({ x, y, w, d, c: Math.cos(yaw), s: Math.sin(yaw), k, o }),
    disc = (x, y, r, k = '', o = -1) => ({ x, y, w: r, d: -1, c: 1, s: 0, k, o })
  const cell = (x, y) => clamp(Math.floor((y + E) / C), 0, W - 1) * W + clamp(Math.floor((x + E) / C), 0, W - 1)
  const grid = (L) => {
    const G = new Array(W * W)
    for (const b of L) {
      const X = b.d < 0 ? b.w : Math.abs(b.w * b.c) + Math.abs(b.d * b.s),
        Y = b.d < 0 ? b.w : Math.abs(b.w * b.s) + Math.abs(b.d * b.c)
      for (
        let j = clamp(Math.floor((b.y - Y - PAD + E) / C), 0, W - 1);
        j <= clamp(Math.floor((b.y + Y + PAD + E) / C), 0, W - 1);
        j++
      )
        for (
          let i = clamp(Math.floor((b.x - X - PAD + E) / C), 0, W - 1);
          i <= clamp(Math.floor((b.x + X + PAD + E) / C), 0, W - 1);
          i++
        )
          (G[j * W + i] ||= []).push(b)
    }
    return G
  }

  // ---- a home, its garden and its front door
  const BODY = {
    halden: [0, 0, 0.46, 0.5],
    verity: [0, 0, 0.43, 0.48],
    quill: [0, 0.02, 0.52, 0.48],
    brack: [0, 0.06, 0.52, 0.57],
    salt: [0, 0, 0.52, 0.46],
    home: [0, 0.02, 0.49, 0.47],
  }
  const inHome = (h, k, x, z) => {
    const c = Math.cos(h.yaw),
      s = Math.sin(h.yaw)
    return [h.x + (x * c + z * s) * k, h.y + (z * c - x * s) * k]
  }
  function home(I, h, L) {
    const k = (I.hs / U) * 0.92,
      at = (x, z, w, d, n) => L.push(box(...inHome(h, k, x, z), w * k, d * k, h.yaw, n || 'home', h.i)),
      st = I.st
    if (h.segs) {
      const a = h.segs[0]
      at(0, 0, a.W / 2 + 0.03, a.D / 2 + 0.03)
      if (st === 'brack') at(h.wd > 1 ? 0.377 : 0, a.D / 2 + 0.12, 0.12, 0.11, 'stairs')
      return
    }
    at(...(BODY[st] || BODY.home))
    if (st === 'brack') at(0.36, 0.7, 0.14, 0.12, 'stairs')
    if (st === 'salt')
      for (const [x, z, w, d] of [
        [-0.3, 0.64, 0.23, 0.04],
        [0.42, 0.64, 0.1, 0.04],
        [-0.53, 0.55, 0.04, 0.12],
        [0.53, 0.55, 0.04, 0.12],
      ])
        at(x, z, w, d, 'wall')
    if (st === 'quill')
      for (const [x, w] of [
        [-0.24, 0.31],
        [0.46, 0.09],
      ])
        at(x, 0.62, w, 0.04, 'wall')
    if (h.gd > 2) {
      at(-0.66, -0.32, 0.15, 0.2, 'glasshouse')
      at(0.66, 0.2, 0.14, 0.29, 'car')
    } else if (h.gd === 0) at(-0.68, -0.02, 0.03, 0.34, 'washing line')
  }
  // the way in: a spot in front of the door, then the spots to walk through until the wall hides you. The third number is how high the floor is.
  // If the neighbour's steps are in the way, you wait beside them.
  function door(I, room) {
    const D = way(I, room)
    if (D && I.solid) {
      const o = push(I, D[0][0], D[0][1], (I.p / U) * 0.14)
      D[0] = [o[0], o[1], 0]
    }
    return D
  }
  function way(I, room) {
    if (!room) return null
    if (room[0] === 'S') {
      const s = I.by[room[1]]
      if (!s?.box) return null
      const m = (s.m || I.hs) / U,
        x = s.bx + 0.4 * m,
        y = s.by + 0.06 * m
      return [
        [x, y + 0.36 * m, 0],
        [x, y - 0.4 * m, 0],
      ]
    }
    const h = I.homes[room[1]]
    if (!h) return null
    const k = (I.hs / U) * 0.92,
      p = (x, z, u = 0) => [...inHome(h, k, x, z), u * I.hs * 0.92]
    if (h.segs) {
      const a = h.segs[0],
        z = a.D / 2,
        x = h.wd > 1 ? 0.377 : 0
      return I.st === 'brack'
        ? [p(x, z + 0.36), p(x, z + 0.04, 0.3), p(x, z - 0.3, 0.3)]
        : [p(x, z + 0.34), p(x, z - 0.3)]
    }
    return I.st === 'brack'
      ? [p(0.36, 0.92), p(0.36, 0.56, 0.34), p(0.2, 0.42, 0.34), p(0.2, 0, 0.34)]
      : I.st === 'salt'
        ? [p(0.13, 0.8), p(0.2, 0.54), p(0.2, 0.1)]
        : I.st === 'quill'
          ? [p(0.22, 0.78), p(0.2, 0.1)]
          : [p(0.18, 0.78), p(0.18, 0.1)]
  }

  // ---- everything that stands still
  function still(I) {
    const L = [],
      st = I.st,
      G = lands[st],
      u = I.hs / U
    for (const h of I.homes) if (!(h.sk >= 1)) home(I, h, L)
    {
      const z = Land.hallScale(I) / U,
        x = HALL[0],
        y = midY(x) + HALL[1]
      L.push(box(x, y, 1.5 * z, 0.8 * z, 0, 'hall'), box(x, y + 0.95 * z, 0.76 * z, 0.2 * z, 0, 'hall'))
      for (const a of Land.annex(I)) L.push(box(...a, 0, 'hall'))
    }
    {
      const [w, d] = City.ward(I)
      L.push(box(CARE[0], CARE[1] - CR[1] * 0.62, w, d, 0, 'clinic'))
    }
    {
      const z = clamp(I.hs * 1.15, 0.34, 1) / U
      if (I.board) L.push(box(...I.board, 0.66 * z, 0.07 * z, 0.35, 'board'))
    }
    // trees as they are drawn: a trunk, or the whole cone of a pine
    {
      const kd = G.K.kind,
        T_ = I.trees || G.trees
      for (const [i, x, , y, r] of I.tops || []) {
        if (!T_[i]) continue
        const q = r / 0.8,
          top = Math.min(I.p * 1.45, 0.6 * q),
          v = (0.6 * q - top) / (0.31 * q)
        L.push(
          disc(
            x / U,
            y / U,
            Math.min(
              (kd === 'pine'
                ? 0.4 * r
                : kd === 'cypress'
                  ? 0.27 * r
                  : Math.max(0.05 * q, v < 1 ? 0.36 * q * Math.sqrt(1 - v * v) : 0)) / U,
              1.6,
            ),
            'tree',
            i,
          ),
        )
      }
    }
    {
      const a = Land.PIER,
        r = outR(st, a) + 6.2
      L.push(box(Math.cos(a) * r, Math.sin(a) * r, 1.75, 8.6, Math.PI / 2 - a, 'pier'))
    }
    {
      const n = I.slots?.tent || [],
        w = I.tentShare || 1,
        z = (I.p / 0.43) * 0.84 * (I.tentK || 1)
      for (let j = 0; j < n.length; j += w)
        if (n.slice(j, j + w).some((v) => v != null)) {
          const [x, y] = Crowd.camp(I, j)
          L.push(box(x, y - ((0.5 * z) / U) * 0.4, (0.33 * z) / U, (0.4 * z) / U, (rnd(j) - 0.5) * 0.22, 'tent'))
        }
    }
    // hedge round the care garden, open where the footbridge comes in; railings of every bridge
    if (I.span) {
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * TAU,
          x = CARE[0] + Math.cos(a) * CR[0] * 0.84,
          y = CARE[1] + Math.sin(a) * CR[1] * 0.84
        if (Math.abs((x - I.span[0]) * I.span[3] - (y - I.span[1]) * I.span[2]) < 2 && x < CARE[0]) continue
        L.push(
          box(
            x,
            y,
            0.06 / U,
            (TAU / 80) * 0.84 * Math.hypot(CR[0] * Math.sin(a), CR[1] * Math.cos(a)) + 0.06,
            -Math.atan2(Math.sin(a) * CR[0], Math.cos(a) * CR[1]),
            'hedge',
          ),
        )
      }
      const [ax, ay, dx, dy, l] = I.span,
        yaw = Math.atan2(dx, dy)
      for (const e of [-1, 1])
        L.push(box(ax + (dx * l) / 2 + dy * e * 1.12, ay + (dy * l) / 2 - dx * e * 1.12, 0.06, l / 2, yaw, 'rail'))
    }
    for (const X of Crowd.bridges(I))
      for (const e of [-1, 1]) L.push(box(X + e * 1.68, midY(X) + wig(st, X), 0.08, Crowd.REACH + 0.2, 0, 'rail'))
    // one landmark each
    const z = I.landK || 1,
      rim = (a, q) => {
        const r = outR(st, a) * q
        return [Math.cos(a) * r, Math.sin(a) * r]
      }
    if (st === 'verity')
      for (const a of [2.62, 2.98]) L.push(box(...rim(a, 1), (0.46 * z) / U, (0.38 * z) / U, 0, 'crane'))
    if (st === 'quill') L.push(disc(...rim(-2.35, 0.965), (0.63 * z) / U, 'mill'))
    if (st === 'halden')
      Land.SHEDS.forEach((a, i) => {
        const [w, d] = [
          [0.9, 1.15],
          [1.02, 1.25],
          [0.9, 1.15],
        ][i]
        L.push(box(...rim(a, 1.02), ((w / 2) * z) / U, ((d / 2) * z) / U, -0.72, 'boat shed'))
      })
    if (st === 'brack') {
      const X = 44,
        y = midY(X) + wig(st, X),
        k = (z * 1.1) / U
      for (const e of [-1, 1]) L.push(box(X, y - e * 0.72 * k, 0.23 * k, 0.19 * k, 0, 'lock'))
    }
    // the railway: a station house at every stop, and the legs of the line
    if (I.rail) {
      const [a, b] = I.rail,
        R = (x) => midY(x) + 3.4,
        n = Math.round((b - a) / 1.6)
      for (const x of [a + 3.2, HALL[0], b - 3.2]) L.push(box(x, R(x) + 0.2, 2.1, 0.56, 0.12, 'station'))
      for (let i = 0; i < n; i += 2) {
        const x = lerp(a, b, i / n)
        if (Geo.landing(x) >= 1.9) L.push(box(x, R(x), 0.17, 0.42, 0, 'railway leg'))
      }
    }
    return L
  }
  // ---- shops, sheds, silos and fences: these move with the weeks
  function trade(I) {
    const L = []
    for (const s of I.shops) {
      if (s.box && s.bays.size) {
        const m = s.m / U
        if (s.shut > 0.3) L.push(box(s.bx, s.by - 0.6 * m, 0.62 * m, 0.64 * m, 0, 'shop', s.slot))
        for (const [k, v] of s.bays) {
          const i = k.indexOf(','),
            c = +k.slice(0, i),
            r = +k.slice(i + 1),
            g = c || r ? s.g : 0
          if (!c && !r && s.shut > 0.3) continue
          const d = lerp(1.2, 1.62, g)
          L.push(
            box(
              s.bx + c * 1.2 * m,
              s.by - (r * 1.56 + d / 2 - (c || r ? 0 : 0.06) - (r ? 0 : 0.025)) * m,
              0.61 * m,
              (d / 2 + (r ? 0 : 0.025)) * m + 0.03,
              0,
              'shop',
              s.slot,
            ),
          )
        }
      }
      if (s.deps)
        for (const [x, y, v] of s.deps) L.push(box(x, y, s.dep.w * v, s.dep.d * v, -Land.degOf(s.f), 'shed', s.slot))
      for (const q of s.silos || []) L.push(disc(q[0], q[1], q[2] / 2 / U, 'silo', s.slot))
    }
    for (const m of I.fair || []) L.push(...m.solids(I.f))
    for (const [x, y, sx, sy, l, o, w] of I.rails || [])
      L.push(box(x, y, w || 0.1, l * 0.515, Math.atan2(sx, sy), 'fence', o))
    return L
  }
  const beds = (I) => {
    const w = (I.p / U) * (I.bedK || 1),
      L = []
    for (const p of I.folk) if (p.st === 'lie' && p.size > 0.4) L.push(box(p.x, p.y, 0.26 * w, 0.57 * w, 0, 'bed', p.i))
    return L
  }
  // ---- what stands in the yards. Vines, crates and parked cars are there only while the land round them is theirs.
  const THING = {
    vines: [0.14, 0.07],
    orchard: [0.05],
    glass: [0.47, 0.24],
    meadow: [0.16],
    sheets: [0.38, 0.03],
    crates: [0.18],
    paper: [0.23, 0.18],
    timber: [0.32, 0.15],
    beds: [0.09],
    cars: [0.14, 0.28],
    garden: [0.13],
  }
  function thing(yard, s, kind, x, y, yaw, r, z) {
    const t = THING[kind]
    if (!t || (kind === 'meadow' && r >= 0.55)) return
    const k = z / U
    yard.push(
      Object.assign(
        kind === 'crates' && r > 0.7
          ? box(x + Math.cos(yaw) * 0.13 * k, y - Math.sin(yaw) * 0.13 * k, 0.3 * k, 0.18 * k, yaw, 'yard')
          : kind === 'timber' && r > 0.7
            ? box(x + Math.sin(yaw) * 0.1 * k, y + Math.cos(yaw) * 0.1 * k, 0.32 * k, 0.27 * k, yaw, 'yard')
            : kind === 'cars' && r >= 0.78
              ? disc(x, y, 0.13 * k, 'yard')
              : kind === 'garden' && r < 0.3
                ? disc(x, y, 0.03 * k, 'yard')
                : t[1]
                  ? box(x, y, t[0] * k, t[1] * k, yaw, 'yard')
                  : disc(x, y, t[0] * k, 'yard'),
        { o: s.slot, shop: s, kd: kind, v: -1, on: false },
      ),
    )
  }
  const shown = (I, b) => {
    if (b.v === I.paintV) return b.on
    b.v = I.paintV
    const s = b.shop,
      big = b.kd === 'glass' ? 1.2 : 0
    b.on = false
    if (s.P.length < 3 || !inside(s.P, b.x, b.y) || depth(s.P, b.x, b.y) < 1.75 + big) return false
    const J = s.padJ || (s.padJ = [s.bx, s.by, 1, 1]),
      dx = Math.abs(b.x - J[0]) - J[2],
      dy = Math.abs(b.y - J[1]) - J[3]
    if (Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) < 1.45 + big * 1.6) return false
    if (Math.abs(b.x - s.bx) < 0.75 + big * 1.8 && b.y > J[1]) return false
    if (s.deps && City.inYard(s, b.x, b.y, 0.5)) return false
    return (b.on = true)
  }

  // ---- once a frame: note what changed
  function sync(I) {
    const z = (I.solid ||= { v: 0, at: -9, A: [], B: [], D: [], Y: null })
    if (z.key !== I.key || z.topV !== I.topV) {
      z.key = I.key
      z.topV = I.topV
      z.A = grid(still(I))
      z.v++
    }
    if (z.fkey !== I.farmV) {
      z.fkey = I.farmV
      z.B = grid(trade(I))
      z.v++
    }
    if (z.ckey !== I.ckey) {
      z.ckey = I.ckey
      z.D = grid(beds(I))
    }
    if (I.field?.done && z.f !== I.field) {
      z.f = I.field
      z.Y = grid(I.yardL || [])
      z.v++
    }
    I.plans = 3
    if (z.v !== z.fv && now - z.at > 0.6) {
      z.fv = z.v
      z.at = now
      z.no = (z.no || 0) + 1
      z.F?.fill(0)
      z.G?.fill(0)
    }
  }
  // how deep a round body stands in one thing, and which way is out. Answers in O.
  const O = { p: 0, x: 0, y: 0 }
  function into(b, x, y, r) {
    const dx = x - b.x,
      dy = y - b.y
    O.p = 0
    if (b.d < 0) {
      const d = Math.hypot(dx, dy)
      if (d >= b.w + r) return 0
      O.p = b.w + r - d
      if (d < 1e-6) {
        O.x = 1
        O.y = 0
      } else {
        O.x = dx / d
        O.y = dy / d
      }
      return O.p
    }
    const lx = dx * b.c - dy * b.s,
      ly = dx * b.s + dy * b.c,
      ax = Math.abs(lx) - b.w,
      ay = Math.abs(ly) - b.d
    if (ax >= r || ay >= r) return 0
    let nx = 0,
      ny = 0
    if (ax > 0 && ay > 0) {
      const d = Math.hypot(ax, ay)
      if (d >= r) return 0
      O.p = r - d
      nx = (Math.sign(lx) * ax) / d
      ny = (Math.sign(ly) * ay) / d
    } else if (ax > ay) {
      O.p = r - ax
      nx = lx < 0 ? -1 : 1
    } else {
      O.p = r - ay
      ny = ly < 0 ? -1 : 1
    }
    O.x = nx * b.c + ny * b.s
    O.y = ny * b.c - nx * b.s
    return O.p
  }
  const each = (I, x, y, r, me, f) => {
    const z = I.solid,
      q = cell(x, y)
    if (!z) return false
    for (const G of [z.A, z.B, z.D]) {
      const L = G[q]
      if (L) for (const b of L) if (!(b.k === 'bed' && b.o === me) && into(b, x, y, r) > 1e-4 && f(b)) return true
    }
    if (z.Y?.[q])
      for (const b of z.Y[q])
        if (into(b, x, y, r) > 1e-4 && shown(I, b)) {
          into(b, x, y, r)
          if (f(b)) return true
        }
    return false
  }
  const yes = () => true,
    hit = (I, x, y, r, me = -1) => each(I, x, y, r, me, yes)
  const what = (I, x, y, r) => {
    let k = ''
    each(I, x, y, r, -1, (b) => {
      k = b.k
      return true
    })
    return k
  }
  // the nearest spot where a body of this size stands clear of everything
  function push(I, x, y, r, me = -1) {
    let px = 0,
      py = 0,
      pp = 0
    const f = (b) => {
      if (O.p > pp) {
        pp = O.p
        px = O.x
        py = O.y
      }
      return false
    }
    let X = x,
      Y = y
    for (let t = 0; t < 5; t++) {
      pp = 0
      each(I, X, Y, r, me, f)
      if (!pp) return [X, Y]
      X += px * (pp + 0.004)
      Y += py * (pp + 0.004)
    }
    if (!hit(I, X, Y, r * 0.9, me)) return [X, Y]
    for (let d = 0.3; d < 6; d += 0.3)
      for (let a = 0; a < 12; a++) {
        const u = x + Math.cos(a * 0.5236) * d,
          v = y + Math.sin(a * 0.5236) * d
        if (!hit(I, u, v, r, me) && land(I, u, v)) return [u, v]
      }
    return [x, y]
  }

  // ---- ground you can walk on: not water, not a cliff, not beside a bridge
  const S = 0.42,
    N = Math.ceil((2 * E) / S),
    land = (I, x, y) => {
      const i = Math.floor((x + E) / S),
        j = Math.floor((y + E) / S)
      if (i < 0 || j < 0 || i >= N || j >= N) return false
      const L =
          I.ground_?.st === I.st && I.ground_.n === I.n
            ? I.ground_
            : (I.ground_ = { st: I.st, n: I.n, a: new Uint8Array(N * N) }),
        q = j * N + i
      if (!L.a[q]) {
        const cx = (i + 0.5) * S - E,
          cy = (j + 0.5) * S - E,
          dk = Crowd.side(I, cx, cy)
        let ok = dk > 0
        if (!dk) {
          const h = lands[I.st].height,
            v = h(cx, cy)
          ok =
            v > 0.075 &&
            v < 2.4 &&
            Math.abs(h(cx + 0.6, cy) - h(cx - 0.6, cy)) + Math.abs(h(cx, cy + 0.6) - h(cx, cy - 0.6)) < 0.7
        }
        L.a[q] = ok ? 1 : 2
      }
      return L.a[q] === 1
    }
  // can somebody walk straight from here to there
  function clear(I, x0, y0, x1, y1, r, me = -1) {
    if (!I.solid) return true
    const d = Math.hypot(x1 - x0, y1 - y0),
      n = Math.ceil(d / 0.24)
    for (let i = 1; i < n; i++) {
      const x = lerp(x0, x1, i / n),
        y = lerp(y0, y1, i / n)
      if (!land(I, x, y) || hit(I, x, y, r, me)) return false
    }
    return true
  }
  const free = (I, q, r) => {
    const z = I.solid,
      F = r > (I.p / U) * 0.2 ? (z.G ||= new Uint8Array(N * N)) : (z.F ||= new Uint8Array(N * N))
    /* a van needs more room than a person */ if (!F[q]) {
      const x = ((q % N) + 0.5) * S - E,
        y = (Math.floor(q / N) + 0.5) * S - E
      F[q] = land(I, x, y) && !hit(I, x, y, r) ? 1 : 2
    }
    return F[q] === 1
  }
  // corner to corner between two things: is the real gap wide enough
  const slip = (I, q, o, r) => {
    for (const w of [0.3, 0.5, 0.7]) {
      const x = (lerp(q % N, o % N, w) + 0.5) * S - E,
        y = (lerp(Math.floor(q / N), Math.floor(o / N), w) + 0.5) * S - E
      if (hit(I, x, y, r * 0.95) || !land(I, x, y)) return false
    }
    return true
  }
  const at = (x, y) => clamp(Math.floor((y + E) / S), 1, N - 2) * N + clamp(Math.floor((x + E) / S), 1, N - 2),
    near_ = (I, x, y, r) => {
      const q = at(x, y)
      if (free(I, q, r)) return q
      for (let k = 1; k < 5; k++) {
        let b = -1,
          bd = 1e9
        for (let j = -k; j <= k; j++)
          for (let i = -k; i <= k; i++) {
            if (Math.max(Math.abs(i), Math.abs(j)) !== k) continue
            const o = q + j * N + i
            if (!(o > 0 && o < N * N && free(I, o, r))) continue
            const d = Math.hypot(((o % N) + 0.5) * S - E - x, (Math.floor(o / N) + 0.5) * S - E - y)
            if (d < bd) {
              bd = d
              b = o
            }
          }
        if (b >= 0) return b
      }
      return -1
    }
  // the shortest way round, as a few straight walks. Nothing if there is no way within reach.
  const gs = new Float32Array(N * N),
    from = new Int32Array(N * N),
    seen = new Uint32Array(N * N)
  let run = 0
  const NB = [1, -1, N, -N, N + 1, N - 1, 1 - N, -N - 1]
  function path(I, x0, y0, x1, y1, r, me = -1, cap = 3200) {
    if (!I.solid) return null
    const a = near_(I, x0, y0, r),
      b = near_(I, x1, y1, r)
    if (a < 0 || b < 0) return null
    run += 2
    const bx = b % N,
      by = Math.floor(b / N),
      H = [],
      hu = (q) => {
        const u = Math.abs((q % N) - bx),
          v = Math.abs(Math.floor(q / N) - by)
        return u > v ? u + 0.414 * v : v + 0.414 * u
      },
      put = (q, f) => {
        let i = H.length
        H.push([f, q])
        while (i) {
          const k = (i - 1) >> 1
          if (H[k][0] <= f) break
          H[i] = H[k]
          i = k
        }
        H[i] = [f, q]
      },
      pop = () => {
        const o = H[0],
          l = H.pop()
        if (H.length) {
          let i = 0
          for (;;) {
            let k = 2 * i + 1
            if (k >= H.length) break
            if (k + 1 < H.length && H[k + 1][0] < H[k][0]) k++
            if (H[k][0] >= l[0]) break
            H[i] = H[k]
            i = k
          }
          H[i] = l
        }
        return o[1]
      }
    gs[a] = 0
    from[a] = -1
    seen[a] = run
    put(a, hu(a))
    let n = 0,
      ok = false
    while (H.length && n++ < cap) {
      const q = pop()
      if (seen[q] === run + 1) continue
      seen[q] = run + 1
      if (q === b) {
        ok = true
        break
      }
      for (let i = 0; i < 8; i++) {
        const o = q + NB[i]
        if (o < N || o >= N * N - N || seen[o] === run + 1 || !free(I, o, r)) continue
        if (i > 3) {
          const h = i === 4 || i === 6 ? 1 : -1,
            v = i < 6 ? N : -N
          if ((!free(I, q + h, r) || !free(I, q + v, r)) && !slip(I, q, o, r)) continue
        }
        const g = gs[q] + (i > 3 ? 1.414 : 1)
        if (seen[o] < run || g < gs[o]) {
          gs[o] = g
          from[o] = q
          seen[o] = run
          put(o, g + hu(o))
        }
      }
    }
    if (!ok) return null
    const P = []
    for (let q = b; q >= 0; q = from[q]) P.push([((q % N) + 0.5) * S - E, (Math.floor(q / N) + 0.5) * S - E])
    P.reverse()
    if (!hit(I, x1, y1, r * 0.8, me) && land(I, x1, y1)) P.push([x1, y1])
    const Q = []
    let c = [x0, y0],
      i = 0
    while (i < P.length) {
      let j = Math.min(P.length - 1, i + 24)
      while (j > i && !clear(I, c[0], c[1], P[j][0], P[j][1], r, me)) j--
      Q.push((c = P[j]))
      i = j + 1
    }
    return Q
  }
  // the part of a yard you can get to from its gate, worked out again when the walls or fences have moved
  function reach(I, s) {
    const z = I.solid
    if (!z || s.P.length < 3) return null
    const R = s.reach
    if (R && (R.no === z.no || now - R.at < 1.6 || !(I.floods > 0))) return R
    I.floods = (I.floods || 1) - 1
    const r = (I.p / U) * 0.13
    let x0 = 1e9,
      y0 = 1e9,
      x1 = -1e9,
      y1 = -1e9
    for (const [x, y] of s.P) {
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    const i0 = Math.floor((x0 + E) / S),
      j0 = Math.floor((y0 + E) / S),
      w = Math.ceil((x1 - x0) / S) + 2,
      h = Math.ceil((y1 - y0) / S) + 2,
      a = new Uint8Array(w * h)
    let g = -1
    for (const y of [s.box[1] + s.box[3] + 0.7, s.box[1] + s.box[3] + 1.1, s.gate - 0.6, s.gate]) {
      g = near_(I, s.bx, y, r)
      if (g >= 0) break
    }
    const st = [g]
    while (st.length) {
      const q = st.pop()
      if (q < 0) continue
      const i = (q % N) - i0,
        j = Math.floor(q / N) - j0
      if (i < 0 || j < 0 || i >= w || j >= h || a[j * w + i]) continue
      if (!free(I, q, r) || !inside(s.P, ((q % N) + 0.5) * S - E, (Math.floor(q / N) + 0.5) * S - E)) {
        a[j * w + i] = 2
        continue
      }
      a[j * w + i] = 1
      st.push(q + 1, q - 1, q + N, q - N)
      for (const o of [N + 1, N - 1, 1 - N, -N - 1])
        if (
          q + o > 0 &&
          q + o < N * N &&
          !a[(j + (o > 1 ? 1 : -1)) * w + i + (o === N + 1 || o === 1 - N ? 1 : -1)] &&
          free(I, q + o, r) &&
          slip(I, q, q + o, r)
        )
          st.push(q + o)
    }
    return (s.reach = { a, i0, j0, w, h, no: z.no, at: now })
  }
  const canReach = (I, s, x, y) => {
    const R = reach(I, s)
    if (!R) return true
    const i = Math.floor((x + E) / S) - R.i0,
      j = Math.floor((y + E) / S) - R.j0
    return i >= 0 && j >= 0 && i < R.w && j < R.h && R.a[j * R.w + i] === 1
  }
  return { sync, hit, what, push, clear, path, land, door, thing, canReach, shown, S, N }
}
