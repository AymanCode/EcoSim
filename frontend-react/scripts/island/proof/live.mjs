// Plays the island in a real browser like a person would, and checks that a live town works.
//
//   node scripts/island/proof/live.mjs --url <app> --plan one|two|big|lost|full|recorded [--at 390x844] [--out <folder>]
//
// one       1 town of 1,000 people for 2 years, and everything a person can do with it
// two       2 towns of 500 people side by side
// two-ui    2 towns of 100 people side by side, using only sizes offered in Setup
// big       10,000 people. Only against the made-up server, so it asks for --made-up
// lost      the connection drops in the middle of a run
// full      the server has no room, and then it has
// recorded  no server: the same checks on a town that ships with the app
//
// --only "looking inside,ten rounds" runs just those parts after the town is there.
// start.mjs starts the app and a server around this. Everything it knows about the page is in hooks.mjs.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { address, countDrawings, install, PRESS, RECORDED, RULE, SAYS } from './hooks.mjs'

const PLANS = {
  one: { towns: 1, people: 1000, years: 2 },
  two: { towns: 2, people: 500, years: 1 },
  'two-ui': { towns: 2, people: 100, years: 1 },
  big: { towns: 1, people: 10000, years: 2 },
  lost: { towns: 1, people: 1000, years: 1 },
  full: { towns: 1, people: 1000, years: 1 },
  recorded: {},
}
// The most that may happen between two frames, about twice what the prototype did in 649 frames of a recorded town
// at 390x844: 0.31 for a step, 0.04% for land (small, so with more room) and 0.54 for a building.
const LIMIT = {
  step: 0.65, // how far a person moves; the island is about 100 across
  area: 0.005, // how much of its bank a shop gains or loses
  hop: 1.1, // how far a shop's building moves
  same: 0.002, // difference in land that still counts as the same week
  ruleWeeks: 10, // shown weeks between asking for a rule and having it; the server may be 8 ahead
  heapMB: 4, // growth over ten rounds of opening and closing
}

const { values: args } = parseArgs({
  options: {
    url: { type: 'string' }, plan: { type: 'string', default: 'one' }, at: { type: 'string', default: '390x844' },
    out: { type: 'string' }, 'made-up': { type: 'boolean', default: false }, only: { type: 'string' },
  },
})
const plan = PLANS[args.plan], [width, height] = args.at.split('x').map(Number)
const stop = (why) => { console.error(why); process.exit(2) }
if (!args.url) stop('Say where the app is: --url http://localhost:5173')
if (!plan) stop(`--plan is one of ${Object.keys(PLANS).join(', ')}`)
if (!(width > 200 && height > 200)) stop('--at looks like 390x844')
if (args.plan === 'big' && !args['made-up']) stop('10,000 people only run against the made-up server. Start it with start.mjs --plan big, or add --made-up if it is the one behind this address.')
const out = path.resolve(args.out ?? path.join(os.tmpdir(), 'island-proof', `${args.plan}-${args.at}`))
fs.mkdirSync(out, { recursive: true })
for (const f of fs.readdirSync(out)) if (/^\d\d-.*\.png$|^results\.json$/.test(f)) fs.unlinkSync(path.join(out, f))

// ---- the table
const rows = [], began = Date.now()
const row = (part, what, got, want, ok) => {
  rows.push({ part, what, got: String(got), want: String(want ?? ''), ok })
  console.log(`${ok == null ? '    ' : ok ? 'ok  ' : 'FAIL'} ${part}: ${what}: ${got}${want == null ? '' : `  (${want})`}`)
}
const note = (part, what, got) => row(part, what, got, null, null)
const nap = (ms) => new Promise((done) => setTimeout(done, ms))

const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--js-flags=--expose-gc'] })
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 700 ? 2 : 1 })
const page = await context.newPage()
page.setDefaultTimeout(6000)
await page.addInitScript(countDrawings)

