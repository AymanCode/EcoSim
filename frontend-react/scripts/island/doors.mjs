// Can every shop, home and clinic be walked to, is its door clear, and do people get where they set out for?
import { open, settle } from './page.mjs'
import { LIMITS } from './limits.mjs'

const WEEKS = [20, 60, 110, 160, 200, 250]

// Floods the island from the town hall over every spot a walker fits, then looks for each door in what got wet.
async function reach([town, week]) {
  const { isl, Land, Geo, City, Solid, clock } = window.__chk
  clock.t = week
  await new Promise((r) => setTimeout(r, 1600))
  const I = isl[town]
  const body = I.p / Land.U
  const r = body * 0.13
  const step = Math.min(0.42, body * 0.5)
  const E = 66
  const N = Math.ceil((2 * E) / step)
  const at = (x, y) => Math.floor((y + E) / step) * N + Math.floor((x + E) / step)
  const mid = (q) => [((q % N) + 0.5) * step - E, (Math.floor(q / N) + 0.5) * step - E]
  const known = new Uint8Array(N * N)
  const free = (q) => {
    if (q < 0 || q >= N * N) return false
    if (!known[q]) {
      const [x, y] = mid(q)
      known[q] = Solid.land(I, x, y) && !Solid.hit(I, x, y, r) ? 1 : 2
    }
    return known[q] === 1
  }
  const wet = new Uint8Array(N * N)
  // the nearest free spot that can be walked to in a straight line, so a fence is never jumped
  const spots = (x, y, far) => {
    const L = []
    const k = Math.ceil(far / step)
    const c = at(x, y)
    for (let j = -k; j <= k; j++)
      for (let i = -k; i <= k; i++) {
        const q = c + j * N + i
        if (!free(q)) continue
        const [u, v] = mid(q)
        if (Math.hypot(u - x, v - y) <= far && Solid.clear(I, x, y, u, v, r * 0.9)) L.push(q)
      }
    return L
  }
  const queue = spots(Land.HALL[0], Geo.midY(Land.HALL[0]) + Land.HALL[1] + 3.4, 2)
  for (const q of queue) wet[q] = 1
  while (queue.length) {
    const q = queue.pop()
    const [x, y] = mid(q)
    for (const o of [1, -1, N, -N, N + 1, N - 1, 1 - N, -N - 1]) {
      const z = q + o
      if (wet[z] || !free(z)) continue
      const [u, v] = mid(z)
      if (Solid.hit(I, (x + u) / 2, (y + v) / 2, r) || !Solid.land(I, (x + u) / 2, (y + v) / 2)) continue
      wet[z] = 1
      queue.push(z)
    }
  }
  const [, deep] = City.ward(I)
  const doors = [
    ...I.shops.filter((s) => s.live && s.P.length && s.box).map((s) => ['shop ' + s.f.n, Solid.door(I, ['S', s.f.id])?.[0]]),
    ...I.homes.map((h) => ['home ' + h.i, Solid.door(I, ['h', h.i])?.[0]]),
    ['care garden', [Land.CARE[0], Land.CARE[1] - Land.CR[1] * 0.62 + deep + 3 * r]],
  ]
  const blocked = []
  const cutOff = []
  for (const [name, spot] of doors) {
    if (!spot) {
      blocked.push(name + ' has no door')
      continue
    }
    const [x, y] = spot
    if (!Solid.land(I, x, y) || Solid.hit(I, x, y, r * 0.98)) blocked.push(`${name} (${Solid.what(I, x, y, r) || 'water'} at ${x.toFixed(1)},${y.toFixed(1)})`)
    else if (!spots(x, y, Math.max(1, step * 2)).some((q) => wet[q])) cutOff.push(`${name} at ${x.toFixed(1)},${y.toFixed(1)}`)
  }
  return { doors: doors.length, blocked, cutOff }
}

// Follows everybody who sets out, and checks that they end up where they were going.
function trips([town, seconds]) {
  const { isl, clock } = window.__chk
  const I = isl[town]
  const going = new Map()
  const start = performance.now()
  let made = 0
  const lost = []
  clock.on = true
  return new Promise((done) => {
    const look = () => {
      for (const q of I.folk) {
        const z = going.get(q.i)
        if (q.st === 'go') {
          if (!z || (z.tx !== q.tx && !q.ghost && !q.enter) || z.then !== q.then) going.set(q.i, { then: q.then, tx: q.tx, ty: q.ty, key: q.key })
        } else if (z) {
          const left = Math.hypot(q.x - z.tx, q.y - z.ty)
          const good =
            z.then === 'home' || z.then === 'counter' ? q.st === z.then : z.then === 'arrive' ? !(left > 2.5 && /work|wait/.test(q.st)) : left < 1.2
          made++
          if (!good) lost.push(`person ${q.i} ${z.key} set out for ${z.then}, now ${q.st}, ${left.toFixed(1)} short at ${q.x.toFixed(1)},${q.y.toFixed(1)}`)
          going.delete(q.i)
        }
      }
      if (performance.now() - start < seconds * 1000) return requestAnimationFrame(look)
      clock.on = false
      done({ made, lost })
    }
    look()
  })
}

export async function doors({ browser, url, towns, size, verbose }) {
  const problems = []
  let count = 0
  let made = 0
  let lost = 0
  let bad = 0
  for (const town of towns) {
    const { page, errors, close } = await open(browser, url, town, { w: 390, h: 700 })
    await settle(page, town, { n: size })
    const t = await page.evaluate(trips, [town, 8])
    made += t.made
    lost += t.lost.length
    const here = { blocked: new Map(), cutOff: new Map() }
    for (const week of WEEKS) {
      const r = await page.evaluate(reach, [town, week])
      count += r.doors
      for (const k of ['blocked', 'cutOff']) for (const d of r[k]) here[k].set(d, [...(here[k].get(d) || []), week])
    }
    await close()
    bad += here.blocked.size + here.cutOff.size
    console.log(`  ${town}: ${here.blocked.size} doors blocked, ${here.cutOff.size} out of reach, ${t.lost.length} of ${t.made} trips given up`)
    for (const l of t.lost.slice(0, verbose ? 99 : 2)) console.log('    ' + l)
    const say = (m) => [...m].slice(0, 4).map(([d, w]) => `${d} in week ${w.join(', ')}`).join('; ')
    if (here.blocked.size > LIMITS.doors.blocked.most) problems.push(`${town}: blocked: ${say(here.blocked)}`)
    if (here.cutOff.size > (LIMITS.doors.cutOff[town] ?? 0)) problems.push(`${town}: out of reach: ${say(here.cutOff)}`)
    problems.push(...errors)
  }
  if (made && lost / made > LIMITS.doors.gaveUp.most) problems.push(`${lost} of ${made} trips given up`)
  return { got: `${count - bad} of ${count} doors fine, ${lost} of ${made} trips given up`, problems }
}
