// Starts everything a live town needs on free ports, runs live.mjs against it, and stops it all again.
//
//   node scripts/island/proof/start.mjs --plan one,two,lost,full,big,recorded [--at 390x844,1280x800] [--out <folder>]
//   node scripts/island/proof/start.mjs --plan recorded --with prototype
//   node scripts/island/proof/start.mjs --with made-up --stay [-- --speed 5]     only start, until Ctrl+C (or --stay-for <seconds>)
//
// Several plans, or "all", run one after another in one go, and a plan that fails does not stop the next.
// one and two use the real server, big, lost and full the made-up one, and recorded whichever is up. --with
// picks one for all: real, made-up, prototype, or none for the app without a server.
// Anything after -- goes to the made-up server. PYTHON says which Python runs the real one.
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const HERE = import.meta.dirname, APP = path.resolve(HERE, '../../..'), REPO = path.resolve(APP, '..')
const cutAt = process.argv.indexOf('--')
const mine = process.argv.slice(2, cutAt < 0 ? undefined : cutAt), extra = cutAt < 0 ? [] : process.argv.slice(cutAt + 1)
const { values: args } = parseArgs({
  args: mine,
  options: {
    plan: { type: 'string', default: 'one' }, with: { type: 'string' }, at: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' },
    stay: { type: 'boolean', default: false }, 'stay-for': { type: 'string' },
  },
})
const ALL = ['one', 'two', 'lost', 'full', 'big', 'recorded']
const plans = args.plan === 'all' ? ALL : args.plan.split(','), sizes = (args.at ?? '390x844').split(',')
const stop = (why) => { console.error(why); process.exit(2) }
if (args.with && !['real', 'made-up', 'prototype', 'none'].includes(args.with)) stop('--with is real, made-up, prototype or none')
for (const plan of plans) if (!ALL.includes(plan)) stop(`--plan is all, or some of ${ALL.join(',')}`)
if (plans.includes('big') && args.with && args.with !== 'made-up') stop('10,000 people only run against the made-up server')
const serverOf = (plan) => args.with ?? ({ one: 'real', two: 'real' }[plan] ?? 'made-up')

const nap = (ms) => new Promise((done) => setTimeout(done, ms))
const freePort = () => new Promise((done, no) => {
  const s = net.createServer().once('error', no)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) })
})
const listens = (port) => new Promise((done) => {
  const s = net.connect(port, '127.0.0.1')
  s.once('connect', () => { s.destroy(); done(true) }).once('error', () => done(false))
})

const running = []
function run(name, command, argv, options) {
  const child = spawn(command, argv, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32', ...options })
  const said = []
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { said.push(String(d)); if (said.length > 60) said.shift() })
  child.once('error', (e) => { said.push(e.message); child.gone = true })
  child.once('exit', () => { child.gone = true })
  running.push(child)
  return { child, async up(port, ms) {
    for (const end = Date.now() + ms; !(await listens(port)); await nap(150)) {
      if (child.gone || Date.now() > end) throw new Error(`${name} did not start.\n${said.join('').slice(-1500)}`)
    }
    console.log(`${name} is on port ${port}`)
  } }
}
function stopAll() {
  for (const child of running.splice(0)) {
    if (child.gone || !child.pid) continue
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    else try { process.kill(-child.pid, 'SIGTERM') } catch { /* it has already gone */ }
  }
}
process.on('exit', stopAll)
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(s, () => process.exit(130))

async function prototype() {
  const from = path.join(APP, 'island-source'), kinds = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8' }
  const site = http.createServer((q, a) => {
    const file = path.join(from, path.basename(new URL(q.url, 'http://x').pathname) || 'index.html')
    if (!fs.existsSync(file)) return a.writeHead(q.url === '/favicon.ico' ? 204 : 404).end()
    a.writeHead(200, { 'content-type': kinds[path.extname(file)] ?? 'application/octet-stream' })
    fs.createReadStream(file).pipe(a)
  })
  await new Promise((done) => site.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${site.address().port}/index.html`
}

async function app(server) {
  const env = { ...process.env }, waits = []
  if (server !== 'none') {
    const port = await freePort()
    if (server === 'real') {
      const python = process.env.PYTHON ?? 'python'
      waits.push(run('The real server', python, ['-m', 'uvicorn', 'backend.server:app', '--host', '127.0.0.1', '--port', String(port)], { cwd: REPO }).up(port, 60000))
    } else {
      const file = path.resolve(HERE, '../made-up-server.mjs')
      if (!fs.existsSync(file)) throw new Error('scripts/island/made-up-server.mjs is not here yet')
      waits.push(run('The made-up server', process.execPath, [file, '--port', String(port), ...extra], { cwd: APP }).up(port, 20000))
    }
    // src/socketUrl.js uses this address before the page's own /ws, which the dev server sends to port 8002.
    env.VITE_WS_URL = `ws://127.0.0.1:${port}/ws`
  }
  const port = await freePort()
  waits.push(run('The app', process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: APP, env }).up(port, 40000))
  await Promise.all(waits)
  return `http://127.0.0.1:${port}/`
}

const open = async (server) => {
  const url = server === 'prototype' ? await prototype() : await app(server)
  console.log(`Open ${url}${server === 'prototype' ? '' : '?view=island'}`)
  return url
}
const results = []
if (args.stay || args['stay-for']) {
  try { await open(args.with ?? 'made-up') } catch (e) { stop(e.message) }
  if (args['stay-for']) { await nap(args['stay-for'] * 1000); process.exit(0) }
  await new Promise(() => { setInterval(() => {}, 1 << 30) })
}
// One server at a time: all its plans, then it goes and the next one comes.
for (const server of [...new Set(plans.map(serverOf))]) {
  const mineNow = plans.filter((plan) => serverOf(plan) === server).flatMap((plan) => sizes.map((at) => [plan, at]))
  let url = null, why = ''
  try { url = await open(server) } catch (e) { why = e.message; console.error(why) }
  for (const [plan, at] of mineNow) {
    if (!url) { results.push([plan, at, 'did not start']); continue }
    console.log(`\n==== ${plan} at ${at}, ${server} server`)
    const argv = [path.join(HERE, 'live.mjs'), '--url', url, '--plan', plan, '--at', at]
    if (args.only) argv.push('--only', args.only)
    if (args.out) argv.push('--out', path.resolve(args.out, `${plan}-${at}`))
    if (server === 'made-up') argv.push('--made-up')
    const check = spawn(process.execPath, argv, { stdio: 'inherit', detached: process.platform !== 'win32' })
    running.push(check)
    const late = setTimeout(() => { console.error('More than 8 minutes: stopped'); check.kill() }, 480000)
    const code = await new Promise((done) => check.once('exit', (c) => { check.gone = true; done(c ?? 1) }))
    clearTimeout(late)
    results.push([plan, at, code ? 'FAILED' : 'fine'])
  }
  stopAll()
}
console.log(`\n${results.map((r) => r.join('  ')).join('\n')}`)
const code = results.every((r) => r[2] === 'fine') ? 0 : 1
process.exit(code)
