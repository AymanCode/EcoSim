// Page frame shared by the four mockups: header, bottom dock, side panel, taps. The pictures live in each page's own file.
document.body.insertAdjacentHTML(
  'afterbegin',
  `<canvas id="cv"></canvas><div id="labels"></div><header><button id="back" aria-label="Back" hidden>${ICON.back}</button><h1 id="h1"></h1><div id="corner"></div></header>
<div id="dock"><div id="say"><p></p><button id="more" hidden><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></button></div><div id="key"></div><div id="ask" hidden></div><div id="tb"></div><nav aria-label="Main"><a href="#places">Places</a><a href="#compare">Compare</a><a href="#leaders">Leaders</a></nav></div><aside id="sheet"></aside><div id="pick" role="dialog" aria-label="Choose a place"></div>`,
)
const cv = $('#cv'),
  labels = $('#labels'),
  dock = $('#dock'),
  sheet = $('#sheet'),
  say = $('#say p'),
  ask = $('#ask')
const ALL = [...PLACES, ...LEADERS],
  FID = {}
for (const { id } of ALL) FID[id] = Object.fromEntries(T(id).firms.map((f) => [f.id, f]))
const TRADE = {
    f: ['Food', '#ef6f5c'],
    s: ['Services', '#5fa9e6'],
    h: ['Homes', '#b691e8'],
    c: ['Care', '#66c99c'],
    p: ['Town hall jobs', '#dfb04c'],
  },
  CODE = { Food: 'f', Services: 's', Housing: 'h', Healthcare: 'c', PublicWorks: 'p' }
const TRADES = {
  Food: 'food shop',
  Services: 'services',
  Housing: 'homes to rent',
  Healthcare: 'care',
  PublicWorks: 'town hall jobs',
}
const low = (n) => n.replace('The', 'the').replace('Fixed', 'fixed'),
  rnd = (n) => {
    const x = Math.sin(n * 127.1 + 11.7) * 43758.5453
    return x - Math.floor(x)
  }
const saved = (h, t) => Math.max(0, hv(h, 'c', t)),
  alive = (f, k) => k >= f.from_ && k - f.from_ < f.st.length && f.z[k - f.from_] !== 'x',
  staff = (f, k) => (alive(f, k) ? f.st[k - f.from_] : 0),
  weak = (f, k) => alive(f, k) && f.z[k - f.from_] === 's'
// Mood runs from 0 to 100. The weather uses fixed ends, so a week looks the same whatever comes later. Snow falls when a town's mood is under 40.
const mLo = 10,
  mHi = 80,
  SNOW = 0.37
const mood01 = (id, t) => clamp((avg(id, 'mood', t) - mLo) / (mHi - mLo), 0, 1),
  glad = (id, t) => (T(id).hh.filter((h) => hv(h, 'm', t) >= 50).length / T(id).hh.length) * 100

let G = fit(cv),
  wide = innerWidth >= 900,
  app = null,
  pair = ['halden', 'verity'],
  q = '',
  sel = null,
  hits = [],
  tb = null,
  now = 0
const isOn = () => sheet.classList.contains('on')
// The part of the screen the picture may use right now.
const stage = () => ({
  x0: 0,
  y0: $('header').offsetHeight * (app.under ? 0 : 1),
  x1: isOn() && wide ? G.w - 420 : G.w,
  y1: isOn() && !wide ? G.h - sheet.offsetHeight : dock.offsetTop,
})
const show = (html, kind = '') => {
  if (html != null) {
    sheet.innerHTML = html
    sheet.dataset.k = kind
  }
  sheet.classList.add('on')
  dock.classList.toggle('side', wide)
  const x = $('.shead .x', sheet),
    b = $('.shead .b', sheet)
  if (x) x.onclick = shut
  if (b) b.onclick = stepBack
}
function shut() {
  const was = sel
  sel = null
  upd = null
  trail.length = 0
  if (was && ran) clock.on = true
  ran = false
  app.unselect?.()
  if (route.v === 'leaders' && route.a) {
    if (was) return Lead.draw()
    sheet.classList.remove('on')
    dock.classList.remove('side')
    return go('leaders')
  }
  sheet.classList.remove('on')
  dock.classList.remove('side')
}
const head = (a, b) =>
  `<div class="shead">${trail.length ? `<button class="b" aria-label="Back to the last card">${ICON.back}</button>` : ''}<h2>${a}<small>${b}</small></h2><button class="x" aria-label="Close">${ICON.x}</button></div>`

