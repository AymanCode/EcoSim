import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { env } from 'node:process'
import { describe, expect, it } from 'vitest'
import { Geo } from './geo.js'
import { createLandPlan, landShares, MOST_PER_BANK, MOST_SLOTS } from './plan.js'

// The recorded towns the app ships, each with the land it was drawn with.
const folder = resolve(import.meta.dirname, '../../../public/island')
const towns = Object.fromEntries(readdirSync(folder).map(file => [file.replace('.json', ''), JSON.parse(readFileSync(resolve(folder, file), 'utf8'))]))
const PLACES = ['halden', 'verity', 'quill', 'brack', 'salt'], KINDS = ['Food', 'Services']
const placeOf = id => (PLACES.includes(id) ? id : 'home')
const lerp = (a, b, u) => a + (b - a) * u
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Only what a live town would have at reading k.
const until = (firms, k) => firms.filter(f => f.from_ <= k)
  .map(f => ({ id: f.id, k: f.k, from_: f.from_, rv: f.rv.slice(0, k - f.from_ + 1), z: f.z.slice(0, k - f.from_ + 1) }))

// Repeatable made-up numbers.
const dice = seed => () => (seed = seed * 48271 % 2147483647) / 2147483647
// shops(k, i) gives the sales of shop i at reading k, or null while it is shut.
const made = (count, steps, shops) => KINDS.flatMap((k, b) => Array.from({ length: count }, (_, i) => {
  const all = Array.from({ length: steps }, (_, r) => shops(r, i, b)), from_ = Math.max(0, all.findIndex(v => v != null))
  return { id: b * 1000 + i + 1, k, from_, rv: all.slice(from_).map(v => v ?? 0), z: all.slice(from_).map(v => (v == null ? 'x' : 'y')).join('') }
}))

// Everyone drawn between readings k and k + 1 has a slot of their own.
function distinct(sites, k) {
  const slots = Object.values(sites).filter(s => s.a[k] > 0 || s.a[k + 1] > 0).map(s => s.slot)
  expect(new Set(slots).size).toBe(slots.length)
  expect(slots.every(i => i >= 0 && i < MOST_SLOTS)).toBe(true)
}

// Runs a town reading by reading, holding every reading that was handed out against what comes later.
function run(firms, steps, place = 'home') {
  const banks = Geo.banks(place), plan = createLandPlan({ banks, form: place, steps }), waiting = []
  let old = {}
  for (let k = 0; k < steps; k++) {
    plan.extend(k, until(firms, k))
    waiting.push([...plan.waiting])
    for (const id in old) {
      const a = old[id], b = plan.sites[id]
      if (a.x !== b.x || a.y !== b.y) throw new Error(`${id} moved its point`)
      for (const key of ['ax', 'ay', 'a', 'w']) a[key].forEach((v, j) => {
        if (v !== b[key][j] && !(key === 'w' && j === k - 1 && a.a[j] === 0)) throw new Error(`${id} changed ${key} of reading ${j} at ${k}`)
      })
    }
    distinct(plan.sites, k - 1)
    old = structuredClone(plan.sites)
  }
  return { sites: plan.sites, waiting, banks }
}

const landAt = (bank, shops, k, u) => {
  const on = shops.filter(s => s.a[k] > 0 || (u && s.a[k + 1] > 0)), S = on.map(s => [s.x, s.y, u ? lerp(s.w[k], s.w[k + 1], u) : s.w[k]])
  return new Map(on.map((s, i) => { const P = Geo.cell(bank, S, i); return [s, P.length > 2 ? P : []] }))
}

