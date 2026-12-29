// Shared by everything in the view: the week clock, the address, wording, and what a leader changed.
import { GONE, LOOKING, NOT_WORKING, PEOPLE_EVERY, UNABLE, stepOf as readingOf } from '../codes.js'
import { DEFAULT_POLICY } from '../../next/catalog.js'
import { RULES as LIVE_RULES, changesBetween, levelOf, ruleHelp, valueOf, whoOf, whoOptions } from '../setup/levers.js'
import { LEADERS, PLACES } from './recorded.js'
import { T, towns } from './towns.js'
import { frame, later, on, watchSize } from './lease.js'

export const RM = matchMedia('(prefers-reduced-motion: reduce)').matches
// The element the whole view lives in. Nothing is looked up outside it.
export let root = null
export const setRoot = (n) => (root = n)
export const $ = (s, r = root) => r.querySelector(s),
  $$ = (s, r = root) => [...r.querySelectorAll(s)]
export const el = (tag, cls, html) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html != null) e.innerHTML = html
  return e
}
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  lerp = (a, b, u) => a + (b - a) * u,
  snowOf = (m) => Math.pow(clamp(1.02 - m, 0, 1), 1.9)
export const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2),
  easeOut = (u) => 1 - Math.pow(1 - u, 4)
// Names and words that come from a player, a model or the server are put on the page as text, never as markup.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const plain = (s) => s.replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c))
export const money = (v) =>
  (v < 0 ? '-' : '') +
  '$' +
  (Math.abs(v) >= 1e6
    ? (Math.abs(v) / 1e6).toFixed(1) + 'm'
    : Math.abs(v) >= 1e4
      ? Math.round(Math.abs(v) / 1e3) + 'k'
      : Math.round(Math.abs(v)).toLocaleString('en-US'))

export const P = (id) => PLACES.find((p) => p.id === id) || LEADERS.find((p) => p.id === id) || towns.get(id)
export const FIRST = 12 // the first week a recorded town can be opened at. A town you run opens from week 1: see clock.first
// Weeks 1 to 10 of a recorded place give everyone work, so it would say that nobody wants a job.
// Its numbers count from the first week whose four-week average holds none of those weeks.
export const SETTLED = 13
export const settled = (id, t) => !T(id)?.recorded || t >= SETTLED
export const stepOf = (t) => readingOf(t, Infinity) // people and shops are read every 4 weeks. The clock never runs past what a town has
// The first two readings are three weeks apart, weeks 1 and 4, and the others four. weekAt goes the other way.
export const stepF = (t) => (t < 3 ? Math.max(0, t / 3) : (t + 1) / PEOPLE_EVERY)
export const weekAt = (k) => (k < 1 ? k * 3 : k * PEOPLE_EVERY - 1)
// How many people the island shows, 0 for everyone in the town. A bigger town is the same one several times over, a smaller one is a part of it.
export let size = 0
export const setSize = (n) => (size = n)
export const grow = (id) => (route.v === 'place' && T(id).recorded && size > T(id).hh.length ? size / T(id).hh.length : 1)
export const folkOf = (id) =>
  route.v === 'place' && T(id).recorded && size && size < T(id).hh.length ? T(id).hh.slice(0, size) : T(id).hh
export const wk = (id, key, t) => {
  const a = T(id).w[key],
    i = Math.floor(t),
    L = T(id).live,
    v = a[clamp(i, 0, L)] ?? 0,
    n = a[clamp(i + 1, 0, L)] ?? v
  return lerp(v, n, t - i)
}
export const avg = (id, key, t, n = 4) => {
  const a = T(id).w[key],
    e = Math.min(Math.floor(t), Math.floor(T(id).live))
  let s = 0,
    c = 0
  for (let i = Math.max(0, e - n + 1); i <= e; i++) {
    s += a[i] || 0
    c++
  }
  return c ? s / c : 0
}
// The newest reading of a town that is not past week t.
export const kOf = (id, t) => Math.min(stepOf(t), T(id).k)
// Goes through everyone's readings at k without making anything per person: fn(place in the arrays, person).
export function eachAt(id, k, fn, n = T(id).folk.ids.length) {
  const S = T(id).steps
  for (let i = 0, q = k; i < n; i++, q += S) fn(q, i)
}
export const count = (id, t, code) => {
  const { J } = T(id).folk,
    v = { l: LOOKING, o: UNABLE, x: GONE }[code]
  let n = 0
  eachAt(id, kOf(id, t), (q) => {
    if (code === 'w' ? J[q] < NOT_WORKING : J[q] === v) n++
  })
  return n
}
export const hv = (h, key, t) => {
  const f = Math.min(stepF(t), h.P.k),
    i = Math.floor(f),
    a = h[key]
  return lerp(a[i], a[Math.min(i + 1, h.P.k)], f - i)
}
const SEC1 = { f: 'food', h: 'homes', s: 'services', c: 'care', p: 'town hall jobs' }
export const yearWeek = (t) => {
  const w = Math.floor(t)
  return { y: Math.floor(w / 52) + 1, w: (w % 52) + 1 }
}
export const when = (t) => {
  const q = yearWeek(t)
  return `year ${q.y}, week ${q.w}`
}
// One person's five years as runs of the same situation.
export function life(h) {
  const runs = [],
    end = h.P.k + 1,
    { s, sec } = h // a live person works these out each time they are asked for
  let a = 0
  for (let k = 1; k <= end; k++)
    if (k === end || s[k] !== s[a]) {
      runs.push({ a, b: k, s: s[a], sec: sec[a] })
      a = k
    }
  return runs
}
export const doing = (h, t) => {
  const k = Math.min(stepOf(t), h.P.k),
    s = h.s[k]
  if (s === 'w') {
    const z = h.sec[k]
    return z === 'p' ? 'works for the town hall' : `works in ${SEC1[z] || 'a shop'}`
  }
  return s === 'l' ? 'looking for work' : 'too ill to work'
}

// What each leader did, in order. Only ever added to.
const DEC = {}
export const decisionsOf = (id) => DEC[id] || []
// The player may have changed the rules a town started with.
export const ruleNow = (id) => {
  const town = T(id),
    played = Math.max(clock.fronts.get(id) ?? -1, clock.feed?.includes(town) ? clock.live : -1)
  return ruleBy(id, played)
}
// The same words for the town's own page, which shows one week. A town with an AI leader keeps the words above.
const led = (id) => T(id)?.ai?.some((d) => !d.mine)
export const ruleOnScreen = (id) => (led(id) ? ruleNow(id) : ruleBy(id, clock.t))
// What that page keeps room for but does not show: a change is made and its week is not on screen yet.
export const ruleHeld = (id) =>
  !led(id) && !T(id)?.recorded && decisionsOf(id).length && !decisionsOf(id).some((d) => d.t <= clock.t) ? CHANGED : ''