const errors = [], failed = [], wire = { sockets: 0, frames: 0, tick: 0, applied: [], setups: [], errors: [], closed: new Map() }
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
page.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 400)))
page.on('requestfailed', (r) => { if (r.failure()?.errorText !== 'net::ERR_ABORTED') failed.push(`${r.failure()?.errorText} ${r.url()}`) })
page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`) })
const heard = (data, town) => {
  let m
  try { m = JSON.parse(data) } catch { return }
  if (m.error) wire.errors.push(String(m.error))
  if (m.type === 'CONFIG_APPLIED') wire.applied.push(m)
  if (m.tick > 0 && m.metrics) { wire.frames++; wire.tick = Math.max(wire.tick, m.tick) }
  // every shop the server said has closed, by the town it was in, with the week
  if (m.tick > 0) for (const f of m.firmsClosed ?? []) if (!wire.closed.has(`${town} ${f.id}`)) wire.closed.set(`${town} ${f.id}`, m.tick)
}

// Trouble is acted out between the page and the server, so it works against any server.
let cut = null
if (args.plan === 'lost' || args.plan === 'full') {
  let refuse = args.plan === 'full' ? 1 : 0
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const town = ++wire.sockets
    if (refuse-- > 0) {
      ws.send(JSON.stringify({ error: 'Maximum active simulation sessions reached (8)' }))
      ws.close({ code: 1013 })
      return
    }
    const server = ws.connectToServer()
    server.onMessage((data) => { heard(data, town); ws.send(data) })
    cut = async () => { await server.close(); await ws.close({ code: 4000 }) }
  })
} else {
  page.on('websocket', (ws) => {
    if (!/\/ws$/.test(new URL(ws.url()).pathname)) return
    const town = ++wire.sockets
    ws.on('framereceived', (f) => heard(f.payload, town))
    ws.on('framesent', ({ payload }) => {
      const message = JSON.parse(payload)
      if (message.command === 'SETUP') wire.setups.push(message)
    })
  })
}

// ---- hands and eyes
let shots = 0
const picture = (name) => page.screenshot({ path: path.join(out, `${String(++shots).padStart(2, '0')}-${name}.png`) })
const where = (target, root = page) => {
  if (typeof target === 'string') return root.locator(target).first()
  const [roles, name] = target, [first, ...more] = roles.split('|')
  return more.reduce((l, r) => l.or(root.getByRole(r, { name })), root.getByRole(first, { name })).first()
}
const sees = (target, ms = 0, root) => (ms ? where(target, root).waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false) : where(target, root).isVisible())
const press = async (key, target, root) => {
  try { await where(target, root).click() } catch (e) {
    throw new Error(`could not press "${key}" (hooks.mjs says ${Array.isArray(target) ? target.join(' ') : target}): ${e.message.split('\n')[0]}`)
  }
}
const ask = (name, ...a) => page.evaluate(([name, a]) => window.__proof[name](...a), [name, a])
const state = (id) => ask('state', id)
const until = async (what, ms, test) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await test()
    if (v) return v
    if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`)
    await nap(120)
  }
}
const ready = () => until('the page to show its insides', 25000, async () => {
  const missing = await page.evaluate(install).catch(() => ['everything'])
  ready.missing = missing
  return !missing.length
}).catch((e) => { throw new Error(`${e.message}: missing ${ready.missing.join(', ')}`) })
const drawn = (id) => until(`${id} to be drawn`, 25000, () => page.evaluate((id) => {
  const e = window.__island ? Object.values(window.__island).find((m) => m?.isl)?.isl : window.__i.isl
  const I = (window.__i?.isl ?? e)[id]
  return !!(I?.folk?.length && I.shops.some((s) => s.area > 0))
}, id))
// Every town on screen has come up all the way. Only pictures wait for this.
const cameUp = async () => {
  await until('the island to come up', 25000, () => page.evaluate(() => {
    const e = window.__island ? Object.values(window.__island).find((m) => m?.isl)?.isl : window.__i.isl
    const all = window.__i?.isl ?? e, ids = location.hash.slice(1).split('-').filter((id) => all[id])
    return ids.length > 0 && ids.every((id) => all[id].ready && all[id].c && all[id].a > 0.98)
  }))
  await nap(1000)
}
const shownText = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))

// A part that breaks is one failed row and a picture; the parts after it still run.
const FIRST = ['places', 'the town opens', 'starting a town'], only = args.only?.split(',')
async function part(name, fn) {
  if (only && !FIRST.includes(name) && !only.includes(name)) return true
  const t0 = Date.now()
  try { await fn((...a) => row(name, ...a), (...a) => note(name, ...a)); return true } catch (e) {
    row(name, 'finished', e.message.split('\n')[0], 'no trouble', false)
    await picture(`trouble-${name.replace(/\W+/g, '-')}`).catch(() => {})
    return false
  } finally { note(name, 'took', `${((Date.now() - t0) / 1000).toFixed(1)} s`) }
}
const view = async (name) => {
  if (await sees(PRESS.nav(name))) await press(`nav ${name}`, PRESS.nav(name))
  else await page.keyboard.press('Escape').then(() => page.evaluate((h) => { location.hash = h }, name))
  await until(`the ${name} view`, 5000, async () => (await ask('here')) === name)
}