// Three states of health, the same on every page: 2 well, 1 poorly but able to work, 0 too ill to work.
const hp = (h, k) => (h.J[k] === 254 || h.J[k] === 253 ? 0 : h.he[k] < 50 ? 1 : 2),
  SICK = '#f58fb3',
  HEALTH = ['Too ill to work', 'Poorly', 'Well']
const sickN = (id, t) => {
  const k = stepOf(t)
  let a = 0,
    b = 0
  for (const h of globalThis.folkOf?.(id) || T(id).hh) {
    const v = hp(h, k)
    if (!v) a++
    else if (v === 1) b++
  }
  return [a, b]
}
// people counted on the page: the recorded ones, times how often they are repeated in a bigger town
const crowdOf = (id) => globalThis.folkOf?.(id) || T(id).hh,
  said = (id, n) => Math.round(n * (globalThis.grow?.(id) || 1)).toLocaleString('en-US')
// Share of each trade's sales, averaged over three readings. Rent is left out: every town has one landlord.
for (const { id } of ALL) {
  const F = T(id).firms,
    at = (f, k) => (alive(f, k) && f.rv[k - f.from_]) || 0,
    sum = {}
  for (const f of F) for (let k = 0; k < STEPS; k++) (sum[f.k] ||= Array(STEPS).fill(0))[k] += at(f, k)
  for (const f of F)
    f.sh = Array.from({ length: STEPS }, (_, k) => {
      let a = 0,
        b = 0
      for (let i = Math.max(0, k - 1); i <= Math.min(STEPS - 1, k + 1); i++) {
        a += at(f, i)
        b += sum[f.k][i]
      }
      return alive(f, k) && b ? a / b : 0
    })
}
const sells = (f) => f.k === 'Food' || f.k === 'Services',
  share = (f, k) => (sells(f) ? f.sh[k] : 0),
  spent = (f) => (f.k === 'Food' ? 'on food' : 'on services')
const giant = (id, k) =>
    T(id)
      .firms.filter((f) => sells(f) && !f.b && alive(f, k))
      .sort((a, b) => b.sh[k] - a.sh[k])[0] || null,
  GIANT = 0.3
const warm = (id, t) => mood01(id, t),
  TEMP = ['#4f79ad', '#8a8fa8', '#f0a44e']
const lensSay = (id, t) => {
  const k = stepOf(t)
  if (q === 'health') {
    const [a, b] = sickN(id, t)
    return `<b>${said(id, a + b)}</b>of ${said(id, crowdOf(id).length)} in poor health, ${said(id, a)} too ill to work`
  }
  if (q === 'biz') {
    const g = giant(id, k)
    return !g
      ? 'No shops yet'
      : g.sh[k] >= GIANT
        ? `<b>$${Math.round(g.sh[k] * 100)}</b>of every $100 ${spent(g)} goes to ${g.n}`
        : `<b>$${Math.round(g.sh[k] * 100)}</b>of every $100 ${spent(g)} is the most any shop gets`
  }
  if (q === 'mood')
    return `<b>${Math.round(avg(id, 'mood', t))}</b>of 100 mood. ${((n) => `${said(id, n)} ${said(id, n) === '1' ? 'person feels' : 'people feel'} low`)(crowdOf(id).filter((h) => h.m[k] < 40).length)}`
  return ''
}
// What is most worth saying about a town right now: a giant, then a health crisis, then whatever the page says.
const headline = (id, t, alt) => {
  const k = stepOf(t),
    g = giant(id, k),
    [a, b] = sickN(id, t)
  return g && g.sh[k] >= GIANT
    ? `<b>$${Math.round(g.sh[k] * 100)}</b>of every $100 ${spent(g)} goes to ${g.n}`
    : a + b >= crowdOf(id).length * 0.35
      ? `<b>${said(id, a + b)}</b>of ${said(id, crowdOf(id).length)} in poor health`
      : alt
}
const LENS = [
  ['all', 'All'],
  ['health', 'Health'],
  ['biz', 'Business'],
  ['mood', 'Mood'],
]

