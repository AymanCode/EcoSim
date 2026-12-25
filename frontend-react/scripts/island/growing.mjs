// A made-up town grows on the real page: how long the frames take when readings land, whether anybody jumps,
// whether anybody stands in a wall, and pictures of it: one town on a phone, and a second one on a computer if asked for.
// node scripts/island/growing.mjs [people] [folder for pictures] [people in a second town]
import path from 'node:path'
import { createServer } from 'vite'
import { launch, nap } from './browser.mjs'
import { open } from './page.mjs'

const folder = process.argv[3]
const LOOKS = [
  [+(process.argv[2] || 10000), 390, 844],
  ...(process.argv[4] ? [[+process.argv[4], 1280, 800]] : []),
]

const server = await createServer({ root: path.resolve(import.meta.dirname, '../..'), server: { port: 0, hmr: false }, logLevel: 'error' })
await server.listen()
const url = `http://localhost:${server.httpServer.address().port}/?view=island`
const { browser, card, real } = await launch()
const errors = []
const enough = setTimeout(() => {
  console.error('Three minutes are over')
  process.exit(1)
}, 170000)
async function look(n, w, h) {
  const got = await open(browser, url, 'places', { w, h })
  const { page } = got
  errors.push(got.errors)
  await page.evaluate(async (n) => {
    const { growingTown } = await import('/src/island/view/__tests__/growing.js')
    const run = growingTown({ id: 'mine', n, weeks: 104 })
    window.__run = run
    window.__island.towns.add(run.town)
    location.hash = 'mine'
  }, n)
  await page.waitForFunction(() => window.__chk.isl.mine?.ready, null, { timeout: 30000 })
  await nap(4000)
  if (folder) await page.screenshot({ path: path.join(folder, `${n}-${w}-first.png`) })
  const out = await page.evaluate(async () => {
    const { isl, clock, T, Solid } = window.__chk
    const I = isl.mine
    const run = window.__run
    const F = []
    const landed = []
    let jumps = 0
    let walls = 0
    let seen = 0
    let last = performance.now()
    const was = I.folk.map((p) => [p.x, p.y])
    const next = () => new Promise((done) => requestAnimationFrame(done))
    const frame = async (into) => {
      await next()
      const t = performance.now()
      into.push(t - last)
      last = t
      I.folk.forEach((p, i) => {
        if (p.size > 0.3 && Math.hypot(p.x - was[i][0], p.y - was[i][1]) > 2.5) jumps++
        if (into.length % 15 === 0 && p.on && p.size > 0.5 && !p.ghost && /go|work|wait|sit|queue/.test(p.st)) {
          seen++
          if (Solid.hit(I, p.x, p.y, 0, p.i)) walls++
        }
        was[i][0] = p.x
        was[i][1] = p.y
      })
    }
    for (let i = 0; i < 90; i++) await frame(F)
    const from = T('mine').k
    for (let k = from + 1; k <= Math.min(run.end, from + 10); k++) {
      run.upTo(k)
      window.__island.towns.grew('mine')
      clock.live = clock.t = T('mine').live
      for (let i = 0; i < 75; i++) await frame(landed)
    }
    const sum = (L) => {
      const S = [...L].sort((a, b) => a - b)
      return { middle: +S[S.length >> 1].toFixed(1), slow: +S[Math.floor(S.length * 0.99)].toFixed(1), worst: +S.at(-1).toFixed(1) }
    }
    const c = {}
    for (const p of I.folk) c[p.st] = (c[p.st] || 0) + 1
    return { quiet: sum(F), landing: sum(landed), jumps, walls, seen, people: I.folk.length, doing: c, sand: I.sand.length, beds: I.beds.length, k: I.k, todo: I.todo }
  })
  if (folder) await page.screenshot({ path: path.join(folder, `${n}-${w}-later.png`) })
  console.log(`${n} people, ${w}x${h}`, JSON.stringify(out, null, 1))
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
process.exitCode = errors.flat().length ? 1 : 0