// ---- the parts
async function begin({ towns, people, years }, { second = false } = {}) {
  await press('startTown', PRESS.startTown)
  const dialog = page.locator(PRESS.startDialog)
  await dialog.waitFor({ state: 'visible' })
  await nap(700)
  await picture(second ? 'second-setup' : 'setup')
  if (towns === 2) await press('secondTown', PRESS.secondTown)
  // a wide screen shows people and years at once, a phone has a tab for each
  const tab = async (key) => { if (await sees(PRESS[key], 0, dialog)) { await press(key, PRESS[key], dialog); await nap(300) } }
  await tab('choosePeople')
  // A size the start screen does not offer is handed over when the town starts; the press is the nearest smaller one.
  if (!(await sees(PRESS.people(people), 300, dialog))) {
    if (args.plan === 'two-ui') throw new Error(`${people} people must be selectable in Setup`)
    await ask('people', people)
    await press('people 100', PRESS.people(100), dialog)
  } else await press(`people ${people}`, PRESS.people(people), dialog)
  await tab('chooseYears')
  await press(`years ${years}`, PRESS.years(years), dialog)
  await nap(300)
  await picture(second ? 'second-plan' : 'plan')
  const old = await page.evaluate(() => location.hash)
  await press('begin', PRESS.begin)
  if (second) { // the first one still runs, so it asks
    await where(PRESS.yesStartAnother).waitFor({ state: 'visible', timeout: 4000 })
    await nap(400)
    await picture('start-another')
    await press('yesStartAnother', PRESS.yesStartAnother)
  }
  return old
}
async function arrive(old, ms = 40000) {
  const id = await until('the new town to open', ms, () => page.evaluate((old) => {
    const [a, b] = location.hash.slice(1).split('-')
    return location.hash !== old && a !== 'places' && (a === 'compare' ? b : location.hash.slice(1))
  }, old))
  await page.locator(PRESS.startDialog).waitFor({ state: 'hidden', timeout: 4000 }).catch(() => { throw new Error('the start screen stayed over the new town') })
  await ready()
  await drawn(id)
  return id
}

// Lets a town play for a while and follows everything on it.
async function follow(row, note, id, seconds, { quiet = false } = {}) {
  const a = await state(id), jobs = await ask('jobs', id, a.k)
  await ask('watch', id)
  await nap(seconds * 1000)
  const m = await ask('unwatch'), b = await state(id), now = await ask('jobs', id, b.k)
  row('weeks that went by', `${a.week} to ${b.week}`, 'moving', b.t > a.t + 2)
  row('people who changed what they do', jobs.filter((j, i) => j !== now[i]).length, b.k > a.k ? 'some' : 'no reading in between', b.k === a.k || jobs.some((j, i) => j !== now[i]))
  row('people who went to another place', m.places, 'some', m.places > 0)
  row('shops whose land changed', `${m.landChanged} of ${m.shops}`, 'some', m.landChanged > 0)
  row('longest step of a person in one frame', `${m.far[0]?.v ?? 0}, 999 of 1,000 under ${m.usual} (${m.steps.toLocaleString('en-US')} steps)`, `under ${LIMIT.step}`, m.steps > 0 && (m.far[0]?.v ?? 0) < LIMIT.step)
  note('longest step of a person in 17 ms', m.rate.toFixed(3))
  note('fastest change of land in one frame', `${(m.fastest * 100).toFixed(2)}% of the bank`)
  row('land that moved more than its sales did, in one frame', `${((m.areas[0]?.v ?? 0) * 100).toFixed(2)}% of the bank`, `under ${LIMIT.area * 100}%`, m.areas.length > 0 && m.areas[0].v < LIMIT.area)
  row('furthest a shop building moved in one frame', m.hops[0]?.v ?? 0, `under ${LIMIT.hop}`, m.hops.length > 0 && m.hops[0].v < LIMIT.hop)
  const bad = { people: m.far.filter((v) => v.v >= LIMIT.step), land: m.areas.filter((v) => v.v >= LIMIT.area), buildings: m.hops.filter((v) => v.v >= LIMIT.hop) }
  for (const [k, list] of Object.entries(bad)) if (list.length) note(`${k} that jumped`, JSON.stringify(list.slice(0, 4)))
  if (!quiet) note('frames', `${m.frames}, usually ${m.middle?.toFixed(0)} ms apart, slowest ${m.slowest?.toFixed(0)} ms, ${m.long} over 100 ms`)
  return { a, b }
}

