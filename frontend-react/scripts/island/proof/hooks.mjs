// Everything the proof knows about the page: what its buttons are called and where its insides are.
// When the app changes a name, this is the only file to correct.

// ---- what a person presses. A text is a CSS selector; a list is [role, name].
export const PRESS = {
  // Places, and the screen that starts a town
  startTown: '#begin',
  startDialog: '.start-town[role=dialog]',
  secondTown: '.st-add',
  choosePeople: ['button', /^people$/i],
  people: (n) => ['button', new RegExp(`^\\s*${n.toLocaleString('en-US')}\\b`)],
  chooseYears: ['button', /^years$/i],
  years: (n) => ['button', new RegExp(`^\\s*${n} years?\\b`, 'i')],
  begin: '.st-dock > .st-go',
  // the strip that tells how the run is doing, and the start screen when there is trouble
  yesStartAnother: '.play-status .act:not(.minor)',
  addYear: ['button', /add a year/i],
  message: '.play-status[data-open] .band', // what is said about the run, when it is said
  tryAgain: ['button', /^(try again|start over)$/i],
  // a town
  play: '#play',
  live: '#live',
  underName: '#h1 small',
  track: '.trk',
  panel: '#sheet',
  close: '#sheet .shead .x',
  panelPlay: '#sheet .pl',
  hallMoney: '#sheet .tabs [data-v=money]',
  place: (name) => `#labels button:has-text("${name}")`,
  nav: (view) => `nav a[href="#${view}"]`,
}

// One rule to change once the town hall is open. Each step is pressed, or gets a key when there is one.
export const RULE = {
  steps: [
    ['the rules', '#sheet .tabs [data-v=leader]'],
    ['the group', '#sheet .ru-tabs [role=tab]:has-text("Limits")'],
    ['the highest minimum wage', '#sheet [data-rule=minimum_wage_policy] input', 'End'],
  ],
  apply: '#sheet .ru-start',
  lever: 'minimum_wage_policy',
  value: 'high',
  back: 'Home', // the key for the other end
}

// ---- what the page says
export const SAYS = {
  changed: /the usual rules, changed since/i, // under the town's name
  lost: /lost the connection|connection was lost/i,
  full: /server is full/i,
}

export const RECORDED = { id: 'halden', name: 'Halden', other: 'verity' }

export const address = (url, hash = 'places') => {
  const at = new URL(url)
  if (!at.pathname.endsWith('.html')) at.searchParams.set('view', 'island')
  if (at.searchParams.has('view')) at.searchParams.set('check', '')
  at.hash = hash
  return at.href
}

