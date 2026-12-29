import { clamp, lerp } from '../view/core.js'
import { G, hits, mixh, rnd, sel } from '../view/kit.js'
import { lowMoodMark, pickMood } from '../view/mood.js'
import { healthMark, pickHealth } from '../view/health.js'
import { paint, house, shop, traveller, lights, dark } from './art.js'
import { streets } from './streets.js'
import { district, commute, weather } from './commute.js'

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

const target = (person, a) =>
  a.way || a.at === 'square' ? a : a.at === 'work' ? { x: person.lot.cx, y: person.lot.cy } : person.home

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
  let base, band, reading, last, camera
  const signs = []
  const moods = []
  // Used again for every picture, so a day of commuting leaves little to clean up.
  // `draw` hands out one of the states: read it before the next picture.
  const states = [],
    lit = [],
    atWork = new Map(),
    lowAtWork = new Map(),
    groups = [],
    bearers = [],
    markX = [],
    markY = []
  return {
    marked(x, y) {
      const h = pickHealth(signs, x, y) || pickMood(moods, x, y)
      if (h) return { id, h, kind: 'person' }
    },
    get sample() {
      return reading
    },
    draw(c, box, k, day, dt, inside, time, RM) {
      const { x, y, w, h } = box
      signs.length = moods.length = 0
      if (w < 2 || h < 2) return
      const selected = sel?.id === id ? sel : null
      const key = [k, town.folk.v, selected?.h?.i, selected?.f?.id].join()
      if (last !== key) {
        last = key
        reading = read(k, selected?.h, selected?.f)
      }
      const { shops, people } = reading
      let index = -1
      for (let i = 0; i < people.length; i++) {
        commute(people[i], day, (states[i] ||= {}))
        if (index < 0 && people[i].h === selected?.h) index = i
      }
      const me = people[index]
      const a = me && states[index]
      const shopHere = shops.find((s) => s.f === selected?.f)
      const aim = me
        ? inside && me.home
          ? me.home
          : target(me, a)
        : shopHere
          ? { x: shopHere.lot.cx, y: shopHere.lot.cy }
          : selected?.hall
            ? map.hall
            : null
      const fit = mini
        ? Math.max(w / (map.w + margin), h / (map.h + margin))
        : Math.min(w / (map.w + 54), h / (map.h + 54))
      const focus = aim && (!RM || inside || !me?.way)
      const goal = focus ? Math.max(inside ? 2.5 : me ? 1.55 : 1, fit * (inside ? 3.3 : me ? 2.25 : 1.6)) : fit
      // Keep the last camera while a card slides away. Both the viewport
      // and the target change at once, especially on a portrait phone.
      const next = {
        scale: goal,
        x: x + w / 2 - (focus ? aim.x : map.w / 2) * goal,
        y: y + h / 2 - (focus ? aim.y : map.h / 2) * goal,
      }
      let settling = false
      if (!camera || RM || (mini && !town.matchedRun)) camera = next
      else
        for (const key of ['scale', 'x', 'y']) {
          const delta = Math.abs(next[key] - camera[key])
          if (delta < (key === 'scale' ? 0.0003 : 0.25)) camera[key] = next[key]
          else {
            camera[key] = lerp(camera[key], next[key], 1 - Math.exp(-dt * 14))
            settling = true
          }
        }
      const scale = camera.scale
      const width = Math.min(w, (map.w + 2 * margin) * scale),
        height = Math.min(h, (map.h + 2 * margin) * scale)
      const left = clamp(camera.x, x + (w + width) / 2 - (map.w + margin) * scale, x + (w - width) / 2 + margin * scale)
      const top = clamp(
        camera.y,
        y + (h + height) / 2 - (map.h + margin) * scale,
        y + (h - height) / 2 + margin * scale,
      )
      const { warmth, snow } = weather(id, time)
      if (!base || band.warmth !== warmth || band.snow !== snow) {
        const density = clamp(fit * G.d * (mini ? 1 : 1.35), mini ? 0.33 : 1.2, mini ? 0.85 : 1.85)
        base = paint(map, density, margin, warmth, snow)
        band = { warmth, snow }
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
      // Use the current camera even during a pan. The box encloses the
      // rounded clip. Leave extra room for shadows and light at its edges.
      const x0 = (x - left) / scale, x1 = (x + w - left) / scale
      const y0 = (y - top) / scale, y1 = (y + h - top) / scale
      const outside = (cx, cy, pad) =>
        cx < x0 - pad || cx > x1 + pad || cy < y0 - pad || cy > y1 + pad
      const night = dark(day)
      lit.length = 0
      for (let i = 0; i < people.length; i++) {
        const { home, h } = people[i]
        // The window glow extends 17 units from a point 7 below home.
        if (!home || outside(home.x, home.y, 26)) continue
        house(c, home, snow)
        if (states[i].at === 'home' && night > 0) lit.push(people[i])
        hit('house', { h }, home.x, home.y, 12)
      }
      hit('hall', { hall: 1 }, map.hall.x, map.hall.y, 27)
      for (const { lot, a, f } of shops) {
        // Shop glows still use the full list in lights().
        if (outside(lot.cx, lot.cy, a.r + a.h + 6)) continue
        c.fillStyle = 'rgba(230,211,170,.25)'
        c.beginPath()
        c.roundRect(lot.cx - a.r / 2 - 3, lot.cy - a.r / 2 - 1, a.r + 6, a.r + 6, 4)
        c.fill()
        c.fillStyle = 'rgba(26,26,21,.32)'
        c.fillRect(lot.cx - a.r / 2 + 4, lot.cy - a.r / 2 + 3, a.r, a.r)
        shop(c, lot, a, f, brand(id, f).awn, snow, night)
        hit('shop', { f }, lot.cx, lot.cy - a.h * 0.25, a.r / 2)
      }
      if (me?.way && !inside) path(c, me.way, scale)
      const z = mini ? 14 : clamp(14 / scale, 14, 21)
      const drawPerson = (p, i) => {
        const a = states[i]
        if (!a.way && a.at !== 'square') return
        traveller(c, a, p.h, k, z, p.health)
        hit('person', { h: p.h }, a.x, a.y - (a.mode === 2 ? 0 : z * 0.38), 9)
      }
      for (let i = 0; i < people.length; i++) if (i !== index) drawPerson(people[i], i)
      lights(c, map, day, lit, shops, margin)
      if (me) drawPerson(me, index)
      if (aim) {
        const radius = me ? 16 : shopHere ? shopHere.a.r * 0.74 + 3 : 38
        ring(c, aim.x, aim.y - (me && a.way && !inside ? 4 : 0), Math.max(radius, 13 / scale), scale)
      }
      // Keep the same symbol above a doorstep, pedestrian, bicycle or car,
      // even under the night tint. Co-workers share a mark per health state.
      atWork.clear()
      lowAtWork.clear()
      let sites = 0,
        others = 0
      function mark(p, px, py, mood = false) {
        if (mood) lowMoodMark(c, px, py, radius)
        else healthMark(c, p.health, px, py, radius)
        if (mini) return
        const sx = left + px * scale, sy = top + py * scale
        if (sx >= x && sx <= x + w && sy >= y && sy <= y + h)
          (mood ? moods : signs).push({ x: sx, y: sy, h: p.h, state: p.health, radius: radius * scale })
      }
      const radius = (mini ? clamp(scale * 7, 1.65, 3) : clamp(scale * 7, 4, 7)) / scale
      for (let i = 0; i < people.length; i++) {
        const p = people[i],
          a = states[i]
        if (a.at === 'work') {
          let group = atWork.get(p.lot)
          if (!group) {
            group = groups[sites++] ||= new Map()
            group.clear()
            atWork.set(p.lot, group)
          }
          if (!group.has(p.health) || p === me) group.set(p.health, p)
          if (p.h.m[k] < 40 && (!lowAtWork.has(p.lot) || p === me)) lowAtWork.set(p.lot, p)
          continue
        }
        const { x, y } = target(p, a)
        if (outside(x, y, z + radius * 2)) continue
        const lift = a.at === 'home' ? 3 : (a.mode === 2 ? z * 0.5 : z) + radius
        if (p.h.m[k] < 40) mark(p, x + radius * 2.5, y - lift, true)
        bearers[others] = p
        markX[others] = x
        markY[others++] = y - lift
      }
      // Paint in hit order. A nearby chevron must never obscure a health mark.
      for (const [lot, p] of lowAtWork) mark(p, lot.cx, lot.cy - 8 - radius * 2.5, true)
      for (let i = 0; i < others; i++) mark(bearers[i], markX[i], markY[i])
      for (const [lot, states] of atWork) {
        let x = lot.cx - (states.size - 1) * radius * 1.25
        for (const p of states.values()) {
          mark(p, x, lot.cy - 8)
          x += radius * 2.5
        }
      }
      c.restore()
      return { me, a, settling }
    },
  }
}
