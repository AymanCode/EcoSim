import { GONE } from '../codes.js'

// The indices are the existing hp() / Reading.well() states, in order of severity.
export const HEALTH_COLORS = ['#ff3426', '#ffdf00', '#16e05a']
export const HEALTH_LABELS = ['Too ill to work', 'Poorly but able to work', 'Well']
export const HEALTH_GLSL = HEALTH_COLORS.map((hex) =>
  'vec3(' + hex.slice(1).match(/../g).map((s) => parseInt(s, 16) + '.').join(',') + ')/255.',
)

// In Health the dynamic emphasis slot holds 1..3. Zero leaves people who
// have gone unmarked, including during the last frames of their departure.
export const healthCode = (reading, i) => (reading.J[i] === GONE ? 0 : reading.well(i) + 1)

// The key and both maps use the same silhouettes. Outline the map symbols
// against bright roofs, dark streets and snow without tinting the scene.
const shapes = [
  [-4, -10, 4, -10, 4, -4, 10, -4, 10, 4, 4, 4, 4, 10, -4, 10, -4, 4, -10, 4, -10, -4, -4, -4],
  [0, -10, 10, 9, -10, 9],
  null,
]
const names = ['Red cross', 'Yellow triangle', 'Green circle']
export const healthKey = [2, 1, 0].map((i) => {
  const shape = shapes[i] ? `<polygon points="${shapes[i].join(' ')}"></polygon>` : '<circle r="9"></circle>'
  return `<span class="health-key"><svg width="17" height="17" viewBox="-11 -11 22 22" role="img" aria-label="${names[i]}" fill="${HEALTH_COLORS[i]}">${shape}</svg>${HEALTH_LABELS[i]}</span>`
}).join('')

export function healthMark(c, state, x, y, radius) {
  const points = shapes[state]
  c.beginPath()
  if (points) {
    const z = radius / 10
    c.moveTo(x + points[0] * z, y + points[1] * z)
    for (let i = 2; i < points.length; i += 2) c.lineTo(x + points[i] * z, y + points[i + 1] * z)
    c.closePath()
  } else c.arc(x, y, radius * 0.9, 0, Math.PI * 2)
  c.lineJoin = 'round'
  c.strokeStyle = '#09252c'
  c.lineWidth = radius * 0.48
  c.stroke()
  c.fillStyle = HEALTH_COLORS[state]
  c.fill()
}

// Test the painted silhouettes in reverse draw order. In particular the
// corners of a cross belong to whatever is visible behind it.
export function pickHealth(hits, x, y) {
  for (let i = hits.length - 1; i >= 0; i--) {
    const mark = hits[i]
    const dx = Math.abs(x - mark.x), dy = y - mark.y, r = mark.radius
    if (dx > r || Math.abs(dy) > r) continue
    if (mark.state === 0 ? Math.min(dx, Math.abs(dy)) <= r * 0.4
      : mark.state === 1 ? dy <= 0.9 * r && dx * 1.9 <= dy + r
        : dx * dx + dy * dy <= r * r * 0.81) return mark.h
  }
}

// Use the existing sprite batch for screen-facing marks. A flat decal on
// the ground disappears beneath a coat or bed, especially at low angles.
// Draw less common states last so a cluster of green cannot cover a cross.
export function healthSigns(I, unit, uv, opacity) {
  const { cam, marks, now } = I
  const frame = { x: cam.x, y: cam.y, z: cam.z, o: [0, 0, 0] }
  const hits = I.healthHits ||= []
  let written = 0
  const height = I.p * I.look
  for (const state of [2, 1, 0]) {
    const min = [15, 12, 8][state]
    const options = { uv: uv[state], e: 2, keep: 1, a: opacity }
    for (const p of I.folk) {
      if (!p.on || healthCode(now, p.n) !== state + 1) continue
      // Illness can be recorded while the person is still indoors or
      // travelling to care. Follow the reading, not their animation.
      if (state !== 0 && (p.size < 0.05 || p.st === 'in')) continue
      const home = p.st === 'home' && !now.noHome(p.n) ? I.homes[p.home] : null
      const rise = p.st === 'lie' ? 0.48 : p.st === 'sit' ? 0.78 : 1.08
      const o = frame.o
      o[0] = (home ?? p).x * unit
      o[1] = p.z + (home ? home.tall || I.hs * 1.5 : height * rise * p.size)
      o[2] = (home ?? p).y * unit
      const [x, y, depth] = cam.px(o)
      if (depth <= 0) continue
      const scale = cam.s * cam.d / depth
      const width = Math.max(min, Math.min(min + 6, height * scale * 0.58))
      const size = width / scale
      marks.put('wall', frame, 0, -size * 0.15, 0, size, size, 1, '', 0, options)
      // The wall's base is 0.15 below the anchor. Its atlas cell has
      // 124 pixels of artwork including a 46-pixel symbol radius.
      const mark = hits[written++] ||= {}
      mark.x = x
      mark.y = y - 0.35 * width
      mark.radius = width * 46 / 124
      mark.state = state
      mark.h = p.h
    }
  }
  hits.length = written
}