function report({ sites, banks }, steps) {
  const r = { gap: 0, least: 1, biggest: 0, far: 0, moves: 0, margin: 1, off: 0, seen: 0, stray: 0, jump: 0, together: 0 }
  for (const kind of KINDS) {
    const H = banks[kind], full = Geo.area(H), shops = Object.values(sites).filter(s => (s.bank ?? kind) === kind)
    for (let k = 0; k < steps; k++) {
      const land = landAt(H, shops, k, 0)
      r.together = Math.max(r.together, shops.filter(s => s.a[k] > 0 || s.a[k + 1] > 0).length)
      for (const [s, P] of land) {
        const size = P.length ? Geo.area(P) / full : 0
        r.gap = Math.max(r.gap, Math.abs(size - s.a[k] / 1000)); r.least = Math.min(r.least, size)
        r.margin = Math.min(r.margin, P.length ? Geo.depth(P, s.ax[k], s.ay[k]) / Math.sqrt(Geo.area(P)) : -1)
        if (k && s.a[k - 1] > 0) {
          const d = near([s.ax[k], s.ay[k]], [s.ax[k - 1], s.ay[k - 1]])
          r.biggest = Math.max(r.biggest, d); r.far += d
          if (d > .5) r.moves++
        }
      }
      if (k === steps - 1) continue
      for (let u = .25; u < 1; u += .25) for (const [s, P] of landAt(H, shops, k, u)) if (s.a[k] && s.a[k + 1]) {
        r.seen++
        if (Geo.depth(P, lerp(s.ax[k], s.ax[k + 1], u), lerp(s.ay[k], s.ay[k + 1], u)) < 0) r.off++
      }
      // Land of a shop that comes or goes starts from nothing, and never shows up while the shop is away.
      for (const s of shops) if (!(s.a[k] > 0) !== !(s.a[k + 1] > 0)) {
        const u = s.a[k] > 0 ? 1 : 0, all = landAt(H, shops.filter(o => o === s || (u ? o.a[k + 1] : o.a[k]) > 0), k, u || 1e-12)
        r.stray = Math.max(r.stray, all.get(s)?.length ? Geo.area(all.get(s)) / full : 0)
        const soon = landAt(H, shops, k, u ? .999 : .001).get(s)
        r.jump = Math.max(r.jump, soon.length ? Geo.area(soon) / full : 0)
      }
    }
  }
  return r
}

function sound(r) {
  if (env.LAND_NUMBERS) console.log(Object.entries(r).map(([k, v]) => `${k} ${+v.toFixed(5)}`).join(' '))
  expect(r.gap).toBeLessThan(.0015)
  expect(r.margin).toBeGreaterThan(.01)
  expect(r.stray).toBeLessThan(1e-5)
  expect(r.jump).toBeLessThan(.02)
  expect(r.together).toBeLessThanOrEqual(MOST_PER_BANK)
}

describe('recorded towns, one reading at a time', () => {
  const sum = { now: { moves: 0, far: 0 }, was: { moves: 0, far: 0 } }
  it.each(Object.keys(towns))('%s', id => {
    const firms = towns[id].firms, got = run(firms, 66, placeOf(id)), r = report(got, 66)
    const kinds = Object.fromEntries(firms.map(f => [f.id, f.k]))
    const was = report({ banks: got.banks, sites: Object.fromEntries(Object.entries(towns[id].sites).map(([f, s]) => [f, { ...s, bank: kinds[f] }])) }, 66)
    sound(r)
    for (let k = 0; k < 66; k++) distinct(got.sites, k)
    expect(r.least).toBeGreaterThan(.0129)
    expect(got.waiting.flat()).toEqual([])
    for (const [to, from] of [[sum.now, r], [sum.was, was]]) { to.moves += from.moves; to.far += from.far }
    if (env.LAND_NUMBERS) for (const [n, v] of [['now', r], ['prototype', was]]) console.log(id, n, `gap ${(v.gap * 100).toFixed(2)} biggest ${v.biggest.toFixed(1)} total ${v.far.toFixed(0)} over half ${v.moves} margin ${v.margin.toFixed(2)} off its land between readings ${v.off}/${v.seen}`)
  })
  it('moves buildings about as little as the plan that saw the whole run', () => {
    expect(sum.now.far).toBeLessThan(sum.was.far)
    expect(sum.now.moves).toBeLessThan(sum.was.moves * 1.15)
  })
  it('gives the same land whether or not later readings are in the arrays, and however the work is cut up', () => {
    const { firms } = towns.verity, banks = Geo.banks('verity'), whole = createLandPlan({ banks, form: 'verity', steps: 66 })
    const cut = createLandPlan({ banks, form: 'verity', steps: 66 })
    let most = 0
    for (let k = 0; k < 66; k++) {
      whole.extend(k, firms)
      const seen = JSON.stringify(cut.sites)
      cut.begin(k, until(firms, k))
      let turns = 0
      while (!cut.work(0)) { turns++; if (JSON.stringify(cut.sites) !== seen) throw new Error('half a reading was visible') }
      most = Math.max(most, turns)
    }
    expect(most).toBeGreaterThan(5)
    expect(cut.sites).toEqual(whole.sites)
    expect(run(firms, 66, 'verity').sites).toEqual(whole.sites)
  })
})

