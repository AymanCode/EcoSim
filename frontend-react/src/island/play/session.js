// One running game at a time (docs/ISLAND.md, "Live towns"): what a running town is while the player moves
// around the app. No React and no drawing. `current()` is a plain object that is replaced only when something in
// it changes, so useSyncExternalStore can read it.
//
//   const session = createSession({ startRun, towns, clock, storage })
//   const detach = session.attach()     // hears the tab being hidden and the page being left
//
// current() = {
//   state,        // 'none' | 'connecting' | 'running' | 'paused' | 'finished' | 'offline' | 'full' | 'failed'
//                 // | 'lost' | 'left' (the page was left and came back) | 'reloaded' (a reload ended it)
//                 // | 'gone' (the address names a town that is no longer here)
//   crashed,      // with 'lost': the server stopped the town, the connection was fine
//   name, many,   // the town, or 'Halden and Quill' with many: true
//   towns,        // the live towns, [] until the run exists
//   week, weeks,  // last week reached (null while it moves) and the last week of the run
//   rules,        // for each town { pending, failed }: null or the changes. `later` is there only with changes
//                 // that have to wait for another year: sent too late, or picked and not pressed yet
//   over,         // for each town: 'year' when its last week is worked out and only another year can take a
//                 // change, 'last' when it can have no more years, null otherwise
//   canAddYear, addingYear, finishing,
//   here,         // one of its towns is on screen
//   quiet,        // the player closed the message about this state
//   ask,          // null or { name, next }: starting `next` would end `name`
// }
import { nameOf } from './words.js'

export const YEAR = 52
export const MOST_WEEKS = 5200 // the longest run the server sets up
export const AWAY_MS = 2000 // looking at something else for less than this changes nothing
export const FINISH_MS = 1500 // how long a new town waits for the old one to finish
export const RECEIPT_MS = 15000 // a rule change without an answer by then did not land
const NEAR_END = 8 // weeks; the server runs this far ahead of the screen
const KEY = 'ecosim-island-run'

const NONE = Object.freeze([])
const NO_RULES = Object.freeze({ pending: null, failed: null })
const isMoving = state => state === 'running' || state === 'paused'
const isLost = state => state === 'lost' || state === 'failed'
const isAlive = state => state === 'connecting' || isMoving(state)
const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9)
const samePlan = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
const lengthOf = plan => (plan.years ?? 0) * YEAR

// Why a run failed. `run.kind` is used when there is one, else what the server said.
function kindOf(run) {
  const said = `${run.kind ?? run.error?.kind ?? ''} ${run.error?.message ?? run.error ?? ''}`
  if (/\bfull\b|Maximum active simulation sessions/.test(said)) return 'full'
  if (/unreachable|dropped/.test(said)) return 'offline'
  return 'failed'
}
const isCrash = run => run.state === 'failed' || /crashed|Simulation stopped|failed: /.test(`${run.kind ?? ''} ${run.error?.kind ?? ''} ${run.error?.message ?? run.error ?? ''}`)

