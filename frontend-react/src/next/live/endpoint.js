// Where the live towns connect, and the ids that tie their sessions together.

export { resolveSocketUrl } from '../../socketUrl.js'

// A key may only cross the browser origin's /ws proxy.
export function trustedComparisonSocket(value, location = globalThis.location) {
  if (!location?.hostname || !location.host) return false
  const loopback = /^127(?:\.\d{1,3}){3}$/.test(location.hostname) || location.hostname === '[::1]' || location.hostname === 'localhost'
  const scheme = location.protocol === 'https:' ? 'wss:' : location.protocol === 'http:' && loopback ? 'ws:' : null
  if (!scheme) return false
  try {
    const socket = new URL(value)
    return socket.href === `${scheme}//${location.host}/ws`
  } catch {
    return false
  }
}

// The server groups an experiment's sessions by this id (at most 64 characters).
export function newExperimentId(now = Date.now(), random = Math.random) {
  return `exp-${now.toString(36)}-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0')}`
}

const OWNER_KEY = 'ecosim-owner'
let tabOwner = null

function randomOwner() {
  const uuid = globalThis.crypto?.randomUUID?.()
  return `owner-${uuid ?? `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`}`.slice(0, 64)
}

// The experiment owner, stable for this tab: kept in sessionStorage when the
// browser allows it, else for as long as this module lives.
export function ownerId() {
  try {
    const stored = globalThis.sessionStorage.getItem(OWNER_KEY)
    if (stored) return stored
  } catch {
    // Storage is blocked or missing: fall back to the module's id.
  }
  tabOwner ??= randomOwner()
  try {
    globalThis.sessionStorage.setItem(OWNER_KEY, tabOwner)
  } catch {
    // As above.
  }
  return tabOwner
}
