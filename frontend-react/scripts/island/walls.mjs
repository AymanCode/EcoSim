// Does anybody pass through anything that is drawn? Tests every visible person, frame after frame, against the very
// shapes the painter is given, and counts people who are gone in the middle of a walk.
import { open, settle } from './page.mjs'
import { LIMITS } from './limits.mjs'

async function probe([town, seconds]) {
  const { isl, Land, Geo, Crowd, City, GX, Solid, clock, camp } = window.__chk
  const I = isl[town]
  const U = Land.U
  const CELL = 0.5
  const out = {}
  const note = (what, who, eg, weight = 1) => {
    const o = (out[what] ||= { n: 0, who: new Set(), eg })
    o.n += weight
    o.who.add(who)
  }
  const hex = (...c) => '#' + c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')

  // ---- the painted ground says whose land a spot is, so things in a yard only count where they are really drawn
  const gl = GX.gl
  const fb = gl.createFramebuffer()
  const map = new Uint8Array(1024 * 1024 * 4)
  let mapAt = -99
  const readMap = () => {
    const old = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, I.plan.b, 0)
    gl.readBuffer(gl.COLOR_ATTACHMENT0)
    gl.readPixels(0, 0, 1024, 1024, gl.RGBA, gl.UNSIGNED_BYTE, map)
    gl.bindFramebuffer(gl.FRAMEBUFFER, old)
  }
  const ease = (a, b, v) => {
    const u = Math.max(0, Math.min(1, (v - a) / (b - a)))
    return u * u * (3 - 2 * u)
  }
  const drawn = (s) => {
    const px = (v) => Math.max(0, Math.min(1023, Math.floor((v / 24 + 0.5) * 1024)))
    const q = (px(s.root[1]) * 1024 + px(s.root[0])) * 4
    return map[q] - 1 === s.owner && ease(0.21, 0.31, map[q + 1] / 255) * (1 - ease(0, 0.08, map[q + 2] / 255)) > 0.5
  }

  // ---- the shapes, sorted into small squares
  const layers = {
    shops: () => I.farm,
    still: () => I.still,
    blocks: () => I.blocks,
    roofs: () => I.tops_,
    crops: () => (I.field?.done ? I.field.bag : null),
    moving: () => I.live,
  }
  const index = {}
  const stamps = {}
  const load = (name) => {
    const bag = layers[name]()
    const G = new Map()
    for (const kind in bag?.m || {}) {
      const { a, n } = bag.m[kind]
      const N = bag.N
      for (let i = 0; i < n; i++) {
        const q = i * N
        const M = Array.from(a.subarray(q, q + 12))
        const det =
          M[0] * (M[5] * M[10] - M[6] * M[9]) - M[1] * (M[4] * M[10] - M[6] * M[8]) + M[2] * (M[4] * M[9] - M[5] * M[8])
        if (Math.abs(det) < 1e-9) continue
        const rx = Math.abs(M[0]) + Math.abs(M[1]) + Math.abs(M[2])
        const rz = Math.abs(M[8]) + Math.abs(M[9]) + Math.abs(M[10])
        if (Math.max(rx, rz) < 0.012) continue
        const yard = N === 24
        const s = {
          M, d: 1 / det, kind, name,
          color: hex(a[q + 12], a[q + 13], a[q + 14]),
          owner: yard ? a[q + 23] : -1,
          root: yard ? [a[q + 20], a[q + 22]] : null,
        }
        for (let u = Math.floor((M[3] - rx) / CELL); u <= Math.floor((M[3] + rx) / CELL); u++)
          for (let v = Math.floor((M[11] - rz) / CELL); v <= Math.floor((M[11] + rz) / CELL); v++) {
            const key = u * 4096 + v
            if (!G.has(key)) G.set(key, [])
            G.get(key).push(s)
          }
      }
    }
    index[name] = G
  }
  const inside = ({ M, d, kind }, x, y, z) => {
    const a = x - M[3]
    const b = y - M[7]
    const c = z - M[11]
    const u = d * ((M[5] * M[10] - M[6] * M[9]) * a + (M[2] * M[9] - M[1] * M[10]) * b + (M[1] * M[6] - M[2] * M[5]) * c)
    const v = d * ((M[6] * M[8] - M[4] * M[10]) * a + (M[0] * M[10] - M[2] * M[8]) * b + (M[2] * M[4] - M[0] * M[6]) * c)
    const w = d * ((M[4] * M[9] - M[5] * M[8]) * a + (M[1] * M[8] - M[0] * M[9]) * b + (M[0] * M[5] - M[1] * M[4]) * c)
    if (/ball|ico|orb|puff|rock/.test(kind)) return u * u + v * v + w * w < 0.23
    if (kind === 'dome') return v > 0 && u * u + w * w + v * v * 0.25 < 0.25
    if (!(v > 0 && v < 1)) return false
    if (kind === 'box') return Math.abs(u) < 0.5 && Math.abs(w) < 0.5
    if (kind === 'roof') return Math.abs(w) < 0.5 && Math.abs(u) < 0.5 * (1 - v)
    if (kind === 'hip') return Math.max(Math.abs(u), Math.abs(w)) < 0.5 * (1 - v)
    if (kind === 'saw') return Math.abs(w) < 0.5 && Math.abs(u) < 0.5 && v < u + 0.5
    if (kind === 'cyl' || kind === 'taper') return u * u + w * w < 0.25
    if (kind === 'cone') return Math.hypot(u, w) < 0.5 * (1 - v)
    return false
  }

  // ---- what that shape belongs to, in words
  const label = (s, { x, y }) => {
    const u = I.hs / U
    if (s.name === 'crops') return 'yard thing: ' + (I.shops[s.owner] ? Land.CROP(I.shops[s.owner].f) : '?')
    if (s.name === 'moving') return 'something moving ' + s.color
    if (I.homes.some((h) => Math.abs(h.x - x) < u * 0.62 * (h.wd || 1) && Math.abs(h.y - y) < u * 0.62)) return 'home'
    for (const z of I.shops) {
      if (z.shut > 0.3 && Math.hypot(z.bx - x, z.by - y) < 1.6 * u) return 'closed shop'
      const sheds = z.deps
      z.deps = null
      const a = Land.under(z, x, y, 0.12 * u)
      z.deps = sheds
      if (a) return I.cutS === z ? 'opened shop' : 'shop'
      if (sheds && City.inYard(z, x, y, 0.1)) return 'shed'
      if ((z.silos || []).some((v) => Math.hypot(v[0] - x, v[1] - y) < 1)) return 'silo'
    }
    if (s.name === 'shops' && (I.rails || []).some((r) => Math.hypot(r[0] - x, r[1] - y) < r[4] * 0.6)) return 'fence'
    if ((I.trees || Land.lands[I.st].trees).some((z) => Math.hypot(z.x - x, z.y - y) < 1.9 * z.s)) return 'tree'
    for (const j in I.slots.tent || [])
      if (I.slots.tent[j] != null) {
        const c = camp(I, +j)
        if (Math.hypot(c[0] - x, c[1] - y) < (I.p / U) * 1.1) return 'tent'
      }
    if (Math.hypot(x - I.board[0], y - I.board[1]) < 2) return 'job board'
    if (Crowd.bridges(I).some((X) => Math.abs(x - X) < 2.4 && Math.abs(y - Geo.midY(X)) < 7)) return 'bridge'
    if (Math.hypot((x - Land.CARE[0]) / Land.CR[0], (y - Land.CARE[1]) / Land.CR[1]) < 1) return 'care garden ' + s.color
    if (Math.hypot(x - Land.HALL[0], y - Geo.midY(Land.HALL[0]) - Land.HALL[1]) < 6) return 'town hall'
    return `${s.name} ${s.kind} ${s.color}`
  }

  // ---- watch
  const last = new Map()
  const vanished = {}
  const body = I.p / U
  const gone = (o) => (vanished[o.then] = (vanished[o.then] || 0) + 1)
  let frames = 0
  let out_ = 0
  let doors = 0
  const start = performance.now()
  let prev = start
  clock.on = true
  while (performance.now() - start < seconds * 1000) {
    await new Promise(requestAnimationFrame)
    const t = performance.now()
    const dt = (t - prev) / 1000
    prev = t
    frames++
    const now = {
      shops: `${I.fkey}|${I.lt.toFixed(3)}|${I.farmV ?? ''}`,
      still: I.key, blocks: I.cityKey, roofs: I.cityKey, crops: I.field?.done, moving: frames,
    }
    for (const k in layers)
      if (stamps[k] !== now[k]) {
        stamps[k] = now[k]
        load(k)
      }
    if (frames - mapAt > 20) {
      mapAt = frames
      readMap()
    }
    const near = new Map()
    for (const q of I.folk) {
      const o = last.get(q.i)
      // walking through a door, where the wall is meant to hide you
      if (q.ghost && q.st === 'go') {
        last.delete(q.i)
        doors++
        continue
      }
      if (q.size < 0.35 || q.st === 'in' || q.st === 'home') {
        if (o && o.st === 'go' && q.fade === 1 && !o.fade) gone(o)
        last.delete(q.i)
        continue
      }
      out_++
      if (q.fade === 1 && o && !o.fade && o.st === 'go') gone(o)
      const wx = q.x * U
      const wz = q.y * U
      const key = Math.floor(wx / CELL) * 4096 + Math.floor(wz / CELL)
      const heights = q.st === 'lie' ? [] : q.st === 'sit' ? [0.3] : [0.32, 0.62]
      let hit = null
      for (const name in index) {
        if (name === 'crops' && frames % 2) continue
        hit = index[name].get(key)?.find((s) => heights.some((h) => inside(s, wx, q.z + h * I.p, wz)) && (!s.root || drawn(s)))
        if (hit) break
      }
      // a van or a bike is itself one of the moving things
      if (hit?.name === 'moving' && (q.vs > 0.3 || q.ride === 2)) hit = null
      if (hit) {
        const how = q.st === 'go' ? (q.ride === 2 ? 'van' : q.ride ? 'bike' : 'walking') : q.st
        note(
          `${how} in ${label(hit, q)}`,
          q.i,
          `person ${q.i} ${q.key} ${q.st} ${q.then} at ${q.x.toFixed(1)},${q.y.toFixed(1)} week ${clock.t.toFixed(1)} ${hit.kind} ${hit.color} outline ${Solid.hit(I, q.x, q.y, 0, q.i)}`,
        )
      }
      const where = `person ${q.i} ${q.key} ${q.st} at ${q.x.toFixed(1)},${q.y.toFixed(1)}`
      const g = Crowd.groundAt(I, q.x, q.y)
      if (g < 0.05) note(`${q.st === 'go' ? 'walking' : q.st} in water`, q.i, where)
      if (Math.abs(q.z - g) > 0.25 * I.p) note('off the ground', q.i, where)
      if (o && !o.fade && !q.fade) {
        const d = Math.hypot(q.x - o.x, q.y - o.y)
        if (d > body * 7.5 * Math.max(dt, 0.016) * (I.n > 2500 ? 9 : 1.4) + 0.05) note('jumps', q.i, `${where} from ${o.st}, ${d.toFixed(2)}`)
      }
      last.set(q.i, { x: q.x, y: q.y, st: q.st, then: q.then, fade: q.fade })
      if (q.st !== 'lie' && q.ride !== 2) {
        const c = Math.floor(q.x / body) * 4096 + Math.floor(q.y / body)
        if (!near.has(c)) near.set(c, [])
        near.get(c).push(q)
      }
    }
    if (frames % 6 === 0)
      for (const [c, A] of near)
        for (const o of [0, 1, 4096, 4097, 4095]) {
          const B = o ? near.get(c + o) : A
          for (let i = 0; B && i < A.length; i++)
            for (let j = o ? 0 : i + 1; j < B.length; j++)
              if (Math.hypot(A[i].x - B[j].x, A[i].y - B[j].y) < 0.17 * body) {
                const two = [A[i], B[j]].map((q) => (q.st === 'go' ? 'walker' : 'standing')).sort()
                note('person: ' + two.join(' in '), A[i].i, `people ${A[i].i} and ${B[j].i}`, 6)
              }
        }
  }
  clock.on = false
  gl.deleteFramebuffer(fb)
  return {
    frames, vanished,
    people: Math.round(out_ / frames),
    doors: doors / frames,
    found: Object.entries(out)
      .map(([what, o]) => ({ what, who: o.who.size, each: o.n / frames, eg: o.eg }))
      .sort((a, b) => b.each - a.each),
  }
}

