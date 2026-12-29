// Who is where, and how they get there. Everyone has a home, a place at work or on the beach that stays theirs, and walks between them on paths, through gates and over bridges.
import { City } from './city.js'
import { FID, T } from './towns.js'
import { Folk } from './folk.js'
import { GONE, LOOKING, NOT_WORKING, UNABLE } from '../codes.js'
import { Peaks, Reading } from './everyone.js'
import { GX } from './gl.js'
import { Geo } from '../land/geo.js'
import { Land } from './land.js'
import { People } from './people.js'
import { RM, clamp, lerp } from './core.js'
import { Solid } from './solid.js'
import { near, now, rnd, staff } from './kit.js'
import { healthCode } from './health.js'

// In a big town a person gets a turn only every few pictures, and then makes the whole way at once. Seen from close by
// that is a hop, so the way is shared out over the pictures until the next turn, which starts where this one really ended.
const FAR = 3 // further than anybody gets in one turn: put somewhere else, not walked
// `p.glide` is made once for each person and used again, so thousands of turns leave nothing to clean up. It is under
// way while `left` is above 0.
export function inTurn(p, turns, live) {
  const g = p.glide,
    fromX = p.x,
    fromY = p.y,
    out = p.fade || p.size < 0.05
  if (g && g.left > 0) {
    // moved by something else in the meantime: then that is where they are
    if (fromX === g.x && fromY === g.y) {
      p.x = g.toX
      p.y = g.toY
    }
    g.left = 0
  }
  live(p)
  const dx = p.x - fromX,
    dy = p.y - fromY,
    way = dx * dx + dy * dy
  if (turns < 2 || out || p.fade || way < 1e-6 || way > FAR * FAR) return
  const n = g || (p.glide = { x: 0.5, y: 0.5, toX: 0.5, toY: 0.5, dx: 0.5, dy: 0.5, left: 0 })
  n.toX = p.x
  n.toY = p.y
  n.dx = dx / turns
  n.dy = dy / turns
  n.left = turns
  p.x = n.x = fromX
  p.y = n.y = fromY
  glideOn(p)
}
export function glideOn(p) {
  const g = p.glide
  if (!g || g.left <= 0) return
  if (p.x !== g.x || p.y !== g.y) {
    g.left = 0
    return
  }
  g.left--
  p.x = g.x = g.left > 0 ? g.x + g.dx : g.toX
  p.y = g.y = g.left > 0 ? g.y + g.dy : g.toY
}

