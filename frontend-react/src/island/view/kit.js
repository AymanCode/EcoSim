// The page around the island: header, dock, side panel, taps and the loop.
import {
  $,
  $$,
  ICON,
  P,
  RM,
  avg,
  choosePlace,
  clamp,
  clock,
  decisionsOf,
  eachAt,
  el,
  esc,
  fit,
  folkOf,
  go,
  grow,
  hv,
  kOf,
  lerp,
  loop,
  mix,
  money,
  navNow,
  parse,
  plain,
  ramp,
  root,
  route,
  settle,
  signCash,
  since,
  stepF,
  stepOf,
  timebar,
  when,
  yearWeek,
} from './core.js'
import { Cards } from './cards.js'
import { explore } from './explore.js'
import { T, towns } from './towns.js'
import { knownFirm } from './resident.js'
import { headlineLoss } from './staffing.js'
import { GONE, UNABLE, tickOfStep } from '../codes.js'
import { Person } from '../live/person.js'
import { Graph } from './graph.js'
import { Hall } from './hall.js'
import { LEADERS, PLACES, need } from './recorded.js'
import { frame, lease, on, onClose, watchSize } from './lease.js'
import { player } from './player.js'
import { HEALTH_COLORS } from './health.js'
export { HEALTH_COLORS, HEALTH_LABELS } from './health.js'

const page_ =
  () => `<canvas id="cv"></canvas><div id="labels"></div><header><button id="back" aria-label="Back" hidden>${ICON.back}</button><h1 id="h1"></h1><div id="corner"></div></header>
<div id="dock"><div id="say"><button type="button" data-loss aria-controls="sheet" hidden></button><p></p><button id="more" hidden><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></button></div><div id="key"></div><div id="ask" hidden></div><div id="tb"></div><nav aria-label="Main"><a href="#places">Places</a><a href="#compare">Compare</a><a href="#leaders">Leaders</a></nav></div><aside id="sheet"></aside><div id="pick" role="dialog" aria-label="Choose a place"></div>`
export let cv, labels, dock, sheet, say, ask, loss
// The arrow from what a number was to what it is now.
const TO =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="to"><path d="M4 12h15M13 6l6 6-6 6"/></svg>'
let guide
export const featuredBusiness = () => guide.business
const TRADE = {
    f: ['Food', '#ef6f5c'],
    s: ['Services', '#5fa9e6'],
    h: ['Homes', '#b691e8'],
    c: ['Care', '#66c99c'],
    p: ['Town hall jobs', '#dfb04c'],
  },
  CODE = { Food: 'f', Services: 's', Housing: 'h', Healthcare: 'c', PublicWorks: 'p' }
export const TRADES = {
  Food: 'food shop',
  Services: 'services',
  Housing: 'homes to rent',
  Healthcare: 'care',
  PublicWorks: 'town hall jobs',
}
export const low = (n) => n.replace('The', 'the').replace('Fixed', 'fixed'),
  rnd = (n) => {
    const x = Math.sin(n * 127.1 + 11.7) * 43758.5453
    return x - Math.floor(x)
  }
const secondReadingWeek = tickOfStep(1) - 1
export const householdValue = (h, key, t) => {
  if (h instanceof Person && h.P.k >= 1 && t < secondReadingWeek) {
    const values = h[key]
    return lerp(values[0], values[1], Math.max(0, t) / secondReadingWeek)
  }
  return hv(h, key, t)
}
export const saved = (h, t) => Math.max(0, householdValue(h, 'c', t)),
  alive = (f, k) => k >= f.from_ && k - f.from_ < f.st.length && f.z[k - f.from_] !== 'x',
  staff = (f, k) => (alive(f, k) ? f.st[k - f.from_] : 0),
  weak = (f, k) => alive(f, k) && f.z[k - f.from_] === 's'
// Mood runs from 0 to 100. The weather uses fixed ends, so a week looks the same whatever comes later. Snow falls when a town's mood is under 40.
export const mLo = 10,
  mHi = 80,
  SNOW = 0.37
export const mood01 = (id, t) => clamp((avg(id, 'mood', t) - mLo) / (mHi - mLo), 0, 1),
  glad = (id, t) => {
    const { M, ids } = T(id).folk,
      f = Math.min(stepF(t), T(id).k),
      k = Math.floor(f),
      next = Math.min(k + 1, T(id).k) - k
    let n = 0
    eachAt(id, k, (q) => {
      if (M[q] + (M[q + next] - M[q]) * (f - k) >= 50) n++
    })
    return (n / ids.length) * 100
  }

export let G = null,
  wide = false,
  app = null,
  pair = ['halden', 'verity'],
  q = '',
  sel = null,
  hits = [],
  tb = null,
  now = 0
const isOn = () => sheet.classList.contains('on')
let headerEl = null,
  stageDirty = true,
  headerH = 0,
  dockTop = 0,
  sheetH = 0
