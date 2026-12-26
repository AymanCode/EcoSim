// A stand-in for the simulation server, for building the island without one.
// It speaks the protocol of docs/WEBSOCKET_PROTOCOL.md and docs/ISLAND.md with
// towns made up by made-up-town.mjs, up to 10,000 people at 10 weeks a second.
// No dependencies. From frontend-react/:
//
//   node scripts/island/made-up-server.mjs [--port 8123] [--speed 10]
//
// Then point the app at it, either way:
//   VITE_WS_URL=ws://127.0.0.1:8123/ws npm run dev
//   node scripts/island/made-up-server.mjs --port 8002     (what `npm run dev` proxies /ws to)
//
//   --port <n>       default 8123
//   --speed <n>      weeks a second for each town, default 10 like the real server; 0 goes as fast as it can
//   --drop-at <week> cuts the connection without a goodbye once a town has sent that week
//   --full           turns every town away because the server is full
//   --slow           a week every two seconds, and three seconds to answer SETUP
//
// The tests start it themselves: npx vitest run --maxWorkers=2 scripts/island/made-up.test.mjs
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { ExperimentRegister } from './made-up-rules.mjs'
import { createTown } from './made-up-town.mjs'

const MAX_SESSIONS = 8
const MAX_TEXT = 1048576
const COMMANDS = ['CONFIG', 'EXTEND', 'FINISH', 'RESET', 'SETUP', 'STABILIZERS', 'START', 'STOP', 'TRACK']
const NO_TOWN = 'no active simulation; send SETUP first'
const FINISHED = 'the run is finished; send EXTEND to continue, or START if it finished before its horizon'
const newId = () => randomUUID().replaceAll('-', '')

// ---- WebSocket framing: text messages, ping and close, as RFC 6455 has them

function encodeFrame(opcode, payload) {
  const size = payload.length
  const header = Buffer.alloc(size < 126 ? 2 : size < 65536 ? 4 : 10)
  header[0] = 0x80 | opcode
  if (size < 126) header[1] = size
  else if (size < 65536) {
    header[1] = 126
    header.writeUInt16BE(size, 2)
  } else {
    header[1] = 127
    header.writeBigUInt64BE(BigInt(size), 2)
  }
  return Buffer.concat([header, payload])
}

// Feed it bytes in any pieces; it calls back once per whole frame.
function frameReader(onFrame) {
  let held = Buffer.alloc(0)
  return bytes => {
    held = held.length ? Buffer.concat([held, bytes]) : bytes
    for (;;) {
      if (held.length < 2) return
      let size = held[1] & 0x7f
      let at = 2
      if (size === 126) {
        if (held.length < 4) return
        size = held.readUInt16BE(2)
        at = 4
      } else if (size === 127) {
        if (held.length < 10) return
        size = Number(held.readBigUInt64BE(2))
        at = 10
      }
      const mask = held[1] & 0x80 ? held.subarray(at, at + 4) : null
      if (mask) at += 4
      if (held.length < at + size) return
      const payload = Buffer.from(held.subarray(at, at + size))
      if (mask) for (let i = 0; i < size; i += 1) payload[i] ^= mask[i & 3]
      const first = held[0]
      held = held.subarray(at + size)
      onFrame({ final: Boolean(first & 0x80), opcode: first & 0x0f, payload })
    }
  }
}

function openChannel(socket, { onText, onClose }) {
  let parts = []
  let closed = false
  const end = () => {
    if (closed) return
    closed = true
    onClose()
  }
  const write = (opcode, payload) => (closed || socket.destroyed ? true : socket.write(encodeFrame(opcode, payload)))
  const close = code => {
    const reason = Buffer.alloc(2)
    reason.writeUInt16BE(code)
    write(8, reason)
    socket.end()
    end()
  }
  const read = frameReader(({ final, opcode, payload }) => {
    if (closed) return
    if (opcode === 8) close(payload.length >= 2 ? payload.readUInt16BE(0) : 1000)
    else if (opcode === 9) write(10, payload)
    else if (opcode < 3) {
      parts.push(payload)
      if (!final) return
      const text = Buffer.concat(parts).toString('utf8')
      parts = []
      onText(text)
    }
  })
  socket.on('data', read)
  socket.on('error', end)
  socket.on('close', end)
  return {
    read,
    close,
    // False when the client is behind; `drained` runs once it has caught up.
    text: text => write(1, Buffer.from(text)),
    drained: run => socket.once('drain', run),
    cut: () => {
      end()
      socket.destroy()
    },
  }
}