const shut = async () => {
  if (await sees(PRESS.close)) await press('close', PRESS.close); else await page.keyboard.press('Escape')
  await until('the panel to close', 4000, async () => !(await ask('isUp')))
  await nap(500)
}
// Opens something by tapping it on the island.
async function tap(kind) {
  for (let tries = 0; tries < 6; tries++) {
    const at = await ask('spot', kind)
    if (at) {
      await page.mouse.click(at.x, at.y)
      if (await until('a panel', 1200, () => ask('isUp')).catch(() => false)) {
        const p = await ask('panel')
        if (p.kind === kind) return p
        await shut()
      }
    } else {
      // too small to touch from here: come closer, like a person would
      await page.mouse.move(width / 2, height * 0.35)
      for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -240); await nap(40) }
      await nap(700)
    }
  }
  throw new Error(`could not open a ${kind} by tapping`)
}
async function wideAgain() {
  await page.mouse.move(width / 2, height * 0.35)
  for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 240); await nap(20) }
  await nap(600)
}
// While a panel is open the week has to go on. If opening it paused the town, a person presses play.
async function keepGoing(id) {
  const a = await state(id)
  await nap(400)
  if ((await state(id)).t > a.t) return 'by itself'
  if ((await state(id)).on) { // it runs, and only waits for the server
    await until('the weeks to go on', 8000, async () => (await state(id)).t > a.t)
    return 'by itself'
  }
  if (await sees(PRESS.panelPlay)) await press('panelPlay', PRESS.panelPlay); else await page.keyboard.press('Space')
  await until('the weeks to go on', 3000, async () => (await state(id)).t > a.t)
  return 'after pressing play'
}

// People move in and out a moment after a reading, so what does not match is read once more.
async function agree() {
  const p = await ask('panel')
  if (!p.wrong.length) return p
  await nap(700)
  return ask('panel')
}

async function panels(row, note, id) {
  for (const kind of ['shop', 'person', 'home', 'hall']) {
    try {
      let first = await tap(kind)
      if (kind === 'hall') { await press('hallMoney', PRESS.hallMoney); await nap(300) }
      first = await agree()
      const how = await keepGoing(id)
      await picture(`${kind}-open`)
      const from = (await state(id)).k
      await until('the next reading', 9000, async () => (await state(id)).k > from)
      const later = await agree()
      row(`${kind}: says what the town says`, `week ${first.week}: ${first.value}, week ${later.week}: ${later.value}`, 'the same', !first.wrong.length && !later.wrong.length)
      for (const w of new Set([...first.wrong, ...later.wrong])) note(`${kind}: wrong`, `${w}. It says: ${later.says}`)
      note(`${kind}: weeks went on`, how)
      await shut()
      await wideAgain()
      const t = (await state(id)).t
      await nap(500)
      if ((await state(id)).t === t) { await press('play', PRESS.play); note(`${kind}: after closing`, 'the town was paused') }
    } catch (e) {
      row(`${kind}: opens and closes`, e.message.split('\n')[0], 'yes', false)
      await picture(`trouble-${kind}`)
      if (await ask('isUp')) await shut().catch(() => {})
    }
  }
}

async function unchanged(row, what, id, then) {
  const apart = await ask('landApart', then.land, await ask('land', id)), same = (await ask('history', id, then.k)) === then.sum
  row(what, `${same ? 'same' : 'OTHER'} people and shops, land ${(apart * 100).toFixed(2)}% apart`, `the same, land under ${LIMIT.same * 100}%`, same && apart < LIMIT.same)
}
// Waits until the land has reached the week on the slider.
async function landed(id) {
  const t0 = Date.now()
  await until('the land to reach its week', 15000, async () => (await ask('landBehind', id)) < 0.01)
  return `${((Date.now() - t0) / 1000).toFixed(1)} s`
}
async function past(row, note, id) {
  // there has to be something to look back at
  // A slow PC may take its time over it, as long as the weeks keep coming.
  let seen = -1, since = Date.now()
  await until('some weeks to look back at', 120000, async () => {
    const { t } = await state(id)
    if (t > seen) [seen, since] = [t, Date.now()]
    if (Date.now() - since > 25000) throw new Error(`no new week for 25 s after week ${t.toFixed(1)}`)
    return t >= 24
  })
  const box = await where(PRESS.track).boundingBox(), y = box.y + box.height / 2
  const before = await state(id), end = before.horizon - 1
  const x = (t) => box.x + (t / end) * box.width
  await page.mouse.move(x(before.t), y)
  await page.mouse.down()
  await page.mouse.move(x(before.t * 0.5), y, { steps: 12 })
  await page.mouse.up()
  await nap(300)
  note('land reached the week after', await landed(id))
  const a = await state(id), sum = await ask('history', id, a.k), land = await ask('land', id)
  row('dragged back', `week ${before.week} to ${a.week}`, 'earlier', a.t < before.t - 2)
  await picture('looking-back')
  await nap(2500)
  const b = await state(id)
  row('the week stays where it was put', `${a.week}, then ${b.week}`, 'the same', a.t === b.t)
  await unchanged(row, 'nothing before it changed', id, { k: a.k, sum, land })
  await press('live', PRESS.live)
  await nap(700)
  const c = await state(id)
  row('Go live', `week ${c.week} of ${Math.floor(c.seen)}`, 'the newest week', c.seen - c.t < 1.5 && c.t > a.t)
  return { t: a.t, k: a.k, sum, land }
}
// The week looked at before, looked at again much later.
async function samePast(row, note, id, then) {
  const now = await state(id)
  await ask('goTo', then.t)
  await nap(300)
  note('land reached the week after', await landed(id))
  await unchanged(row, `week ${Math.floor(then.t)} looked at again from week ${now.week}`, id, then)
  await ask('goTo', now.t)
}