export let Crowd = null
export const bootCrowd = () => (Crowd = build())
const build = () => {
  const { U, CARE, CR, PIER, HALL, lands, F0 } = Land,
    { TAU, outR, midY, wig, RIVER, NORTH, GREEN, inside, mid } = Geo,
    E = 66,
    ROOT = Math.SQRT2,
    SPANS = Geo.SPANS,
    // River crossings depend only on the island shape. The clinic span can change and is checked separately.
    crossings = Object.create(null),
    bridges = ({ st }) =>
      (crossings[st] ||= SPANS.filter((x) => Math.hypot(x, midY(x)) < outR(st, Math.atan2(midY(x), x)) * 0.93)),
    BIT = People.BIT
  // does a bit of a long job, true when it is finished
  const within = (job, ms) => {
    const end = performance.now() + ms
    do if (job.next().done) return true
    while (performance.now() < end)
    return false
  }
  // health of somebody in the week on screen: 2 well, 1 poorly, 0 too ill to work
  const well = (I, p) => I.now.well(p.n)
  // a bridge runs from the top of one bank to the top of the other, with a small arch
  const REACH = 4.7,
    ends = {},
    deckOf = (st, X, d) => {
      const [a, b] = (ends[st + X] ||= [-1, 1].map((s) => lands[st].height(X, midY(X) + wig(st, X) + s * REACH))),
        t = (d + REACH) / (2 * REACH)
      return lerp(a, b, t) + 0.015 + Math.sin(t * Math.PI) * 0.07
    }
  const careDeck = (I, u) => lerp(I.span[5], I.span[6], u) + 0.03 + Math.sin(u * Math.PI) * 0.13
  const deckAt = (I, x, y) => {
    for (const X of bridges(I))
      if (Math.abs(x - X) < 1.7) {
        const d = y - midY(X) - wig(I.st, X)
        if (Math.abs(d) < REACH) return deckOf(I.st, X, d)
      }
    const c = I.span
    if (c) {
      const t = (x - c[0]) * c[2] + (y - c[1]) * c[3]
      if (t > -0.2 && t < c[4] + 0.2 && Math.abs((x - c[0]) * c[3] - (y - c[1]) * c[2]) < 1.25)
        return careDeck(I, clamp(t / c[4], 0, 1)) + 0.04
    }
    return -1
  }
  // bridges are only looked for where one is near, which keeps thousands of walkers cheap
  const DG = 48,
    nearDeck = (I, x, y) => {
      I.dg ||= (() => {
        const a = new Uint8Array(DG * DG),
          s = (2 * E) / DG
        for (let j = 0; j < DG; j++)
          for (let i = 0; i < DG; i++)
            for (let v = 0; v < 25 && !a[j * DG + i]; v++)
              if (deckAt(I, (i + (v % 5) * 0.3 - 0.1) * s - E, (j + ((v / 5) | 0) * 0.3 - 0.1) * s - E) > 0)
                a[j * DG + i] = 1
        return a
      })()
      return I.dg[
        clamp((((y + E) / (2 * E)) * DG) | 0, 0, DG - 1) * DG + clamp((((x + E) / (2 * E)) * DG) | 0, 0, DG - 1)
      ]
    }
  // on a bridge you walk down the middle; its edges are railings
  const side = (I, x, y) => {
    for (const X of bridges(I)) {
      const a = Math.abs(x - X)
      if (a >= 2.3) continue
      const d = Math.abs(y - midY(X) - wig(I.st, X))
      if (d < 4.9) return a < 1.25 ? 1 : -1
      if (a < 1.25 && d < 5.6) return 1
    }
    const c = I.span
    if (c) {
      const t = (x - c[0]) * c[2] + (y - c[1]) * c[3],
        a = Math.abs((x - c[0]) * c[3] - (y - c[1]) * c[2])
      if (t > 0.2 && t < c[4] - 0.2 && a < 2) return a < 0.85 ? 1 : -1
      if (t > -0.8 && t < c[4] + 0.8 && a < 0.85) return 1
    }
    return 0
  }
  const groundAt = (I, x, y) => Math.max(lands[I.st].height(x, y), nearDeck(I, x, y) ? deckAt(I, x, y) : 0, 0.01)
  // ---- the map people find their way on: 0 cannot go, small numbers are easy going
  // the height and steepness of the ground at every spot of that map, worked out once for each island
  const reliefs = {},
    relief = (st, M) =>
      (reliefs[st + M] ||= (() => {
        const L = lands[st],
          cs = (2 * E) / M,
          at = (i) => (i + 0.5) * cs - E,
          H = new Float32Array(M * M),
          S = new Float32Array(M * M)
        for (let j = 0; j < M; j++)
          for (let i = 0; i < M; i++) {
            const x = at(i),
              y = at(j),
              h = (H[j * M + i] = L.height(x, y))
            if (h > 0.07 && h < 2.4)
              S[j * M + i] =
                Math.abs(L.height(x + 0.6, y) - L.height(x - 0.6, y)) +
                Math.abs(L.height(x, y + 0.6) - L.height(x, y - 0.6))
          }
        return { H, S }
      })())
  function terrain(I) {
    const M = (I.M = 224),
      c = (I.cost ||= new Uint8Array(M * M)),
      L = lands[I.st]
    if (c.length !== M * M) I.cost = new Uint8Array(M * M)
    const C = I.cost,
      cs = (2 * E) / M,
      at = (i) => (i + 0.5) * cs - E,
      base = I.wild?.length === M * M ? I.wild : null
    if (!base) {
      const B = (I.wild = new Uint8Array(M * M)),
        T_ = I.town,
        Z = relief(I.st, M)
      for (let j = 0; j < M; j++)
        for (let i = 0; i < M; i++) {
          const x = at(i),
            y = at(j),
            H = Z.H[j * M + i],
            off = y - midY(x)
          let v = 0
          if (H > 0.07 && H < 2.4) {
            const q = Math.hypot(x, y) / outR(I.st, Math.atan2(y, x))
            v = H < 0.1 ? 45 : 15
            if (Z.S[j * M + i] > 0.62 || (I.city && (H < 0.1 || (Math.abs(off) < 4.2 && Z.S[j * M + i] > 0.18)))) v = 0
            else if (q < 0.945 && off > -NORTH && off < GREEN) {
              v = 22
              if (off > 0) {
                const f = Math.abs(
                    off - T_.y0 - T_.pitch * clamp(Math.round((off - T_.y0) / T_.pitch), 0, T_.rows - 1),
                  ),
                  cx = Geo.lane(x)
                if (
                  f < T_.half + 0.3 ||
                  (Geo.landing(x) < 1.6 && off > 3.4) ||
                  (cx < T_.half * 0.8 + 0.3 && off > T_.y0 - 0.5) ||
                  Math.hypot((x - HALL[0]) / 8, (off - HALL[1] - 1.4) / 4.8) < 1
                )
                  v = 10
              } else if (Math.abs(off + NORTH - 0.85) < 1) v = 10
            } else if (q > 0.945 && H > 0.1) v = 32
          }
          if (I.city && v && Z.S[j * M + i] > 0.36) v = 240
          {
            const dk = side(I, x, y)
            if (dk) v = dk > 0 ? 10 : 0
          }
          B[j * M + i] = v
        }
      for (const h of I.homes) {
        const w = (I.hs / U) * (h.wd > 1 ? 1.1 : h.segs ? 0.47 : 0.42),
          d = (I.hs / U) * 0.44
        if (w < cs * 0.55) {
          const i = Math.floor((h.x + E) / cs),
            j = Math.floor((h.y + E) / cs)
          if (B[j * M + i] > 10) B[j * M + i] = 60
          continue
        }
        fillBox(B, M, cs, h.x, h.y, w, d, 0)
        if (!h.segs && /quill|salt|brack/.test(I.st)) {
          const k = (I.hs / U) * 0.92
          fillBox(
            B,
            M,
            cs,
            h.x + Math.sin(h.yaw) * 0.66 * k,
            h.y + Math.cos(h.yaw) * 0.66 * k,
            0.5 * k,
            0.07 * k,
            90,
            1,
          )
        } /* the low wall or the steps in front: walk round, not through */
      }
      {
        const a = PIER,
          r = outR(I.st, a),
          c = Math.cos(a),
          s = Math.sin(a)
        for (let v = r - 2.1; v < r + 6; v += cs * 0.5)
          for (let w = -1.5; w <= 1.5; w += cs * 0.5) {
            const i = Math.floor((c * v - s * w + E) / cs),
              j = Math.floor((s * v + c * w + E) / cs)
            if (i >= 0 && j >= 0 && i < M && j < M) B[j * M + i] = 0
          }
      }
      {
        const z = Land.hallScale(I) / U
        fillBox(B, M, cs, HALL[0], midY(HALL[0]) + HALL[1] - 0.2 * z, 1.45 * z, 0.72 * z, 0)
        for (const [x, y, w, d] of Land.annex(I)) fillBox(B, M, cs, x, y, w, d, 0)
        fillBox(B, M, cs, CARE[0], CARE[1] - CR[1] * 0.62, ...City.ward(I), 0)
      }
    }
    I.cs = cs
    // the first map is made at once; after that a new one is made beside the old one, a few rows a frame
    if (!base || I.calm || !I.plot) {
      I.mapping = null
      for (const _ of yards(I, C, (I.plot ||= new Uint8Array(M * M))));
      I.fresh = (I.fresh || 0) + 1
    } else if (I.mapping || (I.n > 2500 && Math.abs(now - I.mapAt) < 1.6)) I.mapLate = 1
    else {
      I.cost2 ||= new Uint8Array(M * M)
      I.plot2 ||= new Uint8Array(M * M)
      I.mapping = yards(I, I.cost2, I.plot2)
    }
  }
  function mapOn(I, ms) {
    if (!I.mapping && I.mapLate) {
      I.mapLate = 0
      terrain(I)
    }
    if (!I.mapping || !within(I.mapping, ms)) return
    ;[I.cost, I.cost2] = [I.cost2, I.cost]
    ;[I.plot, I.plot2] = [I.plot2, I.plot]
    I.fresh++
    I.mapping = null
    I.mapAt = now
  }
  // the land of the shops, their fences, gates and buildings, drawn over the wild ground
  function* yards(I, C, PL) {
    const M = I.M,
      cs = (2 * E) / M,
      at = (i) => (i + 0.5) * cs - E,
      // as they stand now: borders may move on before the map is finished
      shops = I.shops.map((s) => ({ ...s, box: s.box && [...s.box] }))
    PL.fill(0)
    C.set(I.wild)
    for (const kind of ['Food', 'Services']) {
      const S = shops.filter((s) => s.f.k === kind && s.P.length && s.box)
      if (!S.length) continue
      const up = kind === 'Food'
      for (let j = 0; j < M; j++) {
        yield
        const y = at(j)
        for (let i = 0; i < M; i++) {
          const q = j * M + i
          if (!C[q]) continue
          const x = at(i),
            off = y - midY(x)
          // the market in front of the shops belongs to nobody
          if (up ? off > I.ends[0] : off < GREEN || off > I.ends[1]) continue
          if (C[q] === 32 && Math.hypot(x, y) > outR(I.st, Math.atan2(y, x)) * 0.945) continue
          let b = 1e9,
            o = null
          for (const s of S) {
            const v = (x - s.x) ** 2 + (y - s.y) ** 2 - s.W
            if (v < b) {
              b = v
              o = s
            }
          }
          let e = 1e9
          for (const s of S)
            if (s !== o) {
              const v = ((x - s.x) ** 2 + (y - s.y) ** 2 - s.W - b) / (2 * Math.hypot(s.x - o.x, s.y - o.y))
              if (v < e) e = v
            }
          e = Math.min(e, up ? I.ends[0] - off : Math.min(off - GREEN, I.ends[1] - off))
          PL[q] = e < 1.15 ? 0 : o.slot + 1
          C[q] = e < 0.5 ? 10 : e < 1.35 ? 250 : e > 2.4 && Land.solidAt(I, o, x, y) ? 240 : 34
        }
      }
      for (const s of S) {
        fillBox(
          C,
          M,
          cs,
          s.bx,
          (s.box[1] + s.box[3] + s.gate) / 2,
          0.6,
          Math.max(0.5, (s.gate - s.box[1] - s.box[3]) / 2 + 0.6),
          10,
          1,
        )
        fillBox(C, M, cs, s.box[0], s.box[1], s.box[2] + 0.9, s.box[3] + 0.9, 12, 1)
      }
      for (const s of S)
        for (
          let j = Math.max(0, Math.floor((s.box[1] - s.box[3] + E) / cs));
          j <= Math.min(M - 1, (s.box[1] + s.box[3] + E) / cs);
          j++
        )
          for (
            let i = Math.max(0, Math.floor((s.box[0] - s.box[2] + E) / cs));
            i <= Math.min(M - 1, (s.box[0] + s.box[2] + E) / cs);
            i++
          )
            if (Land.under(s, at(i), at(j), 0.1)) C[j * M + i] = 0
      yield
    }
    if (I.city)
      for (const s of shops)
        if (s.deps) {
          const r = Math.hypot(s.dep.w, s.dep.d)
          for (const [a, b] of s.deps)
            for (let j = Math.max(0, Math.floor((b - r + E) / cs)); j <= Math.min(M - 1, (b + r + E) / cs); j++)
              for (let i = Math.max(0, Math.floor((a - r + E) / cs)); i <= Math.min(M - 1, (a + r + E) / cs); i++)
                if (City.inYard(s, at(i), at(j), 0.1)) C[j * M + i] = 0
        }
    for (const s of shops)
      if (s.shut > 0.5) fillBox(C, M, cs, s.bx, s.by - (0.6 * I.hs) / U, (0.55 * I.hs) / U, (0.55 * I.hs) / U, 0)
    for (const [x, y, sx, sy, l] of I.rails || [])
      for (let v = -l / 2; v <= l / 2; v += cs * 0.45) {
        const i = Math.floor((x + sx * v + E) / cs),
          j = Math.floor((y + sy * v + E) / cs)
        if (i >= 0 && j >= 0 && i < M && j < M) C[j * M + i] = 0
      }
    for (const [, x, , y, r] of I.tops || []) {
      const R = (r / U) * 0.48,
        i0 = Math.floor((x / U - R + E) / cs),
        j0 = Math.floor((y / U - R + E) / cs)
      for (let j = j0; at(j) - cs / 2 < y / U + R; j++)
        for (let i = i0; at(i) - cs / 2 < x / U + R; i++)
          if (
            i >= 0 &&
            j >= 0 &&
            i < M &&
            j < M &&
            Math.hypot(at(i) - x / U, at(j) - y / U) < R + cs * 0.3 &&
            C[j * M + i]
          )
            C[j * M + i] = Math.max(C[j * M + i], 200)
    }
  }
  const fillBox = (C, M, cs, x, y, w, d, v, soft) => {
    for (let j = Math.max(0, Math.floor((y - d + E) / cs)); j <= Math.min(M - 1, (y + d + E) / cs); j++)
      for (let i = Math.max(0, Math.floor((x - w + E) / cs)); i <= Math.min(M - 1, (x + w + E) / cs); i++) {
        const q = j * M + i
        if (soft && !C[q]) continue
        C[q] = v
      }
  }
  const yardAt = (I, x, y) => {
    if (!I.cs || !I.plot) return 0
    const i = Math.floor((x + E) / I.cs),
      j = Math.floor((y + E) / I.cs)
    return i < 0 || j < 0 || i >= I.M || j >= I.M ? 0 : I.plot[j * I.M + i]
  }
  const costAt = (I, x, y) => {
    if (!I.cs) return 1
    const i = Math.floor((x + E) / I.cs),
      j = Math.floor((y + E) / I.cs)
    return i < 0 || j < 0 || i >= I.M || j >= I.M ? 0 : I.cost[j * I.M + i]
  }
  const inHome = (I, x, y) => {
    const u = (I.hs / U) * 0.92,
      g = (I.p / U) * 0.28
    for (const h of I.homes)
      if (Math.abs(y - h.y) < 0.47 * u + g && Math.abs(x - h.x) < (h.wd > 1 ? 1.2 : 0.5) * u + g) return true
    return false
  }
  const openNear = (I, x, y, r = 9) => {
    if (costAt(I, x, y)) return [x, y]
    for (let d = 0.6; d < r; d += 0.6)
      for (let a = 0; a < 12; a++) {
        const u = x + Math.cos(a * 0.5236) * d,
          v = y + Math.sin(a * 0.5236) * d
        if (costAt(I, u, v)) return [u, v]
      }
    return [x, y]
  }
  // how far every spot is from one goal, spreading out from it like water. Between two fences a lane may pass corner to corner.
  const RING = 1024,
    HEAD = new Int32Array(RING)
  // the eight neighbours of a spot, and the two spots a slanting step passes between
  const AROUND = new Int32Array(8),
    PASS_A = new Int32Array(8),
    PASS_B = new Int32Array(8)
  let NEXT = null,
    CELL = null
  function spread(I, x, y, out) {
    const M = I.M,
      N = M * M,
      D = out?.length === N ? out : new Float32Array(N),
      C = I.cost,
      PL = I.plot
    D.fill(1e9)
    HEAD.fill(-1)
    if (NEXT?.length !== N * 9) {
      NEXT = new Int32Array(N * 9)
      CELL = new Int32Array(N * 9)
    }
    const [gx, gy] = openNear(I, x, y),
      s = clamp(Math.floor((gy + E) / I.cs), 1, M - 2) * M + clamp(Math.floor((gx + E) / I.cs), 1, M - 2)
    AROUND.set([1, -1, M, -M, M + 1, M - 1, 1 - M, -M - 1])
    PASS_A.set([0, 0, 0, 0, 1, -1, 1, -1])
    PASS_B.set([0, 0, 0, 0, M, M, -M, -M])
    const next = NEXT,
      cell = CELL
    let top = 1,
      free = -1,
      left = 1,
      d = 0
    D[s] = 0
    cell[0] = s
    next[0] = -1
    HEAD[0] = 0
    while (left > 0) {
      for (let k; (k = HEAD[d & 1023]) >= 0;) {
        HEAD[d & 1023] = next[k]
        next[k] = free
        free = k
        left--
        const q = cell[k]
        if (D[q] !== d) continue
        const c0 = C[q] || 10
        for (let i = 0; i < 8; i++) {
          const n = q + AROUND[i]
          if (n < 0 || n >= N) continue
          const c1 = C[n]
          if (!c1) continue
          if (i > 3 && (!C[q + PASS_A[i]] || !C[q + PASS_B[i]]) && !(c0 === 10 && c1 === 10 && !PL[q] && !PL[n])) continue
          const v = d + Math.round((c0 + c1) * 0.5 * (i > 3 ? ROOT : 1))
          if (v < D[n]) {
            D[n] = v
            let e = free
            if (e >= 0) free = next[e]
            else e = top++
            cell[e] = n
            next[e] = HEAD[v & 1023]
            HEAD[v & 1023] = e
            left++
          }
        }
      }
      d++
      if (d > 4e5) break
    }
    return D
  }
  const goalOf = (I, key) => {
    const t = key[0],
      n = +key.slice(1)
    if (t === 'S') {
      const s = I.by[n]
      return s ? [s.bx, s.box[1] + s.box[3] + 0.7] : null
    }
    if (t === 'B') return I.board
    if (t === 'C') return [CARE[0] - 3, CARE[1] - CR[1] * 0.3]
    if (t === 'H') return [HALL[0], midY(HALL[0]) + HALL[1] + 3.4]
    if (t === 'b') return I.shoreAt(n)
    const h = I.homes[I.hub[n]]
    return [h.x, h.y - ((h.side * I.hs) / U) * 0.85]
  }
  function field(I, key) {
    const F = (I.ways ||= new Map()),
      f = F.get(key)
    if (f) f.used = now
    if (f && (f.v === I.fresh || !I.may || now - f.at < 3.5)) return f.D
    if (!I.may) {
      I.need = 1
      return null
    }
    I.may--
    const g = goalOf(I, key)
    if (!g) return null
    let old = f?.D
    // shops come and go for ten years: the way nobody has asked for the longest makes room
    if (!f && F.size > 99) {
      let last = null
      for (const [key_, w] of F) if (!last || w.used < last[1].used) last = [key_, w]
      F.delete(last[0])
      old = last[1].D
    }
    const D = spread(I, g[0], g[1], old)
    F.set(key, { D, v: I.fresh, at: now + rnd(F.size), used: now })
    return D
  }

  // ---- places that belong to someone
  function setup(I, n) {
    for (const _ of settingUp(I, n));
  }
  // the same, a part at a time
  function* settingUp(I, n) {
    const H = T(I.id).hh,
      N = H.length
    I.n = n
    I.hh = H
    I.now ||= new Reading()
    I.now.take(T(I.id), Math.max(0, I.k ?? 0))
    I.peaks = new Peaks()
    I.peaks.read(T(I.id))
    // A recorded town is laid out for the worst week it ever has. A growing one has not had it yet, so it starts
    // with some room to spare and makes more when that runs out.
    I.spare = T(I.id).recorded ? null : { seek: 0.15, tent: 0.1, ill: 0.06 }
    I.todo = 0
    I.low = {}
    I.mapping = I.making = I.pitch = null
    I.mapLate = 0
    I.full = false
    I.hood = null
    I.movers = []
    I.vans = []
    I.cz = clamp(I.hs * 1.1, 0.34, 0.9)
    I.span = lands[I.st].span
    {
      const a = PIER + 0.085,
        r = outR(I.st, a) * 0.985
      I.board = [Math.cos(a) * r, Math.sin(a) * r]
    }
    I.wild = null
    I.dryY = null
    I.lineDry = null
    I.campX = null
    I.ways = null
    I.dg = null
    I.coats = null
    const sand = sands(I, wanted(I, 'seek') + 8, [])
    for (let end = performance.now() + 12, z; ; ) {
      z = sand.next()
      if (z.done) {
        I.sand = z.value
        break
      }
      if (performance.now() < end) continue
      yield
      end = performance.now() + 12
    }
    yield
    I.shoreAt = (j) => {
      const b = PIER - 0.7 + j * 0.42,
        r = outR(I.st, b) * 0.985
      return [Math.cos(b) * r, Math.sin(b) * r]
    }
    // where very many lose their homes the tents are smaller and stand in three rows, so they still fit between the river and the farms
    {
      const t = I.spare ? wanted(I, 'tent') : (I.peaks.tent * n) / N
      I.tentMax = t
      I.tentShare = I.spare ? 1 : 0
      I.tentK = t > 104 / ((I.p / U) * 1.62) ? 0.74 : 1
    }
    ;[I.beds, I.bedK] = bedsFor(I, wanted(I, 'ill') + 6)
    I.bedTo = I.bedK
{
      const step = Math.max(1, Math.floor(I.homes.length / 12))
      I.hub = []
      for (let i = Math.floor(step / 2); i < I.homes.length; i += step) I.hub.push(i)
      I.homes.forEach((h) => {
        let b = 1e9
        I.hub.forEach((z, i) => {
          const o = I.homes[z],
            d = Math.hypot(o.x - h.x, (o.y - h.y) * 2)
          if (d < b) {
            b = d
            h.hub = i
          }
        })
      })
    }
    I.slots = {}
    I.folk = Array.from({ length: n }, (_, i) => {
      const h = H[i % N],
        g = I.addr ? I.addr[i] : Math.floor(rnd(i * 1.31 + 3) * I.homes.length)
      return {
        i,
        n: i % N,
        h,
        age: h.age,
        home: g,
        x: 0,
        y: 0,
        z: 0,
        yaw: rnd(i) * 6,
        v: 0,
        u: rnd(i * 2.1),
        a: 0,
        md: 0,
        bl: 0,
        lean: 0,
        al: 0,
        ar: 0,
        el: 0.15,
        hd: 0,
        hy: 0,
        size: 0,
        key: null,
        slot: -1,
        tent: -1,
        st: 'new',
        t: rnd(i * 3.7) * 6,
        tx: 0,
        ty: 0,
        way: null,
        bits: 0,
        act: 0,
        dress: -1,
        wears: -1,
        gait: 0.9 + rnd(i * 4.3) * 0.25,
        side: rnd(i * 5.9) - 0.5,
        fade: 0,
        scale: lerp(0.88, 1.1, clamp((Folk.look(h).tall - 0.9) / 0.16, 0, 1)),
        on: undefined,
        grp: undefined,
        dl: 0,
        far: 0,
        fall: 0,
        ride: 0,
        want: 0,
        vs: 0,
        rw: 0,
        ghost: 0,
        up: 0,
        sure: 0,
        nope: 0,
        stuck: 0,
        trip: 0,
        rest: -1,
        look: rnd(i * 2.9) * 0.5, // seconds until they check what stands around them
        new_: 0,
        path: null,
        sill: null,
        enter: undefined,
        room: null,
        off: null,
        then: undefined,
        kind: undefined,
        job: undefined,
        face: undefined,
        q: undefined,
        px: undefined,
        bits2: undefined,
        run_: undefined,
        glide: null,
      }
    })
    I.byHome = null
    I.crowd ||= new People.Crowd(64)
    I.kk = -1
  }
  // how many places of one kind to lay out: seats on the sand, tents, beds
  const wanted = (I, what) => {
    const most = (I.peaks[what] * I.n) / I.hh.length
    return Math.ceil(I.spare ? Math.max(most * 1.4, I.n * I.spare[what]) : most)
  }
  const finish = (job) => {
    for (;;) {
      const r = job.next()
      if (r.done) return r.value
    }
  }
  // spots on the sand, enough for that many: loose groups if there is room, closer together if there is not.
  // The spots there already are stay where they are, and new ones come in between and further along.
  function* sands(I, want, old) {
    let S = []
    const cell = 0.5,
      taken = new Map(),
      free = (x, y, g) => {
        if (!old.length) return true
        const k = Math.ceil(g / cell),
          i = Math.floor(x / cell),
          j = Math.floor(y / cell)
        for (let a = -k; a <= k; a++)
          for (let b = -k; b <= k; b++)
            for (const s of taken.get((i + a) * 9973 + j + b) || [])
              if (Math.hypot(s[0] - x, s[1] - y) < g) return false
        return true
      }
    for (const s of old) {
      const c = Math.floor(s[0] / cell) * 9973 + Math.floor(s[1] / cell)
      ;(taken.get(c) || taken.set(c, []).get(c)).push(s)
    }
    const HULL = I.city ? Geo.banks(I.st) : {},
      inPoly = (P, x, y) => {
        let c = false
        for (let i = 0, j = P.length - 1; i < P.length; j = i++)
          if (P[i][1] > y !== P[j][1] > y && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0])
            c = !c
        return c
      }
    const L = lands[I.st],
      leaf = { pine: 1.8, cypress: 0.7 }[L.K.kind] || 1.2
    for (const [g, d1, d2, inner] of [
      [0.95, 0.3, 0.2, 0.955],
      [0.84, 0.14, 0.1, 0.945],
      [0.74, 0.04, 0.05, 0.93],
      [0.62, 0, 0.03, 0.92],
      [0.52, 0, 0, 0.91],
      ...(I.city
        ? [
            [0.45, 0, 0, 0.91],
            [0.39, 0, 0, 0.9],
            [0.39, 0, 0, 0.87],
            [0.36, 0, 0, 0.85],
          ]
        : []),
    ]) {
      S = []
      const gap = Math.max(I.city ? 0.165 : 0.3, (I.p / U) * g)
      let c = 0
      for (let row = 0; row < (I.city ? 60 : 40); row++)
        for (let a = 0; ; a++) {
          const ang = (a * gap) / 47
          if (ang > 2.7) break
          if (a % 24 === 23) yield
          for (const s of a ? [1, -1] : [1]) {
            c++
            if (s < 0 && ang > 0.95) continue
            const q = 1.035 - ((row * gap) / 47) * 0.92,
              b = PIER + s * ang + ((rnd(c * 3.1) - 0.5) * 0.4 * gap) / 47,
              r = outR(I.st, b) * (q + ((rnd(c * 5.7) - 0.5) * 0.4 * gap) / 47)
            if (q < inner || Math.abs(r - (outR(I.st, b) * 0.945 - 0.8)) < 0.34 + (I.p / U) * 0.26) continue
            const x = Math.cos(b) * r,
              y = Math.sin(b) * r,
              h = L.height(x, y)
            if (
              h < 0.075 ||
              h > 0.8 ||
              L.height(x + 0.7, y) < 0.035 ||
              L.height(x - 0.7, y) < 0.035 ||
              L.height(x, y + 0.7) < 0.035 ||
              L.height(x, y - 0.7) < 0.035 ||
              Math.hypot(x - I.board[0], y - I.board[1]) < 2.6 ||
              (Math.abs(y * Math.cos(PIER) - x * Math.sin(PIER)) < 2.1 &&
                x * Math.cos(PIER) + y * Math.sin(PIER) > 0) ||
              Math.abs(y - midY(x) - wig(I.st, x)) < 6 ||
              (I.trees
                ? I.treeBy(x, y, (t) => (t.s * leaf * I.leafK) / 0.67 + 0.35)
                : L.trees.some((t) => Math.hypot(x - t.x, y - t.y) < t.s * leaf + 0.35)) ||
              (inner > (I.city ? 0 : 0.915) &&
                Math.abs(L.height(x + 0.7, y) - L.height(x - 0.7, y)) +
                  Math.abs(L.height(x, y + 0.7) - L.height(x, y - 0.7)) >
                  (I.city ? 0.34 : 0.3)) ||
              (I.city && Object.values(HULL).some((P) => inPoly(P, x, y))) ||
              L.marks.some((m) => Math.hypot(x - m.x, y - m.y) < m.r) ||
              (() => {
                const z = ((I.p / U) * 0.85) / 47,
                  u = b - PIER
                return u > -0.045 && u < 0.135 + z * 14 && q > 0.975 - z * 2.1 && q < 0.975 + z * 1.1
              })() ||
              (Math.abs((x - I.span[0]) * I.span[3] - (y - I.span[1]) * I.span[2]) < 2 &&
                Math.hypot(x - I.span[0], y - I.span[1]) < 8)
            )
              continue
            if (rnd(Math.floor(b * 9) + Math.floor(row / 2) * 0.1) < d1 || rnd(c * 1.9) < d2) continue
            if (!free(x, y, gap * 0.8)) continue
            S.push([x, y, b, ang * (s < 0 ? 1.7 : 1) + row * 0.05 + rnd(c * 2.3) * 0.5])
          }
        }
      if (S.length + old.length >= want) break
    }
    if (I.city) {
      const u = I.hs / U
      S = S.filter(
        (s) =>
          !I.homes.some(
            (h) => Math.abs(h.x - s[0]) < u * (0.55 + (h.wd > 1 ? 0.6 : 0)) && Math.abs(h.y - s[1]) < u * 0.55,
          ),
      )
    }
    // when the sand is full, the last ones wait on the grass of the two parks
    if (I.city && S.length + old.length < want) {
      const u = I.hs / U,
        g = Math.max(0.24, (I.p / U) * 0.56),
        T_ = I.town
      let c = 0
      for (const [a, o, w, h_] of City.PARKS)
        for (let i = -w; i < w; i += g)
          for (let j = -h_; j < h_; j += g) {
            c++
            const x = a + i + (rnd(c * 3.1) - 0.5) * g * 0.5,
              y = midY(x) + o + j + (rnd(c * 5.7) - 0.5) * g * 0.5,
              off = y - midY(x)
            if (
              (i / w) ** 2 + (j / h_) ** 2 > 0.94 ||
              Math.abs(off - T_.y0 - T_.pitch * clamp(Math.round((off - T_.y0) / T_.pitch), 0, T_.rows - 1)) <
                T_.half + 0.1 ||
              I.treeBy(x, y, (t) => ((t.s * leaf * I.leafK) / 0.67) * 0.6 + 0.2) ||
              I.homes.some(
                (q) => Math.abs(q.x - x) < u * (0.5 * (q.wd || 1)) + 0.35 && Math.abs(q.y - y) < u * 0.55 + 0.3,
              ) ||
              !free(x, y, g * 0.8)
            )
              continue
            S.push([x, y, rnd(c * 2.9) * TAU, 90 + Math.hypot(i, j) * 0.2 + rnd(c * 2.3)])
          }
    }
    S.sort((a, b) => a[3] - b[3])
    return old.concat(S)
  }
  // beds for that many, each on its own spot, and how big they are
  function bedsFor(I, most) {
    const wx = (I.p / U) * 0.92,
      wy = (I.p / U) * 1.55
    let sq = 2.1,
      beds = []
    for (let t = 0; t < 18; t++) {
      beds = []
      const gx = wx * sq,
        gy = wy * sq
      for (let r = 0, y = CARE[1] - CR[1] * 0.26; y < CARE[1] + CR[1] * 0.74; y += gy * (r % 2 ? 1.28 : 1), r++) {
        const half = CR[0] * 0.78 * Math.sqrt(Math.max(0, 1 - ((y - CARE[1]) / (CR[1] * 0.8)) ** 2))
        for (let x = -half; x <= half; x += gx)
          if (Math.abs(x) > gx * 0.55) beds.push([CARE[0] + x, y, Math.abs(x) * 0.6 + r * gy])
      }
      if (beds.length >= most) break
      sq *= 0.91
    }
    beds.sort((a, b) => a[2] - b[2])
    return [beds, Math.min(1, sq * 1.05)]
  }
  // the lowest free place, looked for from the lowest one that can be free
  const take = (I, key, p) => {
      const S = (I.slots[key] ||= [])
      let j = I.low[key] || 0
      while (j < S.length && S[j] !== null) j++
      S[j] = p.i
      I.low[key] = j + 1
      return j
    },
    give = (I, key, j) => {
      I.slots[key][j] = null
      I.low[key] = Math.min(I.low[key] || 0, j)
    },
    leave = (I, p) => {
      if (I.slots[p.key]?.[p.slot] === p.i) give(I, p.key, p.slot)
    }
  // tents stand on the open bank between the river and the fields, one for everybody without a home
  const dry = (I, x) => {
    const h = lands[I.st].height
    let o = 3.4
    while (o < NORTH - 1 && (h(x, midY(x) - o) < 0.12 || h(x, midY(x) - o - 0.6) - h(x, midY(x) - o + 0.5) > 0.1))
      o += 0.15
    return o
  }
  // A growing town pitches its tents in one fixed order, the flattest ground first, so no tent ever has to move.
  const pitches = (I) =>
    (I.pitch ||= (() => {
      const g = (I.p / U) * 1.62 * I.tentK,
        rows = Math.max(I.n < 200 ? 1 : 2, 1 + Math.floor((NORTH - 0.3 - 3.9 - g * 0.55) / (g * 1.12))),
        X_ = Array.from({ length: Math.floor(78 / g) }, (_, i) => -2 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * g)
          .filter(
            (x) =>
              bridges(I).every((b) => Math.abs(x - b) > 2 + g * 0.6) &&
              Math.hypot(x, midY(x) - 5) < outR(I.st, Math.atan2(midY(x) - 5, x)) * 0.92,
          )
          .map((x) => [x, dry(I, x)]),
        o = []
      for (const low of [true, false])
        for (let r = 0; r < rows; r++)
          for (const [x, d] of X_) if (d < 4.45 === low) o.push([x, midY(x) - d - r * g * 1.12])
      return o.concat(lawns(I, g))
    })())
  const camp = (I, j) => {
    if (I.spare) {
      const L = pitches(I)
      return L[j % L.length]
    }
    const g = (I.p / U) * 1.62 * I.tentK,
      X_ = (I.campX ||= Array.from(
        { length: Math.floor(78 / g) },
        (_, i) => -2 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * g,
      )
        .filter(
          (x) =>
            bridges(I).every((b) => Math.abs(x - b) > 2 + g * 0.6) &&
            Math.hypot(x, midY(x) - 5) < outR(I.st, Math.atan2(midY(x) - 5, x)) * 0.92,
        )
        .filter((x, i, A) => {
          const f = (A.flat_ ??= A.filter((x) => dry(I, x) < 4.45).length >= (I.n < 200 ? 1 : I.tentMax))
          return !f || dry(I, x) < 4.45
        })),
      R_ = Math.max(I.n < 200 ? 1 : 2, 1 + Math.floor((NORTH - 0.3 - 3.9 - g * 0.55) / (g * 1.12))),
      room = X_.length * R_
    I.tentShare ||= I.tentMax > room ? Math.max(1, Math.ceil(I.tentMax / (room + lawns(I, g).length))) : 1
    j = Math.floor(j / I.tentShare)
    const r = Math.floor(j / X_.length),
      x = X_[j % X_.length]
    const L = lands[I.st],
      K = (I.dryY ||= {}),
      X = Math.round(x * 2)
    if (K[X] == null) {
      K[X] = dry(I, x)
    }
    if (r >= R_) {
      const Y = lawns(I, g)
      if (Y.length) return Y[(j - X_.length * R_) % Y.length]
    }
    return [x, midY(x) - K[X] - r * g * 1.12]
  }
  // rows by the river, as many as fit; anyone left pitches on the empty lawns of the town, nearest the hall first
  const lawns = (I, g) =>
    (I.campY ||= (() => {
      const o = [],
        u = I.hs / U,
        L = lands[I.st]
      for (let f = 5.7; f < Geo.GREEN - 1.4; f += g * 1.12)
        for (let x = -41; x < 43; x += Math.min(0.4, g * 0.5)) {
          const y = midY(x) + f,
            h = L.height(x, y)
          if (
            Geo.lane(x) < 1.2 + g * 0.5 ||
            (o.length && o[o.length - 1][2] === f && x - o[o.length - 1][0] < g) ||
            Geo.landing(x) < 2 + g * 0.5 ||
            Math.hypot((x - Land.HALL[0]) / (8.4 + g * 0.5), (f - Land.HALL[1] - 1.4) / (5.2 + g * 0.5)) < 1 ||
            Math.hypot(x, y) > outR(I.st, Math.atan2(y, x)) * 0.9 ||
            Math.abs(L.height(x + 1, y) - h) + Math.abs(L.height(x, y + 1) - h) > 0.16 ||
            I.homes.some(
              (q) => Math.abs(q.x - x) < u * 0.5 * (q.wd || 1) + g * 0.55 && Math.abs(q.y - y) < u * 0.5 + g * 0.75,
            )
          )
            continue
          o.push([x, y, f])
        }
      return o
        .sort(
          (a, b) =>
            Math.hypot(a[0] - Land.HALL[0], a[1] - midY(a[0]) - 9) -
            Math.hypot(b[0] - Land.HALL[0], b[1] - midY(b[0]) - 9),
        )
        .map((q) => [q[0], q[1]])
    })())
  const roleOf = (I, p) => {
    const j = I.now.J[p.n]
    return j < NOT_WORKING ? 'S' + T(I.id).firms[j].id : j === UNABLE ? 'ill' : j === LOOKING ? 'seek' : 'gone'
  }
  // where somebody's own spot is right now. A worker's spot moves only when the fence does.
  // nobody stands in a fence: whoever would is moved the short way to one side of it
  const offRail = (I, x, y, more = 0) => {
    if (!I.rails?.length) return [x, y]
    const M = (I.railMap ||= (() => {
        const m = new Map()
        for (const r of I.rails) {
          const k = Math.floor(r[0] / 3) * 999 + Math.floor(r[1] / 3)
          ;(m.get(k) || m.set(k, []).get(k)).push(r)
        }
        return m
      })()),
      m = 0.3 + (I.p / U) * 0.26,
      i = Math.floor(x / 3),
      j = Math.floor(y / 3)
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (const [rx, ry, sx, sy, l] of M.get((i + a) * 999 + j + b) || []) {
          const dx = x - rx,
            dy = y - ry,
            u = dx * sy - dy * sx
          if (Math.abs(u) < m && Math.abs(dx * sx + dy * sy) < l / 2 + 0.15) {
            const g = (u < 0 ? -m - more : m + more) - u
            x += sy * g
            y -= sx * g
          }
        }
    return [x, y]
  }
  const spot = (I, p) => {
    const s = spot0(I, p)
    if (s[2] >= 1 && s[2] <= 3) {
      const o = offRail(I, s[0], s[1], ((rnd(p.i * 1.3) * I.p) / U) * 1.1)
      s[0] = o[0]
      s[1] = o[1]
    }
    if (I.solid && s[2] >= 1 && s[2] !== 7 && s[2] !== 9) {
      const o = Solid.push(I, s[0], s[1], (I.p / U) * 0.19)
      if (Solid.land(I, o[0], o[1])) {
        s[0] = o[0]
        s[1] = o[1]
      }
    }
    return s
  }
  // Asking the market is slow when it has hundreds of stalls, so an answer is good for half a second.
  const stallAt = (I, id) => {
    if (!I.stallOf) return null
    if (I.askedOf !== I.stallOf || Math.abs(now - I.askedAt) > 0.5) {
      I.askedOf = I.stallOf
      I.askedAt = now
      I.asked = new Map()
    }
    let d = I.asked.get(id)
    if (d === undefined) I.asked.set(id, (d = I.stallOf(id) || null))
    return d
  }
  function spot0(I, p) {
    const { key, slot } = p
    if (key === 'ill') {
      const b = I.beds[slot % I.beds.length]
      return [b[0], b[1], 0]
    }
    if (key === 'seek' && p.tent >= 0) {
      const c = camp(I, p.tent),
        g = I.p / U,
        w = I.spare ? Math.floor(p.tent / pitches(I).length) : p.tent % I.tentShare
      return [c[0] + g * (0.55 - w * 0.5), c[1] + g * (0.5 + (w % 2) * 0.12), 8, 1.571]
    }
    if (key === 'seek') {
      if (slot < I.queue) {
        const r = slot % 2,
          n = slot >> 1,
          g = (I.p / U) * 0.85,
          d = PIER + 0.135 + (n * g) / 47,
          dry = ((I.lineDry ||= {})[n] ??= (() => {
            let q = 0.975
            while (
              q > 0.9 &&
              lands[I.st].height(Math.cos(d) * outR(I.st, d) * q, Math.sin(d) * outR(I.st, d) * q) < 0.07
            )
              q -= 0.006
            return q
          })()),
          R = outR(I.st, d) * (dry - (r * g) / 47)
        return [Math.cos(d) * R, Math.sin(d) * R, 1]
      }
      const s = I.sand[(slot - I.queue) % I.sand.length]
      return [s[0], s[1], 2, s[2]]
    }
    if (key === 'gone') return [0, 0, 9]
    const f = FID[I.id][key.slice(1)],
      s = I.by[f.id]
    if (s && s.P.length && (slot < keepers(I, s, f) || slot >= keepers(I, s, f) + roomFor(I, s))) {
      const D = Solid.door(I, ['S', f.id])
      return [D[0][0], D[0][1], 7]
    }
    if (s && s.P.length) {
      const m = mid(s.P),
        cap = Math.min(roomFor(I, s), Math.max(6, (((staff(f, I.k) || 1) * I.n) / T(I.id).hh.length) * 1.15)),
        B = s.box,
        g = (I.p / U) * 0.7
      let x = 0,
        y = 0
      for (let t = 0; t < 12; t++) {
        const a = slot * 2.39996 + f.id + t * 1.13,
          q = Math.sqrt(t ? ((slot * 0.618 + t * 0.382) % 1) * 0.85 + 0.15 : ((slot % cap) + 0.7) / cap),
          cx = Math.cos(a),
          cy = Math.sin(a)
        let R = 60
        for (let i = 0, n = s.P.length; i < n; i++) {
          const A = s.P[i],
            B = s.P[(i + 1) % n],
            ex = B[0] - A[0],
            ey = B[1] - A[1],
            den = cx * ey - cy * ex
          if (Math.abs(den) < 1e-6) continue
          const t = ((A[0] - m[0]) * ey - (A[1] - m[1]) * ex) / den,
            w = ((A[0] - m[0]) * cy - (A[1] - m[1]) * cx) / den
          if (t > 0 && w >= -0.001 && w <= 1.001 && t < R) R = t
        }
        R = Math.max(R * 0.55, R - 1.7)
        x = m[0] + cx * R * q
        y = m[1] + cy * R * q
        if ((t < 9 && Geo.depth(s.P, x, y) < 1.15 + (I.p / U) * 0.22) || (t < 11 && !Solid.canReach(I, s, x, y)))
          continue
        if (
          t < 9
            ? (Math.abs(x - B[0]) > B[2] + g || Math.abs(y - B[1]) > B[3] + g) && !(s.deps && City.inYard(s, x, y, g))
            : !Land.under(s, x, y, g)
        )
          return [x, y, 3]
      }
      {
        x = B[0] + (B[2] + g) * (((slot * 0.618) % 1) * 2 - 1)
        y = B[1] + B[3] + g * (1 + (slot % 3))
      }
      return [x, y, 3]
    }
    if (f.k === 'Healthcare') {
      const a = slot * 2.4
      return [
        CARE[0] + Math.cos(a) * CR[0] * 0.5 * Math.sqrt(((slot + 1) / 24) % 1),
        CARE[1] + Math.sin(a) * CR[1] * 0.45 * Math.sqrt(((slot + 1) / 24) % 1),
        4,
      ]
    }
    if (f.k === 'PublicWorks') {
      const a = slot * 1.9,
        T_ = I.town,
        x = -38 + ((slot * 23.7) % 76),
        o = openNear(I, x, midY(x) + T_.y0 + T_.pitch * (slot % T_.rows) + ((slot % 2) - 0.5) * T_.half)
      return [o[0], o[1], 5]
    }
    // a shop without land is a stall in the market: two behind the counter, the others close by in front
    const st = stallAt(I, f.id)
    if (st) {
      const w = st.work[slot],
        r = (I.p / U) * (0.5 + 0.35 * Math.sqrt(slot)),
        o = w || openNear(I, st.buy[0] + Math.cos(slot * 2.4) * r, st.buy[1] + Math.abs(Math.sin(slot * 2.4)) * r)
      return [o[0], o[1], 6]
    }
    const h = I.homes[(slot * 13 + f.id) % I.homes.length]
    const o = openNear(I, h.x + (((rnd(slot) - 0.5) * I.hs) / U) * 0.9, h.y - ((h.side * I.hs) / U) * 0.78),
      qx = o[0] + (rnd(slot * 3.1 + 1) - 0.5) * 1.5,
      qy = o[1] + (rnd(slot * 5.3 + 2) - 0.5) * 1.1
    if (I.city)
      for (let t = 0; t < 8; t++) {
        const w = 2 + t * 0.9,
          X = o[0] + (rnd(slot * 3.1 + t * 7.3) - 0.5) * w * 1.3,
          Y = o[1] + (rnd(slot * 5.3 + t * 4.7) - 0.5) * w
        if (costAt(I, X, Y) && !inHome(I, X, Y)) return [X, Y, 6]
      }
    return costAt(I, qx, qy) ? [qx, qy, 6] : [o[0], o[1], 6]
  }
  // how many can work on a plot without standing in each other; the rest are indoors
  const roomFor = (I, s) => {
    let a = 0
    const P = I.city
      ? s.inP === s.P
        ? s.inn
        : ((s.inP = s.P), (s.inn = s.P.length && Geo.depth(s.P, ...mid(s.P)) > 1.5 ? Geo.inset(s.P, 1.3) : []))
      : s.P
    for (let i = 0, n = P.length; i < n; i++) {
      const A = P[i],
        B = P[(i + 1) % n]
      a += A[0] * B[1] - A[1] * B[0]
    }
    const z_ = I.city ? (I.p / U) * 0.9 : 0
    a = Math.max(0, Math.abs(a) / 2 - (s.box[2] + z_) * (s.box[3] + z_) * 4)
    return Math.max(3, Math.floor((a * (I.city ? 0.4 : 0.6)) / ((I.p / U) * 0.75) ** 2))
  }
  // a few of the staff serve inside; you meet them when the roof comes off
  const keepers = (I, s, f) => {
    const n = ((staff(f, I.k) || 0) * I.n) / T(I.id).hh.length
    return n < 3 ? 0 : Math.min(s.bays.size, Math.ceil(n * 0.22))
  }
  // what the job looks like
  const ACT = {
    wheat: 'rake',
    beds: 'rake',
    vines: 'pick',
    orchard: 'reach',
    flowers: 'pick',
    glass: 'pick',
    meadow: 'stand',
    sheets: 'reach',
    cars: 'fix',
    crates: 'haul',
    garden: 'pick',
    paper: 'haul',
    timber: 'saw',
  }
  const actOf = (I, p) => {
    if (!p.key || p.key[0] !== 'S') return null
    const f = FID[I.id][p.key.slice(1)],
      s = I.by[f.id]
    if (s) return p.slot % 5 === 4 ? 'haul' : ACT[Land.CROP(f)]
    return f.k === 'Healthcare' ? 'tend' : f.k === 'PublicWorks' ? 'rake' : p.slot % 2 ? 'reach' : 'pick'
  }
  const clear = (I, x0, y0, x1, y1) => Solid.clear(I, x0, y0, x1, y1, (I.p / U) * 0.13)
  const wayTo = (I, p, x, y) => {
    const s = p.key?.[0] === 'S' ? I.by[+p.key.slice(1)] : null
    if (s && s.P.length && inside(s.P, x, y)) return p.key
    if (p.key === 'ill' || Math.hypot((x - CARE[0]) / CR[0], (y - CARE[1]) / CR[1]) < 1) return 'C'
    if (p.key === 'seek') {
      const a = ((((Math.atan2(y, x) - PIER + 0.7 + 0.21) % TAU) + TAU) % TAU) / 0.42
      return 'b' + clamp(Math.floor(a), 0, 7)
    }
    const off = y - midY(x)
    let b = 1e9,
      h = 0
    I.homes.forEach((z) => {
      const d = (z.x - x) ** 2 + (z.y - y) ** 2
      if (d < b) {
        b = d
        h = z.hub
      }
    })
    return 'h' + h
  }
  // A shop may shift a little when its land changes. Whoever is in its doorway just then moves along with it.
  const hold = (I, p, room) => {
    const s = room[0] === 'S' ? I.by[room[1]] : null
    p.sill = s && { s, x: s.bx, y: s.by }
  }
  const along = (p) => {
    const { s, x, y } = p.sill,
      a = s.bx - x,
      b = s.by - y
    if (!a && !b) return
    p.sill.x = s.bx
    p.sill.y = s.by
    if (Math.hypot(a, b) > 0.5) return // it stands somewhere else altogether
    p.x += a
    p.y += b
    p.path = p.path.map((w, i) => (i < p.ghost ? [w[0] + a, w[1] + b, w[2]] : w))
    if (p.enter) {
      p.tx += a
      p.ty += b
    }
  }
  function send(I, p, x, y, way, then) {
    const from = p.st,
      room = p.room
    p.path = null
    p.ghost = 0
    p.sure = 0
    p.nope = 0
    p.room = null
    if ((from === 'in' || from === 'home') && room && !I.calm) {
      const D = Solid.door(I, room)
      // On a job change the old shop can already have moved away from the
      // worker. Only someone fully indoors starts again at the new threshold.
      const q = D?.at(-1), visible = I.moves && p.size > 0.01
      if (q && (!visible || Math.hypot(p.x - q[0], p.y - q[1]) < I.hs / U)) {
        if (!visible) {
          p.x = q[0]
          p.y = q[1]
          p.up = q[2]
        }
        p.path = D.slice(0, -1).reverse()
        p.ghost = p.path.length
        hold(I, p, room)
      }
    }
    p.tx = x
    p.ty = y
    p.way = way
    p.then = then
    p.off = null
    p.st = 'go'
    p.stuck = 0
    const d = Math.hypot(x - p.x, y - p.y),
      v = well(I, p),
      on = p.ride
    p.far = d
    p.want = !way || d < 17 || v === 1 ? 0 : v === 0 ? 2 : 1
    if (v === 1 && d > 26) p.want = 1
    if (on === 1 && !p.want && d > 3) p.want = 1
    if (on && !p.want) p.v = Math.min(p.v, (I.p / U) * 2.2)
    p.trip = 0
    p.enter = null
  }
  // more seats, tents or beds when a growing town needs them. Whoever has a place already keeps it, or shifts a little.
  function makeRoom(I) {
    const { seek, ill } = I.peaks
    if (!I.full && !I.making && seek + 8 > I.sand.length + I.queue) I.making = sands(I, wanted(I, 'seek') + 8, I.sand)
    if (ill > I.beds.length) {
      const [beds, z] = bedsFor(I, wanted(I, 'ill') + 6)
      if (beds.length > I.beds.length) {
        I.beds = nearby(I.beds, beds)
        I.bedTo = z
        I.shift = now + 4
      }
    }
  }
  // the new beds in such an order that everyone lying down keeps the one nearest to where they are
  const nearby = (old, beds) => {
    const left = [...beds],
      first = old.map(([x, y]) => {
        let b = 0,
          d = 1e9
        for (let i = 0; i < left.length; i++) {
          const e = (left[i][0] - x) ** 2 + (left[i][1] - y) ** 2
          if (e < d) {
            d = e
            b = i
          }
        }
        return left.splice(b, 1)[0]
      })
    return first.concat(left)
  }
  // the seats are looked for over several frames
  function roomOn(I, ms) {
    const end = performance.now() + ms
    while (I.making && performance.now() < end) {
      const r = I.making.next()
      if (!r.done) continue
      I.full = r.value.length < wanted(I, 'seek') + 8
      I.sand = r.value
      I.making = null
    }
  }
  // Shared tents are beyond the last pitch and are not drawn a second time.
  const tentKey = (I, j) => (I.spare && j >= pitches(I).length ? 'share' : 'tent')
  function pitchUp(I, p) {
    const j = take(I, 'tent', p)
    if (tentKey(I, j) === 'tent') return j
    I.slots.tent.length = j
    I.low.tent = j
    return j + take(I, 'share', p)
  }
  const strike = (I, p) => {
    const share = tentKey(I, p.tent) === 'share'
    give(I, share ? 'share' : 'tent', share ? p.tent - pitches(I).length : p.tent)
    p.tent = -1
  }
  // a change of circumstances: a new job, a lost one, an illness
  function turn(I, p, snap) {
    const r = roleOf(I, p),
      out = r !== 'gone' && r !== 'ill' && I.now.noHome(p.n),
      had = p.tent >= 0,
      shut = p.q && !p.q[0].live && !snap // the shop they are at has closed
    if (out && !had) p.tent = pitchUp(I, p)
    else if (!out && had) strike(I, p)
    if (p.key === r) {
      if ((shut || (out !== had && r === 'seek')) && !snap) {
        leaveQueue(p)
        const s = spot(I, p)
        send(I, p, s[0], s[1], wayTo(I, p, s[0], s[1]), 'arrive')
      }
      return
    }
    const first = !p.key
    leave(I, p)
    p.key = r
    p.slot = r === 'gone' ? 0 : take(I, r, p)
    p.job = actOf(I, p)
    if (first || snap || r === 'gone') {
      p.fade = first ? 2 : 1
      p.st = 'fade'
    } else {
      leaveQueue(p)
      const s = spot(I, p)
      send(I, p, s[0], s[1], wayTo(I, p, s[0], s[1]), 'arrive')
    }
  }
  // A new reading. In a village everybody hears at once; in a city word goes round over some frames.
  function change(I, k, snap) {
    const t = T(I.id)
    I.k = k
    I.now.take(t, k)
    I.peaks.read(t)
    I.queue = Math.min(26, Math.round(((I.now.seek * I.n) / I.hh.length) * 0.12))
    if (I.spare) makeRoom(I)
    I.todo = I.folk.length
    I.at ||= 0
    if (snap) I.at = 0
    if (snap || I.n <= 1200) hear(I, 1e9, snap)
  }
  function hear(I, ms, snap) {
    const end = performance.now() + ms,
      n = I.folk.length
    while (I.todo > 0) {
      turn(I, I.folk[I.at], snap)
      I.at = (I.at + 1) % n
      if (--I.todo % 16 === 0 && performance.now() > end) return
    }
  }
  // nobody sits down where the ground falls away under their feet
  const flat = (I, x, y, f) => {
    const b = I.p / U,
      h = groundAt(I, x, y)
    return Math.abs(h - groundAt(I, x + Math.cos(f) * 0.4 * b, y + Math.sin(f) * 0.4 * b)) < 0.1 * b * U
  }
  function arrive(I, p) {
    p.v = 0
    p.new_ = now
    p.ride = p.want = 0
    p.path = null
    p.ghost = 0
    p.up = 0
    const s = spot(I, p)
    p.kind = s[2]
    if (p.key === 'ill') {
      p.st = 'lie'
      p.x = s[0]
      p.y = s[1]
      if (p.size < 0.1) p.yaw = 0
    } else if (p.kind === 7) {
      p.st = 'in'
      p.room = ['S', +p.key.slice(1)]
      p.t = 14 + rnd(p.i + now) * 30
    } else if (p.key === 'seek') {
      p.st =
        p.kind === 1 ? 'queue' : (p.i * 7) % 10 < (p.kind === 8 ? 8 : 5) && flat(I, s[0], s[1], s[3]) ? 'sit' : 'wait'
      p.face = p.kind === 1 ? PIER : s[3]
      p.t = 5 + rnd(p.i + now) * 14
    } else {
      p.st = 'work'
      p.t = 3.5 + rnd(p.i * 3 + now) * 6
    }
  }
  const shopFor = (I, r) => {
    const k = I.k,
      fd = r % 1 < 0.62 ? 'Food' : 'Services',
      L = I.shops.filter((s) => s.f.k === fd && s.P.length)
    let q = rnd(r * 91.7) * L.reduce((a, s) => a + s.A, 0)
    for (const s of L) {
      q -= s.A
      if (q <= 0) return s
    }
    return L[0]
  }
  function next(I, p) {
    const r = rnd(p.i * 1.7 + Math.floor(now * 3) * 0.37),
      v = well(I, p),
      s = spot(I, p)
    if (p.st === 'counter') {
      p.bits |= BIT.bag
      leaveQueue(p)
      const h = I.homes[p.home],
        R = p.key[0] === 'S' && r < 0.5
      if (R) return send(I, p, s[0], s[1], wayTo(I, p, s[0], s[1]), 'arrive')
      const D = Solid.door(I, ['h', p.home])
      return send(I, p, D[0][0], D[0][1], 'h' + h.hub, 'home')
    }
    if (p.st === 'in') {
      const s_ = I.by[+p.key.slice(1)],
        in_ = s_ && s_.P.length ? (I.slots[p.key] || []).length - roomFor(I, s_) : 1
      if (r > 0.3 * Math.min(1, (I.city ? 4 + s_?.bays.size * 1.5 : 40) / Math.max(1, in_))) {
        p.t = 10 + rnd(now + p.i) * 8
        return
      }
      const z = s_ && s_ !== I.cutS && I.p / U
      if (!z) {
        p.t = 6
        return
      }
      return send(
        I,
        p,
        I.city ? s_.box[0] + (rnd(p.i + now) - 0.5) * 2 * (s_.box[2] + z) : p.x + (rnd(p.i + now) - 0.5) * z * 5,
        p.y + z * (1 + rnd(now) * 2),
        null,
        'air',
      )
    }
    if (s[2] === 7 && p.st !== 'counter' && p.st !== 'home')
      return send(I, p, s[0], s[1], Math.hypot(p.x - s[0], p.y - s[1]) > 3 ? wayTo(I, p, s[0], s[1]) : null, 'arrive')
    if (p.st === 'home') {
      p.bits &= ~BIT.bag
      return send(I, p, s[0], s[1], wayTo(I, p, s[0], s[1]), 'arrive')
    }
    if (v === 2 && r < (p.key === 'seek' ? 0.035 : 0.05)) {
      const z = shopFor(I, p.i * 0.77 + now)
      if (z) {
        return queueAt(I, p, z)
      }
    }
    if (p.key === 'seek') {
      if ((p.kind === 2 || p.kind === 8) && r > 0.84 && p.st !== 'sit') {
        const a = rnd(p.i + now) * TAU,
          x = s[0] + Math.cos(a) * 3.2,
          y = s[1] + Math.sin(a) * 3.2
        if (costAt(I, x, y) && lands[I.st].height(x, y) > 0.055 && clear(I, p.x, p.y, x, y))
          return send(I, p, x, y, null, 'pause')
      }
      {
        const d_ = Math.hypot(p.x - s[0], p.y - s[1])
        if (d_ > 0.5) return send(I, p, s[0], s[1], d_ > 6 ? wayTo(I, p, s[0], s[1]) : null, 'arrive')
      }
      p.t = 6 + r * 12
      if (p.st === 'wait' && r > 0.3 && r < 0.4) p.st = 'sit'
      else if (p.st === 'sit' && r < 0.12) p.st = 'wait'
      return
    }
    // the next bit of work, close by
    const c = 1.6 + rnd(p.i + 9) * 1.8,
      S = I.by[+p.key.slice(1)],
      far_ = Math.hypot(p.x - s[0], p.y - s[1]),
      body = I.p / U
    for (let t = 0; t < 4; t++) {
      const a = rnd(p.i * 2.3 + Math.floor(now) + t * 1.7) * TAU
      let x = s[0] + Math.cos(a) * c,
        y = s[1] + Math.sin(a) * c * 0.8
      if (
        S && S.P.length
          ? !inside(S.P, x + Math.cos(a), y + Math.sin(a)) || !Solid.canReach(I, S, x, y)
          : !costAt(I, x, y)
      )
        continue
      ;[x, y] = offRail(I, x, y, rnd(p.i * 1.3) * body)
      ;[x, y] = Solid.push(I, x, y, body * 0.19)
      if (crowded(I, p, x, y) || !clear(I, p.x, p.y, x, y)) continue
      return send(I, p, x, y, null, 'work')
    }
    if (far_ > 0.6) return send(I, p, s[0], s[1], far_ > 6 ? wayTo(I, p, s[0], s[1]) : null, 'work')
    p.t = 3 + r * 4
  }
  function queueAt(I, p, s) {
    const Q = (s.queue ||= [])
    let j = Q.indexOf(null)
    if (j < 0) j = Q.length
    if (j > 17) return
    Q[j] = p
    p.q = [s, j]
    const g = (I.p / U) * 0.8,
      w = (j % 3) - 1,
      y = s.box[1] + s.box[3] + 0.55 + (Math.floor(j / 3) + 0.6) * g
    send(I, p, s.bx + ((0.5 * I.hs) / U) * 0.2 + w * g * 1.1, y, 'S' + s.f.id, 'counter')
  }
  const leaveQueue = (p) => {
    if (p.q) {
      p.q[0].queue[p.q[1]] = null
      p.q = null
    }
  }
  const turnTo = (p, a, dt, k = 7) => {
    let d = (a - p.yaw) % TAU
    if (d > Math.PI) d -= TAU
    if (d < -Math.PI) d += TAU
    const s = clamp(d * k, -5.5, 5.5) * dt
    p.yaw += Math.abs(s) > Math.abs(d) ? d : s
    return Math.abs(d)
  }
  // who is standing or walking where, looked up afresh every frame, so that nobody walks through anybody
  const spotOf = (z, x, y) =>
    clamp(Math.floor((y + E) / z.c), 3, z.g - 4) * z.g + clamp(Math.floor((x + E) / z.c), 3, z.g - 4)
  const hood = (I) => {
    const c = clamp((0.7 * I.p) / U, 0.34, 1.5),
      g = Math.ceil((2 * E) / c),
      S = I.folk,
      z =
        I.hood?.c === c && I.hood.n.length >= S.length
          ? I.hood
          : (I.hood = { c, g, h: new Int32Array(g * g), f: new Int32Array(g * g), n: new Int32Array(S.length), fn: [] })
    z.h.fill(-1)
    z.f.fill(-1)
    z.fn.length = 0
    const V = (I.movers ||= []),
      vans = (I.vans ||= []),
      b = I.p / U
    V.length = vans.length = 0
    if (I.reapers) for (let i = 0; i < I.reapers.length; i++) V.push(I.reapers[i])
    for (let i = 0, n = S.length; i < n; i++) {
      const p = S[i]
      if (p.vs > 0.3) {
        vans.push(p)
        const e = b * 0.4,
          a = Math.sin(p.yaw) * e,
          o = Math.cos(p.yaw) * e
        V.push(
          [p.x + a, p.y + o, e * 1.05, p.i],
          [p.x - a, p.y - o, e * 1.05, p.i],
          [p.x + a * 2.7, p.y + o * 2.7, e * 0.9, p.i],
          [p.x + a * 4.3, p.y + o * 4.3, e * 0.9, p.i],
        )
      } else if (p.ghost && p.st === 'go' && p.size > 0.4) V.push([p.x, p.y, 0.16 * b, p.i])
      else if (p.size < 0.4 || p.st === 'in' || p.st === 'home' || p.st === 'lie' || p.ghost) continue
      const q = spotOf(z, p.x, p.y)
      z.n[p.i] = z.h[q]
      z.h[q] = p.i
    }
    const fn = z.fn,
      all = g * g
    for (let v = 0; v < V.length; v++) {
      const m = V[v],
        k = Math.ceil((m[2] + 0.2 * b) / c),
        q = spotOf(z, m[0], m[1])
      for (let j = -k; j <= k; j++)
        for (let i = -k; i <= k; i++) {
          const o = q + j * g + i
          if (o < 0 || o >= all) continue
          fn.push(v, z.f[o])
          z.f[o] = fn.length - 2
        }
    }
  }
  const crowded = (I, p, x, y) => {
    const z = I.hood
    if (!z) return false
    const R = (0.34 * I.p) / U,
      k = Math.min(3, Math.ceil(R / z.c)),
      q = spotOf(z, x, y),
      S = I.folk
    for (let j = -k; j <= k; j++)
      for (let i = -k; i <= k; i++)
        for (let n = z.h[q + j * z.g + i]; n >= 0; n = z.n[n]) {
          const o = S[n],
            a = o.x - x,
            b = o.y - y
          if (a * a + b * b < R * R && o !== p && o.st !== 'go') return true
        }
    return false
  }
  // walking up to somebody: bear to one side of them, and never closer than a shoulder's width. The van slows down for people instead, and a bike waits behind the van.
  const RO = { turn: 0, slow: 1, x: 0, y: 0, k: 1.2 }
  function round_(I, p, w, body, ride) {
    RO.turn = 0
    RO.slow = 1
    RO.x = RO.y = 0
    RO.k = 1.2
    if (I.n > 1200 && (!p.on || (I.tall < 6 && ride !== 2))) return RO
    const hx = Math.sin(w),
      hy = Math.cos(w),
      R = body * (ride === 2 ? 2.3 : ride ? 0.95 : 0.66)
    const z = I.hood
    if (z) {
      const k = Math.min(3, Math.ceil(R / z.c)),
        q = spotOf(z, p.x, p.y),
        S = I.folk
      for (let j = -k; j <= k; j++)
        for (let i = -k; i <= k; i++)
          for (let n = z.h[q + j * z.g + i]; n >= 0; n = z.n[n]) {
            const o = S[n],
              a = o.x - p.x,
              b = o.y - p.y,
              l = a * a + b * b
            if (!(l < R * R)) continue
            if (o === p || (o.vs > 0.3 && (ride !== 2 || Math.cos(o.yaw - p.yaw) < 0.3))) continue
            const f = a * hx + b * hy,
              s = a * hy - b * hx
            if (ride === 2) {
              if (f > 0 && Math.abs(s) < 0.5 * body)
                RO.slow = Math.min(RO.slow, clamp((f - 0.95 * body) / (1.2 * body), 0.06, 1))
              continue
            }
            const e = Math.sqrt(l)
            if (f > 0 && e > 1e-4)
              RO.turn +=
                ((Math.abs(s) < 0.02 * body ? (p.i > o.i ? 1 : -1) : s > 0 ? -1 : 1) * (1 - e / R) * 1.15 * f) / e
            if (e < 0.3 * body) {
              const k = e > 1e-4 ? (0.3 * body - e) / e : 0
              RO.x -= a * k
              RO.y -= b * k
            }
          }
    }
    if (ride === 1 && I.vans)
      for (let i = 0; i < I.vans.length; i++) {
        const o = I.vans[i],
          a = o.x - p.x,
          b = o.y - p.y,
          f = a * hx + b * hy
        if (f > 0 && f < 2.3 * body && Math.abs(a * hy - b * hx) < 0.55 * body && Math.cos(o.yaw - p.yaw) > -0.2)
          RO.slow = Math.min(RO.slow, clamp((f - 1.2 * body) / (1.1 * body), 0.02, 1))
      }
    RO.turn = clamp(RO.turn, -1, 1)
    if (ride !== 2) {
      const m = shove(I, p, body)
      if (m) {
        RO.x += m[0]
        RO.y += m[1]
        RO.k = ride ? 5 : 3
      }
    }
    return RO
  }
  // the van and the harvester coming through: how far to step out of their way. The answer is good until the next one is asked for.
  const SH = [0, 0, 0]
  const shove = (I, p, body) => {
    const z = I.hood
    if (!z) return null
    let near = false
    for (let n = z.f[spotOf(z, p.x, p.y)]; n >= 0; n = z.fn[n + 1]) {
      const m = I.movers[z.fn[n]]
      if (m[3] === p.i) continue
      const a = p.x - m[0],
        b = p.y - m[1],
        // not the squares: whoever was just moved out stands at exactly R, where the two round differently
        d = Math.sqrt(a * a + b * b),
        R = m[2] + 0.18 * body
      if (d < R && d > 1e-4) {
        const k = (R - d) / d
        if (!near) SH[0] = SH[1] = 0
        near = true
        SH[0] += a * k
        SH[1] += b * k
      }
    }
    if (!near) return null
    SH[2] = Math.sqrt(SH[0] * SH[0] + SH[1] * SH[1]) || 1
    return SH
  }
  // two people on one spot: the later one takes a step to the side
  const apart = (I, p, body) => {
    const z = I.hood
    if (!z) return null
    const R = 0.27 * body,
      k = Math.min(3, Math.ceil(R / z.c)),
      q = spotOf(z, p.x, p.y),
      S = I.folk
    for (let j = -k; j <= k; j++)
      for (let i = -k; i <= k; i++)
        for (let n = z.h[q + j * z.g + i]; n >= 0; n = z.n[n]) {
          const o = S[n],
            a = o.x - p.x,
            b = o.y - p.y,
            l = a * a + b * b
          if (!(l < R * R) || !(o.i < p.i) || o.st === 'go' || o.vs > 0.3) continue
          // the first one found decides
          const e = Math.sqrt(l),
            u = e > 0.01 ? -a / e : Math.sin(p.i * 2.4),
            v = e > 0.01 ? -b / e : Math.cos(p.i * 2.4),
            to = Solid.push(I, p.x + u * 0.14 * body, p.y + v * 0.14 * body, body * 0.15, p.i),
            dx = to[0] - p.x,
            dy = to[1] - p.y
          return Solid.land(I, to[0], to[1]) && Math.sqrt(dx * dx + dy * dy) < 0.4 * body ? to : null
        }
    return null
  }
  // a fence has just moved and this spot is not on the map of the way yet: the nearest one that is
  const joinAt = (I, D, q) => {
    const M = I.M
    for (let k = 1; k < 15; k++)
      for (let a = 0; a < 16; a++) {
        const o = q + Math.round(Math.cos(a * 0.3927) * k) + Math.round(Math.sin(a * 0.3927) * k) * M
        if (o >= 0 && o < M * M && D[o] < 1e9 && I.cost[o])
          return [((o % M) + 0.5) * I.cs - E, (Math.floor(o / M) + 0.5) * I.cs - E]
      }
    return null
  }
  // the spot this many steps further along the way
  const ahead = (I, p, n) => {
    const D = I.ways?.get(p.way)?.D
    if (!D) return null
    const M = I.M
    let q = clamp(Math.floor((p.y + E) / I.cs), 1, M - 2) * M + clamp(Math.floor((p.x + E) / I.cs), 1, M - 2)
    if (D[q] >= 1e9) {
      const o = openNear(I, p.x, p.y)
      q = clamp(Math.floor((o[1] + E) / I.cs), 1, M - 2) * M + clamp(Math.floor((o[0] + E) / I.cs), 1, M - 2)
    }
    for (let t = 0; t < n; t++) {
      let b = q
      if (D[q + 1] < D[b]) b = q + 1
      if (D[q - 1] < D[b]) b = q - 1
      if (D[q + M] < D[b]) b = q + M
      if (D[q - M] < D[b]) b = q - M
      if (b === q) break
      q = b
    }
    return [((q % M) + 0.5) * I.cs - E, (Math.floor(q / M) + 0.5) * I.cs - E]
  }
  // after a jump in time everybody is put where they belong at once: sort out who stands in what before it is seen
  const settle = (I) => {
    hood(I)
    for (let t = 0; t < 3; t++) {
      for (const p of I.folk) {
        if (!/work|wait|sit|queue/.test(p.st) || (p.size > 0.98 && t > 1)) continue
        const b = I.p / U,
          o = Solid.push(I, p.x, p.y, b * 0.15, p.i)
        p.x = o[0]
        p.y = o[1]
        const a = apart(I, p, b)
        if (a) {
          p.x = a[0]
          p.y = a[1]
        }
      }
      hood(I)
    }
  }
  // how much of the way to a new pose one moment covers. Nearly everybody in one picture has the same moment.
  let easeDt = -1,
    ease7 = 0,
    ease11 = 0
  const STAND = { work: 1, wait: 1, sit: 1, queue: 1, counter: 1 }
  // one person, one moment
  function live(I, p, dt) {
    if (!p.fade && !I.cutS) {
      // out of sight behind a door, or asleep: nothing to work out until something changes
      if ((p.st === 'in' || p.st === 'home') && p.size === 0 && p.t > dt && !p.vs) {
        p.t -= dt
        return
      }
      if (p.st === 'lie' && p.size === 1 && p.md === 3 && p.bl === 1 && p.dress >= 0 && p.rest === I.k && !(now < I.shift)) return
    }
    const body = I.p / U,
      tall = body * (I.look || 1),
      v = well(I, p)
    let amp = 0,
      lean = v === 1 ? 0.2 : p.age > 57 ? 0.06 : 0,
      al = 0,
      ar = 0,
      el = 0.15,
      hd = (1 - I.now.M[p.n] / 100) * 0.28 - 0.02,
      hy = 0,
      md = 0,
      bits = p.bits & BIT.bag
    if (p.fade) {
      p.size = Math.max(0, p.size - dt * 6)
      if (p.size <= 0 || p.fade === 2) {
        leaveQueue(p)
        p.bits = 0
        const g = p.key === 'gone'
        if (g) {
          p.size = 0
          return
        }
        const s = spot(I, p)
        p.x = s[0]
        p.y = s[1]
        p.fade = 0
        p.ride = 0
        arrive(I, p)
        p.t = rnd(p.i * 7.7) * 9
        if (p.st === 'lie') p.yaw = 0
        else if (p.st === 'queue') p.yaw = 1.571 - PIER
        else if (p.face != null) p.yaw = 1.571 - p.face
        else p.yaw = rnd(p.i) * TAU
        p.dress = -1
        p.z = groundAt(I, p.x, p.y)
      }
    } else if (p.size < 1 && p.st !== 'home' && p.st !== 'in') p.size = Math.min(1, p.size + dt * 5)
    if (p.st === 'go') {
      const real = !I.calm && !!I.solid
      if (p.sill) {
        if (p.ghost && p.path) along(p)
        else p.sill = null
      }
      let dx = p.tx - p.x,
        dy = p.ty - p.y,
        d = Math.sqrt(dx * dx + dy * dy),
        ok = true,
        w_ = null
      p.trip = (p.trip || 0) + dt
      // bikes and the van keep to the lanes; in a yard, at a door and on the care garden everybody is on foot
      {
        const c = p.want && !p.ghost ? costAt(I, p.x, p.y) : 99,
          w =
            c <= (p.want === 2 ? 11 : 22) &&
            !yardAt(I, p.x, p.y) &&
            (p.want === 1 || Math.hypot((p.x - CARE[0]) / CR[0], (p.y - CARE[1]) / CR[1]) > 0.8)
              ? p.want
              : 0
        if (w === p.ride) p.rw = 0
        else if ((p.rw = (p.rw || 0) + dt) > 0.3 || p.ghost) {
          p.ride = w
          p.rw = 0
        }
      }
      const ride = p.ride,
        r = body * (ride === 2 ? 0.36 : ride ? 0.15 : 0.13)
      // one straight walk after another: round something, or through a door
      if (p.path) {
        let w = p.path[0]
        while (w) {
          const a = w[0] - p.x,
            b = w[1] - p.y
          if (!(Math.sqrt(a * a + b * b) < (p.ghost ? 0.1 : p.path.length > 1 || p.way ? 0.4 : 0.05) * body + 0.03)) break
          p.path.shift()
          if (p.ghost) p.ghost--
          w = p.path[0]
        }
        if (
          w &&
          !p.ghost &&
          !p.way &&
          p.path.length === 1 &&
          p.stuck > 0.3 &&
          Math.hypot(p.tx - p.x, p.ty - p.y) < 0.5 * body
        ) {
          w = null
          p.tx = p.x
          p.ty = p.y
          p.sure = 1
          p.path = null
        } else if (w) w_ = w
        else {
          p.path = null
          if (!p.way) p.sure = p.enter ? 1 : 0
        }
      }
      if (!p.path && !p.sure) {
        if (p.way && d < 5.5 && clear(I, p.x, p.y, p.tx, p.ty)) {
          p.way = null
          p.sure = 1
        }
        if (p.way) {
          const D = field(I, p.way)
          if (!D) ok = false
          else {
            const M = I.M,
              i = clamp(Math.floor((p.x + E) / I.cs), 1, M - 2),
              j = clamp(Math.floor((p.y + E) / I.cs), 1, M - 2),
              q = j * M + i,
              d0 = D[q]
            if (d0 < 14) p.way = null
            else {
              let ax = 0,
                ay = 0
              for (let b = -1; b <= 1; b++)
                for (let a = -1; a <= 1; a++) {
                  if (!a && !b) continue
                  const e = D[q + b * M + a]
                  if (e >= 1e9) continue
                  const g = d0 - e
                  if (g > 0) {
                    const w = (g * g) / (a && b ? 2.83 : 1)
                    ax += a * w
                    ay += b * w
                  }
                }
              if (d0 >= 1e9) {
                const o = joinAt(I, D, q)
                if (!o) {
                  p.nope += dt * 4
                  ok = false
                } else if (!real) {
                  ax = o[0] - p.x
                  ay = o[1] - p.y
                } else if (I.plans > 0) {
                  I.plans--
                  const P = clear(I, p.x, p.y, o[0], o[1]) ? [o] : Solid.path(I, p.x, p.y, o[0], o[1], r, p.i, 6000)
                  if (P?.length) {
                    p.path = P
                    w_ = P[0]
                  } else {
                    p.nope++
                    ok = false
                  }
                } else ok = false
              }
              if (!w_ && ok) {
                const l = Math.sqrt(ax * ax + ay * ay) || 1,
                  sd = p.side * 0.5
                dx = ax / l - (ay / l) * sd
                dy = ay / l + (ax / l) * sd
                d = 99
              }
            }
          }
        }
        if (!p.way && !p.sure) {
          if (!real || clear(I, p.x, p.y, p.tx, p.ty)) p.sure = 1
          else if (I.plans > 0) {
            I.plans--
            const P = Solid.path(I, p.x, p.y, p.tx, p.ty, r, p.i)
            p.sure = 1
            if (P?.length) {
              p.path = P
              w_ = P[0]
            } else {
              p.nope++
              p.sure = 0
            }
          } else ok = false
        }
      }
      if (w_) {
        dx = w_[0] - p.x
        dy = w_[1] - p.y
        d = Math.sqrt(dx * dx + dy * dy) + (p.path.length > 1 || p.way ? 9 : 0)
      }
      const top =
          body *
          p.gait *
          (p.ghost
            ? 0.95
            : (v === 1 ? (ride ? 0.85 : 0.62) : 1) *
              (ride === 1 ? 3.5 : ride === 2 ? 5.2 : d > 8 || p.far > 9 ? 1.45 : 1)),
        stop = Math.min(top, 0.25 * body + d * (ride ? 1.15 : 2.4))
      let w = Math.atan2(dx, dy)
      const N_ = real && ok && !p.ghost ? round_(I, p, w, body, ride) : null
      if (N_ && d > 0.5 * body) w += N_.turn
      const off = ok ? turnTo(p, w, dt, ride ? 5 : 7) : 0,
        want = ok ? stop * clamp(1.25 - off * 0.9, 0.12, 1) * (N_ ? N_.slow : 1) : 0
      p.v += clamp(want - p.v, -dt * body * (N_ && N_.slow < 0.6 ? 14 : 6), dt * body * (ride ? 2.6 : 3))
      if (p.md === 2 && !ride) p.v = Math.min(p.v, body * 2.2)
      const d_ = w_ ? Math.sqrt(dx * dx + dy * dy) : d,
        st = Math.min(p.v * dt, d_)
      let nx = p.x + Math.sin(p.yaw) * st,
        ny = p.y + Math.cos(p.yaw) * st
      if (d_ < (p.ghost ? 2 : 0.8) * body) {
        nx = p.x + (dx / (d_ || 1)) * st
        ny = p.y + (dy / (d_ || 1)) * st
      }
      if (p.ghost) {
        const h = w_?.[2] || 0
        p.up = (p.up || 0) + (h - (p.up || 0)) * Math.min(1, st / Math.max(d_, 0.02))
      } else {
        p.up = 0
        if (real) {
          if (N_) {
            const l = Math.sqrt(N_.x * N_.x + N_.y * N_.y),
              k = l ? Math.min(1, (dt * body * N_.k) / l) : 0
            nx += N_.x * k
            ny += N_.y * k
          }
          const o = Solid.push(I, nx, ny, r, p.i),
            a = o[0] - nx,
            b = o[1] - ny,
            l = Math.sqrt(a * a + b * b),
            k = l > 0.12 * body ? Math.min(1, (dt * Math.max(body * (I.moves ? 7 : 3), 1.6)) / l) : 1
          nx += a * k
          ny += b * k
          if (!Solid.land(I, nx, ny) && Solid.land(I, p.x, p.y)) {
            if (Solid.land(I, nx, p.y)) ny = p.y
            else if (Solid.land(I, p.x, ny)) nx = p.x
            else {
              nx = p.x
              ny = p.y
            }
          }
        }
      }
      const mx = nx - p.x,
        my = ny - p.y,
        moved = Math.sqrt(mx * mx + my * my)
      p.x = nx
      p.y = ny
      const vb = moved / dt / tall
      if (ride) {
        md = ride === 1 ? 2 : 4
        if (ride === 1) bits |= BIT.bike
        p.u += moved / (tall * 2.4)
        amp = 0
      } else {
        amp = clamp(Math.sqrt(vb / 1.02), 0, 1.35)
        if (amp > 0.02) p.u += moved / (tall * p.scale * 0.84 * Math.max(amp, 0.25))
      }
      hy = 0
      if (ride === 1 && !p.way && d < 1.6 && p.v < body * 2.1) p.want = 0
      // held up: look for another way round. If there is none, stop here rather than disappear.
      if (real && !p.ghost && ok && N_.slow > 0.5) {
        if (moved < 0.3 * Math.max(p.v, 0.25 * body) * dt) p.stuck += dt
        else p.stuck = Math.max(0, p.stuck - dt * 2)
        if (p.stuck > 0.5 && I.plans > 0) {
          I.plans--
          p.stuck = 0
          p.nope += 0.5
          let T_ = [p.tx, p.ty]
          if (p.way)
            for (const n of [16, 22, 29, 11]) {
              const o = ahead(I, p, n)
              if (o && !Solid.hit(I, o[0], o[1], r, p.i)) {
                T_ = o
                break
              }
            }
          const P = Solid.path(I, p.x, p.y, T_[0], T_[1], r, p.i, 6000)
          if (P?.length) p.path = P
          else p.nope++
        } else if (p.nope > 0 && p.stuck < 0.1) p.nope = Math.max(0, p.nope - dt * 0.4)
      }
      if (p.nope > 4 || p.trip > 90) {
        p.nope = 0
        p.trip = 0
        p.path = null
        p.way = null
        p.want = p.ride = 0
        if (p.key === 'ill' || (I.solid && Solid.hit(I, p.x, p.y, 0, p.i)) || !p.on) p.fade = 1
        else {
          p.st = p.key[0] === 'S' ? 'work' : 'wait'
          p.t = 5 + rnd(p.i + now) * 6
        }
      } else if (
        !p.path &&
        !p.way &&
        (p.enter || d < 0.06 * body + 0.03 || (d < 0.4 && p.v < 0.02) || (p.stuck > 0.3 && d < 0.5 * body))
      ) {
        const t = p.then,
          room =
            real &&
            !p.enter &&
            (t === 'home'
              ? ['h', p.home]
              : t === 'arrive' && p.key[0] === 'S' && spot(I, p)[2] === 7
                ? ['S', +p.key.slice(1)]
                : null),
          D = room && Solid.door(I, room)
        if (D) {
          p.enter = room
          p.path = D.slice(1)
          p.ghost = p.path.length
          hold(I, p, room)
          const e = D[D.length - 1]
          p.tx = e[0]
          p.ty = e[1]
          p.want = 0
        } else {
          p.v = 0
          if (t === 'arrive') arrive(I, p)
          else if (t === 'work') {
            p.st = 'work'
            p.t = 3 + rnd(p.i + now) * 6
          } else if (t === 'counter') {
            p.st = 'counter'
            p.t = 2.4 + rnd(p.i + now) * 3
            p.face = null
          } else if (t === 'home') {
            p.st = 'home'
            p.room = ['h', p.home]
            p.t = 4 + rnd(p.i + now) * 9
          } else {
            p.st = 'wait'
            p.t = 2 + rnd(p.i + now) * 5
          }
        }
      }
    } else {
      p.v = 0
      p.t -= dt
      if (p.vs) p.ride = p.want = 0
      if (!I.calm && I.solid && !p.fade && STAND[p.st]) {
        // whatever moves up against somebody standing there, they step aside for it
        const m = shove(I, p, body)
        if (m) {
          p.x += m[0] * Math.min(1, (dt * body * 3) / m[2])
          p.y += m[1] * Math.min(1, (dt * body * 3) / m[2])
          p.off = null
          p.new_ = now
        } else if ((p.look -= dt) < 0) {
          p.look = p.key[0] !== 'S' && now - (p.new_ || 0) > 3 ? 0.5 : p.on && (I.n < 2500 || I.tall > 3) ? 0.06 : 0.26
          const sV = I.solid.v,
            pV = I.paintV || 0
          if (p.clrV === sV && p.clrPV === pV && p.clrX === p.x && p.clrY === p.y && p.clrP === I.p) {
            if (now - (p.new_ || 0) < 3) p.off = apart(I, p, body)
          } else {
            const o = Solid.push(I, p.x, p.y, body * 0.15, p.i),
              ox = o[0] - p.x,
              oy = o[1] - p.y,
              l = Math.sqrt(ox * ox + oy * oy)
            if (l > 0.3 * body && !RM) {
              const t = p.st === 'work' ? 'work' : 'pause'
              send(I, p, o[0], o[1], null, t)
              p.path = [[o[0], o[1], 0]]
              p.ghost = 1
            } else if (l > 0.004) {
              p.off = o
              // a border that is still moving would catch up with them
              if (I.moves) p.look = 0
            } else {
              p.clrV = sV
              p.clrPV = pV
              p.clrX = p.x
              p.clrY = p.y
              p.clrP = I.p
              if (now - (p.new_ || 0) < 3) p.off = apart(I, p, body)
            }
          }
        }
      }
      if (p.off && p.st !== 'lie' && p.st !== 'go') {
        const a = p.off[0] - p.x,
          b = p.off[1] - p.y,
          d = Math.sqrt(a * a + b * b),
          k = Math.min(1, (dt * body * (I.moves ? 6 : 1.5)) / (d || 1))
        p.x += a * k
        p.y += b * k
        if (k === 1) p.off = null
      }
      if (p.t < 0 && p.st !== 'lie' && !RM && !I.calm) next(I, p)
      const w = now * (2.1 + p.gait) + p.i
      hy = Math.sin(now * 0.37 + p.i * 2.2) * Math.max(0, Math.sin(now * 0.23 + p.i)) * 0.7
      if (p.st === 'home' || p.st === 'in') p.size = Math.max(0, p.size - dt * 4)
      else if (p.st === 'lie') {
        if (now < I.shift) {
          // beds move closer together
          const b = I.beds[p.slot % I.beds.length],
            d = Math.hypot(b[0] - p.x, b[1] - p.y),
            u = RM ? 1 : Math.min(1 - Math.exp(-dt * 2.4), (dt * 4) / (d || 1))
          p.x += (b[0] - p.x) * u
          p.y += (b[1] - p.y) * u
        }
        md = turnTo(p, 0, dt, 9) < 0.05 ? 3 : 0
        // settled when the head and the arms have come to rest too
        p.rest = p.bl === 1 && Math.abs(p.hd) + Math.abs(p.hy) + Math.abs(p.lean) + p.a < 0.004 ? I.k : -1
        hd = 0
        hy = 0
        lean = 0
      } else if (p.st === 'sit') {
        md = 1
        al = 0.75
        ar = 0.75
        el = 0.5
        turnTo(p, 1.571 - p.face + (rnd(p.i * 5) - 0.5) * 1.1, dt, 3)
        if (p.i % 4 === 0) {
          ar = 0.95
          el = 1.05
          hd += 0.22
          bits |= BIT.paper
        }
      } else if (p.st === 'queue') {
        turnTo(p, Math.atan2(I.board[0] - p.x, I.board[1] - p.y), dt, 3)
        if (p.i % 3 === 0) {
          ar = 0.55
          el = 1.1
          hd += 0.2
          bits |= BIT.paper
        }
      } else if (p.st === 'wait') {
        if (p.face != null) turnTo(p, 1.571 - p.face + (rnd(p.i * 5) - 0.5) * 2.4, dt, 2.5)
        if (p.i % 5 === 0) {
          ar = 0.55
          el = 1.1
          hd += 0.2
          bits |= BIT.paper
        } else if (p.i % 5 === 1) {
          al = ar = 0.28
          el = 1.75
        }
      } else if (p.st === 'counter') {
        turnTo(p, Math.PI, dt, 4)
      } else if (p.st === 'work') {
        const c = 0.5 + 0.5 * Math.sin(w),
          e = 0.5 + 0.5 * Math.sin(w + 0.9),
          J = p.job
        if (J === 'rake') {
          al = 0.75 + 0.55 * c
          ar = 0.95 + 0.55 * c
          el = 0.35
          lean += 0.16 + 0.16 * e
          hd += 0.1
          bits |= BIT.hoe
        } else if (J === 'pick') {
          al = 0.9 + 0.35 * c
          ar = 0.9 + 0.35 * (1 - c)
          el = 0.3
          lean += 0.5 + 0.06 * e
        } else if (J === 'reach') {
          al = 2.1 + 0.35 * c
          ar = 2.1 + 0.35 * (1 - c)
          el = 0.5 - 0.2 * c
          hd = -0.35
          lean -= 0.05
        } else if (J === 'fix') {
          al = 1.1 + 0.2 * c
          ar = 1.1 + 0.25 * (1 - c)
          el = 0.35
          lean += 0.42
        } else if (J === 'saw') {
          ar = 0.55 + 0.5 * c
          al = 0.7
          el = 0.75
          lean += 0.3
        } else if (J === 'tend') {
          al = ar = 0.7 + 0.15 * c
          el = 0.6
          lean += 0.28
        } else if (J === 'haul') {
          al = ar = 0.62
          el = 0.95
        }
      }
    }
    if (p.job === 'haul' && (p.st === 'work' || (p.st === 'go' && p.then === 'work'))) {
      bits |= BIT.crate
      al = ar = 0.62
      el = 0.95
    }
    if (dt !== easeDt) {
      easeDt = dt
      ease7 = 1 - Math.exp(-dt * 7)
      ease11 = 1 - Math.exp(-dt * 11)
    }
    const q = RM ? 1 : ease7
    p.a += (amp - p.a) * (RM ? 1 : ease11)
    p.lean += (lean - p.lean) * q
    p.al += (al - p.al) * q
    p.ar += (ar - p.ar) * q
    p.el += (el - p.el) * q
    p.hd += (hd - p.hd) * q
    p.hy += (hy - p.hy) * q * 0.5
    if (md !== p.md) {
      p.bl -= dt * 4
      if (p.bl <= 0 || RM) {
        p.md = md
        p.bl = 0
      } else if (p.md === 2) bits |= BIT.bike
    }
    if (md === p.md) p.bl = md ? Math.min(1, p.bl + dt * 3.2) : 0
    const Z = p.zx === p.x && p.zy === p.y ? p.zz : (p.zz = groundAt(I, (p.zx = p.x), (p.zy = p.y)))
    {
      const h_ = Z + (p.up || 0)
      p.z = p.st === 'lie' || p.st === 'go' || Math.abs(h_ - p.z) > 0.8 ? h_ : p.z + (h_ - p.z) * Math.min(1, dt * 12)
    }
    if (p.vs || p.ride === 2) {
      p.vs = near(p.vs || 0, p.ride === 2 ? 1 : 0, dt, 11)
      if (p.vs < 0.02) p.vs = 0
    }
    if (p.md === 1) {
      const q_ = p.x * 131 + p.y * 17 + Math.round(p.yaw * 8)
      if (p.sq !== q_) {
        p.sq = q_
        p.fall = clamp(
          (groundAt(I, p.x, p.y) -
            groundAt(I, p.x + Math.sin(p.yaw) * 0.36 * tall, p.y + Math.cos(p.yaw) * 0.36 * tall)) /
            (tall * U),
          -0.1,
          0.12,
        )
      }
    }
    if (bits !== p.bits2) {
      p.bits2 = bits
      p.dress = -1
    }
  }
  function step(I, dt, k, snap, lim = 1e9, full = true) {
    I.calm = !full
    // the borders of a growing town are on the move nearly all the time, those of a recorded one keep their old pace
    I.moves = !!I.spare
    I.frame = (I.frame || 0) + 1
    k = Math.min(k, T(I.id).k)
    if (T(I.id).hh !== I.hh) {
      // the same address, another run
      setup(I, I.n)
      I.k = k
    }
    if (I.kk !== k) {
      change(I, k, snap || I.kk < 0)
      I.kk = k
    }
    if (I.todo) hear(I, full ? 1.5 : 0.5)
    if (I.making) roomOn(I, 1.5)
    mapOn(I, 1.5)
    if (now < I.shift) {
      I.bedK += (I.bedTo - I.bedK) * (RM ? 1 : 1 - Math.exp(-dt * 2.4))
      I.ckey = null
    }
    I.may = I.need || I.frame % (I.n > 2500 ? 7 : 5) === 0 ? 1 : 0
    I.need = 0
    const S = I.folk
    if (full) {
      Solid.sync(I)
      I.floods = 1
      if (I.frame === 5 || (snap && I.frame > 5)) settle(I)
      if (I.n < 2500 || I.frame % (I.tall > 3 ? 2 : 4) === 1 || !I.hood) hood(I)
    }
    if (full && !snap && S.length > 2500) return tides(I, dt, S, lim)
    const many = S.length > 2500 && !I.close,
      z = many ? 3 : 1
    for (let i = many ? I.frame % z : 0; i < Math.min(lim, S.length); i += z) {
      const p = S[i], x = p.x, y = p.y
      live(I, p, dt * z)
      if (full && !snap && I.moves) sidestep(I, p, x, y, dt)
    }
  }
  // the parts that never change: where the bridges are and how steep the island is
  function* ground(I) {
    nearDeck(I, 0, 0)
    yield
    relief(I.st, 224)
  }
  // What the first picture with people needs, a part at a time: where the bridges are, the way about and who is where.
  function* prepare(I, k) {
    k = Math.min(k, T(I.id).k)
    yield* ground(I)
    yield
    terrain(I)
    yield
    change(I, k, true)
    I.kk = k
    yield
    Solid.sync(I)
  }
  // whose turn it is in `tides`, made once: the island and the time that turn covers
  let tideOf = null,
    tideDt = 0
  const tideTurn = (p) => live(tideOf, p, tideDt)
  // thousands at once: whoever is off the screen moves on in longer strides, less often, and so do people too small to tell
  function tides(I, dt, S, lim) {
    const near_ = I.tall > 26 ? 1 : I.tall > 11 ? 2 : I.tall > 6 ? 3 : I.tall > 3 ? 4 : 8,
      f = I.frame,
      full = I.spare ? performance.now() + 10 : Infinity // finding a place for somebody new takes longest: the rest come in the next pictures
    tideOf = I
    try {
      for (let i = 0, n = Math.min(lim, S.length); i < n; i++) {
        const p = S[i]
        if (p.fade === 2 && now - I.born < 0.15 + ((i * 37) % 101) / 72) continue
        if (p.fade === 2 && performance.now() > full) continue
        const t = (p.dl = (p.dl || 0) + dt),
          z = p.on || p.fade ? near_ : 8,
          wait = (i + f) % z
        // out of sight behind a door and staying there: `live` would only count down, and there is no way left to walk
        if (
          (p.st === 'in' || p.st === 'home') &&
          p.size === 0 &&
          !p.fade &&
          !p.vs &&
          !I.cutS &&
          !(p.glide && p.glide.left > 0)
        ) {
          if (wait) continue
          const span = Math.min(t, 0.3)
          if (p.t > span) {
            p.dl = 0
            p.t -= span
            continue
          }
        }
        const x = p.x, y = p.y
        if (wait) {
          const g = p.glide
          if (g && g.left > 0) {
            if (x !== g.x || y !== g.y) g.left = 0
            else {
              g.left--
              p.x = g.x = g.left > 0 ? g.x + g.dx : g.toX
              p.y = g.y = g.left > 0 ? g.y + g.dy : g.toY
            }
          }
        } else {
          p.dl = 0
          tideDt = Math.min(t, 0.3)
          inTurn(p, z, tideTurn)
        }
        if (I.moves) sidestep(I, p, x, y, dt)
      }
    } finally {
      tideOf = null
    }
  }
  // The path finder plans a stride. The building can move before the stride is over.
  // Keep the visible step and its remaining destination together when a wall deflects it.
  function sidestep(I, p, x, y, dt) {
    if (p.st === 'in' || p.st === 'home' || p.st === 'lie' || p.size <= 0.01) return
    const a = p.x, b = p.y
    // Distant walkers don't do the detailed steering in round_. When a fence
    // gathers them up, share out a shoulder's width before clipping the step.
    if (I.n > 1200 && I.tall < 6 && !p.ghost && p.ride !== 2 && I.hood) {
      const z = I.hood, q = spotOf(z, a, b), gap = 0.23 * I.p / U
      let dx = 0, dy = 0
      for (let i = z.h[q]; i >= 0; i = z.n[i]) {
        if (i === p.i) continue
        const other = I.folk[i], u = a - other.x, v = b - other.y, l = u * u + v * v
        if (l >= gap * gap) continue
        if (l > 1e-8) {
          const k = (gap / Math.sqrt(l) - 1) * 0.45
          dx += u * k
          dy += v * k
        } else {
          dx += Math.cos(p.i * 2.4) * gap
          dy += Math.sin(p.i * 2.4) * gap
        }
      }
      if (dx || dy) {
        const k = Math.min(1, dt * I.p / U * 1.7 / Math.sqrt(dx * dx + dy * dy))
        p.x += dx * k
        p.y += dy * k
      }
    }
    Solid.slide(I, p, x, y, dt)
    if (a === p.x && b === p.y) return
    const g = p.glide
    if (g && g.left > 0) {
      g.x = p.x
      g.y = p.y
      g.toX += p.x - a
      g.toY += p.y - b
    }
    p.z = groundAt(I, p.x, p.y) + (p.up || 0)
    p.off = null
  }
  // hand the visible ones to the painter
  const put = (I, D, q, p, x, z, y, yaw, size, keep) => {
    D[q] = x
    D[q + 1] = z
    D[q + 2] = y
    D[q + 3] = yaw
    D[q + 4] = p.u % 64
    D[q + 5] = p.md === 1 ? p.fall || 0 : p.a
    D[q + 6] = p.lean
    D[q + 7] = p.md + p.bl * 0.97
    D[q + 8] = p.al
    D[q + 9] = p.ar
    D[q + 10] = p.el
    D[q + 11] = p.hd
    D[q + 12] = size
    // Read health every frame, independently of the budget for changing outfits.
    D[q + 13] = I.health ? healthCode(I.now, p.n) : keep
    D[q + 14] = I.now.M[p.n] / 100
    D[q + 15] = p.hy
  }
  // someone behind the counter stands where the opened shop has room for them
  const indoors = (I, p) => {
    const L = I.indoor,
      r = L?.[p.slot]
    if (!r) return null
    const [g, x, z, yaw] = r,
      o = GX.add(GX.add(g.o, g.x, x), g.z, z)
    return [o[0], o[1] + 0.03 * I.hs, o[2], yaw]
  }
  function show(I, see, k, o) {
    const C = I.crowd,
      S = I.folk
    if (C.cap < S.length) C.size(S.length)
    const D = C.d,
      cut = o.cut && o.u > 0.3 ? 'S' + o.cut.f.id : null
    let n = 0,
      may = 60
    I.seen ||= []
    if (I.seenBy !== C.cap) {
      I.seen = []
      I.seenN = 0
      I.seenBy = C.cap
    }
    const W = (I.coats ||= {
        c: new Uint8Array(S.length * 16),
        m: new Uint32Array(S.length),
        b: new Uint32Array(S.length), // what they wear, without what they carry
      })
    W.w ||= new Uint32Array(W.c.buffer)
    C.w = C.wc === C.c ? C.w : new Uint32Array((C.wc = C.c).buffer)
    // `vp` and the numbers that come with it are the page's own test of what is on the screen. With them it is done here,
    // without a call for each of ten thousand people. It must answer exactly what `see` answers.
    const { vp, H0, rr0, hide, hush } = o,
      keep = o.keep || null,
      fast = !!vp,
      V0 = fast ? vp[0] : 0,
      V1 = fast ? vp[1] : 0,
      V3 = fast ? vp[3] : 0,
      V4 = fast ? vp[4] * 0.6 : 0,
      V5 = fast ? vp[5] * 0.6 : 0,
      V7 = fast ? vp[7] * 0.6 : 0,
      V8 = fast ? vp[8] : 0,
      V9 = fast ? vp[9] : 0,
      V11 = fast ? vp[11] : 0,
      V12 = fast ? vp[12] : 0,
      V13 = fast ? vp[13] : 0,
      V15 = fast ? vp[15] : 0,
      c0 = fast ? o.cl[0] - o.mx : 0,
      c1 = fast ? o.cl[1] - o.mx : 0,
      c2 = fast ? o.cl[2] + o.mx : 0,
      c3 = fast ? o.cl[3] + o.mx + o.ph : 0,
      halfW = fast ? 0.5 * o.gw : 0,
      halfH = fast ? 0.5 * o.gh : 0,
      reading = I.now,
      mood = reading.M,
      health = I.health,
      bed = 0.12 * I.p,
      seen = I.seen
    for (let i = 0, end = Math.min(o.lim, S.length); i < end; i++) {
      const p = S[i]
      if (p.px !== null) p.px = null
      const q = n * 16
      if (p.st === 'in' && cut === p.key) {
        const r = indoors(I, p)
        if (!r || p.i === hide) continue
        p.px = r
        put(
          I,
          D,
          q,
          p,
          r[0],
          r[1],
          r[2],
          r[3] + Math.sin(now * 0.4 + p.i) * 0.3,
          clamp((o.u - 0.3) * 1.8, 0, 1),
          keep ? keep(p) : 0,
        )
      } else {
        let on = false
        if (!fast) on = see(p.x, p.y)
        else if (!(H0 && Math.abs(p.x - H0.x) < rr0 && p.y > H0.y - rr0 * 0.4 && p.y < H0.y + rr0 * 1.6)) {
          const X = p.x * U,
            Z = p.y * U,
            w = V3 * X + V7 + V11 * Z + V15
          if (w > 0) {
            const sx = ((V0 * X + V4 + V8 * Z + V12) / w + 1) * halfW
            if (sx > c0 && sx < c2) {
              const sy = (1 - (V1 * X + V5 + V9 * Z + V13) / w) * halfH
              on = sy > c1 && sy < c3
            }
          }
        }
        p.on = on
        if (!on || p.size <= 0.01 || p.vs > 0.5 || p.i === hide || p.grp) continue
        // the same sixteen numbers as `put`
        const u = p.u,
          md = p.md
        D[q] = p.x * U
        D[q + 1] = p.st === 'lie' ? p.z + bed : p.z
        D[q + 2] = p.y * U
        D[q + 3] = p.yaw
        D[q + 4] = u < 64 ? u : u - 64 * Math.floor(u / 64)
        D[q + 5] = md === 1 ? p.fall || 0 : p.a
        D[q + 6] = p.lean
        D[q + 7] = md + p.bl * 0.97
        D[q + 8] = p.al
        D[q + 9] = p.ar
        D[q + 10] = p.el
        D[q + 11] = p.hd
        D[q + 12] = p.size * hush
        D[q + 13] = health ? healthCode(reading, p.n) : keep ? keep(p) : 0
        D[q + 14] = mood[p.n] / 100
        D[q + 15] = p.hy
      }
      let new_ = seen[n] !== p
      if (p.dress !== k) {
        // most readings change nobody's clothes, only work, health and grey hair do, and picking something up changes no cloth
        const wears = People.wears(p.age, k, I.now.J[p.n], well(I, p), T(I.id).firms),
          bare = p.wears === -1
        if (p.wears !== wears && (bare || may > 0)) {
          if (!bare) may--
          People.dress(p.h, k, W, p.i)
          p.wears = wears
          W.b[p.i] = W.m[p.i]
          p.dress = -1
        }
        if (p.dress === -1) {
          W.m[p.i] = W.b[p.i] | p.bits2
          new_ = true
        }
        if (p.wears === wears) p.dress = k
        else p.dress = -2 // still in the old clothes
      }
      if (new_) {
        const a = p.i * 4,
          b = n * 4
        C.w[b] = W.w[a]
        C.w[b + 1] = W.w[a + 1]
        C.w[b + 2] = W.w[a + 2]
        C.w[b + 3] = W.w[a + 3]
        C.m[n] = W.m[p.i]
        C.dirty = true
        seen[n] = p
      }
      n++
    }
    C.n = n
    // whoever was drawn last time beyond the last one now
    for (let i = n; i < I.seenN; i++) seen[i] = null
    I.seenN = n
    return n
  }
  // the one you follow, drawn on their own so they can be shown in full
  function one(I, C, p, k) {
    let r =
      p.st === 'in' ? indoors(I, p) || (I.indoor?.length ? indoors(I, { slot: p.slot % I.indoor.length }) : null) : null
    if (p.st === 'in' && !r) {
      C.n = 0
      C.was = null
      return
    }
    if (r) {
      p.px = r
      put(I, C.d, 0, p, r[0], r[1], r[2], r[3], 1, 1)
    } else
      put(I, C.d, 0, p, p.x * U, p.st === 'lie' ? p.z + 0.12 * I.p : p.z, p.y * U, p.yaw, p.vs > 0.5 ? 0 : p.size, 1)
    {
      const D = C.d,
        W = C.was,
        at = [D[0], D[1], D[2]]
      if (W && W.i === p.i && W.in !== !!r && !RM) C.sw = { p: W.p, yaw: W.yaw, t: now }
      else if (W && W.i !== p.i) C.sw = null
      if (C.sw) {
        const e = now - C.sw.t
        if (e < 0.16) {
          ;[D[0], D[1], D[2]] = C.sw.p
          D[3] = C.sw.yaw
          D[5] = 0
          D[12] = 1 - e / 0.16
        } else if (e < 0.4) D[12] = Math.min(1, (e - 0.16) / 0.24)
        else C.sw = null
        if (C.sw) p.px = [D[0], D[1], D[2]]
      }
      C.was = { i: p.i, in: !!r, p: at, yaw: C.sw ? (W?.yaw ?? D[3]) : D[3] }
    }
    const key = p.i + '|' + k + '|' + (p.bits2 | 0)
    if (C.key !== key) {
      C.key = key
      People.dress(p.h, k, C, 0, p.bits2 | 0)
    }
    C.n = 1
  }
  // the people of one house, out on the doorstep together
  function group(I, C, H, k, u) {
    const N = T(I.id).hh.length,
      L = I.folk
        .filter((p) => p.home === H.i && p.i < N && I.now.J[p.n] !== UNABLE && I.now.J[p.n] !== GONE && !I.now.noHome(p.n))
        .slice(0, 12),
      g = (I.p / U) * 0.74,
      per = L.length > 5 ? Math.ceil(L.length / 2) : L.length,
      y0 = H.y + (I.hs / U) * 0.46 + g * 0.7
    L.forEach((p, i) => {
      const r = (i / per) | 0,
        w = r ? L.length - per : per,
        x = H.x + ((i % per) - (w - 1) / 2) * g + (rnd(p.i) - 0.5) * g * 0.15,
        y = y0 + r * g * 0.9 + (rnd(p.i * 3) - 0.5) * g * 0.2,
        z = groundAt(I, x, y)
      p.grp = true
      p.px = [x * U, z, y * U]
      put(I, C.d, i * 16, p, x * U, z, y * U, (rnd(p.i * 7) - 0.5) * 0.5 + Math.sin(now * 0.3 + p.i) * 0.08, u, 1)
      const D = C.d,
        q = i * 16
      D[q + 4] = 0
      D[q + 5] = 0
      D[q + 6] = well(I, p) === 1 ? 0.18 : 0
      D[q + 7] = 0
      D[q + 8] = D[q + 9] = 0.04
      D[q + 10] = 0.15
      D[q + 11] = (1 - I.now.M[p.n] / 100) * 0.28 - 0.02
    })
    const key = 'g' + L.map((p) => p.i).join() + '|' + k
    if (C.key !== key) {
      C.key = key
      L.forEach((p, i) => People.dress(p.h, k, C, i, 0))
    }
    C.n = L.length
    return L
  }
  return {
    side,
    relief,
    deckOf,
    careDeck,
    REACH,
    camp,
    one,
    group,
    setup,
    settingUp,
    ground,
    prepare,
    step,
    show,
    change,
    terrain,
    groundAt,
    spot,
    bridges,
    deckAt,
    field,
    costAt,
    openNear,
    roleOf,
    send,
    arrive,
  }
}
