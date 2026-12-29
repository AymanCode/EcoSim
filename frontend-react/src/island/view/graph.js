// The graphs that open with a card. All of them read the same way: years along the bottom, a white line for the moment you are looking at with its date on it, solid before it, faint from there to the newest week, which is the right-hand edge. The big number on the card is the value at the white line, so there is no scale to read.
import { RM, clamp, clock, easeOut, lerp, money, ramp, route, stepF, stepOf, weekAt, when, yearWeek } from './core.js'
import { GONE, LOOKING, NOT_WORKING, UNABLE } from '../codes.js'
import { three } from './three.js'
import { endOf, lastOf, niceTop, readAt, snug as snug_ } from './scale.js'
import { HEALTH_COLORS, SICK, TEMP, app, disc, hp, mixh, moodWord, pair, rr, upd, wide } from './kit.js'
import { T } from './towns.js'

export let Graph = null
export const bootGraph = () => (Graph = build())
const build = () => {
  const INK = '#fdf8ea',
    SOFT = '#cfe3df',
    DARK = '#0f3743',
    FONT = '500 16px "Figtree Variable"',
    BOLD = '600 16px "Figtree Variable"',
    AXIS = 28
  // Every graph starts at the first week that can be opened. In a town you run that is a reading itself, week 1. A recording starts in week 13,
  // between the readings of weeks 12 and 16.
  const firstK = () => Math.ceil(stepF(clock.first)),
    onReading = () => weekAt(firstK()) === clock.first
  // A recorded town fills the graph from the first week you see. One that is still growing gets a few good lengths, and glides from one to the next.
  const growing = () => !!clock.feed
  const TIME = 620
  function years(g) {
    if (!growing()) {
      g.axis = null
      return (g.span = Math.max(52, clock.live - clock.first))
    }
    const end = endOf(clock.live, clock.last, clock.feed.every((z) => z.done && z.live <= clock.live), clock.first + 2),
      want = { end, year: +(end > 60), five: +(end <= 30) },
      n = performance.now(),
      A = g.axis
    if (!A) g.axis = { from: want, to: want, now: want, at: -1e9 }
    else if (A.to.end !== end) g.axis = { from: A.now, to: want, now: A.now, at: n }
    const Z = g.axis,
      e = RM ? 1 : easeOut(clamp((n - Z.at) / TIME, 0, 1))
    Z.now = e < 1 ? Object.fromEntries(Object.keys(want).map((k) => [k, lerp(Z.from[k], Z.to[k], e)])) : Z.to
    if (e < 1) still_ = n + 60
    return (g.span = Z.now.end - 1 - clock.first)
  }
  const span = (g) => g.span || years(g)
  const xOf = (g, t) => g.x0 + clamp((t - clock.first) / span(g), 0, 1) * (g.x1 - g.x0),
    tOf = (g, x) => clock.first + clamp((x - g.x0) / (g.x1 - g.x0), 0, 1) * span(g)
  const text = (c, s, x, y, col = SOFT, font = FONT, align = 'left') => {
      c.font = font
      c.textAlign = align
      c.textBaseline = 'alphabetic'
      c.fillStyle = col
      c.fillText(s, x, y)
    },
    wide_ = (c, s, font = BOLD) => {
      c.font = font
      return c.measureText(s).width
    }
  // a smooth line that still passes through every reading and never swings past one
  function curve(P, stepped = false) {
    const n = P.length,
      p = new Path2D()
    if (!n) return p
    p.moveTo(...P[0])
    if (stepped) {
      for (let i = 1; i < n; i++) {
        p.lineTo(P[i][0], P[i - 1][1])
        p.lineTo(...P[i])
      }
      return p
    }
    if (n < 3) {
      for (const q of P) p.lineTo(...q)
      return p
    }
    const d = [],
      m = []
    for (let i = 0; i < n - 1; i++) d.push((P[i + 1][1] - P[i][1]) / (P[i + 1][0] - P[i][0]))
    m[0] = d[0]
    m[n - 1] = d[n - 2]
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i])
    for (let i = 0; i < n - 1; i++) {
      const h = (P[i + 1][0] - P[i][0]) / 3
      p.bezierCurveTo(P[i][0] + h, P[i][1] + m[i] * h, P[i + 1][0] - h, P[i + 1][1] - m[i + 1] * h, ...P[i + 1])
    }
    return p
  }
  const at = (s, t) => readAt(s, stepF(t))
  const held = (s, t) => readAt(s, stepOf(t))
  // the last reading the run has reached, never later than b
  const upto = (b) => Math.min(b, Math.floor(stepF(clock.live)))
  // Staff stays at the last count until another reading arrives. The left edge
  // can fall between readings, as it does in week 13 with the week 12 count.
  const staffPoints = (g, series, a, b, Y) => {
    const P = []
    const end = lastOf(series, upto(b))
    for (let k = Math.max(a, stepOf(clock.first)); k <= end; k++)
      P.push([xOf(g, weekAt(k)), Y(series[k])])
    const right = xOf(g, Math.min(clock.live, weekAt(b + 1)))
    if (P.length && right > P.at(-1)[0]) P.push([right, P.at(-1)[1]])
    return P
  }
  const points = (g, series, a, b, Y) => {
    const P = [],
      e = lastOf(series, upto(b)),
      K0 = firstK()
    if (!onReading()) {
      if (clock.live <= clock.first) return P
      if (a <= K0) P.push([g.x0, Y(at(series, clock.first))])
    }
    for (let k = Math.max(a, K0); k <= e; k++) P.push([xOf(g, weekAt(k)), Y(series[k])])
    if (e < b && a <= e && clock.live > weekAt(e) + 0.1) P.push([xOf(g, clock.live), Y(at(series, clock.live))])
    else if (e === b && b < series.length - 1 && P.length && clock.live < weekAt(b + 1))
      P.push([Math.max(P.at(-1)[0] + 0.01, xOf(g, clock.live)), Y(series[b])])
    return P
  }
  // the date on the white line: where it starts, how wide, what it says
  const tag = (g, t) => {
    const q = yearWeek(t),
      s = `Year ${q.y}, week ${q.w}`,
      w = wide_(g.c, s) + 16
    return [clamp(xOf(g, t) - w / 2, 0, g.w - w), w, s]
  }
  // a word never sits under the white line: it steps to the nearer side of it
  const aside = (x, w, nx, x1) => {
    if (nx < x - 6 || nx > x + w + 6) return x
    const r = nx + 9,
      l = nx - 9 - w
    return r + w <= x1 && (r - x <= x - l || l < 0) ? r : Math.max(0, l)
  }
  // the words for a high point stay over its dot: shorter first, moved only if even that will not fit
  const pin = (c, tries, hx, nx, x1) => {
    const put = (s) => {
        const w = wide_(c, s)
        return [s, clamp(hx - w / 2, 0, x1 - w), w]
      },
      T_ = tries.map(put),
      z = T_.find(([, x, w]) => aside(x, w, nx, x1) === x) || T_[0]
    return [z[0], aside(z[1], z[2], nx, x1)]
  }
  // the years, as bands you can count, each named in its middle unless the date is standing there
  function ground(g, y1, t) {
    const c = g.c,
      [l, w] = tag(g, t)
    if (g.axis) return ground_(g, y1, l, w)
    for (let y = 0; y < 5; y++) {
      const a = xOf(g, y * 52),
        b = xOf(g, y * 52 + 52),
        s = y ? `${y + 1}` : 'Year 1',
        m = (a + b) / 2,
        h = wide_(c, s, FONT) / 2 + 5
      if (y % 2 === 0) {
        c.fillStyle = 'rgba(255,255,255,.055)'
        c.fillRect(a, 0, b - a, y1)
      }
      if (b - a > h * 2 && (m + h < l || m - h > l + w)) text(c, s, m, y1 + 20, SOFT, FONT, 'center')
    }
  }
  // the same for a town that is still growing: weeks to count in its first year, years after that, one fading into the other
  function ground_(g, y1, l, w) {
    const c = g.c,
      { end, year, five } = g.axis.now,
      free = (x, h) => x + h < l || x - h > l + w
    const word = (s, x, show) => {
      const h = wide_(c, s, FONT) / 2 + 5
      x = clamp(x, h - 5, g.w - h + 5)
      if (show < 0.02 || !free(x, h)) return
      c.globalAlpha = show
      text(c, s, x, y1 + 20, SOFT, FONT, 'center')
      c.globalAlpha = 1
    }
    const band = (a, b, show) => {
      c.fillStyle = `rgba(255,255,255,${0.055 * show})`
      c.fillRect(xOf(g, a), 0, xOf(g, b) - xOf(g, a), y1)
    }
    const near = clock.first ? 15 : 5 // the first week with a number under it
    if (year < 1)
      for (let q = clock.first ? 15 : 0; q <= Math.min(60, end); q += 5) {
        const ten = q % 10 === 0
        if (ten && q % 20 === 0) band(q - 1, q + 9, 1 - year)
        if (q) word(q === (five > 0.5 ? near : near + 5) ? `week ${q}` : `${q}`, xOf(g, q - 1), (1 - year) * (ten ? 1 : five))
      }
    if (year > 0)
      for (let y = 0; y * 52 < end; y++) {
        const a = xOf(g, y * 52),
          b = xOf(g, y * 52 + 52),
          s = [`Year ${y + 1}`, `${y + 1}`].slice(y ? 1 : 0).find((z) => b - a > wide_(c, z, FONT) + 10)
        if (y % 2 === 0) band(y * 52, y * 52 + 52, year)
        if (s) word(s, (a + b) / 2, year)
      }
  }
  // Beside a recording, a town that has not come as far as its first week has no line yet. The graph says when it begins
  function early(g, y) {
    const s = `The line starts in week ${clock.first + 1}`
    text(g.c, s, (g.x0 + g.x1) / 2, y, INK, FONT, 'center')
  }
  // the moment you are looking at
  function moment(g, t, y1) {
    const c = g.c,
      x = xOf(g, t),
      [l, w, s] = tag(g, t)
    rr(c, x - 1, 0, 2, y1 + 2, 1, INK)
    rr(c, l, y1 + 2, w, 25, 6, INK)
    text(c, s, l + w / 2, y1 + 20, '#12303a', BOLD, 'center')
  }
  // where the run has got to. Everything to the right of it is open water
  function edge(g, y1, ty) {
    const c = g.c,
      x = xOf(g, clock.live)
    if (clock.first && clock.live <= clock.first) return early(g, Math.min(ty, y1 / 2 + 5)) // on a person's four rows, inside the first one
    if (g.x1 - x < 12) return
    c.fillStyle = 'rgba(253,248,234,.7)'
    for (let y = 1; y < y1 - 2; y += 7) c.fillRect(x - 0.75, y, 1.5, 3.5)
    const s = 'still to come',
      w = wide_(c, s, FONT)
    if (g.x1 - x > w + 18) text(c, s, (x + g.x1) / 2, ty, SOFT, FONT, 'center')
  }
  // draw once for what has happened and once more, faint, for the weeks after it that the run has already lived
  const past = (g, t, y1, draw) => {
    const c = g.c,
      x = xOf(g, t)
    for (const [a, b, so] of [
      [-4, x, 1],
      [x, g.w + 4, 0],
    ]) {
      c.save()
      c.beginPath()
      c.rect(a, -4, b - a, y1 + 8)
      c.clip()
      draw(so)
      c.restore()
    }
  }
  // a filled shape: solid behind the white line, with the years still countable through it, and pale after it
  const shape = (g, L, F, col, so, y0, y1) => {
    const c = g.c
    c.save()
    c.globalAlpha = so ? 0.94 : 0.22
    c.fillStyle = col
    c.fill(F)
    if (so) {
      c.clip(F)
      c.globalAlpha = 1
      c.fillStyle = `rgba(15,55,67,${0.1 * (g.axis ? g.axis.now.year : 1)})`
      for (let y = 1; y * 52 < clock.first + g.span + 1; y += 2) c.fillRect(xOf(g, y * 52), y0, xOf(g, y * 52 + 52) - xOf(g, y * 52), y1 - y0)
    }
    c.restore()
    c.save()
    c.globalAlpha = so ? 1 : 0.75
    c.strokeStyle = col
    c.lineWidth = 2
    c.lineJoin = c.lineCap = 'round'
    c.stroke(L)
    c.restore()
  }
  // the highest point that is on the graph: its week and its value
  const top_ = (s, a, b, stepped = false) => {
    let t = Math.max(clock.first, weekAt(a)),
      v = t > clock.live || (stepped && stepOf(t) > b) ? 0 : stepped ? held(s, t) : at(s, t)
    for (let k = Math.max(a, firstK()); k <= upto(b); k++)
      if (s[k] > v) {
        v = s[k]
        t = weekAt(k)
      }
    return [t, v]
  }
  const snug = (v) => (growing() ? niceTop(v) : snug_(v))
  // a graph that is still moving to its new shape asks to be drawn again
  let still_ = 0,
    live_ = -1
  // and so does one whose town has just grown, even while the clock stands still or looks back
  const busy = () => {
    const grew = growing() && live_ !== clock.live
    live_ = clock.live
    return grew || performance.now() < still_
  }
  // glides from one height to the next. Returns one over the height to draw with
  const height = (g, top, same) => {
    const n = performance.now()
    if (g.top !== top || !same) {
      g.tall0 = same && !RM && g.tall ? g.tall : 1 / top
      g.top = top
      g.rose = n
    }
    const e = easeOut(clamp((n - g.rose) / 420, 0, 1))
    if (e < 1 && g.tall0 !== 1 / top) still_ = n + 60
    return (g.tall = e < 1 ? lerp(g.tall0, 1 / top, e) : 1 / top)
  }

  // Two towns side by side are read against each other, so both graphs are as high as the higher one needs.
  function beside(g, o) {
    if (!o.of || !growing() || route.v !== 'compare') return null
    const z = pair.find((q) => q !== o.id),
      t = z && T(z)
    if (!t) return null
    const v = [z, o.key, t.k, t.steps].join('|')
    if (g.beside?.v !== v) g.beside = { v, s: o.of(z) }
    return g.beside.s
  }
  // one thing over the years. o: key, col, unit(v) for the numbers, full for a scale with a natural top, others, from, to, start, end, and in a comparison id and of(id), which gives the same thing for the other town
  function line(g, series, t, o) {
    const c = g.c,
      H = g.h - AXIS,
      a = Math.max(0, o.from ?? 0),
      b = Math.min(series.length - 1, o.to ?? series.length - 1),
      read = o.stepped ? held : at,
      [ht, hv_] = top_(series, a, b, o.stepped),
      // a growing line may still be on its way up to its next reading
      tip = growing() && weekAt(a) <= clock.live && b >= stepOf(clock.live) ? read(series, clock.live) : 0,
      hi = Math.max(hv_, tip, ...[o.others, beside(g, o)].map((z) => (z ? top_(z, a, b)[1] : 0))),
      top = o.full || snug(hi)
    c.clearRect(0, 0, g.w, g.h)
    g.x0 = 5
    g.x1 = g.w - 9
    years(g)
    const y0 = 27,
      Y = (v) => H - v * (H - y0)
    // when the subject changes, the shape slides from the old one to the new one. When only the height does, everything on it glides along
    const same = g.key === o.key
    if (!same) {
      g.old = g.key != null && !RM && g.last ? g.last : null
      g.when = performance.now()
      g.key = o.key
    }
    const up = height(g, top, same),
      e = g.old ? easeOut(clamp((performance.now() - g.when) / 420, 0, 1)) : 1
    if (e < 1) still_ = performance.now() + 60
    else g.old = null
    const N = Array.from(series, (v, i) => {
      const n = Math.max(0, v) * up
      return e < 1 && Number.isFinite(g.old[i]) ? lerp(g.old[i], n, e) : n
    })
    g.last = N
    ground(g, H, t)
    c.fillStyle = 'rgba(207,227,223,.75)'
    c.fillRect(0, H - 1, g.x1, 1.5)
    edge(g, H, H - 12)
    const P = o.stepped ? staffPoints(g, N, a, b, Y) : points(g, N, a, b, Y)
    if (P.length > 1) {
      const L = curve(P, o.stepped),
        F = new Path2D(L)
      F.lineTo(P.at(-1)[0], H - 1)
      F.lineTo(P[0][0], H - 1)
      F.closePath()
      past(g, t, H, (so) => shape(g, L, F, o.col, so, 0, H))
    }
    if (o.others && e > 0.6) {
      const Q = points(
        g,
        o.others.map((v) => v * up),
        a,
        b,
        Y,
      )
      if (Q.length > 1) {
        const L = curve(Q)
        past(g, t, H, (so) => {
          c.lineJoin = c.lineCap = 'round'
          c.globalAlpha = ((so ? 1 : 0.45) * (e - 0.6)) / 0.4
          c.strokeStyle = DARK
          c.lineWidth = 4.5
          c.stroke(L)
          c.strokeStyle = INK
          c.lineWidth = 2
          c.stroke(L)
        })
      }
    }
    const nx = xOf(g, t)
    moment(g, t, H)
    // the highest it ever got, in words, always just above the shape
    let near_ = null
    if (hv_ > 0 && e >= 1) {
      const n = o.unit(hv_),
        hx = xOf(g, ht),
        hy = Y(hv_ * up),
        z = upto(b),
        flat = z - a > 12 && Math.min(...series.slice(Math.max(a, o.stepped ? stepOf(clock.first) : firstK()), z + 1)) === hv_,
        [s, x] = pin(c, [`${flat ? 'always' : 'most'} ${n}`, n], hx, nx, g.x1)
      disc(c, hx, hy, 5.2, DARK)
      disc(c, hx, hy, 3.4, INK)
      text(c, s, x, hy - 9, INK, BOLD)
      if (hy > H - 34) near_ = [x - 5, x + wide_(c, s) + 5]
    }
    // when it opened and closed, written on the empty side
    for (const [k, w_, dir] of [
      [o.start, 'opened', -1],
      [o.end, 'closed', 1],
    ])
      if (k != null && weekAt(k + (dir > 0)) <= clock.live) {
        const x = xOf(g, weekAt(o.stepped && dir > 0 ? k + 1 : k)),
          w = wide_(c, w_),
          out = (q) => (dir > 0 ? q + 7 : q - 7 - w),
          S = [out(x), out(nx) + dir * 2, ...(nx < x ? [dir > 0 ? x - 7 - w : x + 7] : [])]
        const l = S.find(
          (q, i) =>
            q >= 0 &&
            q + w <= g.x1 &&
            !(near_ && q < near_[1] && q + w > near_[0]) &&
            (nx < q - 4 || nx > q + w + 4) &&
            (i !== 1 || Math.abs(nx - x) < w + 20),
        )
        if (l != null) {
          rr(c, x - 1, H - 30, 2, 30, 1, dir > 0 ? '#ffab97' : '#bfe6a4')
          text(c, w_, l, H - 12, INK, BOLD)
        }
      }
    if (o.stepped ? stepOf(t) >= a && stepOf(t) <= b : t >= weekAt(a) - 4 && t <= weekAt(b) + 1) {
      const y = Y(read(N, clamp(t, weekAt(a), weekAt(b))))
      disc(c, nx, y, 8.5, DARK)
      disc(c, nx, y, 6.5, INK)
      disc(c, nx, y, 4, o.col)
    }
    if (g.peek != null) peek(g, series, N, a, b, Y, o, read)
  }
  // a mouse can look at any other moment without going there
  function peek(g, series, N, a, b, Y, o, read) {
    const c = g.c,
      x = clamp(g.peek, g.x0, xOf(g, clock.live)),
      t = tOf(g, x),
      q = yearWeek(t),
      k = stepOf(t),
      s = k < a || k > b ? 'Not open' : o.unit(read(series, t)),
      d = `year ${q.y}, week ${q.w}`
    c.fillStyle = 'rgba(253,248,234,.55)'
    c.fillRect(x - 0.5, 0, 1, g.h - AXIS)
    if (k >= a && k <= b) {
      disc(c, x, Y(read(N, t)), 5.5, DARK)
      disc(c, x, Y(read(N, t)), 4, INK)
    }
    const w1 = wide_(c, s),
      w = w1 + wide_(c, d, FONT) + 25,
      l = clamp(x + 9 + w > g.w ? x - 9 - w : x + 9, 0, g.w - w)
    rr(c, l, 0, w, 25, 6, '#fffaf0')
    text(c, s, l + 9, 17.5, '#12303a', BOLD)
    text(c, d, l + 16 + w1, 17.5, '#3f5a62')
  }

  // one person: four rows that share the same years
  const ROWS = (small) => (small ? [42, 36, 36, 36] : wide ? [66, 52, 52, 42] : [54, 44, 44, 40]),
    GAP = 7,
    tall = (small) => ROWS(small).reduce((a, b) => a + b + GAP, 0) + AXIS - 2
  function person(g, h, id, t, small) {
    const c = g.c,
      R = ROWS(small),
      tp = app.temp || TEMP,
      K0 = firstK(),
      // where a stretch of the same state may begin: the reading before the left edge, if there is one
      from = Math.max(0, K0 - 1)
    g.x0 = 0
    g.x1 = g.w - 2
    years(g)
    c.clearRect(0, 0, g.w, g.h)
    const end = R.reduce((a, b) => a + b + GAP, 0) - GAP + 3,
      nx = xOf(g, t)
    ground(g, end, t)
    edge(g, end, R[0] / 2 + 12)
    let y = 0
    const foot = (y) => {
      c.fillStyle = 'rgba(207,227,223,.55)'
      c.fillRect(0, y - 1, g.w, 1)
    }
    const area = (s, top, y0, y1, paint) => {
        const P = points(g, s, 0, s.length - 1, (v) => y1 - 1 - clamp(v / top, 0, 1) * (y1 - y0 - 3)),
          L = curve(P),
          F = new Path2D(L)
        // one reading is a dot: there is no line to draw yet
        if (P.length === 1) notes.push(() => dot(P[0][0], P[0][1]))
        if (P.length < 2) return
        F.lineTo(P.at(-1)[0], y1)
        F.lineTo(0, y1)
        F.closePath()
        past(g, t, y1, (so) => paint(L, F, so))
      },
      notes = [],
      // the first reading stands on the edge of the picture, so its dot steps in to be seen whole
      dot = (x, y) => {
        disc(c, Math.max(5, x), y, 4.6, DARK)
        disc(c, Math.max(5, x), y, 3, INK)
      },
      K = upto(h.c.length - 1),
      J = h.J,
      he = h.he,
      mood = h.m,
      C = h.c,
      firm = (i) => h.P.firms[J[i]]
    // the state in words, written on the stretch of years it lasted: inside the shape where that is tall enough, just over it where it is not
    const say_ = (s, y0, y1, word) => {
      const R_ = []
      for (let i = from; i <= K; i++) {
        const w = word(i),
          l = R_.at(-1)
        if (l && l.w === w) l.b = i + 1
        else R_.push({ w, a: i, b: i + 1 })
      }
      if (R_.length < 2) return
      const yv = (v) => y1 - 1 - (v / 100) * (y1 - y0 - 3)
      for (const z of R_) {
        const xa = xOf(g, weekAt(z.a)),
          xb = Math.min(xOf(g, weekAt(z.b)), xOf(g, clock.live)),
          sw = wide_(c, z.w),
          l = nx - 9 - sw,
          r_ = nx + 9,
          x0_ = xa + 6
        if (sw + 11 > xb - xa) continue
        const x = nx < x0_ - 5 || nx > x0_ + sw + 5 ? x0_ : r_ + sw < xb - 4 ? r_ : l > xa + 4 ? l : null
        if (x == null) continue
        let lo = 100,
          hi_ = 0
        for (let i = Math.max(z.a, stepOf(tOf(g, x))); i <= Math.min(K, stepOf(tOf(g, x + sw)) + 1); i++) {
          lo = Math.min(lo, s[i])
          hi_ = Math.max(hi_, s[i])
        }
        const inn = y1 - yv(lo) >= 19
        text(c, z.w, x, inn ? y1 - 6 : Math.max(y0 + 11, yv(hi_) - 5), inn && x < nx ? '#1f2a2c' : INK, BOLD)
      }
    }
    // saved: the most they ever had is written on it
    {
      const y1 = y + R[0],
        s = C.map((v) => Math.max(0, v))
      let hi = K0
      for (let i = K0; i <= K; i++) if (s[i] > s[hi]) hi = i
      const most = K < K0 ? 0 : s[hi],
        tall_ = Math.max(100, growing() ? niceTop(Math.max(most, clock.live > clock.first ? at(s, clock.live) : 0)) : most),
        top = 1 / height(g, tall_, growing() && g.top != null),
        y0 = y + 17
      area(s, top, y0, y1, (L, F, so) => shape(g, L, F, '#ffc05e', so, y0, y1))
      foot(y1)
      if (most >= 1) {
        const x = xOf(g, weekAt(hi)),
          n = money(s[hi]),
          hy = y1 - 1 - (s[hi] / top) * (y1 - y0 - 3)
        notes.push(() => {
          dot(x, hy)
          const [v, vx] = pin(c, [`most ${n}`, n], x, nx, g.w)
          text(c, v, vx, hy - 7, INK, BOLD)
        })
      }
      y = y1 + GAP
    }
    // A departure ends the colored trace. The job code, not the score, determines inability to work.
    {
      const y0 = y,
        y1 = y + R[1],
        health = Array.from({ length: K + 1 }, (_, i) => J[i] === GONE ? -1 : hp({ J, he }, i))
      area(he, 100, y0, y1, (L, F, so) => {
        for (const [state, color] of HEALTH_COLORS.entries()) {
          c.save()
          const cl = new Path2D()
          for (let i = 0; i <= K; i++)
            if (health[i] === state)
              cl.rect(xOf(g, weekAt(i)) - 0.3, y0 - 3, xOf(g, weekAt(i + 1)) - xOf(g, weekAt(i)) + 0.6, y1 - y0 + 4)
          c.clip(cl)
          shape(g, L, F, color, so, y0, y1)
          c.restore()
        }
      })
      foot(y1)
      notes.push(() => say_(he, y0, y1, (i) => ['too ill', 'poorly', 'well'][health[i]] ?? 'left'))
      y = y1 + GAP
    }
    // mood: cold blue when low, gold when high, the same colours as the weather outside
    {
      const y0 = y,
        y1 = y + R[2],
        G = c.createLinearGradient(0, 0, g.w, 0)
      for (let i = K0; i < K + 3; i += 3) {
        const j = Math.max(0, Math.min(i, K))
        G.addColorStop(clamp(xOf(g, weekAt(j)) / g.w, 0, 1), ramp(tp, mood[j] / 100))
      }
      area(mood, 100, y0, y1, (L, F, so) => shape(g, L, F, G, so, y0, y1))
      foot(y1)
      notes.push(() => say_(mood, y0, y1, (i) => moodWord(mood[i]).toLowerCase()))
      y = y1 + GAP
    }
    // work: every job as a block with the shop's name on it
    {
      const y1 = y + R[3],
        B = []
      for (let i = from; i <= K; i++) {
        const j = J[i],
          kind = j < NOT_WORKING ? 'w' + j : j === LOOKING ? 'l' : j === UNABLE ? 'ill' : 'gone',
          l = B.at(-1)
        if (l && l.kind === kind) l.b = i + 1
        else B.push({ kind, a: i, b: i + 1, i })
      }
      past(g, t, y1, (so) => {
        c.globalAlpha = so ? 1 : 0.34
        for (const z of B) {
          const xa = xOf(g, weekAt(z.a)) + 1,
            xb = Math.min(xOf(g, weekAt(z.b)), xOf(g, clock.live)) - 1,
            w = xb - xa
          if (w <= 0) continue
          if (z.kind === 'gone') continue
          if (z.kind === 'l') {
            c.fillStyle = 'rgba(207,227,223,.75)'
            c.fillRect(xa, y1 - 2, Math.max(1, w), 2)
          } else
            rr(
              c,
              xa,
              y,
              Math.max(1.5, w),
              y1 - y,
              5,
              z.kind === 'ill' ? SICK : (z.col = plate(shade(id, firm(z.i))))[0],
            )
        }
      })
      for (const z of B) {
        const xa = xOf(g, weekAt(z.a)),
          xb = Math.min(xOf(g, weekAt(z.b)), xOf(g, clock.live)),
          w = xb - xa - 12,
          f = z.kind[0] === 'w' ? firm(z.i) : null,
          S = f ? [f.n, brief(f)] : z.kind === 'l' ? ['no job'] : z.kind === 'ill' ? ['ill'] : [],
          put = (v) => {
            const sw = wide_(c, v),
              l = nx - 8 - sw,
              r = nx + 8,
              x = z.kind === 'l' ? (xa + xb - sw) / 2 : xa + 7
            return sw > w ? null : nx < x - 4 || nx > x + sw + 4 ? x : r + sw < xb - 5 ? r : l > xa + 5 ? l : null
          },
          s = S.find((v) => put(v) != null)
        if (!s) continue
        if (z.kind !== 'l' || nx < xa || nx > xb) {
          const x = put(s)
          text(c, s, x, y + R[3] / 2 + 5, z.kind === 'l' ? SOFT : x > nx ? INK : z.col ? z.col[1] : '#1f2a2c', BOLD)
        }
      }
    }
    moment(g, t, end)
    for (const f of notes) f()
  }
  const lum = (c) => {
      const m = c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g).map(Number),
        f = m.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return f[0] * 0.2126 + f[1] * 0.7152 + f[2] * 0.0722
    },
    plate = (c) => {
      if (lum(c) > 0.3) return [c, '#1f2a2c']
      for (let i = 1; lum(c) > 0.16 && i < 9; i++) c = mixh(c, '#1d2a30', 0.12)
      return [c, '#fffaf0']
    },
    brief = (f) =>
      f.b
        ? 'Co-op'
        : f.n
            .split(' ')
            .slice(0, /^(Mill|Old|Elm)$/.test(f.n.split(' ')[0]) ? 2 : 1)
            .join(' '),
    hue = (id, f) => {
      const b = app.brand ? app.brand(id, f) : three.Planet.brand(id, f)
      return f.b ? '#b9b2a4' : lum(b.awn) > 0.7 ? '#6cb2c6' : b.awn
    },
    bright = (c) => {
      for (let i = 0; lum(c) < 0.36 && i < 9; i++) c = mixh(c, '#ffffff', 0.1)
      return c
    },
    shade = (id, f) => (f ? mixh(hue(id, f), '#ffffff', 0.1) : '#cccccc')

  // Where every $100 went: how the same money was split in week 20, how the split moved, and how it is split now. This shop runs along the bottom.
  function flow(g, id, f, rivals, t) {
    const c = g.c,
      H = g.h - 22,
      x0 = 38,
      x1 = g.w - 16,
      kE = stepF(t),
      // week 20, or an earlier one while the town is younger than that
      k0 = kE < 2.2 ? 0 : Math.min(5, Math.floor(kE - 1.2)),
      xs = (k) => x0 + ((k - k0) / (kE - k0)) * (x1 - x0),
      who = [f, ...rivals],
      n = who.length + 1,
      A = who.map((z) => (k) => at(z.sh, weekAt(k))),
      rest = (k) => Math.max(0, 1 - A.reduce((q, z) => q + z(k), 0)),
      K = [k0]
    for (let k = k0 + 1; k < kE - 0.05; k++) K.push(k)
    K.push(kE)
    c.clearRect(0, 0, g.w, g.h)
    const S = [...A, rest],
      col = [...who.map((z) => mixh(hue(id, z), '#ffffff', 0.1)), '#55808a'],
      B = K.map((k) => {
        let q = 0
        return [0, ...S.map((z) => (q += z(k)))]
      }),
      Y = (v) => H - 1 - v * (H - 2),
      rows = []
    S.forEach((_, i) => {
      const lo = new Path2D(),
        P = K.map((k, j) => [xs(k), Y(B[j][i + 1])]),
        Q = K.map((k, j) => [xs(k), Y(B[j][i])]).reverse()
      P.forEach((p, j) => (j ? lo.lineTo(...p) : lo.moveTo(...p)))
      Q.forEach((p) => lo.lineTo(...p))
      lo.closePath()
      c.fillStyle = col[i]
      c.fill(lo)
    })
    // a thin gap between one shop and the next
    c.strokeStyle = DARK
    c.lineWidth = 2
    c.lineJoin = 'round'
    for (let i = 1; i < n; i++) {
      c.beginPath()
      K.forEach((k, j) => {
        const p = [xs(k), Y(B[j][i])]
        j ? c.lineTo(...p) : c.moveTo(...p)
      })
      c.stroke()
    }
    let free = H + 9
    S.forEach((z, i) => {
      const m = Y((B[0][i] + B[0][i + 1]) / 2),
        h = (B[0][i + 1] - B[0][i]) * H
      if (h < 13 || m + 5 > free - 12) return
      free = m + 5
      text(c, money_(z(k0)), x0 - 7, m + 5, INK, i ? FONT : BOLD, 'right')
    })
    // each band at the right-hand end leads to its name
    S.forEach((z, i) => {
      const v = z(kE),
        m = Y((B.at(-1)[i] + B.at(-1)[i + 1]) / 2),
        y = H - ((i + 0.5) * H) / n
      rows.push(v)
      c.globalAlpha = v > 0 ? 1 : 0
      c.strokeStyle = bright(col[i])
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(x1 + 1, m)
      c.bezierCurveTo(x1 + 8, m, x1 + 6, y, g.w, y)
      c.stroke()
      c.globalAlpha = 1
    })
    const q = yearWeek(weekAt(k0))
    text(c, `Year ${q.y}, week ${q.w}`, x0 - 7 - wide_(c, '$88', FONT), H + 17, SOFT)
    return rows
  }

  // finger, mouse and arrow keys all move the same moment. A finger moving up or down scrolls the card instead
  function hands(cv_, g, label) {
    cv_.style.touchAction = 'pan-y'
    let hold = null
    cv_.tabIndex = 0
    for (const [k, v] of [
      ['role', 'slider'],
      ['aria-label', label],
      ['aria-valuemin', Math.floor(Math.min(clock.first, clock.live))],
      ['aria-valuemax', Math.floor(clock.live)],
    ])
      cv_.setAttribute(k, v)
    const go_ = (e) => clock.set(tOf(g, e.clientX - cv_.getBoundingClientRect().left), true),
      again = () => upd?.()
    cv_.onpointerdown = (e) => {
      cv_.setPointerCapture(e.pointerId)
      g.peek = null
      hold = { x: e.clientX, on: e.pointerType === 'mouse' }
      if (hold.on) go_(e)
    }
    cv_.onpointerup = (e) => {
      if (hold && !hold.on) go_(e)
      hold = null
    }
    cv_.onpointercancel = () => (hold = null)
    cv_.onpointermove = (e) => {
      if (hold) {
        if ((hold.on ||= Math.abs(e.clientX - hold.x) > 5)) go_(e)
      } else if (e.pointerType === 'mouse' && g.canPeek) {
        g.peek = e.clientX - cv_.getBoundingClientRect().left
        again()
      }
    }
    cv_.onpointerleave = () => {
      if (g.peek != null) {
        g.peek = null
        again()
      }
    }
    cv_.onkeydown = (e) => {
      const d = { ArrowLeft: -4, ArrowRight: 4, ArrowDown: -1, ArrowUp: 1, PageDown: -52, PageUp: 52, Home: -Infinity, End: Infinity }[e.key]
      if (d) {
        e.preventDefault()
        clock.set(clock.t + d, true)
      }
    }
  }
  const spoken = (cv_, t, s) => {
    const w = Math.floor(t),
      reading = w + '|' + Math.floor(clock.live) + '|' + s
    if (cv_.w_ === reading) return
    cv_.w_ = reading
    cv_.setAttribute('aria-valuemax', Math.floor(clock.live))
    cv_.setAttribute('aria-valuenow', w)
    cv_.setAttribute('aria-valuetext', `${when(t)}. ${s}`)
  }
  const money_ = (v) => (v >= 0.005 || v === 0 ? '$' + Math.round(v * 100) : '<$1')
  return {
    line,
    person,
    flow,
    busy,
    top: top_,
    tall,
    ROWS,
    GAP,
    hands,
    spoken,
    dollars: money_,
    plate,
    brief,
    hue,
    bright,
  }
}