// ---- one connection, one town

// What the server refuses at SETUP, in the words of its validator (shortened).
function checkSetup(config) {
  const refuse = (field, message) => {
    throw new Error(`1 validation error for SetupConfig\n${field}\n  ${message}`)
  }
  const whole = (field, low, high) => {
    const value = config[field]
    if (value == null) return
    if (!Number.isInteger(value)) refuse(field, 'Input should be a valid integer')
    if (value < low) refuse(field, `Input should be greater than or equal to ${low}`)
    if (value > high) refuse(field, `Input should be less than or equal to ${high}`)
  }
  whole('num_households', 3, 100000)
  whole('num_firms', 1, 1000)
  whole('seed', 0, 2147483647)
  whole('arm_count', 1, 4)
  whole('horizon_ticks', 1, 5200)
  whole('tracked_households', 1, 200)
  whole('people_every', 0, 52)
  if (!['legacy', 'lean', undefined].includes(config.frame_profile)) refuse('frame_profile', "Input should be 'legacy' or 'lean'")
  if (!['legacy', 'income_first', 'income_late', undefined].includes(config.payment_sequence)) {
    refuse('payment_sequence', "Input should be 'legacy', 'income_first' or 'income_late'")
  }
  if ((config.experiment_id == null) !== (config.arm_label == null)) refuse('', 'Value error, experiment_id and arm_label must be given together')
  const rules = config.initial_policy ?? {}
  if (config.payment_sequence !== 'income_first') {
    if (config.payment_food_credit_enabled || rules.food_credit_policy === 'on' || rules.food_credit_weekly_budget) refuse('', 'Value error, grocery credit requires income_first')
    if ('land_tax' in rules) refuse('', 'Value error, the land tax requires income_first')
  }
}

// Each command is a method named after it. What it throws goes back as "<COMMAND> failed: ...", as on the server.
export class Session {
  constructor(channel, options, register) {
    Object.assign(this, { channel, options, register, id: newId(), town: null, running: false, finished: false, queue: [], timer: null, loop: 0, bytes: 0, busyMs: 0 })
    this.stabilizers = { households: true, firms: true, government: true }
    this.send({ type: 'SESSION', sessionId: this.id })
  }

  send(message) {
    return this.channel.text(JSON.stringify(message))
  }

  receive(text) {
    if (text.length > MAX_TEXT) return this.send({ error: 'Payload too large (max 1 MB)' })
    let message
    try {
      message = JSON.parse(text)
    } catch {
      return this.send({ error: 'Invalid JSON' })
    }
    const command = message?.command
    if (!COMMANDS.includes(command)) {
      return this.send({ error: `Unknown command: ${command ?? 'None'}. Valid: ${COMMANDS.join(', ')}`, validCommands: COMMANDS })
    }
    // While SETUP is being slow, later commands wait for it, as they do on the server.
    this.waiting = (this.waiting ?? Promise.resolve()).then(() => this.run(command, message)).catch(error => {
      if (!this.gone) this.send({ error: `${command} failed: ${error.message}` })
    })
    return this.waiting
  }

  run(command, message) {
    return this.gone ? undefined : this[command](message)
  }

  needTown() {
    if (!this.town) throw new Error(NO_TOWN)
    return this.town
  }