// A small person. Well: upright. Poorly: bent forward and pale. Too ill: lying down under a pink blanket.
const COATS = { w: '#ffe2b8', l: '#b9d2ff', o: '#f0b3ca', x: '#f0b3ca' },
  SKIN = ['#f3c9a4', '#d9a27a', '#a86f4c', '#7b4d36']
function mini(c, x, y, z, h, k, step, col) {
  const v = hp(h, k),
    coat = col || (h.s[k] === 'w' ? TRADE[h.sec[k]]?.[1] : null) || COATS[h.s[k]],
    skin = SKIN[h.id % 4]
  c.save()
  c.translate(x, y)
  if (!v) {
    rr(c, -z * 0.55, -z * 0.24, z * 1.1, z * 0.16, z * 0.04, '#e9e3d6')
    rr(c, -z * 0.55, -z * 0.42, z * 0.1, z * 0.42, z * 0.03, '#cbb79a')
    rr(c, z * 0.47, -z * 0.3, z * 0.08, z * 0.3, z * 0.03, '#cbb79a')
    disc(c, -z * 0.33, -z * 0.36, z * 0.13, skin)
    rr(c, -z * 0.22, -z * 0.42, z * 0.7, z * 0.22, z * 0.08, SICK)
    c.restore()
    return
  }
  const b = RM ? 0 : Math.abs(Math.sin(step)) * z * 0.06,
    a = v === 1 ? 0.3 : 0
  c.fillStyle = 'rgba(8,10,16,.55)'
  const sw = RM ? 0 : Math.sin(step) * z * 0.1
  c.fillRect(-z * 0.12 + sw * 0.5, -z * 0.2, z * 0.09, z * 0.2)
  c.fillRect(z * 0.03 - sw * 0.5, -z * 0.2, z * 0.09, z * 0.2)
  c.translate(0, -z * 0.15 - b)
  c.rotate(a)
  rr(c, -z * 0.17, -z * 0.5, z * 0.34, z * 0.52, z * 0.13, v === 1 ? mixh(coat, SICK, 0.45) : coat)
  disc(c, z * 0.01, -z * 0.64, z * 0.155, skin)
  c.fillStyle = HAIR[(h.id * 7) % 5]
  c.beginPath()
  c.arc(z * 0.01, -z * 0.665, z * 0.16, Math.PI, 0)
  c.fill()
  c.restore()
}
const HAIR = ['#2d2323', '#5a3a28', '#8c5a34', '#1f1c22', '#b9b2ac'],
  _mx = {},
  mixh = (a, b, u) =>
    (_mx[a + b + u] ||=
      '#' +
      mix(a, b, u)
        .match(/\d+/g)
        .map((n) => (+n).toString(16).padStart(2, '0'))
        .join(''))

const moodWord = (v) => (v >= 60 ? 'High' : v >= 40 ? 'Fair' : v >= 12 ? 'Low' : 'Very low'),
  coinWord = (v) => money(v)
