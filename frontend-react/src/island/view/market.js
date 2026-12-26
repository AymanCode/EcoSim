// The market of one bank: a stall for every open shop that has no land of its own.
//
// The food market stands along the river, the services market along the south shore: on both banks that is the side
// in front of the big shops, so their halls never hide it. The stalls stand in rows, filled from the middle outwards.
// The market takes a straight strip off its bank, so what is left for the shops with land is still one convex patch.
// Where things stand is a plain function of the week, never of the time that has passed on screen: scrubbing back
// and forth always shows the same town.
//
// Places are in map units like the rest of the land. `f` is a reading with a part in it: 12.4 is on the way from
// reading 12 to reading 13.
import { Geo } from '../land/geo.js'

const U = 0.2
const YAW = Math.atan(Geo.SLOPE) // the rows run along the river
const ALONG = [Math.cos(YAW), -Math.sin(YAW)]
const ACROSS = [Math.sin(YAW), Math.cos(YAW)]
const HOLD = 3 // readings an emptied row stays open before the shops get the ground back

// One stall, as parts of the size of a small house.
const WIDE = 0.8
const DEEP = 0.62
const PITCH = 1.06
const AISLE = 1.1
const LANE = 1.25 // half the width of the gap where a street runs into the market

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
const lerp = (a, b, u) => a + (b - a) * u
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

export const isOpen = (firm, k) => {
  const i = k - firm.from_
  return i >= 0 && i < firm.z.length && firm.z[i] !== 'x'
}
const hasLand = (sites, firm, k) => (sites?.[firm.id]?.a?.[k] || 0) > 0

// How far a spot is from the river, as the ground picture counts it: negative on the north bank.
const lineOf = (x, y) => y + Geo.SLOPE * x + 1.5

// The ground picture needs to know where the market is. This goes in front of main() of the land's PLAN, and uMk is
// [...north.paint(f), ...south.paint(f)], 16 numbers. marketLine: how far inside the shops' land a spot is, seen from
// the market. marketPave: 0 to 1, how paved it is.
export const MARKET_GLSL = `uniform vec4 uMk[4];
float marketLine(float ln){return (ln<0.?uMk[0].x:uMk[2].x)-ln;}
float marketPave(vec2 p,float ln,float g){vec4 m=ln<0.?uMk[0]:uMk[2];float b=ln<0.?uMk[1].x:uMk[3].x;
 return m.w*smoothstep(b+.5,b+.2,ln-g*.4)*smoothstep(m.x-.05,m.x+.25,ln)*smoothstep(m.y-.5,m.y+.3,p.x+g*.5)*smoothstep(m.z+.5,m.z-.3,p.x-g*.5);}
`

/**
 * @param bank    'Food' (north) or 'Services' (south)
 * @param style   the island's outline, a key of Geo.FORM
 * @param house   how wide a small house is, in map units (I.hs / U)
 * @param height  (x, y) => height of the ground
 * @param marks   [{ x, y, r }] things that stand for good and need room
 */