const dirtyStage = () => {
  stageDirty = true
}
// The part of the screen the picture may use right now.
export const stage = () => {
  const custom = app.stage?.()
  if (custom) return custom
  if (stageDirty) {
    headerH = headerEl ? headerEl.offsetHeight : 0
    dockTop = dock.offsetTop
    sheetH = sheet.offsetHeight
    stageDirty = false
  }
  const on_ = isOn()
  return {
    x0: 0,
    y0: headerH * (app.under ? 0 : 1),
    x1: on_ && wide ? G.w - 420 : G.w,
    y1: on_ && !wide ? G.h - sheetH : dockTop,
  }
}
export const show = (html, kind = '') => {
  if (html != null) {
    sheet.innerHTML = html
    sheet.dataset.k = kind
  }
  sheet.classList.add('on')
  dock.classList.toggle('side', wide)
  dirtyStage()
  const x = $('.shead .x', sheet),
    b = $('.shead .b', sheet)
  if (x) x.onclick = shut
  if (b) b.onclick = stepBack
}
export function shut() {
  const was = sel
  sel = null
  upd = null
  trail.length = 0
  if (was && ran) clock.on = true
  ran = false
  const trigger = opener
  opener = null
  app.unselect?.(trigger)
  if (route.v === 'leaders' && route.a) {
    if (was) return Lead.draw()
    sheet.classList.remove('on')
    dock.classList.remove('side')
    dirtyStage()
    return go('leaders')
  }
  sheet.classList.remove('on')
  dock.classList.remove('side')
  dirtyStage()
  if (trigger) frame(() => {
    if (isOn()) return
    drawLoss()
    let target = trigger
    if (!trigger.isConnected) {
      if (trigger.matches('[data-jobless]')) target = $('#corner [data-jobless]')
      else if (trigger.matches('[data-loss]')) target = loss
      else if ($('[data-n^="l:"]', trigger)) target = $('#labels button [data-n^="l:"]')?.closest('button')
    }
    // Looking around in the Staff chart can end in a week without a loss to come back to.
    if (target === loss && loss.hidden) target = beside()
    target?.focus({ preventScroll: true })
  })
}
export const head = (a, b) =>
  `<div class="shead">${trail.length ? `<button class="b" aria-label="Back to the last card">${ICON.back}</button>` : ''}<h2>${a}<small>${b}</small></h2><button class="x" aria-label="Close">${ICON.x}</button></div>`

// Three states of health, the same on every page: 2 well, 1 poorly but able to work, 0 too ill to work.
export const hp = (h, k) => (h.J[k] === UNABLE || h.J[k] === GONE ? 0 : h.he[k] < 50 ? 1 : 2),
  SICK = HEALTH_COLORS[0],
  HEALTH = ['Too ill to work', 'Poorly', 'Well']
export const healthCounts = (id, t) => {
  const { J, E } = T(id).folk
  let unable = 0, poorly = 0, here = 0
  eachAt(
    id,
    kOf(id, t),
    (q) => {
      if (J[q] === GONE) return
      here++
      if (J[q] === UNABLE) unable++
      else if (E[q] < 50) poorly++
    },
    folkOf(id).length,
  )
  return { unable, poorly, here }
}
// people counted on the page: the ones in the town, times how often they are repeated in a bigger one
const said = (id, n) => Math.round(n * grow(id)).toLocaleString('en-US')
export const sells = (f) => f.k === 'Food' || f.k === 'Services',
  share = (f, k) => (sells(f) ? f.sh[k] : 0),
  spent = (f) => (f.k === 'Food' ? 'on food' : 'on services')
export const giant = (id, k) =>
    T(id)
      .firms.filter((f) => sells(f) && !f.b && alive(f, k))
      .sort((a, b) => b.sh[k] - a.sh[k])[0] || null,
  GIANT = 0.3
// Nobody but the town may be selling yet.
export const noShops = (id, k) =>
  T(id).firms.some((f) => sells(f) && f.b && alive(f, k)) ? 'The town co-ops make every sale' : 'No shops yet'
export const warm = (id, t) => mood01(id, t),
  TEMP = ['#4f79ad', '#8a8fa8', '#f0a44e']
export const lensSay = (id, t) => {
  const k = stepOf(t)
  if (q === 'health') {
    const { unable, poorly, here } = healthCounts(id, t)
    return `<b>${said(id, unable + poorly)}</b>of ${said(id, here)} in poor health, ${said(id, unable)} too ill to work`
  }
  if (q === 'biz') {
    if (route.v === 'place') {
      const count = T(id).firms.filter((f) => sells(f) && alive(f, k)).length
      return count
        ? `<b>${count}</b>${count === 1 ? 'business open' : 'businesses open'} this week`
        : 'No businesses open this week'
    }
    const g = giant(id, k)
    return !g
      ? noShops(id, k)
      : g.sh[k] >= GIANT
        ? `<b>$${Math.round(g.sh[k] * 100)}</b>of every $100 ${spent(g)} goes to ${esc(g.n)}`
        : `<b>$${Math.round(g.sh[k] * 100)}</b>of every $100 ${spent(g)} is the most any shop gets`
  }
  if (q === 'mood')
    return `<b>${Math.round(avg(id, 'mood', t))}</b>out of 100 is the mood here. ${((n) => `${n ? said(id, n) : 'Nobody'} ${n ? (said(id, n) === '1' ? 'person feels' : 'people feel') : 'feels'} low`)(lowN(id, t))}`
  return ''
}
// People whose mood is under 40, among the ones on the page.
const lowN = (id, t) => {
  const { M } = T(id).folk
  let n = 0
  eachAt(
    id,
    kOf(id, t),
    (q) => {
      if (M[q] < 40) n++
    },
    folkOf(id).length,
  )
  return n
}
// What is most worth saying about a town right now: a giant, then a health crisis, then whatever the page says.
export const headline = (id, t, alt) => {
  const k = stepOf(t),
    g = giant(id, k),
    { unable, poorly, here } = healthCounts(id, t)
  return g && g.sh[k] >= GIANT
    ? `<b>$${Math.round(g.sh[k] * 100)}</b>of every $100 ${spent(g)} goes to ${esc(g.n)}`
    : here && unable + poorly >= here * 0.35
      ? `<b>${said(id, unable + poorly)}</b>of ${said(id, here)} in poor health`
      : alt
}
// A real loss of staff is about the whole town, so a sample or a repeated crowd does not get one.
export const leadingLoss = (id) =>
  grow(id) === 1 && folkOf(id).length === T(id).hh.length ? headlineLoss(T(id), clock.t) : null
