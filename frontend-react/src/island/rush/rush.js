import { $, clock, count, el, esc, go, ICON, kOf, P, root, route, ruleHeld, ruleNow, ruleOnScreen, wk } from '../view/core.js'
import { cv, dig, dock, drawLoss, hits, leadingLoss, loss, openFrom, say, sel, sheet, shows, shut, start, swap } from '../view/kit.js'
import { GONE } from '../codes.js'
import { frame, on, watchSize } from '../view/lease.js'
import { player } from '../view/player.js'
import { T } from '../view/towns.js'
import { policyLabel } from '../view/policyLabels.js'
import { schedule } from './loop.js'
import { brand, scene } from './scene.js'
import { lowMoodKey } from '../view/mood.js'
import { healthKey } from '../view/health.js'
import './rush.css'

const gallery = () => route.v === 'places' || (route.v === 'leaders' && !route.a)
const number = (n) => n.toLocaleString('en-US')
const direction = { outbound: 'To work', returning: 'Going home', work: 'At work', home: 'At home' }
const gap = 12
function boxes(s, ids) {
  const w = s.x1 - s.x0,
    h = s.y1 - s.y0
  if (route.a && route.v !== 'compare') return [{ id: route.a, x: s.x0, y: s.y0, w, h }]
  const compare = route.v === 'compare'
  const cols = compare ? (w > 700 ? 2 : 1) : w > 800 ? (ids.length === 4 ? 2 : 3) : 2
  const rows = Math.ceil(ids.length / cols)
  const height = (h - gap) / rows
  return ids.map((id, i) => {
    const row = Math.floor(i / cols)
    const width = (w - gap) / Math.min(cols, ids.length - row * cols)
    return {
      id,
      x: s.x0 + gap + (i % cols) * width,
      y: s.y0 + gap + row * height,
      w: width - gap,
      h: height - gap,
    }
  })
}

function pick(x, y) {
  let best,
    score = Infinity
  for (const hit of hits) {
    const d = Math.hypot(hit.x - x, hit.y - y)
    if (d > Math.max(hit.r, hit.kind === 'person' ? 18 : 13)) continue
    const distance = d / Math.max(10, hit.r) - (hit.kind === 'person' ? 0.22 : 0)
    if (distance < score) {
      score = distance
      best = hit
    }
  }
  return best
}

// A leader's recorded observations, next to the same comparison as the
// other island. Use the full job count, independent of the street sample.
function after(id, t) {
  const d = count(id, t, 'w') - count('L_fixed', t, 'w')
  return d === 0
    ? ['Even', 'As many people in work']
    : [number(Math.abs(d)), (d > 0 ? 'more' : 'fewer') + ' people in work']
}
function pic({ c, w, h }, key, d) {
  const value = d.s[key]
  c.fillStyle = key === 'out' ? '#f7cf6b' : '#91e1bb'
  if (key === 'hall') {
    c.font = '600 26px "Figtree Variable"'
    c.fillText('$', w / 2 - 8, h - 5)
  } else {
    for (let i = 0; i < 10; i++) {
      c.globalAlpha = i < Math.round(value / 10) ? 1 : 0.18
      c.fillRect((i * w) / 10 + 1, h * 0.32, w / 10 - 2, h * 0.5)
    }
  }
}