describe('hard towns', () => {
  const wild = seed => { const r = dice(seed), base = Array.from({ length: 80 }, () => r() ** 3 * 1000); return (k, i) => base[i] * (1 + Math.sin(k / 5 + i) * .7) + r() * 40 }
  it.each([14, 27, 66, 131])('32 shops on each bank for %i readings', steps => {
    sound(report(run(made(32, steps, wild(5)), steps), steps))
  })
  it('a giant with 90%', () => {
    const got = run(made(32, 27, (k, i) => (i === 7 ? 9000 : 1000 / 31)), 27), r = report(got, 27)
    sound(r)
    expect(r.least).toBeGreaterThan(.0129)
  })
  it('a giant that comes and goes', () => {
    sound(report(run(made(20, 27, (k, i) => (i === k % 20 ? 9000 : 50)), 27), 27))
  })
  it('one shop only, and none at all', () => {
    const { sites, banks } = run(made(1, 14, (k, i, b) => (b ? null : 50)), 14)
    sound(report({ sites, banks }, 14))
    expect(sites[1].a).toEqual(Array(14).fill(1000))
    expect(new Set(sites[1].ax).size).toBe(1)
  })
  it('ten open at once', () => {
    sound(report(run(made(22, 27, (k, i) => (i < 12 || k >= 9 ? 100 + i * 20 : null)), 27), 27))
  })
  it('shops that open and close at every reading', () => {
    sound(report(run(made(66, 66, (k, i) => (i < 6 || (k >= i && k < i + 5) ? 100 + i : null)), 66), 66))
  })
  it('the same shops closing and coming back after one, two and three readings', () => {
    const r = dice(11), steps = 66
    const firms = made(12, steps, (k, i) => (i < 5 || k % (2 + i % 4) === 0 ? 50 + r() * 900 : null)), got = run(firms, steps)
    sound(report(got, steps))
    for (const kind of KINDS) {
      const shops = Object.values(got.sites).filter(s => s.bank === kind)
      for (let k = 1; k < steps - 1; k++) for (let u = .05; u < 1; u += .15) {
        const away = shops.filter(s => !s.a[k] && !s.a[k + 1]), here = shops.filter(s => s.a[k] || s.a[k + 1])
        for (const s of away) expect(landAt(got.banks[kind], [...here, { ...s, a: s.a.map(() => 1) }], k, u).values().toArray().at(-1)).toHaveLength(0)
      }
    }
  })
  it('zero sales everywhere', () => {
    const { sites, banks } = run(made(9, 14, () => 0), 14)
    sound(report({ sites, banks }, 14))
    expect(sites[1].a.every(v => v === 111)).toBe(true)
  })
  it('more shops than there is room for', () => {
    const r = dice(3), steps = 66, firms = made(48, steps, (k, i) => (k >= i % 7 && (k + i * 5) % 40 ? r() * 30 + (k > 30 && i > 40 ? 900 : i * 4) : null))
    const got = run(firms, steps)
    sound(report(got, steps))
    for (let k = 0; k < steps; k++) {
      const open = firms.filter(f => k >= f.from_ && f.z[k - f.from_] !== 'x').map(f => f.id)
      const landed = open.filter(id => got.sites[id]?.a[k] > 0)
      expect([...landed, ...got.waiting[k]].sort()).toEqual([...open].sort())
    }
    // The eight that take off get in; the ones left out at the end are small.
    expect(firms.filter(f => (f.id - 1) % 1000 > 40 && !(got.sites[f.id]?.a.at(-1) > 0) && f.z.at(-1) !== 'x')).toEqual([])
  })
  it('lets a shop in one reading after a place comes free', () => {
    const got = run(made(33, 14, (k, i) => (i === 32 ? (k < 5 ? null : 10) : i === 0 && k >= 5 ? null : 20)), 14)
    expect(got.waiting[5]).toEqual([33, 1033])
    expect(got.waiting[6]).toEqual([])
    expect(got.sites[33].slot).toBe(got.sites[1].slot)
  })
})

describe('sums', () => {
  it('keeps everyone at the floor or above and adds up to one', () => {
    for (const sales of [[1, 0, 0], [9000, ...Array(31).fill(1)], [5], [0, 0], [3, 1, .05, .02, 90]]) {
      const s = landShares(sales)
      expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
      expect(Math.min(...s)).toBeGreaterThanOrEqual(.013)
    }
  })
  it('takes readings in order only', () => {
    const plan = createLandPlan({ banks: Geo.banks('home'), form: 'home', steps: 14 })
    expect(() => plan.extend(3, [])).toThrow()
  })
  it('is quick enough to run while the island moves', () => {
    const r = dice(9), firms = made(32, 131, (k, i) => 20 + i * 30 + r() * 100), plan = createLandPlan({ banks: Geo.banks('home'), form: 'home', steps: 131 }), ms = []
    for (let k = 0; k < 131; k++) { const t = performance.now(); plan.extend(k, firms); ms.push(performance.now() - t) }
    ms.sort((a, b) => a - b)
    if (env.LAND_NUMBERS) console.log('ms with 32 a bank: middle', ms[65].toFixed(1), '95 of 100', ms[124].toFixed(1), 'most', ms[130].toFixed(1))
    expect(ms[65]).toBeLessThan(25)
  })
})