async function rule(row, note, id) {
  const line = async () => ((await sees(PRESS.underName)) ? (await where(PRESS.underName).innerText()).trim() : 'nothing')
  const before = await line()
  await tap('hall')
  // side by side, either town hall can be the one that opened
  const shown = await page.evaluate(() => location.hash.slice(1).split('-').slice(1))
  id = await page.evaluate(() => window.__eco.sel?.id) ?? id
  const other = shown.find((x) => x !== id), others = other && (await state(other)).pol?.[RULE.lever]
  const a = await state(id), had = wire.applied.length
  // a town that starts with this rule at its highest gets the lowest instead
  const from = a.pol?.[RULE.lever], down = from === RULE.value
  for (const [name, target, key] of RULE.steps) {
    if (key) await where(target).press(down ? RULE.back : key); else await press(name, target)
    await nap(350)
  }
  await picture('rule-draft')
  await press('RULE.apply', RULE.apply)
  const asked = await state(id)
  await picture('rule-waiting')
  if ((await state(id)).t === asked.t) await keepGoing(id)
  const b = await until('the rule to be in force', 25000, async () => { const s = await state(id); return s.pol?.[RULE.lever] !== from && s.mine > a.mine && s.rules > a.rules && s })
  row('a new rule is in force', `${RULE.lever} ${from} to ${b.pol[RULE.lever]}`, down ? `not ${from}` : RULE.value, down || b.pol[RULE.lever] === RULE.value)
  row('shown weeks it took', (b.ruleWeek - asked.t).toFixed(1), `at most ${LIMIT.ruleWeeks}`, b.ruleWeek - asked.t <= LIMIT.ruleWeeks)
  if (!(await state(id)).on) await keepGoing(id)
  await until('the week of the new rule', 15000, async () => (await state(id)).t >= b.ruleWeek)
  row('receipts from the server', wire.applied.length - had, 'one', wire.applied.length === had + 1)
  row('it is in the list of decisions', b.mine - a.mine, 'one more', b.mine === a.mine + 1)
  if (other) { const now = (await state(other)).pol?.[RULE.lever]; row('the other town keeps its own rules', `${others}, then ${now}`, 'the same', now === others) }
  await picture('rule-in-force')
  await shut()
  if (!other) {
    await until('the line under the name', 3000, async () => SAYS.changed.test(await line())).catch(() => {})
    const after = await line()
    row('the line under the name of the town', `"${before}", then "${after}"`, 'changed since, only after the rule', !SAYS.changed.test(before) && SAYS.changed.test(after))
    await picture('changed-since')
  }
}