export function createSession({ startRun, towns, clock = globalThis, storage }) {
  const listeners = new Set()
  let game = null // the run being played
  let leaving = null // { game, plan, timer }: the old run finishing before `plan` starts
  let asked = null // { plan, ask }
  let count = 0
  let hidden = false
  let place // the town on screen; undefined until the app says after a start
  let endTown = null // the town whose final week is on screen, including during replay
  let held = false // this session wants the server stopped
  let awayTimer = null
  let quiet = false
  let reloaded = recall()
  let missing = false // the address asked for a town that is no longer here
  let snapshot = null

  // --- a page reload ---
  function recall() {
    try {
      const saved = JSON.parse(storage?.getItem(KEY) ?? 'null')
      return Array.isArray(saved?.towns) && saved.towns.length ? saved : null
    } catch {
      return null
    }
  }
  function remember(plan) {
    reloaded = null
    try {
      if (plan) storage?.setItem(KEY, JSON.stringify(plan))
      else storage?.removeItem(KEY)
    } catch {
      // Storage is blocked: a reload will not be explained, and nothing else changes.
    }
  }

  // --- what the screens read ---
  const lastLive = g => {
    const live = (g.run?.towns ?? []).map(town => town.live)
    return live.length ? Math.min(...live) : -1
  }
  const horizonOf = g => g.run?.towns?.[0]?.horizon ?? lengthOf(g.plan)
  const isHere = () => !game || place === undefined || game.ids.includes(place)

  function stateOf(g) {
    const state = g.run?.state ?? 'connecting'
    if (g.left) return 'left'
    if (state === 'lost') return 'lost'
    if (state === 'failed') return lastLive(g) >= 0 ? 'lost' : kindOf(g.run)
    if (state === 'done') return g.seenEnd ? 'finished' : 'running'
    return state
  }

  function canAddYear(g) {
    return !g.closed && !g.year && !g.finishing && (g.run?.state === 'done' || isMoving(g.run?.state))
      && horizonOf(g) - (lastLive(g) + 1) <= NEAR_END && horizonOf(g) + YEAR <= MOST_WEEKS
  }

  // The server runs ahead of the screen, so a town can have its last week while the player is still weeks before it.
  // From then on the server takes no change of rules until the run is made longer.
  const isEnded = (g, i) => g.run.state === 'done' || (isMoving(g.run.state) && g.run.towns[i].done)
  function overOf(g, i) {
    if (g.closed || g.finishing || g.year || !g.run?.towns[i] || !isEnded(g, i)) return null
    if (canAddYear(g)) return 'year'
    return horizonOf(g) - (lastLive(g) + 1) <= NEAR_END && horizonOf(g) + YEAR > MOST_WEEKS ? 'last' : null
  }
  function readOver(g) {
    const over = g.ids.map((_, i) => overOf(g, i))
    if (over.some((value, i) => value !== g.over[i])) g.over = Object.freeze(over)
    return g.over
  }

  function read() {
    const blank = {
      state: 'none', crashed: false, name: '', many: false, towns: NONE, week: null, weeks: 0, rules: NONE, over: NONE,
      canAddYear: false, addingYear: false, finishing: false, here: isHere(), quiet, ask: asked?.ask ?? null,
    }
    const of = plan => ({ name: nameOf(plan.towns), many: plan.towns.length > 1, weeks: lengthOf(plan) })
    if (leaving?.plan) return { ...blank, ...of(leaving.plan), state: 'connecting', here: true }
    if (!game && reloaded) return { ...blank, ...of(reloaded), state: 'reloaded' }
    if (!game) return missing ? { ...blank, state: 'gone' } : blank
    const state = stateOf(game)
    return {
      ...blank,
      ...of(game.plan),
      state,
      crashed: state === 'lost' && isCrash(game.run),
      towns: game.run?.towns ?? NONE,
      week: state === 'finished' || state === 'lost' || state === 'left' ? lastLive(game) + 1 : null,
      weeks: horizonOf(game),
      rules: game.rules,
      over: readOver(game),
      canAddYear: canAddYear(game),
      addingYear: Boolean(game.year),
      finishing: game.finishing,
    }
  }

  function publish() {
    let next = read()
    if (snapshot && next.state !== snapshot.state && quiet) {
      quiet = false
      next = { ...next, quiet }
    }
    if (snapshot && Object.keys(next).every(key => next[key] === snapshot[key])) return
    snapshot = Object.freeze(next)
    for (const fn of [...listeners]) fn()
  }

  // --- following a run ---
  // A town joins the registry with its first week, so a run that never started leaves no empty island behind.
  function register(g) {
    for (const town of g.run.towns) {
      if (town.live < 0) continue
      const mark = [town.live, town.k, town.done, town.horizon, town.ai?.length, town.pol]
      const seen = g.marks.get(town.id)
      if (seen && mark.every((value, i) => value === seen[i])) continue
      g.marks.set(town.id, mark)
      if (seen) towns.grew(town.id)
      else towns.add(town)
    }
  }

  // What waits is what was sent and has no receipt yet, and what goes out once the year is added.
  function setRulesOf(g, i, waiting, failed, later) {
    g.waiting[i] = waiting
    const all = [...waiting.map(change => change.changes), g.year?.then[i]].filter(Boolean)
    const pending = all.length ? Object.assign({}, ...all) : null
    const next = Object.freeze({ pending, failed, ...(later && { later }) })
    g.rules = g.rules.map((rules, j) => (j === i ? next : rules))
  }

  const newOnly = (now, changes) => {
    const wanted = Object.entries(changes ?? {}).filter(([lever, value]) => !same(now[lever], value))
    return wanted.length ? Object.fromEntries(wanted) : null
  }

  function settle(g, i, change, landed) {
    if (!g.waiting[i].includes(change)) return
    clock.clearTimeout(change.timer)
    setRulesOf(g, i, g.waiting[i].filter(other => other !== change), landed ? g.rules[i].failed : change.changes)
  }

  function failWaiting(g) {
    g.waiting.forEach((waiting, i) => [...waiting].forEach(change => settle(g, i, change, false)))
  }

  function newYear(g) {
    g.year = { target: horizonOf(g) + YEAR, sent: false, then: g.ids.map(() => null) }
  }

  // The year will not come: the choices that were to start in it go back to the player. One that was never pressed
  // was not refused either, so it stays what it is.
  function dropYear(g) {
    const then = g.year?.then ?? NONE
    g.year = null
    g.rules.forEach(({ failed, later }, i) => {
      const picked = g.picked[i] ? later : undefined, sent = picked ? null : later
      if (sent || then[i]) setRulesOf(g, i, g.waiting[i], { ...failed, ...sent, ...then[i] }, picked)
    })
  }

  // A choice that starts once the year is added. One that is already waiting stays as it is.
  function join(g, i, changes) {
    const wanted = newOnly({ ...g.run.towns[i].pol, ...g.rules[i].pending }, changes)
    if (wanted) g.year.then[i] = { ...g.year.then[i], ...wanted }
    setRulesOf(g, i, g.waiting[i], null)
  }

  // The year ended before the server answered. The change was not refused, so it goes with the next year.
  function keepCrossed(g) {
    g.waiting.forEach((waiting, i) => {
      if (!waiting.length) return
      waiting.forEach(change => clock.clearTimeout(change.timer))
      const crossed = Object.assign({}, ...waiting.map(change => change.changes))
      if (g.year) g.year.then[i] = { ...crossed, ...g.year.then[i] }
      g.picked[i] = false
      setRulesOf(g, i, [], g.rules[i].failed, g.year ? undefined : { ...g.rules[i].later, ...crossed })
    })
  }

  // The server can still take a change between its last week and the end of the run. That one has started.
  function forgetLanded(g) {
    g.run.towns.forEach(({ pol }, i) => {
      const { failed, later } = g.rules[i], then = g.year?.then[i]
      if (!later && !then) return
      const nextLater = newOnly(pol, later), nextThen = newOnly(pol, then)
      const size = changes => Object.keys(changes ?? {}).length
      if (size(nextLater) === size(later) && size(nextThen) === size(then)) return
      if (g.year) g.year.then[i] = nextThen
      setRulesOf(g, i, g.waiting[i], failed, nextLater)
    })
  }

  function send(g, i, changes) {
    const change = { changes, timer: null }
    const fail = () => {
      settle(g, i, change, false)
      publish()
    }
    change.timer = clock.setTimeout(fail, RECEIPT_MS)
    setRulesOf(g, i, [...g.waiting[i], change], null)
    let answer
    try {
      answer = g.run.setRules(i, changes)
    } catch {
      answer = false
    }
    if (answer === false) fail()
    else if (typeof answer?.then === 'function') answer.then(result => (result === false || result?.ok === false) && fail(), fail)
    return answer !== false
  }

  // A receipt names the rules it changed. The oldest change waiting with one of them is the one it answers.
  function readReceipts(g) {
    g.run.towns.forEach((town, i) => {
      const entries = (town.ai ?? NONE).slice(g.heard[i])
      g.heard[i] += entries.length
      for (const entry of entries.filter(made => made.mine)) {
        const levers = (entry.ch ?? NONE).map(([lever]) => lever)
        const answers = change => !levers.length || levers.some(lever => lever in change.changes)
        const change = g.waiting[i].find(answers)
        if (change) settle(g, i, change, entry.ok !== false)
        else if (entry.ok !== false && g.rules[i].failed && levers.some(lever => lever in g.rules[i].failed)) {
          setRulesOf(g, i, g.waiting[i], null, g.rules[i].later) // it landed after all, only late
        }
      }
    })
  }

  // The run forgets a pause when a year is added and cannot be paused while it connects, so the wish is kept
  // here and compared with the run after every change.
  function steer(g) {
    if (g.steering) return
    g.steering = true
    try {
      if (held && g.run.state === 'running') g.run.pause()
      else if (!held && g.run.state === 'paused') g.run.resume()
    } finally {
      g.steering = false
    }
  }

  function followYear(g) {
    if (!g.year) return
    if (g.year.sent && g.run.towns.every(town => town.horizon >= g.year.target)) {
      const { then } = g.year
      g.year = null
      g.seenEnd = false
      // Sending reports back at once, so no town may look as if its choice were gone.
      const wanted = then.map((changes, i) => newOnly(g.run.towns[i].pol, changes))
      wanted.forEach((changes, i) => {
        if (changes) send(g, i, changes)
        else if (then[i]) setRulesOf(g, i, g.waiting[i], g.rules[i].failed)
      })
    } else if (!g.year.sent && g.run.state === 'done') {
      // Sent only now: before the end it could cross the finish the run sends by itself.
      g.year.sent = true
      g.run.extend(YEAR)
    }
  }

  function noticeEnd(g) {
    if (g.run.state === 'done' && !g.year && (g.finishing || Math.floor(g.week) >= lastLive(g))) g.seenEnd = true
    if (g.run.state === 'done') g.finishing = false
  }

  function heard(g, run) {
    if (g.closed) return
    if (run) g.run ??= run
    if (!g.run) return // startRun has not returned yet
    // Nothing more will come: the weeks that did are the whole run, and the slider ends there.
    if (isLost(g.run.state)) for (const town of g.run.towns) Object.assign(town, { done: true, stopped: true })
    register(g)
    if (leaving?.game === g) {
      if (!isAlive(g.run.state)) startNext()
      return
    }
    if (g !== game) return
    readReceipts(g)
    if (g.run.state === 'done' && (g.year || overOf(g, 0))) keepCrossed(g)
    else if (!isMoving(g.run.state) && g.run.state !== 'connecting') failWaiting(g)
    if (isLost(g.run.state)) dropYear(g)
    forgetLanded(g)
    steer(g)
    followYear(g)
    noticeEnd(g)
    publish()
  }

  function begin(plan) {
    missing = false
    count += 1
    // Every run needs its own ids: the towns of the last one are still in the registry.
    const ids = plan.towns.map((_, i) => `live${count}x${i + 1}`)
    const g = {
      plan, ids, run: null, week: 0, seenEnd: false, finishing: false, year: null, left: false, closed: false,
      steering: false, marks: new Map(), heard: ids.map(() => 0), waiting: ids.map(() => []), rules: ids.map(() => NO_RULES),
      picked: ids.map(() => false), // whether `later` was only picked, never sent
      over: NONE,
    }
    game = g
    place = undefined
    remember(plan)
    settleHold()
    publish()
    let run
    try {
      run = startRun({ ...plan, towns: plan.towns.map((town, i) => ({ ...town, id: ids[i] })) }, { onChange: r => heard(g, r) })
    } catch (reason) {
      run = { state: 'failed', error: String(reason?.message ?? reason), towns: [], close() {} }
    }
    if (g.closed) {
      run.close() // ended by a listener while it was being made
      return
    }
    g.run = run
    heard(g)
  }

  // Close the connection. What has arrived stays, and counts as a finished town from here on.
  function release(g) {
    if (g.closed) return
    failWaiting(g)
    g.closed = true
    g.run?.close()
    for (const town of g.run?.towns ?? NONE) {
      if (!g.marks.has(town.id) || town.done) continue
      town.done = true
      towns.grew(town.id)
    }
  }

  function startNext() {
    const { game: old, plan, timer } = leaving
    leaving = null
    clock.clearTimeout(timer)
    release(old)
    if (plan) begin(plan)
    else publish()
  }

  function replace(plan) {
    asked = null
    if (leaving) {
      leaving.plan = plan
      publish()
      return
    }
    const old = game
    game = null
    if (!old || !isMoving(old.run?.state)) {
      if (old) release(old)
      begin(plan)
      return
    }
    failWaiting(old)
    leaving = { game: old, plan, timer: clock.setTimeout(startNext, FINISH_MS) }
    publish()
    old.run.finish()
  }

  // --- being somewhere else ---
  function settleHold() {
    const away = hidden || !isHere()
    if (away) {
      if (held || awayTimer != null) return
      awayTimer = clock.setTimeout(() => {
        awayTimer = null
        held = true
        if (game?.run) heard(game)
      }, AWAY_MS)
      return
    }
    clock.clearTimeout(awayTimer)
    awayTimer = null
    if (!held) return
    held = false
    if (!game?.run) return
    heard(game)
    if (!game?.closed) game?.run.shown(game.week)
  }

  function leave() {
    if (leaving) {
      const { game: old, plan, timer } = leaving
      clock.clearTimeout(timer)
      leaving = null
      release(old)
      if (plan) reloaded = plan
    } else if (game && !game.closed) {
      game.left = isAlive(game.run?.state)
      dropYear(game)
      release(game)
    }
    asked = null
    publish()
  }

  const session = {
    current: () => snapshot,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },

    // True when the town is on its way, false when the player has to answer `ask` first. The same plan again
    // while it runs (StrictMode, a double tap) is the same run.
    start(plan) {
      if (leaving?.plan && samePlan(leaving.plan, plan)) return true
      const alive = game && !game.closed && isAlive(game.run?.state ?? 'connecting')
      if (alive && samePlan(game.plan, plan)) {
        asked = null
        publish()
        return true
      }
      if (alive && lastLive(game) >= 0) {
        asked = { plan, ask: Object.freeze({ name: nameOf(game.plan.towns), next: nameOf(plan.towns), many: game.plan.towns.length > 1 }) }
        publish()
        return false
      }
      replace(plan)
      return true
    },
    answer(yes) {
      const plan = asked?.plan
      asked = null
      if (yes && plan) replace(plan)
      else publish()
    },
    // The same town from its first week, after a run that ended or never started.
    again() {
      const plan = game?.plan ?? reloaded
      if (plan) session.start(plan)
    },

    // The town on screen, or null for Places and Compare.
    at(id) {
      place = id ?? null
      settleHold()
      publish()
    },
    // An identical redraw must leave a closed notice alone.
    atEnd(id) {
      if (endTown === id) return
      endTown = id
      if (!quiet || !id || snapshot.state !== 'finished' || !snapshot.canAddYear) return
      if (!snapshot.here || snapshot.many || snapshot.week !== snapshot.weeks || snapshot.towns[0]?.id !== id) return
      quiet = false
      publish()
    },
    // The furthest week played. Weeks of other towns are not this run's business.
    shown(t) {
      if (!game?.run || !isHere() || !Number.isFinite(t)) return
      game.week = t
      if (!held && !game.closed) game.run.shown(t)
      if (!game || game.closed) return
      noticeEnd(game)
      publish()
    },
    week: () => game?.week ?? 0,

    // True when the change is on its way or waits for the year being added, false when the town cannot take it.
    // 'year' and 'last' are `over`: nothing was sent, and with 'year' `addYearWith` can send it.
    setRules(i, changes) {
      const g = game
      const town = g?.run?.towns[i]
      if (!town || g.closed || g.finishing) return false
      if (g.year?.sent || isEnded(g, i)) {
        if (!g.year) return overOf(g, i) ?? false
        join(g, i, changes)
        publish()
        return true
      }
      if (!isMoving(g.run.state)) return false
      const wanted = newOnly({ ...town.pol, ...g.rules[i].pending }, changes)
      if (!wanted) return false
      const sent = send(g, i, wanted)
      publish()
      return sent
    },
    // One more year, and the change as soon as every town has it. Joins the year that is already being added.
    addYearWith(i, changes) {
      const g = game
      const town = g?.run?.towns[i]
      if (!town) return false
      if (overOf(g, i) !== 'year') {
        const wanted = newOnly({ ...town.pol, ...g.rules[i].pending }, changes)
        return !wanted || session.setRules(i, changes) === true // a second press has nothing left to ask for
      }
      newYear(g)
      join(g, i, changes)
      heard(g)
      return true
    },
    // What the player picked and has not pressed yet, once only another year can take it. It outlives the panel.
    keepLater(i, changes) {
      const g = game
      const town = g?.run?.towns[i]
      if (!town || g.closed || g.rules[i].pending) return
      const { failed, later } = g.rules[i]
      if (!later && overOf(g, i) !== 'year') return
      const wanted = newOnly(town.pol, changes) ?? undefined
      if (samePlan(wanted, later)) return
      g.picked[i] ||= !later
      setRulesOf(g, i, g.waiting[i], wanted ? null : failed, wanted)
      publish()
    },
    // The player took back a change that waits for another year.
    forgetLater(i) {
      if (!game?.rules[i]?.later) return
      setRulesOf(game, i, game.waiting[i], game.rules[i].failed)
      publish()
    },

    addYear() {
      if (!game || game.closed || !canAddYear(game)) return false
      newYear(game)
      heard(game)
      return true
    },
    finish() {
      if (!game || game.closed || game.finishing || !isMoving(game.run?.state)) return
      game.finishing = true
      dropYear(game)
      game.run.finish()
      publish()
    },
    // The address names a town that did not outlive its page.
    missing() {
      if (game) return
      missing = true
      publish()
    },
    // Close the run. Its weeks stay in the registry for this visit.
    end() {
      asked = null
      remember(null)
      if (leaving) {
        leaving.plan = null
        startNext()
        return
      }
      const old = game
      game = null
      if (old) release(old)
      settleHold()
      publish()
    },
    // Put away the message until the next state or a return to a playable year end.
    dismiss() {
      quiet = true
      missing = false
      if (reloaded && !game && !leaving) remember(null)
      publish()
    },

    attach({ window: win = globalThis.window, document: doc = globalThis.document } = {}) {
      const look = () => {
        hidden = doc.visibilityState === 'hidden'
        settleHold()
      }
      look()
      doc.addEventListener('visibilitychange', look)
      win.addEventListener('pagehide', leave)
      return () => {
        doc.removeEventListener('visibilitychange', look)
        win.removeEventListener('pagehide', leave)
      }
    },
  }
  publish()
  return session
}