const CHANGED = ', changed since'
const ruleBy = (id, week) =>
  P(id).rule + (!T(id)?.recorded && decisionsOf(id).some((d) => d.t <= week) ? CHANGED : '')

// Week clock
// `live` is the newest week the page has reached. Everything before it is kept, so looking back is instant. Nothing on the page may read past it.
// A recorded town plays as if it were running. In a live one `live` glides along behind the weeks that have arrived, which come four at a time.
// It only moves while the clock plays and shows it, so pausing or looking back also holds the server (see onWeek).
const RECORDED = 259,
  RUN = 2, // weeks a second in a live town, as long as the server keeps up
  CRAWL = 0.4, // the slowest it goes before it stands still on the newest week
  LONGEST = 30 // seconds between two readings; a longer wait says nothing about the next one
export const clock = {
  t: 0,
  live: 156,
  last: RECORDED, // the week the run ends
  played: 156, // how far the recorded towns have been played
  ids: [], // the towns on screen
  feed: null, // the live ones among them
  fronts: new Map(), // how far each live town was played when it was last on screen
  turn: 0, // goes up when other towns come on screen
  on: false,
  over: false, // stopped by the end of the run, not by the player
  speed: 5,
  pace: 1,
  v: 0, // how fast a live town moves right now, weeks a second
  gap: 0, // seconds between readings when the server is the slower one
  since: 0, // seconds since the last reading
  had: 0,
  told: null,
  subs: new Set(),
  reset() {
    this.fronts.clear()
    this.subs.clear()
    Object.assign(this, {
      t: 0,
      live: 156,
      last: RECORDED,
      played: 156,
      ids: [],
      feed: null,
      on: false,
      over: false,
      speed: 5,
      v: 0,
      gap: 0,
      since: 0,
      had: 0,
      told: null,
      dirty: true,
    })
  },
  // The first week that can be opened. A recording leaves out the weeks its town was setting up.
  get first() {
    return this.ids.length && this.ids.every((id) => T(id) && !T(id).recorded) ? 0 : FIRST
  },
  // How many weeks every town on screen spends setting up, 0 if one of them does not say.
  get setup() {
    return this.ids.length ? Math.min(...this.ids.map((id) => T(id)?.setupWeeks || 0)) : 0
  },
  set(t, user) {
    this.t = clamp(t, Math.min(this.first, this.live), this.live)
    if (user) this.on = this.over = false
    this.dirty = true
  },
  get back() {
    return this.t < this.live - 0.5
  },
  get done() {
    return this.live >= this.last
  },
  follow() {
    this.t = this.live
    this.on = this.live < this.last
    this.dirty = true
  },
  toggle() {
    if (!this.on && this.t >= this.last - 0.5) this.t = Math.min(this.first, this.live)
    this.on = !this.on
    this.over = false
    this.dirty = true
  },
  // the towns on screen decide how long the run is and how far it has come
  watch(ids) {
    const L = ids.map(T).filter((t) => t && !t.recorded),
      same = ids.length === this.ids.length && ids.every((id, i) => id === this.ids[i]),
      was = this.feed,
      before = this.live,
      atFront = !this.back,
      endedComparison = this.over && this.ids.length > 1
    this.keep()
    this.ids = [...ids]
    this.feed = L.length ? L : null
    if (!same) {
      this.turn++
      this.over = false
    }
    if (this.feed) {
      const fresh = L.some((t) => !this.fronts.has(t.id)),
        have = this.newest(),
        stay = was && was.some((t) => this.feed.includes(t))
      this.live = Math.min(have, ...L.map((t) => this.fronts.get(t.id) ?? have))
      this.last = this.end()
      const returned = !same && stay && this.live > before
      if (!stay || (returned && atFront)) {
        this.t = this.live
        Object.assign(this, { v: 0, gap: 0, since: 0 })
      }
      this.had = have
      // a run that comes on screen for the first time is running
      if (fresh && this.live < this.last) this.on = true
      if (returned && atFront && endedComparison && this.live < this.last) this.on = true
      this.keep()
    } else {
      this.live = this.played
      this.last = RECORDED
      if (was) this.t = this.live
    }
    this.t = clamp(this.t, Math.min(this.first, this.live), this.live)
    this.dirty = true
    this.told = null
    this.tell()
  },
  // the newest week every town on screen has
  newest() {
    return Math.max(0, Math.min(...this.ids.map((id) => T(id)?.live ?? Infinity), this.feed[0].live))
  },
  // The last week there will be. A finished town may end before the week it was planned to.
  end() {
    return Math.max(
      0,
      Math.min(...[...this.ids.map(T), ...this.feed].filter(Boolean).map((t) => (t.done ? t.live : t.horizon - 1))),
    )
  },
  keep() {
    if (this.feed) for (const t of this.feed) this.fronts.set(t.id, Math.max(this.fronts.get(t.id) ?? 0, this.live))
    else this.played = this.live
  },
  // fn(week) hears how far the live towns on screen have been played, so the server can be held just ahead of it. Returns how to stop.
  onWeek(fn) {
    this.subs.add(fn)
    if (this.feed) fn(this.live)
    return () => this.subs.delete(fn)
  },
  tell() {
    if (!this.feed) return
    const w = this.live >= this.newest() ? this.live : Math.floor(this.live)
    if (w === this.told) return
    this.told = w
    for (const fn of [...this.subs]) fn(w)
  },
  // What a live town did since the last frame: new weeks, a new end, a year more.
  hear(dt) {
    const have = this.newest(),
      last = this.end()
    this.since += dt
    if (have > this.had) {
      // Only a reading the page was waiting for tells how fast the server is.
      this.gap = this.had - this.live < 1 ? Math.min(LONGEST, this.since) : this.gap * 0.7
      this.had = have
      this.since = 0
    }
    // Seeking to the end or reopening a town clears over. Follow its added
    // year there too, without moving a paused replay or comparison.
    if (last > this.last && (this.over || (this.ids.length === 1 && this.t === this.last))) {
      this.on = true
      this.over = false
    }
    this.last = last
    this.live = Math.min(this.live, have)
    this.t = Math.min(this.t, this.live)
    return have
  },
  // Spreads the weeks in hand over the wait for the next ones, so a slow server gives a slow town and not one that stops and starts.
  glide(dt, have) {
    const b = have - this.live,
      left = Math.max(1, this.gap - this.since),
      want = b <= 0 ? 0 : b >= PEOPLE_EVERY || have >= this.last ? RUN : clamp(b / left, CRAWL, RUN)
    this.v += (want - this.v) * (1 - Math.exp(-dt * 3))
    if (b > 0) this.live = Math.min(have, this.live + dt * Math.max(CRAWL, this.v))
    this.t = this.live
  },
  step(dt) {
    const have = this.feed ? this.hear(dt) : 0
    // Behind the newest week: replay at speed until it catches up. At the newest week: the run itself moves on.
    if (this.on) {
      if (this.t < this.live - 0.001) this.t = Math.min(this.live, this.t + dt * this.speed)
      else if (this.feed) this.glide(dt, have)
      else this.t = this.live = Math.min(this.last, this.live + dt * this.pace)
      if (this.t >= this.last) {
        this.on = false
        this.over = true
      }
      this.dirty = true
    } else this.v = 0
    this.tell()
  },
}
let _last = 0
export function loop(fn) {
  const tick = (now) => {
    const dt = Math.min(0.05, (now - _last) / 1000 || 0.016)
    _last = now
    clock.step(dt)
    fn(dt, now)
    clock.dirty = false
    frame(tick)
  }
  frame(tick)
}