// ---- the insides. Runs in the page and leaves `window.__proof`. Returns what it could not find.
export function install() {
  if (window.__proof) return []
  const app = window.__island
  const boxes = app ? [app, ...Object.values(app).filter((v) => v && typeof v === 'object')] : []
  const look = (...names) => {
    for (const name of names) for (const box of boxes) if (box[name] != null) return box[name]
  }
  const eco = window.__eco ?? look('__eco')
  const town = look('T') ?? look('towns')?.get
  const isle = window.__i ?? look('__i')
  const islands = () => isle?.isl ?? look('isl')
  const find = (x, y) => (isle?.find ?? look('find'))(x, y)
  const missing = Object.entries({ clock: eco?.clock, town, islands: islands(), find: isle?.find ?? look('find') })
    .filter(([, v]) => v == null).map(([name]) => name)
  if (missing.length) return missing

  const clock = eco.clock
  const lerp = (a, b, u) => a + (b - a) * u
  const last = (id) => town(id).k ?? 65 // the newest reading; the arrays are longer than that while a town runs
  const reading = (id, t) => (t < 3 ? 0 : Math.min(last(id), Math.floor((t + 1) / 4)))
  const money = (v) => (v < 0 ? '-' : '') + '$' + (Math.abs(v) >= 1e6 ? (Math.abs(v) / 1e6).toFixed(1) + 'm'
    : Math.abs(v) >= 1e4 ? Math.round(Math.abs(v) / 1e3) + 'k' : Math.round(Math.abs(v)).toLocaleString('en-US'))
  const isOpen = (f, k) => k >= f.from_ && k - f.from_ < f.st.length && f.z[k - f.from_] !== 'x'
  const text = (sel) => (document.querySelector(sel)?.innerText ?? '').replace(/\s+/g, ' ').trim()
  const drawn = (p) => p.size >= 0.5 && p.st !== 'fade' && p.st !== 'in' && p.st !== 'home' && p.st !== 'new'
  // a number for a list of numbers, to see whether anything in it changed
  const mark = (h, v) => Math.imul(h ^ Math.round(v * 1000), 16777619) >>> 0

  const session = look('session')
  const proof = {
    clock,
    // The next town is started with this many people, whatever size was pressed: 500 each is not on the start screen.
    people(n) {
      const start = session.start
      session.start = (plan) => {
        session.start = start
        return start({ ...plan, households: n })
      }
    },
    here: () => location.hash.slice(1).split('-')[0],
    state(id) {
      const Z = town(id), t = clock.t, k = reading(id, t)
      return {
        t, week: Math.floor(t), has: Z.live ?? clock.live, seen: clock.live, on: clock.on, done: !!Z.done, horizon: Z.horizon ?? 260,
        n: Z.hh.length, open: Z.firms.filter((f) => isOpen(f, k)).length, k, pol: Z.pol,
        mine: (Z.ai ?? []).filter((d) => d.mine).length, rules: Z.pt?.length ?? 0,
        ruleWeek: (Z.pt?.at(-1)?.[0] ?? 1) - 1, name: Z.name,
      }
    },
    // The insides are allowed to be hurried, so that two years do not take two minutes.
    // A live town moves two weeks a second, whatever the server could do. So its clock gets more steps in each frame.
    hurry(times) {
      const mine = (proof.hurrying = {})
      const frame = () => {
        if (proof.hurrying !== mine) return
        for (let i = 1; i < times; i++) if (clock.on) clock.step(1 / 60)
        requestAnimationFrame(frame)
      }
      if (times > 1) requestAnimationFrame(frame)
    },
    goTo(t) { clock.set(t, true) },

    // everything that is known up to reading k, as one number
    history(id, k) {
      const Z = town(id)
      let h = 2166136261
      for (const key of Object.keys(Z.w)) for (let t = 0; t <= Math.max(0, k * 4 - 1); t++) h = mark(h, Z.w[key][t] ?? 0)
      for (const f of Z.firms) if (f.from_ <= k) for (let i = 0; i <= k - f.from_ && i < f.st.length; i++) h = mark(mark(h, f.st[i]), f.rv[i])
      for (const p of Z.hh) for (let i = 0; i <= k; i++) h = mark(mark(h, p.J[i]), p.c[i])
      return h
    },
    land: (id) => Object.fromEntries(islands()[id].shops.filter((s) => s.area > 0).map((s) => [s.f.id, +s.area.toFixed(2)])),
    // After a long way along the slider the land glides to its week. How many weeks it still has to go.
    landBehind(id) {
      const { lt } = islands()[id]
      return lt == null ? 0 : Math.abs(lt - clock.t)
    },
    // How much two pictures of the land differ: the biggest change of one shop, as a share of all land.
    landApart(was, now) {
      const all = Object.values(was).reduce((a, v) => a + v, 0) || 1
      return Math.max(0, ...Object.keys({ ...was, ...now }).map((f) => Math.abs((now[f] || 0) - (was[f] || 0)))) / all
    },
    // shops that opened and closed between two readings
    turnover(id, a, b) {
      const F = town(id).firms
      return {
        opened: F.filter((f) => f.from_ > a && f.from_ <= b).length,
        closed: F.filter((f) => f.from_ <= b && !isOpen(f, b)).length, // also one that opened after a
      }
    },
    jobs: (id, k) => Array.from(town(id).hh, (p) => p.J[k]),

    // Follows every person and every shop from one frame to the next.
    watch(id) {
      const was = new Map(), land = new Map(), keys = new Map(), W = { stop: false }
      const S = { frames: 0, slow: 0, gaps: [], steps: 0, rate: 0, bins: new Uint32Array(4000), far: [], areas: [], fastest: 0, hops: [], from: clock.t, moved: 0 }
      const top = (list, v, more) => {
        if (list.length < 8 || v > list[7].v) { list.push({ v: +v.toFixed(4), ...more }); list.sort((a, b) => b.v - a.v); list.length = Math.min(8, list.length) }
      }
      let before = performance.now(), lastT = clock.t, crowd = null
      const frame = (now) => {
        if (W.stop) return
        const I = islands()[id], ms = now - before, dt = Math.min(0.05, ms / 1000)
        before = now
        if (I?.folk) {
          if (I.folk !== crowd) { crowd = I.folk; was.clear(); keys.clear() }
          S.frames++
          S.gaps.push(ms)
          for (const p of I.folk) {
            const o = was.get(p.i), ok = drawn(p)
            if (o && o.ok && ok) {
              const d = Math.hypot(p.x - o.x, p.y - o.y)
              S.steps++
              S.rate = Math.max(S.rate, d * Math.min(1, 16.7 / ms))
              S.bins[Math.min(3999, Math.floor(d * 1000))]++
              if (d > 0.05) top(S.far, d, { who: p.i, from: o.st, to: p.st, ride: p.ride, ms: Math.round(ms) })
            }
            if (o) { o.x = p.x; o.y = p.y; o.ok = ok; o.st = p.st } else was.set(p.i, { x: p.x, y: p.y, ok, st: p.st })
            if (!keys.has(p.i)) keys.set(p.i, p.key + '|' + p.tent)
          }
          const all = {}
          for (const s of I.shops) all[s.f.k] = (all[s.f.k] || 0) + s.area
          for (const s of I.shops) {
            const o = land.get(s.f.id)
            if (o && o.area && s.area) {
              // What the readings call for since the last frame is no jump, however fast: a shop can lose half its sales in four weeks.
              const v = Math.abs(s.area - o.area) / (all[s.f.k] || 1), due = Math.abs((s.A || 0) - (o.A || 0))
              S.fastest = Math.max(S.fastest, v)
              top(S.areas, Math.max(0, v - due), { moved: +v.toFixed(4), due: +due.toFixed(4), shop: s.f.n, of: +(s.area / (all[s.f.k] || 1)).toFixed(3), readings: s.share && Array.from(s.share).slice(0, last(id) + 1).slice(-6), newest: last(id), week: +clock.t.toFixed(2), weeks: +(clock.t - lastT).toFixed(3), ms: Math.round(ms) })
              top(S.hops, Math.hypot(s.bx - o.x, s.by - o.y), { shop: s.f.n, placed: I.leap ? 'at once' : 'walked', area: [+o.area.toFixed(2), +s.area.toFixed(2)], fit: s.fit && +s.fit.toFixed(2), week: +clock.t.toFixed(2), weeks: +(clock.t - lastT).toFixed(3), ms: Math.round(ms) })
            }
            land.set(s.f.id, { area: s.area, A: s.A, x: s.bx, y: s.by })
          }
          lastT = clock.t
        }
        requestAnimationFrame(frame)
      }
      const start = proof.land(id)
      requestAnimationFrame(frame)
      proof.unwatch = () => {
        W.stop = true
        const I = islands()[id], end = proof.land(id), g = S.gaps.slice(1).sort((a, b) => a - b)
        const at = (q) => { let left = S.steps * q; for (let i = 0; i < 4000; i++) { left -= S.bins[i]; if (left <= 0) return i / 1000 } return 4 }
        return {
          frames: S.frames, middle: g[g.length >> 1], slowest: g[g.length - 1], long: g.filter((v) => v > 100).length,
          people: was.size, steps: S.steps, rate: S.rate, usual: at(0.999), far: S.far, areas: S.areas, fastest: S.fastest, hops: S.hops,
          places: I.folk.filter((p) => keys.get(p.i) !== p.key + '|' + p.tent).length,
          landChanged: Object.keys({ ...start, ...end }).filter((f) => Math.abs((end[f] || 0) - (start[f] || 0)) > 0.05 * (start[f] || 1)).length,
          shops: Object.keys(end).length, body: I.p,
        }
      }
    },

    // A point on the screen that would open this kind of thing, as near to the middle of the picture as possible.
    spot(kind) {
      const b = document.querySelector('#cv').getBoundingClientRect(), foot = document.querySelector('#dock').getBoundingClientRect().top
      const spots = []
      for (let y = 90; y < foot - 10; y += 9) for (let x = 12; x < b.width - 12; x += 9) {
        if (document.elementFromPoint(x, y)?.id !== 'cv') continue
        const z = find(x, y)
        if (z?.kind === kind && (kind !== 'shop' || z.f.k !== 'PublicWorks')) spots.push([x, y, Math.hypot(x - b.width / 2, y - (90 + foot) / 2)])
      }
      spots.sort((p, q) => p[2] - q[2])
      return spots.length ? { x: spots[0][0], y: spots[0][1], n: spots.length } : null
    },
    // whether a finger in the middle of this would reach it
    onTop(sel) {
      const e = document.querySelector(sel), b = e?.getBoundingClientRect()
      return !!b && b.width > 0 && e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
    },
    isUp: () => { const p = document.querySelector('#sheet'); return p.classList.contains('on') && !!eco.sel },

    // What the open panel should say this very week, and what it does say.
    panel() {
      const z = eco.sel
      if (!z) return { kind: 'nothing', wrong: ['no panel is open'], says: '' }
      const { id } = z, Z = town(id), t = clock.t, k = reading(id, t), says = text('#sheet'), wrong = []
      const need = (what, words) => { if (!says.includes(words)) wrong.push(`${what} should say "${words}"`) }
      let kind = 'other', value = null
      if (z.h) {
        kind = 'person'
        const f = Math.min((t + 1) / 4, last(id)), i = Math.floor(f), c = z.h.c
        value = money(Math.max(0, lerp(c[i], c[Math.min(i + 1, last(id))], f - i)))
        need('the name', z.h.name)
        const got = text('#sheet .who b'), ends = [c[i], c[Math.min(i + 1, last(id))]].map(money)
        if (!/Left town/.test(says) && got !== value && !ends.includes(got)) wrong.push(`savings say "${got}", the town says "${value}"`)
        const boss = Z.firms[z.h.J[k]]
        if (boss && !/too ill/i.test(says)) need('the job', boss.n)
      } else if (z.f) {
        kind = 'shop'
        need('the name', z.f.n)
        if (!isOpen(z.f, k)) need('the state', k < z.f.from_ ? 'Opens' : 'Closed')
        else {
          value = money(z.f.rv[k - z.f.from_])
          if (z.f.k === 'Food' || z.f.k === 'Services') need('sales', `Sold ${value} last week`)
          const staff = Array.from(Z.hh).filter((p) => Z.firms[p.J[k]] === z.f).length
          if (staff && !/Tap anyone/.test(says)) wrong.push('the staff are missing')
          if (staff && /staff\. Tap/.test(says)) need('staff', `${staff.toLocaleString('en-US')} staff`)
        }
      } else if (z.home != null) {
        kind = 'home'
        const I = islands()[id]
        value = String(I.folk.filter((p) => p.home === z.home && !p.h.noHome(k) && !(p.h.s[k] === 'x')).length)
        const got = text('#sheet .cut b')
        if (got !== value) wrong.push(`it says ${got} households, the town says ${value}`)
      } else if (z.hall) {
        kind = 'hall'
        const H = Z.w.hall, i = Math.floor(t)
        value = money(lerp(H[i], H[Math.min(i + 1, Z.live ?? H.length - 1)] ?? H[i], t - i))
        if (document.querySelector('#sheet [data-v=money]')?.getAttribute('aria-selected') !== 'false') need('the money', value)
      }
      return { kind, value, wrong, says: says.slice(0, 120), week: Math.floor(t), id }
    },
  }
  window.__proof = proof
  return []
}

// Runs before the page's own code: counts the 3D drawings the page asks for and the ones still alive.
export function countDrawings() {
  const seen = new WeakSet(), made = []
  const get = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const c = get.call(this, kind, ...rest)
    if (c && /webgl/.test(kind) && !seen.has(c)) { seen.add(c); made.push(new WeakRef(c)) }
    return c
  }
  // one that was thrown away or given back no longer counts as alive
  window.__drawings = () => ({ made: made.length, alive: made.filter((r) => { const c = r.deref(); return c && !c.isContextLost() }).length })
}
