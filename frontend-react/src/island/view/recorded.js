// The towns that ship with the app. Each is one packed file, fetched the first time it is needed.
import { BEHIND_ON_RENT, GONE, LOOKING, NOT_WORKING, NO_HOME, OWNS_HOME, UNABLE, stepsFor } from '../codes.js'
import { Inflate } from './inflate.js'
import { T, towns } from './towns.js'

export const PLACES = [
  { id: 'halden', name: 'Halden', rule: 'High taxes, big safety net' },
  { id: 'verity', name: 'Port Verity', rule: 'Very low taxes' },
  { id: 'quill', name: 'Quillmoor', rule: 'High minimum wage, town jobs' },
  { id: 'brack', name: 'Brackwater', rule: 'Price limits and shop loans' },
  { id: 'salt', name: 'Saltmere', rule: 'Small town, careful leader' },
]
export const LEADERS = [
  { id: 'L_fixed', name: 'Fixed rules', rule: 'Never changes anything' },
  { id: 'L_builder', name: 'The Spender', rule: 'An AI told to raise pay and support' },
  { id: 'L_saver', name: 'The Saver', rule: 'An AI told to guard the town’s money' },
  { id: 'L_fire', name: 'The Rescuer', rule: 'An AI told to rescue whoever is in trouble' },
]
// Nobody wants a job in weeks 2 to 10 of any of the nine files: the town is setting up, and its co-ops hire everyone.
const SETUP_WEEKS = 10
const ALL = [...PLACES, ...LEADERS]

// In the files a job is one byte: a position among the shops, or one of these.
const OLD = { 255: LOOKING, 254: UNABLE, 253: GONE }
const HOME = NO_HOME | OWNS_HOME | BEHIND_ON_RENT

// Each reading is kept as the difference from the one before it.
function unpack(p, steps) {
  const N = p.ids.length,
    n = N * steps,
    bytes = (key) => {
      const a = Inflate(p[key], n)
      for (let i = 0; i < N; i++)
        for (let q = i * steps + 1, end = (i + 1) * steps; q < end; q++) a[q] = (a[q] + a[q - 1]) & 255
      return a
    },
    lo = Inflate(p.cl, n),
    hi = Inflate(p.ch, n),
    C = new Uint32Array(n),
    J = new Uint16Array(bytes('j')),
    X = bytes('x')
  // Normalize in place. Only job codes need widening before the substitutions.
  for (let q = 0; q < n; q++) {
    if (J[q] >= 250) J[q] = OLD[J[q]] ?? NOT_WORKING
    X[q] &= HOME
  }
  for (let i = 0; i < N; i++) {
    let v = 0
    for (let q = i * steps, end = q + steps; q < end; q++) C[q] = v = (v + (lo[q] | (hi[q] << 8))) & 65535
  }
  return {
    ids: p.ids,
    ages: p.ages,
    rent: p.rent,
    J,
    E: bytes('e'),
    M: bytes('m'),
    C,
    W: new Uint16Array(bytes('w')),
    O: new Uint16Array(bytes('o')),
    X,
  }
}

export function fromFile(file) {
  const horizon = file.w.out.length,
    steps = stepsFor(horizon),
    { name, rule } = ALL.find((p) => p.id === file.id)
  return {
    ...file,
    name,
    rule,
    horizon,
    steps,
    recorded: true,
    live: horizon - 1,
    k: steps - 1,
    done: true,
    setupWeeks: SETUP_WEEKS,
    pt: file.pt || [[1, file.pol]],
    folk: unpack(file.folk, steps),
  }
}

const asked = new Map()
// Resolves once the town is in the registry. A failed fetch is asked for again next time.
export function need(id) {
  if (T(id)) return Promise.resolve(T(id))
  if (!asked.has(id)) {
    const preload = globalThis.__ecosimIslandPreload
    const pending = preload?.get(id)
    if (pending) preload.delete(id)
    const load = pending || fetch(`${import.meta.env.BASE_URL}island/${id}.json`).then((r) => {
      if (!r.ok) throw new Error(`The island ${id} answered ${r.status}`)
      return r.json()
    })
    asked.set(
      id,
      load
        .then((file) => towns.add(fromFile(file)))
        .finally(() => asked.delete(id)),
    )
  }
  return asked.get(id)
}
