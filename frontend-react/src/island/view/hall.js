// The town hall. One building that answers five questions: its money, its leader, who holds the savings, who is losing their home, and what happened this week.
// Each question has its own picture in the card and its own place on the island: the strongroom, the notice board, the gold over the roofs, the red notices on the doors, the whole island.
import './panels.css'
import './decisions.css'
import { hiringOf, staffAt, transfersIn } from './hiring.js'
import { came, headcount, oneOff, outcomes } from './outcomes.js'
import {
  $,
  $$,
  FIRST,
  ICON,
  RM,
  clamp,
  clock,
  decisionsOf,
  el,
  esc,
  fit,
  folkOf,
  grow,
  lerp,
  money,
  rulesOf,
  stepF,
  stepOf,
  when,
  wk,
} from './core.js'
import {
  Bot,
  Decide,
  SICK,
  alive,
  app,
  dig,
  disc,
  head,
  hp,
  mixh,
  near,
  now,
  openStaff,
  page,
  rnd,
  rr,
  sel,
  sells,
  sheet,
  show,
  upd,
  wide,
} from './kit.js'
import { FID, T } from './towns.js'
import {
  hasLeader,
  hasNoHome,
  howMany,
  isGone,
  isYours,
  placeOf,
  savingsParts,
  series,
  version,
} from './readings.js'
import { onClose } from './lease.js'
import { Folk } from './folk.js'
import { Geo } from '../land/geo.js'
import { Graph } from './graph.js'
import { Record } from './record.js'
import { newsLoss, staffChange } from './staffing.js'
import { three } from './three.js'
import './hall.css'

export let Hall = null
export const bootHall = (panelOnly = false) => (Hall = build(panelOnly))

