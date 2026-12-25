// Hands out the land of a town one reading at a time, without ever looking ahead. See "The land plan" in docs/ISLAND.md.
import { Geo } from './geo.js'
import { createCells } from './cells.js'

const KINDS = ['Food', 'Services']
export const MOST_PER_BANK = 32
export const MOST_SLOTS = 72
// An open shop never drops under 1.3% of its bank. A hair more, so that rounding cannot take it below.
const FLOOR = .01305
// Weight of a shop that is long gone or far from opening: too little for land at any other weights.
const NOTHING = -1e5
const EPS = 1e-3
// Someone waiting takes the place of the smallest shop only when they sell clearly more, so nobody swaps back and forth.
const CLEARLY_MORE = 1.5

const round = (v, d) => Math.round(v * d) / d
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const isOpen = (f, k) => {
  const j = k - f.from_
  return j >= 0 && j < f.rv.length && f.z[j] !== 'x'
}
const sold = (f, k) => (k >= 0 && isOpen(f, k) ? Math.max(0, f.rv[k - f.from_]) || 0 : 0)

// Shares that add up to 1 with nobody under the floor: small shops get the floor, the rest split what is left by sales.
export function landShares(sales) {
  const n = sales.length, low = Math.min(FLOOR, 1 / n), pinned = sales.map(() => false)
  let out = sales.map(() => 1 / n)
  for (let again = true; again;) {
    again = false
    const sum = sales.reduce((a, s, i) => a + (pinned[i] ? 0 : s), 0), held = pinned.filter(Boolean).length
    if (!(sum > 0)) return out
    out = sales.map((s, i) => (pinned[i] ? low : s / sum * (1 - held * low)))
    out.forEach((v, i) => { if (!pinned[i] && v < low) { pinned[i] = true; again = true } })
  }
  return out
}

// Where a building may stand: on its patch, `m` in from every side, as close as possible to where it was.
export function standOn(P, was, m) {
  if (Geo.depth(P, was[0], was[1]) >= m) return was
  const c = Geo.mid(P)
  const inner = d => {
    let Q = P
    for (let i = 0; i < P.length && Q.length > 2; i++) {
      const a = P[i], b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey)
      if (l < 1e-6) continue
      let nx = -ey / l, ny = ex / l
      if ((c[0] - a[0]) * nx + (c[1] - a[1]) * ny < 0) { nx = -nx; ny = -ny }
      Q = Geo.cut(Q, -nx, -ny, -(a[0] * nx + a[1] * ny + d))
    }
    return Q.length > 2 ? Q : null
  }
  let Q = inner(m)
  if (!Q) {
    // Too thin for the full margin: take nine tenths of what fits.
    let lo = 0, hi = m
    for (let i = 0; i < 12; i++) { const d = (lo + hi) / 2; if (inner(d)) lo = d; else hi = d }
    Q = inner(lo * .9)
  }
  return Q ? Geo.nearest(Q, was[0], was[1]) : c
}

// A building stands this far in from its fences: 22% of the side of its land, 4.6 at most. It stays put until it is
// closer than half of that to a fence, which makes for fewer moves.
const marginOf = P => Math.min(4.6, Math.sqrt(Geo.area(P)) * .22)
const ENOUGH = .5