const lossWords = ({ firm, before, after, from, to, setup }) => {
  const [was, is] = [before, after].map((n) => n.toLocaleString('en-US')),
    digits = (was + is).length,
    weeks = `<span>weeks ${from} to ${to}</span>`
  return setup
    ? `<span>Setup is over. ${esc(firm.n)}: <strong>${was} ${TO} ${is}</strong> staff, ${weeks}</span>`
    : `<b class="${digits > 7 ? 'longest' : digits > 4 ? 'long' : ''}">${was} ${TO} ${is}</b> <span>staff at ${esc(firm.n)}, ${weeks}</span>`
}
// The page says which loss leads, if any. The button itself stays, so focus stays with it.
const beside = () => $('.town-summary') ?? $('#more')
export function drawLoss() {
  const found = app.loss?.(),
    s = found ? lossWords(found) : '',
    held = !sel && document.activeElement === loss
  if (s && loss.said !== s) loss.innerHTML = loss.said = s
  const wasHidden = loss.hidden
  loss.hidden = !found
  if (wasHidden !== loss.hidden) dirtyStage()
  // An open card is left through its own buttons first, as with Town trends.
  loss.disabled = !!sel
  if (held && !found) beside().focus({ preventScroll: true })
}
function openLoss() {
  const { a: id } = route,
    f = app.loss?.()?.firm
  if (!sel && knownFirm(T(id), f, stepOf(clock.t))) openFrom(loss, () => dig({ id, f, staff: true }))
}
export const LENS = [
  ['all', 'All'],
  ['health', 'Health'],
  ['biz', 'Business'],
  ['mood', 'Mood'],
]

export const _mx = {},
  mixh = (a, b, u) =>
    (_mx[a + b + u] ||=
      '#' +
      mix(a, b, u)
        .match(/\d+/g)
        .map((n) => (+n).toString(16).padStart(2, '0'))
        .join(''))

export const moodWord = (v) => (v >= 60 ? 'High' : v >= 40 ? 'Fair' : v >= 12 ? 'Low' : 'Very low'),
  coinWord = (v) => money(v)
export let upd = null // refreshes the open card without rebuilding it, so a drag on the strip never breaks
export const story = (h, t) => {
  const k = Math.min(stepOf(t), h.P.k),
    { s, J } = h,
    yr = (a) => {
      const q_ = yearWeek(Math.max(0, a * 4 - 1))
      return `year ${q_.y}`
    }
  let a = k
  while (a > 0 && J[a - 1] === J[k]) a--
  const n = k - a,
    len = n < 1 ? 'since this month' : n < 13 ? `for ${n} month${n === 1 ? '' : 's'}` : `since ${yr(a)}`
  return `${s[k] === 'w' ? 'Here' : s[k] === 'l' ? 'No job' : 'Ill'} ${a === 0 ? 'from the start' : len}.`
}
// Cards remember where you came from: back steps to the previous one with its own view, close goes all the way out.
const trail = []
let ran = false
let opener = null
export function openFrom(button, open) {
  open()
  if (!isOn()) return
  opener = button
  sheet.scrollTop = 0
  $('.shead .x', sheet).focus({ preventScroll: true })
}
const card = () => sel && Cards.open(sel)
// Cards are rebuilt on Back. Resolve the same person or business in the new DOM.
function returnTo(z, source) {
  const buttons = () => $$('[data-job-staff]', sheet).filter(b => b.dataset.jobStaff === String(z.f.id))
  const row = z.staff ? Math.max(0, buttons().indexOf(document.activeElement)) : 0
  const top = sheet.scrollTop
  const crewLeft = $('.crew', sheet)?.scrollLeft
  const scroll = []
  for (let node = source ?? buttons()[row]; node && node !== sheet; node = node.parentElement)
    scroll.push(node.scrollTop)
  return () => {
    const crew = $('.crew', sheet)
    if (crew && crewLeft != null) crew.scrollLeft = crewLeft
    const mark = source?.dataset.back
    const target = mark ? $(`[data-back="${mark}"]`, sheet)
      : z.h ? crew?.men?.get(z.h)
      : z.staff ? buttons()[row] : $('.shead .employer', sheet)
    let node = target
    for (const y of scroll) {
      if (!node || node === sheet) break
      node.scrollTop = y
      node = node.parentElement
    }
    sheet.scrollTop = top
    const control = target ?? $('.shead .x', sheet)
    control.focus({ preventScroll: true })
  }
}
export function openStaff(id, f) {
  if (sel?.id !== id || !knownFirm(T(id), f, stepOf(clock.t))) return
  dig({ id, f, staff: true })
}
export function dig(z, source) {
  // the weeks that have arrived run ahead of the one on screen: a shop from a later week has nothing to show yet
  if (z.f?.from_ > stepOf(clock.t)) return
  const restore = sel && (source || z.staff) && returnTo(z, source)
  if (sel) trail.push({ sel, restore, ...(app.was?.() || {}) })
  else {
    trail.length = 0
    ran = clock.on
    clock.on = false
  }
  selectCard(z)
  if (restore) {
    sheet.scrollTop = 0
    $('.shead .b', sheet).focus({ preventScroll: true })
  }
}