// Why the first weeks are marked on the week slider, or cannot be opened. `say` is what fits beside the week, longest first.
function earlyWeeks() {
  const kept = clock.ids.map(T).filter((t) => t?.recorded),
    n = clock.setup
  if (kept.length) {
    const one = kept.length === 1,
      starts = `The recording${one ? ' starts' : 's start'} in week ${FIRST + 1}`,
      weeks = kept[0].setupWeeks
    return {
      gone: true,
      told: `${starts}. In weeks 1 to ${weeks} the town${one ? ' was' : 's were'} setting up, and no private shops were open.`,
      say: [`${starts}, once the town${one ? ' is' : 's are'} set up.`, `${starts}.`],
    }
  }
  if (!n) return null
  // True in every one of these weeks and under every rule. Who hires people is not: with the rule on, the town hall does too.
  const who = clock.ids.length === 1 ? 'town is' : 'towns are',
    shops = 'No private shops are open yet.'
  return {
    gone: false,
    told: `Weeks 1 to ${n}: the ${who} setting up. ${shops}`,
    say: [`The ${who} setting up. ${shops}`, shops],
  }
}

// A time control. The track fills up as the run goes on: bright to the week you are looking at, plain to the newest week, dotted where nothing has happened yet.
export function timebar(host) {
  // Year labels stand where their year starts, whatever the length of the run. Long runs name every second year, or fewer.
  const count_ = () => Math.max(1, Math.ceil((clock.last + 1) / 52)),
    years_ = () =>
      Array.from({ length: count_() }, (_, i) => `<span><b>${i === 0 ? 'Year 1' : i + 1}</b></span>`).join('')
  host.classList.add('tb')
  host.innerHTML = `<button id="play" aria-label="Play"><svg viewBox="0 0 24 24" width="24" height="24"><path class="i" d=""/></svg></button><div class="trk" role="slider" tabindex="0" aria-label="Week" aria-valuemin="1"><div class="rail"></div><div class="early" hidden></div><div class="lived"></div><div class="fill"></div>${years_()}<div class="mk"></div><div class="knob"></div><div class="at"></div><div class="lead-in" aria-hidden="true" hidden></div></div><button id="live"><i></i><b></b></button>`
  const trk = $('.trk', host),
    fill = $('.fill', host),
    rail = $('.rail', host),
    lived = $('.lived', host),
    early = $('.early', host),
    why = $('.lead-in', host),
    knob = $('.knob', host),
    ic = $('.i', host),
    btn = $('#play', host),
    pill = $('.at', host),
    lv = $('#live', host),
    pc = (t) => (t / Math.max(1, long)) * 100,
    key = el('div', 'decision-key'),
    hint = el('div')
  hint.id = 'decision-weeks'
  hint.hidden = key.hidden = true
  trk.before(key, hint)
  let years = $$('.trk span', host),
    long = clock.last, // the length drawn: it eases to a new end, so a year more never makes the bar jump
    turn = clock.turn,
    then = 0,
    all = [],
    visible = [],
    weeks = null, // what the first weeks need said about them
    said = ''
  // The longest of the sentences that fits in so many pixels, and how wide it is.
  const wides = new Map(),
    fits = (list, room) => {
      for (const s of list) {
        if (!wides.has(s)) {
          why.hidden = false
          why.textContent = s
          wides.set(s, why.offsetWidth)
        }
        if (wides.get(s) <= room) return [s, wides.get(s)]
      }
      return null
    }
  document.fonts?.ready.then(() => {
    wides.clear()
    resetLayout()
  })
  btn.onclick = () => clock.toggle()
  lv.onclick = () => clock.follow()
  const at = (e) => {
    const r = trk.getBoundingClientRect()
    clock.set(((e.clientX - r.left) / r.width) * long, true)
  }
  trk.addEventListener('pointerdown', (e) => {
    trk.setPointerCapture(e.pointerId)
    at(e)
    trk.classList.add('drag')
  })
  trk.addEventListener('pointermove', (e) => {
    if (trk.hasPointerCapture(e.pointerId)) at(e)
  })
  trk.addEventListener('pointerup', () => trk.classList.remove('drag'))
  trk.addEventListener('pointercancel', () => trk.classList.remove('drag'))
  trk.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -4, ArrowRight: 4, ArrowDown: -1, ArrowUp: 1, PageDown: -52, PageUp: 52, Home: -Infinity, End: Infinity }[e.key]
    if (d) {
      e.preventDefault()
      clock.set(clock.t + d, true)
    }
  })
  on(window, 'keydown', (e) => {
    if (e.key === ' ' && !/BUTTON|INPUT|A/.test(document.activeElement.tagName)) {
      e.preventDefault()
      clock.toggle()
    }
  })
  let was = null,
    wt = -1,
    wl = -1,
    trkW = -1,
    pillHalf = -1,
    yearsW = null
  const resetLayout = () => {
    wt = -1
    trkW = -1
    pillHalf = -1
    yearsW = null
  }
  watchSize(trk, resetLayout)
  return {
    draw() {
      const now = performance.now(),
        dt = Math.min(0.05, (now - then) / 1000)
      then = now
      if (count_() !== years.length) {
        years.forEach((n) => n.remove())
        $('.fill', host).insertAdjacentHTML('afterend', years_())
        years = $$('.trk span', host)
        resetLayout()
      }
      if (clock.last !== long) {
        const d = clock.last - long
        long = RM || turn !== clock.turn || Math.abs(d) < 0.05 ? clock.last : long + d * (1 - Math.exp(-dt * 5))
        wt = -1
      }
      if (turn !== clock.turn) wt = -1
      turn = clock.turn
      if (clock.t !== wt || clock.live !== wl) {
        const weekChanged = Math.floor(wt) !== Math.floor(clock.t)
        const endChanged = Math.floor(wl) !== Math.floor(clock.live)
        const moveMarks = wt === -1 || endChanged
        if (moveMarks) {
          weeks = earlyWeeks()
          visible = all.filter((d) => d.t <= clock.live)
          const count = visible.length, empty = count === 0
          if (key.hidden !== empty) {
            key.hidden = empty
            key.textContent = empty ? '' : 'Hall decisions'
          }
          const marked = count ? `${count} town hall decision${count === 1 ? '' : 's'}. Up and down move one week.` : '',
            description = [marked, weeks?.told].filter(Boolean).join(' ')
          if (hint.textContent !== description) hint.textContent = description
          if (description) trk.setAttribute('aria-describedby', hint.id)
          else trk.removeAttribute('aria-describedby')
        }
        wt = clock.t
        wl = clock.live
        const from = Math.min(clock.first, clock.live),
          setting = Math.floor(clock.t) < clock.setup
        if (moveMarks) trk.setAttribute('aria-valuemin', Math.floor(from) + 1)
        if (endChanged) trk.setAttribute('aria-valuemax', Math.floor(clock.live) + 1)
        if (weekChanged) {
          const q = yearWeek(clock.t)
          const date = `Year ${q.y}, week ${q.w}`
          const s = date + (setting ? ' · setting up' : '')
          if (pill.textContent !== s) {
            pill.textContent = s
            pillHalf = -1
          }
          trk.setAttribute('aria-valuenow', Math.floor(clock.t) + 1)
          const decision = visible.find((d) => d.t === Math.floor(clock.t))
          trk.setAttribute('aria-valuetext', date + (setting ? ', setting up' : '') + (decision ? ', town hall decision' + (decision.kept ? ', no rule changed' : '') : ''))
        }
        // Cache track and year-label widths between resizes and re-measure the
        // pill only when its text changes, avoiding layout reads on every frame.
        const p = pc(clock.t),
          w = trkW > 0 ? trkW : (trkW = trk.clientWidth),
          h = pillHalf >= 0 ? pillHalf : (pillHalf = pill.offsetWidth / 2),
          x = clamp((p / 100) * w, h, Math.max(h, w - h)),
          // What the first weeks are is said while one of them, or the first a recording has, is on screen.
          note = weeks && (setting || (weeks.gone && clock.t < from + 1)) ? fits(weeks.say, w - x - h - 8) : null,
          beside = x + h + 5,
          yw = (52 / (long + 1)) * w,
          every = Math.ceil(years.length / 5),
          wide = yearsW && yearsW.length === years.length ? yearsW : (yearsW = years.map((n) => n.offsetWidth)),
          hidden = (i) => {
            const a = i * yw,
              b = a + wide[i]
            return i % every > 0 || (i > 0 && b > w + 6) || (a < x + h + 3 && b > x - h - 3) || (note && a < beside + note[1] + 8 && b > beside)
          },
          tight = !hidden(0) && every * yw < wide[0] + 10
        const start = weeks?.gone ? pc(from) : 0
        rail.style.left = lived.style.left = fill.style.left = start + '%'
        fill.style.width = Math.max(0, p - start) + '%'
        knob.style.left = p + '%'
        lived.style.width = Math.max(0, pc(clock.live) - start) + '%'
        pill.style.left = x + 'px'
        early.hidden = !weeks
        early.toggleAttribute('data-gone', !!weeks?.gone)
        early.title = weeks?.told ?? ''
        early.style.width = weeks ? Math.min(100, weeks.gone ? start : pc(clock.setup)) + '%' : 0
        why.hidden = !note
        if (note) {
          if (why.textContent !== note[0]) why.textContent = note[0]
          why.style.left = beside + 'px'
        }
        // Settled in one go: hiding a label again after showing it would restart its fade, and it would never go.
        years.forEach((n, i) => {
          n.style.left = `${((i * 52) / (long + 1)) * 100}%`
          n.classList.toggle('off', hidden(i) || (tight && i === every))
        })
        if (moveMarks) {
          const groups = []
          for (const { t } of visible) {
            const last = groups.at(-1)
            if (last && (pc(t) - pc(last.to)) * w / 100 < 12) last.to = t
            else groups.push({ from: t, to: t })
          }
          $('.mk', host).innerHTML = groups.map(({ from, to }) =>
            `<i style="left:${pc(from)}%;width:calc(${pc(to) - pc(from)}% + 10px)"></i>`,
          ).join('')
        }
      }
      const m = clock.back ? 'back' : clock.done ? 'done' : clock.on ? 'on' : 'wait'
      const word =
        m === 'back' && clock.feed && clock.done
          ? 'Last week'
          : { back: 'Go live', on: 'Live', wait: 'Paused', done: clock.feed?.some((t) => t.stopped) ? 'Stopped' : 'Finished' }[m]
      if (word !== said) {
        said = word
        lv.className = m
        $('b', lv).textContent = word
        lv.disabled = m !== 'back'
      }
      if (was !== clock.on) {
        was = clock.on
        ic.setAttribute('d', was ? 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z' : 'M8 4.8v14.4L19.4 12z')
        btn.setAttribute('aria-label', was ? 'Pause' : 'Play')
      }
    },
    marks(list) {
      all = list
      wt = -1
    },
  }
}