  async SETUP({ config = {} }) {
    if (this.running) throw new Error('stop the active run before starting a new scenario')
    this.town = null
    this.register.release(this.id)
    const { wage_tax: wageTax, profit_tax: profitTax, ...rest } = config ?? {}
    const taxes = { ...(wageTax == null ? {} : { wage_tax_rate: wageTax }), ...(profitTax == null ? {} : { profit_tax_rate: profitTax }) }
    const wanted = { ...rest, initial_policy: { ...taxes, ...rest.initial_policy } }
    checkSetup(wanted)
    if (this.options.slow) await new Promise(done => setTimeout(done, 3000))
    if (this.gone) return
    if (wanted.experiment_id != null) {
      const world = Object.entries(wanted).filter(([key]) => (key.startsWith('payment_') && key !== 'payment_food_credit_enabled') || ['num_firms', 'disable_stabilizers', 'disabled_agents'].includes(key))
      this.register.reserve({
        id: wanted.experiment_id, label: wanted.arm_label, count: wanted.arm_count ?? 1, households: wanted.num_households ?? 1000,
        session: this.id, owner: wanted.experiment_owner ?? null, world: JSON.stringify([wanted.seed ?? 0, ...world.sort()]),
      })
    }
    try {
      this.town = createTown(wanted)
    } catch (error) {
      this.register.release(this.id)
      throw error
    }
    Object.assign(this, { finished: false, told: false, queue: [], bytes: 0, busyMs: 0 })
    this.send(this.town.setupComplete())
  }

  START() {
    this.town ??= createTown()
    if (this.atHorizon()) this.told = false // it answers with HORIZON_REACHED again
    else this.finished = false
    this.send({ type: 'STARTED' })
    this.go()
  }

  STOP() {
    this.halt()
    this.applyQueue()
    this.send({ type: 'STOPPED' })
  }

  RESET() {
    this.halt()
    Object.assign(this, { queue: [], told: false, finished: false })
    if (this.town) this.town.tick = 0
    this.send({ type: 'RESET', tick: 0 })
  }

  CONFIG({ config = {} }) {
    const town = this.needTown()
    if (this.finished) throw new Error(FINISHED)
    if (Object.keys(config).some(key => key.startsWith('payment_') || ['paymentSequence', 'paymentCareMode', 'paymentAssistance'].includes(key))) {
      throw new Error('Payment scenario is fixed at SETUP; start a new run to change it')
    }
    const actionId = newId().slice(0, 12)
    if (!this.running) return this.send(town.configure(config, actionId))
    this.queue.push([config, actionId])
    return this.send({ type: 'CONFIG_QUEUED', actionId, tick: town.tick })
  }

  STABILIZERS({ disable_stabilizers: off = false, disabled_agents: agents = [] }) {
    if (this.finished) throw new Error(FINISHED)
    for (const name of Object.keys(this.stabilizers)) this.stabilizers[name] = !(off || agents.includes(name) || agents.includes('all'))
    this.send({ type: 'STABILIZERS_UPDATED', state: { ...this.stabilizers } })
  }

  TRACK({ action, householdId }) {
    this.send(this.needTown().track(action, householdId))
  }

  FINISH() {
    const town = this.needTown()
    this.halt()
    const drained = this.applyQueue()
    this.finished = true
    this.send({ type: 'FINISHED', tick: town.tick, analysisReady: false, runId: null, drained })
  }

  EXTEND({ ticks = 52 }) {
    const town = this.needTown()
    if (!Number.isInteger(ticks) || ticks < 1 || ticks > 5200) throw new Error('EXTEND ticks must be between 1 and 5200')
    town.horizon = (town.horizon ?? town.tick) + ticks
    Object.assign(this, { finished: false, told: false })
    this.send({ type: 'EXTENDED', horizonTick: town.horizon, tick: town.tick, resumed: true })
    this.go()
  }

  atHorizon() {
    return this.town.horizon != null && this.town.tick >= this.town.horizon
  }

  applyQueue() {
    const queue = this.queue.splice(0)
    for (const [config, actionId] of queue) this.send(this.town.configure(config, actionId))
    return queue.length
  }

  halt() {
    this.running = false
    clearTimeout(this.timer)
  }

  go() {
    if (this.running) return
    this.running = true
    this.dueAt = Date.now()
    // Each START has its own loop: one still waiting for a slow client must not wake up beside it.
    const loop = (this.loop += 1)
    this.timer = setTimeout(() => this.week(loop), 0)
  }