let upd = null // refreshes the open card without rebuilding it, so a drag on the strip never breaks
const story = (h, id, t) => {
  const k = stepOf(t),
    R_ = life(h),
    i = R_.findIndex((r) => k >= r.a && k < r.b),
    r = R_[i],
    yr = (a) => {
      const q_ = yearWeek(Math.max(0, a * 4 - 1))
      return `year ${q_.y}`
    },
    nm = (j) => FID[id][j]?.n,
    n = k - r.a,
    len = n < 1 ? 'since this month' : n < 13 ? `for ${n} month${n === 1 ? '' : 's'}` : `since ${yr(r.a)}`
  let last = null
  for (let z = r.a - 1; z >= 0; z--)
    if (h.s[z] === 'w' && nm(h.j[z])) {
      last = [nm(h.j[z]), z]
      break
    }
  if (r.s === 'w') {
    let a = k
    while (a > 0 && h.j[a - 1] === h.j[k] && h.s[a - 1] === 'w') a--
    const jobs = new Set()
    for (let z = 0; z <= k; z++) if (h.s[z] === 'w') jobs.add(h.j[z])
    const m = k - a
    return `Here ${a === 0 ? 'from the start' : m < 1 ? 'since this month' : m < 13 ? `for ${m} month${m === 1 ? '' : 's'}` : `since ${yr(a)}`}.`
  }
  return `${r.s === 'l' ? 'No job' : 'Ill'} ${r.a === 0 ? 'from the start' : len}.${last ? ` Last job: ${last[0]}.` : ''}`
}
// Cards remember where you came from: back steps to the previous one with its own view, close goes all the way out.
const trail = []
let ran = false
const card = () => sel && Cards.open(sel)
function dig(z) {
  if (sel) trail.push({ sel, ...(app.was?.() || {}) })
  else {
    trail.length = 0
    ran = clock.on
    clock.on = false
  }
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
}

// A decision as people read it: the rule, what it was, what it is now. Two changes make two rows.
const Decide = {
  rows: (d, id, t) =>
    d.kept
      ? '<p class="act">No rule changed</p>'
      : `<div class="chg">${d.list.map((c) => `<div><p class="act"><span>${c.noun}</span>${c.to ? ` <em>${c.from ? `${c.from} <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="to"><path d="M4 12h15M13 6l6 6-6 6"/></svg> ` : ''}<b>${c.to}</b></em>` : ''}</p>${Decide.does(c, id, t) ? `<p class="does">${Decide.does(c, id, t)}</p>` : ''}${c.flip ? '' : `<div class="lev"><div class="bar"><i data-to="${c.b * 100}" style="width:${c.a * 100}%"></i><u style="left:${c.a * 100}%"></u></div></div>`}</div>`).join('')}</div>`,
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
    requestAnimationFrame(() =>
      requestAnimationFrame(() => $$('.lev i', host).forEach((i) => (i.style.width = i.dataset.to + '%'))),
    )
  },
}