// Replacing a detail keeps its original opener, clock and Back destination.
export function selectCard(z) {
  sel = z
  app.select?.()
  card()
}
function stepBack() {
  const b = trail.pop()
  if (!b) return shut()
  sel = b.sel
  app.select?.()
  app.again?.(b)
  card()
  b.restore?.()
}

// A decision as people read it: the rule, what it was, what it is now. Two changes make two rows.
export const Decide = {
  rows: (d, id, t) =>
    d.kept
      ? '<p class="act">No rule changed</p>'
      : `<div class="chg">${d.list.map((c) => `<div><p class="act"><span>${c.noun}</span>${c.to ? ` <em>${c.from ? `${c.from} ${TO} ` : ''}<b>${c.to}</b></em>` : ''}</p>${Decide.does(c, id, t) ? `<p class="does">${Decide.does(c, id, t)}</p>` : ''}${c.flip ? '' : `<div class="lev"><div class="bar"><i data-to="${c.b * 100}" style="width:${c.a * 100}%"></i><u style="left:${c.a * 100}%"></u></div></div>`}</div>`).join('')}</div>`,
  does: (c, id, t) => c.does?.(c, id, t) || '',
  again(host, d, id, t) {
    const P = $$('.does', host)
    d.list
      .map((c) => Decide.does(c, id, t))
      .filter(Boolean)
      .forEach((s, i) => {
        if (P[i] && P[i].textContent !== s) P[i].textContent = s
      })
  },
  slide(host) {
    frame(() => frame(() => $$('.lev i', host).forEach((i) => (i.style.width = i.dataset.to + '%'))))
  },
}

// The AI leader: a small robot with a mayor's chain, and its words in a bubble that fills in as it writes. Nobody should mistake them for ours.
export const HEARD = ['The AI leader, in short', 'The AI leader wrote'],
  Bot = {
    draw(c, x, y, z, talk = 0, blink = 0) {
      c.save()
      c.translate(x, y)
      c.scale(z, z)
      const eye = '#7ff0d8'
      c.fillStyle = '#b9ccd0'
      c.fillRect(-0.018, -1, 0.036, 0.14)
      disc(c, 0, -1, 0.055, '#f7cf6b')
      rr(c, -0.3, -0.36, 0.6, 0.36, 0.1, '#2f5f7a')
      c.strokeStyle = '#f7cf6b'
      c.lineWidth = 0.05
      c.beginPath()
      c.moveTo(-0.2, -0.35)
      c.quadraticCurveTo(0, -0.05, 0.2, -0.35)
      c.stroke()
      disc(c, 0, -0.17, 0.075, '#f7cf6b')
      disc(c, 0, -0.17, 0.038, '#b67a1b')
      rr(c, -0.41, -0.72, 0.08, 0.2, 0.03, '#93aeb4')
      rr(c, 0.33, -0.72, 0.08, 0.2, 0.03, '#93aeb4')
      rr(c, -0.35, -0.88, 0.7, 0.5, 0.14, '#e4eff0')
      rr(c, -0.27, -0.81, 0.54, 0.36, 0.09, '#0c2b36')
      for (const s of [-1, 1])
        rr(c, s * 0.12 - 0.042, -0.725 + blink * 0.035, 0.084, 0.1 * (1 - blink * 0.8), 0.035, eye)
      if (talk)
        for (let i = 0; i < 5; i++) {
          const h = 0.025 + 0.06 * Math.abs(Math.sin(talk * 9 + i * 1.9))
          rr(c, -0.115 + i * 0.05, -0.545 - h / 2, 0.032, h, 0.012, eye)
        }
      else rr(c, -0.08, -0.555, 0.16, 0.026, 0.012, eye)
      c.restore()
    },
    says: (d, id) =>
      d.mine
        ? ''
        : T(id).ai
          ? `<button class="says" aria-expanded="false"><canvas class="bot" aria-hidden="true"></canvas><span class="bub"><b><i>${HEARD[0]}</i> <u>Read all</u></b><span class="why">${d.brief}</span></span></button>${d.odd ? `<p class="odd">${d.odd}</p>` : ''}`
          : `<p class="why">${d.why}</p>`,
    note: (id) =>
      !T(id).recorded && !T(id).ai?.some((d) => !d.mine)
        ? ''
        : T(id).ai
          ? 'The leader is Claude Haiku, an AI. It picks the rules and writes the reasons.'
          : 'Sample leader and reason. Simulated town.',
    // the words appear as if it were writing them; the bubble has its full size from the start, so nothing below it moves
    write(host, d) {
      const box = $('.says', host)
      if (!box) return
      const p = $('.why', box),
        all = box.getAttribute('aria-expanded') === 'true',
        s = plain(all ? d.why : d.brief),
        t0 = performance.now(),
        run = (p.run_ = {}),
        g = (box.g_ ||= fit($('.bot', box)))
      $('i', box).textContent = HEARD[+all]
      $('u', box).textContent = all ? 'Shorter' : 'Read all'
      box.onclick = () => {
        box.setAttribute('aria-expanded', !all)
        Bot.write(host, d)
      }
      const ms = RM ? 0 : Math.min(1500, 260 + s.length * 7),
        a = el('span', '', ''),
        b = el('span', 'off', '')
      const at = (n) => {
        a.textContent = s.slice(0, n)
        b.textContent = s.slice(n)
      }
      p.replaceChildren(a, b)
      at(ms ? 0 : s.length)
      const face = (talk, bl) => {
        g.c.clearRect(0, 0, g.w, g.h)
        Bot.draw(g.c, g.w / 2, g.h - 1, g.h - 4, talk, bl)
      }
      face(0, 0)
      if (!ms) return
      const step = (t) => {
        if (!p.isConnected || p.run_ !== run) return
        const u = clamp((t - t0) / ms, 0, 1)
        at(Math.round(s.length * u))
        face(u < 1 ? (t - t0) / 1000 + 0.01 : 0, 0)
        if (u < 1) frame(step)
      }
      frame(step)
    },
  }