// Puts the controls for the rules inside the town hall of a town the player runs.
// mountRules(host, town) fills `host`, an empty element as wide as the card, and returns how to take it out again.
// Returning nothing means the rules cannot be changed now: the card then lists the rules in force.
let mountRules = null
export const provideRules = (fn) => (mountRules = fn)
const build = (panelOnly) => {
  const INK = '#fdf8ea',
    SOFT = '#cfe3df',
    DARK = '#0f3743',
    GOLD = '#f7cf6b',
    RED = '#ff7d66',
    GREEN_ = '#7fe39a'
  const TABS = [
    ['money', 'Money'],
    ['leader', 'Leader'],
    ['savings', 'Savings'],
    ['rent', 'Rent'],
    ['news', 'News'],
  ]
  let tab = 'money',
    pick = null,
    seen = 0,
    list = true,
    keep = false, // Leader shows the whole list, or one decision out of it
    road = false, // in a town you run: the list of what you changed instead of the controls
    takeOut = null // how to take the controls out of the card
  const N = (id) => T(id).hh.length,
    num = (v) => Math.round(v).toLocaleString('en-US'),
    wkOf = (id, t) => clamp(Math.floor(t), 0, Math.max(0, T(id).live)),
    put_ = (n, s) => {
      if (n.said !== s) n.innerHTML = n.said = s
    }
  const mean = (id, key, t, n = 4) => {
      const a = T(id).g[key],
        e = wkOf(id, t)
      let s = 0,
        c = 0
      for (let i = Math.max(0, e - n + 1); i <= e; i++) {
        s += a[i]
        c++
      }
      return s / c
    },
    sum = (id, key, t, n = 4) => {
      const a = T(id).g[key],
        e = wkOf(id, t)
      let s = 0
      for (let i = Math.max(0, e - n + 1); i <= e; i++) s += a[i]
      return s
    }
  const dollars = (v) => (v >= 99950 ? money(v) : '$' + num(v >= 1000 ? Math.round(v / 10) * 10 : v))
  // what came in and went out each week, over the last eight weeks: what it took in, less the change in what it holds, is what it spent
  function budget(id, t) {
    const e = wkOf(id, t),
      a = Math.max(0, e - 8),
      H = T(id).w.hall,
      w = Math.max(1, e - a),
      inn = mean(id, 'inc', t, w),
      help = mean(id, 'sup', t, w),
      // What it held before week 1 is not known, so neither is what went out that week, apart from the help it paid.
      unknown = e === 0,
      // what the hall moved to its own crew was moved once, so it is no weekly cost
      moved = transfersIn(T(id), a + 1, e),
      out = unknown ? help : Math.max(help, inn - (H[e] - H[a] + moved.reduce((s, z) => s + z.amount, 0)) / w),
      m = grow(id)
    return {
      have: wk(id, 'hall', t) * m,
      in: inn * m,
      help: help * m,
      other: (out - help) * m,
      out: out * m,
      moved,
      gap: (inn - out) * m,
      debt: T(id).g.debt[e] * m,
      unknown,
      early: e - a < 4, // too few weeks to say how long the money lasts
    }
  }
  const lasts = (b) => {
    const y = b.have / -b.gap / 52,
      m = Math.max(1, Math.round(y * 12))
    return y < 1
      ? `${m} month${m === 1 ? '' : 's'}`
      : y < 1.25
        ? '1 year'
        : y < 1.75
          ? '1½ years'
          : `${Math.round(y)} years`
  }
  // ---- small drawings
  const coin = (c, x, y, r, col = '#f3c04f', part = 1) => {
    c.save()
    if (part < 1) {
      c.beginPath()
      c.rect(x - r, y - r, r * 2 * part, r * 2)
      c.clip()
    }
    disc(c, x, y, r, mixh(col, '#5a3a08', 0.35))
    disc(c, x, y - r * 0.1, r * 0.9, col)
    c.lineWidth = Math.max(1, r * 0.15)
    c.strokeStyle = mixh(col, '#5a3a08', 0.28)
    c.beginPath()
    c.arc(x, y - r * 0.1, r * 0.55, 0, 7)
    c.stroke()
    c.restore()
  }
  const house = (c, x, y, z, wall = '#f0dfc2', roof = '#b9583d', lit = true) => {
    rr(c, x - z * 0.42, y - z * 0.55, z * 0.84, z * 0.55, 1.5, wall)
    c.beginPath()
    c.moveTo(x - z * 0.54, y - z * 0.53)
    c.lineTo(x, y - z)
    c.lineTo(x + z * 0.54, y - z * 0.53)
    c.closePath()
    c.fillStyle = roof
    c.fill()
    rr(c, x - z * 0.3, y - z * 0.4, z * 0.2, z * 0.2, 1, lit ? '#ffc861' : '#5b5560')
    rr(c, x + z * 0.04, y - z * 0.38, z * 0.24, z * 0.38, 1, '#5a4132')
  }
  const paper = (c, x, y, w, h, col = '#ff5a43') => {
    rr(c, x - w / 2, y - h / 2, w, h, 1.5, col)
    c.fillStyle = 'rgba(255,255,255,.85)'
    c.fillRect(x - w * 0.3, y - h * 0.22, w * 0.6, Math.max(1, h * 0.1))
    c.fillRect(x - w * 0.3, y + h * 0.06, w * 0.42, Math.max(1, h * 0.1))
  }
  const tent = (c, x, y, z) => {
    c.beginPath()
    c.moveTo(x - z * 0.62, y)
    c.lineTo(x, y - z * 0.82)
    c.lineTo(x + z * 0.62, y)
    c.closePath()
    c.fillStyle = '#e08a45'
    c.fill()
    c.beginPath()
    c.moveTo(x - z * 0.17, y)
    c.lineTo(x, y - z * 0.62)
    c.lineTo(x + z * 0.17, y)
    c.closePath()
    c.fillStyle = '#4a2c22'
    c.fill()
  }
  const words = (c, s, x, y, col = INK, font = '600 15px "Figtree Variable"', al = 'left') => {
    c.font = font
    c.textAlign = al
    c.textBaseline = 'alphabetic'
    c.fillStyle = col
    c.fillText(s, x, y)
  }
  const clear_ = (g) => g.c.clearRect(0, 0, g.w, g.h)

  // ---- the card
  const title = (id) =>
      hasLeader(id) ? 'Run by an AI leader' : isYours(id) ? 'You set the rules' : 'Rules never change',
    nameOf = (k, n, id) => (k === 'leader' && isYours(id) ? 'Rules' : n)
  function open() {
    const { id, from } = sel
    delete sel.from
    if (from) {
      // back from a person or the crew: the decision they were opened from
      tab = 'leader'
      pick = from.pick
      list = from.list
      road = from.road
    } else if (!keep) {
      pick = null
      list = true
      road = false
    }
    keep = false
    show(
      head('Town hall', title(id)) +
        `<div class="tabs five" role="tablist">${TABS.map(([k, n]) => `<button role="tab" data-v="${k}" aria-selected="${k === tab}">${nameOf(k, n, id)}</button>`).join('')}</div><div id="ask5"></div>`,
      'hall',
    )
    $$('.tabs button', sheet).forEach((b) => (b.onclick = () => to(b.dataset.v)))
    fill()
  }
  // what: nothing for the list of rules, 'now' for the notice on the board, or one decision
  function to(k, what) {
    const l = what === undefined,
      turn = tab === k && sel?.hall
    if (tab === k && (k !== 'leader' || (l && list))) {
      // the tab of the rules leads back to the controls
      if (road && sel?.hall && isYours(sel.id)) {
        road = false
        again(-26)
      }
      return
    }
    if (tab !== k) road = false
    tab = k
    list = l
    pick = what?.i ?? null
    keep = !sel?.hall
    app.refocus?.()
    app.repin?.()
    if (!sel?.hall) return
    $$('.tabs button', sheet).forEach((z) => z.setAttribute('aria-selected', z.dataset.v === tab))
    again(turn ? (l ? -26 : 26) : 0)
  }
  // fills the card anew, sliding in from the side it is on
  function again(from) {
    sheet.scrollTop = 0
    fill()
    app.refocus?.()
    if (from && !RM)
      $('#ask5').animate(
        [
          { opacity: 0, translate: `${from}px 0` },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: 240, easing: 'cubic-bezier(.23,1,.32,1)' },
      )
  }
  const known = (id) => decisionsOf(id).filter((d) => d.t <= clock.live),
    listing = (id) => tab === 'leader' && list && !!id && (road || !isYours(id)) && known(id).length > 0
  const clearOut = () => {
    const fn = takeOut
    takeOut = null
    fn?.()
  }
  onClose(clearOut)
  // another card took the place of this one
  const left = new MutationObserver(() => takeOut && !$('#ask5 .levers') && clearOut())
  left.observe(sheet, { childList: true })
  onClose(() => left.disconnect())
  function fill() {
    const { id } = sel
    // the notice board of a town you run opens where its rules are changed
    if (tab === 'leader' && !list && pick == null && isYours(id)) {
      list = true
      road = false
    }
    clearOut()
    $('.flip', sheet)?.remove()
    $('#ask5').said = null
    const on = listing(id),
      small = $('.shead small', sheet)
    sheet.toggleAttribute('data-list', on)
    const draw = CARD[tab](id, $('#ask5'))
    page.upd = () => {
      put_(small, title(id))
      // the first decision of a town that had none
      listing(id) === on ? draw() : fill()
    }
    upd()
  }
  const PLAY = `<button class="pl" aria-label="Play their years"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d=""/></svg></button>`,
    high = () => (wide ? 190 : innerHeight < 740 ? 100 : 122),
    plot = (name, more = 0) =>
      `<h4>${name}</h4><canvas class="his" style="height:${high() + (innerHeight < 800 ? 0 : more)}px"></canvas>`,
    lead = (s) => `<p class="lead"><span>${s}</span>${PLAY}</p>`
  const ROAD =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M4 6h.01M4 12h.01M4 18h.01M9 6h11M9 12h11M9 18h11"/></svg>'
  const reel = () => {
    const b = $('.pl', sheet),
      p = $('path', b)
    let was = null
    b.onclick = () => clock.toggle()
    return () => {
      if (was !== clock.on) {
        was = clock.on
        p.setAttribute('d', was ? 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z' : 'M8 4.800v14.4L19.4 12z')
        b.setAttribute('aria-label', was ? 'Pause' : 'Play')
      }
    }
  }
  const months = (id, fn) => series(id, (k) => fn(Math.max(0, k * 4 - 1), k))
  // one coin stands for so much that the busiest weeks so far still fit in a row
  const UNITS = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 1e4, 2e4, 25e3, 5e4],
    coinUnit = (id) => {
      const t = T(id),
        W = [...Array(15)].map((_, i) => FIRST + 14 + i * 8)
      if (!t.recorded) {
        W.length = 0
        for (let w = 7; w <= t.live; w += 8) W.push(w)
        if (!W.length) W.push(Math.max(0, t.live))
      }
      const top = Math.max(...W.map((w) => budget(id, w)).map((b) => Math.max(b.in, b.out)))
      return UNITS.find((u) => top / u <= 10) || 1e5
    }
  const line_ = (cv_, label) => {
    const g = fit(cv_)
    g.canPeek = true
    Graph.hands(cv_, g, label)
    return g
  }

  const CARD = {
    // Money: how much there is, how long it lasts, and a coin for every so many dollars in and out. The two rows share one scale, so the longer row is the answer.
    money(id, host) {
      const H = T(id).w.hall,
        S = months(id, (w) => H[w] * grow(id))
      let unit = 0,
        was = ''
      host.innerHTML = `<div class="pair"><p><b></b><span></span></p><p><b></b><span></span></p>${PLAY}</div><div class="once"></div><div class="purse"><div><p><b></b>in</p><canvas></canvas></div><div><p><b></b>out</p><canvas></canvas></div></div><div class="ck"><span><i class="co"></i>help</span><span><i class="pa"></i>the rest</span><span><i class="ho"></i>missing</span><span></span></div>${plot('Town hall money', 36)}`
      const [B, L] = $$('.pair b', host),
        [X, Y] = $$('.pair span', host),
        R = $$('.purse b', host),
        C = $$('.purse canvas', host).map(fit),
        K = $$('.ck span', host),
        once = $('.once', host),
        cv_ = $('.his', host),
        g = line_(cv_, 'Money in the town hall, week by week'),
        tick = reel()
      B.style.color = GOLD
      const row = (g, a, b, miss) => {
        clear_(g)
        const n = a + b + miss,
          r = 11,
          pit = Math.min(25, (g.w - r * 2 - 2) / Math.max(1, n - 0.6)),
          y = g.h / 2,
          full = a + b
        for (let i = Math.ceil(n) - 1; i >= 0; i--) {
          const x = r + 1 + i * pit
          if (i < full) coin(g.c, x, y, r, i + 0.5 < a ? '#f3c04f' : '#e8dcc0', Math.min(1, full - i))
          else if (n - i > 0.25) {
            g.c.setLineDash([3.6, 3])
            g.c.lineWidth = 2.2
            g.c.strokeStyle = RED
            g.c.beginPath()
            g.c.arc(x, y, r - 1.4, 0, 7)
            g.c.stroke()
            g.c.setLineDash([])
          }
        }
      }
      return () => {
        const t = clock.t,
          b = budget(id, t),
          even = Math.abs(b.gap) < b.out * 0.03,
          less = !even && b.gap < 0
        tick()
        if (was !== version(id)) {
          was = version(id)
          unit = coinUnit(id)
          put_(K[3], `1 coin = ${dollars(unit)}`)
        }
        if (b.early) b.gap = 0
        put_(B, money(b.have))
        put_(X, b.debt > 0 ? `in the hall, owes ${money(b.debt)}` : 'in the town hall')
        put_(L, b.early ? `Week ${Math.floor(t) + 1}` : even ? 'Steady' : less ? lasts(b) : '+' + dollars(b.gap))
        put_(Y, b.early ? 'too soon to tell' : even ? 'in matches out' : less ? 'until it runs out' : 'saved a week')
        put_(once, oneOff(b.moved))
        L.style.color = even ? INK : !less ? GREEN_ : b.have / -b.gap < 260 ? '#ff9d8a' : INK
        put_(R[0], dollars(b.in))
        put_(R[1], b.unknown ? '–' : dollars(b.out))
        K[1].hidden = b.other / unit < 0.4
        K[2].hidden = -b.gap / unit <= 0.25
        row(C[0], b.in / unit, 0, Math.max(0, -b.gap) / unit)
        row(C[1], b.help / unit, b.other / unit, 0)
        Graph.line(g, S(), t, {
          key: 'hall',
          col: GOLD,
          unit: money,
          id,
          of: (z) => months(z, (w) => T(z).w.hall[w] * grow(z))(),
        })
        Graph.spoken(cv_, t, `${money(b.have)} in the town hall`)
      }
    },

    // Leader: the notice on the board. What it changed, why, and what has moved since.
    leader(id, host) {
      const D = decisionsOf(id),
        yours = isYours(id)
      let key = ''
      host.onclick = (e) => {
        const b = e.target.closest('[data-hiring]')
        if (b) toHiring(id, b)
      }
      if (yours && list) return controls(id, host)
      if (listing(id)) return Record.open(host, id, (i) => to('leader', D[i]))
      const step = (i, L) =>
        `<button class="all">${ROAD}${yours ? 'All changes' : 'All rules'}</button><button data-d="-1" aria-label="Earlier decision" ${i ? '' : 'disabled'}>${ICON.back}</button><div>${when(L[i].t).replace('y', 'Y')}${L.length > 14 ? `<span class="of">${i + 1} of ${L.length}</span>` : `<ol aria-label="Decision ${i + 1} of ${L.length}">${L.map((_, j) => `<li class="${j === i ? 'on' : ''}"></li>`).join('')}</ol>`}</div><button data-d="1" aria-label="Later decision" ${i < L.length - 1 ? '' : 'disabled'}><span style="display:grid;rotate:180deg">${ICON.back}</span></button>`
      const draw_ = () => {
        const L = known(id),
          i = pick ?? L.filter((d) => d.t <= clock.t).length - 1,
          d = L[i],
          end = Math.floor(Math.min(clock.live, T(id).live, L[i + 1]?.t ?? clock.last)),
          t = Math.min(end, Math.floor(clock.t)),
          k_ = [i, L.length, Math.floor(clock.t), end].join()
        if (k_ === key) return
        const was = key.split(','),
          same_ = was[0] === `${i}`,
          same_n = same_ && was[1] === `${L.length}`
        key = k_
        seen = i
        if (!d) {
          const next = D[0] && T(id).recorded ? `First decision: ${when(D[0].t)}.` : ''
          put_(
            host,
            `<p class="act">${D.length || hasLeader(id) ? 'Nothing decided yet' : 'Nobody decides anything here'}</p><p class="plain">${next || (hasLeader(id) ? 'The town still has the rules it began with.' : 'The town keeps the rules it began with.')}</p><h3>Rules now</h3>${rules(id)}`,
          )
          return
        }
        if (!same_) {
          const led = hasLeader(id)
          host.said = null
          host.innerHTML = `<div class="st al"></div>${Decide.rows(d, id, t)}<div class="came" hidden></div>${d.mine ? (led ? '<p class="plain">You changed this yourself.</p>' : '') : Bot.says(d, id)}<div class="then readings"></div><h3>Rules now</h3><div class="now_">${rules(id)}</div>${led ? `<p class="note">${Bot.note(id)}${grow(id) > 1 ? ` Rules chosen for ${num(N(id))} people.` : ''}</p>` : ''}`
          Decide.slide(host)
          if (!d.mine) Bot.write(host, d)
        }
        // a decision that arrives while an older one is open only adds a step
        if (!same_n) {
          const st = $('.st', host)
          st.innerHTML = step(i, L)
          $$('[data-d]', st).forEach(
            (b) =>
              (b.onclick = () => {
                pick = i + +b.dataset.d
                key = ''
                draw_()
                app.repin?.()
              }),
          )
          $('.all', st).onclick = () => {
            road = yours
            to('leader')
          }
        }
        put_($('.now_', host), rules(id))
        Decide.again(host, d, id, t)
        came($('.came', host), id, d, t, leave)
        const result = $('.then', host)
        put_(result, outcomes(id, d, t, end))
        const jump = $('button[data-jump]', result)
        if (jump) jump.onclick = () => {
          pick = i
          clock.set(end, true)
          draw_()
          app.repin?.()
          result.tabIndex = -1
          result.focus({ preventScroll: true })
        }
      }
      return draw_
    },

    // Savings: ten people, $100 between them
    savings(id, host) {
      const S = months(id, (w) => T(id).w.top[w] / 100)
      host.innerHTML = `${lead('$100 saved, among ten people')}<canvas class="heap"></canvas><div class="tri"><p><b></b>5 people</p><p><b></b>4 people</p><p class="top"><b></b>1 person</p></div><div class="real"><p>What each really has</p><div><b></b><b></b><b></b></div></div>${plot('The richest one’s part')}`
      const C = fit($('.heap', host)),
        V = $$('.tri b', host),
        E = $$('.real b', host),
        cv_ = $('.his', host),
        g = line_(cv_, 'What the richest tenth holds, week by week'),
        tick = reel()
      let was = -1,
        part = ''
      return () => {
        const t = clock.t,
          k = stepOf(t)
        tick()
        Graph.line(g, S(), t, { key: 'top', col: GOLD, unit: Graph.dollars, full: 1 })
        if (k === was) return Graph.spoken(cv_, t, part)
        was = k
        const p = savingsParts(id, k),
          R = roundTo(p.s, 100)
        R.forEach((v, i) => put_(V[i], v || p.s[i] < 0.05 ? '$' + v : '&lt;$1'))
        p.each.forEach((v, i) => put_(E[i], dollars(v)))
        part = `$${R[2]} of every $100`
        Graph.spoken(cv_, t, part)
        const c = C.c,
          W = C.w / 3,
          y0 = 78
        clear_(C)
        c.fillStyle = 'rgba(207,227,223,.6)'
        c.fillRect(0, y0, C.w, 1.5)
        p.who.forEach((L, i) => {
          const x0 = i * W,
            n = p.s[i] / 2,
            full = Math.floor(n),
            rest = n - full,
            st = Math.max(1, Math.ceil(n / 10)),
            w = Math.min(21, (W - 14) / st - 3),
            xs = x0 + W / 2 - (st * (w + 3) - 3) / 2
          for (let j = 0; j < Math.ceil(n); j++) {
            const x = xs + Math.floor(j / 10) * (w + 3),
              y = y0 - 1 - ((j % 10) + 1) * 7,
              v = j < full ? 1 : rest
            if (v < 0.04) continue
            rr(c, x, y, w * v, 6.2, 2, '#b67a1b')
            rr(c, x, y, w * v, 4.6, 2, j % 2 ? '#f7cf6b' : '#f3c04f')
          }
          const s = Math.min(26, (W - 8) / L.length)
          L.forEach((h, j) => {
            const x = x0 + W / 2 + (j - (L.length - 1) / 2) * s
            hp(h, k) ? Folk.draw(c, x, C.h - 3, 50, h, k, 0.5, true, false) : Folk.draw(c, x, C.h - 3, 32, h, k)
          })
          if (i) {
            c.fillStyle = 'rgba(207,227,223,.28)'
            c.fillRect(x0 - 0.5, 6, 1, C.h - 10)
          }
        })
      }
    },

    // Rent: the way down, one step at a time
    rent(id, host) {
      const M_ = grow(id),
        S = months(id, (w) => Math.round(sum(id, 'out', w) * M_))
      host.innerHTML = `${lead('How a home is lost')}<div class="down"><canvas></canvas><div>${['paid up', 'behind', 'lost this month', 'no home'].map((w) => `<p><b></b>${w}</p>`).join('')}</div></div>${plot('Homes lost each month')}`
      const C = fit($('.down canvas', host)),
        V = $$('.down b', host),
        cv_ = $('.his', host),
        g = line_(cv_, 'Households put out of their homes, every four weeks'),
        tick = reel()
      let was = ''
      return () => {
        const t = clock.t,
          k = stepOf(t)
        tick()
        Graph.line(g, S(), t, {
          key: 'out',
          col: RED,
          unit: num,
          id,
          of: (z) => months(z, (w) => Math.round(sum(z, 'out', w) * grow(z)))(),
        })
        const key = k + '|' + wkOf(id, t)
        if (key === was) return
        was = key
        const { hh, recorded } = T(id),
          owes = (F, q) => F.O[q] > 0,
          // a person who owes rent and has no home stands on one step only, the lower one
          late = howMany(id, k, recorded ? owes : (F, q) => owes(F, q) && !hasNoHome(F, q)),
          no = howMany(id, k, hasNoHome),
          all = recorded ? hh.length : howMany(id, k, (F, q) => !isGone(F, q)),
          out = Math.round(sum(id, 'out', t) * M_),
          n = [all * M_ - Math.round(late * M_) - Math.round(no * M_), late * M_, out, no * M_]
        n.forEach((v, i) => put_(V[i], num(v)))
        Graph.spoken(cv_, t, `${num(out)} put out in four weeks`)
        const c = C.c,
          w = C.w / 4,
          top = (i) => 44 + i * 18,
          col = ['#3c7f78', '#8a7a3c', '#a5533c', '#6e3440']
        clear_(C)
        for (let i = 0; i < 4; i++) {
          rr(c, i * w, top(i), w + (i < 3 ? 3 : 0), C.h - top(i) + 6, 0, col[i])
          c.fillStyle = 'rgba(255,255,255,.22)'
          c.fillRect(i * w, top(i), w, 2.5)
        }
        const x = (i) => (i + 0.5) * w
        house(c, x(0) - 14, top(0), 34)
        house(c, x(0) + 19, top(0), 28, '#e6d3b4', '#4f7f86')
        house(c, x(1), top(1), 35)
        paper(c, x(1) + 6, top(1) - 10, 11, 14)
        {
          const h =
            hh.find((h) => h.noHome(k) && hp(h, k)) ||
            hh.find((h) => h.owe[k] > 0 && hp(h, k)) ||
            hh.find((h) => hp(h, k)) ||
            hh[7]
          house(c, x(2) - 17, top(2), 30, '#a99c8c', '#6d4a40', false)
          paper(c, x(2) - 12, top(2) - 9, 9, 12)
          hp(h, k)
            ? Folk.draw(c, x(2) + 15, top(2), 38, h, k, 0.5, true, false)
            : Folk.draw(c, x(2) + 15, top(2), 28, h, k)
          rr(c, x(2) + 26, top(2) - 11, 13, 11, 2, '#8a5a34')
          rr(c, x(2) + 30, top(2) - 14, 5, 4, 1.5, '#5a3a22')
        }
        tent(c, x(3), top(3), 36)
        // the rule itself, on the picture: a miss, then two more weeks, then out
        const hop = (i, j, s) => {
          const a = x(i),
            b = x(j) - 6,
            y = 14 + i * 10
          c.strokeStyle = INK
          c.lineWidth = 2
          c.lineCap = c.lineJoin = 'round'
          words(c, s, (a + b) / 2 + 3, y - 6, INK, '600 16px "Figtree Variable"', 'center')
          c.beginPath()
          c.moveTo(a + 8, y + 5)
          c.quadraticCurveTo((a + b) / 2, y - 3, b, y + 7)
          c.moveTo(b - 7, y + 1.5)
          c.lineTo(b, y + 7)
          c.lineTo(b - 8, y + 9.5)
          c.stroke()
        }
        hop(1, 2, '2 more weeks')
      }
    },

    // News: hired against laid off, week by week, then what else happened
    news(id, host) {
      host.innerHTML = `<div class="news-week"></div><div class="pair now"><p><b></b><span>hired</span></p><p><b></b><span>laid off</span></p>${PLAY}</div><canvas class="bars"></canvas><h3></h3><div class="news"></div>`
      const [A, B] = $$('.pair b', host),
        week = $('.news-week', host),
        C = fit($('.bars', host)),
        list = $('.news', host),
        h3 = $('h3', host),
        tick = reel()
      A.style.color = GREEN_
      B.style.color = '#ff9d8a'
      let was = -1
      return () => {
        tick()
        const w = wkOf(id, clock.t)
        if (w === was) return
        was = w
        const g = T(id).g
        put_(week, `Across town · Week ${w + 1}`)
        put_(A, num(g.hired[w] * grow(id)))
        put_(B, num(g.laid[w] * grow(id)))
        bars(C, g, w, T(id).recorded ? FIRST - 2 : 0)
        const L = news(id, w)
        put_(
          h3,
          L.length ? (w < 8 ? 'So far' : 'Last 8 weeks') : w < 8 ? 'Nothing else yet' : 'Nothing else in 8 weeks',
        )
        const key = L.map((e) => [e.k, e.t, e.s, !!e.go, e.firm?.id].join('|')).join()
        if (list.key !== key) {
          list.key = key
          list.innerHTML = ''
          for (const e of L) {
            const n = el(e.go ? 'button' : 'div', '', `${e.firm ? '' : '<canvas></canvas>'}<p>${e.s}</p><small></small>`)
            if (e.firm) n.dataset.jobStaff = e.firm.id
            if (e.go) n.onclick = e.go
            list.append(n)
            if (!e.firm) icon(fit($('canvas', n)), e.k)
            n.e_ = e
          }
        }
        for (const n of list.children) {
          const a = w - n.e_.t
          put_($('small', n), n.e_.w || (a < 1 ? 'this week' : a === 1 ? 'last week' : `${a} weeks ago`))
        }
      }
    },
  }
  const roundTo = (L, tot) => {
    const f = L.map(Math.floor)
    let r = Math.round(tot - f.reduce((a, b) => a + b, 0))
    L.map((v, i) => [v - f[i], i])
      .sort((a, b) => b[0] - a[0])
      .forEach(([, i]) => {
        if (r-- > 0) f[i]++
      })
    return f
  }
  // A town you run: the place for its controls. The button beside the title goes to what you changed so far, and back.
  function controls(id, host) {
    const flip = el('button', 'flip')
    flip.onclick = () => {
      road = !road
      again(road ? 26 : -26)
    }
    $('.shead .x', sheet).before(flip)
    if (listing(id)) {
      flip.textContent = 'Change rules'
      return Record.open(host, id, (i) => to('leader', decisionsOf(id)[i]))
    }
    host.innerHTML = '<div class="levers"></div>'
    const place = $('.levers', host),
      out = mountRules?.(place, T(id))
    if (out) {
      takeOut = typeof out === 'function' ? out : () => {}
      sheet.toggleAttribute('data-list', true) // the controls scroll by themselves
    }
    return () => {
      const n = known(id).length
      flip.hidden = !n
      put_(flip, `${n} ${n === 1 ? 'change' : 'changes'}`)
      if (!out) put_(place, `<h3>Rules now</h3>${rules(id, 11)}`)
    }
  }
  // The decision behind a rule that hires. A town that began with the rule has none, only the crew once there is one.
  function behindHiring(id) {
    const d = known(id).findLast((z) => z.t <= clock.t && hiringOf(z))
    return { d, crew: d ? null : staffAt(T(id), Math.min(Math.floor(clock.t), T(id).live)).crew }
  }
  const rules = (id, most = 5) =>
    `<div class="rules">${rulesOf(id, most, clock.t)
      .map(
        (r) => {
          const hires = r.k === 'public_works' && r.f[0] > 0,
            from = hires && behindHiring(id)
          return `<div>${from.d || from.crew ? `<button type="button" data-hiring data-back="rule">${r.n}</button>` : r.n}<span>${Array.from({ length: r.f[1] }, (_, i) => `<i class="${i < r.f[0] ? 'on' : ''}"></i>`).join('')}</span><em>${(hires && headcount(id, clock.t)) || r.f[2]}</em></div>`
        },
      )
      .join('')}</div>`
  // Opens a card from the list of rules or a decision. `sel` waits in the trail, so Back finds what was open.
  const leave = (z, source) => {
    sel.from = { pick: list ? null : seen, list, road }
    dig(z, source)
  }
  function toHiring(id, source) {
    const { d, crew } = behindHiring(id)
    if (!d) {
      if (crew) leave({ f: crew, id, staff: true }, source)
      return
    }
    if (list || seen !== d.i) to('leader', d)
    sheet.scrollTop = 0
    const at = $('.came', sheet),
      spot = $('button', at) ?? at
    if (spot === at) at.tabIndex = -1
    spot.focus({ preventScroll: true })
  }
  function bars(C, g, w, from) {
    const c = C.c,
      n = 16,
      a0 = w - n + 1,
      p = C.w / n,
      S = []
    let up = 4,
      dn = 4
    for (let i = 0; i < n; i++) {
      const j = a0 + i,
        on = j >= from
      S.push(on ? [g.hired[j], g.laid[j]] : null)
      if (on) {
        up = Math.max(up, g.hired[j])
        dn = Math.max(dn, g.laid[j])
      }
    }
    const k = (C.h - 28) / (up + dn),
      mid = up * k + 2,
      Y = (v) => v * k
    clear_(C)
    S.forEach((s, i) => {
      if (!s) return
      const x = i * p + 1.8,
        b = p - 3.6,
        last = i === n - 1
      c.globalAlpha = last ? 1 : 0.62
      if (s[0]) rr(c, x, mid - 1.5 - Math.max(2, Y(s[0])), b, Math.max(2, Y(s[0])), 3, GREEN_)
      if (s[1]) rr(c, x, mid + 1.5, b, Math.max(2, Y(s[1])), 3, RED)
      c.globalAlpha = 1
    })
    c.fillStyle = 'rgba(207,227,223,.7)'
    c.fillRect(0, mid - 0.75, C.w, 1.5)
    const i0 = S.findIndex(Boolean)
    if (from < FIRST - 2 && i0 > 0 && i0 * p < C.w - 170)
      words(c, `week ${a0 + i0 + 1}`, i0 * p, C.h - 4, SOFT, '500 16px "Figtree Variable"')
    if (S[0]) words(c, `${n} weeks ago`, 0, C.h - 4, SOFT, '500 16px "Figtree Variable"')
    words(c, 'this week', C.w, C.h - 4, INK, '600 16px "Figtree Variable"', 'right')
  }
  function news(id, w) {
    const E = [],
      since_ = w - 7,
      f = (i) => FID[id][i],
      ev = T(id).ev,
      byName = (n) => T(id).firms.find((z) => z.n === n),
      shop = (z) => (z && (sells(z) || z.k) ? () => dig({ f: z, id }) : null)
    for (const [t, k, n, v] of ev) {
      if (t > w + 1 || t < since_ + 1 || t < (T(id).recorded ? 10 : 2)) continue
      const z = byName(n)
      if (k === 'open') E.push({ k: 'open', t: t - 1, s: `<b>${esc(n)}</b> opened`, go: shop(z), i: 6 })
      if (k === 'close')
        E.push({
          k: 'close',
          t: t - 1,
          s: `<b>${esc(n)}</b> closed${v ? `, ${num(v * grow(id))} ${Math.round(v * grow(id)) === 1 ? 'job' : 'jobs'} gone` : ''}`,
          go: shop(z),
          i: 9,
        })
    }
    for (const [t, i] of T(id).loan)
      if (t <= w + 1 && t > since_)
        E.push({ k: 'loan', t: t - 1, s: `<b>${esc(f(i)?.n || 'A shop')}</b> missed its loan`, go: shop(f(i)), i: 8 })
    // Decisions already use the clock's zero-based week, unlike event ticks.
    for (const d of decisionsOf(id))
      if (d.t <= w && d.t >= since_ && !d.kept)
        E.push({
          k: 'rule',
          t: d.t,
          s: `${d.mine ? 'You' : 'AI leader'} <b>${d.list[0].title.replace(/^./, (m) => m.toLowerCase())}</b>`,
          go: () => to('leader', d),
          i: 10,
        })
    for (const [t, k, v] of T(id).shock)
      if (t <= w + 1 && t > since_)
        E.push(
          k === 'shock_health'
            ? { k: 'ill', t: t - 1, s: 'An illness went round', i: 7 }
            : k === 'shock_supply'
              ? { k: 'make', t: t - 1, s: v < 1 ? 'Some shops made less' : 'Some shops made more', i: 3 }
              : { k: 'coin', t: t - 1, s: v < 0 ? 'Surprise bills hit homes' : 'Some homes got lucky money', i: 3 },
        )
    const o = sum(id, 'out', w, 8) * grow(id),
      n = sum(id, 'no', w, 8) * grow(id)
    if (o > 1) E.push({ k: 'home', t: w, w: 'in all', s: `<b>${num(o)}</b> homes lost`, go: () => to('rent'), i: 8.5 })
    if (n > 1) E.push({ k: 'care', t: w, w: 'in all', s: `<b>${num(n)}</b> doctor visits refused`, i: 7.5 })
    const entries = E.sort((a, b) => b.i - a.i || b.t - a.t)
      .slice(0, 6)
      .sort((a, b) => (a.w ? 1 : 0) - (b.w ? 1 : 0) || b.t - a.t)
    const town = T(id)
    const loss = grow(id) === 1 && folkOf(id).length === town.hh.length ? newsLoss(town, w) : null
    if (loss) {
      const { firm, from, to, before, after } = loss
      entries.unshift({
        k: 'staff',
        firm,
        t: to - 1,
        w: `Weeks ${from}–${to}`,
        s: `<b>${esc(firm.n)}</b> <span>Staff ${num(before)} → ${num(after)}</span>`,
        go: () => openStaff(id, firm),
      })
    }
    return entries
  }
  function icon(g, k) {
    const c = g.c,
      x = g.w / 2,
      b = g.h - 4
    if (k === 'open' || k === 'close') {
      const shut_ = k === 'close'
      rr(c, x - 13, b - 17, 26, 17, 1.5, shut_ ? '#8d8894' : '#f0dfc2')
      for (let i = 0; i < 5; i++)
        rr(
          c,
          x - 15 + i * 6,
          b - 23,
          6,
          8,
          [0, 0, 3, 3],
          shut_ ? (i % 2 ? '#5f5a66' : '#77727f') : i % 2 ? '#fff6e4' : '#58b57c',
        )
      if (shut_) {
        c.strokeStyle = '#4a2c22'
        c.lineWidth = 3
        c.beginPath()
        c.moveTo(x - 9, b - 3)
        c.lineTo(x + 9, b - 12)
        c.moveTo(x + 9, b - 3)
        c.lineTo(x - 9, b - 12)
        c.stroke()
      } else rr(c, x + 1, b - 12, 7, 12, 1, '#5a4132')
    } else if (k === 'loan' || k === 'coin') {
      for (let i = 0; i < 3; i++) {
        rr(c, x - 10, b - 6 - i * 6, 20, 5.4, 2.5, '#b67a1b')
        rr(c, x - 10, b - 6 - i * 6, 20, 4, 2, '#f3c04f')
      }
      if (k === 'loan') {
        c.strokeStyle = RED
        c.lineWidth = 3.4
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(x - 12, b)
        c.lineTo(x + 12, b - 23)
        c.stroke()
      }
    } else if (k === 'rule') {
      c.fillStyle = '#6b4d36'
      c.fillRect(x - 11, b - 20, 3, 20)
      c.fillRect(x + 8, b - 20, 3, 20)
      rr(c, x - 13, b - 24, 26, 17, 2, '#8d6343')
      rr(c, x - 8, b - 22, 16, 13, 1, '#fffaf0')
      c.fillStyle = '#12303a'
      c.fillRect(x - 5, b - 19, 10, 2)
      c.fillRect(x - 5, b - 15, 7, 2)
    } else if (k === 'home') {
      house(c, x, b, 26, '#e6d3b4')
      paper(c, x + 4, b - 7, 9, 11)
    } else if (k === 'ill' || k === 'care') {
      rr(c, x - 12, b - 24, 24, 24, 5, SICK)
      rr(c, x - 2.7, b - 20, 5.4, 16, 1, '#fff')
      rr(c, x - 8, b - 14.7, 16, 5.4, 1, '#fff')
      if (k === 'care') {
        c.strokeStyle = '#7c2244'
        c.lineWidth = 3
        c.beginPath()
        c.moveTo(x - 11, b - 2)
        c.lineTo(x + 11, b - 22)
        c.stroke()
      }
    } else {
      rr(c, x - 12, b - 12, 24, 12, 1.5, '#cda06a')
      rr(c, x - 7, b - 22, 14, 10, 1.5, '#b98a56')
    }
  }

  // ---- on the island. Everything is placed against the hall itself, so it grows and shrinks with it.
  const on = (I) => sel?.hall && sel.id === I.id && !I.quiet
  const shown = (I) => {
    const D = decisionsOf(I.id)
    // The board stands in the week on screen, so a decision read ahead of that week is not on it yet.
    return on(I) && tab === 'leader' && pick != null && D[pick]?.t <= clock.t
      ? D[pick]
      : D.filter((d) => d.t <= clock.t).at(-1) || null
  }
  const { GX, Land } = three
  if (panelOnly || !GX || !Land) return { open, to, PLAY, reel, budget, shown }
  const { U, HALL, lands } = Land,
    { midY } = Geo,
    { add, mul } = GX,
    [VAULT, BOARD] = Land.ANNEX,
    frame = (I) => Land.hallAt(I)
  const at = (F, x, y, z) => add(add(add(F.o, F.x, x), F.y, y), F.z, z)
  const spots = Land.annex
  // which houses have a red notice: a household there owes rent, or has just lost its place
  const byHome = (I) => {
    const v = version(I.id)
    if (I.hm?.n === I.n && I.hm.v === v) return I.hm.L
    const L = I.homes.map(() => [])
    for (const p of I.folk) if (L[p.home]) L[p.home].push(p.h)
    I.hm = { n: I.n, L, v }
    if (T(I.id).recorded) I.goldTop = null
    return L
  }
  const goldTop = (I) => {
    const t = T(I.id),
      L = byHome(I),
      most = (k, m) => {
        for (const H of L) {
          let s = 0
          for (const h of H) s += t.folk.C[placeOf(h, k)]
          if (s > m) m = s
        }
        return m
      }
    if (t.recorded) {
      if (I.goldTop == null) {
        I.goldTop = 1
        for (let k = 5; k < 39; k += 2) I.goldTop = most(k, I.goldTop)
      }
      return I.goldTop
    }
    // a growing town: the most any house has held so far, one reading at a time
    const G = I.goldSeen?.n === I.n ? I.goldSeen : (I.goldSeen = { n: I.n, k: -1, m: 1 })
    while (G.k < t.k) G.m = most(++G.k, G.m)
    return G.m
  }
  function still(I, k, o) {
    const g_ = (I.goldU = near(I.goldU || 0, on(I) && tab === 'savings' ? 1 : 0, o.dt, 5)),
      b = wk(I.id, 'hall', clock.t),
      n = clamp(
        Math.round((b / Math.max(1, T(I.id).w.hall[Math.min(FIRST, wkOf(I.id, clock.t))])) * 160),
        0,
        200,
      ),
      d = shown(I),
      gold = g_ > 0.01,
      m = gold ? goldTop(I) : 0,
      // when somebody gets richer than anyone before, the gold settles to the new scale instead of dropping
      gm = (I.goldM = !gold ? 0 : !I.goldM || Math.abs(I.goldM / m - 1) < 0.01 ? m : near(I.goldM, m, o.dt, 3)),
      rent = on(I) && tab === 'rent',
      key = [
        n,
        o.far,
        k,
        I.n,
        o.sn > 0.4,
        d ? d.i : -1,
        gold ? Math.round(g_ * 50) + '|' + Math.round(clock.t * 3) + '|' + Math.round(gm) : 0,
        rent,
        I.homes[0]?.up,
        I.homes.length,
        I.parting ? now : I.apart,
        o.open,
        o.skip,
        o.front,
      ].join()
    if (I.pkey === key) return
    I.pkey = key
    I.shk++
    const Q = (I.purse ||= new GX.Bag()),
      F = frame(I),
      P = (kd, x, y, z, a, h, c, col, ry, op) => Q.put(kd, F, x, y, z, a, h, c, col, ry || 0, op)
    Q.clear()
    {
      const [x, z] = VAULT,
        st = '#efe6d3',
        ed = '#c9bca4'
      P('box', x, -0.4, z, 1.16, 0.5, 1.02, ed)
      P('box', x, 0.1, z, 1.04, 0.03, 0.9, '#6d6257')
      P('box', x, 0.1, z - 0.47, 1.16, 0.66, 0.08, st)
      for (const e of [-0.54, 0.54]) P('box', x + e, 0.1, z, 0.08, 0.5, 1.02, st)
      P('box', x, 0.76, z - 0.47, 1.24, 0.06, 0.16, '#fff8ea')
      for (const e of [-0.54, 0.54]) P('box', x + e, 0.6, z + 0.02, 0.14, 0.05, 1.06, '#fff8ea')
      P('box', x, 0.1, z + 0.47, 1.0, 0.09, 0.06, st)
      if (o.far) {
        if (n) P('box', x, 0.13, z - 0.02, 0.84, (n / 160) * 0.5 + 0.02, 0.76, '#f3c04f')
      } else
        for (let i = 0; i < 20; i++) {
          const sx = x - 0.38 + (i % 5) * 0.19,
            sz = z - 0.32 + ((i / 5) | 0) * 0.2,
            c = clamp(n - i * 8, 0, 8) + (n > 160 && i < 5 ? Math.min(3, Math.ceil((n - 160) / 5)) : 0)
          P('cyl', sx, 0.131, sz, 0.15, 0.004, 0.15, '#4a4039')
          for (let j = 0; j < c; j++)
            P(
              'cyl',
              sx + (rnd(i * 7 + j) - 0.5) * 0.014,
              0.134 + j * 0.052,
              sz,
              0.162,
              0.048,
              0.162,
              j % 2 ? '#f8d272' : '#e3ab3c',
              0,
              { keep: 1 },
            )
        }
    }
    {
      const [x, z] = BOARD,
        paper_ = d || !decisionsOf(I.id).length || isYours(I.id)
      for (const e of [-0.5, 0.5]) P('box', x + e, -0.2, z, 0.07, 1.42, 0.07, '#6b4d36')
      P('box', x, 0.34, z, 1.0, 0.8, 0.05, '#8d6343')
      P(
        'box',
        x,
        0.38,
        z + 0.03,
        0.92,
        0.72,
        0.012,
        paper_ ? '#fffaf0' : '#a98a63',
        0,
        paper_ ? { keep: 1, e: 1.08 } : { keep: 1 },
      )
      P('roof', x, 1.2, z + 0.02, 0.24, 0.13, 1.18, '#7a4a3c', 1.571)
    }
    // one red notice on the wall for every household in trouble
    const O = o.skip >= 0 ? I.homes[o.skip] : o.front >= 0 ? I.homes[o.front] : null
    if (!o.far)
      byHome(I).forEach((H, i) => {
        const h = I.homes[i],
          c = H.reduce((s, z) => s + (z.owe[k] > 0 || z.noHome(k) ? 1 : 0), 0)
        if (
          !c ||
          h.segs ||
          h.up < 0.5 ||
          h.sk > 0.3 ||
          o.skip === i ||
          (O && Land.inFront(I, h, O, o.skip >= 0 ? 1.9 : 2.5))
        )
          return
        const D = Land.sized(Land.F0(I, h.x, h.y, 0), I.hs * 0.92),
          z = rent ? 1.5 : 1
        for (let j = 0; j < Math.min(4, c); j++)
          Q.put(
            'box',
            D,
            (j % 2 ? 0.17 : -0.17) * z + (c === 1 ? 0.17 * z : 0),
            0.12 + (j >> 1) * 0.27,
            0.455,
            0.2 * z,
            0.24 * (rent ? 1.2 : 1),
            0.03,
            '#ff4a33',
            0,
            { keep: 1, e: 1.1 },
          )
      })
    // savings, as gold standing on each roof: twice the height is twice the money
    if (gold) {
      const f = stepF(clock.t),
        a = Math.floor(f),
        u = f - a,
        F_ = T(I.id).folk,
        a1 = Math.min(F_.k, a + 1)
      byHome(I).forEach((H, i) => {
        let s = 0
        for (const h of H) s += lerp(F_.C[placeOf(h, a)], F_.C[placeOf(h, a1)], u)
        const h = I.homes[i],
          D = Land.F0(I, h.x, h.y, 0),
          y = Math.min(1.35, s / gm) * (I.city ? lerp(3.4, 2, I.city) : 3.4) * g_
        if (y > 0.012)
          Q.put(
            'cyl',
            D,
            0,
            h.segs ? h.tall - I.hs * 0.3 : I.hs * 0.62,
            0,
            I.hs * 0.42,
            y + I.hs * 0.3,
            I.hs * 0.42,
            i % 2 ? '#ffcf4d' : '#f5bd35',
            0,
            { keep: 1 },
          )
      })
    }
    Q.send()
  }
  // coins rolling in from the shops and out to the homes: one for each $1,000 a week or so, the same worth both ways
  function live(I, B, close) {
    if (!on(I) || tab !== 'money' || !close) return
    const F = frame(I),
      b = budget(I.id, clock.t),
      m = Math.max(b.in, b.out) || 1,
      nI = Math.max(1, Math.round((b.in / m) * 13)),
      nO = Math.max(1, Math.round((b.out / m) * 13)),
      run = (n, A, col) => {
        for (let i = 0; i < n; i++) {
          const s = ((RM ? 0.35 : now * 0.11) + i / n) % 1,
            q = s * (A.length - 1),
            j = Math.min(A.length - 2, Math.floor(q)),
            u = q - j,
            x = lerp(A[j][0], A[j + 1][0], u),
            z = lerp(A[j][1], A[j + 1][1], u),
            y = lerp(A[j][2] || 0, A[j + 1][2] || 0, u) + Math.abs(Math.sin(s * 22 + i)) * 0.1 + 0.02,
            e = Math.min(1, s * 9, (1 - s) * 9),
            w = at(F, x, 0, z)
          B.put(
            'cyl',
            { ...F, o: [w[0], Math.max(F.o[1], Land.height(I, w[0] / U, w[2] / U)), w[2]] },
            0,
            y,
            0,
            0.19 * e,
            0.05,
            0.19 * e,
            col,
            0,
            { keep: 1, e: 1.15 },
          )
        }
      }
    run(
      nI,
      [
        [-4.7, 1.9],
        [-3.6, 1.45],
        [-2.7, 1.25],
        [-2.2, 0.9, 0.3],
      ],
      '#ffd35e',
    )
    run(
      nO,
      [
        [-1.75, 0.95, 0.2],
        [-1.2, 1.5],
        [0, 1.72],
        [1.6, 1.8],
        [3.0, 1.95],
        [4.3, 2.2],
      ],
      '#ffd35e',
    )
  }
  // the words on the notice, big enough to read from the camera
  function note(I) {
    const d = shown(I),
      M = (I.note ||= new GX.Bag())
    I.note.noShadow = true
    M.clear()
    if (!d && (decisionsOf(I.id).length || !T(I.id).recorded) && !isYours(I.id)) return null
    const F = frame(I),
      [x, z] = BOARD,
      g = (I.noteTex ||= GX.picture(512, 400)),
      bot = hasLeader(I.id) && !d?.mine,
      key = (d ? d.i : isYours(I.id) ? 'yours' : 'fixed') + (d?.mine ? 'mine' : '') + (document.fonts?.status || '')
    if (I.noteKey !== key) {
      I.noteKey = key
      const c = g.c,
        s = !d ? (isYours(I.id) ? 'You set the rules' : 'Rules never change') : d.kept ? 'No change' : d.list[0].short,
        W = s.split(' '),
        L = ['']
      c.clearRect(0, 0, 512, 400)
      c.font = "600 78px 'Bricolage Grotesque Variable'"
      for (const w of W) {
        const t = L.at(-1) ? L.at(-1) + ' ' + w : w
        if (c.measureText(t).width > 470 && L.at(-1)) L.push(w)
        else L[L.length - 1] = t
      }
      c.fillStyle = '#12303a'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      const same_ = !d || d.kept,
        val_ = same_ ? '' : d.list[0].val,
        up = !same_ && d.list[0].b > d.list[0].a,
        y0 = !d || (!bot && !val_) ? 200 : !val_ ? 236 : 162
      if (bot) {
        Bot.draw(c, 146, 82, 72)
        c.fillStyle = '#12303a'
        c.font = '600 46px "Figtree Variable"'
        c.textAlign = 'left'
        c.fillText('AI leader', 192, 54)
        c.fillStyle = 'rgba(18,48,58,.35)'
        c.fillRect(40, 92, 432, 4)
        c.fillStyle = '#12303a'
        c.textAlign = 'center'
        c.font = "600 78px 'Bricolage Grotesque Variable'"
      }
      const two = L.length > 1 && !!val_
      if (two) c.font = "600 66px 'Bricolage Grotesque Variable'"
      L.slice(0, 2).forEach((t, i) =>
        c.fillText(t, 256, y0 + (two ? 20 : 0) + (i - (Math.min(2, L.length) - 1) / 2) * (two ? 68 : 78)),
      )
      if (val_) {
        let z = 74
        const t = val_,
          flat = d.list[0].plain || d.list[0].flip,
          gap_ = flat ? 0 : 86
        do c.font = `600 ${z}px 'Bricolage Grotesque Variable'`
        while (c.measureText(t).width + gap_ > 450 && (z -= 3) > 40)
        const w = c.measureText(t).width,
          x0 = 256 - (w + gap_) / 2
        c.fillStyle = up || flat ? '#1f7a4a' : '#b8412c'
        c.beginPath()
        const yy = 322
        if (flat) {
          // nothing changed, so no arrow
        } else if (up) {
          c.moveTo(x0 + 33, yy - 42)
          c.lineTo(x0 + 68, yy + 28)
          c.lineTo(x0 - 2, yy + 28)
        } else {
          c.moveTo(x0 + 33, yy + 36)
          c.lineTo(x0 + 68, yy - 34)
          c.lineTo(x0 - 2, yy - 34)
        }
        c.fill()
        c.textAlign = 'left'
        c.fillText(t, x0 + gap_, yy)
      }
      g.send()
    }
    M.put('wall', F, x, 0.38, z + 0.045, 0.92, 0.72, 1, '', 0, { uv: [0, 0, 1, 1], e: 1, keep: 1, a: 1 })
    M.send()
    return [M, g]
  }
  function aim(I, box) {
    const z = Land.hallScale(I),
      X = HALL[0],
      Y = midY(X) + HALL[1],
      k = z / U
    if (tab === 'leader' && !listing(sel?.id))
      return box(X + BOARD[0] * k, Y + BOARD[1] * k, 1.32 * z, 0.74 * z, 0.4, 1.12 * z)
    if (tab === 'news' || tab === 'leader') return { L: [1.2, 0.2, 0.9], w: 23, tall: 15, el: 1 }
    if (tab === 'money')
      return !wide && innerHeight < 720
        ? box(X - 0.9 * k, Y + 0.9 * k, 4.3 * z, 0.5 * z, 0.62, 1.75 * z)
        : box(X - (wide ? 0.35 : 0.55) * k, Y + 0.9 * k, (wide ? 6.4 : 5.3) * z, 0.55 * z, 0.62, (wide ? 3.1 : 2.7) * z)
    // a stretch of streets with something to see on it, chosen when the question is asked and then left alone
    const key = tab + I.n + I.id
    if (I.spotKey !== key) {
      I.spotKey = key
      const kk = stepOf(clock.t),
        L = byHome(I),
        half = tab === 'rent' ? 7.5 : 17,
        v = L.map((H) =>
          tab === 'rent'
            ? H.reduce((s, h) => s + (h.owe[kk] > 0 || h.noHome(kk) ? 1 : 0), 0)
            : H.reduce((s, h) => s + h.c[kk], 0),
        )
      let best = -1,
        bx = X
      for (const h of I.homes) {
        if (Math.abs(h.x) > 46 - half * 0.5) continue
        let s = 0
        I.homes.forEach((q, i) => {
          const d = Math.abs(q.x - h.x)
          if (d < half) s += v[i] * (1 - (d / half) * 0.4)
        })
        if (s > best) {
          best = s
          bx = h.x
        }
      }
      I.spotX = bx
      const R = I.homes.filter((h) => Math.abs(h.x - bx) < half)
      I.spotY = R.length ? R.reduce((s, h) => s + h.y, 0) / R.length : Y
    }
    return tab === 'rent' ? box(I.spotX, I.spotY, 15 * U, 0.2, 0.5, 1.6) : box(I.spotX, I.spotY, 34 * U, 0.9, 0.42, 4.2)
  }
  // the houses between the camera and the board step aside while you read it
  const gap = (I) =>
    on(I) && tab === 'money'
      ? {
          x: HALL[0] - (1.1 * Land.hallScale(I)) / U,
          y: midY(HALL[0]) + HALL[1] + (0.8 * Land.hallScale(I)) / U,
          i: 'm',
        }
      : on(I) && tab === 'leader' && !listing(sel?.id)
        ? {
            x: HALL[0] + (BOARD[0] * Land.hallScale(I)) / U,
            y: midY(HALL[0]) + HALL[1] + (BOARD[1] * Land.hallScale(I)) / U,
            i: 'b',
          }
        : null
  const dim = () => sel?.hall && (tab === 'savings' ? 0.62 : tab === 'rent' ? 0.55 : 0)
  // words on the island itself
  function plates(c, I, cam, plate, a, s) {
    const F = frame(I),
      k = stepOf(clock.t),
      p = (x, y, z) => cam.px(at(F, x, y, z))
    if (tab === 'money') {
      const b = budget(I.id, clock.t),
        low = !wide && innerHeight < 720,
        A = p(low ? -3.9 : -3.3, 0.55, low ? 1.9 : 1.45),
        B = p(low ? 1.5 : 2.75, 0.55, low ? 2.1 : 1.95),
        C = I.c?.clip,
        lo = Math.max(s.x0, C ? C[0] : -1e9),
        hi = Math.min(s.x1, C ? C[2] : 1e9),
        in_ = (q, w) => clamp(q[0], lo + w, hi - w)
      A[0] = in_(A, 62)
      B[0] = in_(B, 66)
      if (B[0] - A[0] < 126 && Math.abs(B[1] - A[1]) < 36) B[1] = A[1] + 36
      plate(c, A[0], A[1] - 8, 'Money in', '#d6f0c4', '#1f2a22', a)
      plate(c, B[0], B[1] - 8, 'Money out', '#ffd2c4', '#3a1a12', a)
    }
    if (tab === 'leader' && listing(I.id)) {
      const d = shown(I),
        q = p(0, 2.75, 0),
        C = I.c?.clip,
        lo = C ? C[0] : s.x0,
        hi = C ? C[2] : s.x1
      if (d) {
        const r = d.kept ? 'No change' : Record.says(d.list[0]),
          by = d.mine ? 'You' : 'AI leader',
          W = (z, f) => {
            c.font = f
            return c.measureText(z).width
          },
          w2 = W(r, '600 16px "Figtree Variable"') + 20,
          w1 = W(by, '600 16px "Figtree Variable"') + W(r.toLowerCase(), '500 15px "Figtree Variable"') + 27,
          one = w1 < hi - lo - 12,
          t = w2 < hi - lo - 12 ? r : r.split(':')[0],
          w = one ? w1 : W(t, '600 16px "Figtree Variable"') + 20
        plate(
          c,
          clamp(q[0], lo + w / 2 + 6, hi - w / 2 - 6),
          q[1] - 16,
          one ? by : t,
          '#fff',
          '#33240a',
          a,
          one ? r.toLowerCase() : '',
        )
      }
    }
    if (tab === 'news') {
      const clip = I.c?.clip,
        lo = Math.max(s.x0, clip?.[0] ?? s.x0),
        hi = Math.min(s.x1, clip?.[2] ?? s.x1),
        top = Math.max(s.y0, clip?.[1] ?? s.y0),
        bottom = Math.min(s.y1, clip?.[3] ?? s.y1),
        L = I.shops
          .filter((z) => (z.live || z.shut) && z.bays.size)
          .map((z) => {
            const f = z.f,
              change = staffChange(f, k),
              d = change ? change.after - change.before : 0,
              event = !k ? '' : alive(f, k) && !alive(f, k - 1) ? 'opened' : !alive(f, k) && alive(f, k - 1) ? 'closed' : ''
            return [z, d, event, change]
          })
          .filter((z) => z[2] || Math.abs(z[1]) >= 2)
          .sort((a, b) => (b[2] ? 99 : 0) + Math.abs(b[1]) - (a[2] ? 99 : 0) - Math.abs(a[1])),
        used = []
      let n = 0
      for (const [z, d, w, change] of L) {
        if (n > 4) break
        const q = cam.px([z.bx * U, Land.height(I, z.bx, z.by) + 1.4 * I.hs, z.by * U]),
          t = w || `${d > 0 ? '+' : '−'}${num(Math.abs(d) * grow(I.id))} jobs · weeks ${change.from}–${change.to}`
        c.font = '600 16px "Figtree Variable"'
        const half = c.measureText(t).width / 2 + 10
        if (hi - lo < 2 * half + 12 || q[1] < top + 34 || q[1] > bottom) continue
        const x = clamp(q[0], lo + half + 6, hi - half - 6)
        if (used.some(([cx, cy, r]) => Math.abs(cx - x) < r + half + 6 && Math.abs(cy - q[1]) < 40)) continue
        used.push([x, q[1], half])
        n++
        plate(c, x, q[1] - 20, t, w === 'closed' || d < 0 ? '#ffd2c4' : '#d6f0c4', '#1f2a22', a)
      }
    }
  }
  return {
    open,
    to,
    gap,
    PLAY,
    reel,
    get list() {
      return listing(sel?.id)
    },
    get tab() {
      return tab
    },
    still,
    live,
    note,
    aim,
    dim,
    plates,
    spots,
    budget,
    parts: savingsParts,
    news,
    shown,
    sum,
    at,
    frame,
    get pick() {
      return pick
    },
  }
}
