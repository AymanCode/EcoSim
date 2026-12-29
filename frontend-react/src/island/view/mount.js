// Opens the island view synchronously with the 3D engine available (used by tests and direct callers).
import { boot3D } from './boot3d.js'
import { mountIslandCore } from './mountCore.js'

export function mountIsland(host, options = {}) {
  return mountIslandCore(host, { ...options, boot3D })
}