// One leader: a decision at a time. What the leader saw, why it acted, and what followed next to the town with fixed rules.
const Lead = {
  i: 0,
  stop: null,
  key: '',
  seen: 0,
  known: (id) => decisionsOf(id).filter((d) => d.t <= clock.live),
  open() {
    const D = this.known(route.a)
    this.stop = null
    this.i = Math.max(0, D.filter((d) => d.t <= clock.t).length - 1)
    this.draw()
  },
  draw() {
    const id = route.a,
      D = this.known(id),
      d = D[this.i],
      pic = (k, g) => app.pic(g, k, d, id)
    this.key = ''
    this.seen = D.length
    if (!d)
      return show(
        decisionsOf(id).length
          ? `<p class="act">No decision yet</p><p class="plain">All four start the same.</p>`
          : `<p class="act">Never changes a rule</p><p class="plain">Same people, same shops, same start. The other three are measured against it.</p>`,
      )
    show(`<div class="st"><button data-d="-1" aria-label="Earlier decision" ${this.i ? '' : 'disabled'}>${ICON.back}</button><div>${when(d.t).replace('y', 'Y')}<ol aria-label="Decision ${this.i + 1} of ${D.length}">${D.map((_, i) => `<li class="${i === this.i ? 'on' : ''}"></li>`).join('')}</ol></div><button data-d="1" aria-label="Later decision" ${this.i < D.length - 1 ? '' : 'disabled'}><span style="display:grid;rotate:180deg">${ICON.back}</span></button></div>
      ${Decide.rows(d, id, clock.t)}
      <div class="saw"><div><canvas data-c="out"></canvas><b>${d.s.out} of 100</b>want a job</div><div><canvas data-c="hall"></canvas><b>${money(d.s.hall)}</b>in the hall</div><div><canvas data-c="mood"></canvas><b>${d.s.mood} of 100</b>mood</div></div>
      ${Bot.says(d, id)}<div class="gap"></div><p class="note">${Bot.note(id)}</p>`)
    Decide.slide(sheet)
    Bot.write(sheet, d)
    $$('[data-d]', sheet).forEach((b) => (b.onclick = () => this.jump(this.i + +b.dataset.d)))
    for (const c of $$('.saw canvas', sheet)) if (c.offsetWidth) pic(c.dataset.c, fit(c))
    this.tick()
  },
  jump(i) {
    const d = this.known(route.a)[i]
    if (!d) return
    this.i = i
    clock.t = d.t
    this.stop = Math.min(d.t + 26, Math.max(d.t + 1, clock.live))
    if (RM) clock.t = this.stop
    else clock.on = true
    clock.dirty = true
    this.draw()
  },
  tick() {
    if (route.v !== 'leaders' || !route.a || sel) return
    if (this.known(route.a).length !== this.seen) this.draw()
    if (this.stop != null && clock.t >= this.stop) {
      clock.on = false
      this.stop = null
      this.at = clock.t
    }
    if (this.stop == null && clock.t !== this.at) {
      this.at = clock.t
      const n = Math.max(0, this.known(route.a).filter((d) => d.t <= clock.t).length - 1)
      if (n !== this.i) {
        this.i = n
        return this.draw()
      }
    }
    const id = route.a,
      d = this.known(id)[this.i],
      g = $('.gap', sheet)
    if (!d || !g) return
    if (clock.t < d.t + 1) {
      if (this.key !== 'run') {
        this.key = 'run'
        g.innerHTML = `<button class="run"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 4.8v14.4L19.4 12z"/></svg>Play what followed</button>`
        $('.run', g).onclick = () => this.jump(this.i)
      }
      return
    }
    const s = since(id, d.t, clock.t),
      t = Math.min(clock.t, d.t + 26),
      w = Math.min(26, s.weeks)
    if (this.key === w + '') return
    this.key = w + ''
    Decide.again(sheet, d, id, t)
    const dP = s.pay[0] - s.pay[1],
      dH = s.hall[0] - s.hall[1],
      cls = (v, e) => (Math.abs(v) < e ? 'eq' : v > 0 ? 'up' : 'dn'),
      [big, txt] = app.after(id, t)
    g.innerHTML = `<p class="hd">${w} week${w === 1 ? '' : 's'} later, against fixed rules</p><p class="top">${one(`<b>${big}</b>${txt}`).replace('</b>', '</b><span>')}</span></p><div class="two"><p class="${cls(dP, 0.5)}"><b>${Math.abs(dP) < 0.5 ? '$0' : (dP < 0 ? '−$' : '+$') + Math.abs(dP).toFixed(0)}</b>typical pay</p><p class="${cls(dH, 500)}"><b>${signCash(dH)}</b>town hall</p></div>`
  },
}