// Views live in the address: #places, #halden, #compare, #leaders
export const route = { v: 'places', a: null, from: null }
const isPlace = (id) => PLACES.some((p) => p.id === id) || !!(id && towns.get(id))
// The parts of an address. A town made while the page is open may have dashes in its id.
function parts(s) {
  const ids = [...PLACES, ...towns.list()].map((p) => p.id).filter((id) => id.includes('-')),
    out = []
  while (s) {
    const id = ids.find((z) => s === z || s.startsWith(z + '-')) ?? s.split('-', 1)[0]
    out.push(id)
    s = s.slice(id.length + 1)
  }
  return out
}
export function parse() {
  const h = parts(location.hash.slice(1) || 'places')
  if (isPlace(h[0])) return { v: 'place', a: h[0], b: h[1] }
  if (h[0] === 'compare')
    return {
      v: 'compare',
      a: isPlace(h[1]) ? h[1] : null,
      b: isPlace(h[2]) ? h[2] : null,
    }
  if (h[0] === 'leaders') return { v: 'leaders', a: h[1] ? 'L_' + h[1] : null, b: h[2] }
  return { v: 'places' }
}
// Labels wait for the picture to arrive, then fade in.
export function settle(...hosts) {
  if (RM) return
  clearTimeout(settle.t)
  hosts.forEach((h) => {
    h.classList.remove('fresh')
    void h.offsetWidth
    h.classList.add('fresh')
  })
  settle.t = later(() => hosts.forEach((h) => h.classList.remove('fresh')), 900)
}
export const go = (h) => {
  if (location.hash.slice(1) !== h) location.hash = h
}

