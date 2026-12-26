const ANGLES = [
  [0.42, 0],
  [0.42, 0.5],
  [0.42, -0.5],
  [0.62, 0],
  [0.62, 0.7],
  [0.62, -0.7],
  [0.85, 0],
  [0.85, 0.8],
  [0.85, -0.8],
  [0.5, 1.25],
  [0.5, -1.25],
  [0.5, Math.PI / 2],
  [0.5, -Math.PI / 2],
  [0.6, 1.9],
  [0.6, -1.9],
  [0.55, 2.7],
  [0.55, -2.7],
  [0.5, Math.PI],
  [1.1, 0],
  [1.1, 0.45],
  [1.1, -0.45],
  [1.25, 0],
]

const reach = 1 / Math.tan(ANGLES[0][0])
export const viewReach = (rise, height) => rise * reach + height
export const turnBy = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))

// Box, gable and hip meshes share a unit footprint and rise from 0 to 1.
// Read their rendered transforms, including pitched eaves and chimneys.
// At the lowest camera elevation a ray climbs 1 unit in 2.24 horizontally.
export function nearbyBuildings(walls, bag, [x, y, z], height) {
  for (const kind of ['box', 'roof', 'hip']) {
    const batch = bag?.m[kind]
    if (!batch) continue
    const { a, n } = batch
    for (let i = 0; i < n * bag.N; i += bag.N) {
      const top = a[i + 7] + Math.max(0, a[i + 5]) + (Math.abs(a[i + 4]) + Math.abs(a[i + 6])) / 2
      if (top <= y) continue
      const reach = viewReach(top - y, height)
      const cx = a[i + 3] + a[i + 1] / 2
      const w = (Math.abs(a[i]) + Math.abs(a[i + 1]) + Math.abs(a[i + 2])) / 2
      if (Math.abs(cx - x) > reach + w) continue
      const cz = a[i + 11] + a[i + 9] / 2
      const d = (Math.abs(a[i + 8]) + Math.abs(a[i + 9]) + Math.abs(a[i + 10])) / 2
      if (Math.abs(cz - z) > reach + d) continue
      const bottom = 2 * a[i + 7] + a[i + 5] - top
      walls.push([[cx - w, bottom, cz - d], [cx + w, top, cz + d]])
    }
  }
}

// Count the length inside each obstruction, even when a shoulder starts
// inside it. If every angle clips, favour the shortest way out.
function obstruction(o, d, radius, walls) {
  let total = 0
  for (const [lo, hi] of walls) {
    let enter = 0, exit = 26
    for (let i = 0; i < 3; i++) {
      const a = lo[i] - radius - o[i], b = hi[i] + radius - o[i]
      if (Math.abs(d[i]) < 1e-8) {
        if (a > 0 || b < 0) exit = -1
      } else {
        enter = Math.max(enter, (d[i] > 0 ? a : b) / d[i])
        exit = Math.min(exit, (d[i] > 0 ? b : a) / d[i])
      }
      if (enter >= exit) break
    }
    if (exit > enter) total += exit - enter
  }
  return total
}

export function clearAngle([x, y, z], height, pose, walls, previous) {
  const rise = pose === 'lie' ? 0.32 : pose === 'sit' ? 0.72 : 1
  const head = [x, y + height * rise * 0.9, z]
  const torso = [x, y + height * rise * 0.48, z]
  let best, least = Infinity
  for (const angle of previous ? [previous, ...ANGLES] : ANGLES) {
    const [el, az] = angle
    const d = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)]
    const blocked = obstruction(head, d, height * 0.15, walls) + obstruction(torso, d, height * 0.2, walls)
    if (!blocked) return angle
    if (blocked < least) {
      best = angle
      least = blocked
    }
  }
  return best
}