export function drawAsk() {
  const Q = app.asks?.[route.v === 'leaders' && route.a ? 'leader' : route.v]
  ask.hidden = !Q
  dirtyStage()
  if (!Q) return
  if (!Q.some((z) => z[0] === q)) q = Q[0][0]
  ask.innerHTML =
    '<i></i>' + Q.map(([k, n]) => `<button data-q="${k}" aria-pressed="${k === q}">${n}</button>`).join('')
  const mv = () => {
    const i = Q.findIndex((z) => z[0] === q),
      b = $('i', ask)
    b.style.width = `calc(${100 / Q.length}% - 6px)`
    b.style.transform = `translateX(calc(${i * 100}% + ${i * 6}px))`
  }
  mv()
  $$('button', ask).forEach(
    (b) =>
      (b.onclick = () => {
        q = b.dataset.q
        $$('button', ask).forEach((z) => z.setAttribute('aria-pressed', z === b))
        mv()
        app.asked?.()
        relabel()
      }),
  )
}
// Labels are placed by the page: { x, y, w, html, go, cls, hit, aria }.
export function relabel() {
  labels.innerHTML = ''
  for (const l of app.labels(stage()) || []) {
    const n = el(l.go ? 'button' : 'div', l.cls || '', l.html)
    n.style.cssText = `left:${l.x}px;top:${l.y}px;width:${l.w}px;${l.h ? `height:${l.h}px;` : ''}${l.css || ''}`
    if (l.go) n.onclick = l.go
    if (l.town) n.dataset.town = l.town
    if (l.hit) n.dataset.hit = l.hit
    if (l.aria) n.setAttribute('aria-label', l.aria)
    const policy = n.querySelector('.town-policy')
    if (policy) {
      policy.id = 'town-policy-' + labels.childElementCount
      n.setAttribute('aria-describedby', policy.id)
    }
    labels.append(n)
  }
  words(true)
}
// One person, not "1 people".
const VERB = {
  have: 'has',
  feel: 'feels',
  live: 'lives',
  go: 'goes',
  set: 'sets',
  stay: 'stays',
  walk: 'walks',
  crowd: 'crowds',
}
const one = (s) =>
  (s || '').replace(/(<b[^>]*>1<\/b>)((?:more |fewer )?)people (\w+)/, (m, b, a, v) => `${b}${a}person ${VERB[v] || v}`)
let _w = null
export function words(force) {
  const key = Math.floor(clock.t) + '|' + (app.beat?.() ?? '')
  if (!force && key === _w) return
  _w = key
  const t = clock.t
  heading()
  guide.update()
  $$('[data-n]', labels).forEach((n) => {
    const [k, id] = n.dataset.n.split(':')
    if (k === 'share') return app.share(n, id)
    n.textContent = app.num(k, id, t)
  })
  // Replay changes the visible week without advancing the server's clock.
  player.atEnd(route.v === 'place' && clock.feed && t >= clock.last ? route.a : null)
  drawLoss()
  const s = one(app.say(t)),
    text = app.summaryText ?? say
  $('#say').style.display = s ? '' : 'none'
  if (s && text.innerHTML !== s) text.innerHTML = s
  app.corner && ($('#corner').innerHTML = app.corner(t) || '')
  const K = app.key?.() || '',
    kb = $('#key')
  if (kb.innerHTML !== K) kb.innerHTML = K
  kb.hidden = !K
  const M = $('#more'),
    mo = app.more?.()
  M.hidden = !mo
  if (mo) {
    M.setAttribute('aria-label', mo[0])
    M.onclick = mo[1]
  }
  // A summary with its own button keeps its action separate from More.
  if (!app.summaryText) say.onclick = mo?.[1] ?? null
}
export const swap = (i) => ({
  go: () =>
    choosePlace($('#pick'), pair[i], pair[1 - i], (p) => {
      pair[i] = p
      go(`compare-${pair[0]}-${pair[1]}`)
    }),
  aria: `Change ${P(pair[i]).name}`,
  hit: 'side',
})

