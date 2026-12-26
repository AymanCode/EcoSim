// The sums behind the land plan: whose ground is whose for a set of weights, and which weights give everyone the land
// they are due. Geo.cell gives the same patches; this version also knows who is across each fence, and is quick enough
// to run while the island is moving.

const areaOf = (X, Y, n) => {
  let s = 0
  for (let i = 0, j = n - 1; i < n; j = i++) s += X[j] * Y[i] - X[i] * Y[j]
  return Math.abs(s) / 2
}

// One patch: corners X, Y in order, and L[i] says who is across the side from corner i to the next (-1 is the shore).
const patch = () => ({ X: [], Y: [], L: [], n: 0 })

export function createCells(bank) {
  const bx = bank.map(p => p[0]), by = bank.map(p => p[1])
  const full = areaOf(bx, by, bx.length)
  let from = patch(), to = patch()

  // Shop i's patch among sites S = [[x, y]] with weights w. `near` lists the others, closest first, which trims the patch early.
  function cell(S, w, i, near) {
    let n = bank.length
    for (let v = 0; v < n; v++) { from.X[v] = bx[v]; from.Y[v] = by[v]; from.L[v] = -1 }
    const x = S[i][0], y = S[i][1]
    for (let q = 0; q < near.length && n; q++) {
      const j = near[q], ox = S[j][0], oy = S[j][1]
      const a = 2 * (ox - x), b = 2 * (oy - y), c = ox * ox + oy * oy - x * x - y * y + w[i] - w[j]
      const { X, Y, L } = from
      let cuts = false
      for (let v = 0; v < n; v++) if (a * X[v] + b * Y[v] > c) { cuts = true; break }
      if (!cuts) continue
      let m = 0, px = X[0], py = Y[0], u = a * px + b * py - c
      for (let v = 0; v < n; v++) {
        const e = v + 1 === n ? 0 : v + 1, qx = X[e], qy = Y[e], t = a * qx + b * qy - c
        if (u <= 0) { to.X[m] = px; to.Y[m] = py; to.L[m++] = u === 0 && t > 0 ? j : L[v] }
        if ((u < 0 && t > 0) || (u > 0 && t < 0)) {
          const r = u / (u - t)
          to.X[m] = px + (qx - px) * r; to.Y[m] = py + (qy - py) * r; to.L[m++] = u < 0 ? j : L[v]
        }
        px = qx; py = qy; u = t
      }
      n = m
      const swap = from; from = to; to = swap
    }
    from.n = n < 3 ? 0 : n
    return from
  }

  const size = (S, w, i, near) => {
    const P = cell(S, w, i, near)
    return P.n ? areaOf(P.X, P.Y, P.n) / full : 0
  }

  const nearOrder = S => S.map((s, i) => S.map((o, j) => [j, (o[0] - s[0]) ** 2 + (o[1] - s[1]) ** 2])
    .filter(o => o[0] !== i).sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(o => o[0]))

  // Everyone's share of the bank, and how fast land would pass between two neighbours when a weight changes.
  function measure(S, w, near, A, H) {
    const n = S.length
    if (H) H.fill(0)
    for (let i = 0; i < n; i++) {
      const P = cell(S, w, i, near[i])
      A[i] = P.n ? areaOf(P.X, P.Y, P.n) / full : 0
      if (H) for (let v = 0; v < P.n; v++) {
        const j = P.L[v]
        if (j < 0) continue
        const e = v + 1 === P.n ? 0 : v + 1
        const g = Math.hypot(P.X[e] - P.X[v], P.Y[e] - P.Y[v]) / (2 * Math.hypot(S[j][0] - S[i][0], S[j][1] - S[i][1]) * full)
        // Both neighbours measure the same fence, so each adds half.
        H[i * n + i] += g / 2; H[j * n + j] += g / 2; H[i * n + j] -= g / 2; H[j * n + i] -= g / 2
      }
    }
  }

  // Newton step with the first shop's weight held still. H comes from `measure`, so what is left is positive definite.
  function step(H, gap, n) {
    const m = n - 1, M = new Float64Array(m * m), d = new Float64Array(n)
    for (let r = 0; r < m; r++) for (let c = 0; c <= r; c++) {
      let s = H[(r + 1) * n + c + 1] + (r === c ? 1e-12 : 0)
      for (let q = 0; q < c; q++) s -= M[r * m + q] * M[c * m + q]
      if (r !== c) M[r * m + c] = s / M[c * m + c]
      else if (s > 0) M[r * m + r] = Math.sqrt(s)
      else return null
    }
    for (let r = 0; r < m; r++) {
      let s = gap[r + 1]
      for (let q = 0; q < r; q++) s -= M[r * m + q] * d[q + 1]
      d[r + 1] = s / M[r * m + r]
    }
    for (let r = m - 1; r >= 0; r--) {
      let s = d[r + 1]
      for (let q = r + 1; q < m; q++) s -= M[q * m + r] * d[q + 1]
      d[r + 1] = s / M[r * m + r]
    }
    return d
  }

  const smallest = A => { let m = Infinity; for (const a of A) m = Math.min(m, a); return m }
  const furthest = (A, want) => { let m = 0; for (let i = 0; i < want.length; i++) m = Math.max(m, Math.abs(A[i] - want[i])); return m }

  // Weights that give shop i the share want[i]. Starting weights must leave nobody without land; if they do, it starts
  // again from equal weights, where everyone owns at least the ground under their own point. Pauses after every round.
  function* solve(S, start, want, near, close = 1e-5) {
    const n = S.length
    let w = Float64Array.from(start), A = new Float64Array(n), next = new Float64Array(n)
    const H = new Float64Array(n * n)
    measure(S, w, near, A, H)
    if (!(smallest(A) > 1e-7)) { w.fill(0); measure(S, w, near, A, H) }
    // Never let anyone shrink below this on the way: that is what keeps every step safe.
    const least = Math.min(smallest(A), smallest(want)) / 2
    let off = furthest(A, want), rounds = 0
    for (; rounds < 60 && off > close; rounds++) {
      const d = step(H, want.map((v, i) => v - A[i]), n)
      if (!d) break
      let t = 1, moved = false
      for (let half = 0; half < 24; half++, t /= 2) {
        const v = w.map((x, i) => x + d[i] * t)
        measure(S, v, near, next)
        if (smallest(next) < least) continue
        const e = furthest(next, want)
        if (e > (1 - t / 4) * off) continue
        w = v; off = e; moved = true
        break
      }
      if (!moved) break
      measure(S, w, near, A, H)
      yield
    }
    const middle = w.reduce((a, b) => a + b, 0) / n
    return { w: w.map(v => v - middle), off, rounds }
  }

  const patches = (S, w, near) => S.map((_, i) => {
    const P = cell(S, w, i, near[i]), out = []
    for (let v = 0; v < P.n; v++) out.push([P.X[v], P.Y[v]])
    return out
  })

  // The most weight a shop at x, y can have and still own nothing, and the spot where its land would first show.
  // The answer always lies on a corner of someone's patch.
  function noLand(S, w, P, x, y) {
    let best = Infinity, at = [x, y]
    for (let j = 0; j < S.length; j++) for (const v of P[j]) {
      const u = (v[0] - x) ** 2 + (v[1] - y) ** 2 - (v[0] - S[j][0]) ** 2 - (v[1] - S[j][1]) ** 2 + w[j]
      if (u < best) { best = u; at = v }
    }
    return { w: best, at }
  }

  return { size, nearOrder, solve, patches, noLand }
}