  week(loop) {
    if (!this.running || loop !== this.loop) return
    this.applyQueue()
    if (this.atHorizon()) {
      this.running = false
      if (!this.told) this.send({ type: 'HORIZON_REACHED', tick: this.town.tick })
      this.told = true
      return
    }
    const started = performance.now()
    const frame = this.town.step()
    frame.frameBytesPrev = this.bytes
    frame.serializeMsPrev = this.busyMs
    frame.metrics.tickComputeMs = performance.now() - started
    frame.logs[0].txt = `Tick ${frame.tick} completed in ${(frame.metrics.tickComputeMs / 1000).toFixed(2)}s (${Math.round(frame.metrics.tickComputeMs)} ms).`
    const packing = performance.now()
    const text = JSON.stringify(frame)
    this.busyMs = performance.now() - packing
    this.bytes = Buffer.byteLength(text)
    let clear = this.channel.text(text)
    if (this.town.peopleDue()) clear = this.send(this.town.people())
    if (frame.tick === this.options.dropAt) return this.channel.cut()

    const { slow, speed } = this.options
    const gap = slow ? 2000 : speed > 0 ? 1000 / speed : 0
    this.dueAt = Math.max(Date.now(), this.dueAt + gap)
    const next = () => {
      if (this.running && loop === this.loop) this.timer = setTimeout(() => this.week(loop), Math.max(0, this.dueAt - Date.now()))
    }
    if (clear) next()
    else this.channel.drained(next)
  }

  end() {
    this.gone = true
    this.halt()
    this.register.release(this.id)
  }
}

// Starts it and resolves to { port, url, sessions, close }. Port 0 takes any free one.
export function startServer({ port = 8123, speed = 10, dropAt = null, full = false, slow = false } = {}) {
  const register = new ExperimentRegister()
  const sessions = new Set()
  const sockets = new Set()
  const http = createServer((request, response) => {
    const healthy = request.url === '/health'
    response.writeHead(healthy ? 200 : 404, { 'content-type': 'application/json' })
    response.end(JSON.stringify(healthy ? { status: 'ok', version: '2.0.0' } : { detail: 'Not Found' }))
  })
  http.on('upgrade', (request, socket, head) => {
    const key = request.headers['sec-websocket-key']
    if (!key || request.url.split('?')[0] !== '/ws') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.setNoDelay(true)
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    let session = null
    const channel = openChannel(socket, {
      onText: text => session?.receive(text),
      onClose: () => {
        session?.end()
        sessions.delete(session)
      },
    })
    if (full || sessions.size >= MAX_SESSIONS) {
      channel.text(JSON.stringify({ error: `Maximum active simulation sessions reached (${MAX_SESSIONS})` }))
      channel.close(1013)
      return
    }
    session = new Session(channel, { speed, dropAt, slow }, register)
    sessions.add(session)
    if (head.length) channel.read(head)
  })
  return new Promise((resolve, reject) => {
    http.once('error', reject)
    http.listen(port, '127.0.0.1', () => {
      const { port: taken } = http.address()
      resolve({
        port: taken,
        url: `ws://127.0.0.1:${taken}/ws`,
        sessions,
        close: () => new Promise(done => {
          for (const socket of sockets) socket.destroy()
          http.close(done)
        }),
      })
    })
  })
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '8123' }, speed: { type: 'string', default: '10' }, 'drop-at': { type: 'string' },
      full: { type: 'boolean', default: false }, slow: { type: 'boolean', default: false },
    },
  })
  const number = (name, low) => {
    const value = Number(values[name])
    if (!(value >= low)) throw new Error(`--${name} needs a number of at least ${low}`)
    return value
  }
  const server = await startServer({
    port: number('port', 0), speed: number('speed', 0), dropAt: values['drop-at'] === undefined ? null : number('drop-at', 1),
    full: values.full, slow: values.slow,
  })
  console.log(`Made-up towns at ${server.url}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