function view() {
  const v = route.v
  opener = null
  settle(labels)
  sel = null
  upd = null
  trail.length = 0
  ran = false
  sheet.classList.remove('on')
  dock.classList.remove('side')
  navNow()
  clock.speed = v === 'place' ? 3 : v === 'leaders' && route.a ? 5 : 3
  $('#back').hidden = !(v === 'place' || (v === 'leaders' && route.a))
  $('header').style.visibility = heading() ? '' : 'hidden'
  root.dataset.v = v + (route.a && v === 'leaders' ? '1' : '')
  const classic = $('#classic')
  if (classic) {
    // Keep this page (and its server connection) alive while visiting Classic.
    classic.target = player.mine().length ? '_blank' : '_self'
    classic.title = classic.target === '_blank' ? 'Open Classic in a new tab and keep this town' : 'Open the classic dashboard'
  }
  drawAsk()
  if (v === 'leaders' && route.a) Lead.open()
  app.view?.()
  guide.view()
  app.corner && ($('#corner').innerHTML = app.corner(clock.t) || '')
  dirtyStage()
  relabel()
  mark()
}
// The name at the top and what is said under it.
let head_ = ''
function heading() {
  const h = app.title(route.v, route.a),
    held = h?.[2] ? ` data-hold="${esc(h[2])}"` : '',
    s = h ? `${esc(h[0])}${h[1] ? `<small${held}>${esc(h[1])}</small>` : ''}` : ''
  if (s !== head_) $('#h1').innerHTML = head_ = s
  return h
}
// A decision can also leave the rules alone.
const mark = () =>
  tb.marks(
    (route.v === 'leaders' || route.v === 'place') && route.a
      ? decisionsOf(route.a)
      : [],
  )
// New weeks of a town on screen: the words and the marks follow, everything else stays where it is.
function grown(what, id) {
  if (what !== 'grew' || !seen_ || !shows(route).includes(id)) return
  if (id === route.a) {
    mark()
    heading()
  }
  _w = null
}

export let grab = null
const same = (a, b) => ['h', 'f', 'id', 'hall', 'beach', 'care', 'tents', 'home', 'town'].every((k) => a[k] === b[k])
function pointers() {
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId)
    grab = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: e.timeStamp, moved: false }
    app.grab?.(e)
  })
  cv.addEventListener('pointermove', (e) => {
    if (!grab) return
    if (Math.hypot(e.clientX - grab.x, e.clientY - grab.y) > 6) grab.moved = true
    if (grab.moved) app.drag?.(e.clientX - grab.lx, e.clientY - grab.ly, Math.max(1, e.timeStamp - grab.t))
    grab.lx = e.clientX
    grab.ly = e.clientY
    grab.t = e.timeStamp
  })
  const up = (e) => {
    if (!grab) return
    const g = grab
    grab = null
    if (g.moved) return app.drop?.()
    if (e.type === 'pointercancel') return
    if (app.held?.()) return
    const best = app.at(e.clientX, e.clientY)
    app.touch?.(null)
    if (best?.part) {
      Hall.to(best.part, best.part === 'leader' ? 'now' : undefined)
      delete best.part
    }
    if (!best) {
      if (isOn() && (sel || !(route.v === 'leaders' && route.a))) shut()
      return
    }
    const { kind, ...z } = best
    if (sel && same(sel, z)) return
    if (sel?.id === z.id && ((sel.h && z.h) || (sel.f && z.f))) {
      selectCard(z)
      sheet.scrollTop = 0
    } else dig(z)
  }
  cv.addEventListener('pointerup', up)
  cv.addEventListener('pointercancel', up)
  on(window, 'keydown', (e) => {
    if (e.key !== 'Escape') return
    if ($('#pick').classList.contains('on')) $('#pick').classList.remove('on')
    else if (trail.length) stepBack()
    else if (isOn()) shut()
    else if (!$('#back').hidden) $('#back').click()
  })
}
// Which towns an address shows.
export const shows = (r) =>
  r.v === 'place'
    ? [r.a]
    : r.v === 'compare'
      ? pairOf(r)
      : r.v === 'leaders'
        ? r.a
          ? [...new Set([r.a, 'L_fixed'])]
          : LEADERS.map((p) => p.id)
        : [...player.mine(), ...PLACES.map((p) => p.id)]
const pairOf = (r) => {
  const [a, b] = r.a ? [r.a, r.b] : pair.map((id) => P(id) && id), // a town may have gone since
    one = a || PLACES.find((p) => p.id !== b).id
  return [one, b && b !== one ? b : PLACES.find((p) => p.id !== one).id]
}
let going = 0, // counts the addresses asked for, so a slow town never takes over from a later choice
  seen_ = false
