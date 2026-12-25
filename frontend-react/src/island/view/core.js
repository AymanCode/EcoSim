// Shared by all four mockups: recorded towns, week clock, routing, wording. Each mockup draws its own pictures.
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches
const $ = (s, r = document) => r.querySelector(s),
  $$ = (s, r = document) => [...r.querySelectorAll(s)]
const el = (tag, cls, html) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html != null) e.innerHTML = html
  return e
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  lerp = (a, b, u) => a + (b - a) * u
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2),
  easeOut = (u) => 1 - Math.pow(1 - u, 4)
const money = (v) =>
  (v < 0 ? '-' : '') +
  '$' +
  (Math.abs(v) >= 1e6
    ? (Math.abs(v) / 1e6).toFixed(1) + 'm'
    : Math.abs(v) >= 1e4
      ? Math.round(Math.abs(v) / 1e3) + 'k'
      : Math.round(Math.abs(v)).toLocaleString('en-US'))

const PLACES = [
  { id: 'halden', name: 'Halden', rule: 'High taxes, big safety net' },
  { id: 'verity', name: 'Port Verity', rule: 'Very low taxes' },
  { id: 'quill', name: 'Quillmoor', rule: 'High minimum wage, town jobs' },
  { id: 'brack', name: 'Brackwater', rule: 'Price limits and shop loans' },
  { id: 'salt', name: 'Saltmere', rule: 'Small town, careful leader' },
]
const LEADERS = [
  { id: 'L_fixed', name: 'Fixed rules', rule: 'Never changes anything' },
  { id: 'L_builder', name: 'The Spender', rule: 'An AI told to raise pay and support' },
  { id: 'L_saver', name: 'The Saver', rule: 'An AI told to guard the town’s money' },
  { id: 'L_fire', name: 'The Rescuer', rule: 'An AI told to rescue whoever is in trouble' },
]
const T = (id) => ECO[id],
  P = (id) => PLACES.find((p) => p.id === id) || LEADERS.find((p) => p.id === id)
const LAST = 259,
  STEPS = 66,
  FIRST = 12 // weeks 1 to 8 are the simulator setting itself up
const stepOf = (t) => (t < 3 ? 0 : clamp(Math.floor((t + 1) / 4), 0, STEPS - 1)) // household and business readings are every 4 weeks
const stepF = (t) => clamp((t + 1) / 4, 0, STEPS - 1)
const wk = (id, key, t) => {
  const a = T(id).w[key],
    i = Math.floor(t),
    v = a[clamp(i, 0, LAST)] ?? 0,
    n = a[clamp(i + 1, 0, LAST)] ?? v
  return lerp(v, n, t - i)
}
const avg = (id, key, t, n = 4) => {
  const a = T(id).w[key],
    e = Math.floor(t)
  let s = 0,
    c = 0
  for (let i = Math.max(0, e - n + 1); i <= e; i++) {
    s += a[i] || 0
    c++
  }
  return s / c
}
const count = (id, t, code) => {
  const k = stepOf(t)
  let n = 0
  const w = code === 'w',
    v = { l: 255, o: 254, x: 253 }[code]
  for (const h of T(id).hh) if (w ? h.J[k] < 250 : h.J[k] === v) n++
  return n
}
const hv = (h, key, t) => {
  const f = stepF(t),
    i = Math.floor(f),
    a = h[key]
  return lerp(a[i], a[Math.min(i + 1, STEPS - 1)], f - i)
}
const median = (a) => {
  const b = [...a].sort((x, y) => x - y),
    m = b.length >> 1
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2
}
const firmsAt = (id, t) => {
  const k = stepOf(t),
    out = []
  for (const f of T(id).firms) {
    const j = k - f.from_
    if (j >= 0 && j < f.st.length && f.z[j] !== 'x')
      out.push({ f, n: f.n, k: f.k, staff: f.st[j], cash: f.cash[j], z: f.z[j] })
  }
  return out
}
const SECTOR = {
  Food: 'Food',
  Housing: 'Homes',
  Services: 'Services',
  Healthcare: 'Care',
  PublicWorks: 'Town hall jobs',
}
const SEC1 = { f: 'food', h: 'homes', s: 'services', c: 'care', p: 'town hall jobs' }
const yearWeek = (t) => {
  const w = Math.floor(t)
  return { y: Math.floor(w / 52) + 1, w: (w % 52) + 1 }
}
const when = (t) => {
  const q = yearWeek(t)
  return `year ${q.y}, week ${q.w}`
}
const uniqueName = {} // two tracked people can share a first name; ages tell them apart

