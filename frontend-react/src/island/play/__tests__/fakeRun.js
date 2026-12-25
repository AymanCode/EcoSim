// A stand-in for startRun that keeps the awkward parts of the real one: it reports before it returns, ignores
// pause and finish while it connects, says nothing after it is closed, and forgets a pause when it is extended.
export function fakeStart({ sync } = {}) {
  const runs = []
  function startRun(plan, { onChange }) {
    let userPaused = false
    let closed = false
    const say = () => { if (!closed) onChange(run) }
    const run = {
      plan,
      calls: [],
      state: 'connecting',
      message: null,
      error: null,
      towns: plan.towns.map(town => ({
        id: town.id, name: town.name, live: -1, k: -1, done: false, horizon: plan.years * 52, ai: [], pol: { tax: 0.1, wage: 10 },
      })),
      shown(t) { run.calls.push(['shown', t]) },
      pause() {
        run.calls.push('pause')
        if (run.state === 'running') { userPaused = true; run.state = 'paused' }
        say()
      },
      resume() {
        run.calls.push('resume')
        if (run.state === 'paused') { userPaused = false; run.state = 'running' }
        say()
      },
      setRules(i, changes) { run.calls.push(['rules', i, changes]); say() },
      extend(weeks) { run.calls.push(['extend', weeks]); say() },
      finish() { run.calls.push('finish'); say() },
      close() { closed = true; run.calls.push('close') },
      // what the server does
      isPaused: () => userPaused,
      begin() { run.state = 'running'; say() },
      week(live) { run.towns.forEach(town => { town.live = live }); say() },
      receipt(i, ch, ok = true) {
        for (const [lever, , value] of ch) run.towns[i].pol = { ...run.towns[i].pol, [lever]: value }
        run.towns[i].ai.push({ ch, ok, mine: true })
        say()
      },
      done() { run.towns.forEach(town => { town.done = true }); run.state = 'done'; say() },
      extended(i, weeks = 52) {
        run.towns[i].horizon += weeks
        run.towns[i].done = false
        run.state = 'running'
        userPaused = false
        say()
      },
      drop(state = 'lost', error = 'lost') { run.state = state; run.error = error; say() },
    }
    runs.push(run)
    if (sync) Object.assign(run, sync)
    say()
    return run
  }
  startRun.runs = runs
  return startRun
}

export function fakeTowns() {
  const map = new Map()
  const grown = []
  return { add: town => map.set(town.id, town), get: id => map.get(id), list: () => [...map.values()], grew: id => grown.push(id), grown }
}

export function fakeStorage(first = {}) {
  const map = new Map(Object.entries(first))
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key), map }
}

export const planOf = (name = 'Halden', more = {}) => ({ towns: [{ name }], years: 2, households: 1000, seed: 7, ...more })