export function createMarket({ bank, style, house, height = () => 0.5, marks = [] }) {
  const north = bank === 'Food'
  const m = clamp(house * 0.82, 0.7, 1.7)
  const patch = Geo.banks(style)[bank]
  const end = north ? -Geo.NORTH : Math.max(...patch.map(([x, y]) => lineOf(x, y))) // where the bank stops without a market
  const { base, middle } = north ? { base: end, middle: 5 } : shore()
  // streets that run into the market. Without one there is just the way in at the gate
  const lanes = north ? Geo.LANES : [middle]
  const gate = (() => {
    const x = lanes.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a))
    const y = base - 0.1 * m - 1.5 - Geo.SLOPE * x
    return { x, y, h: Math.max(0, height(x - 1, y), height(x, y), height(x + 1, y)) }
  })()
  const spots = layout()
  const readings = [] // { key, at: Map(firm id -> spot), need, depth, from, to }
  const known = new Map() // the last spot each shop had
  const names = new Map() // how visible each name is right now
  let firmBy = new Map()

  // ---- where stalls can stand

  // How far the middle of a row is from the edge of the bank. Rows come in pairs, back to back, with an aisle between
  // one pair and the next.
  function rowAt(r) {
    const first = 0.36 + (r >> 1) * (2 * DEEP + 0.08 + AISLE)
    return (first + (r % 2) * (DEEP + 0.08)) * m
  }
  function depthFor(rows) {
    return rows ? rowAt(rows - 1) + (DEEP / 2 + (rows % 2 ? 0.3 : 0.85)) * m : 0
  }

  // The front row of the south bank: as near the sea as a good long row still fits on dry, level ground.
  function shore() {
    for (let line = end; line > Geo.GREEN + 8; line -= 0.4) {
      const dry = []
      for (let x = -40; x <= 40; x += 0.5) if (clearOf(x, line - 0.36 * m - 1.5 - Geo.SLOPE * x)) dry.push(x)
      if (dry.length * 0.5 >= 30) return { base: line, middle: dry[dry.length >> 1] }
    }
    return { base: Geo.GREEN + 8, middle: 0 }
  }

  function clearOf(x, y) {
    if (Math.hypot(x, y) > Geo.outR(style, Math.atan2(y, x)) * 0.925 - m * 0.5) return false
    if (marks.some(o => Math.hypot(o.x - x, o.y - y) < o.r + m * 0.7)) return false
    if (height(x, y) < 0.1) return false
    const lean = Math.max(
      Math.abs(height(x + m / 2, y) - height(x - m / 2, y)),
      Math.abs(height(x, y + m / 2) - height(x, y - m / 2)),
    )
    return lean < 0.45
  }

  function layout() {
    const list = []
    const room = LANE + (WIDE / 2) * m
    for (let row = 0; row < 8; row++) {
      const line = base - rowAt(row)
      const wait = [0, 20, 44, 60][row >> 1] + (row % 2 ? 0.4 : 0)
      for (const way of [-1, 1]) {
        let run = 0
        let x = middle + (way > 0 ? 0 : -PITCH * m)
        while (Math.abs(x - middle) < 50) {
          const lane = lanes.find(v => Math.abs(v - x) < room)
          if (lane != null) {
            x = lane + way * (room + 0.02)
            run = 0
          } else if (run === 9) {
            // a way through every nine stalls
            x += way * m
            run = 0
          } else {
            const y = line - 1.5 - Geo.SLOPE * x
            if (clearOf(x, y)) list.push({ x, y, row, yaw: YAW + (row % 2 ? Math.PI : 0), cost: Math.abs(x - middle) + wait })
            x += way * PITCH * m
            run++
          }
        }
      }
    }
    list.sort((a, b) => a.cost - b.cost)
    for (const s of list) Object.assign(s, level(s))
    return list
  }

  // A stall stands on the highest ground under it, on a plank floor that hides the slope below.
  function level(s) {
    let h = 0
    let low = Infinity
    for (const a of [-WIDE / 2, 0, WIDE / 2]) for (const b of [-DEEP / 2, 0, DEEP / 2]) {
      const v = height(s.x + (ALONG[0] * a + ACROSS[0] * b) * m, s.y + (ALONG[1] * a + ACROSS[1] * b) * m)
      h = Math.max(h, v)
      low = Math.min(low, v)
    }
    return { h, drop: (h - low) / (m * U) + 0.06 }
  }

  // ---- who stands where

  // Fills in every reading up to and including k. A shop keeps its spot for as long as it has no land. A spot that
  // came free is left empty for one reading, so one stall never grows out of another. Readings that are already
  // filled in are only settled again when the shops without land in them have changed.
  function place(k, firms, sites) {
    if (firmBy.size !== firms.length) firmBy = new Map(firms.map(f => [f.id, f]))
    const mine = firms.filter(f => f.k === bank)
    for (let j = 0; j <= k; j++) {
      const ids = mine.filter(f => isOpen(f, j) && !hasLand(sites, f, j)).map(f => f.id)
      const key = ids.join()
      if (readings[j]?.key === key) continue
      readings.length = Math.min(readings.length, j)
      readings[j] = settle(j, ids, key)
    }
    return readings[k].at
  }

  function settle(j, ids, key) {
    const before = readings[j - 1]?.at || new Map()
    const at = new Map()
    const taken = new Set(before.values())
    for (const id of ids) if (before.has(id)) at.set(id, before.get(id))
    // someone who stood here earlier gets the old spot back when it is free, everyone else the best free one
    const fresh = ids.filter(id => {
      if (at.has(id)) return false
      const old = known.get(id)
      if (old == null || taken.has(old)) return true
      taken.add(old)
      at.set(id, old)
      return false
    })
    let next = 0
    for (const id of fresh) {
      while (taken.has(next)) next++
      if (next >= spots.length) break
      taken.add(next)
      at.set(id, next)
    }
    const need = { rows: 0, from: Infinity, to: -Infinity }
    for (const [id, i] of at) {
      known.set(id, i)
      need.rows = Math.max(need.rows, spots[i].row + 1)
      need.from = Math.min(need.from, spots[i].x)
      need.to = Math.max(need.to, spots[i].x)
    }
    // the ground grows at once, and shrinks only when it has been too big for a while
    const held = [need]
    for (let b = 1; b < HOLD && readings[j - b]; b++) held.push(readings[j - b].need)
    const depth = depthFor(Math.max(...held.map(p => p.rows)))
    const reach = PITCH * m * 0.9
    return {
      key, at, need, depth,
      line: depth ? base - depth : end,
      from: depth ? Math.min(gate.x - LANE - 0.4, ...held.map(p => p.from - reach)) : gate.x,
      to: depth ? Math.max(gate.x + LANE + 0.4, ...held.map(p => p.to + reach)) : gate.x,
    }
  }

  // ---- the week on screen

  function between(f) {
    const last = readings.length - 1
    if (last < 0) return null
    const k = clamp(Math.floor(f), 0, last)
    return [readings[k], readings[Math.min(last, k + 1)], clamp(f - k, 0, 1)]
  }
  // 0 to 1: how much of a stall is up. One that goes is mostly gone before one that comes is halfway.
  const going = u => 1 - smooth(0, 0.6, u)
  const coming = u => smooth(0.4, 1, u)
  function stallSize(id, f) {
    const w = between(f)
    if (!w) return 0
    const a = w[0].at.has(id)
    const b = w[1].at.has(id)
    return a && b ? 1 : a ? going(w[2]) : b ? coming(w[2]) : 0
  }
  // How big to draw the shop on its land: 1 unless it has, had or is about to have a stall.
  const landSize = (id, f) => 1 - stallSize(id, f)

  function stalls(f) {
    const w = between(f)
    if (!w) return []
    const [a, b, u] = w
    const out = []
    const add = (id, i, size) => size > 0.004 && out.push({ ...spots[i], id, firm: firmBy.get(id), spot: i, size })
    for (const [id, i] of a.at) add(id, i, b.at.has(id) ? 1 : going(u))
    for (const [id, i] of b.at) if (!a.at.has(id)) add(id, i, coming(u))
    return out
  }

  // Ground is ready before a stall needs it, and stays until the last one has gone.
  function ground(f) {
    const w = between(f)
    if (!w) return { depth: 0, line: end, from: gate.x, to: gate.x, on: 0 }
    const [a, b, u] = w
    const ease = (x, y, grows) => lerp(x, y, grows ? smooth(0, 0.4, u) : smooth(0.6, 1, u))
    return {
      depth: ease(a.depth, b.depth, b.depth > a.depth),
      line: ease(a.line, b.line, b.line < a.line),
      from: ease(a.from, b.from, b.from < a.from),
      to: ease(a.to, b.to, b.to > a.to),
      on: ease(a.depth ? 1 : 0, b.depth ? 1 : 0, b.depth > a.depth),
    }
  }
  // What is left of the bank for the shops with land.
  function trim(patch, f) {
    const { line } = ground(f)
    return line >= end ? patch : Geo.cut(patch, Geo.SLOPE, 1, line - 1.5)
  }
  // The same, as the numbers MARKET_GLSL reads.
  function paint(f) {
    const { line, from, to, on } = ground(f)
    // without a market nothing is held back, not even the rounding at the very edge
    return [line >= end ? end + 9 * !north : line, from, to, on, base, 0, 0, 0]
  }
  // Nothing in the picture changes while this stays the same.
  function key(f) {
    const w = between(f)
    if (!w) return ''
    const [a, b, u] = w
    const still = a.key === b.key && a.depth === b.depth && a.from === b.from && a.to === b.to
    return `${readings.indexOf(a)}|${still ? 0 : Math.round(u * 120)}`
  }

  // ---- drawing

  function frame(x, y, h, yaw, k) {
    const c = Math.cos(yaw) * k
    const s = Math.sin(yaw) * k
    return { o: [x * U, h, y * U], x: [c, 0, -s], y: [0, k, 0], z: [s, 0, c] }
  }

  /**
   * Puts every stall into a bag of shapes.
   * brand(firm) => { wall, awn, ink }, crop(firm) => what it sells, weak(firm) => in trouble,
   * keep(firm) => 1 keeps its colour under a lens, lift(firm) => how far a pressed stall hops up
   */
  function draw(Q, f, { brand, crop = () => '', weak = () => false, keep = () => 0, lift = () => 0, far = false, snow = 0 }) {
    for (const s of stalls(f)) {
      const F = frame(s.x, s.y, s.h + lift(s.firm), s.yaw, m * U * s.size)
      drawStall(Q, F, s.firm.id, { drop: s.drop, look: brand(s.firm), crop: crop(s.firm), bad: weak(s.firm), keep: keep(s.firm), far, snow })
    }
    const { on } = ground(f)
    if (on > 0.02) drawGate(Q, frame(gate.x, gate.y, gate.h, YAW, U * on), { north, half: LANE * 0.88, top: 1.3 + 0.35 * m, far, snow })
  }

  // ---- for the people

  function beside(s, along, out) {
    const c = Math.cos(s.yaw)
    const n = Math.sin(s.yaw)
    return [s.x + (c * along + n * out) * m, s.y + (c * out - n * along) * m]
  }
  // Same shape as Solid.box. The counter and the back of a stall: whoever works there stands between them.
  function solids(f) {
    const out = []
    const box = ([x, y], w, d, k, o) => out.push({ x, y, w, d, c: ALONG[0], s: -ALONG[1], k, o })
    for (const s of stalls(f)) {
      if (s.size < 0.3) continue
      const z = s.size * m
      box(beside(s, 0, 0.19), (WIDE / 2) * z, 0.11 * z, 'stall', s.id)
      box(beside(s, 0, -DEEP / 2 + 0.03), (WIDE / 2) * z, 0.03 * z, 'stall', s.id)
    }
    if (ground(f).on > 0.3) {
      for (const e of [-1, 1]) box([gate.x + ALONG[0] * e * LANE * 0.88, gate.y + ALONG[1] * e * LANE * 0.88], 0.09, 0.09, 'market gate', -1)
    }
    return out
  }
  // buy: in front of the counter. way: the walk from there round the side to behind it. work: where two people can
  // stand and serve. faces: which way they look.
  function doors(f) {
    const front = DEEP / 2 + 0.2
    return stalls(f).filter(s => s.size > 0.5).map(s => {
      const e = (s.x > gate.x) === Math.cos(s.yaw) > 0 ? 1 : -1 // round the side that is away from the gate
      return {
        id: s.id,
        firm: s.firm,
        buy: beside(s, 0, front),
        way: [beside(s, 0, front), beside(s, (e * PITCH) / 2, front), beside(s, (e * PITCH) / 2, -0.09), beside(s, e * 0.18, -0.09)],
        work: [beside(s, e * 0.18, -0.09), beside(s, e * -0.18, -0.09)],
        faces: [Math.sin(s.yaw), Math.cos(s.yaw)],
      }
    })
  }

  // ---- for the finger and the eye

  // The shop under a tap, or null. A stall is small on a phone, so the nearest one within a finger's width counts.
  function pick(x, y, { cam, f, finger = 20 }) {
    let best = null
    let gap = finger
    let front = Infinity
    for (const s of stalls(f)) {
      if (s.size < 0.4) continue
      const heart = [s.x * U, s.h + 0.42 * m * U * s.size, s.y * U]
      const [px, py, deep] = cam.px(heart)
      if (!(deep > 0)) continue
      const one = cam.scale(heart) * U * m
      const d = Math.hypot(Math.max(0, Math.abs(px - x) - one * 0.42), Math.max(0, Math.abs(py - y) - one * 0.4))
      // of two that are really under the finger, the one in front counts
      if (d < gap || (d === gap && deep < front)) {
        gap = d
        front = deep
        best = s
      }
    }
    return best && best.firm
  }

  /**
   * What to write over the market: one name from far away, the shops' own names close up. The two cross over as the
   * camera comes in. wide(text) => how many pixels a name takes, box => [x0, y0, x1, y1] free for names.
   * Each entry: { text, sub, x, y, a, firm }. Call once per picture, dt in seconds.
   */
  function label({ cam, f, box, dt = 1, wide = t => t.length * 8.5 + 20, tall = 28 }) {
    const list = stalls(f)
    const out = []
    const near = smooth(24, 38, cam.scale([gate.x * U, gate.h, gate.y * U]) * U * m)
    const open = list.filter(s => s.size > 0.5).length
    if (near < 1 && open) {
      const [x, y] = cam.px([gate.x * U, gate.h + (2.1 + 0.35 * m) * U, gate.y * U])
      if (x > box[0] - 20 && x < box[2] + 20 && y > box[1] && y < box[3]) {
        out.push({ text: north ? 'Food market' : 'Services market', sub: `${open} ${open === 1 ? 'stall' : 'stalls'}`, x, y: y - 14, a: (1 - near) * ground(f).on, firm: null })
      }
    }
    const up = new Set()
    if (near > 0) {
      const seen = []
      for (const s of list) {
        const [x, y, deep] = cam.px([s.x * U, s.h + 0.98 * m * U * s.size, s.y * U])
        if (deep > 0 && x > box[0] && x < box[2] && y > box[1] + 10 && y < box[3]) seen.push({ s, x, y: y - 12 })
      }
      // names that are already up go first, so moving the camera a little does not shuffle them
      seen.sort((a, b) => names.has(b.s.id) - names.has(a.s.id) || a.s.spot - b.s.spot)
      const used = []
      for (const { s, x, y } of seen) {
        const w = wide(s.firm.n)
        const free = !used.some(o => Math.abs(o.x - x) < (o.w + w) / 2 + 6 && Math.abs(o.y - y) < tall + 4)
        if (free) used.push({ x, y, w })
        const a = clamp((names.get(s.id) || 0) + (free ? dt : -dt) * 6, 0, 1)
        if (a <= 0) continue
        up.add(s.id)
        names.set(s.id, a)
        out.push({ text: s.firm.n, sub: '', x, y, a: a * near * s.size, firm: s.firm })
      }
    }
    for (const id of names.keys()) if (!up.has(id)) names.delete(id)
    return out
  }

  // where the camera should look when somebody opens this shop
  const at = (id, f) => stalls(f).find(s => s.id === id) || null

  return { bank, spots, size: m, gate, place, stalls, stallSize, landSize, ground, trim, paint, key, draw, solids, doors, pick, label, at }
}

