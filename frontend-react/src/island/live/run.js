// Runs the simulation just ahead of the screen (docs/ISLAND.md, "Live towns"). The sockets, the commands and
// keeping two to four towns in step are the Run screen's (src/next/live/experiment.js); this adds the towns the
// island draws, and stops the server when it gets too far ahead of the week being shown.
import { isFrame } from '../../next/data/session.js'
import { newExperimentId, ownerId, resolveSocketUrl } from '../../next/live/endpoint.js'
import { createExperiment } from '../../next/live/experiment.js'
import { setupConfigs, TOWN_LABELS } from '../../next/live/plan.js'
import { PEOPLE_EVERY } from '../codes.js'
import { createLiveTown } from './town.js'

// Weeks between the screen and the server: held above the first, let go again below the second. A reading comes
// every 4 weeks, so letting go under 4 always leaves the next one on its way before the screen needs it.
export const HOLD_OVER = 8
export const LET_GO_UNDER = 4
const LAND_MS = 4

const FORMS = ['home', 'verity', 'quill', 'brack']

const SAYS = {
  full: 'The server is busy with other towns. Try again in a few minutes.',
  unreachable: 'We could not reach the server. Check your connection and try again.',
  dropped: 'The connection closed before the town was ready. Try again.',
  setup: 'The server could not set up this town. Change its settings and try again.',
  lost: 'The connection was lost. You can still look back at the weeks you have.',
  crashed: 'The server had a problem and the town stopped. You can still look back at the weeks you have.',
  unreadable: 'The server sent something this page could not read. Start the town again.',
}

// `run.message` is the sentence that goes with 'lost' and 'failed', and null otherwise. `run.error` keeps the
// technical reason. `onChange(run)` is called after every server message and every command.
export function startRun(plan, {
  onChange, WebSocketImpl = globalThis.WebSocket, url = resolveSocketUrl(), createLandPlan,
} = {}) {
  const full = {
    ...plan,
    peopleEvery: PEOPLE_EVERY,
    towns: plan.towns.map((town, i) => ({ ...town, label: town.label ?? TOWN_LABELS[i] })),
  }
  const experimentId = newExperimentId()
  const owner = ownerId()
  const setups = setupConfigs(full, { experimentId, owner })
  const towns = full.towns.map((town, i) => createLiveTown({
    id: town.id ?? `live1x${i + 1}`,
    name: town.name ?? town.label,
    rule: town.rule ?? '',
    form: town.form ?? FORMS[i],
    setup: setups[i],
    createLandPlan,
    unhurried: true,
  }))
  const ticks = towns.map(() => 0)
  let week = 0 // the week on screen
  let holding = false
  let closed = false
  let working = null // the land of a new reading, worked out between frames
  let wantsMore = false // asked for more weeks after the end

  const run = {
    towns,
    state: 'connecting',
    message: null,
    error: null,
    shown(t) {
      if (!Number.isFinite(t) || t === week) return
      week = t
      keepNear()
    },
    pause: () => experiment.pause(),
    resume: () => experiment.resume(),
    setRules: (i, changes) => experiment.configure(i, changes),
    extend(weeks) {
      wantsMore = true
      experiment.extend(weeks)
    },
    finish: () => experiment.finish(),
    close() {
      closed = true
      clearTimeout(working)
      experiment.close()
    },
  }

  function keepNear() {
    if (closed) return
    const ahead = ticks.filter((_, i) => !towns[i].done).map(tick => tick - 1 - week)
    if (!ahead.length) return
    // The one furthest ahead decides when to stop and the one furthest behind when to go: the screen can only
    // show weeks that every town has.
    const next = holding ? Math.min(...ahead) >= LET_GO_UNDER : Math.max(...ahead) > HOLD_OVER
    if (next === holding) return
    holding = next
    experiment.hold(holding)
  }

  // A few milliseconds at a time, so that the island keeps moving while a reading comes in.
  function workOn() {
    working = null
    if (closed) return
    const before = towns.map(town => town.live)
    const ready = towns.map(town => town.work(LAND_MS)).every(Boolean)
    if (!ready) working = setTimeout(workOn, 8)
    if (towns.some((town, i) => town.live !== before[i])) onChange?.(run)
  }

  function fail(kind, detail) {
    run.state = kind === 'lost' || kind === 'crashed' ? 'lost' : 'failed'
    run.message = SAYS[kind]
    run.error = detail
  }

  function follow({ phase, error }) {
    if (closed) return
    const done = towns.every(town => town.done)
    if (phase === 'failed' || (phase === 'lost' && (!done || wantsMore))) {
      fail(error.kind, error.message || error.kind)
    } else if (done) {
      run.state = 'done' // a connection that drops after the last week takes nothing away
    } else {
      run.state = phase === 'connecting' || phase === 'paused' ? phase : 'running'
      keepNear()
    }
    onChange?.(run)
  }

  const experiment = createExperiment({
    plan: full, url, experimentId, owner, WebSocketImpl,
    onChange: follow,
    onMessage(i, message) {
      try {
        towns[i].ingest(message)
      } catch (reason) {
        fail('unreadable', String(reason?.message ?? reason))
        run.close()
        onChange?.(run)
        return
      }
      if (working === null && !towns[i].work(0)) working = setTimeout(workOn, 0)
      if (isFrame(message)) ticks[i] = Math.max(ticks[i], message.tick)
      if (message.type === 'EXTENDED') wantsMore = false
    },
  })
  experiment.connect()
  return run
}
