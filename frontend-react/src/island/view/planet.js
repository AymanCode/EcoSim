// The five little worlds: ground, streets, homes, shops and landmarks. One high street runs right round each world.
// North side of the street: food. South side: services. A shop's frontage is its share of its trade, so a giant wraps over the horizon.
import { GX } from './gl.js'
import { RM, clamp, easeOut, lerp } from './core.js'
import { SICK, mixh, rnd } from './kit.js'
import { T } from './towns.js'

export let Planet = null
export const snowOf = (m) => Math.pow(clamp(1.02 - m, 0, 1), 1.9)
export const bootPlanet = () => (Planet = build())
const build = () => {
  const R = 10,
    TAU = Math.PI * 2,
    { add, mul, norm, cross, rgb } = GX,
    ST = 0.062,
    SHOP0 = 0.102,
    BAYS = 4,
    BW = 1.17,
    GROUPS = 10,
    U0 = 0.3 // street half width, shop front line, bays between lanes, bay width
  const noise = (() => {
      const h = (x, y, z) => {
          let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)
          n = Math.imul(n ^ (n >>> 13), 1274126177)
          return ((n ^ (n >>> 16)) >>> 0) / 4294967295
        },
        s = (t) => t * t * (3 - 2 * t)
      return (x, y, z) => {
        const X = Math.floor(x),
          Y = Math.floor(y),
          Z = Math.floor(z),
          a = s(x - X),
          b = s(y - Y),
          c = s(z - Z),
          L = lerp
        return L(
          L(L(h(X, Y, Z), h(X + 1, Y, Z), a), L(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), a), b),
          L(L(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), a), L(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), a), b),
          c,
        )
      }
    })(),
    fbm = (p, f, s, o = 3) => {
      let v = 0,
        a = 0.5,
        t = 0
      for (let i = 0; i < o; i++) {
        v += noise(p[0] * f + s, p[1] * f - s, p[2] * f + s * 0.7) * a
        t += a
        a *= 0.5
        f *= 2.07
      }
      return v / t
    }
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)
  }
  const dir = (u, v) => [Math.sin(v), Math.cos(v) * Math.cos(u), Math.cos(v) * Math.sin(u)],
    pt = (u, v, h = 0) => mul(dir(u, v), R + h)
  // A place to stand: up is up, z looks along yaw (0 = along the street, +90° = north).
  const frame = (u, v, h, yaw = 0, lift = 0) => {
    const y = dir(u, v),
      tu = [0, -Math.sin(u), Math.cos(u)],
      tv = [Math.cos(v), -Math.sin(v) * Math.cos(u), -Math.sin(v) * Math.sin(u)],
      c = Math.cos(yaw),
      s = Math.sin(yaw),
      z = add(mul(tu, c), tv, s)
    return { o: mul(y, R + h + lift), x: cross(y, z), y, z }
  }

  // What each place is made of. Colours are for the ground; the buildings carry their own.
  const LOOK = {
    halden: {
      g1: '#7d9b55',
      g2: '#5d8450',
      fo: '#3f6a4c',
      ro: '#8b929b',
      sa: '#b9b9a4',
      s1: '#4f93a3',
      s2: '#1f5570',
      rd: '#b9a78c',
      c: ['#c9b457', '#8fae58', '#6f9a52'],
      tree: ['#2f6650', '#3f7a58', '#28574a'],
      kind: 'pine',
      wood: 0.56,
      air: '#8fd0ea',
      roof: '#465467',
      walls: ['#a9443a', '#d9a03f', '#ece5d6', '#4f7387', '#3f6a55'],
    },
    verity: {
      g1: '#a9a25a',
      g2: '#87934e',
      fo: '#5f7a45',
      ro: '#b08b6e',
      sa: '#e5cf9b',
      s1: '#3fa6a8',
      s2: '#15607a',
      rd: '#c3b096',
      c: ['#d8b659', '#a6a450', '#c98d4e'],
      tree: ['#5f8a45', '#7a9a4c', '#4b7a48'],
      kind: 'palm',
      wood: 0.3,
      air: '#9fdcf0',
      roof: '#84453a',
      walls: ['#e3c08d', '#cf7d5c', '#8db3a8', '#dcccb2', '#7f98ad', '#b8584a'],
    },
    quill: {
      g1: '#9a9a52',
      g2: '#7c8a4b',
      fo: '#8d6480',
      ro: '#8d857f',
      sa: '#b8a98a',
      s1: '#4c8794',
      s2: '#2a5a70',
      rd: '#a99c8c',
      c: ['#a3728f', '#b9a653', '#839750'],
      tree: ['#6f7f3c', '#8a8a42', '#a8763a'],
      kind: 'oak',
      wood: 0.34,
      air: '#b9c8f0',
      roof: '#5b5a6a',
      walls: ['#a5523c', '#b8674a', '#96493a', '#c07a57'],
    },
    brack: {
      g1: '#8f9b52',
      g2: '#6f8a50',
      fo: '#577a4c',
      ro: '#7f7668',
      sa: '#a08d6a',
      s1: '#5b9080',
      s2: '#2b5f62',
      rd: '#a48a66',
      c: ['#c0a752', '#8aa354', '#a7b765'],
      tree: ['#7c8f3f', '#c0703a', '#93994a'],
      kind: 'willow',
      wood: 0.42,
      air: '#a8e0cf',
      roof: '#a2492e',
      walls: ['#8d6b48', '#6d8175', '#b08a56', '#7b5a42', '#a99a7c'],
    },
    salt: {
      g1: '#c2b679',
      g2: '#a7a865',
      fo: '#93a062',
      ro: '#d3c6b0',
      sa: '#efe2bf',
      s1: '#5fd0c2',
      s2: '#1f8f9d',
      rd: '#d9c7a4',
      c: ['#f4efe6', '#f0cfc9', '#a9dcd2'],
      tree: ['#7f9a56', '#93a75e', '#6b8b52'],
      kind: 'cypress',
      wood: 0.16,
      air: '#a6ecee',
      roof: '#c8693f',
      walls: ['#f6eddd', '#eee0c6', '#f9f3e8', '#e7d3b4'],
    },
    home: {
      g1: '#86a058',
      g2: '#69904f',
      fo: '#4f7a4b',
      ro: '#8f8f8a',
      sa: '#dccb9c',
      s1: '#4fa3a8',
      s2: '#1f6478',
      rd: '#bfa988',
      c: ['#d2b257', '#96b05a', '#b98a55'],
      tree: ['#4d8148', '#6a9a4e', '#3f7350'],
      kind: 'oak',
      wood: 0.44,
      air: '#a5d8ee',
      roof: '#b9583d',
      walls: ['#f2e3c6', '#e2b887', '#d98f74', '#a9bba5', '#8fa9b8'],
    },
  }
  const styleOf = (id) => (LOOK[id] ? id : LOOK[T(id)?.form] ? T(id).form : 'home'),
    SEED = { halden: 3.1, verity: 11.7, quill: 23.9, brack: 37.3, salt: 48.8, home: 61.2 },
    GAP = {
      halden: TAU - 0.8,
      verity: TAU - 0.72,
      quill: TAU - 0.66,
      brack: TAU - 0.74,
      salt: TAU - 0.7,
      home: TAU - 0.72,
    }
  const shapes = {}

  function shape(st) {
    // everything about a place that never changes, made once
    if (shapes[st]) return shapes[st]
    const S = SEED[st],
      ug = GAP[st],
      gw = { halden: 1.05, verity: 0.7, quill: 0.62, brack: 0.85, salt: 0.55, home: 0.6 }[st],
      r = (n) => rnd(n * 1.31 + S)
    const gapU = (v) => ug + 0.16 * Math.sin(v * 3.1 + S) * smooth(0.12, 0.5, Math.abs(v)),
      gapW = (v) => gw * (1 + (st === 'halden' ? 1.6 : 0.5) * smooth(0.15, 0.9, Math.abs(v)))
    // bays and lanes: the street is dealt out as groups of four bays with a lane between, leaving out the square and the river
    const bays = [],
      lanes = [],
      span = TAU - U0 * 2,
      gapRad = gw / R + 0.05
    let u = U0
    const lane = (at, i) => {
      for (const s of [1, -1]) lanes.push({ u0: at, s, ph: r(i * 3 + s) * 6, wig: 0.05 + r(i + s * 7) * 0.06, end: 0 })
    }
    let got = 0,
      gi = 0
    for (let n = 0; n < 200; n++) {
      if (u + BW / R > TAU - U0) break
      if (u < ug && u + BW / R > ug - gapRad) {
        u = ug + gapRad
        got = 0
        continue
      }
      if (got === BAYS) {
        if (u + 0.068 + BW / R < TAU - U0) lane(u + 0.034, ++gi)
        u += 0.068
        got = 0
        continue
      }
      bays.push(u + BW / R / 2)
      u += BW / R
      got++
    }
    lane(0.0, 501)
    const laneU = (l, a) =>
      l.u0 + l.wig * Math.sin((a - 0.13) * 5.2 + l.ph) * smooth(0.13, 0.34, a) - l.wig * Math.sin(l.ph) * 0
    const coast = (u) =>
        ({
          halden: 0.66 + 0.15 * Math.sin(3 * u + 1) + 0.06 * Math.sin(8 * u),
          verity:
            0.36 +
            0.32 * smooth(0.5, 1.05, Math.abs(((u + 1.05 + Math.PI * 3) % TAU) - Math.PI)) +
            0.03 * Math.sin(9 * u),
          quill: 1.12 + 0.1 * Math.sin(3 * u),
          brack: 0.74 + 0.15 * Math.sin(4 * u + 2) + 0.06 * Math.sin(11 * u),
          salt: 0.55 + 0.1 * Math.sin(2 * u + 0.6) + 0.04 * Math.sin(9 * u),
          home: 0.82 + 0.14 * Math.sin(3 * u + 2),
        })[st],
      north = (u) => (st === 'brack' ? 0.86 + 0.16 * Math.sin(3 * u + 4) + 0.05 * Math.sin(13 * u) : 9)
    const spot_ = new Map()
    let lu = NaN,
      lv = NaN,
      la = null
    const seat = (u, v) => {
      let m = spot_.get(u)
      if (!m) spot_.set(u, (m = new Map()))
      let d = m.get(v)
      if (!d) m.set(v, (d = dir(u, v)))
      return d
    }
    const away = (u, v, u2, v2) => {
      if (u !== lu || v !== lv) {
        la = dir(u, v)
        lu = u
        lv = v
      }
      const a = la,
        b = seat(u2, v2)
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * R
    }
    const laneDist = (u, v) => {
      let d = 9
      const a = Math.abs(v),
        s = Math.sign(v) || 1
      if (a < 0.066) return 9
      const cv_ = R * Math.cos(v)
      for (const l of lanes)
        if (l.s === s && a < l.end) {
          if ((Math.abs(((u - l.u0 + Math.PI * 3) % TAU) - Math.PI) - l.wig - 0.001) * cv_ > d) continue
          const du = Math.abs(((u - laneU(l, a) + Math.PI * 3) % TAU) - Math.PI) * R * Math.cos(v)
          if (du < d) d = du
        }
      return d
    }
    const raw = (u, v, flat = 1) => {
      const p = dir(u, v),
        a = Math.abs(v),
        town = 1 - smooth(0.3, 0.46, a),
        n = fbm(p, 2.1, S),
        n2 = fbm(p, 5.3, S + 9, 2),
        edge = 1 - town,
        ld = flat ? laneDist(u, v) : 9,
        calm = 1 - 0.8 * (1 - smooth(1.0, 2.2, ld))
      let h = 0.14
      const hills = { halden: 0.55, verity: 1.35, quill: 0.95, brack: 0.16, salt: 0.3, home: 0.6 }[st]
      h += edge * hills * (n - 0.22) * calm * (st === 'verity' ? (v > 0 ? smooth(0.3, 0.95, v) * 1.7 : 0.5) : 1)
      const M = { halden: [0.6, 3.3, 1], verity: [0.98, 1.7, 1], quill: [0.86, 1.25, 1], home: [0.9, 2.0, 1] }[st]
      if (M) {
        const e = v + (n2 - 0.5) * 0.22,
          rg = 1 - Math.abs(fbm(p, 3.1, S + 4) * 2 - 1)
        h += smooth(M[0], M[0] + 0.42, e) * M[1] * (0.25 + rg * rg * 1.05) * (0.55 + 0.45 * calm)
      }
      const sd = Math.min((coast(u) + v) * R, (north(u) - v) * R)
      let sea = 0.03 + sd * 0.26 + (n2 - 0.5) * 0.3 * smooth(0.2, 1.5, Math.abs(sd))
      if (sd < -0.5) {
        const isle = fbm(p, 3.3, S + 21)
        sea = Math.max(
          sea,
          st === 'halden'
            ? (isle - 0.62) * 9
            : st === 'brack'
              ? (isle - 0.54) * 4.5 - 0.05
              : st === 'verity'
                ? (isle - 0.66) * 6
                : (isle - 0.68) * 5,
        )
        sea = Math.min(sea, st === 'halden' ? 1.3 : 0.5)
      }
      h = Math.min(h, Math.max(-1.2, sea))
      if (st === 'brack' && a > 0.33) {
        const ch = Math.abs(fbm(p, 1.9, S + 13) - 0.5) * 9 - 0.16
        h = Math.min(h, Math.max(-0.35, lerp(0.14, ch, smooth(0.8, 1.5, ld))))
      }
      if (st === 'quill' && v > 0.3) {
        const lk = fbm(p, 1.7, S + 31)
        if (lk < 0.3) h = Math.min(h, lerp(0.12, -0.2, smooth(1.2, 2, ld)))
      }
      const rd = Math.abs(((u - gapU(v) + Math.PI * 3) % TAU) - Math.PI) * R * Math.cos(v) - gapW(v)
      if (v < 0.95 && rd < 1.2 && st !== 'quill') h = Math.min(h, Math.max(-0.5, rd * (st === 'halden' ? 0.6 : 0.3)))
      const pk = away(u, v, 0, -0.46)
      h = lerp(0.14, h, smooth(3.0, 4.1, pk))
      return { h, n, n2, rd, sd, ld }
    }
    for (const l of lanes) {
      l.end = 0.33
      for (let a = 0.34; a < 0.98; a += 0.03) {
        const q_ = raw(laneU(l, a), a * l.s, 0)
        if (q_.h < 0.06 || q_.rd < 0.7 || q_.sd < 1 || q_.h > 1.7) break
        l.end = a
      }
      if (l.u0 === 0) l.end = Math.min(l.end, l.s > 0 ? 0.0 : 0.0)
    }
    // homes stand either side of the lanes, nearest the street first
    const spots = [],
      hold = [
        { u: 0, v: 0.3, r: 2.3 },
        { u: 0, v: -0.46, r: 3.35 },
      ]
    for (const l of lanes)
      for (let i = 0; i < 5; i++)
        for (const e of [-1, 1]) {
          const a = 0.375 + i * 0.142 + (e > 0 ? 0.03 : 0) + (r(i * 9 + l.u0 * 50 + e) - 0.5) * 0.03,
            v = a * l.s,
            off = (0.86 + r(i + l.u0 * 31 + e * 3) * 0.12) / (R * Math.cos(v)),
            uu = laneU(l, a) + off * e
          if (a > l.end - 0.01) continue
          const q_ = raw(uu, v)
          if (q_.h < 0.07 || q_.rd < 0.75 || q_.sd < 0.9) continue
          spots.push({
            u: uu,
            v,
            h: q_.h,
            l,
            e,
            a,
            rank:
              a + r(i * 5 + l.u0 * 13 + e) * 0.16 + Math.abs(((((uu + Math.PI) % TAU) + TAU) % TAU) - Math.PI) * 0.03,
            r: 0.62,
          })
        }
    spots.sort((a, b) => a.rank - b.rank)
    const homes = []
    for (const s of spots) {
      if (homes.length >= 100) break
      if (hold.some((q_) => away(s.u, s.v, q_.u, q_.v) < q_.r) || homes.some((q_) => away(s.u, s.v, q_.u, q_.v) < 1.12))
        continue
      homes.push(s)
    }
    for (let i = 0; homes.length < 100 && i < 6000; i++) {
      const u = r(i * 3 + 900) * TAU,
        v = (r(i * 5 + 901) < 0.62 ? 1 : -1) * (0.36 + r(i * 7 + 902) * 0.5),
        q_ = raw(u, v)
      if (
        q_.h < 0.08 ||
        q_.h > 1.4 ||
        q_.rd < 0.8 ||
        q_.sd < 1 ||
        laneDist(u, v) < 0.8 ||
        hold.some((z) => away(u, v, z.u, z.v) < z.r) ||
        homes.some((z) => away(u, v, z.u, z.v) < 1.25)
      )
        continue
      let l = lanes
        .filter((l) => l.s === Math.sign(v) && l.end > 0.34)
        .sort(
          (a, b) =>
            Math.abs(((u - a.u0 + Math.PI * 3) % TAU) - Math.PI) - Math.abs(((u - b.u0 + Math.PI * 3) % TAU) - Math.PI),
        )[0]
      homes.push({ u, v, h: q_.h, l, e: 1, a: Math.abs(v), r: 0.62, far: 1 })
    }
    homes.forEach((s, i) => {
      s.i = (i * 37) % 100
      s.yaw = s.far ? r(i) * 6 : (s.e > 0 ? Math.PI : 0) + (r(i + 40) - 0.5) * 0.3
    })
    // fields fill what is left near the lanes; trees fill the rest in clumps
    const du = TAU / 26,
      dv = 0.17,
      fieldAt = (u, v) => {
        const row = Math.floor(v / dv),
          uu = u + (row & 1) * du * 0.5,
          i = Math.floor(uu / du),
          key = i * 31 + row * 7 + S,
          a = Math.abs(v),
          fu = uu / du - i,
          fv = v / dv - row
        const cu = (i + 0.5) * du - (row & 1) * du * 0.5,
          cv = (row + 0.5) * dv
        return {
          key,
          fu,
          fv,
          cu,
          cv,
          a,
          edge: Math.min(Math.min(fu, 1 - fu) * du * R * Math.cos(v), Math.min(fv, 1 - fv) * dv * R) - 0.07,
        }
      },
      fOk = new Map(),
      isField = (f) => {
        let o = fOk.get(f.key)
        if (o === undefined) {
          const q_ = raw(f.cu, f.cv)
          o =
            Math.abs(f.cv) > 0.4 &&
            Math.abs(f.cv) < 1.05 &&
            rnd(f.key * 3.7) < { halden: 0.34, verity: 0.3, quill: 0.5, brack: 0.4, salt: 0.62, home: 0.62 }[st] &&
            q_.h > 0.1 &&
            q_.h < 1.1 &&
            q_.rd > 1.2 &&
            q_.sd > 1.3 &&
            !homes.some((z) => away(f.cu, f.cv, z.u, z.v) < 1.45)
              ? 1 + Math.floor(rnd(f.key * 5.1) * 3)
              : 0
          fOk.set(f.key, o)
        }
        return o
      }
    const trees = [],
      K = LOOK[st]
    for (let i = 0; i < 5200 && trees.length < 1150; i++) {
      const v = Math.asin(clamp(r(i * 2 + 3000) * 2 - 1, -0.985, 0.985)),
        u = r(i * 3 + 7000) * TAU,
        a = Math.abs(v)
      if (a < 0.3 && !(a > 0.285)) continue
      const q_ = raw(u, v),
        f = fbm(dir(u, v), 3.1, S + 77)
      if (q_.h < 0.09 || q_.h > (st === 'halden' ? 2.0 : 1.7) || q_.rd < 0.35 || q_.sd < 0.55) continue
      const ld = laneDist(u, v)
      if (ld < 0.55) continue
      if (f > 0.36 + K.wood * 0.5 && r(i + 5) > 0.13) continue
      const fl = fieldAt(u, v)
      if (isField(fl) && fl.edge > -0.02) continue
      if (
        homes.some((z) => away(u, v, z.u, z.v) < 0.82) ||
        hold.some((z) => away(u, v, z.u, z.v) < z.r * 0.92) ||
        (st === 'quill' && Math.abs(((u - ug + Math.PI * 3) % TAU) - Math.PI) * R < 0.9) ||
        (st === 'salt' && away(u, v, -0.62, -0.74) < 1.2)
      )
        continue
      trees.push({ u, v, h: q_.h, s: 0.62 + r(i + 11) * 0.62, c: Math.floor(r(i + 12) * 3), k: r(i + 13) })
    }
    const boats = []
    for (let i = 0; i < 900 && boats.length < 6; i++) {
      const u = r(i * 7 + 12000) * TAU,
        v = (r(i * 3 + 12001) - 0.5) * 2.4,
        rr_ = 0.09 + r(i) * 0.06
      if (boats.some((b) => away(u, v, b.u, b.v) < 4) || (away(u, v, -0.62, -0.74) < 2 && st === 'salt')) continue
      let ok = true
      for (let j = 0; j < 8 && ok; j++)
        ok =
          raw(u + (Math.cos(j * 0.785) * (rr_ + 0.05)) / Math.cos(v), v + Math.sin(j * 0.785) * (rr_ + 0.05)).h < -0.05
      if (ok) boats.push({ u, v, r: rr_ })
    }
    // the ground itself: a grid that is finer near the street
    const NU = 336,
      NV = 128,
      V = new Float32Array((NU + 1) * (NV + 1) * 14),
      hs = new Float32Array((NU + 1) * (NV + 1)),
      vOf = (j) => {
        const t = (j / NV) * 2 - 1
        return ((Math.sign(t) * (Math.abs(t) * 0.72 + Math.pow(Math.abs(t), 3) * 0.28) * Math.PI) / 2) * 0.9995
      }
    const extra = []
    for (let i = 0; i <= NU; i++)
      for (let j = 0; j <= NV; j++) {
        const u = (i / NU) * TAU,
          v = vOf(j),
          q_ = raw(u, v),
          k = i * (NV + 1) + j
        hs[k] = q_.h
        extra[k] = q_
      }
    const ps = []
    for (let i = 0; i < NU; i++)
      for (let j = 0; j <= NV; j++) ps.push(pt((i / NU) * TAU, vOf(j), Math.max(0, hs[i * (NV + 1) + j])))
    const P = (ii, jj) => ps[((ii + NU) % NU) * (NV + 1) + clamp(jj, 0, NV)]
    for (let i = 0; i <= NU; i++)
      for (let j = 0; j <= NV; j++) {
        const u = (i / NU) * TAU,
          v = vOf(j),
          k = i * (NV + 1) + j,
          h = hs[k],
          a = Math.abs(v),
          p = P(i, j),
          A = GX.sub(P(i + 1, j), P(i - 1, j)),
          B = GX.sub(P(i, j + 1), P(i, j - 1))
        let n = norm(cross(B, A))
        if (GX.dot(n, p) < 0) n = mul(n, -1)
        if (j < 2 || j > NV - 2) n = norm(p)
        const f = fieldAt(u, v),
          fk = isField(f),
          ld = extra[k].ld,
          sq = Math.min(1.9 - away(u, v, 0, 0.2), 9),
          sq2 = 2.0 - away(u, v, 0, -0.2),
          road = Math.min(a * R - ST * R, ld - 0.3),
          paved = Math.max(1 - smooth(0.112, 0.128, a), smooth(-0.25, 0.1, Math.max(sq, sq2)) * (a < 0.42 ? 1 : 0)),
          ang = rnd(f.key) * 3.1,
          fo = smooth(0.5, 0.36 + K.wood * 0.4, fbm(dir(u, v), 3.1, S + 77)) * smooth(0.36, 0.5, a)
        V.set(
          [
            ...p,
            ...n,
            h,
            road,
            fk ? f.edge : -1,
            f.fu * du * R * Math.cos(v) * Math.cos(ang) + f.fv * dv * R * Math.sin(ang),
            fk,
            fo,
            paved,
            st === 'salt' && v > 0 ? smooth(0.66, 0.82, a) * smooth(0.4, 0.1, extra[k].h - 0.1) : 0,
          ],
          k * 14,
        )
      }
    const idx = (step) => {
      const o = []
      for (let i = 0; i < NU; i += step)
        for (let j = 0; j < NV; j += step) {
          const a = i * (NV + 1) + j,
            b = a + step * (NV + 1)
          o.push(a, b, b + step, a, b + step, a + step)
        }
      return new Uint32Array(o)
    }
    const height = (u, v) => Math.max(0, raw(u, v).h)
    return (shapes[st] = {
      st,
      S,
      K,
      ug,
      gw,
      gapU,
      gapW,
      bays,
      lanes,
      laneU,
      homes,
      trees,
      raw,
      height,
      coast,
      boats,
      V,
      idx: [idx(1), idx(2), idx(4)],
      mesh: null,
    })
  }

  const GROUND = `uniform vec3 uG1,uG2,uFo,uRo,uSa,uS1,uS2,uRd,uC1,uC2,uC3;uniform float uSnow,uGold;
void main(){vec3 up=normalize(vP),n=normalize(vN);float h=vA.x,n1=vn(vL*.9+3.),n2=vn(vL*3.1+7.),n3=vn(vL*9.),n4=vn(vL*vec3(17.,17.,5.));vec3 c;float ao=1.;
 if(h<0.){float d=-h;c=mix(uS1,uS2,smoothstep(.02,.6,d+n2*.08));float ph=d*24.-uT*.9+n2*6.;c+=vec3(.8,.92,.95)*smoothstep(.72,.98,sin(ph))*smoothstep(.34,.03,d)*.42;c+=smoothstep(.70,.78,vn(vL*vec3(4.,9.,4.)+vec3(0,uT*.12,uT*.07)))*.075;c=mix(c,vec3(.80,.90,.97),smoothstep(.42,.9,uSnow)*smoothstep(.3,.06,d+n2*.16)*.85);n=normalize(up+.06*vec3(n2-.5,n3-.5,n1-.5));}
 else{c=mix(uG1,uG2,smoothstep(.3,.72,n1*.6+n2*.4));c=mix(c,uFo,vB.y*.8);c*=.93+.14*n4;c=mix(c,c*vec3(1.09,1.07,.9),smoothstep(.55,.8,n2)*.6);float sl=1.-dot(n,up);
  float fe=vA.z;if(fe>-.5){vec3 k=vB.x<1.5?uC1:vB.x<2.5?uC2:uC3;float st=sin(vA.w*(vB.x<1.5?16.:vB.x<2.5?11.:22.));k*=.88+.13*smoothstep(-.35,.35,st);k*=.94+.12*n3;float w=smoothstep(-.02,.025,fe);c=mix(c,uFo*.86,smoothstep(-.075,-.05,fe)*(1.-w)*.85);c=mix(c,k,w);}
  c=mix(c,mix(vec3(.95,.93,.9),vec3(.95,.84,.82),smoothstep(.45,.7,n1))*(.94+.09*n3),vB.w*step(fe,0.));
  c=mix(c,uSa*(.93+.1*n3),(1.-smoothstep(.045,.12,h+n2*.03))*(1.-vB.z));c=mix(c,uRo*(.82+.3*n4),smoothstep(.14,.3,sl+n2*.05)*(1.-vB.z));
  float s0=mix(1.75,.1,pow(uSnow,.62)),sv=min(h,2.4)*.42+n1*.42+n2*.22-sl*.35;float sn=smoothstep(s0,s0+.05,sv);
  float rd=vA.y,pave=vB.z*smoothstep(-.02,.02,rd);sn*=1.-.75*pave;c=mix(c,mix(uRd,vec3(.86,.80,.72),.3)*(.93+.08*n4),smoothstep(.45,.55,vB.z)*.96);float rw=1.-smoothstep(-.03,.02,rd);c=mix(c,c*.8,(1.-smoothstep(.02,.12,rd))*(1.-rw)*(1.-vB.z)*.7);c=mix(c,uRd*(.92+.12*n3),rw);sn*=1.-rw*.86;
  c=mix(c,mix(vec3(.80,.87,.96),vec3(.96,.975,1.),smoothstep(-.2,.5,dot(n,uSun))),sn*.94);}
 o=vec4(lit(c,n,vP,ao,0.),1.);}`
  let ground = null
  const mesh = (sh) => {
    ground ||= new GX.Ground(GROUND)
    return (sh.mesh ||= ground.mesh(sh.V, sh.idx))
  }
  const paint = (K, mood) => {
    const u = {},
      warm = smooth(0.45, 0.95, mood),
      t = (a, w, c) =>
        GX.mixv(GX.mixv(rgb(a), rgb('#f2d24a'), warm * w), rgb('#8b93a0'), (1 - smooth(0.05, 0.5, mood)) * c)
    Object.assign(u, {
      uG1: t(K.g1, 0.16, 0.26),
      uG2: t(K.g2, 0.12, 0.26),
      uFo: t(K.fo, 0.06, 0.2),
      uRo: rgb(K.ro),
      uSa: rgb(K.sa),
      uS1: t(K.s1, 0, 0.22),
      uS2: t(K.s2, 0, 0.16),
      uRd: rgb(K.rd),
      uC1: t(K.c[0], 0.1, 0.2),
      uC2: t(K.c[1], 0.12, 0.2),
      uC3: t(K.c[2], 0.1, 0.2),
      uSnow: snowOf(mood),
    })
    return u
  }

  // ---- buildings. B: bag, F: where it stands, all sizes in people-ish units (a person is about .5 tall)
  const G_ = '#ffdc94',
    PK = '#ff9cc4',
    win = (B, F, x, y, z, w, h, ry, col, on, keep) => {
      B.put('box', F, x, y - 0.02, z, w + 0.05, h + 0.04, 0.03, '#efe6d3', ry, { keep })
      B.put('box', F, x, y, z + (ry ? 0 : 0.012), w, h, ry ? 0.05 : 0.035, col, ry, { e: on, keep })
    }
  function home(B, F, st, s, o) {
    // o: { snow, sick, keep, garden 0..3, tint, lit }
    const K = LOOK[st],
      i = s.i,
      wall = o.tint || K.walls[Math.floor(rnd(i * 3.3 + 5) * K.walls.length)],
      keep = o.keep,
      k = { keep },
      g = o.sick ? PK : G_,
      e = o.sick ? 0.95 : 0.9,
      dk = '#5a4436',
      sA = Math.round(smooth(0.24, 0.62, o.snow) * 5) / 5,
      sn = sA > 0.55,
      roof = o.tint ? mixh(o.tint, '#2a1c20', 0.3) : mixh(K.roof, i % 3 ? '#201a22' : '#e0a070', 0.06 + rnd(i) * 0.14),
      P = (kd, ...a) => B.put(kd, F, ...a),
      cap = '#f2f6fc'
    if (st === 'halden') {
      P('box', 0, -0.4, 0, 0.92, 0.48, 1.02, '#8b8d92', 0, k)
      P('box', 0, 0.08, 0, 0.86, 0.62, 0.96, wall, 0, k)
      P('roof', 0, 0.7, 0, 0.84, 0.78, 0.95, wall, 0, k)
      for (const x of [-1, 1]) {
        P('box', x * 0.255, 0.69 + 0.03, 0, 0.72, 0.05, 1.1, roof, 0, { keep, rz: x * -1.075 })
        if (sn) P('box', x * 0.285, 0.78, 0, 0.5 * (0.5 + o.snow * 0.6), 0.05, 1.1, cap, 0, { keep, rz: x * -1.075 })
        P('box', x * 0.43, 0.08, 0.48, 0.06, 0.62, 0.05, '#f1eadc', 0, k)
        win(B, F, x * 0.22, 0.32, -0.47, 0.16, 0.2, 3.1416, g, x > 0 ? e : e * 0.3, keep)
      }
      win(B, F, -0.24, 0.32, 0.47, 0.17, 0.2, 0, g, e, keep)
      win(B, F, 0, 0.9, 0.47, 0.16, 0.2, 0, g, e, keep)
      P('box', 0.18, 0.08, 0.48, 0.18, 0.42, 0.05, '#f1eadc', 0, k)
      P('box', 0.18, 0.08, 0.495, 0.14, 0.38, 0.05, mixh(wall, '#20161c', 0.55), 0, k)
      for (const z of [-0.25, 0.2]) for (const x of [-1, 1]) win(B, F, x * 0.425, 0.32, z, 0.16, 0.2, 1.571, g, e, keep)
      P('box', 0.2, 1.12, -0.2, 0.14, 0.42, 0.14, '#7a6660', 0, k)
    } else if (st === 'verity') {
      const t = 1.25 + Math.floor(rnd(i + 3) * 2) * 0.36
      P('box', 0, -0.5, 0, 0.84, 0.58, 0.92, '#a08a78', 0, k)
      P('box', 0, 0.06, 0, 0.76, t, 0.86, wall, 0, k)
      P('box', 0, 0.06 + t, 0, 0.86, 0.07, 0.96, '#f0e4cf', 0, k)
      if (i % 3) P('hip', 0, 0.13 + t, 0, 0.8, 0.34, 0.9, roof, 0, k)
      else {
        P('box', 0, 0.13 + t, 0.4, 0.8, 0.16, 0.06, wall, 0, k)
        P('roof', 0, 0.29 + t, 0.4, 0.34, 0.16, 0.06, wall, 0, k)
      }
      if (sn) P('box', 0, 0.13 + t, 0, 0.8, 0.06, 0.88, cap, 0, k)
      for (let f = 1; f < t / 0.36 - 0.4; f++) {
        for (const x of [-0.2, 0.2])
          win(B, F, x, 0.1 + f * 0.38, 0.42, 0.15, 0.22, 0, g, (f * 2 + i + (x > 0)) % 3 ? e : e * 0.3, keep)
        for (const x of [-1, 1]) win(B, F, x * 0.375, 0.1 + f * 0.38, 0, 0.16, 0.22, 1.571, g, e, keep)
        for (const x of [-0.2, 0.2])
          win(B, F, x, 0.1 + f * 0.38, -0.42, 0.15, 0.22, 3.1416, g, (f + i + (x > 0)) % 3 ? e : e * 0.3, keep)
        if ((i + f) % 2) {
          P('box', 0, 0.07 + f * 0.38, 0.5, 0.68, 0.025, 0.16, '#3d3b45', 0, k)
          P('box', 0, 0.08 + f * 0.38, 0.575, 0.68, 0.1, 0.015, '#3d3b45', 0, k)
        }
      }
      P('box', 0.16, 0.06, 0.43, 0.17, 0.36, 0.05, mixh(wall, '#1a1420', 0.6), 0, k)
      win(B, F, -0.17, 0.12, 0.42, 0.22, 0.2, 0, g, e, keep)
      win(B, F, 0.17, 0.12, -0.42, 0.22, 0.2, 3.1416, g, e, keep)
    } else if (st === 'quill') {
      P('box', 0, -0.4, 0, 1.04, 0.46, 0.84, '#8f8378', 0, k)
      P('box', 0, 0.06, 0, 0.98, 0.64, 0.78, wall, 0, k)
      P('roof', 0, 0.7, 0, 0.92, 0.44, 1.08, roof, 1.571, k)
      if (sn) {
        P('roof', 0, 0.74 + 0.02, 0, 0.7, 0.43, 1.06, cap, 1.571, k)
      }
      for (const x of [-1, 1]) {
        P('box', x * 0.42, 0.78, 0, 0.15, 0.58, 0.2, mixh(wall, '#2a1a18', 0.16), 0, k)
        for (const z of [-0.05, 0.05]) P('cyl', x * 0.42, 1.34, z, 0.07, 0.11, 0.07, '#d08a5a', 0, k)
      }
      P('box', -0.24, 0.06, 0.43, 0.34, 0.42, 0.14, '#e9dcc6', 0, k)
      win(B, F, -0.24, 0.16, 0.5, 0.26, 0.26, 0, g, e, keep)
      P('box', 0.2, 0.06, 0.39, 0.19, 0.42, 0.05, mixh('#2f5d5a', '#8c3b36', i % 2), 0, k)
      win(B, F, 0.2, 0.53, 0.385, 0.14, 0.14, 0, g, e * 0.5, keep)
      win(B, F, -0.24, 0.53, 0.385, 0.18, 0.14, 0, g, e, keep)
      for (const x of [-1, 1]) win(B, F, x * 0.485, 0.3, 0, 0.16, 0.2, 1.571, g, e, keep)
      for (const x of [-0.2, 0.2]) win(B, F, x, 0.3, -0.38, 0.16, 0.2, 3.1416, g, x > 0 ? e : e * 0.3, keep)
      for (const [x, w] of [
        [-0.24, 0.62],
        [0.46, 0.18],
      ])
        P('box', x, -0.02, 0.62, w, 0.15, 0.07, '#a39a8c', 0, k)
    } else if (st === 'brack') {
      const lift = 0.34
      for (const x of [-0.38, 0.38])
        for (const z of [-0.36, 0.36]) P('cyl', x, -0.4, z, 0.08, 0.4 + lift, 0.08, '#5f4a38', 0, k)
      P('box', 0, lift - 0.03, 0.06, 1.04, 0.06, 1.12, '#b0906a', 0, k)
      P('box', 0, lift + 0.03, -0.06, 0.84, 0.5, 0.74, wall, 0, k)
      P('hip', 0, lift + 0.5, -0.04, 1.24, 0.44, 1.14, sA ? mixh(roof, cap, sA * 0.85) : roof, 0, k)
      P('box', 0, lift + 0.5, -0.04, 1.2, 0.045, 1.1, mixh(roof, '#1c1418', 0.3), 0, k)
      win(B, F, -0.2, lift + 0.17, 0.31, 0.22, 0.2, 0, g, e, keep)
      P('box', 0.2, lift + 0.03, 0.32, 0.17, 0.37, 0.04, mixh(wall, '#1a1210', 0.5), 0, k)
      for (const x of [-1, 1]) win(B, F, x * 0.42, lift + 0.17, -0.05, 0.2, 0.19, 1.571, g, e, keep)
      win(B, F, 0, lift + 0.17, -0.42, 0.2, 0.19, 3.1416, g, e, keep)
      for (const x of [-0.48, -0.16, 0.16, 0.48]) P('box', x, lift + 0.03, 0.58, 0.03, 0.17, 0.03, '#7a5f45', 0, k)
      P('box', -0.16, lift + 0.19, 0.58, 0.7, 0.025, 0.03, '#7a5f45', 0, k)
      P('box', 0.36, 0.15, 0.71, 0.28, 0.04, 0.42, '#94744f', 0, { keep, rx: 1.05 })
      for (const j of [-1, 0, 1]) P('box', 0.36, 0.17 - j * 0.13, 0.71 + j * 0.075, 0.28, 0.035, 0.04, '#c9a77a', 0, k)
    } else if (st === 'salt') {
      const w = 0.98,
        t = 0.54 + (i % 3) * 0.07,
        bl = i % 4 === 1 ? '#3f8f8c' : '#3a6fb4'
      P('box', 0, -0.4, 0, w + 0.06, 0.46, 0.92, '#d8c8a8', 0, k)
      P('box', 0, 0.04, 0, w, t, 0.86, wall, 0, k)
      if (i % 3 === 0) {
        P('roof', 0, 0.04 + t, 0, 0.94, 0.24, 1.06, sA ? mixh(roof, cap, sA) : roof, 1.571, k)
      } else {
        P('box', 0, 0.04 + t, 0, w + 0.05, 0.1, 0.91, wall, 0, k)
        P('box', 0, 0.141 + t, 0, w - 0.06, 0.012, 0.78, sn ? cap : '#d9c39a', 0, k)
        if (i % 3 === 1) P('dome', -0.12, 0.1 + t, -0.08, 0.56, 0.32, 0.56, '#fbf6ec', 0, k)
        else P('box', 0.26, 0.1 + t, -0.2, 0.4, 0.3, 0.4, wall, 0, k)
      }
      P('box', 0.2, 0.04, 0.425, 0.19, 0.4, 0.05, bl, 0, k)
      win(B, F, -0.18, 0.22, 0.42, 0.17, 0.2, 0, g, e, keep)
      for (const x of [-0.32, -0.04]) P('box', x, 0.21, 0.445, 0.08, 0.22, 0.03, bl, 0, k)
      for (const x of [-1, 1]) win(B, F, x * 0.485, 0.22, 0, 0.16, 0.19, 1.571, g, e, keep)
      for (const x of [-0.2, 0.2]) win(B, F, x, 0.22, -0.42, 0.15, 0.19, 3.1416, g, x > 0 ? e : e * 0.3, keep)
      for (const [x, z, w_, d_] of [
        [-0.3, 0.64, 0.46, 0.06],
        [0.42, 0.64, 0.2, 0.06],
        [-0.53, 0.55, 0.06, 0.24],
        [0.53, 0.55, 0.06, 0.24],
      ])
        P('box', x, -0.04, z, w_, 0.2, d_, '#efe3c9', 0, k)
    } else {
      P('box', 0, -0.4, 0, 0.98, 0.46, 0.86, '#a29486', 0, k)
      P('box', 0, 0.06, 0, 0.92, 0.56, 0.8, wall, 0, k)
      P('roof', 0, 0.62, 0, 0.96, 0.5, 1.02, roof, 1.571, k)
      if (sn) P('roof', 0, 0.66, 0, 0.74, 0.49, 1.0, cap, 1.571, k)
      P('box', 0.26, 0.84, -0.12, 0.15, 0.42, 0.15, '#94705c', 0, k)
      P('box', 0.2, 0.06, 0.4, 0.18, 0.4, 0.05, mixh(roof, '#1c1418', 0.4), 0, k)
      win(B, F, -0.18, 0.24, 0.39, 0.22, 0.21, 0, g, e, keep)
      for (const x of [-1, 1]) win(B, F, x * 0.455, 0.24, 0, 0.18, 0.2, 1.571, g, e, keep)
      win(B, F, 0, 0.24, -0.39, 0.2, 0.2, 3.1416, g, e, keep)
      P('box', 0, 0.6, 0.5, 0.5, 0.04, 0.24, roof, 0, { keep, rx: 0.3 })
    }
    if (o.sick) {
      P('box', st === 'verity' ? 0.3 : 0.4, 0.5, 0.5, 0.035, 0.035, 0.16, '#6b4a34', 0, k)
      P('box', st === 'verity' ? 0.3 : 0.4, 0.3, 0.575, 0.11, 0.2, 0.012, SICK, 0, { e: 1.35, keep })
    }
    // what savings add: a bare yard, then a tended one, then a full garden with a glasshouse and a car
    const gd = o.garden
    if (gd > 0 && !sn)
      for (let j = 0; j < 3 + gd * 3; j++) {
        const x = -0.66 + rnd(i * 7 + j) * 0.16 + (j % 2) * 1.22,
          z = -0.35 + rnd(i * 3 + j * 5) * 0.95
        if (gd > 2 && (j % 2 ? z > -0.16 : z < -0.06)) continue
        P('puff', x, 0.03, z, 0.15, 0.13, 0.15, j % 3 ? '#5f9450' : '#4c8246', 0, k)
        if (gd > 1)
          P(
            'ball',
            x + 0.03,
            0.11,
            z + 0.02,
            0.075,
            0.075,
            0.075,
            ['#ffd45e', '#ff8f6b', '#fff3e0', '#d893d0'][(i + j) % 4],
            0,
            k,
          )
      }
    if (gd > 2) {
      P('box', -0.66, -0.02, -0.32, 0.28, 0.24, 0.38, '#d9efe6', 0, { keep, e: 0.35 })
      P('roof', -0.66, 0.22, -0.32, 0.31, 0.14, 0.4, '#c3e6df', 0, { keep, e: 0.35 })
      car(B, F, 0.66, 0.2, 0, ['#d9553f', '#3f7fa8', '#e6c04a', '#f1ece0'][i % 4], keep)
    }
    if (gd === 0) {
      P('box', -0.68, -0.04, 0.3, 0.025, 0.46, 0.025, '#7a6550', 0, k)
      P('box', -0.68, -0.04, -0.34, 0.025, 0.46, 0.025, '#7a6550', 0, k)
      P('box', -0.68, 0.4, -0.02, 0.008, 0.008, 0.64, '#efe9dc', 0, k)
      for (let j = 0; j < 3; j++)
        P('box', -0.68, 0.24, 0.16 - j * 0.18, 0.012, 0.17, 0.12, ['#f3ede0', '#9db4c8', '#d9b48c'][(i + j) % 3], 0, k)
    }
  }
  function car(B, F, x, z, ry, col, keep) {
    const c = Math.cos(ry),
      s = Math.sin(ry),
      at = (px, pz) => [x + px * c + pz * s, z - px * s + pz * c],
      k = { keep }
    B.put('box', F, x, 0.06, z, 0.27, 0.13, 0.56, col, ry, k)
    B.put('box', F, x, 0.18, z, 0.235, 0.12, 0.3, '#2f3d4a', ry, k)
    B.put('box', F, x, 0.29, z, 0.22, 0.025, 0.27, col, ry, k)
    for (const [px, pz] of [
      [-0.13, 0.17],
      [0.13, 0.17],
      [-0.13, -0.17],
      [0.13, -0.17],
    ]) {
      const [a, b] = at(px, pz)
      B.put('box', F, a, 0, b, 0.05, 0.12, 0.12, '#1f1c22', ry, k)
    }
  }
  // Brands: each shop keeps its own colours whatever its size, so you can watch the same small shop become the whole street.
  const WALL = [
      '#e9d8b8',
      '#a9bb94',
      '#93aebb',
      '#d9a75a',
      '#d39486',
      '#7fa7a0',
      '#c7a98a',
      '#b4a0b8',
      '#e2c3a0',
      '#9aa87e',
    ],
    AWN = ['#c9503f', '#3f7f86', '#6f8f43', '#a35a86', '#4c6fa3', '#c77d35', '#7d5a48', '#5f9b86', '#b8475c', '#837ab0']
  // the biggest shop so far has the smartest front: judged on the weeks the run had already done when the page opened
  const brand = (id, f) =>
    (f._b ||= (() => {
      const F = T(id).firms.filter((z) => z.k === f.k && !z.b),
        best = () => F.length && F.reduce((a, b) => (Math.max(...b.sh.slice(8, 40)) > Math.max(...a.sh.slice(8, 40)) ? b : a)),
        // a shop that opened with the reading still coming in has no share of sales written down yet
        sold = (z) => z.sh?.[T(id).k] ?? 0,
        // a growing town has no such weeks yet: the one that sells most when the page first draws a shop of its trade
        top = T(id).recorded
          ? best()
          : ((T(id).top_ ||= {})[f.k] ||= F.length && F.reduce((a, b) => (sold(b) > sold(a) ? b : a))),
        i = F.indexOf(f)
      if (f.b) return { wall: '#cfc6b4', awn: '#8a8578', ink: '#4d4a44', type: 1 }
      if (f === top)
        return f.k === 'Food'
          ? { wall: '#bd6245', awn: '#f3b63a', ink: '#5a2618', type: 9 }
          : { wall: '#4f7c86', awn: '#e8efe6', ink: '#173c46', type: 9 }
      return {
        wall: WALL[(i * 3 + f.id) % WALL.length],
        awn: AWN[(i * 7 + f.id) % AWN.length],
        ink: mixh(AWN[(i * 7 + f.id) % AWN.length], '#1d1418', 0.5),
        type: (i * 5 + f.id) % 4,
      }
    })())
  // One bay of shopfront. big: 0..1, how far this shop is on its way to being a giant.
  function bay(B, F0_, b, o) {
    const {
        snow,
        keep,
        weak: wk_,
        big,
        n,
        last,
        first,
        ghost,
        up: up0,
        far,
        back,
        cut = 0,
        tone = 0,
        ex = 0,
        hid = 0,
        tower = false,
      } = o,
      k = { keep },
      w = BW * 1.03,
      t0 = lerp(0.92, 1.62, big),
      t = t0 + ex,
      d = lerp(1.2, 1.62, big),
      z0 = -d / 2
    let F = F0_,
      up = up0 * Math.max(0, 1 - cut * (ex ? 1.04 : 1))
    if (tone && !b['w' + tone]) b['w' + tone] = mixh(b.wall, tone === 1 ? '#ffffff' : '#2a1c20', 0.09)
    const wall = tone ? b['w' + tone] : b.wall,
      P = (kd, ...a) => B.put(kd, F, ...a),
      cap = '#f2f6fc',
      sA = Math.round(smooth(0.24, 0.62, snow) * 5) / 5,
      sn = sA > 0.55,
      R_ = (c) => (sA ? mixh(c, cap, sA) : c),
      lit_ = wk_ ? 0.12 : 0.92,
      y = (v) => v * up
    const PB = (x, y0, z, sx, sy, sz, col, ry, op) =>
      P('box', x, y(y0), z, sx, Math.max(0.001, sy * up), sz, col, ry || 0, { keep, ...op })
    const upper = () => {
      if (ex < 0.2) return
      const n_ = Math.round(ex / 0.62),
        up_ = mixh(wall, '#fff6e4', tower ? 0.42 : 0.2)
      PB(0, t0 + 0.04, z0, w + 0.012, ex, d + 0.012, up_)
      for (let j = Math.max(0, Math.floor(hid / 0.62 + 0.01)); j < n_; j++) {
        const y0 = t0 + 0.04 + (j + 0.24) * 0.62
        if (y0 + 0.34 > t + 0.03) break
        PB(0, y0, z0, w + 0.03, 0.29, d + 0.03, wk_ ? '#8d959c' : tower ? '#5b8798' : '#567583')
        if (!far) for (const x of [-0.25, 0, 0.25]) PB(x * w, y0, z0, 0.035, 0.29, d + 0.045, up_)
      }
      if (tower) {
        PB(0, 0.04 + t, z0, w + 0.08, 0.24, d + 0.08, b.awn)
        PB(0, 0.28 + t, z0, w * 0.98, 0.03, d * 0.98, R_('#8d8076'))
        if (!far) P('box', 0.18, y(0.31 + t), z0, 0.5, 0.24 * up, 0.6, '#a39a90', 0, k)
      }
    }
    if (far) {
      upper()
      const rf = big > 0.35 ? '#6b5a56' : mixh(b.awn, '#2a1c20', 0.4)
      PB(0, -0.2, z0, w, t + 0.24, d, wall)
      if (!back) {
        P('box', 0, y(0.6), 0.2, w, 0.05, 0.36, b.awn, 0, k)
        PB(0, 0.72, 0.02, w, 0.16, 0.06, b.ink)
        PB(0, 0.16, 0.012, w * 0.7, 0.32, 0.05, wk_ ? '#8d929c' : G_, 0, { e: lit_ })
      }
      if (tower) return
      if (big > 0.35) P('saw', 0, y(0.04 + t), z0, d, 0.5 * up, w, R_(rf), -1.571, k)
      else P('roof', 0, y(0.04 + t), z0, d + 0.06, 0.42 * up, w, R_(rf), 1.571, k)
      return
    }
    if (cut < 0.995 && up > 0.004) {
      upper()
      PB(0, -0.3, z0, w, 0.34, d + 0.04, '#8a8078')
      PB(0, 0.04, z0, w, t, d, wall)
      if (!back) {
        PB(0, 0.04, 0.02, w, 0.1, 0.06, mixh(b.wall, '#1c1418', 0.45))
        PB(0, 0.14, 0.012, w * 0.82, 0.36, 0.05, wk_ ? '#8d929c' : G_, 0, { e: lit_ })
        if (wk_) PB(0, 0.3, 0.035, w * 0.84, 0.2, 0.03, '#6f6a72')
        for (const x of [-0.27, 0, 0.27]) PB(x * w, 0.14, 0.03, 0.03, 0.36, 0.03, mixh(b.wall, '#fff6e4', 0.5))
        if (n % 2 === 0) {
          PB(w * 0.33, 0.05, 0.03, 0.22, 0.46, 0.04, b.ink)
          PB(w * 0.33, 0.2, 0.045, 0.14, 0.24, 0.03, G_, 0, { e: lit_ })
        }
        // the striped awning, folded half in when the shop is struggling
        const out = wk_ ? 0.16 : 0.36,
          N = 6
        for (let i = 0; i < N; i++)
          P(
            'box',
            ((i - (N - 1) / 2) * w) / N,
            y(0.6),
            out / 2 + 0.03,
            w / N + 0.004,
            0.025,
            out,
            i % 2 ? '#fbf3e2' : b.awn,
            0,
            { keep, rx: 0.42 },
          )
        PB(0, 0.7, 0.02, w, 0.17, 0.06, b.ink)
        if (sn) P('box', 0, y(0.64), out / 2 + 0.02, w, 0.03, out * 0.8, cap, 0, { keep, rx: 0.42 })
      }
    }
    // the roof lifts away when you look inside
    if (cut > 0.9) return
    if (cut) {
      const q = 1 - cut / 0.9
      up = up0
      F = { o: add(F0_.o, F0_.y, cut * 1.3), x: mul(F0_.x, q), y: mul(F0_.y, q), z: mul(F0_.z, q) }
    }
    if (tower) {
      if (cut && up > 0.004) {
        PB(0, t, z0, w + 0.06, 0.2, d + 0.06, b.awn)
      }
      return
    }
    if (big > 0.35) {
      if (!back && !cut)
        for (const x of [-0.27, 0.27]) {
          PB(x * w, 0.98, 0.015, 0.34, 0.42, 0.04, '#efe1c8')
          PB(x * w, 1.0, 0.026, 0.29, 0.38, 0.04, G_, 0, { e: 0.9 })
          PB(x * w, 1.0, 0.05, 0.025, 0.38, 0.02, '#efe1c8')
        }
      if (!back || ex) PB(0, t - 0.04, 0.02, w, 0.08, 0.08, '#efe1c8')
      P('saw', 0, y(0.04 + t), z0, d, 0.5 * up, w, R_('#6b5a56'), -1.571, k)
      P('box', 0, y(0.12 + t), z0 + d / 2, w * 0.84, 0.3 * up, 0.03, '#cfe6ea', 0, { keep, e: 0.8 })
      for (const x of [-0.21, 0.21])
        P('box', x * w, y(0.12 + t), z0 + d / 2 + 0.008, 0.03, 0.3 * up, 0.03, '#6b5a56', 0, k)
      if (!cut)
        for (const x of [-0.27, 0.27]) {
          PB(x * w, 0.5, -d - 0.005, 0.3, 0.5, 0.03, '#efe1c8')
          PB(x * w, 0.53, -d - 0.015, 0.24, 0.44, 0.03, G_, 0, { e: 0.7 })
        }
      if (n % 5 === 2) {
        P('taper', 0.1, y(0.04 + t), z0 - d * 0.3, 0.3, 1.35 * up, 0.3, mixh(b.wall, '#2a1614', 0.12), 0, k)
        P('cyl', 0.1, y(1.34 + t), z0 - d * 0.3, 0.25, 0.09, 0.25, '#efe1c8', 0, k)
      }
    } else {
      if (!cut) {
        PB(-0.2 * w, 0.34, -d - 0.005, 0.3, 0.3, 0.03, '#efe1c8')
        PB(-0.2 * w, 0.36, -d - 0.015, 0.24, 0.26, 0.03, G_, 0, { e: lit_ * 0.8 })
        PB(0.26 * w, 0.04, -d - 0.01, 0.24, 0.52, 0.03, mixh(b.wall, '#1c1418', 0.45))
      }
      const r = b.type
      if (b.awn && t0 > 0.8)
        for (const x of [-0.24, 0.24]) if (t0 > 1.05) PB(x * w, 0.95, 0.012, 0.2, 0.2, 0.04, G_, 0, { e: 0.8 })
      if (r === 0) {
        P('roof', 0, y(0.04 + t), z0, w, 0.5 * up, d, b.wall, 0, k)
        for (const x of [-1, 1])
          P('box', x * w * 0.27, y(0.08 + t) + 0.16, z0, w * 0.68, 0.05, d + 0.1, R_(mixh(b.awn, '#2a1c20', 0.45)), 0, {
            keep,
            rz: x * -0.72,
          })
      } else if (r === 1) {
        PB(0, 0.04 + t, -0.03, w, 0.24, 0.09, b.wall)
        PB(0, 0.27 + t, -0.03, w * 1.02, 0.05, 0.13, '#f0e4cf')
        P('box', 0, y(0.05 + t), z0 - 0.04, w * 0.94, 0.02, d * 0.88, R_('#8d8076'), 0, k)
        if ((n + b.type + b.awn.charCodeAt(2)) % 3 === 0 && !sn) {
          P('cyl', -0.18, y(0.06 + t), z0, 0.05, 0.34 * up, 0.05, '#efe6d3', 0, k)
          P('cone', -0.18, y(0.36 + t), z0, 0.56, 0.16, 0.56, b.awn, 0, k)
          for (const x of [-0.36, 0.02]) P('box', x, y(0.06 + t), z0 + 0.12, 0.1, 0.1, 0.1, '#a9794f', 0, k)
          P('puff', 0.34, y(0.1 + t), z0 + 0.3, 0.2, 0.2, 0.2, '#5f9450', 0, k)
          P('puff', 0.36, y(0.1 + t), z0 - 0.38, 0.22, 0.22, 0.22, '#6fa356', 0, k)
        } else if (n % 2) {
          P('box', 0.2, y(0.06 + t), z0 - 0.2, 0.3, 0.2 * up, 0.3, '#a39a90', 0, k)
          P('cyl', -0.24, y(0.06 + t), z0 + 0.1, 0.2, 0.22, 0.2, '#c9c2b4', 0, k)
        } else {
          P('box', 0, y(0.06 + t), z0, 0.6, 0.1 * up, 0.5, '#7d8f97', 0, k)
          P('box', 0, y(0.15 + t), z0, 0.52, 0.02, 0.42, '#cfe6ea', 0, { keep, e: 0.6 })
        }
      } else if (r === 2) {
        P('roof', 0, y(0.04 + t), z0, d + 0.1, 0.42 * up, w * 1.02, R_(mixh(b.awn, '#33201e', 0.5)), 1.571, k)
        P('box', 0.3, y(0.2 + t), z0, 0.14, 0.42 * up, 0.14, '#8d6350', 0, k)
      } else {
        P('hip', 0, y(0.04 + t), z0, w * 1.04, 0.46 * up, d + 0.06, R_(mixh(b.awn, '#2a2024', 0.4)), 0, k)
      }
    }
    if (ghost) {
      PB(0, 0.98 + (big > 0.35 ? 0 : 0), -d - 0.012, w * 0.8, 0.3, 0.02, mixh(ghost, b.wall, 0.55))
    }
  }
  function hall(B, F, st, k, snow) {
    const c = {
        halden: ['#e6dfcf', '#4d6b66'],
        verity: ['#efe2c8', '#5c8f86'],
        quill: ['#b2674c', '#6d8f8a'],
        brack: ['#d8c39a', '#8e4a34'],
        salt: ['#fbf5ea', '#3a6fb4'],
        home: ['#f1e7d2', '#5f9a86'],
      }[st],
      P = (kd, ...a) => B.put(kd, F, ...a),
      o = { keep: k }
    P('box', 0, -0.4, 0, 3.0, 0.5, 1.6, '#c9bca4', 0, o)
    for (let i = 0; i < 3; i++) P('box', 0, 0.02 + i * 0.05, 0.86 + (2 - i) * 0.09, 1.5, 0.05, 0.2, '#ded2ba', 0, o)
    P('box', 0, 0.1, -0.06, 2.7, 0.95, 1.26, c[0], 0, o)
    P('box', 0, 1.05, -0.06, 2.84, 0.09, 1.4, '#fff8ea', 0, o)
    for (let i = 0; i < 6; i++) P('cyl', -0.62 + i * 0.248, 0.16, 0.68, 0.11, 0.86, 0.11, '#fff8ea', 0, o)
    P('box', 0, 1.0, 0.62, 1.5, 0.1, 0.36, '#fff8ea', 0, o)
    P('roof', 0, 1.1, 0.6, 1.5, 0.34, 0.38, '#fff8ea', 0, o)
    for (const x of [-1.12, -0.86, 0.86, 1.12]) win(B, F, x, 0.36, 0.57, 0.15, 0.42, 0, G_, 0.9, k)
    for (const x of [-1.1, -0.66, -0.22, 0.22, 0.66, 1.1]) win(B, F, x, 0.36, -0.7, 0.17, 0.42, 3.1416, G_, 0.8, k)
    P('box', 0, 0.16, 0.58, 0.26, 0.56, 0.04, '#5a4132', 0, o)
    P('cyl', 0, 1.12, -0.1, 0.86, 0.44, 0.86, c[0], 0, o)
    for (let i = 0; i < 8; i++)
      P('box', Math.sin(i * 0.785) * 0.43, 1.2, -0.1 + Math.cos(i * 0.785) * 0.43, 0.1, 0.26, 0.03, G_, i * 0.785, {
        e: 0.9,
        keep: k,
      })
    P('dome', 0, 1.56, -0.1, 0.98, 0.6, 0.98, snow > 0.35 ? mixh(c[1], '#f2f6fc', 0.6) : c[1], 0, o)
    P('cyl', 0, 2.12, -0.1, 0.14, 0.22, 0.14, '#fff8ea', 0, o)
    P('cone', 0, 2.32, -0.1, 0.12, 0.34, 0.12, '#f3c65a', 0, o)
    for (const x of [-1.3, 1.3]) {
      P('cyl', x, 1.1, 0.5, 0.03, 0.8, 0.03, '#efe6d3', 0, o)
      P('box', x + 0.15, 1.66, 0.5, 0.3, 0.2, 0.02, '#d9553f', 0, { keep: k, sway: 1 })
    }
  }
  // Where people out of work go: one door, one board. The queue in front of it is the reading.
  function jobs(B, F, k) {
    const P = (kd, ...a) => B.put(kd, F, ...a),
      o = { keep: k }
    P('box', 0, -0.3, 0, 1.7, 0.36, 1.0, '#9b9084', 0, o)
    P('box', 0, 0.06, 0, 1.6, 1.0, 0.9, '#dfe3dc', 0, o)
    P('box', 0, 1.06, 0, 1.72, 0.09, 1.02, '#5f7f9c', 0, o)
    P('box', 0.42, 0.06, 0.45, 0.3, 0.56, 0.05, '#3c5f80', 0, o)
    P('box', 0.42, 0.16, 0.47, 0.2, 0.38, 0.05, G_, 0, { e: 0.9, keep: k })
    for (const x of [-0.5, -0.14]) win(B, F, x, 0.3, 0.44, 0.26, 0.34, 0, G_, 0.9, k)
    P('box', 0, 0.72, 0.5, 1.62, 0.24, 0.05, '#3c5f80', 0, o)
    P('box', -0.98, -0.02, 0.5, 0.05, 0.7, 0.05, '#7a5b42', 0, o)
    P('box', -1.5, -0.02, 0.5, 0.05, 0.7, 0.05, '#7a5b42', 0, o)
    P('box', -1.24, 0.28, 0.5, 0.62, 0.42, 0.05, '#8d6b4c', 0, o)
    for (let i = 0; i < 8; i++)
      P(
        'box',
        -1.44 + (i % 4) * 0.135,
        0.33 + (i >> 2) * 0.18,
        0.53,
        0.1,
        0.14,
        0.01,
        ['#fffaf0', '#fff2c9', '#e4f0f4'][i % 3],
        ((i % 3) - 1) * 0.0,
        o,
      )
  }
  function clinic(B, F, k, sn) {
    const P = (kd, ...a) => B.put(kd, F, ...a),
      o = { keep: k }
    P('box', 0, -0.3, 0, 1.9, 0.36, 0.94, '#a79c90', 0, o)
    P('box', 0, 0.06, 0, 1.8, 0.74, 0.84, '#f6f3ea', 0, o)
    P('roof', 0, 0.8, 0, 0.96, 0.42, 1.96, sn ? '#f2f6fc' : '#5fae93', 1.571, o)
    P('box', 0, 0.3, 0.43, 0.3, 0.1, 0.03, '#e2607f', 0, o)
    P('box', 0, 0.2, 0.43, 0.1, 0.3, 0.03, '#e2607f', 0, o)
    for (const x of [-0.66, -0.36, 0.36, 0.66]) win(B, F, x, 0.26, 0.41, 0.18, 0.26, 0, G_, 0.9, k)
    P('box', 0, 0.62, 0.62, 1.84, 0.04, 0.42, '#e9dcc4', 0, { keep: k, rx: 0.1 })
    for (const x of [-0.88, -0.3, 0.3, 0.88]) P('box', x, 0.04, 0.8, 0.045, 0.58, 0.045, '#fffaf0', 0, o)
  }
  function stall(B, F, i, full, k) {
    const P = (kd, ...a) => B.put(kd, F, ...a),
      o = { keep: k }
    P('box', 0, 0.0, 0, 0.66, 0.26, 0.34, '#a87f55', 0, o)
    for (const x of [-0.3, 0.3]) for (const z of [-0.15, 0.15]) P('box', x, 0, z, 0.03, 0.66, 0.03, '#7a5b42', 0, o)
    const c = ['#d9553f', '#4d8f7a', '#e0a53a', '#6d7fb5'][i % 4]
    for (let j = 0; j < 4; j++)
      for (const s of [-1, 1])
        P('box', (j - 1.5) * 0.185, 0.7, s * 0.11, 0.186, 0.02, 0.26, j % 2 ? '#fff6e4' : c, 0, {
          keep: k,
          rx: s * 0.5,
        })
    for (let j = 0; j < 8; j++)
      if (j / 8 < full)
        P(
          'ball',
          -0.24 + (j % 4) * 0.16,
          0.31,
          (j >> 2) * 0.16 - 0.08,
          0.13,
          0.12,
          0.13,
          ['#e0653f', '#f0bf4a', '#7fa84a', '#c94f5a'][(i + j) % 4],
          0,
          o,
        )
  }
  const tent = (B, F, i, k) => {
    const c = ['#e8803a', '#3f8fb0', '#e6b93e', '#5a9a62'][i % 4]
    B.put('roof', F, 0, -0.02, 0, 0.68, 0.54, 0.8, c, 0, { keep: k })
    B.put('roof', F, 0, -0.02, 0.012, 0.4, 0.36, 0.8, '#2c2730', 0, { keep: k })
    B.put('box', F, -0.22, 0, 0.5, 0.15, 0.12, 0.15, '#9c6f48', 0, { keep: k })
  }
  function tree(B, t, st, m, k, far) {
    const K = LOOK[st],
      F = frame(t.u, t.v, t.h, t.k * 6),
      s = t.s,
      sn = snowOf(m),
      bare = m < 0.26 && st !== 'halden' && t.k > m * 3.1,
      base = K.tree[t.c],
      col = mixh(
        mixh(base, '#f0cf52', (Math.round(smooth(0.55, 1, m) * 4) / 4) * 0.16),
        '#7d8790',
        (Math.round((1 - smooth(0.05, 0.5, m)) * 4) / 4) * 0.34,
      ),
      hi = mixh(col, '#fff2b8', 0.16),
      o = { keep: k, sway: 1 },
      snowy = sn > 0.32 && t.h * 0.3 + t.k > 1.15 - sn * 1.1,
      wt = '#eef4fb',
      P = (kd, ...a) => B.put(kd, F, ...a)
    if (far)
      return P(
        K.kind === 'pine' || K.kind === 'cypress' ? 'cone' : 'puff',
        0,
        K.kind === 'pine' || K.kind === 'cypress' ? 0.05 : 0.4 * s,
        0,
        (K.kind === 'cypress' ? 0.32 : 0.72) * s,
        (K.kind === 'pine' || K.kind === 'cypress' ? 1.2 : 0.7) * s,
        (K.kind === 'cypress' ? 0.32 : 0.72) * s,
        snowy ? mixh(col, wt, 0.7) : col,
        0,
      )
    if (K.kind === 'pine') {
      P('cyl', 0, -0.05, 0, 0.1 * s, 0.3 * s, 0.1 * s, '#5d4636', 0, o)
      for (let i = 0; i < 3; i++)
        P(
          'cone',
          0,
          (0.2 + i * 0.3) * s,
          0,
          (0.72 - i * 0.17) * s,
          (0.56 - i * 0.04) * s,
          (0.72 - i * 0.17) * s,
          snowy && i ? mixh(col, wt, 0.62) : i === 1 ? hi : col,
          i,
          o,
        )
    } else if (K.kind === 'cypress' && t.c) {
      P('cyl', 0, -0.08, 0, 0.06 * s, 0.24 * s + 0.08, 0.06 * s, '#6a4d38', 0, o)
      P('ball', 0, 0.6 * s, 0, 0.26 * s, 1.15 * s, 0.26 * s, snowy ? mixh(col, wt, 0.5) : col, 0, o)
    } else if (K.kind === 'palm' && t.k > 0.45) {
      P('taper', 0, -0.05, 0, 0.11 * s, 1.0 * s, 0.11 * s, '#94754f', 0, o)
      for (let i = 0; i < 6; i++)
        P(
          'box',
          Math.sin(i * 1.05) * 0.24 * s,
          0.95 * s,
          Math.cos(i * 1.05) * 0.24 * s,
          0.1 * s,
          0.025,
          0.52 * s,
          i % 2 ? hi : col,
          i * 1.05,
          { ...o, rx: 0.42 },
        )
    } else if (K.kind === 'willow' && t.c === 2) {
      for (let i = 0; i < 5; i++)
        P(
          'cone',
          (rnd(t.k * 90 + i) - 0.5) * 0.4,
          -0.02,
          (rnd(t.k * 70 + i) - 0.5) * 0.4,
          0.04,
          0.42 * s,
          0.04,
          i % 2 ? '#b3a75a' : col,
          0,
          o,
        )
    } else {
      P('taper', 0, -0.05, 0, 0.11 * s, 0.5 * s, 0.11 * s, '#6a4d38', 0, o)
      if (bare) {
        for (let i = 0; i < 4; i++)
          P(
            'box',
            Math.sin(i * 1.6) * 0.09 * s,
            0.4 * s,
            Math.cos(i * 1.6) * 0.09 * s,
            0.03,
            0.42 * s,
            0.03,
            '#6a4d38',
            i * 1.6,
            { ...o, rx: 0.5 },
          )
        return
      }
      P('orb', 0, 0.64 * s, 0, 0.74 * s, 0.66 * s, 0.74 * s, col, t.k * 6, o)
      P('orb', -0.2 * s, 0.52 * s, 0.12 * s, 0.46 * s, 0.42 * s, 0.46 * s, mixh(col, '#1c2a20', 0.12), 0, o)
      P('orb', 0.13 * s, 0.86 * s, 0.1 * s, 0.5 * s, 0.44 * s, 0.5 * s, snowy ? mixh(hi, wt, 0.75) : hi, t.k * 9, o)
      if (m > 0.72 && t.k > 0.7)
        for (let i = 0; i < 4; i++)
          P(
            'ball',
            Math.sin(i * 1.7) * 0.3 * s,
            (0.62 + i * 0.1) * s,
            Math.cos(i * 1.7) * 0.3 * s,
            0.09,
            0.09,
            0.09,
            '#fff0d6',
            0,
            o,
          )
    }
  }

  // ---- landmarks: one per place, big enough to tell the place by, and one thing that moves
  const STONE = '#b3aca2'
  function landmark(B, sh, m, t, night, glow) {
    const { st, ug, gw } = sh,
      P = (F, kd, ...a) => B.put(kd, F, ...a),
      o = {}
    const cyc = (n, off = 0) => (((t / n + off) % 1) + 1) % 1
    if (st === 'halden') {
      const v = 0.3,
        L = 0.4,
        N = 9,
        top = 1.5
      for (let i = 0; i <= N; i++) {
        const u = ug - L + (i / N) * L * 2,
          F = frame(u, v, 0, 0)
        P(F, 'box', 0, -0.8, 0, 0.42, top + 0.8, 0.22, STONE)
        if (i < N) {
          const G = frame(ug - L + ((i + 0.5) / N) * L * 2, v, 0, 0),
            w = ((L * 2) / N) * R * Math.cos(v) * 1.2
          P(G, 'box', 0, top, 0, 0.56, 0.2, w, '#c4bdb2')
          P(G, 'box', 0, top + 0.195, 0, 0.3, 0.012, w, '#7d746c')
          for (const x of [-0.1, 0.1]) P(G, 'box', x, top + 0.2, 0, 0.025, 0.02, w, '#5c6068')
          P(G, 'box', 0, top - 0.16, 0.0, 0.42, 0.18, w * 0.5, STONE)
          for (const x of [-0.27, 0.27]) P(G, 'box', x, top + 0.2, 0, 0.05, 0.12, w, '#d6cfc3')
        }
      }
      for (const e of [-1, 1]) {
        const F = frame(ug + e * (L + 0.05), v, 0, 0)
        P(F, 'rock', 0, 0.8, 0, 1.5, 2.6, 1.3, '#7f8a86', e)
        P(F, 'box', 0, top + 0.16, -e * 0.5, 0.5, 0.52, 0.3, '#2b2a31')
      }
      const T_ = cyc(15),
        run = L + 0.22
      for (let c = 0; c < 4; c++) {
        const u = ug - run + T_ * run * 2.5 - c * 0.066
        if (Math.abs(u - ug) > L + 0.02) continue
        const F = frame(u, v, top + 0.22, 0)
        P(F, 'box', 0, 0.04, 0, 0.3, 0.3, 0.54, c ? '#f3e6c8' : '#b8433a')
        P(F, 'box', 0, 0.16, 0, 0.315, 0.1, 0.46, '#ffdc94', 0, { e: 0.95 })
        P(F, 'box', 0, 0.34, 0, 0.32, 0.04, 0.56, c ? '#c94f42' : '#33303a')
        if (!c) P(F, 'cyl', 0, 0.36, 0.16, 0.09, 0.16, 0.09, '#33303a')
      }
    }
    if (st === 'verity')
      for (const [u, v, a, c] of [
        [-0.5, -0.345, 0.3, '#d5503d'],
        [-1.5, -0.35, -0.2, '#e0a02f'],
      ]) {
        const F = frame(u, v, 0.1, -Math.PI / 2 + a),
          sw = Math.sin(t * 0.22 + u * 9) * 0.5
        for (const x of [-0.4, 0.4]) for (const z of [-0.32, 0.32]) P(F, 'box', x, -0.3, z, 0.1, 2.2, 0.1, c)
        P(F, 'box', 0, 1.0, 0.32, 0.8, 0.08, 0.08, c)
        P(F, 'box', 0, 1.0, -0.32, 0.8, 0.08, 0.08, c)
        P(F, 'box', 0, 1.85, 0, 1.0, 0.14, 0.8, mixh(c, '#2a1c20', 0.2))
        const G = {
          o: add(F.o, F.y, 1.98),
          x: add(mul(F.x, Math.cos(sw)), F.z, Math.sin(sw)),
          y: F.y,
          z: add(mul(F.z, Math.cos(sw)), F.x, -Math.sin(sw)),
        }
        P(G, 'box', 0, 0, 0.1, 0.42, 0.42, 0.5, '#f2ead9')
        P(G, 'box', 0.0, 0.06, 0.36, 0.3, 0.22, 0.02, '#ffdc94', 0, { e: 0.95 })
        P(G, 'box', 0, 0.3, -1.5, 0.14, 0.12, 3.6, c, 0, { rx: -0.42 })
        P(G, 'box', 0, 0.3, 0.5, 0.3, 0.3, 0.4, '#4a4650')
        P(G, 'box', 0, 0.0, -2.75, 0.02, 1.25, 0.02, '#2b2a31')
        P(G, 'box', 0, -0.42 + Math.sin(t * 0.4) * 0.2, -2.75, 0.5, 0.34, 0.34, '#3f7f9c')
      }
    if (st === 'verity') {
      const T_ = t * 0.055,
        u = -1.0 + Math.cos(T_) * 0.28,
        v = -0.6 + Math.sin(T_) * 0.11,
        F = frame(u, v, 0, Math.atan2(Math.cos(T_) * 0.11, -Math.sin(T_) * 0.28))
      P(F, 'box', 0, -0.06, 0, 0.56, 0.26, 1.6, '#f4efe4')
      P(F, 'box', 0, -0.05, 0, 0.58, 0.1, 1.62, '#c94a3c')
      P(F, 'hip', 0, -0.06, 0.86, 0.54, 0.28, 0.5, '#f4efe4')
      P(F, 'box', 0, 0.2, -0.1, 0.44, 0.24, 1.0, '#ffffff')
      P(F, 'box', 0, 0.26, -0.1, 0.46, 0.1, 0.92, '#ffdc94', 0, { e: 0.95 })
      P(F, 'box', 0, 0.44, 0.1, 0.34, 0.18, 0.46, '#ffffff')
      P(F, 'cyl', 0, 0.5, -0.3, 0.2, 0.36, 0.2, '#c94a3c')
      for (let i = 0; i < 6; i++)
        for (const e of [-1, 1])
          P(F, 'slab', e * (0.2 + i * 0.13), 0.012, -0.7 - i * 0.32, 0.1, 1, 0.3, '#cfeaf0', e * -0.35)
    }
    if (st === 'quill') {
      const N = 13,
        top = 2.15,
        A = '#3f6f78',
        B2 = '#5b8d93'
      for (let i = 0; i < N; i++) {
        const v = (i - (N - 1) / 2) * 0.098,
          F = frame(ug, v, 0, Math.PI / 2),
          hg = Math.max(0.1, sh.height(ug, v))
        P(F, 'box', 0, top, 0, 0.86, 0.1, 1.2, A)
        for (const x of [-0.4, 0.4]) P(F, 'box', x, top + 0.1, 0, 0.07, 0.28, 1.2, B2)
        P(F, 'box', 0, top + 0.22, 0, 0.74, 0.02, 1.2, m < 0.2 ? '#cfe2ee' : '#4f9fae')
        if (Math.abs(v) < 0.06) continue
        const H = frame(ug, v, 0, Math.PI / 2)
        if (i % 2 === 0) {
          for (const x of [-0.32, 0.32]) P(H, 'box', x, hg - 0.3, 0, 0.13, top - hg + 0.3, 0.15, A)
          P(H, 'box', 0, 1.1, 0, 0.6, 0.08, 0.08, B2)
          P(H, 'box', 0, hg - 0.3, 0, 0.96, 0.42, 0.44, '#9a8f86')
        }
        P(H, 'box', 0, top - 0.2, 0.3, 0.5, 0.07, 0.5, B2, 0, { rx: 0.6 })
        P(H, 'box', 0, top - 0.2, -0.3, 0.5, 0.07, 0.5, B2, 0, { rx: -0.6 })
      }
      const T_ = cyc(46),
        v = (T_ - 0.5) * 1.16,
        F = frame(ug, v, top + 0.2, Math.PI / 2)
      P(F, 'box', 0, 0.02, 0, 0.42, 0.18, 1.35, '#2d3f55')
      P(F, 'box', 0, 0.2, -0.12, 0.34, 0.2, 0.86, '#b8433a')
      P(F, 'box', 0, 0.25, -0.12, 0.355, 0.08, 0.74, '#ffdc94', 0, { e: 0.95 })
      P(F, 'box', 0, 0.39, -0.12, 0.38, 0.03, 0.92, '#f3e6c8')
      P(F, 'cyl', 0, 0.4, 0.12, 0.06, 0.18, 0.06, '#33303a')
      P(F, 'puff', 0.1, 0.46, -0.36, 0.16, 0.12, 0.16, '#6fa356')
    }
    if (st === 'brack') {
      const op = smooth(0.1, 0.3, cyc(26)) * (1 - smooth(0.6, 0.8, cyc(26))),
        F = frame(sh.gapU(0.27), 0.27, 0, Math.PI / 2),
        w = 1.15
      for (const e of [-1, 0, 1]) {
        P(F, 'box', e * w, -0.8, 0, 0.4, 2.9, 0.5, '#a89a86')
        P(F, 'box', e * w, 2.1, 0, 0.52, 0.1, 0.62, '#d6c6a8')
        P(F, 'hip', e * w, 2.2, 0, 0.56, 0.5, 0.66, '#a2492e')
        P(F, 'box', e * w, 1.55, 0.27, 0.16, 0.22, 0.03, '#ffdc94', 0, { e: 0.95 })
      }
      P(F, 'box', 0, 1.78, 0, w * 2, 0.14, 0.34, '#8b5a3c')
      for (const e of [-0.5, 0.5]) {
        P(F, 'box', e * w, -0.5 + op * 1.0, 0, w - 0.4, 1.35, 0.12, '#37736c')
        for (const y of [0, 0.4, 0.8]) P(F, 'box', e * w, -0.4 + op * 1.0 + y, 0.07, w - 0.4, 0.07, 0.05, '#5fa097')
        P(F, 'cyl', e * w, 1.2, 0, 0.03, 0.6, 0.03, '#3a3a44')
        if (op > 0.1)
          for (let i = 0; i < 5; i++)
            P(
              F,
              'puff',
              e * w + (rnd(i) - 0.5) * 0.6,
              0.02,
              -0.2 - ((t * 0.5 + i * 0.2) % 1) * 1.1,
              0.22,
              0.1,
              0.22,
              '#d8efe8',
            )
      }
    }
    if (st === 'salt') {
      const F = frame(-0.62, -0.74, 0, 0.6),
        a = t * 0.5
      P(F, 'rock', 0, 0.1, 0, 1.7, 1.5, 1.5, '#cdbfa8', 1)
      P(F, 'rock', 0.3, 0.6, 0.1, 1.0, 1.0, 0.9, '#ddd0ba', 2)
      P(F, 'taper', 0.1, 0.9, 0, 0.62, 2.3, 0.62, '#fbf6ec')
      for (const y of [1.35, 2.15])
        P(F, 'taper', 0.1, y, 0, 0.62 - (y - 0.9) * 0.085, 0.34, 0.62 - (y - 0.9) * 0.085, '#d8503f')
      P(F, 'cyl', 0.1, 3.18, 0, 0.62, 0.07, 0.62, '#3f4d5e')
      P(F, 'cyl', 0.1, 3.24, 0, 0.34, 0.36, 0.34, '#ffe9b0', 0, { e: 1.9 })
      P(F, 'dome', 0.1, 3.58, 0, 0.48, 0.3, 0.48, '#d8503f')
      P(F, 'box', -0.52, 0.62, 0.3, 0.5, 0.34, 0.42, '#fbf6ec')
      P(F, 'roof', -0.52, 0.96, 0.3, 0.46, 0.2, 0.54, '#c8693f', 1.571)
      if (glow)
        for (const e of [0, Math.PI])
          glow(add(add(F.o, F.y, 3.42), F.x, 0.1), add(mul(F.x, Math.cos(a + e)), F.z, Math.sin(a + e)), F.y)
    }
    if (st === 'home') {
      const F = frame(sh.gapU(0.24) + 0.11, 0.24, 0.05, Math.PI),
        a = t * 0.7
      P(F, 'box', 0, -0.3, 0, 1.0, 0.4, 1.2, '#a29486')
      P(F, 'box', 0, 0.06, 0, 0.92, 1.0, 1.1, '#f2e3c6')
      P(F, 'roof', 0, 1.06, 0, 1.12, 0.7, 1.24, '#b9583d')
      for (const y of [0.3, 0.74])
        for (const z of [-0.3, 0.3]) P(F, 'box', -0.47, y, z, 0.03, 0.22, 0.18, '#ffdc94', 0, { e: 0.9 })
      for (let i = 0; i < 10; i++) {
        const b = a + i * 0.628,
          G = {
            o: add(add(F.o, F.x, 0.68), F.y, 0.5),
            x: F.x,
            y: add(mul(F.y, Math.cos(b)), F.z, Math.sin(b)),
            z: add(mul(F.z, Math.cos(b)), F.y, -Math.sin(b)),
          }
        P(G, 'box', 0, 0, 0, 0.06, 0.72, 0.06, '#7a5236')
        P(G, 'box', 0, 0.6, 0, 0.3, 0.16, 0.05, '#8d6343')
        P(G, 'box', 0, 0.66, 0.0, 0.06, 0.05, 0.46, '#6a462e')
      }
    }
    // small boats wherever there is open water
    for (let i = 0; i < 6; i++) {
      const b = sh.boats[i]
      if (!b) break
      const T_ = t * (0.05 + i * 0.006) + i * 2,
        u = b.u + (Math.cos(T_) * b.r) / Math.cos(b.v),
        v = b.v + Math.sin(T_) * b.r * 0.8,
        F = frame(u, v, 0, Math.atan2(Math.cos(T_) * 0.8, -Math.sin(T_))),
        c = ['#f4efe4', '#d5503d', '#3f7f9c', '#e0a53a'][i % 4]
      P(F, 'box', 0, -0.04, 0, 0.2, 0.14, 0.56, '#7a5236')
      P(F, 'hip', 0, -0.05, 0.32, 0.19, 0.15, 0.22, '#7a5236')
      if (i % 3 !== 2) {
        P(F, 'cyl', 0, 0.08, 0.02, 0.025, 0.86, 0.025, '#efe6d3')
        P(F, 'roof', 0.0, 0.18, -0.12, 0.02, 0.68, 0.44, c, 0, { rz: 0.16 })
        P(F, 'roof', 0.0, 0.2, 0.16, 0.02, 0.46, 0.24, '#fff6e2', 0, { rz: 0.16 })
      }
    }
  }
  // What a leader has done so far, standing where people meet it.
  function deed(B, F, d, t) {
    const g = RM ? 1 : easeOut(clamp((t - d.t) / 3, 0, 1)),
      up = d.b > d.a,
      P = (kd, x, y, z, a, b, c, col, op) => B.put(kd, F, x, y * g, z, a, b * g + 0.001, c, col, 0, op),
      L =
        { 'Community life': 'Community spending', 'Rescue fund': 'Bailout fund', 'Shop help': 'Bailout fund' }[
          d.lever
        ] || d.lever,
      arrow = (y, good) => {
        P('box', 0.0, y, 0.2, 0.05, 0.16, 0.04, good ? '#ffd45e' : '#e6e0ee')
        B.put(
          'roof',
          F,
          0,
          (y + (up ? 0.16 : 0)) * g,
          0.2,
          0.17,
          0.12 * (up ? 1 : -1),
          0.04,
          good ? '#ffd45e' : '#e6e0ee',
        )
      }
    if (L === 'Weekly help') {
      P('box', 0, 0, 0, 0.8, 0.62, 0.44, up ? '#3f8f7a' : '#77727f')
      P('box', 0, 0.28, 0.21, 0.62, 0.26, 0.05, up ? '#ffe6a8' : '#4d4956', { e: up ? 0.9 : 0 })
      P('roof', 0, 0.62, 0, 0.92, 0.24, 0.56, up ? '#f3c65a' : '#8d8894')
      P('box', 0, 0.22, 0.27, 0.7, 0.04, 0.14, '#fff4e2')
      if (up) for (let j = 0; j < 4; j++) P('box', -0.2 + j * 0.13, 0.26, 0.28, 0.1, 0.05, 0.07, '#8fbf8a')
    } else if (L === 'Minimum wage' || L.startsWith('Tax')) {
      for (const x of [-0.34, 0.34]) P('box', x, 0, 0, 0.05, 1.05, 0.05, '#6b4d36')
      P('box', 0, 0.45, 0, 0.8, 0.56, 0.06, L.startsWith('Tax') ? '#7a3f52' : '#2f5f7a')
      B.put('box', F, 0, 0.7 * g, 0.05, 0.5, 0.05 * g, 0.03, '#fff4e2')
      arrow(0.76, true)
      for (let j = 0; j < 3 + (up ? 2 : 0); j++) P('cyl', -0.24 + j * 0.12, 0.5, 0.06, 0.09, 0.03, 0.03, '#ffd45e')
    } else if (L === 'Public jobs') {
      for (const x of [-0.4, 0.4]) for (const z of [-0.3, 0.3]) P('box', x, 0, z, 0.04, 1.3, 0.04, '#c9a060')
      for (const y of [0.45, 0.95]) P('box', 0, y, 0, 0.9, 0.04, 0.7, '#d9b678')
      for (const x of [-0.5, 0, 0.5]) P('cone', x, 0, 0.55, 0.14, 0.24, 0.14, '#f08a2c')
      P('box', 0, 0.1, 0.5, 1.0, 0.1, 0.03, '#fff2b8')
      P('box', 0, 0.1, 0.515, 0.3, 0.1, 0.02, '#f08a2c')
    } else if (L === 'Roads and tools') {
      P('box', 0, 0.1, 0, 0.42, 0.3, 0.62, '#f0b23c')
      P('box', 0, 0.38, -0.12, 0.34, 0.28, 0.28, '#3f4a56')
      B.put('cyl', F, -0.24, 0.18, 0.42, 0.36, 0.48, 0.36, '#5a5f68', 0, { rz: -1.571 })
      P('box', 0.5, 0, 0, 0.2, 0.3, 0.2, '#a9794f')
    } else if (L === 'Community spending') {
      P('cyl', 0, 0, 0, 1.0, 0.16, 1.0, '#e6d6bb')
      for (let j = 0; j < 6; j++)
        P('cyl', Math.sin(j * 1.047) * 0.42, 0.16, Math.cos(j * 1.047) * 0.42, 0.05, 0.62, 0.05, '#fff8ea')
      P('cone', 0, 0.76, 0, 1.2, 0.44, 1.2, '#c9654c')
      P('ball', 0, 1.24, 0, 0.1, 0.1, 0.1, '#ffd45e')
    } else if (L === 'Bailout fund') {
      P('box', 0, 0.12, 0, 0.66, 0.36, 0.42, '#4a5a4c')
      P('box', 0, 0.48, 0, 0.7, 0.06, 0.46, '#5f7361')
      for (const x of [-0.24, 0.24]) B.put('cyl', F, x, 0.1, 0.24, 0.2, 0.05, 0.2, '#2b2a31', 0, { rx: 1.571 })
      for (let j = 0; j < Math.round(2 + d.b * 6); j++)
        P('ball', -0.22 + (j % 4) * 0.15, 0.58 + (j >> 2) * 0.12, 0, 0.16, 0.17, 0.16, '#d9c08c')
    } else if (L === 'Shared savings') {
      P('box', 0, 0.1, 0, 0.7, 0.34, 0.46, '#8a5a34')
      P('box', 0, 0.1, 0.235, 0.1, 0.34, 0.01, '#ffd45e')
      for (let j = 0; j < 10; j++)
        P('cyl', -0.24 + (j % 5) * 0.12, 0.44 + (j % 3) * 0.04, j > 4 ? 0.1 : -0.08, 0.14, 0.06, 0.14, '#ffd45e')
      P('box', 0, 0.5, -0.27, 0.72, 0.4, 0.05, '#a9794f')
    } else if (L === 'New technology') {
      P('box', 0, 0, 0, 0.3, 0.1, 0.3, '#c9bca4')
      P('cyl', 0, 0.1, 0, 0.07, 0.95, 0.07, '#fff8ea')
      B.put('box', F, 0, 0.86 * g, 0.08, 0.92, 0.13 * g + 0.001, 0.03, '#f4efe4', 0, { rz: RM ? 0.5 : t * 1.4 })
      B.put('box', F, 0, 0.86 * g, 0.08, 0.13, 0.92 * g + 0.001, 0.03, '#f4efe4', 0, { rz: RM ? 0.5 : t * 1.4 })
      P('ball', 0, 0.98, 0.1, 0.12, 0.12, 0.12, '#ffd45e')
    } else if (L === 'Grocery card') {
      for (const x of [-0.3, 0.3]) P('box', x, 0, 0, 0.05, 0.5, 0.05, '#6b4d36')
      P('box', 0, 0.42, 0, 0.8, 0.5, 0.05, '#3f8f7a')
      P('box', 0, 0.76, 0.03, 0.8, 0.08, 0.02, '#243f3a')
      P('box', -0.2, 0.52, 0.03, 0.16, 0.12, 0.02, '#ffd45e')
    } else if (L === 'Rent cap') {
      P('box', 0, 0, 0, 0.6, 0.6, 0.5, '#d98f74')
      P('roof', 0, 0.6, 0, 0.7, 0.34, 0.6, '#7a4a3c')
      P('box', 0, 1.02, 0, 0.95, 0.07, 0.75, '#ffd45e')
      for (const x of [-0.44, 0.44]) P('box', x, 0, 0, 0.05, 1.02, 0.05, '#ffd45e')
    } else {
      P('box', 0, 0, 0, 0.7, 0.3, 0.4, '#a87f55')
      for (let j = 0; j < 8; j++)
        P(
          'ball',
          -0.24 + (j % 4) * 0.16,
          0.34,
          (j >> 2) * 0.16 - 0.08,
          0.14,
          0.13,
          0.14,
          ['#e0653f', '#f0bf4a', '#7fa84a', '#c94f5a'][j % 4],
        )
      P('box', 0, 0.5, 0.1, 0.4, 0.24, 0.03, '#ffd45e')
      P('box', 0, 0.3, 0.1, 0.04, 0.24, 0.03, '#6b4d36')
    }
  }
  return {
    deed,
    landmark,
    R,
    TAU,
    ST,
    SHOP0,
    BW,
    LOOK,
    styleOf,
    shape,
    mesh,
    get ground() {
      return ground
    },
    paint,
    snowOf,
    frame,
    dir,
    pt,
    noise,
    fbm,
    smooth,
    home,
    car,
    bay,
    brand,
    hall,
    jobs,
    clinic,
    stall,
    tent,
    tree,
    G_,
  }
}
