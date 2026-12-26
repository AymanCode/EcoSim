import { GONE, stepsFor } from '../../codes.js'
import { createTown } from '../../../../scripts/island/made-up-town.mjs'
import { createLandPlan } from '../../land/plan.js'
import { createLiveTown } from '../../live/town.js'

// A made-up town whose weeks arrive one reading at a time. The land is planned to the end beforehand; the people
// of a reading that has not come yet are marked, so whoever reads ahead is found out.
export function growingTown({ id = 'mine', n = 300, weeks = 104, seed = 7, from = 3 } = {}) {
  const sim = createTown({ num_households: n, seed, horizon_ticks: weeks, people_every: 4, frame_profile: 'lean', payment_sequence: 'income_first' }),
    setup = sim.setupComplete(),
    town = createLiveTown({ id, name: 'Mine', setup: { ...setup.config, ...setup, num_households: n, seed, horizon_ticks: weeks }, people: setup.people, createLandPlan })
  for (let t = 1; t <= weeks; t++) {
    town.ingest(sim.step())
    if (sim.peopleDue()) town.ingest(sim.people())
  }
  const all = {},
    end = town.k,
    { folk, steps } = town
  if (steps !== stepsFor(weeks)) throw new Error('The run is not whole')
  for (const key of ['J', 'E', 'M', 'C', 'W', 'O', 'X']) {
    all[key] = folk[key].slice()
    for (let i = 0; i < n; i++) folk[key].fill(key === 'J' ? GONE : 0, i * steps + from + 1, (i + 1) * steps)
  }
  const upTo = (k) => {
    for (const key in all)
      for (let i = 0; i < n; i++) for (let q = town.k + 1; q <= k; q++) folk[key][i * steps + q] = all[key][i * steps + q]
    town.k = k
    town.live = Math.max(0, k * 4 - 1)
  }
  town.k = from
  town.live = Math.max(0, from * 4 - 1)
  return { town, end, all, upTo }
}
