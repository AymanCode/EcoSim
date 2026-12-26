// A made-up town grows on the real page: how long the frames take when readings land, whether anybody jumps,
// whether anybody stands in a wall, and pictures of it: one town on a phone, and a second one on a computer if asked for.
// node scripts/island/growing.mjs [people] [folder for pictures] [people in a second town] [anything: a recorded town too]
import path from 'node:path'
import { createServer } from 'vite'
import { launch, nap } from './browser.mjs'
import { open } from './page.mjs'

const folder = process.argv[3]
const LOOKS = [
  [+(process.argv[2] || 10000), 390, 844],
  ...(process.argv[4] ? [[+process.argv[4], 1280, 800]] : []),
  ...(process.argv[5] ? [[0, 1280, 800]] : []),
]

const server = await createServer({ root: path.resolve(import.meta.dirname, '../..'), server: { port: 0, hmr: false }, logLevel: 'error' })
await server.listen()
const url = `http://localhost:${server.httpServer.address().port}/?view=island`
const { browser, card, real } = await launch()
const errors = []
let motionFailure = false
const enough = setTimeout(() => {
  console.error('Three minutes are over')
  process.exit(1)
}, 170000)
// where the time goes, in ms a frame: each function with everything it calls
function busiest({ nodes, samples, startTime, endTime }, frames) {
  const by = new Map(nodes.map((o) => [o.id, o]))
  const up = new Map(nodes.flatMap((o) => (o.children || []).map((c) => [c, o.id])))
  const each = (endTime - startTime) / samples.length / 1000 / frames
  const all = {}
  const own = {}
  const name = ({ callFrame: f }) => `${f.functionName || 'unnamed'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}`
  for (const id of samples) {
    own[name(by.get(id))] = (own[name(by.get(id))] || 0) + each
    for (const one of new Set((function* () { for (let x = id; x; x = up.get(x)) yield name(by.get(x)) })())) all[one] = (all[one] || 0) + each
  }
  const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v]) => `${v.toFixed(2)} ${k}`).join('\n')
  return `with what they call\n${top(all)}\non their own\n${top(own)}`
}
async function look(n, w, h) {
  const id = n ? 'mine' : 'halden'
  const got = await open(browser, url, 'places', { w, h })
  const { page } = got
  errors.push(got.errors)
  if (!n) await page.evaluate(() => (location.hash = 'halden'))
  else await page.evaluate(async (n) => {
    const { growingTown } = await import('/src/island/view/__tests__/growing.js')
    const run = growingTown({ id: 'mine', n, weeks: 104 })
    window.__run = run
    window.__island.towns.add(run.town)
    location.hash = 'mine'
  }, n)
  await page.waitForFunction((id) => window.__chk.isl[id]?.ready, id, { timeout: 30000 })
  await nap(4000)
  if (folder) await page.screenshot({ path: path.join(folder, `${n}-${w}-first.png`) })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.start')
  const out = await page.evaluate(async (id) => {
    const { sweepGuard } = await import('/scripts/island/sweeps.mjs')
    const { isl, clock, T, Solid } = window.__chk
    const I = isl[id]
    const run = window.__run
    const F = []
    const landed = []
    let jumps = 0
    let walls = 0
    const inside = {}
    const leaps = {}
    const guard = sweepGuard()
    let probeMs = 0
    let vanPersonFrames = 0
    let seen = 0
    let last = performance.now()
    const was = I.folk.map((p) => [p.x, p.y, p.size])
    const doing = I.folk.map((p) => p.st)
    const next = () => new Promise((done) => requestAnimationFrame(done))
    const frame = async (into) => {
      await next()
      const t = performance.now()
      into.push(t - last)
      last = t
      I.folk.forEach((p, i) => {
        if (p.on && p.vs > 0.5) vanPersonFrames++
        if (p.size > 0.3 && was[i][2] > 0.3 && Math.hypot(p.x - was[i][0], p.y - was[i][1]) > 2.5) {
          jumps++
          const how = `${doing[i]} to ${p.st}, size ${p.size.toFixed(1)}, reading ${I.k}`
          leaps[how] = (leaps[how] || 0) + 1
        }
        doing[i] = p.st
        if (into.length % 15 === 0 && p.on && p.size > 0.5 && !p.ghost && /go|work|wait|sit|queue/.test(p.st)) {
          seen++
          if (Solid.hit(I, p.x, p.y, 0, p.i)) {
            walls++
            const what = `${Solid.what(I, p.x, p.y, 0)} ${p.st}${p.path ? ' on a path' : ''}`
            inside[what] = (inside[what] || 0) + 1
          }
        }
        was[i][0] = p.x
        was[i][1] = p.y
        was[i][2] = p.size
      })
      const probeStart = performance.now()
      guard.frame(I)
      probeMs += performance.now() - probeStart
    }
    for (let i = 0; i < 90; i++) await frame(F)
    // the clock plays as on the page, and the next reading comes when it has nearly reached the last one
    let k = I.k
    clock.on = true
    for (let i = 0; i < 750; i++) {
      if (run && clock.live > T(id).live - 1.5 && T(id).k < run.end) {
        run.upTo(T(id).k + 1)
        window.__island.towns.grew(id)
      }
      await frame(landed)
    }
    clock.on = false
    k = I.k - k
    const sum = (L) => {
      const S = [...L].sort((a, b) => a - b)
      return { middle: +S[S.length >> 1].toFixed(1), slow: +S[Math.floor(S.length * 0.99)].toFixed(1), worst: +S.at(-1).toFixed(1) }
    }
    const c = {}
    for (const p of I.folk) c[p.st] = (c[p.st] || 0) + 1
    const sweeps = { ...guard.result(), vanPersonFrames, probeMeanMs: +(probeMs / (F.length + landed.length)).toFixed(3) }
    return { quiet: sum(F), landing: sum(landed), jumps, leaps, walls, inside, seen, sweeps, people: I.folk.length, doing: c, sand: I.sand.length, beds: I.beds.length, readings: k, todo: I.todo, tall: +I.tall.toFixed(1) }
  }, id)
  const { profile } = await cdp.send('Profiler.stop')
  if (folder) await page.screenshot({ path: path.join(folder, `${n}-${w}-later.png`) })
  console.log(`${n} people, ${w}x${h}`, JSON.stringify(out, null, 1))
  // Only growing towns assign identities to moving walls. Never accept a
  // zero-crossing report from an empty or unidentified set of observations.
  if (n) {
    const { coverage, crossings, jumps } = out.sweeps
    if (!coverage.personFrames || !coverage.continuousPieceFrames || coverage.untrackedPieceFrames) {
      console.error('Incomplete walker or wall coverage', coverage)
      motionFailure = true
    }
    motionFailure ||= out.jumps > 0 || jumps > 0 ||
      Object.values(crossings).some(({ moving, static: stationary }) => moving || stationary)
  }
  console.log(busiest(profile, 840))
  await got.close()
}
try {
  console.log(card, real ? '' : '(no graphics card, speed means nothing)')
  for (const one of LOOKS) await look(...one)
} finally {
  await browser.close()
  await server.close()
}
if (errors.flat().length) console.error(errors.flat().join('\n'))
clearTimeout(enough)
process.exitCode = errors.flat().length || motionFailure ? 1 : 0