function createBank(H, kind, turn) {
  const cells = createCells(H), used = new Set()
  // Points to choose from, a little inland, on a slightly turned grid so that no two islands look alike.
  const spots = [], c0 = Geo.mid(H), ca = Math.cos(turn), sa = Math.sin(turn), GAP = 2.6
  for (let i = -24; i <= 24; i++) for (let j = -24; j <= 24; j++) {
    const x = c0[0] + (i * ca - j * sa) * GAP, y = c0[1] + (i * sa + j * ca) * GAP, d = Geo.depth(H, x, y)
    if (d > 1) spots.push([x, y, d])
  }

  // Points for shops that open together: far apart first, then each moves to the middle of the ground nearest to it.
  // Points that are already taken stay where they are.
  function* spread(count, taken) {
    const got = [], room = spots.map(p => Math.min(2.2 * p[2], ...taken.map(t => far(p, t))))
    for (let i = 0; i < count; i++) {
      const best = spots[room.indexOf(Math.max(...room))]
      got.push([best[0], best[1]])
      spots.forEach((p, q) => { room[q] = Math.min(room[q], far(p, best)) })
    }
    yield
    const near = (list, p) => {
      let best = -1, least = Infinity
      for (let i = 0; i < list.length; i++) {
        const d = (p[0] - list[i][0]) ** 2 + (p[1] - list[i][1]) ** 2
        if (d < least) { least = d; best = i }
      }
      return [best, least]
    }
    const wall = spots.map(p => near(taken, p)[1])
    for (let r = 0; r < 14; r++) {
      const sum = got.map(() => [0, 0, 0])
      spots.forEach((p, q) => {
        const [i, d] = near(got, p)
        if (d < wall[q]) { sum[i][0] += p[0]; sum[i][1] += p[1]; sum[i][2]++ }
      })
      got.forEach((g, i) => { if (sum[i][2]) { g[0] = sum[i][0] / sum[i][2]; g[1] = sum[i][1] / sum[i][2] } })
      yield
    }
    // A bit further out than the middle of their ground: buildings then have less reason to move later on.
    return got.map((g, i) => {
      const q = Geo.within(H, [c0[0] + (g[0] - c0[0]) * 1.3, c0[1] + (g[1] - c0[1]) * 1.3], 1.5)
      const others = [...taken, ...got.filter((_, j) => j !== i)]
      if (Geo.depth(H, q[0], q[1]) < 1 || others.some(o => far(o, q) < 2.5)) return g
      return got[i] = q
    })
  }

  // One more shop between others: room around its point, and land that starts close to that point.
  function* between(taken, last) {
    let best = null, most = -Infinity
    for (const p of spots) {
      const room = Math.min(p[2] * 2.2, ...taken.map(t => far(p, t)))
      if (room < 1) continue
      const score = room - far(p, cells.noLand(last.S, last.w, last.P, p[0], p[1]).at) / 2
      if (score > most) { most = score; best = p }
    }
    return best ? [best] : yield* spread(1, taken)
  }

  // Gives shops their point. Of shops that open together, those that sell most go to the ends of the bank: land there
  // grows and shrinks without pushing everyone else along.
  function* place(news, taken, last) {
    let at
    if (news.length > 1) at = yield* spread(news.length, taken)
    else if (last.S.length) at = yield* between(taken, last)
    else at = taken.length ? yield* spread(1, taken) : [c0]
    at.sort((a, b) => Math.abs(b[0] - c0[0]) - Math.abs(a[0] - c0[0]))
    news.forEach((s, i) => {
      const y = round(at[i][1], 100)
      let x = round(at[i][0], 100)
      while (used.has(x + ' ' + y)) x = round(x + (x > c0[0] ? -.01 : .01), 100)
      used.add(x + ' ' + y)
      s.x = x; s.y = y
    })
  }

  // `last` is the newest reading: who holds land, their points, weights, patches and shares.
  return { cells, kind, shops: new Map(), place, last: { on: [], S: [], w: [], P: [], share: [] } }
}