// Goes to the address: at once when its towns are here, or as soon as they are.
function arrive(then) {
  const n = { a: null, b: null, ...parse() }
  if (n.v === 'leaders' && n.a && !P(n.a)) return go('leaders')
  const turn = ++going,
    { signal } = lease,
    ids = shows(n),
    open = () => {
      Object.assign(route, n)
      if (n.v === 'compare') pair = ids
      clock.watch(n.v === 'places' ? ids.filter((id) => T(id).recorded) : ids) // on Places the player's town stands still
      seen_ = true
      view()
      then?.()
    }
  navNow(n.v)
  if (ids.every((id) => T(id))) return open()
  return Promise.all(ids.map(need)).then(
    () => !signal.aborted && turn === going && open(),
    (e) => {
      if (signal.aborted || turn !== going) return
      console.error(e)
      lost(() => arrive(then))
    },
  )
}
// A town that could not be fetched: say so, and offer to try again.
function lost(again) {
  const n = el('div', 'lost', '<p>This island could not be loaded.</p><button class="go">Try again</button>')
  $('.lost')?.remove()
  $('button', n).onclick = () => {
    n.remove()
    again()
  }
  root.append(n)
}
export function start(ready, a) {
  app = a
  tb = timebar($('#tb'))
  $('#back').onclick = () => go(route.v === 'leaders' ? 'leaders' : 'places')
  // Changing the drawing keeps the current week, even when looking back.
  const resume = clock.ids.length ? clock.on : null
  if (resume === null) clock.t = clock.live
  pointers()
  const first = () => {
    if (resume !== null) clock.on = resume
    else if (!RM && route.v === 'places') clock.on = true
    run()
    ready?.()
  }
  on(window, 'hashchange', () => arrive(seen_ ? undefined : first))
  on(window, 'resize', () => {
    G = fit(cv)
    wide = innerWidth >= 900
    dirtyStage()
    if (!seen_) return
    if (!app.resize) return view()
    // A map can reflow in place. Keep the current week, card and Back path.
    dock.classList.toggle('side', wide && isOn())
    app.resize()
    if (sel && !sel.hall) card()
    relabel()
  })
  const { signal } = lease
  document.fonts?.ready.then(() => !signal.aborted && seen_ && relabel())
  onClose(towns.on(grown))
  arrive(first)
}
// Draws the first frame and every one after it, until the view closes.
function run() {
  let sk = '',
    cw = -1,
    cw_ = null,
    tone_ = null
  const animate = app.loop ?? loop
  animate((dt, n) => {
    // Setup covers Places. The clock and server still run, and a new town
    // can draw under the leaving screen as soon as its first week arrives.
    if (route.v === 'places' && root.parentElement?.inert) return
    now = n / 1000
    const c = G.c,
      s = stage()
    c.clearRect(0, 0, G.w, G.h)
    hits = []
    app.frame(c, dt, s, stepOf(clock.t))
    tb.draw()
    const z = [s.x1, s.y1, s.y0].join()
    if (z !== sk) {
      sk = z
      relabel()
    }
    words()
    Lead.tick()
    if (sel && isOn() && upd && (clock.on !== cw_ || clock.t !== cw || Graph.busy())) {
      cw = clock.t
      cw_ = clock.on
      upd()
    }
    const lead = route.v === 'place' || (route.v === 'leaders' && route.a) ? route.a : null,
      tn = lead ? Math.round(warm(lead, clock.t) * 14) : -1
    if (tn !== tone_) {
      tone_ = tn
      const rs = root.style
      for (const [n, v] of Object.entries(app.tones || {}))
        lead ? rs.setProperty(n, ramp(v, tn / 14)) : rs.removeProperty(n)
    }
  })
}
// What the checks may look at and press.
export const eco = {
  get clock() {
    return clock
  },
  get go() {
    return go
  },
  stage,
  get hits() {
    return app.hits ? app.hits() : hits
  },
  dig,
  get trail() {
    return trail
  },
  get sel() {
    return sel
  },
}
// Lets the other files change what is kept here. Reading it needs no detour.
export const page = {
  set sel(v) {
    sel = v
  },
  set upd(v) {
    upd = v
  },
  set q(v) {
    q = v
  },
}
// Puts the page in place and starts from nothing.
export function bootKit(exploration = {}) {
  root.insertAdjacentHTML('afterbegin', page_())
  cv = $('#cv')
  labels = $('#labels')
  dock = $('#dock')
  sheet = $('#sheet')
  say = $('#say p')
  ask = $('#ask')
  loss = $('[data-loss]')
  headerEl = $('header')
  dirtyStage()
  watchSize(headerEl, dirtyStage)
  watchSize(dock, dirtyStage)
  watchSize(sheet, dirtyStage)
  loss.onclick = openLoss
  guide = explore(exploration)
  G = fit(cv)
  wide = innerWidth >= 900
  app = sel = upd = tb = grab = _w = opener = null
  head_ = ''
  if (!clock.ids.length) pair = ['halden', 'verity']
  q = ''
  hits = []
  now = going = 0
  ran = seen_ = false
  trail.length = 0
  Object.assign(Lead, { i: 0, stop: null, key: '', seen: 0 })
}
// Small shared drawing helpers.
export const rr = (c, x, y, w, h, r, col) => {
  c.beginPath()
  c.roundRect(x, y, w, h, r.map ? r : Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2))
  if (col) {
    c.fillStyle = col
    c.fill()
  }
}
export const disc = (c, x, y, r, col) => {
  c.beginPath()
  c.arc(x, y, Math.max(0, r), 0, 7)
  if (col) {
    c.fillStyle = col
    c.fill()
  }
}
export const near = (a, b, dt, k = 6) => (RM ? b : a + (b - a) * (1 - Math.exp(-dt * k)))