const heap = async () => {
  await page.evaluate(() => { for (let i = 0; i < 3; i++) window.gc?.() })
  return page.evaluate(() => performance.memory.usedJSHeapSize / 2 ** 20)
}
async function rounds(row, note, id) {
  if ((await state(id)).on) await press('play', PRESS.play) // hold the weeks, so only the panels can add anything
  const size = [], nodes = [], panels = [], d0 = await page.evaluate(() => window.__drawings())
  for (let i = 0; i < 10; i++) {
    await tap(i % 2 ? 'hall' : 'shop')
    await shut()
    if (i === 1 || i === 5 || i === 9) {
      size.push(await heap())
      const [all, panel] = await page.evaluate(() => [document.querySelectorAll('*').length, document.querySelectorAll('#sheet *').length])
      nodes.push(all)
      panels.push(panel)
    }
  }
  const d1 = await page.evaluate(() => window.__drawings()), grew = size[2] - size[0]
  row('memory after 2, 6 and 10 rounds', size.map((v) => v.toFixed(1)).join(', ') + ' MB', `at most ${LIMIT.heapMB} MB more`, grew <= LIMIT.heapMB)
  row('parts on the page', nodes.join(', '), 'steady', nodes[2] <= nodes[0] + 40)
  note('parts inside the closed panel at each sample', panels.join(', '))
  row('3D drawings', `${d0.made} made, ${d0.alive} alive, then ${d1.made} and ${d1.alive}`, 'steady', d1.made === d0.made && d1.alive === d0.alive)
  await press('play', PRESS.play)
}

async function away(row, note, id) {
  const d0 = await page.evaluate(() => window.__drawings()), a = await state(id), hash = await page.evaluate(() => location.hash.slice(1))
  await view('places')
  await nap(900)
  await picture('places-meanwhile')
  if (await sees(PRESS.place(RECORDED.name))) await press('a recorded town', PRESS.place(RECORDED.name)); else await page.evaluate((h) => { location.hash = h }, RECORDED.id)
  await until('the recorded town', 5000, async () => (await ask('here')) === RECORDED.id)
  await drawn(RECORDED.id)
  await nap(700)
  await picture('recorded-town')
  // compare is not offered inside a town, so it goes by Places like a person has to
  if (!(await sees(PRESS.nav('compare')))) await view('places')
  await view('compare')
  await nap(1200)
  await picture('compare')
  if (a.name && args.plan !== 'recorded') {
    await view('places')
    await nap(900)
    if (await sees(PRESS.place(a.name))) await press('my own town', PRESS.place(a.name))
    else row('my own town is among the places', 'no', 'yes', false)
    await nap(500)
  }
  await page.evaluate((h) => { location.hash = h }, hash)
  await drawn(id)
  await nap(900)
  const b = await state(id)
  row('came back to the town', `left in week ${a.week}, back in week ${b.week}`, 'no week lost', b.has >= a.has && b.t >= a.t - 1)
  if (!(await state(id)).on) await press('play', PRESS.play)
  await until('the weeks to go on', 8000, async () => (await state(id)).t > b.t + 1)
  row('it goes on', `week ${(await state(id)).week}`, 'moving', true)
  const d1 = await page.evaluate(() => window.__drawings())
  row('3D drawings alive', `${d0.alive}, then ${d1.alive}`, 'no more than before', d1.alive <= d0.alive)
}

// The live button only answers while looking back; otherwise it is play that starts the weeks again.
async function play() {
  if (await where(PRESS.live).isEnabled()) await press('live', PRESS.live); else await press('play', PRESS.play)
}

