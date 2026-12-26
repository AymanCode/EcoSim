// Runs the simulation just ahead of the screen (docs/ISLAND.md, "Live towns"). The sockets, the commands and
// keeping two to four towns in step are the Run screen's (src/next/live/experiment.js); this adds the towns the
// island draws, and stops the server when it gets too far ahead of the week being shown.
import { isFrame } from '../../next/data/session.js'
import { newExperimentId, ownerId, resolveSocketUrl } from '../../next/live/endpoint.js'
import { createExperiment } from '../../next/live/experiment.js'
import { setupConfigs, TOWN_LABELS } from '../../next/live/plan.js'
import { PEOPLE_EVERY } from '../codes.js'
import { createLandPlan as landPlan } from '../land/plan.js'
import { createLiveTown } from './town.js'

// Weeks between the screen and the server: held above the first, let go again below the second. A reading comes
// every 4 weeks, so letting go under 4 always leaves the next one on its way before the screen needs it.
export const HOLD_OVER = 8
export const LET_GO_UNDER = 4
// Milliseconds of land work at a time, so the drawing gets its turn in between.
const WORK_MS = 2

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

// `run.message` is the sentence that goes with 'lost' and 'failed', `run.kind` which of them it is and `run.error`
// the technical reason; all three are null otherwise. `onChange(run)` is called after every server message, every
// command, and when a reading is ready to draw.
// `setRules` gives a promise of the server's receipt; it is rejected when nothing was changed.
export function startRun(plan, {
  onChange, WebSocketImpl = globalThis.WebSocket, url = resolveSocketUrl(), createLandPlan = landPlan,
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
  }))
  // A later run can reuse the seed and every household ID.
  if (full.mode === 'compare' && towns.length === 2) {
    const match = Symbol()
    for (const town of towns) town.matchedRun = match
  }
  const ticks = towns.map(() => 0)
  let week = 0 // the week on screen
  let holding = false
  let closed = false
  let answers = [] // the changes of rules still waiting for their receipt
  let working = null // the timer of the land work
  let wantsMore = false // asked for more weeks after the end

  const run = {
    towns,
    state: 'connecting',
    message: null,
    kind: null,
    error: null,
    shown(t) {
      if (!Number.isFinite(t) || t === week) return
      week = t
      keepNear()
    },
    pause: () => experiment.pause(),
    resume: () => experiment.resume(),
    setRules(i, changes) {
      const answer = new Promise((resolve, reject) => {
        const receipts = () => experiment.getState().arms[i]?.receipts ?? []
        const at = receipts().length
        if (!closed && run.state !== 'lost') experiment.configure(i, changes)
        if (receipts().length === at) reject(new Error('The town is not connected'))
        else answers.push({ i, at, resolve, reject })
      })
      answer.catch(() => {}) // whoever does not wait for it does not have to handle it
      return answer
    },
    extend(weeks) {
      wantsMore = true
      experiment.extend(weeks)
    },
    finish: () => experiment.finish(),
    close() {
      closed = true
      clearTimeout(working)
      dropAnswers()
      experiment.close()
    },
  }

  // Receipts keep their place in a town's list, so a change is found again by where it was added.
  function settleAnswers(arms) {
    answers = answers.filter(({ i, at, resolve, reject }) => {
      const receipt = arms[i].receipts[at]
      if (receipt.status === 'sending' || receipt.status === 'queued') return true
      const reasons = Object.values(receipt.rejected)
      if (receipt.status === 'failed') reject(new Error(receipt.message))
      else if (!Object.keys(receipt.applied).length && reasons.length) reject(new Error(reasons.join('; ')))
      else resolve(receipt)
      return false
    })
  }

  function dropAnswers() {
    for (const { reject } of answers) reject(new Error('The town is gone'))
    answers = []
  }

  function keepNear() {
    if (closed) return
    const ahead = ticks.filter((_, i) => !towns[i].done).map(tick => tick - 1 - week)
    if (!ahead.length) return
    // The screen can only show weeks that every town has, so the town furthest behind is never held while it is
    // under 4 ahead. One that ran far ahead of it is stopped by createExperiment, which keeps them in step.
    const next = Math.min(...ahead) >= LET_GO_UNDER && (holding || Math.max(...ahead) > HOLD_OVER)
    if (next === holding) return
    holding = next
    experiment.hold(holding)
  }

  function fail(kind, detail) {
    run.state = kind === 'lost' || kind === 'crashed' ? 'lost' : 'failed'
    run.message = SAYS[kind]
    run.kind = kind
    run.error = detail
    dropAnswers()
  }

  function unreadable(reason) {
    fail('unreadable', String(reason?.message ?? reason))
    run.close()
    onChange?.(run)
  }

  // A little land at a time. The lost and the finished get theirs too: their last weeks are in.
  function workOn() {
    if (working !== null || closed) return
    working = setTimeout(() => {
      working = null
      const before = towns.map(town => town.live)
      let more
      try {
        more = towns.some(town => !town.work(WORK_MS)) // one town at a time
      } catch (reason) {
        unreadable(reason)
        return
      }
      if (more) workOn()
      if (towns.some((town, i) => town.live !== before[i])) onChange?.(run)
    }, 0)
  }

  function follow({ phase, error, arms }) {
    if (closed) return
    settleAnswers(arms)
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
        unreadable(reason)
        return
      }
      if (isFrame(message)) ticks[i] = Math.max(ticks[i], message.tick)
      if (message.type === 'PEOPLE') workOn()
      if (message.type === 'EXTENDED') wantsMore = false
    },
  })
  experiment.connect()
  return run
}
