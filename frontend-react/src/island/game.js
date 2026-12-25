// The one town, or pair of towns, the player runs. It outlives the drawing, so leaving the island view and coming back keeps it.
import { createLandPlan } from './land/plan.js'
import { startRun } from './live/run.js'
import { createSession } from './play/session.js'
import { towns } from './view/towns.js'

const storage = () => {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined // blocked: a reload will not be explained, and nothing else changes
  }
}
export const session = createSession({
  startRun: (plan, options) => startRun(plan, { ...options, createLandPlan }),
  towns,
  storage: storage(),
})