export function fit(cv) {
  const d = Math.min(devicePixelRatio || 1, cv.matches?.('.rush #cv') ? 1.5 : 2.5),
    r = cv.getBoundingClientRect()
  cv.width = Math.round(r.width * d)
  cv.height = Math.round(r.height * d)
  const c = cv.getContext('2d')
  c.setTransform(d, 0, 0, d, 0, 0)
  return { c, w: r.width, h: r.height, d }
}
export const mix = (a, b, u) => {
  const p = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16))
  const x = p(a),
    y = p(b)
  return `rgb(${x.map((v, i) => Math.round(lerp(v, y[i], clamp(u, 0, 1)))).join(',')})`
}
export const ramp = (stops, u) => {
  u = clamp(u, 0, 1) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(u))
  return mix(stops[i], stops[i + 1], u - i)
}

// Decisions: title, the lever before and after (0..1 on its own scale), and a sample reason built from what the leader saw.
const LVL = {
  benefit_level: ['low', 'neutral', 'high', 'crisis'],
  minimum_wage_policy: ['low', 'neutral', 'high'],
  rent_stabilization_level: ['off', 'monitor', 'soft', 'strict'],
  sector_subsidy_level: [0, 10, 25, 50],
  bailout_budget: [0, 5000, 10000, 25000, 50000],
  social_spending: ['none', 'low', 'medium', 'high'],
  infrastructure_spending: ['none', 'low', 'medium', 'high'],
}
const saw = (id, t) => ({
  out: Math.round(avg(id, 'out', t)),
  pay: avg(id, 'pay', t),
  hall: wk(id, 'hall', t),
  mood: Math.round(avg(id, 'mood', t)),
  help: avg(id, 'help', t),
  weak: Math.round(wk(id, 'weak', t)),
  open: Math.round(wk(id, 'open', t)),
  lo: wk(id, 'lo', t),
  late: Math.round(avg(id, 'late', t)),
  pf: avg(id, 'pf', t),
})
// What the AI leader changed, in everyday words. Every amount is the simulator's own.
// kind is the fixed key that icons and island models hang on; the words people read can change without breaking them.
const pct_ = (v) => Math.round(v * 100) + '%',
  cash_ = (v) => '$' + v.toLocaleString('en-US'),
  week_ = (v) => cash_(v) + ' a week',
  inn = (L) => (v) => Math.max(0, L.indexOf(v)) / (L.length - 1),
  ST_ = ['off', 'monitor', 'soft', 'strict'],
  SP_ = ['none', 'low', 'medium', 'high']
const PAYS = {
    benefit_level: { low: 15, neutral: 30, high: 45, crisis: 60 },
    minimum_wage_policy: { low: 25, neutral: 36, high: 50 },
    infrastructure_spending: { none: 0, low: 500, medium: 1000, high: 2000 },
    technology_spending: { none: 0, low: 250, medium: 500, high: 1000 },
    social_spending: { none: 0, low: 250, medium: 750, high: 1500 },
  },
  pays = (k) => (v) => week_(PAYS[k][v]),
  RISE = { soft: '3%', strict: '1%' },
  RENTS = { soft: '5%', strict: '2%' }
// kind, name, what it did (up, down), the value in words, the value on its scale, what the rule does
const LEVERS = {
  wage_tax_rate: [
    'Tax on pay',
    'Tax on paychecks',
    'Raised the tax on paychecks',
    'Lowered the tax on paychecks',
    pct_,
    (v) => v / 0.5,
  ],
  profit_tax_rate: [
    'Tax on profits',
    'Tax on shop profits',
    'Raised the tax on shop profits',
    'Lowered the tax on shop profits',
    pct_,
    (v) => v / 0.5,
  ],
  investment_tax_rate: [
    'Tax on new ideas',
    'Tax on shop upgrades',
    'Raised the tax on shop upgrades',
    'Lowered the tax on shop upgrades',
    pct_,
    (v) => v / 0.3,
    () => 'Paid when a shop spends money to make better goods.',
  ],
  benefit_level: [
    'Weekly help',
    'Jobless pay',
    'Raised jobless pay',
    'Cut jobless pay',
    pays('benefit_level'),
    inn(['low', 'neutral', 'high', 'crisis']),
    () => 'For everyone without a job.',
  ],
  minimum_wage_policy: [
    'Minimum wage',
    'Minimum wage',
    'Raised the minimum wage',
    'Lowered the minimum wage',
    pays('minimum_wage_policy'),
    inn(['low', 'neutral', 'high']),
  ],
  food_credit_weekly_budget: [
    'Grocery card',
    'Food money for the poor',
    'Raised food money for the poor',
    'Cut food money for the poor',
    (v) => week_(v),
    (v) => Math.min(1, v / 2000),
    () => 'Shared by the poorest 1 in 5.',
  ],
  infrastructure_spending: [
    'Roads and tools',
    'Better roads',
    'Spent more on better roads',
    'Spent less on better roads',
    pays('infrastructure_spending'),
    inn(SP_),
    () => 'Everyone gets a little more done at work.',
  ],
  technology_spending: [
    'New technology',
    'Better goods',
    'Spent more on better goods',
    'Spent less on better goods',
    pays('technology_spending'),
    inn(SP_),
    () => 'Slowly makes everything in the shops better.',
  ],
  social_spending: [
    'Community life',
    'Parks and events',
    'Spent more on parks and events',
    'Spent less on parks and events',
    pays('social_spending'),
    inn(SP_),
    (c) => (c.b > c.a ? 'Lifts everyone’s mood a little.' : 'Lifts everyone’s mood, but less than before.'),
  ],
  rent_stabilization_level: [
    'Rent cap',
    'Rent rises',
    'Set a tighter limit on rent rises',
    'Loosened the limit on rent rises',
    (v) => (RENTS[v] ? RENTS[v] + ' a year' : 'No limit'),
    inn(ST_),
  ],
  bailout_budget: [
    'Rescue fund',
    'Shop loans',
    'Put aside more for shop loans',
    'Put aside less for shop loans',
    cash_,
    inn([0, 5000, 10000, 25000, 50000]),
    () => LOAN,
  ],
}
const LOAN = 'For shops about to fail. They pay it back.'
const crew = (id, t) => {
    const { firms, folk } = T(id)
    let n = 0
    eachAt(id, kOf(id, t), (q) => {
      if (firms[folk.J[q]]?.k === 'PublicWorks') n++
    })
    return n
  },
  people_ = (n) => (n === 1 ? '1 person' : n.toLocaleString('en-US') + ' people')