export function createLandPlan({ banks, form }) {
  const sites = {}, waiting = []
  const turn = Array.isArray(form) ? form[0] : Geo.FORM[form]?.[0] ?? 0
  const sides = KINDS.map(kind => createBank(banks[kind], kind, turn))
  const slots = Array.from({ length: MOST_SLOTS }, () => [])   // [first, last, shop] for every shop that had the slot
  let next = 0, job = null

  // A slot is free at reading k once its last shop has had one reading to fade out. A shop that comes back also avoids
  // slots that someone else had while it was here before. With very many shops coming back there may be no such slot;
  // then two shops can share one in an old week, never in the newest.
  function takeSlot(s, k) {
    const free = i => slots[i].every(([, to]) => to < k - 1)
    const clash = i => slots[i].some(([a, b, o]) => o !== s && s.held.some(([c, d]) => a - 1 <= d && c - 1 <= b))
    let pick = s.site && free(s.site.slot) ? s.site.slot : -1
    for (let i = 0; i < MOST_SLOTS && (pick < 0 || clash(pick)); i++) if (free(i) && (pick < 0 || !clash(i))) pick = i
    // A shop has one slot for all of its past, so on a change its past moves along.
    if (s.site && pick !== s.site.slot) {
      slots[s.site.slot] = slots[s.site.slot].filter(span => span[2] !== s)
      slots[pick].push(...s.held)
    }
    const span = [k, k, s]
    slots[pick].push(span); s.held.push(span)
    return pick
  }

  // Who holds land at reading k. The painter draws everyone with land at either end of a reading, so a place only
  // comes free one reading after its shop has gone.
  function choose(B, k, firms) {
    const open = []
    for (const f of firms) if (f.k === B.kind && isOpen(f, k)) {
      if (!B.shops.has(f.id)) B.shops.set(f.id, { id: f.id, site: null, held: [], x: 0, y: 0, sales: 0 })
      const s = B.shops.get(f.id)
      s.sales = sold(f, k) + sold(f, k - 1)
      open.push(s)
    }
    open.sort((a, b) => b.sales - a.sales || a.id - b.id)
    const had = new Set(B.last.on), stay = open.filter(s => had.has(s)), wait = open.filter(s => !had.has(s))
    const leaving = had.size - stay.length, news = wait.splice(0, MOST_PER_BANK - had.size), out = []
    // Places that are coming free anyway go to the first in line. Anyone after that has to outsell the smallest shop.
    for (const s of wait.slice(leaving)) {
      if (!stay.length || !(s.sales > stay.at(-1).sales * CLEARLY_MORE)) break
      out.push(stay.pop())
    }
    return { on: [...stay, ...news].sort((a, b) => a.id - b.id), news, wait: [...wait, ...out] }
  }

  // Last reading's weights, with a small patch opened up for every new shop.
  function start(B, on, news, share) {
    const { cells, last } = B, was = new Map(last.on.map((s, i) => [s, last.w[i]]))
    const got = on.filter(s => was.has(s)), S = got.map(s => [s.x, s.y]), w = got.map(s => was.get(s))
    for (const s of news) {
      const i = S.length, low = i ? cells.noLand(S, w, cells.patches(S, w, cells.nearOrder(S)), s.x, s.y).w : 0
      S.push([s.x, s.y]); w.push(low)
      const near = cells.nearOrder(S)[i], aim = share[on.indexOf(s)] / 4
      const size = add => { w[i] = low + add; return cells.size(S, w, i, near) }
      let lo = 0, hi = 1
      while (size(hi) < aim && hi < 1e5) { lo = hi; hi *= 2 }
      for (let r = 0; r < 6; r++) { const m = (lo + hi) / 2; if (size(m) < aim) lo = m; else hi = m }
      w[i] = low + hi
      was.set(s, w[i])
    }
    return on.map(s => was.get(s))
  }

  // The most a shop can weigh at a reading and still have no land.
  const none = (B, L, s) => (L.S.length ? round(B.cells.noLand(L.S, L.w, L.P, s.x, s.y).w - EPS, 1000) : 0)

  // Works out reading k for one bank and returns the step that writes it down. Nothing outside can tell until then.
  function* side(B, k, { on, news, wait }) {
    const { cells, last } = B, fresh = news.filter(s => !s.site)
    if (fresh.length) yield* B.place(fresh, on.filter(s => s.site).map(s => [s.x, s.y]), last)
    const S = on.map(s => [s.x, s.y]), near = cells.nearOrder(S), share = on.length ? landShares(on.map(s => s.sales)) : []
    let w = [], P = []
    if (on.length) {
      const from = start(B, on, news, share)
      yield
      w = Array.from((yield* cells.solve(S, from, share, near)).w, v => round(v, 1000))
      P = cells.patches(S, w, near)
    }
    const now = { on, S, w, P, share }, held = new Set(on)
    const stand = on.map((s, i) => {
      const m = marginOf(P[i])
      if (!s.site) return standOn(P[i], S[i], m)
      const was = [s.site.ax[k - 1], s.site.ay[k - 1]]
      return Geo.depth(P[i], was[0], was[1]) >= m * ENOUGH ? was : standOn(P[i], was, m)
    })
    return () => {
      for (const s of wait) waiting.push(s.id)
      for (const s of news) {
        const slot = takeSlot(s, k)
        if (s.site) s.site.slot = slot
        else s.site = sites[s.id] = { x: s.x, y: s.y, w: Array(k).fill(NOTHING), ax: [], ay: [], a: Array(k).fill(0), slot, bank: B.kind }
        if (k) s.site.w[k - 1] = Math.min(none(B, last, s), quiet(B, s, k))
      }
      on.forEach((s, i) => {
        const t = s.site, ax = round(stand[i][0], 1000), ay = round(stand[i][1], 1000)
        s.held.at(-1)[1] = k
        while (t.ax.length < k) { t.ax.push(ax); t.ay.push(ay) }
        t.w[k] = w[i]; t.a[k] = Math.round(share[i] * 1000); t.ax[k] = ax; t.ay[k] = ay
      })
      const left = new Set(last.on)
      for (const s of B.shops.values()) {
        const t = s.site
        if (!t || held.has(s)) continue
        t.w[k] = left.has(s) ? none(B, now, s) : NOTHING
        t.a[k] = 0; t.ax[k] = t.ax[k - 1]; t.ay[k] = t.ay[k - 1]
      }
      B.last = now
    }
  }

  // Back after two readings away: both of those weights could sit right at the edge, and land would show between them.
  // The later one has to drop at least as fast as any neighbour's.
  function quiet(B, s, k) {
    const gone = s.held.at(-2)
    if (!gone || gone[1] !== k - 3) return Infinity
    let drop = 0
    for (const o of B.shops.values()) if (o.site?.w.length >= k && (o.site.a[k - 1] || o.site.a[k - 2])) drop = Math.min(drop, o.site.w[k - 1] - o.site.w[k - 2])
    return round(s.site.w[k - 2] + drop - EPS, 1000)
  }

  function* reading(k, picks) {
    const write = []
    for (let i = 0; i < sides.length; i++) write.push(yield* side(sides[i], k, picks[i]))
    waiting.length = 0
    write.forEach(f => f())
    next = k + 1
  }

  // Gets on with a reading that `begin` started, for about ms milliseconds. True once there is nothing left to do.
  // How the work is cut up never changes the land.
  function work(ms = Infinity) {
    const stop = performance.now() + ms
    while (job) {
      if (job.next().done) job = null
      else if (performance.now() >= stop) return false
    }
    return true
  }

  // Takes in reading k without working it out yet. `sites` changes only when `work` says it is done.
  function begin(k, firms) {
    work()
    if (k < next) return
    if (k > next) throw new Error(`The land plan needs reading ${next} before reading ${k}`)
    job = reading(k, sides.map(B => choose(B, k, firms)))
  }

  return {
    sites,
    waiting,   // shops that are open but have no land at the newest reading
    begin,
    work,
    extend(k, firms) { begin(k, firms); work() },
  }
}