export function bootRush(ready) {
  let maps,
    ids,
    meet,
    inside = false,
    day = 0.19,
    paused = false,
    following = false,
    settling = false,
    first = true
  let wake = () => {}
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const side = matchMedia('(min-width: 660px) and (max-height: 540px)')
  if (motion.addEventListener)
    on(motion, 'change', () => {
      if (motion.matches && !clock.feed) clock.on = false
      wake()
    })
  const trip = document.createElement('button')
  trip.className = 'trip'
  trip.hidden = true
  root.append(trip)
  trip.onclick = () => {
    paused = !paused
    wake()
  }
  cv.setAttribute('aria-label', 'Street map. Choose a person, business or town hall.')
  cv.setAttribute('aria-describedby', 'key')
  const jobless = el('button', 'jobless-link', '<b></b> want a job' + ICON.back)
  jobless.type = 'button'
  jobless.dataset.jobless = ''
  jobless.setAttribute('aria-controls', 'sheet')
  jobless.onclick = () => openFrom(jobless, () => dig({ beach: 1, id: route.a }))
  watchSize(dock, () => player.dock(dock.offsetHeight))
  watchSize($('header'), () => wake())

  // Keep the button itself in place while the count changes under a finger or keyboard focus.
  const report = el(
    'button',
    'town-summary',
    `<span id="work-count"></span><span class="trends">Town trends</span>
     <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M3 20h18M6 15V9m6 6V4m6 11v-4"/></svg>`,
  )
  report.type = 'button'
  report.title = 'How the town is doing'
  report.setAttribute('aria-label', report.title)
  report.setAttribute('aria-describedby', 'work-count')
  report.setAttribute('aria-controls', 'sheet')
  say.append(report)
  report.onclick = () => {
    if (sel?.town) return shut()
    dig({ town: 1, id: route.a })
    sheet.scrollTop = 0
    $('.tabs [aria-selected="true"]', sheet)?.focus({ preventScroll: true })
  }
  function select() {
    jobless.hidden = !!sel
    drawLoss()
    if (meet) meet.hidden = !!sel
    report.setAttribute('aria-expanded', !!sel?.town)
    if (sel?.town) clock.on = false
    inside = paused = false
    wake()
  }
  const focus = () => maps.get(route.a)?.sample
  function follow() {
    const resident = focus()
      ?.people.filter((p) => p.way)
      .sort((a, b) => b.way.L - a.way.L)[0]
    if (resident) dig({ id: route.a, h: resident.h })
  }

  start(null, {
    summaryText: $('#work-count', report),
    brand,
    after,
    pic,
    loop(draw) {
      wake = schedule(draw, () => settling || following)
    },
    stage() {
      if (side.matches && sheet.classList.contains('on'))
        return { x0: 0, y0: $('header').offsetHeight, x1: innerWidth - sheet.offsetWidth, y1: innerHeight }
    },
    resize() {
      maps.clear()
      wake()
    },
    title(v, a) {
      if (v === 'places') return ['Places', 'Choose a town to explore']
      if (v === 'compare') return ['Compare towns', 'Jobs and mood in the same week']
      if (v === 'leaders' && !a) return ['Leaders', 'See the decisions behind each town']
      return v === 'place' ? [P(a).name, ruleOnScreen(a), ruleHeld(a)] : [P(a).name, ruleNow(a)]
    },
    view() {
      select()
      ids = shows(route)
      maps = new Map()
      const mine = player.mine().find((id) => ids.includes(id))
      player.at((route.v === 'place' || route.v === 'compare') && mine)
      const corner = $('#corner')
      corner.replaceChildren()
      meet = null
      if (route.v === 'places' && player.ready) {
        corner.innerHTML = '<button id="begin" aria-haspopup="dialog">+ New town</button>'
        $('#begin').onclick = () => player.setup()
      } else if (route.v === 'place') {
        corner.innerHTML = '<button class="hall-link">Town hall</button>'
        corner.prepend(loss, jobless)
        $('.hall-link').onclick = () => dig({ id: route.a, hall: 1 })
      } else if (route.v === 'compare' && T(ids[0]).matchedRun && T(ids[0]).matchedRun === T(ids[1]).matchedRun) {
        // Each small map is one button that enters the town. Stay in Compare
        // to see the same household under both sets of rules.
        const id = ids[0]
        meet = el('button', 'meet-pair', 'Meet a resident')
        meet.onclick = () => {
          const k = kOf(id, clock.t)
          const h = T(id).hh.find(person => person.J[k] !== GONE)
          if (h) openFrom(meet, () => dig({ id, h }))
        }
        corner.append(meet)
      }
      if (first && !motion.matches && !clock.feed && route.v !== 'leaders') clock.on = true
      if (route.v === 'leaders' && route.a) clock.on = false
      trip.hidden = true
    },
    labels(s) {
      if (!gallery() && route.v !== 'compare') return []
      const compare = route.v === 'compare'
      return boxes(s, ids).flatMap(({ x, y, w, h, id }, i) => {
        const name = esc(P(id).name),
          lead = route.v === 'leaders'
        const policy = `<span class="town-policy" data-n="policy:${id}"></span>`
        const detail = compare ? `<span data-n="jobs:${id}"></span>` : lead ? '<span>' + esc(ruleNow(id)) + '</span>' : policy
        const open = {
          x,
          y,
          w,
          h,
          cls: 'map-link',
          town: id,
          html: '<strong><b>' + name + '</b>' + detail + '</strong>',
          go: () => go(lead ? 'leaders-' + id.slice(2) : id),
          aria: (lead ? 'Read decisions for ' : 'Explore ') + P(id).name,
        }
        return compare
          ? [
              { ...open, y: y + 46, h: h - 46, html: '<strong>' + detail + '</strong>' },
              { ...swap(i), x, y, w, h: 44, cls: 'town-choice', html: `<span class="switch-town">${name}${ICON.down}</span>${policy}` },
            ]
          : [open]
      })
    },
    num(key, id, t) {
      if (key === 'policy') {
        const town = T(id)
        const week = route.v === 'places' && !town.recorded ? Math.min(town.live, clock.fronts.get(id) ?? town.live) : t
        return policyLabel(id, week)
      }
      return number(count(id, t, 'w')) + ' in work · Mood ' + Math.round(wk(id, 'mood', t)) + '/100'
    },
    loss: () => (route.v === 'place' && !sel ? leadingLoss(route.a) : null),
    say(t) {
      if (route.v !== 'place') return ''
      const looking = number(count(route.a, t, 'l'))
      if (jobless.firstChild.textContent !== looking) jobless.firstChild.textContent = looking
      return '<b>' + number(count(route.a, t, 'w')) + '</b> in work out of ' + number(T(route.a).hh.length)
    },
    beat() {
      return [focus()?.people.length, sel?.h?.i, !!sel, focus()?.shops.length].join()
    },
    key() {
      const r = focus()
      const cues = healthKey + '<span>Cooler colors mean lower town mood</span>' + lowMoodKey
      if (route.v !== 'place' || !r) return cues
      const shops = r.shops.length < r.open ? ' · ' + r.shops.length + ' of ' + r.open + ' businesses' : ''
      return (
        '<span>Illustrated trips · ' +
        r.people.filter((p) => p.home).length +
        ' homes shown' +
        shops +
        '</span><span>Bigger shops take a larger share of sales</span>' +
        (r.people.some((p) => p.square) ? '<span>Shown by town hall · No home</span>' : '') +
        cues
      )
    },
    more() {
      return route.v === 'place' && focus()?.people.some((p) => p.way) ? ['Follow a commuter', follow] : null
    },
    at(x, y) {
      for (const map of maps.values()) {
        const person = map.marked(x, y)
        if (person) return person
      }
      return pick(x, y)
    },
    select,
    unselect(trigger) {
      if (report.getAttribute('aria-expanded') === 'true') {
        // Keep the week just inspected, even if playback was running before opening the card.
        clock.on = false
        if (!trigger && sheet.contains(document.activeElement)) frame(() => report.focus({ preventScroll: true }))
      }
      select()
    },
    get inside() {
      return inside
    },
    enter(v) {
      inside = v
      wake()
    },
    frame(c, dt, s) {
      const RM = motion.matches
      const mini = gallery() || route.v === 'compare'
      if (!RM && (clock.on || following) && !(sel?.h && paused)) day = (day + dt / 22) % 1
      settling = following = false
      let caption = ''
      const rows = boxes(s, ids)
      let complete = true
      for (const box of rows) {
        const { id } = box,
          t = T(id)
        if (!maps.has(id)) maps.set(id, scene(t, !mini && innerHeight > innerWidth * 1.15, mini))
        const map = maps.get(id)
        if (route.v === 'compare') {
          box.y += 46
          box.h -= 46
        }
        const time = route.v === 'places' && !t.recorded ? (clock.fronts.get(id) ?? 0) : clock.t
        const drawn = map.draw(c, box, kOf(id, time), day, dt, inside, time, RM)
        if (!drawn) {
          complete = false
          continue
        }
        settling ||= drawn.settling
        const { me, a } = drawn
        if (me?.way && !inside) {
          following = !RM && !paused
          caption = RM ? 'Route to ' + me.firm.n : direction[a.at] + ' · ' + (paused ? 'Resume trip' : 'Pause trip')
        }
      }
      trip.hidden = !caption
      if (caption) {
        if (trip.textContent !== caption) trip.textContent = caption
        trip.disabled = RM
        trip.style.top = s.y0 + (route.v === 'compare' ? 64 : 8) + 'px'
        trip.style.left = (s.x0 + s.x1) / 2 + 'px'
      }
      if (complete && !gallery()) player.onDraw?.((id) => ids.includes(id))
      if (first) {
        first = false
        ready()
      }
    },
  })
}