const polAt = (id, t) => {
  const L = T(id).pt
  if (!L) return T(id).pol
  let p = L[0][1]
  for (const [w, q] of L) {
    if (w > t + 1) break
    p = q
  }
  return { ...T(id).pol, ...p }
}
const SHOPS = { food: 'food', housing: 'home', services: 'service', healthcare: 'care' },
  AREA = { food: 'Food shops', housing: 'Homes', services: 'Service shops', healthcare: 'Doctor visits' }
export const Cap = (s) => s.replace(/^./, (m) => m.toUpperCase()),
  low_ = (s) => s.replace(/^./, (m) => m.toLowerCase())
const liveRuleValue = (rule, policy, people) => {
  const who = whoOf(rule, policy),
    target = who && whoOptions(rule, policy).find((option) => option.id === who),
    value = valueOf(rule, policy, people)
  return target ? `${value} · ${target.name}` : value
}

function liveChanges(town, changes, was, is) {
  const changed = changesBetween(was, is)
  return LIVE_RULES.flatMap((rule) => {
    const at = changes.findIndex(([lever]) => rule.levers.includes(lever) && lever in changed)
    if (at < 0) return []
    const from = liveRuleValue(rule, was, town.n),
      to = liveRuleValue(rule, is, town.n),
      a = levelOf(rule, was),
      b = levelOf(rule, is),
      verb = LEVERS[rule.id]?.[b >= a ? 2 : 3],
      title = verb ?? `Changed ${low_(rule.name)}`
    return [{
      at, kind: rule.kind, title, short: rule.name, noun: rule.name, from, to, val: to, a, b,
      flip: rule.toggle || a === b,
      plain: rule.toggle || whoOf(rule, was) !== whoOf(rule, is),
      does: () => ruleHelp(rule, is),
    }]
  }).sort((a, b) => a.at - b.at)
}