// ---- the way in from the street: two posts, a beam and a row of small flags in the colours of the bank
function drawGate(Q, F, { north, half, top, far, snow }) {
  const white = snow > 0.45 ? '#eef4fb' : null
  const beam = north ? '#c9503f' : '#3f7f86'
  const edge = north ? '#f3c65a' : '#fff6e4'
  const flags = north ? ['#f3c65a', '#fff6e4', '#c9503f'] : ['#fff6e4', '#f0a04a', '#3f7f86']
  const put = (k, ...a) => Q.put(k, F, ...a)
  for (const e of [-1, 1]) {
    put('box', e * half, -0.4, 0, 0.17, top + 0.4, 0.17, '#fff1d8')
    put('hip', e * half, top + 0.38, 0, 0.3, 0.26, 0.3, white || edge)
  }
  put('box', 0, top, 0, 2 * half + 0.34, 0.34, 0.12, beam)
  put('box', 0, top - 0.05, 0, 2 * half + 0.4, 0.06, 0.18, edge)
  put('box', 0, top + 0.32, 0, 2 * half + 0.4, 0.06, 0.18, white || edge)
  if (far) return
  for (let i = 0; i < 9; i++) {
    const u = (i + 0.5) / 9
    put('hip', (u * 2 - 1) * half * 0.94, top - 0.06 - 0.16 * Math.sin(u * Math.PI), 0, 0.17, 0.2, 0.05, flags[i % 3], 0, { rz: Math.PI })
  }
}