// A card that is open when the town finishes stays usable, and what is said about the end waits for it or stands beside it.
async function cardAtTheEnd(row, note, id) {
  await until('the end to be near', 240000, async () => { const s = await state(id); return s.t > s.horizon - 14 })
  await ask('hurry', 1)
  await tap('shop')
  note('a card open: weeks went on', await keepGoing(id))
}
async function closeAtTheEnd(row) {
  await nap(1500)
  const { kind } = await ask('panel'), said = await ask('onTop', PRESS.message)
  await picture('finished-with-a-card')
  row('a card open at the end: its close button can be pressed', (await ask('onTop', PRESS.close)) ? 'yes' : 'covered', 'yes', kind === 'shop' && (await ask('onTop', PRESS.close)))
  const wideOne = width >= 900
  row('a card open at the end: the message', said ? 'is there' : 'waits', wideOne ? 'is there' : 'waits', said === wideOne)
  await shut()
  row('the card closes, and the message shows', await until('the message', 4000, () => ask('onTop', PRESS.message)).then(() => 'yes', () => 'no message'), 'yes', await ask('onTop', PRESS.message))
}
async function finish(row, note, id, then, card = false) {
  const a = await state(id)
  if (!a.on) await play()
  await ask('hurry', 8)
  if (card) await cardAtTheEnd(row, note, id)
  // The server sets the pace here, and a busy computer can halve it. So the wait goes on for as long as weeks keep coming.
  let far = a.t, since = Date.now()
  const b = await until('the last week', 240000, async () => {
    const s = await state(id)
    if (s.t > far + 0.5) { far = s.t; since = Date.now() }
    if (Date.now() - since > 25000) throw new Error(`the town stood still at week ${s.week + 1} for 25 s, the server had sent week ${wire.tick}`)
    return s.t >= s.horizon - 1.01 && s
  })
  await ask('hurry', 1)
  row('played to the end', `week ${b.week + 1}`, `week ${a.horizon}`, b.week + 1 >= a.horizon - 1)
  if (card) await closeAtTheEnd(row)
  const turn = await ask('turnover', id, 2, b.k)
  row('shops over the whole run', `${turn.opened} opened, ${turn.closed} closed`, 'some opened', turn.opened > 0)
  // A quiet town may keep all of its shops, so what counts is what the server said. A shop shows as closed from the next reading on.
  const nth = +(/x(\d+)$/.exec(id)?.[1] ?? 0), sent = [...wire.closed].filter(([k, week]) => +k.split(' ')[0] === nth && week <= b.k * 4).length
  if (nth) row('shops closed, against what the server said', `${turn.closed}, the server said ${sent}`, 'the same', turn.closed === sent)
  else row('shops that closed', turn.closed, 'some', turn.closed > 0)
  await picture('finished')
  await nap(1200)
  await picture('finished-settled')
  if (then) await samePast(row, note, id, then)
  return b
}
async function another(row, note, id, b) {
  await press('addYear', PRESS.addYear)
  const c = await until('the extra year', 15000, async () => { const s = await state(id); return s.horizon > b.horizon && s })
  row('a year was added', `${b.horizon} to ${c.horizon} weeks`, '52 more', c.horizon === b.horizon + 52)
  if (!c.on) await play()
  const d = await until('weeks of the new year', 25000, async () => { const s = await state(id); return s.t > b.horizon + 6 && s })
  row('it goes on', `week ${d.week + 1}`, `past week ${b.horizon}`, true)
  await picture('extra-year')
}