// One change per rule, though the simulator may set it with two or three switches. short and val are for tight places, noun and from and to for the opened decision
function changesOf(id, d) {
  const town = T(id)
  // two changes a week apart: the second starts from the first
  const was = {
      ...polAt(id, d.t - 2),
      ...(town.recorded ? {} : Object.fromEntries(d.ch.filter((c) => c[1] !== undefined))),
    },
    is = { ...was, ...Object.fromEntries(d.ch.map((c) => [c[0], c[2]])) },
    moved = (k) => was[k] !== is[k],
    keys = new Set(d.ch.map((c) => c[0]).filter(moved)),
    out = [],
    add = (kind, ks, o) => {
      out.push({
        kind,
        at: Math.min(...ks.map((k) => d.ch.findIndex((c) => c[0] === k)).filter((i) => i >= 0)),
        from: '',
        to: '',
        val: '',
        ...o,
      })
      ks.forEach((k) => keys.delete(k))
    }
  if (!town.recorded) return liveChanges(town, d.ch, was, is)
  if (keys.has('public_works')) {
    const on = is.public_works === 'on'
    add('Public jobs', ['public_works'], {
      title: on ? 'Started hiring people itself' : 'Stopped hiring people itself',
      short: on ? 'Town hall hires people' : 'Town hall stops hiring',
      flip: 1,
      a: +!on,
      b: +on,
      does: (c, id, t) => {
        const g = grow(id),
          n = Math.round(crew(id, t) * g)
        return on
          ? n
            ? `${n.toLocaleString('en-US')} of the town’s ${Math.round(T(id).n * g).toLocaleString('en-US')} people now ${n === 1 ? 'works' : 'work'} for it.`
            : 'Nobody hired yet.'
          : n
            ? `${people_(n)} still ${n === 1 ? 'works' : 'work'} for it.`
            : 'Nobody works for it now.'
      },
    })
  }
  if (keys.has('food_credit_policy')) {
    const on = is.food_credit_policy === 'on',
      each = Math.min(2.5, is.food_credit_weekly_budget / Math.max(1, Math.floor(T(id).n / 5)))
    add('Grocery card', ['food_credit_policy', 'food_credit_weekly_budget'], {
      title: on ? 'Started giving food money to the poor' : 'Stopped giving food money to the poor',
      short: on ? 'Food money for the poor' : 'No more food money',
      to: on ? `$${each.toFixed(2)} a week` : '',
      flip: 1,
      a: +!on,
      b: +on,
      does: () => (on ? 'For each of the poorest 1 in 5.' : ''),
    })
  }
  {
    const L = ['bailout_policy', 'bailout_target', 'bailout_budget'],
      who = (p) => (p.bailout_policy === 'off' ? '' : p.bailout_policy === 'all' ? 'all' : p.bailout_target),
      size = (p) => ({ off: 0, sector: 0.5, all: 1 })[p.bailout_policy],
      A = who(was),
      B = who(is),
      of = (w) => (w === 'all' ? 'all shops' : `${SHOPS[w]} shops`)
    if (L.some((k) => keys.has(k)) && A !== B)
      add('Rescue fund', L, {
        title: !B
          ? 'Stopped lending to failing shops'
          : !A
            ? `Began lending to failing ${B === 'all' ? '' : SHOPS[B] + ' '}shops`
            : `Now lends only to failing ${of(B)}`.replace('only to failing all', 'to all failing'),
        short: !B ? 'No more shop loans' : A === 'all' ? `Loans: only ${of(B)}` : `Loans for ${of(B)}`,
        noun: !B ? 'No more shop loans' : `Loans for ${of(B)}`,
        from: A && B ? Cap(of(A)) : '',
        to: !B ? '' : A ? Cap(of(B)) : cash_(is.bailout_budget),
        flip: 1,
        a: size(was),
        b: size(is),
        does: () => (B ? LOAN : ''),
      })
    else if (!B) L.forEach((k) => keys.delete(k))
  }
  {
    const L = ['price_stabilization_level', 'price_stabilization_target'],
      lv = is[L[0]],
      tg = is[L[1]] === 'none' ? was[L[1]] : is[L[1]],
      w = SHOPS[tg] || 'shop',
      cap = (v) => (RISE[v] ? RISE[v] + ' a week' : 'No limit'),
      a = inn(ST_)(was[L[0]]),
      b = inn(ST_)(lv),
      most = 'The most a shop may add to its price in a week.'
    if (L.some((k) => keys.has(k)))
      add(
        'Price cap',
        L,
        keys.has(L[1]) && was[L[1]] !== 'none' && is[L[1]] !== 'none'
          ? {
              title: `Moved the limit on price rises to ${w} shops`,
              short: 'Price limit',
              noun: 'Limit on price rises',
              from: AREA[was[L[1]]],
              to: AREA[tg],
              val: { food: 'Food', services: 'Services', healthcare: 'Care' }[tg],
              flip: 1,
              move: 1,
              a: 0,
              b: 1,
              does: () => `Prices there may rise ${cap(lv)} at most.`,
            }
          : lv === 'monitor' && b > a
            ? {
                title: `Began watching ${w} prices`,
                short: 'Watching prices',
                noun: `Watching ${w} prices`,
                flip: 1,
                a,
                b,
                does: () => 'No limit yet. Shops still set their own prices.',
              }
            : {
                title: RISE[lv]
                  ? `Set ${RISE[was[L[0]]] ? `a ${b > a ? 'tighter' : 'looser'}` : 'a'} limit on ${w} prices`
                  : `Dropped the limit on ${w} prices`,
                short: RISE[lv] ? 'Price rises' : 'No price limit',
                noun: `${Cap(w)} price rises`,
                from: cap(was[L[0]]).replace(' a week', ''),
                to: cap(lv),
                val: RISE[lv] ? RISE[lv] + ' max' : '',
                plain: 1,
                a,
                b,
                does: () => (RISE[lv] ? most : ''),
              },
      )
  }
  {
    const L = ['sector_subsidy_level', 'sector_subsidy_target'],
      v = is[L[0]],
      tg = is[L[1]] === 'none' ? was[L[1]] : is[L[1]],
      move = was[L[1]] !== 'none' && is[L[1]] !== 'none' && keys.has(L[1]),
      care = tg === 'healthcare'
    if (L.some((k) => keys.has(k)))
      add('Shop help', L, {
        title: move
          ? `Moved its discount to ${low_(AREA[tg])}`
          : v > was[L[0]]
            ? `Took ${v}% off ${care ? '' : 'at '}${low_(AREA[tg])}`
            : v
              ? `Cut its discount at ${low_(AREA[tg])} to ${v}%`
              : `Ended its discount at ${low_(AREA[tg])}`,
        short: v ? AREA[tg] : 'Discount ends',
        noun: move ? 'Discount moved' : care ? 'Discount on doctor visits' : `Discount at ${low_(AREA[tg])}`,
        from: move ? AREA[was[L[1]]] : was[L[0]] + '%',
        to: move ? AREA[tg] : v + '%',
        val: v ? v + '% off' : '',
        plain: 1,
        flip: move ? 1 : 0,
        move: +move,
        a: was[L[0]] / 50,
        b: v / 50,
        // in this version of the simulator the discount is only taken off at food and service shops
        does: () =>
          care
            ? 'This did nothing. Doctor visits never get the discount.'
            : v
              ? `The town hall pays ${move ? v + '% of the bill' : 'that part of the bill'}, up to a weekly limit.`
              : '',
      })
  }
  for (const k of [...keys]) {
    const L = LEVERS[k]
    if (!L) continue
    const a = clamp(L[5](was[k]), 0, 1),
      b = clamp(L[5](is[k]), 0, 1)
    add(L[0], [k], {
      title: L[b >= a ? 2 : 3],
      short: L[1].replace('shop upgrades', 'upgrades'),
      noun: L[1],
      from: L[4](was[k]).replace(' a week', ''),
      to: L[4](is[k]),
      val: /spending$|wage_policy/.test(k) ? cash_(PAYS[k][is[k]]) : L[4](is[k]),
      a,
      b,
      does: L[6],
    })
  }
  return out.sort((x, y) => x.at - y.at).map((c) => ({ noun: c.short, ...c }))
}
const sawAt = (id, t) => ({
  ...saw(id, t),
  out: Math.round(wk(id, 'out', t)),
  mood: Math.round(wk(id, 'mood', t)),
})
// Takes in the decisions a town has made since the last time.
export function decide(id) {
  const A = T(id).ai || [],
    L = (DEC[id] ||= []),
    seen = L.length ? L.at(-1).n + 1 : 0,
    { live } = T(id)
  // a change can be dated a few weeks ahead of what has arrived; what the town looked like then follows
  for (const d of L)
    if (d.wait) {
      d.s = sawAt(id, d.sawT)
      d.wait = d.sawT > live
    }
  A.forEach((d, n) => {
    if (n < seen || !d.ok) return
    const list = changesOf(id, d)
    L.push({
      n,
      i: L.length,
      t: d.t,
      sawT: d.s - 1,
      wait: d.s - 1 > live,
      s: sawAt(id, d.s - 1),
      why: esc(d.why),
      brief: esc(d.short),
      odd: esc(d.odd),
      mine: d.mine,
      list,
      kept: !list.length,
      ...(list[0] || { title: 'Kept the rules as they are', short: 'No change', from: '', to: '', a: 0, b: 0 }),
      lever: list[0]?.kind || '',
    })
  })
}
export const forget = (id) => delete DEC[id]
// Gap to the town whose rules never change, some weeks after a decision. Every earlier decision is part of it too.
// A town without such a twin is measured against itself in the week of the decision.
export function since(id, t0, now) {
  const twin = id.startsWith('L_') && T('L_fixed') ? 'L_fixed' : null,
    end = Math.min(T(id).live, twin ? T(twin).live : Infinity),
    t = Math.min(end, clamp(Math.min(now, t0 + 26), t0, clock.last)),
    was = (fn) => (twin ? fn(twin, t) : fn(id, Math.min(t0, end))),
    g = (k) => [avg(id, k, t), was((z, w) => avg(z, k, w))]
  return {
    t,
    weeks: Math.max(0, Math.floor(t - t0)),
    work: [count(id, t, 'w'), was((z, w) => count(z, w, 'w'))],
    pay: g('pay'),
    mood: g('mood'),
    hall: g('hall'),
    sales: g('sales'),
  }
}