// One person's five years as runs of the same situation.
function life(h) {
  const runs = []
  let a = 0
  for (let k = 1; k <= STEPS; k++)
    if (k === STEPS || h.s[k] !== h.s[a]) {
      runs.push({ a, b: k, s: h.s[a], sec: h.sec[a] })
      a = k
    }
  return runs
}
const doing = (h, t) => {
  const k = stepOf(t)
  return h.s[k] === 'w'
    ? h.sec[k] === 'p'
      ? 'works for the town hall'
      : `works in ${SEC1[h.sec[k]] || 'a shop'}`
    : h.s[k] === 'l'
      ? 'looking for work'
      : 'too ill to work'
}

// What each sample leader did. Weeks come from the simulator's receipts. The reasons are written for the mockup.
let DEC = {}
function decisionsOf(id) {
  return DEC[id] || []
}

// Week clock
// `live` is the newest week the run has reached. Everything before it is kept, so looking back is instant. Nothing on the page may read past it.
const clock = {
  t: 0,
  live: 156,
  on: false,
  speed: 5,
  pace: 1,
  subs: [],
  set(t, user) {
    this.t = clamp(t, FIRST, this.live)
    if (user) this.on = false
    this.dirty = true
  },
  get back() {
    return this.t < this.live - 0.5
  },
  follow() {
    this.t = this.live
    this.on = this.live < LAST
    this.dirty = true
  },
  toggle() {
    if (!this.on && this.t >= LAST - 0.5) this.t = FIRST
    this.on = !this.on
    this.dirty = true
  },
}
let _last = 0
function loop(fn) {
  const tick = (now) => {
    const dt = Math.min(0.05, (now - _last) / 1000 || 0.016)
    _last = now
    // Behind the newest week: replay at speed until it catches up. At the newest week: the run itself moves on.
    if (clock.on) {
      if (clock.t < clock.live - 0.001) clock.t = Math.min(clock.live, clock.t + dt * clock.speed)
      else clock.t = clock.live = Math.min(LAST, clock.live + dt * clock.pace)
      if (clock.t >= LAST) clock.on = false
      clock.dirty = true
    }
    fn(dt, now)
    clock.dirty = false
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

// A time control. The track fills up as the run goes on: bright to the week you are looking at, plain to the newest week, dotted where nothing has happened yet.
function timebar(host, { marks } = {}) {
  host.classList.add('tb')
  host.innerHTML = `<button id="play" aria-label="Play"><svg viewBox="0 0 24 24" width="24" height="24"><path class="i" d=""/></svg></button><div class="trk" role="slider" tabindex="0" aria-label="Week" aria-valuemin="1"><div class="rail"></div><div class="lived"></div><div class="fill"></div>${[1, 2, 3, 4, 5].map((y) => `<span style="left:${(y - 1) * 20}%"><b>${y === 1 ? 'Year 1' : y}</b></span>`).join('')}<div class="mk"></div><div class="knob"></div><div class="at"></div></div><button id="live"><i></i><b></b></button>`
  const trk = $('.trk', host),
    fill = $('.fill', host),
    lived = $('.lived', host),
    knob = $('.knob', host),
    ic = $('.i', host),
    btn = $('#play', host),
    pill = $('.at', host),
    lv = $('#live', host),
    years = $$('.trk span', host),
    pc = (t) => (t / LAST) * 100
  let all = [],
    shown = -1,
    said = ''
  btn.onclick = () => clock.toggle()
  lv.onclick = () => clock.follow()
  const at = (e) => {
    const r = trk.getBoundingClientRect()
    clock.set(((e.clientX - r.left) / r.width) * LAST, true)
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
    const d = { ArrowLeft: -4, ArrowRight: 4, PageDown: -52, PageUp: 52, Home: -999, End: 999 }[e.key]
    if (d) {
      e.preventDefault()
      clock.set(clock.t + d, true)
    }
  })
  addEventListener('keydown', (e) => {
    if (e.key === ' ' && !/BUTTON|INPUT|A/.test(document.activeElement.tagName)) {
      e.preventDefault()
      clock.toggle()
    }
  })
  let was = null,
    wt = -1,
    wl = -1
  new ResizeObserver(() => (wt = -1)).observe(trk)
  return {
    draw() {
      if (clock.t !== wt || clock.live !== wl) {
        wt = clock.t
        wl = clock.live
        const p = pc(clock.t),
          q = yearWeek(clock.t),
          s = `Year ${q.y}, week ${q.w}`
        fill.style.width = p + '%'
        knob.style.left = p + '%'
        lived.style.width = pc(clock.live) + '%'
        if (pill.textContent !== s) pill.textContent = s
        const w = trk.clientWidth,
          h = pill.offsetWidth / 2
        const x = clamp((p / 100) * w, h, Math.max(h, w - h))
        pill.style.left = x + 'px'
        years.forEach((n, i) =>
          n.classList.toggle('off', (i * w) / 5 < x + h + 3 && (i * w) / 5 + n.offsetWidth > x - h - 3),
        )
        if (!years[0].classList.contains('off') && w / 5 < years[0].offsetWidth + 10) years[1].classList.add('off')
        trk.setAttribute('aria-valuemax', Math.floor(clock.live) + 1)
        trk.setAttribute('aria-valuenow', Math.floor(clock.t) + 1)
        trk.setAttribute('aria-valuetext', s)
        this.marks()
      }
      const m = clock.back ? 'back' : clock.live >= LAST ? 'done' : clock.on ? 'on' : 'wait'
      if (m !== said) {
        said = m
        lv.className = m
        $('b', lv).textContent = { back: 'Go live', on: 'Live', wait: 'Paused', done: 'Finished' }[m]
        lv.disabled = m !== 'back'
      }
      if (was !== clock.on) {
        was = clock.on
        ic.setAttribute('d', was ? 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z' : 'M8 4.8v14.4L19.4 12z')
        btn.setAttribute('aria-label', was ? 'Pause' : 'Play')
      }
    },
    marks(list) {
      if (list) {
        all = list
        shown = -1
      }
      const L = all.filter((m) => m.t <= clock.live)
      if (L.length !== shown) {
        shown = L.length
        $('.mk', host).innerHTML = L.map((m) => `<i style="left:${pc(m.t)}%;background:${m.c}"></i>`).join('')
      }
    },
  }
}

// Views live in the address: #places, #halden, #compare, #leaders
const route = { v: 'places', a: null, from: null }
function parse() {
  const h = (location.hash || '#places').slice(1).split('-')
  if (PLACES.some((p) => p.id === h[0])) return { v: 'place', a: h[0], b: h[1] }
  if (h[0] === 'compare')
    return {
      v: 'compare',
      a: PLACES.some((p) => p.id === h[1]) ? h[1] : null,
      b: PLACES.some((p) => p.id === h[2]) ? h[2] : null,
    }
  if (h[0] === 'leaders') return { v: 'leaders', a: h[1] ? 'L_' + h[1] : null, b: h[2] }
  return { v: 'places' }
}
function onRoute(fn) {
  const f = () => {
    const n = parse(),
      old = { ...route }
    Object.assign(route, { a: null, b: null }, n)
    fn(old)
  }
  addEventListener('hashchange', f)
  f()
}
// Labels wait for the picture to arrive, then fade in.
function settle(...hosts) {
  if (RM) return
  clearTimeout(settle.t)
  hosts.forEach((h) => {
    h.classList.remove('fresh')
    void h.offsetWidth
    h.classList.add('fresh')
  })
  settle.t = setTimeout(() => hosts.forEach((h) => h.classList.remove('fresh')), 900)
}
const go = (h) => {
  if (location.hash.slice(1) !== h) location.hash = h
}

function fit(cv) {
  const d = Math.min(devicePixelRatio || 1, 2.5),
    r = cv.getBoundingClientRect()
  cv.width = Math.round(r.width * d)
  cv.height = Math.round(r.height * d)
  const c = cv.getContext('2d')
  c.setTransform(d, 0, 0, d, 0, 0)
  return { c, w: r.width, h: r.height, d }
}
const mix = (a, b, u) => {
  const p = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16))
  const x = p(a),
    y = p(b)
  return `rgb(${x.map((v, i) => Math.round(lerp(v, y[i], clamp(u, 0, 1)))).join(',')})`
}
const ramp = (stops, u) => {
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
const SCRIPT = {
  L_builder: [
    {
      t: 14,
      title: 'Raised help for people out of work',
      lever: 'Weekly help',
      from: 'Normal',
      to: 'High',
      a: 1 / 3,
      b: 2 / 3,
      why: (s) =>
        `${s.out} in 100 people want a job and can't find one. If they can still buy groceries, the shops keep their customers.`,
    },
    {
      t: 40,
      title: 'Raised the minimum wage',
      lever: 'Minimum wage',
      from: 'Normal',
      to: 'High',
      a: 0.5,
      b: 1,
      why: (s) =>
        `Typical pay is ${money(s.pay)} a week. A higher floor puts more money in the hands of people who will spend it here.`,
    },
    {
      t: 92,
      title: 'Opened public jobs',
      lever: 'Public jobs',
      from: 'Off',
      to: 'On',
      a: 0,
      b: 1,
      why: (s) =>
        `Shops alone are not hiring enough people. ${s.out} in 100 are still looking, so the town hall will hire some itself.`,
    },
    {
      t: 144,
      title: 'Paid for roads and new tools',
      lever: 'Roads and tools',
      from: 'None',
      to: 'Medium',
      a: 0,
      b: 2 / 3,
      why: (s) =>
        `The town hall has ${money(s.hall)}. Better roads and tools should help every shop make more with the same staff.`,
    },
    {
      t: 196,
      title: 'Put more money into community life',
      lever: 'Community spending',
      from: 'Medium',
      to: 'High',
      a: 2 / 3,
      b: 1,
      why: (s) => `People rate their lives ${s.mood} out of 100. Jobs alone have not fixed that.`,
    },
  ],
  L_saver: [
    {
      t: 14,
      title: 'Cut help for people out of work',
      lever: 'Weekly help',
      from: 'Normal',
      to: 'Low',
      a: 1 / 3,
      b: 0,
      why: (s) => `Support costs ${money(s.help)} per household a week. That is too much to promise this early.`,
    },
    {
      t: 40,
      title: 'Raised the tax on pay',
      lever: 'Tax on pay',
      from: '15%',
      to: '20%',
      a: 0.3,
      b: 0.4,
      why: (s) =>
        `The town hall is down to ${money(s.hall)}. I would rather collect a little more now than run out later.`,
    },
    {
      t: 66,
      title: 'Lowered the minimum wage',
      lever: 'Minimum wage',
      from: 'Normal',
      to: 'Low',
      a: 0.5,
      b: 0,
      why: (s) => `${s.weak} of ${s.open} shops are struggling. A lower wage floor gives them room to keep staff.`,
    },
    {
      t: 118,
      title: 'Raised the tax on pay again',
      lever: 'Tax on pay',
      from: '20%',
      to: '25%',
      a: 0.4,
      b: 0.5,
      why: (s) => `${money(s.hall)} is left in the town hall. The books have to balance before I add anything new.`,
    },
    {
      t: 170,
      title: 'Raised the tax on profits',
      lever: 'Tax on profits',
      from: '20%',
      to: '25%',
      a: 0.4,
      b: 0.5,
      why: (s) => `Workers have already paid more. Shops should carry some of it too.`,
    },
  ],
  L_fire: [
    {
      t: 14,
      title: 'Set money aside for food shops',
      lever: 'Bailout fund',
      from: '$0',
      to: '$10k',
      a: 0,
      b: 0.2,
      why: (s) =>
        `${s.weak} of ${s.open} shops are struggling. If the grocers go, everyone feels it, so they get help first.`,
    },
    {
      t: 40,
      title: 'Offered bailouts to every shop',
      lever: 'Bailout fund',
      from: '$10k',
      to: '$50k',
      a: 0.2,
      b: 1,
      why: (s) => `Trouble is not only in food. ${s.weak} shops are short of cash, and each closure costs jobs.`,
    },
    {
      t: 66,
      title: 'Started a grocery card',
      lever: 'Grocery card',
      from: 'Off',
      to: 'On',
      a: 0,
      b: 1,
      why: (s) => `The poorest households hold about ${money(s.lo)}. Food comes before anything else.`,
    },
    {
      t: 118,
      title: 'Capped rent rises',
      lever: 'Rent cap',
      from: 'Off',
      to: 'Strict',
      a: 0,
      b: 1,
      why: (s) => `${s.late} in 1,000 households are behind on rent. A cap stops that from spreading.`,
    },
    {
      t: 170,
      title: 'Paid part of the food bill',
      lever: 'Food subsidy',
      from: '0%',
      to: '25%',
      a: 0,
      b: 0.5,
      why: (s) => `Food costs ${'$' + s.pf.toFixed(2)} a unit now. The town hall can take a quarter of that off.`,
    },
  ],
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
    const k = stepOf(t)
    let n = 0
    for (const h of T(id).hh) if (h.s[k] === 'w' && h.sec[k] === 'p') n++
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
const Cap = (s) => s.replace(/^./, (m) => m.toUpperCase()),
  low_ = (s) => s.replace(/^./, (m) => m.toLowerCase())
// One change per rule, though the simulator may set it with two or three switches. short and val are for tight places, noun and from and to for the opened decision
function changesOf(id, d) {
  const was = polAt(id, d.t - 2),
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
  if (keys.has('public_works')) {
    const on = is.public_works === 'on'
    add('Public jobs', ['public_works'], {
      title: on ? 'Started hiring people itself' : 'Stopped hiring people itself',
      short: on ? 'Town hall hires people' : 'Town hall stops hiring',
      flip: 1,
      a: +!on,
      b: +on,
      does: (c, id, t) => {
        const g = globalThis.grow?.(id) || 1,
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
function buildDecisions() {
  for (const id in window.ECO)
    if (T(id).ai)
      DEC[id] = T(id)
        .ai.filter((d) => d.ok)
        .map((d, i) => {
          const list = changesOf(id, d)
          return {
            i,
            t: d.t,
            s: {
              ...saw(id, d.s - 1),
              out: Math.round(wk(id, 'out', d.s - 1)),
              mood: Math.round(wk(id, 'mood', d.s - 1)),
            },
            why: d.why,
            brief: d.short,
            odd: d.odd,
            list,
            kept: !list.length,
            ...(list[0] || { title: 'Kept the rules as they are', short: 'No change', from: '', to: '', a: 0, b: 0 }),
            lever: list[0]?.kind || '',
          }
        })
  for (const id in SCRIPT)
    if (window.ECO[id] && !DEC[id])
      DEC[id] = SCRIPT[id].map((d, i) => {
        const r = T(id).rec[i],
          t = r && r.t ? r.t : d.t + 1,
          s = saw(id, t - 2)
        return {
          ...d,
          i,
          t,
          s,
          list: [
            {
              title: d.title,
              kind: d.lever,
              short: d.lever,
              noun: d.lever,
              val: d.to,
              from: d.from,
              to: d.to,
              a: d.a,
              b: d.b,
            },
          ],
          ok: !r || !r.r || !Object.keys(r.r).length,
          why: d.why(s),
        }
      })
}
// Gap to the town whose rules never change, some weeks after a decision. Every earlier decision is part of it too.
function since(id, t0, now) {
  const t = clamp(Math.min(now, t0 + 26), t0, LAST),
    g = (k) => [avg(id, k, t), avg('L_fixed', k, t)]
  return {
    t,
    weeks: Math.floor(t - t0),
    work: [count(id, t, 'w'), count('L_fixed', t, 'w')],
    pay: g('pay'),
    mood: g('mood'),
    hall: g('hall'),
    sales: g('sales'),
  }
}
if (window.ECO) buildDecisions()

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
function rulesOf(id, max = 4, t = clock.t) {
  const p = polAt(id, t),
    d = T('L_fixed').pol,
    rows = RULES.filter(([k]) => p[k] !== undefined).map(([k, n, f]) => ({
      k,
      n: n.call ? n(p) : n,
      f: f(p[k]),
      diff: JSON.stringify(p[k]) !== JSON.stringify(d[k]),
    }))
  const own = rows.filter((r) => r.diff)
  return (own.length ? own : rows.slice(0, 4)).slice(0, max)
}

// Weekly money through the average household, in dollars. "other" is what the totals leave unexplained: savings used or added.
function flows(id, t) {
  const g = (k) => avg(id, k, t),
    food = g('food'),
    f = {
      pay: g('wages'),
      help: g('help') + g('card'),
      tax: g('tax'),
      food,
      serv: Math.max(0, g('sales') - food),
      rent: g('rent'),
    }
  f.in = f.pay + f.help
  f.out = f.food + f.serv + f.rent
  f.gap = f.in - f.out
  return f
}
const signNum = (v, dp = 0) =>
    Math.abs(v) < 0.5 * 10 ** -dp ? '0' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(dp),
  signCash = (v) => (v < 0 ? '−' : '+') + money(Math.abs(v))

// Leader panel used by mockups B to D. Each page styles it and draws the three readings its own way.
const Panel = {
  i: 0,
  stopAt: null,
  open(host, id, draw) {
    this.host = host
    this.id = id
    this.draw = draw
    const D = decisionsOf(id)
    this.i = Math.max(0, D.filter((d) => d.t <= clock.t).length - 1)
    this.render()
  },
  render() {
    const D = decisionsOf(this.id),
      d = D[this.i],
      h = this.host
    if (!d) {
      h.innerHTML = `<p class="act">Changes nothing for five years</p><p class="plain">Same people, same shops, same first weeks as the other three. The others are measured against this town.</p>`
      return
    }
    h.innerHTML = `<div class="dec" role="group" aria-label="Decisions">${D.map((e, i) => `<button aria-pressed="${i === this.i}" class="${e.t > clock.t ? 'fut' : ''}" data-d="${i}" aria-label="Decision in ${when(e.t)}">Wk ${e.t}</button>`).join('')}</div>
      <p class="act"><small>${when(d.t).replace('y', 'Y')}</small>${d.title}</p>
      <div class="lev"><span>${d.from}</span><div class="bar"><i style="width:${d.a * 100}%"></i><u style="left:${d.a * 100}%"></u></div><span class="to">${d.to}</span></div>
      <div class="saw"><div><canvas data-c="out"></canvas><b>${d.s.out} in 100</b>want a job</div><div><canvas data-c="hall"></canvas><b>${money(d.s.hall)}</b>in the town hall</div><div><canvas data-c="mood"></canvas><b>${d.s.mood} of 100</b>mood</div></div>
      <p class="why">${d.why}</p><div class="gap"></div><p class="note">Sample leader and reason. Simulated town.</p>`
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const i = $('.lev i', h)
        if (i) i.style.width = d.b * 100 + '%'
      }),
    )
    $$('[data-d]', h).forEach((b) => (b.onclick = () => this.jump(+b.dataset.d)))
    for (const c of $$('.saw canvas', h)) if (c.offsetWidth) this.draw(fit(c), c.dataset.c, d, this.id)
    this.tick()
  },
  jump(i) {
    const d = decisionsOf(this.id)[i]
    this.i = i
    clock.t = d.t
    this.stopAt = d.t + 26
    if (RM) clock.t = this.stopAt
    else clock.on = true
    clock.dirty = true
    this.render()
    this.onjump?.(d)
  },
  tick() {
    if (this.stopAt != null && clock.t >= this.stopAt) {
      clock.on = false
      this.stopAt = null
    }
    const d = decisionsOf(this.id)[this.i],
      g = this.host && $('.gap', this.host)
    if (!d || !g) return
    if (clock.t < d.t + 1) {
      if (g.dataset.w !== '0') {
        g.dataset.w = 0
        g.innerHTML = `<button class="run"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 4.8v14.4L19.4 12z"/></svg>Play the next half year</button>`
        $('.run', g).onclick = () => this.jump(this.i)
      }
      return
    }
    const s = since(this.id, d.t, clock.t)
    if (g.dataset.w === String(s.weeks)) return
    g.dataset.w = s.weeks
    const dl = (k) => s[k][0] - s[k][1],
      row = (v, t, good) => `<p class="${good == null ? 'eq' : good ? 'up' : 'dn'}"><b>${v}</b><span>${t}</span></p>`,
      dO = dl('work'),
      dP = dl('pay'),
      dM = dl('mood'),
      dH = dl('hall')
    g.innerHTML =
      `<p class="hd">${s.weeks} week${s.weeks === 1 ? '' : 's'} later, next to fixed rules</p>` +
      row(signNum(dO), 'in 100 have work', Math.abs(dO) < 0.5 ? null : dO > 0) +
      row(
        Math.abs(dP) < 0.5 ? '$0' : (dP < 0 ? '−$' : '+$') + Math.abs(dP).toFixed(0),
        'typical weekly pay',
        Math.abs(dP) < 0.5 ? null : dP > 0,
      ) +
      row(signNum(dM), 'mood, of 100', Math.abs(dM) < 0.5 ? null : dM > 0) +
      row(signCash(dH), 'in the town hall', Math.abs(dH) < 500 ? null : dH > 0)
  },
}
function choosePlace(host, cur, other, done) {
  host.innerHTML = PLACES.map(
    (p) =>
      `<button data-p="${p.id}" class="${p.id === cur ? 'cur' : ''}" ${p.id === other ? 'disabled' : ''}>${p.name}<small>${p.rule}</small></button>`,
  ).join('')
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
const ICON = {
  back: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4l-8 8 8 8"/></svg>',
  x: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg>',
  down: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l7 7 7-7"/></svg>',
}
const navNow = () =>
  $$('nav a').forEach((a) => {
    const on = a.hash === '#' + ({ place: 'places' }[route.v] || route.v)
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')
  })

// The turning points in a place's five years, read out of its own recording.
function moments(id, max = 13) {
  const w = T(id).w,
    out = [],
    sm = (k) => w[k].map((_, i) => avg(id, k, i, 6)),
    O = sm('out'),
    M = sm('mood'),
    H = w.hall,
    Y = sm('pay'),
    arg = (a, f, s = 10) => {
      let b = s
      for (let i = s; i < a.length; i++) if (f(a[i], a[b])) b = i
      return b
    }
  const add = (t, big, txt, kind, imp) => out.push({ t, big, txt, kind, imp })
  let i = arg(O, (a, b) => a < b)
  add(i, Math.round(O[i]), 'in 100 want a job, the fewest it ever gets', 'good', 9)
  i = arg(O, (a, b) => a > b, 20)
  add(i, Math.round(O[i]), 'in 100 want a job, the worst it gets', 'bad', 9)
  let drop = [0, 0]
  for (let t = 30; t < 260; t++) {
    const d = M[t - 26] - M[t]
    if (d > drop[0]) drop = [d, t]
  }
  if (drop[0] > 6) add(drop[1], '−' + Math.round(drop[0]), 'points of mood lost in half a year', 'bad', 8)
  let rise = [0, 0]
  for (let t = 30; t < 260; t++) {
    const d = M[t] - M[t - 26]
    if (d > rise[0]) rise = [d, t]
  }
  if (rise[0] > 3) add(rise[1], '+' + Math.round(rise[0]), 'points of mood won back in half a year', 'good', 7)
  const z = H.findIndex((v, t) => t > 5 && v < 0)
  if (z > 0) add(z, '$0', 'left in the town hall. From here it owes money', 'bad', 9.5)
  else {
    const h = H.findIndex((v, t) => t > 5 && v < H[0] / 2)
    if (h > 0) add(h, 'Half', "of the town hall's starting money is gone", 'bad', 6)
  }
  const I = w.ill,
    iw = arg(I, (a, b) => a > b)
  if (I[iw] >= 8) {
    add(iw, Math.round(I[iw]), 'in 100 are too ill to work, the most it gets', 'bad', 8.6)
    const h = I.findIndex((v, t) => t > 10 && v >= I[iw] / 2)
    if (iw - h > 20) add(h, Math.round(I[h]), 'in 100 are now too ill to work', 'bad', 7.8)
  }
  i = arg(Y, (a, b) => a > b, 40)
  add(i, money(Y[i]), 'typical weekly pay, the best it gets', 'good', 6)
  const cl = T(id)
    .ev.filter((e) => e[1] === 'close' && e[3] > 0)
    .sort((a, b) => b[3] - a[3])
    .slice(0, 6)
  cl.forEach((e, n) => add(e[0], e[3], `jobs go as ${e[2]} closes`, 'bad', 7.5 - n * 0.6))
  const op = T(id)
    .ev.filter((e) => e[1] === 'open' && e[0] > 6 && e[3] > 1)
    .sort((a, b) => b[3] - a[3])
    .slice(0, 5)
  op.forEach((e, n) => add(e[0], e[3], `jobs as ${e[2]} opens`, 'good', 6.5 - n * 0.7))
  const pick = []
  for (const m of out.sort((a, b) => b.imp - a.imp))
    if (m.t > 6 && pick.every((p) => Math.abs(p.t - m.t) >= 13) && pick.length < max) pick.push(m)
  return pick.sort((a, b) => a.t - b.t)
}
// People whose five years have the most going on, spread across the years rather than bunched together.
const busiest = (id) =>
  T(id)
    .hh.map((h, i) => ({
      i,
      n:
        new Set(
          life(h)
            .slice(1)
            .map((r) => Math.floor(r.a / 6)),
        ).size +
        life(h).length / 50,
      o: h.s.includes('o') || h.s.includes('x'),
    }))
    .sort((a, b) => b.n - a.n)
    .map((x) => x.i)