// ---- the run
try {
  const card = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2'), more = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl ? gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : 'none'
  })
  row('browser', 'graphics card', card, 'a real one', !/swiftshader|llvmpipe|basic render|warp|none/i.test(card))
  let id = null, then = null
  const opened = await part('places', async () => {
    await page.goto(address(args.url), { waitUntil: 'load', timeout: 30000 })
    await ready()
    await nap(900)
    await picture('places')
  })
  if (opened && args.plan === 'recorded') {
    id = RECORDED.id
    await part('the town opens', async (row) => {
      if (await sees(PRESS.place(RECORDED.name))) await press('a recorded town', PRESS.place(RECORDED.name)); else await page.evaluate((h) => { location.hash = h }, id)
      await until('the town', 5000, async () => (await ask('here')) === id)
      await drawn(id)
      await nap(1200)
      await cameUp()
      await picture('town')
      if (!(await state(id)).on) await press('play', PRESS.play)
      row('it plays', (await state(id)).week, 'a week', true)
    })
  } else if (opened) {
    const born = await part('starting a town', async (row, note) => {
      const old = await begin(plan)
      if (args.plan === 'full') {
        await until('the server to be full', 15000, async () => SAYS.full.test(await shownText()))
        await picture('server-full')
        row('says the server is full', 'yes', 'yes', true)
        await press('tryAgain', PRESS.tryAgain, page.locator(PRESS.startDialog))
        await until('another try', 5000, () => wire.sockets > 1)
        row('tried again', `${wire.sockets} connections`, 'more than 1', true)
      }
      const t0 = Date.now()
      id = await arrive(old)
      const s = await state(id)
      note('waited for the town', `${((Date.now() - t0) / 1000).toFixed(1)} s`)
      row('people', s.n, plan.people, s.n === plan.people)
      row('length', `${s.horizon} weeks`, plan.years * 52, s.horizon === plan.years * 52)
      row('connections', wire.sockets, plan.towns, args.plan === 'full' || wire.sockets === plan.towns)
      await cameUp()
      await picture('town')
    })
    if (!born) id = null
  }
  if (id) {
    await part('the town lives', async (row, note) => {
      if (args.plan !== 'recorded') await until('a few weeks', 30000, async () => (await state(id)).t > 14)
      const { b } = await follow(row, note, id, 12)
      if (wire.frames) row('the server stays just ahead', `week ${wire.tick} sent, week ${b.week + 1} shown`, 'at most 12 ahead', wire.tick - b.week - 1 <= 12)
      await picture('town-later')
    })
    if (args.plan === 'one' || args.plan === 'recorded') {
      if (args.plan === 'one') await part('a new rule', (r, n) => rule(r, n, id))
      await part('looking inside', (r, n) => panels(r, n, id))
      await part('looking back', async (r, n) => { then = await past(r, n, id) })
      await part('ten rounds', (r, n) => rounds(r, n, id))
      await part('going elsewhere', (r, n) => away(r, n, id))
      let end = null
      await part('the end', async (r, n) => { end = await finish(r, n, id, then, args.plan === 'one') })
      if (args.plan === 'one' && end) {
        await part('another year', (r, n) => another(r, n, id, end))
        await part('a second town', async (row) => {
          await view('places')
          await nap(600)
          const next = await arrive(await begin({ towns: 1, people: 100, years: 1 }, { second: true }))
          row('another town opened', next, `not ${id}`, next !== id)
          await until('its weeks', 20000, async () => (await state(next)).t > 14)
          row('it runs', `week ${(await state(next)).week}`, 'moving', true)
          await cameUp()
          await picture('second-town')
          const s = await state(id)
          row('the first one can still be looked at', `${Math.floor(s.has) + 1} weeks`, 'all of them', s.has >= end.horizon - 1)
        })
      }
    } else if (args.plan === 'two' || args.plan === 'two-ui') {
      await part('a new rule', (r, n) => rule(r, n, id))
      await part('side by side', async (row) => {
        await nap(500)
        const both = await page.evaluate(() => location.hash.slice(1).split('-'))
        row('both towns are on screen', both.join(' '), 'compare and two towns', both[0] === 'compare' && both.length >= 3)
        if (args.plan === 'two-ui') {
          const setups = wire.setups.map((message) => message.config ?? message)
          const shown = setups.map((setup) => [setup.num_households, setup.payment_sequence])
          row('both setup messages use the selected size and sequence', JSON.stringify(shown), '100 and income_first in each town',
            setups.length === 2 && setups.every((setup) => setup.num_households === 100 && setup.payment_sequence === 'income_first'))
          row('both towns start from the same seed', setups.map((setup) => setup.seed).join(', '), 'the same seed',
            setups.length === 2 && Number.isInteger(setups[0].seed) && setups[0].seed === setups[1].seed)
        }
      })
      await part('looking back', async (r, n) => { then = await past(r, n, id) })
      await part('the end', (r, n) => finish(r, n, id, then))
    } else if (args.plan === 'big') {
      await part('looking inside', (r, n) => panels(r, n, id))
      await part('looking back', async (r, n) => { then = await past(r, n, id) })
      await part('ten rounds', (r, n) => rounds(r, n, id))
    } else if (args.plan === 'lost') {
      await part('the connection drops', async (row, note) => {
        const a = await state(id), sum = await ask('history', id, a.k)
        await cut()
        await until('it to say so', 30000, async () => SAYS.lost.test(await shownText()))
        await nap(600)
        await picture('connection-lost')
        const b = await state(id)
        row('it says so', 'yes', 'yes', true)
        row('the weeks it had are still there', `${Math.floor(b.has) + 1} weeks`, `at least ${Math.floor(a.has) + 1}`, b.has >= a.has && (await ask('history', id, a.k)) === sum)
        await past(row, note, id)
        row('there is something to do about it', await sees(PRESS.tryAgain), 'a button', await sees(PRESS.tryAgain))
      })
    }
  }
} catch (e) {
  row('the check itself', 'finished', e.stack?.split('\n').slice(0, 2).join(' ') ?? e, 'no trouble', false)
} finally {
  const few = (list) => [...new Set(list)].slice(0, 5).join(' | ')
  row('browser', 'errors on the page', errors.length ? `${errors.length}: ${few(errors)}` : 0, 'none', !errors.length)
  row('browser', 'requests that failed', failed.length ? `${failed.length}: ${few(failed)}` : 0, 'none', !failed.length)
  await browser.close()
}

const cell = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s).padEnd(n)
const bad = rows.filter((r) => r.ok === false).length, good = rows.filter((r) => r.ok).length
console.log(`\n${cell('', 5)}${cell('part', 21)}${cell('what', 46)}${cell('measured', 62)}wanted`)
for (const r of rows) console.log(`${cell(r.ok == null ? '' : r.ok ? 'ok' : 'FAIL', 5)}${cell(r.part, 20)} ${cell(r.what, 45)} ${cell(r.got, 61)} ${r.want}`)
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ plan: args.plan, at: args.at, seconds: Math.round((Date.now() - began) / 1000), rows }, null, 1))
console.log(`\n${good} fine, ${bad} failed, ${Math.round((Date.now() - began) / 1000)} s. Pictures: ${out}`)
process.exitCode = bad ? 1 : 0