// Rules in force that differ from the usual ones, as filled steps out of a scale.
const step_ = (k) => (v) => LVL[k].indexOf(v),
  RULES = [
    ['wage_tax_rate', 'Tax on paychecks', (v) => [Math.round(v * 20), 10, pct_(v)]],
    ['profit_tax_rate', 'Tax on shop profits', (v) => [Math.round(v * 20), 10, pct_(v)]],
    ['benefit_level', 'Jobless pay', (v) => [step_('benefit_level')(v) + 1, 4, cash_(PAYS.benefit_level[v])]],
    [
      'minimum_wage_policy',
      'Minimum wage',
      (v) => [step_('minimum_wage_policy')(v) + 1, 3, cash_(PAYS.minimum_wage_policy[v])],
    ],
    ['public_works', 'Town hall hires people', (v) => [+(v === 'on'), 1, v === 'on' ? 'Yes' : 'No']],
    ['food_credit_policy', 'Food money for the poor', (v) => [+(v === 'on'), 1, v === 'on' ? 'Yes' : 'No']],
    [
      'rent_stabilization_level',
      'Limit on rent rises',
      (v) => [
        step_('rent_stabilization_level')(v),
        3,
        RENTS[v] ? RENTS[v] + ' max' : v === 'monitor' ? 'Watched' : 'None',
      ],
    ],
    [
      'price_stabilization_level',
      (p) => `Limit on ${SHOPS[p.price_stabilization_target] || 'food'} prices`,
      (v) => [
        step_('rent_stabilization_level')(v),
        3,
        RISE[v] ? RISE[v] + ' max' : v === 'monitor' ? 'Watched' : 'None',
      ],
    ],
    ['bailout_budget', 'Shop loans', (v) => [step_('bailout_budget')(v), 4, v ? cash_(v) : 'None']],
    [
      'social_spending',
      'Parks and events',
      (v) => [step_('social_spending')(v), 3, v === 'none' ? 'None' : cash_(PAYS.social_spending[v])],
    ],
    [
      'infrastructure_spending',
      'Better roads',
      (v) => [step_('infrastructure_spending')(v), 3, v === 'none' ? 'None' : cash_(PAYS.infrastructure_spending[v])],
    ],
  ]
// The rules a town has when nobody changes anything.
export const USUAL = {
  wage_tax_rate: 0.15,
  profit_tax_rate: 0.2,
  benefit_level: 'neutral',
  minimum_wage_policy: 'neutral',
  public_works: 'off',
  food_credit_policy: 'off',
  rent_stabilization_level: 'off',
  price_stabilization_level: 'off',
  bailout_budget: 0,
  social_spending: 'medium',
  infrastructure_spending: 'none',
}
export function rulesOf(id, max = 4, t = clock.t) {
  const p = polAt(id, t)
  if (!T(id).recorded) {
    const changed = changesBetween(DEFAULT_POLICY, p),
      own = LIVE_RULES.filter((rule) => rule.levers.some((lever) => lever in changed))
    return (own.length ? own : LIVE_RULES.slice(0, 4)).slice(0, max).map((rule) => {
      const bars = rule.toggle ? 1 : 4
      return { k: rule.id, n: rule.name, f: [Math.round(levelOf(rule, p) * bars), bars, liveRuleValue(rule, p, T(id).n)] }
    })
  }
  const d = USUAL,
    rows = RULES.filter(([k]) => p[k] !== undefined).map(([k, n, f]) => ({
      k,
      n: n.call ? n(p) : n,
      f: f(p[k]),
      diff: JSON.stringify(p[k]) !== JSON.stringify(d[k]),
    }))
  const own = rows.filter((r) => r.diff)
  return (own.length ? own : rows.slice(0, 4)).slice(0, max)
}

export const signNum = (v, dp = 0) =>
    Math.abs(v) < 0.5 * 10 ** -dp ? '0' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(dp),
  signCash = (v) => (v < 0 ? '−' : '+') + money(Math.abs(v))

export function choosePlace(host, cur, other, done) {
  host.innerHTML = [...towns.list().filter((t) => !t.recorded), ...PLACES]
    .map(
      (p) =>
        `<button data-p="${esc(p.id)}" class="${p.id === cur ? 'cur' : ''}" ${p.id === other ? 'disabled' : ''}>${esc(p.name)}<small>${esc(ruleNow(p.id))}</small></button>`,
    )
    .join('')
  host.classList.add('on')
  const shut = () => host.classList.remove('on')
  $$('button', host).forEach(
    (b) =>
      (b.onclick = () => {
        shut()
        done(b.dataset.p)
      }),
  )
  host.onclick = (e) => e.target === host && shut()
  $('button:not([disabled])', host).focus()
}
export const ICON = {
  back: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4l-8 8 8 8"/></svg>',
  x: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg>',
  down: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l7 7 7-7"/></svg>',
}
export const navNow = (v = route.v) =>
  $$('nav a').forEach((a) => {
    const on = a.hash === '#' + ({ place: 'places' }[v] || v)
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')
  })

// People whose years have the most going on, spread across the years rather than bunched together. Worked out again when new weeks arrive.
const BUSY = new WeakMap()
export function busiest(id) {
  const { hh, folk } = T(id),
    old = BUSY.get(hh)
  if (old && old.v === folk.v) return old.list
  const list = hh
    .map((h, i) => {
      const L = life(h)
      return { i, n: new Set(L.slice(1).map((r) => Math.floor(r.a / 6))).size + L.length / 50 }
    })
    .sort((a, b) => b.n - a.n)
    .map((x) => x.i)
  BUSY.set(hh, { v: folk.v, list })
  return list
}
