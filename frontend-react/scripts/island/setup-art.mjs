// Makes the pictures behind New town: each size's town as it opens in week 1, drawn by the app's own 3D scene
// and saved without the sea, on a clear background. From frontend-react/:
//
//   node scripts/island/setup-art.mjs                      all six sizes into src/island/setup/art
//   node scripts/island/setup-art.mjs --sizes 250 --out <folder>
//
// The app is built first (--dist <folder> reuses a build). No simulator is needed.
//
// 100, 250 and 1,000 households: the week 1 messages the simulator sent for seed 78460 under income_first,
// kept in setup-art-week1.json.
// 2,500, 5,000 and 10,000 households are CONSTRUCTED, not simulated: the people of the 1,000 town repeated evenly, with the factory's
// opening rules (run_large_simulation.create_large_economy). The four public providers are the only firms; food,
// housing and clinic staff grow with the town, the services co-op stays at its 5 places, and savings and homes
// repeat with the people.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { launch, nap } from './browser.mjs'

export const SIZES = [100, 250, 1000, 2500, 5000, 10000]
const FRAME = { w: 1100, h: 879 } // aspect 1.251, the frame of .st-isle
// One camera for every size, so the pictures lie on top of each other.
const CAMERA = { L: [1.35, 0.2, 1.0], el: 0.95, az: 0, d: 62, s: 37.5, ax: 560, ay: 388, far: 70 }
const SERVICES_PLACES = 5
const QUALITY = 0.72

const root = fileURLToPath(new URL('../..', import.meta.url))
const recorded = JSON.parse(readFileSync(new URL('./setup-art-week1.json', import.meta.url), 'utf8'))

const COLUMNS = {
  work: Uint8Array, firm: Uint32Array, savings: Uint32Array, pay: Uint16Array, owes: Uint16Array,
  rent: Uint16Array, mood: Uint8Array, health: Uint8Array, home: Uint8Array,
}
const read = (Type, text) => {
  const bytes = Uint8Array.from(Buffer.from(text, 'base64'))
  return new Type(bytes.buffer)
}
const pack = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('base64')

// A week 1 reading for a town the simulator was not run for.
export function construct(n, base = recorded['1000']) {
  const m = base.people.count
  const columns = {}
  for (const [name, Type] of Object.entries(COLUMNS)) {
    const from = read(Type, base.people.columns[name])
    // taken evenly, so the doctors, who have the highest ids, keep their share
    columns[name] = Type.from({ length: n }, (_, i) => from[Math.floor((i * m) / n)])
  }
  const services = base.frame.firms.find(firm => firm.sector === 'Services')
  let places = SERVICES_PLACES
  for (let i = 0; i < n; i += 1) {
    if (columns.work[i] !== 0 || columns.firm[i] !== services.id) continue
    if (places > 0) places -= 1
    else {
      columns.work[i] = 1
      columns.firm[i] = 0
      columns.pay[i] = 0
    }
  }
  const scale = n / m
  const firms = base.frame.firms.map(firm => {
    let staff = 0
    for (let i = 0; i < n; i += 1) if (columns.work[i] === 0 && columns.firm[i] === firm.id) staff += 1
    const grows = firm.sector === 'Services' ? 1 : scale
    return { ...firm, staff, cash: firm.cash * grows, lastRevenue: firm.lastRevenue * grows, lastProfit: firm.lastProfit * grows }
  })
  const curated = { ...base.frame.curated }
  for (const key of ['townHallCash', 'salesExceptRentThisWeek', 'townHallIncome', 'familySupportPaid', 'homelessHouseholds']) {
    if (typeof curated[key] === 'number') curated[key] *= scale
  }
  return {
    setup: {
      ...base.setup,
      config: { ...base.setup.config, num_households: n },
      // ids count from 0 and ages repeat every 40, as the factory makes them
      people: { ...base.setup.people, ids: Array.from({ length: n }, (_, i) => i), ages: Array.from({ length: n }, (_, i) => 22 + (i % 40)) },
    },
    frame: { ...base.frame, firms, curated },
    people: { ...base.people, count: n, columns: Object.fromEntries(Object.entries(columns).map(([k, v]) => [k, pack(v)])) },
  }
}

export const townOf = n => recorded[n] ?? construct(n)

// Stands in for the server: week 1 and then nothing, so the picture cannot hold anything from later weeks.
export async function serveWeeks(page, weeks) {
  await page.routeWebSocket(/\/ws$/, ws => {
    let sent = null
    const send = message => ws.send(JSON.stringify(message))
    ws.onMessage(data => {
      const { command, config } = JSON.parse(data)
      if (command === 'SETUP') {
        sent = config
        const { setup } = weeks[0]
        send({ ...setup, config: { ...setup.config, ...config } })
      } else if (command === 'START') {
        send({ type: 'STARTED' })
        for (const week of weeks) {
          send({ ...week.frame, horizonTick: sent.horizon_ticks })
          if (week.people) send(week.people)
        }
      }
    })
    send({ type: 'SESSION', sessionId: 'setup-art' })
  })
}