// ---- one stall: a counter, a roof on posts and what it sells. 1 unit is one stall size, the front looks towards +z.
const CREAM = '#fff6e4'
const WOOD = '#a87f55'
const GOODS = {
  wheat: ['#d9a24f', '#c98a3a', '#e8c07a'],
  beds: ['#6fa04a', '#b8543f', '#e0923a'],
  vines: ['#8d3f56', '#c9b45a', '#c9654c'],
  orchard: ['#e2603f', '#f4b04a', '#7fa84a'],
  flowers: ['#e98a5a', '#f2c14a', '#f7ecd8'],
  glass: ['#5f9450', '#c94f5a', '#8fb84e'],
  sheets: ['#ffffff', '#dbe8f4', '#f6dbe0'],
  cars: ['#33313a', '#d9553f', '#e6c04a'],
  timber: ['#b98a56', '#cda06a', '#8d6343'],
  crates: ['#cda06a', '#b98a56', '#e6c58c'],
  garden: ['#ff8fae', '#ffd45e', '#c98be0'],
  paper: ['#f7f3ea', '#5b7fa6', '#e6dfd0'],
}
const ROUND = ['wheat', 'beds', 'orchard', 'flowers', 'glass', 'garden']

function drawStall(Q, F, id, { drop, look, crop, bad, keep, far, snow }) {
  const o = { keep }
  const put = (k, ...a) => Q.put(k, F, ...a)
  const white = snow > 0.45
  const goods = GOODS[crop] || GOODS.beds
  const form = (id * 7 + (id >> 3)) % 3
  const roof = white ? '#eef4fb' : look.awn
  const pale = white ? '#dfe9f4' : CREAM

  put('box', 0, -drop, 0, WIDE + 0.06, drop + 0.03, DEEP + 0.04, '#a08a6c', 0, o)
  put('box', 0, 0.03, 0.19, WIDE, 0.25, 0.2, look.wall, 0, o)
  if (far) {
    put('box', 0, 0.28, 0.19, WIDE * 0.86, 0.07, 0.18, goods[0], 0, o)
    put('box', 0, 0.03, -DEEP / 2 + 0.03, WIDE, 0.5, 0.05, WOOD, 0, o)
    if (form === 1) put('roof', 0, 0.56, 0, DEEP + 0.16, 0.3, WIDE + 0.12, roof, Math.PI / 2, o)
    else if (form === 2) put('hip', 0, 0.56, 0, WIDE + 0.16, 0.38, DEEP + 0.2, roof, 0, o)
    else put('box', 0, 0.62, 0.02, WIDE + 0.1, 0.05, DEEP + 0.18, roof, 0, { keep, rx: 0.3 })
    return
  }
  put('box', 0, 0.28, 0.19, WIDE + 0.05, 0.03, 0.25, '#efe1c8', 0, o)
  put('box', 0, 0.03, -DEEP / 2 + 0.03, WIDE, 0.34, 0.05, WOOD, 0, o)
  for (const x of [-1, 1]) for (const z of [-0.28, 0.28]) {
    put('box', x * (WIDE / 2 - 0.02), 0.03, z, 0.035, form ? 0.56 : z < 0 ? 0.72 : 0.54, 0.035, '#7a5b42', 0, o)
  }

  // A stall in trouble has its roof half drawn in and little on the counter.
  const open = bad ? 0.62 : 1
  if (form === 1) {
    const w = (WIDE + 0.1) / 4
    for (let i = 0; i < 4; i++) for (const e of [-1, 1]) {
      put('box', (i - 1.5) * w, 0.67, e * 0.17, w + 0.002, 0.025, 0.41 * open, i % 2 ? pale : roof, 0, { keep, rx: e * 0.55 })
    }
  } else if (form === 2) {
    put('box', 0, 0.55, 0, WIDE + 0.12, 0.07, (DEEP + 0.16) * open, pale, 0, o)
    put('hip', 0, 0.61, 0, WIDE + 0.16, 0.36, (DEEP + 0.2) * open, roof, 0, o)
    put('ball', 0, 0.97, 0, 0.07, 0.07, 0.07, look.ink, 0, o)
  } else {
    const w = (WIDE + 0.1) / 5
    for (let i = 0; i < 5; i++) {
      const c = i % 2 ? pale : roof
      put('box', (i - 2) * w, 0.645, 0.04, w + 0.002, 0.025, (DEEP + 0.24) * open, c, 0, { keep, rx: 0.3 })
      if (!bad) put('box', (i - 2) * w, 0.43, 0.45, w + 0.002, 0.09, 0.02, c, 0, o)
    }
  }

  // what it sells, in the same colours its big neighbours use indoors
  const n = bad ? 2 : 5
  for (let i = 0; i < n; i++) {
    const x = (i - 2) * 0.145
    const c = goods[(i + id) % 3]
    if (crop === 'vines') put('cyl', x, 0.31, 0.17 + (i % 2) * 0.05, 0.06, 0.16, 0.06, c, 0, o)
    else if (ROUND.includes(crop)) {
      put('ball', x, 0.35, 0.15, 0.14, 0.12, 0.13, c, 0, o)
      if (i < n - 1) put('ball', x + 0.07, 0.34, 0.25, 0.12, 0.1, 0.11, goods[(i + id + 1) % 3], 0, o)
    } else put('box', x, 0.31, 0.19, 0.12, 0.06 + ((i * 3 + id) % 3) * 0.045, 0.17, c, (i % 2) * 0.12, o)
  }
}