// The AI leader: a small robot with a mayor's chain, and its words in a bubble that fills in as it writes. Nobody should mistake them for ours.
const HEARD = ['The AI leader, in short', 'The AI leader wrote'],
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
      T(id).ai
        ? `<button class="says" aria-expanded="false"><canvas class="bot" aria-hidden="true"></canvas><span class="bub"><b><i>${HEARD[0]}</i> <u>Read all</u></b><span class="why">${d.brief}</span></span></button>${d.odd ? `<p class="odd">${d.odd}</p>` : ''}`
        : `<p class="why">${d.why}</p>`,
    note: (id) =>
      T(id).ai
        ? 'The leader is Claude Haiku, an AI. It picks the rules and writes the reasons.'
        : 'Sample leader and reason. Simulated town.',
    // the words appear as if it were writing them; the bubble has its full size from the start, so nothing below it moves
    write(host, d) {
      const box = $('.says', host)
      if (!box) return
      const p = $('.why', box),
        all = box.getAttribute('aria-expanded') === 'true',
        s = all ? d.why : d.brief,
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
        if (u < 1) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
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
          : `<p class="act">Changes nothing for five years</p><p class="plain">Same people, same shops, same start. The other three are measured against it.</p>`,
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

function drawAsk() {
  const Q = app.asks?.[route.v === 'leaders' && route.a ? 'leader' : route.v]
  ask.hidden = !Q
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
function relabel() {
  labels.innerHTML = ''
  for (const l of app.labels(stage()) || []) {
    const n = el(l.go ? 'button' : 'div', l.cls || '', l.html)
    n.style.cssText = `left:${l.x}px;top:${l.y}px;width:${l.w}px;${l.h ? `height:${l.h}px;` : ''}${l.css || ''}`
    if (l.go) n.onclick = l.go
    if (l.hit) n.dataset.hit = l.hit
    if (l.aria) n.setAttribute('aria-label', l.aria)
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
function words(force) {
  const key = Math.floor(clock.t) + '|' + (app.beat?.() ?? '')
  if (!force && key === _w) return
  _w = key
  const t = clock.t
  $$('[data-n]', labels).forEach((n) => {
    const [k, id] = n.dataset.n.split(':')
    n.textContent = app.num(k, id, t)
  })
  const s = one(app.say(t))
  $('#say').style.display = s ? '' : 'none'
  if (s && say.innerHTML !== s) say.innerHTML = s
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
    say.onclick = mo[1]
  } else say.onclick = null
}
const swap = (i) => ({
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
  settle(labels)
  if (v === 'compare' && route.a)
    pair = [route.a, route.b && route.b !== route.a ? route.b : PLACES.find((p) => p.id !== route.a).id]
  if (v === 'leaders' && route.a && !P(route.a)) return go('leaders')
  sel = null
  upd = null
  trail.length = 0
  ran = false
  sheet.classList.remove('on')
  dock.classList.remove('side')
  navNow()
  clock.speed = v === 'place' ? 3 : v === 'leaders' && route.a ? 5 : 3
  $('#back').hidden = !(v === 'place' || (v === 'leaders' && route.a))
  const h = app.title(v, route.a)
  $('#h1').innerHTML = h ? `${h[0]}${h[1] ? `<small>${h[1]}</small>` : ''}` : ''
  $('header').style.visibility = h ? '' : 'hidden'
  document.body.dataset.v = v + (route.a && v === 'leaders' ? '1' : '')
  drawAsk()
  if (v === 'leaders' && route.a) Lead.open()
  app.view?.()
  app.corner && ($('#corner').innerHTML = app.corner(clock.t) || '')
  relabel()
  tb.marks(
    (v === 'leaders' || v === 'place') && route.a ? decisionsOf(route.a).map((d) => ({ t: d.t, c: 'var(--ink)' })) : [],
  )
}

let grab = null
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
    dig(z)
  }
  cv.addEventListener('pointerup', up)
  cv.addEventListener('pointercancel', up)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    if ($('#pick').classList.contains('on')) $('#pick').classList.remove('on')
    else if (trail.length) stepBack()
    else if (isOn()) shut()
    else if (!$('#back').hidden) $('#back').click()
  })
}
function start(a) {
  app = a
  tb = timebar($('#tb'))
  $('#back').onclick = () => go(route.v === 'leaders' ? 'leaders' : 'places')
  clock.t = clock.live
  pointers()
  onRoute(view)
  if (!RM && route.v === 'places') clock.on = true
  addEventListener('resize', () => {
    G = fit(cv)
    wide = innerWidth >= 900
    app.resize?.()
    view()
  })
  document.fonts?.ready.then(() => relabel())
  let sk = '',
    cw = -1,
    cw_ = null,
    tone_ = null
  loop((dt, n) => {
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
      const rs = document.documentElement.style
      for (const [n, v] of Object.entries(app.tones || {}))
        lead ? rs.setProperty(n, ramp(v, tn / 14)) : rs.removeProperty(n)
    }
  })
  window.__eco = {
    clock,
    go,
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
}
// Small shared drawing helpers.
const rr = (c, x, y, w, h, r, col) => {
  c.beginPath()
  c.roundRect(x, y, w, h, r.map ? r : Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2))
  if (col) {
    c.fillStyle = col
    c.fill()
  }
}
const disc = (c, x, y, r, col) => {
  c.beginPath()
  c.arc(x, y, Math.max(0, r), 0, 7)
  if (col) {
    c.fillStyle = col
    c.fill()
  }
}
const near = (a, b, dt, k = 6) => (RM ? b : a + (b - a) * (1 - Math.exp(-dt * k)))