export async function startTown(page, url, households) {
  await page.goto(`${url}/?view=island&check`)
  await page.locator('#begin').click()
  const dialog = page.getByRole('dialog', { name: 'Start a town' })
  await dialog.getByRole('textbox', { name: 'Exact households' }).fill(String(households))
  await dialog.locator('.st-dock > .st-go').click()
  await page.waitForFunction(
    () => Object.values(window.__i?.isl ?? {}).some(I => I.ready && I.a > 0.98 && I.folk?.length && location.hash.includes('live')),
    null, { timeout: 60000, polling: 200 },
  )
}

// Keeps the island: the largest patch of paint. Boats out on the clear background are not part of it.
function keepIsland(ctx, w, h) {
  const image = ctx.getImageData(0, 0, w, h)
  const data = image.data
  const patch = new Int32Array(w * h)
  const stack = []
  let count = 0
  let best = 0
  let size = 0
  for (let start = 0; start < w * h; start += 1) {
    if (patch[start] || data[start * 4 + 3] < 8) continue
    patch[start] = ++count
    stack.push(start)
    let found = 0
    while (stack.length) {
      const at = stack.pop()
      found += 1
      for (const next of [at % w ? at - 1 : -1, at % w < w - 1 ? at + 1 : -1, at - w, at + w]) {
        if (next < 0 || next >= w * h || patch[next] || data[next * 4 + 3] < 8) continue
        patch[next] = count
        stack.push(next)
      }
    }
    if (found > size) [best, size] = [count, found]
  }
  for (let i = 0; i < w * h; i += 1) if (patch[i] !== best) data.fill(0, i * 4, i * 4 + 4)
  ctx.putImageData(image, 0, 0)
}

// Draws the island alone with the fixed camera: no sea, boats, clouds or name signs, clear background.
function takeOver([camera, frame]) {
  const { GX, Land, City } = window.__island
  const scene = GX.scene
  // No boats: they are not part of the island.
  City.sea = () => {}
  for (const I of Object.values(window.__i.isl)) {
    for (const part of Object.values(I)) if (Array.isArray(part?.boats)) part.boats.length = 0
  }
  window.__shot = null
  GX.scene = s => {
    if (s.mesh === Land.ground.sea) return
    GX.quality = 1
    const cam = GX.camera({ ...camera })
    const clouds = Object.values(window.__i.isl).map(I => I.sky)
    scene({ ...s, cam, bags: s.bags.filter(bag => !clouds.includes(bag)), sprites: [], light: { ...s.light, fog: [1e4, 1e4 + 1, 0, 0] } })
    if (!window.__want) return
    const from = GX.canvas
    const k = from.width / innerWidth
    const out = document.createElement('canvas')
    out.width = frame.w
    out.height = frame.h
    const ctx = out.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(from, 0, 0, frame.w * k, frame.h * k, 0, 0, frame.w, frame.h)
    window.__keep(ctx, frame.w, frame.h)
    window.__shot = out.toDataURL('image/webp', window.__want)
    window.__want = 0
  }
}

export async function shoot(browser, url, households, { camera = CAMERA, quality = QUALITY } = {}) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.stack))
  try {
    await serveWeeks(page, [townOf(households)])
    await startTown(page, url, households)
    await nap(1500)
    await page.evaluate(`window.__keep = ${keepIsland}`)
    await page.evaluate(takeOver, [camera, FRAME])
    await nap(households > 1000 ? 7000 : 3500) // land settles and people reach their places
    await page.evaluate(q => { window.__want = q }, quality)
    await page.waitForFunction(() => window.__shot, null, { timeout: 30000 })
    const data = await page.evaluate(() => window.__shot)
    if (errors.length) throw new Error(errors.join('\n'))
    return Buffer.from(data.slice(data.indexOf(',') + 1), 'base64')
  } finally {
    await context.close()
  }
}

export async function serveApp(dist) {
  const outDir = dist ? resolve(dist) : mkdtempSync(join(tmpdir(), 'setup-art-'))
  if (!dist) await build({ root, logLevel: 'warn', build: { outDir, emptyOutDir: true } })
  const server = await preview({ root, logLevel: 'warn', build: { outDir }, preview: { port: 48357, strictPort: false, host: '127.0.0.1' } })
  const close = async () => {
    await server.close()
    if (!dist) rmSync(outDir, { recursive: true, force: true })
  }
  return { url: `http://127.0.0.1:${server.httpServer.address().port}`, close }
}

async function main() {
  const { values } = parseArgs({ options: { sizes: { type: 'string' }, out: { type: 'string' }, dist: { type: 'string' } } })
  const sizes = values.sizes ? values.sizes.split(',').map(Number) : SIZES
  const out = resolve(values.out ?? join(root, 'src/island/setup/art'))
  mkdirSync(out, { recursive: true })
  const app = await serveApp(values.dist)
  const { browser, card, real } = await launch()
  if (!real) console.warn(`Drawing without a graphics card (${card})`)
  try {
    for (const n of sizes) {
      const picture = await shoot(browser, app.url, n)
      writeFileSync(join(out, `a-${n}.webp`), picture)
      console.log(`a-${n}.webp ${Math.round(picture.length / 1024)} KB`)
    }
  } finally {
    await browser.close()
    await app.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
