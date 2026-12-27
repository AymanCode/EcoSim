import { GONE } from '../codes.js'

const blue = '#63caff'
const chevron = [-10, -9, 0, -2, 10, -9, 10, 2, 0, 10, -10, 2]
export const lowMoodKey = `<span><svg width="17" height="17" viewBox="-12 -12 24 24" role="img" aria-label="Blue downward chevron" fill="${blue}"><polygon points="${chevron.join(' ')}"></polygon></svg>Low mood (under 40)</span>`

export function lowMoodMark(c, x, y, radius) {
  const z = radius / 10
  c.beginPath()
  c.moveTo(x + chevron[0] * z, y + chevron[1] * z)
  for (let i = 2; i < chevron.length; i += 2) c.lineTo(x + chevron[i] * z, y + chevron[i + 1] * z)
  c.closePath()
  c.lineJoin = 'round'
  c.lineWidth = radius * 0.48
  c.strokeStyle = '#09252c'
  c.stroke()
  c.fillStyle = blue
  c.fill()
}

export function pickMood(hits, x, y) {
  for (let i = hits.length - 1; i >= 0; i--) {
    const mark = hits[i]
    const dx = Math.abs(x - mark.x) / mark.radius
    const dy = (y - mark.y) / mark.radius
    if (dx <= 1 && dy >= -0.2 - 0.7 * dx && dy <= 1 - 0.8 * dx) return mark.h
  }
}

export function lowMoodSigns(I, unit, uv, opacity) {
  const { cam, marks, now } = I
  const frame = { x: cam.x, y: cam.y, z: cam.z, o: [0, 0, 0] }
  const options = { uv, e: 2, keep: 1, a: opacity }
  const hits = I.moodHits ||= []
  let written = 0
  for (const p of I.folk) {
    if (!p.on || p.size < 0.05 || p.st === 'in' || now.J[p.n] === GONE || !(now.M[p.n] < 40)) continue
    const rise = p.st === 'lie' ? 0.48 : p.st === 'sit' ? 0.78 : 1.08
    frame.o[0] = p.x * unit
    frame.o[1] = p.z + I.p * I.look * rise * p.size
    frame.o[2] = p.y * unit
    const [x, y, depth] = cam.px(frame.o)
    if (depth <= 0) continue
    const scale = cam.s * cam.d / depth
    const width = Math.max(12, Math.min(21, I.p * scale * 0.65))
    const size = width / scale
    marks.put('wall', frame, 0, -size * 0.1, 0, size, size, 1, '', 0, options)
    const mark = hits[written++] ||= {}
    mark.x = x
    mark.y = y - 0.4 * width
    mark.radius = width * 46 / 124
    mark.h = p.h
  }
  hits.length = written
}