export async function walls({ browser, url, towns, size, verbose }) {
  const problems = []
  let solid = 0
  let bumps = 0
  let vanish = 0
  for (const town of towns) {
    const { page, errors, close } = await open(browser, url, town, { w: 390, h: 700 })
    await settle(page, town, { n: size })
    const r = await page.evaluate(probe, [town, 10])
    await close()
    const people = r.found.filter((f) => f.what.startsWith('person'))
    const things = r.found.filter((f) => !f.what.startsWith('person') && !f.what.includes('ground'))
    const here = things.reduce((n, f) => n + f.each, 0)
    const lost = Object.values(r.vanished).reduce((a, b) => a + b, 0)
    solid += here
    vanish += lost
    bumps += people.reduce((n, f) => n + f.each, 0)
    console.log(`  ${town}: ${here.toFixed(2)} of ${r.people} people inside something at any moment, ${lost} vanished, ${r.frames} frames`)
    for (const f of r.found.slice(0, verbose ? 99 : 4)) console.log(`    ${f.each.toFixed(2).padStart(6)}  ${f.what}, ${f.who} people, e.g. ${f.eg}`)
    if (lost) problems.push(`${town}: ${lost} people vanished on the way to ${Object.keys(r.vanished).join(', ')}`)
    problems.push(...errors)
  }
  const most = towns.length > 1 ? LIMITS.walls.solid.most : LIMITS.walls.solidOne.most
  if (solid > most) problems.push(`${solid.toFixed(2)} people inside something solid at any moment, at most ${most} wanted`)
  return { got: `${solid.toFixed(2)} inside something, ${vanish} vanished, ${bumps.toFixed(1)} into each other`, problems }
}
