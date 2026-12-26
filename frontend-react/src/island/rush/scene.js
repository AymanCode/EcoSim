import { clamp, lerp, RM } from '../view/core.js'
import { G, hits, mixh, rnd, sel } from '../view/kit.js'
import { paint, house, shop, traveller, lights, dark } from './art.js'
import { streets } from './streets.js'
import { district, commute } from './commute.js'

const margin = 112
const palette = {
  Food: '#e66c50',
  Services: '#efb74a',
  Healthcare: '#329975',
  Housing: '#9885ba',
  PublicWorks: '#6086b5',
}
export function brand(id, f) {
  return { awn: mixh(palette[f.k] || '#90a5a3', f.b ? '#f9ead0' : '#8c3321', f.b ? 0.22 : rnd(f.id) * 0.24) }
}

const target = (person, a) => (a.way ? a : a.at === 'work' ? { x: person.lot.cx, y: person.lot.cy } : person.home)

function path(c, way, scale) {
  c.save()
  c.beginPath()
  for (const [x, y] of way.pts) c.lineTo(x, y)
  c.lineCap = 'round'
  c.lineWidth = 4 / scale
  c.strokeStyle = '#283733'
  c.stroke()
  c.strokeStyle = '#ffdb7f'
  c.lineWidth = 2.5 / scale
  c.setLineDash([5 / scale, 6 / scale])
  c.stroke()
  c.restore()
}
function ring(c, x, y, r, scale) {
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.strokeStyle = '#162d34'
  c.lineWidth = 5 / scale
  c.stroke()
  c.strokeStyle = '#ffe58e'
  c.lineWidth = 2.5 / scale
  c.stroke()
}

// Each visible town owns one backing canvas. Drop it with the view. The
// street plan, route trees and picture don't change while a day passes.
export function scene(town, portrait, mini) {
  const map = streets(town, portrait)
  const read = district(town, map)
  const { id } = town
  const warmth = [0.64, 0.87, 0.19, 0.51, 0.73][map.seed % 5] ?? 0.62
  const snow = clamp((0.36 - warmth) / 0.3, 0, 1)
  let base,
    reading,
    last,
    zoom = 0
  return {
    get sample() {
      return reading
    },
    draw(c, box, k, day, dt, inside) {
      const { x, y, w, h } = box
      if (w < 2 || h < 2) return
      const selected = sel?.id === id ? sel : null
      const key = [k, town.folk.v, selected?.h?.i].join()
      if (last !== key) {
        last = key
        reading = read(k, selected?.h)
      }
      const { shops, people } = reading
      const states = people.map((p) => commute(p, day))
      const index = people.findIndex((p) => p.h === selected?.h)
      const me = people[index]
      const a = states[index]
      const shopHere = shops.find((s) => s.f === selected?.f)
      const aim = me
        ? inside
          ? me.home
          : target(me, a)
        : shopHere
          ? { x: shopHere.lot.cx, y: shopHere.lot.cy }
          : selected?.hall
            ? map.hall
            : null
      const fit = Math.min(w / (map.w + 54), h / (map.h + 54))
      const goal = aim && (!RM || inside || !me?.way) ? 1 : 0
      zoom = RM ? goal : lerp(zoom, goal, 1 - Math.exp(-dt * 10))
      if (Math.abs(zoom - goal) < 0.002) zoom = goal
      const scale = fit * lerp(1, inside ? 3.3 : me ? 2.25 : 1.6, zoom)
      const width = Math.min(w, (map.w + 2 * margin) * scale),
        height = Math.min(h, (map.h + 2 * margin) * scale)
      const center = (point, size, span) =>
        clamp(lerp(size / 2, point ?? size / 2, zoom), span / 2 / scale - margin, size + margin - span / 2 / scale)
      const left = x + w / 2 - center(aim?.x, map.w, width) * scale
      const top = y + h / 2 - center(aim?.y, map.h, height) * scale
      if (!base) {
        const density = clamp(fit * G.d * (mini ? 1 : 1.35), 0.33, mini ? 0.85 : 1.85)
        base = paint(map, density, margin, warmth)
      }
      const hit = (kind, data, px, py, r) => {
        if (mini) return
        const sx = left + px * scale,
          sy = top + py * scale
        if (sx < x || sy < y || sx > x + w || sy > y + h) return
        hits.push({ id, kind, ...data, x: sx, y: sy, r: Math.max(10, r * scale) })
      }
      c.save()
      c.beginPath()
      c.roundRect(x + (w - width) / 2, y + (h - height) / 2, width, height, mini ? 12 : 8)
      c.clip()
      c.translate(left, top)
      c.scale(scale, scale)
      c.drawImage(base, -margin, -margin, map.w + 2 * margin, map.h + 2 * margin)
      const lit = []
      people.forEach(({ home, h }, i) => {
        house(c, home, snow)
        if (states[i].at === 'home') lit.push([home, h.i])
        hit('house', { h }, home.x, home.y, 12)
      })
      hit('hall', { hall: 1 }, map.hall.x, map.hall.y, 27)
      const night = dark(day)
      for (const { lot, a, f } of shops) {
        shop(c, lot, a, f, brand(id, f).awn, snow, night)
        hit('shop', { f }, lot.cx, lot.cy - a.h * 0.25, a.r / 2)
      }
      if (me?.way && !inside) path(c, me.way, scale)
      const drawPerson = (p, i) => {
        const a = states[i]
        if (!a.way) return
        const z = mini ? 14 : clamp(14 / scale, 14, 21)
        traveller(c, a, p.h, k, z)
        hit('person', { h: p.h }, a.x, a.y - (a.mode === 2 ? 0 : z * 0.38), 9)
      }
      people.forEach((p, i) => {
        if (p !== me) drawPerson(p, i)
      })
      lights(c, map, day, lit, shops, margin)
      if (me) drawPerson(me, index)
      if (aim) {
        const radius = me ? 16 : shopHere ? shopHere.a.r * 0.74 + 3 : 38
        ring(c, aim.x, aim.y - (me && a.way && !inside ? 4 : 0), Math.max(radius, 13 / scale), scale)
      }
      c.restore()
      return { me, a, settling: zoom !== goal }
    },
  }
}
