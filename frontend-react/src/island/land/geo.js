// The shape of the islands and who owns which bit of land. Plain sums, shared by the drawing and by the land plan.
export const Geo = (() => {
  const TAU = Math.PI * 2,
    R0 = 47,
    RIVER = 2.3,
    NORTH = 6.4,
    GREEN = 17.5,
    SLOPE = 0.12,
    clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
  const FORM = {
    halden: [0.6, 0.1, 0.075, 0.05],
    verity: [2.5, 0.12, 0.05, 0.03],
    quill: [4.4, 0.05, 0.06, 0.035],
    brack: [6.3, 0.09, 0.085, 0.06],
    salt: [8.2, 0.13, 0.06, 0.03],
    home: [3.1, 0.08, 0.06, 0.035],
  }
  const outR = (st, a) => {
    const f = FORM[st],
      s = f[0]
    return R0 * (1 + f[1] * Math.sin(a * 2 + s) + f[2] * Math.sin(a * 3 + s * 2.3) + f[3] * Math.sin(a * 5 + s * 1.7))
  }
  const midY = (x) => -1.5 - SLOPE * x,
    wig = (st, x) => Math.sin(x * 0.13 + FORM[st][0]) * 1.1 // the river runs along midY, bending a little
  // the three river bridges, and the cross streets: every bridge has a street running on from its town end
  const SPANS = [-21, 8, 31],
    LANES = [-37, -21, 8, 19.5, 31, 43]
  const lane = (x) => {
    let m = Math.abs(x - LANES[0])
    for (let i = 1; i < LANES.length; i++) {
      const d = Math.abs(x - LANES[i])
      if (d < m) m = d
    }
    return m
  }
  const landing = (x) => {
    const a = Math.abs(x - SPANS[0]),
      b = Math.abs(x - SPANS[1]),
      c = Math.abs(x - SPANS[2])
    return a < b ? (a < c ? a : c) : b < c ? b : c
  }
  const area = (P) => {
    let s = 0
    for (let i = 0, n = P.length; i < n; i++) {
      const a = P[i],
        b = P[i + 1 === n ? 0 : i + 1]
      s += a[0] * b[1] - b[0] * a[1]
    }
    return Math.abs(s) * 0.5
  }
  const mid = (P) => {
    let x = 0,
      y = 0,
      s = 0
    for (let i = 0, n = P.length; i < n; i++) {
      const a = P[i],
        b = P[i + 1 === n ? 0 : i + 1],
        q = a[0] * b[1] - b[0] * a[1]
      x += (a[0] + b[0]) * q
      y += (a[1] + b[1]) * q
      s += q
    }
    return s ? [x / (3 * s), y / (3 * s)] : P[0] || [0, 0]
  }
  const cut = (P, a, b, c) => {
    const n = P.length
    if (!n) return []
    let cuts = false
    for (let i = 0; i < n; i++) {
      const p = P[i]
      if (!(a * p[0] + b * p[1] <= c)) {
        cuts = true
        break
      }
    }
    if (!cuts) return P
    const o = []
    let p = P[0],
      u = a * p[0] + b * p[1] - c
    for (let i = 0; i < n; i++) {
      const q = P[i + 1 === n ? 0 : i + 1],
        v = a * q[0] + b * q[1] - c
      if (u <= 0) o.push(p)
      if ((u < 0 && v > 0) || (u > 0 && v < 0)) {
        const t = u / (u - v)
        o.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
      }
      p = q
      u = v
    }
    return o
  }
  const inside = (P, x, y) => {
    let r = false
    const n = P.length
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = P[i],
        b = P[j]
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) r = !r
    }
    return r
  }
  // the same patch with every side moved in by d, and how far a point is from the nearest side
  const inset = (P, d) => {
    const n = P.length,
      c = mid(P),
      cx = c[0],
      cy = c[1],
      nxArr = new Float64Array(n),
      nyArr = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const a = P[i],
        b = P[i + 1 === n ? 0 : i + 1],
        ex = b[0] - a[0],
        ey = b[1] - a[1],
        l = Math.sqrt(ex * ex + ey * ey) || 1
      let nx = -ey / l,
        ny = ex / l
      if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) {
        nx = -nx
        ny = -ny
      }
      nxArr[i] = nx
      nyArr[i] = ny
    }
    const out = new Array(n)
    for (let i = 0; i < n; i++) {
      const p = P[i],
        prev = i === 0 ? n - 1 : i - 1,
        ax = nxArr[prev],
        ay = nyArr[prev],
        bx = nxArr[i],
        by = nyArr[i],
        denom = 1 + ax * bx + ay * by,
        k = Math.min(d / (denom > 0.3 ? denom : 0.3), d * 2.2)
      out[i] = [p[0] + (ax + bx) * k, p[1] + (ay + by) * k]
    }
    return out
  }
  const depth = (P, x, y) => {
    let d2 = 1e18
    for (let i = 0, n = P.length; i < n; i++) {
      const a = P[i],
        b = P[i + 1 === n ? 0 : i + 1],
        ex = b[0] - a[0],
        ey = b[1] - a[1],
        u = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1), 0, 1),
        dx = x - a[0] - ex * u,
        dy = y - a[1] - ey * u,
        q = dx * dx + dy * dy
      if (q < d2) d2 = q
    }
    const d = Math.sqrt(d2)
    return inside(P, x, y) ? d : -d
  }
  // where a building that reaches w to each side, u back and v forward can stand so that all of it is on the patch: the allowed spots, as a patch of their own
  const seats = (P, w, u, v) => {
    const c = mid(P),
      cx = c[0],
      cy = c[1]
    let Q = P
    for (let i = 0, n = P.length; i < n && Q.length; i++) {
      const a = P[i],
        b = P[i + 1 === n ? 0 : i + 1],
        ex = b[0] - a[0],
        ey = b[1] - a[1],
        l = Math.sqrt(ex * ex + ey * ey)
      if (l < 1e-6) continue
      let nx = -ey / l,
        ny = ex / l
      if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) {
        nx = -nx
        ny = -ny
      }
      Q = cut(Q, -nx, -ny, -(a[0] * nx + a[1] * ny + Math.abs(nx) * w + (ny > 0 ? ny * u : -ny * v)))
    }
    return Q.length > 2 ? Q : []
  }
  const nearest = (P, x, y) => {
    if (inside(P, x, y)) return [x, y]
    let bd2 = 1e18,
      ox = x,
      oy = y
    for (let i = 0, n = P.length; i < n; i++) {
      const a = P[i],
        b = P[i + 1 === n ? 0 : i + 1],
        ex = b[0] - a[0],
        ey = b[1] - a[1],
        u = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1), 0, 1),
        px = a[0] + ex * u,
        py = a[1] + ey * u,
        dx = x - px,
        dy = y - py,
        d2 = dx * dx + dy * dy
      if (d2 < bd2) {
        bd2 = d2
        ox = px
        oy = py
      }
    }
    return [ox, oy]
  }
  const rim = (st, k = 0.945, n = 72) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU,
        r = outR(st, a) * k
      return [Math.cos(a) * r, Math.sin(a) * r]
    })
  const banks = (st) => {
    const O = rim(st)
    return { Food: cut(O, SLOPE, 1, -1.5 - NORTH), Services: cut(O, -SLOPE, -1, 1.5 - GREEN) }
  }
  // the patch of ground closer to one shop than to any other, once each shop's weight is taken off its distance
  const cell = (H, S, i) => {
    const s = S[i],
      sx = s[0],
      sy = s[1],
      sw = s[2],
      s2 = sx * sx + sy * sy
    let P = H
    for (let j = 0, n = S.length; j < n && P.length; j++)
      if (j !== i) {
        const o = S[j],
          ox = o[0],
          oy = o[1]
        P = cut(P, 2 * (ox - sx), 2 * (oy - sy), ox * ox + oy * oy - s2 + sw - o[2])
      }
    return P
  }
  // move a point the least distance that puts it m inside a convex patch
  const within = (P, p, m) => {
    let x = p[0],
      y = p[1]
    const c = mid(P),
      cx = c[0],
      cy = c[1],
      n = P.length
    for (let r = 0; r < 14; r++) {
      let worst = 0,
        wx = 0,
        wy = 0
      for (let i = 0; i < n; i++) {
        const a = P[i],
          b = P[i + 1 === n ? 0 : i + 1],
          ex = b[0] - a[0],
          ey = b[1] - a[1],
          l = Math.sqrt(ex * ex + ey * ey)
        if (l < 1e-6) continue
        let nx = -ey / l,
          ny = ex / l
        if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) {
          nx = -nx
          ny = -ny
        }
        const d = m - ((x - a[0]) * nx + (y - a[1]) * ny)
        if (d > worst) {
          worst = d
          wx = nx
          wy = ny
        }
      }
      if (worst < 0.02) break
      x += wx * worst
      y += wy * worst
    }
    return [x, y]
  }
  return {
    TAU,
    R0,
    RIVER,
    NORTH,
    GREEN,
    SLOPE,
    SPANS,
    LANES,
    lane,
    landing,
    inset,
    depth,
    seats,
    nearest,
    FORM,
    outR,
    midY,
    wig,
    area,
    mid,
    cut,
    inside,
    rim,
    banks,
    cell,
    within,
  }
})()
export default Geo
