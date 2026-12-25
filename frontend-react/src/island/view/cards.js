// What opens when you touch something. Each thing answers for itself: a shop, a shop that closed, a person, a home, the beach, the care garden, the tents, the town hall.
import {
  $,
  $$,
  P,
  avg,
  busiest,
  clock,
  doing,
  el,
  fit,
  folkOf,
  grow,
  hv,
  money,
  route,
  stepOf,
  when,
  yearWeek,
} from './core.js'
import { FID, T } from './towns.js'
import { Folk } from './folk.js'
import { GONE, LOOKING, NOT_WORKING, UNABLE } from '../codes.js'
import { Graph } from './graph.js'
import {
  HEALTH,
  SICK,
  TRADES,
  alive,
  app,
  dig,
  head,
  hp,
  moodWord,
  page,
  saved,
  sel,
  sells,
  sheet,
  show,
  spent,
  staff,
  story,
  upd,
  wide,
} from './kit.js'
import { Hall } from './hall.js'
import { Isle } from './isle.js'
import { PLACES } from './recorded.js'

export let Cards = null
export const bootCards = () => (Cards = build())
const build = () => {
  const N = (id) => T(id).hh.length,
    all_ = (id) => Math.round(folkOf(id).length * grow(id)).toLocaleString('en-US'),
    many_ = (id, n) => Math.round(n * grow(id)),
    weekOf = (k) => Math.max(0, k * 4 - 1),
    dated = (k) => when(weekOf(k)),
    lastDay = (f) => {
      let k = -1
      for (let i = 0; i < f.z.length; i++) if (f.z[i] !== 'x') k = f.from_ + i
      return k
    },
    months = (n) =>
      n < 1 ? 'new' : n === 1 ? '1 month' : n < 13 ? `${n} months` : `${Math.floor(n / 13)} yr${n >= 26 ? 's' : ''}`
  const longer = (n) => (n < 2 ? 'a month' : n < 13 ? `${n} months` : n < 26 ? 'a year' : `${Math.floor(n / 13)} years`)
  const run = (h, k, ok) => {
    let a = k
    while (a > 0 && ok(h, a - 1)) a--
    return k - a
  }
  // a row of people to touch, each with a word underneath
  const faces = (host, list, id, word, max = 30) => {
    const men = (host.men ||= new Map()),
      now_ = list.slice(0, max)
    for (const [h, b] of men)
      if (!now_.includes(h)) {
        b.remove()
        men.delete(h)
      }
    now_.forEach((h, i) => {
      const k = stepOf(clock.t),
        sig = [hp(h, k), h.s[k], h.sec[k], (h.m[k] / 25) | 0].join()
      let b = men.get(h)
      if (!b) {
        b = el('button', '', `<canvas></canvas><span></span><em></em>`)
        men.set(h, b)
        b.onclick = () => dig({ h, id })
        $('span', b).textContent = h.name
      }
      if (host.children[i] !== b) host.insertBefore(b, host.children[i] || null)
      const w = word ? word(h, k) : ''
      if (b.w !== w) {
        b.w = w
        $('em', b).textContent = w
      }
      if (b.sig !== sig || !b.g_) {
        if (!b.offsetWidth) return
        b.sig = sig
        const g = (b.g_ ||= fit($('canvas', b)))
        g.c.clearRect(0, 0, g.w, g.h)
        hp(h, k)
          ? Folk.draw(g.c, g.w / 2, g.h - 4, g.h - 10, h, k, 0.5, true, false)
          : Folk.draw(g.c, g.w / 2, g.h - 3, 40, h, k)
      }
    })
    host.style.display = list.length ? '' : 'none'
  }
  const PLAY = `<button class="pl" aria-label="Play their years"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d=""/></svg></button>`,
    short = () => !wide && innerHeight < 740
  const plot = () => `<canvas class="his" style="height:${wide ? 190 : short() ? 98 : 132}px"></canvas>`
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
  const frame_ = (title, body) => show(head(title, '<span class="dn_"></span>') + body)

  function person() {
    const { h, id } = sel,
      L_ = split_(id),
      other = L_ && T('L_fixed').hh[h.i]
    frame_(
      h.name,
      `<div class="life"><div class="who">${Graph.ROWS(short())
        .map(
          (n, i) =>
            `<div style="height:${n}px"><b></b><span>${['saved', 'health', 'mood', 'weekly pay'][i]}</span></div>`,
        )
        .join(
          '',
        )}</div><canvas class="his" style="height:${Graph.tall(short())}px"></canvas></div><p class="cap"></p><div class="duo">${PLAY}<button class="go in"></button><button class="go nx">Someone else</button></div>`,
    )
    const B = $$('.who b', sheet),
      S4 = $$('.who span', sheet)[3],
      sub = $('.dn_', sheet),
      cap = $('.cap', sheet),
      cv_ = $('.his', sheet),
      g = fit(cv_),
      tick = reel(),
      bi = $('.in', sheet)
    Graph.hands(cv_, g, `${h.name}, week by week`)
    page.upd = () => {
      const t = clock.t,
        k = stepOf(t),
        f = FID[id][h.j[k]],
        m = hv(h, 'm', t),
        v = hp(h, k),
        sv = saved(h, t)
      tick()
      const text = `${Math.floor(h.age + k / 13)}, ${v && f ? `works at ${f.n}` : doing(h, t)}${h.noHome(k) ? ', no home' : ''}`
      if (sub.textContent !== text) sub.textContent = text
      const paid = h.J[k] < NOT_WORKING,
        W = [money(sv), v ? HEALTH[v] : 'Too ill', moodWord(m), paid ? money(h.pay[k]) : 'No job']
      if (S4.hidden === paid) S4.hidden = !paid
      W.forEach((w, i) => {
        if (B[i].textContent !== w) B[i].textContent = w
      })
      if (other) {
        const w2 = hp(other, k),
          f2 = FID.L_fixed[other.j[k]]
        cap.innerHTML = `Under fixed rules: <b>${money(saved(other, t))}</b>, ${w2 ? (f2 ? 'in work' : 'no job') + (w2 === 1 ? ', poorly' : '') : 'too ill to work'}`
      } else {
        const owe = h.owe[k] * 2,
          s = story(h, id, t) + (owe ? ` Owes ${money(owe)} in rent.` : '')
        if (cap.textContent !== s) cap.textContent = s
      }
      Graph.person(g, h, id, t, short())
      Graph.spoken(cv_, t, `${W[0]} saved, health ${W[1]}, mood ${W[2]}, ${paid ? W[3] + ' a week' : 'no job'}`)
      bi.textContent = app.inside ? 'Back outside' : 'See their home'
      bi.disabled = h.noHome(k) && !app.inside
    }
    upd()
    bi.onclick = () => {
      app.enter(!app.inside)
      upd()
    }
    $('.nx', sheet).onclick = () => {
      const L = busiest(id),
        i = L.indexOf(h.i)
      page.sel = { h: T(id).hh[L[(i + 1) % L.length]], id }
      app.select?.()
      person()
    }
  }
  const split_ = (id) => id.startsWith('L_') && id !== 'L_fixed' && route.v === 'leaders'

  // What the simulator reports for every shop, every week: its share of sales, its price, its cash and profit, its staff. One graph, and words to switch it.
  let view_ = 'sales'
  const val = (f, key, k) => (alive(f, k) ? f[key][k - f.from_] : 0),
    series_ = (id, fn) => Array.from({ length: T(id).steps }, (_, k) => fn(k)),
    cents = (v) => '$' + (v >= 100 ? Math.round(v) : v.toFixed(2)),
    count_ = (v) => Math.round(v).toLocaleString('en-US'),
    kinds = (f) => (f.k === 'Food' ? 'food shop' : 'service shop')
  function views(f, id) {
    const S = sells(f),
      m_ = grow(id),
      near_ = T(id).firms.filter((z) => z !== f && z.k === f.k),
      old =
        S &&
        series_(id, (k) => {
          let a = 0,
            b = 0
          for (const z of near_)
            if (alive(z, k)) {
              a += z.sh[k] * val(z, 'pr', k)
              b += z.sh[k]
            }
          return b ? a / b : 0
        }),
      V = {}
    if (S)
      V.sales = {
        n: 'Sales',
        s: f.sh,
        unit: Graph.dollars,
        big: (k) => (f.sh[k] < 0.005 ? '<$1' : Graph.dollars(f.sh[k])),
        say: (k) => `of every $100 spent ${spent(f)}`,
      }
    if (f.k !== 'PublicWorks')
      V.price = {
        n: f.k === 'Housing' ? 'Rent' : 'Price',
        s: series_(id, (k) => val(f, 'pr', k)),
        unit: cents,
        others: old || null,
        big: (k) => cents(val(f, 'pr', k)),
        say: (k) =>
          f.k === 'Housing'
            ? 'a week, the usual rent'
            : f.k === 'Healthcare'
              ? 'a visit'
              : old[k]
                ? `each <i class="ln"></i>others ${cents(old[k])}`
                : 'each',
      }
    V.cash = {
      n: 'Cash',
      s: series_(id, (k) => val(f, 'cash', k) * m_),
      unit: money,
      big: (k) => money(val(f, 'cash', k) * m_),
      say: (k) => {
        const p = val(f, 'pf', k) * m_
        return `in the bank. ${Math.abs(p) < 0.5 ? 'Broke even' : `${p > 0 ? 'Made' : 'Lost'} ${money(Math.abs(p))}`} last week`
      },
    }
    V.staff = {
      n: 'Staff',
      s: series_(id, (k) => many_(id, staff(f, k))),
      unit: count_,
      big: (k) => count_(many_(id, staff(f, k))),
      say: (k) =>
        `${many_(id, staff(f, k)) === 1 ? 'works' : 'work'} here${S ? '' : f.k === 'Housing' ? '. The only landlord' : '. The only one in town'}`,
    }
    return V
  }
  const tabs_ = (V, on) =>
      `<div class="tabs" role="tablist">${Object.entries(V)
        .map(([k, v]) => `<button role="tab" data-v="${k}" aria-selected="${k === on}">${v.n}</button>`)
        .join('')}</div>`,
    switch_ = (get, set) =>
      $$('.tabs button', sheet).forEach(
        (b) =>
          (b.onclick = () => {
            set(b.dataset.v)
            $$('.tabs button', sheet).forEach((z) => z.setAttribute('aria-selected', z === b))
            upd()
          }),
      )
  // the shops that mattered most in week 20, now, and at the newest week. Picked once, so the picture keeps its rows while you move through time
  const rivals_ = (f, id) => {
    const K = [5, stepOf(clock.t), stepOf(clock.live)]
    return T(id)
      .firms.filter((z) => z !== f && z.k === f.k && z.from_ <= K[2])
      .map((z) => [z, K.reduce((n, k) => n + z.sh[k], 0)])
      .filter((z) => z[1] > 0.01)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map((z) => z[0])
  }
  function split100(f, id) {
    const host = $('.flow', sheet),
      R = rivals_(f, id),
      who = [f, ...R],
      cv_ = $('canvas', host),
      ul = $(':scope > div > div', host),
      day = $('time', host)
    $('p', host).textContent = `Where every $100 ${spent(f)} goes`
    ul.innerHTML = [...who, null]
      .map((z, i) =>
        !z
          ? '<span><b></b><em></em></span>'
          : i
            ? `<button data-f="${z.id}"><b></b><em>${z.n}</em></button>`
            : `<span class="me"><b></b><em>${z.n}</em></span>`,
      )
      .reverse()
      .join('')
    $$('button', ul).forEach((b) => (b.onclick = () => dig({ f: FID[id][b.dataset.f], id })))
    const g = fit(cv_),
      L = [...ul.children].reverse()
    cv_.setAttribute('role', 'img')
    return (t) => {
      const k = stepOf(t),
        v = Graph.flow(g, id, f, R, t),
        q = yearWeek(t),
        w_ = `Year ${q.y}, week ${q.w}`
      if (day.textContent !== w_) day.textContent = w_
      who.forEach((z, i) => (v[i] = z.sh[k]))
      v[who.length] = Math.max(0, 1 - who.reduce((q, z) => q + z.sh[k], 0))
      L.forEach((n, i) => {
        const z = who[i],
          more = z
            ? 0
            : T(id).firms.filter((x) => x.k === f.k && !who.includes(x) && alive(x, k) && x.sh[k] > 0).length,
          a =
            z && !alive(z, k)
              ? z.from_ > k
                ? 'not yet'
                : 'closed'
              : !z && !more
                ? ''
                : v[i] < 0.005
                  ? '<$1'
                  : Graph.dollars(v[i]),
          [b, e] = n.children
        if (b.textContent !== a) b.textContent = a
        if (!z) {
          const s = more ? `${more} other shop${more === 1 ? '' : 's'}` : 'no other shops'
          if (e.textContent !== s) e.textContent = s
        }
      })
      cv_.setAttribute('aria-label', L.map((n) => n.textContent).join(', '))
    }
  }
  function shop() {
    const { f, id } = sel,
      S = sells(f),
      col = Graph.hue(id, f),
      end = lastDay(f),
      V = views(f, id),
      pick_ = () => (V[view_] ? view_ : S ? 'sales' : 'staff')
    let state = null
    const build = (open) => {
      state = open
      frame_(
        f.n,
        `${open ? tabs_(V, pick_()) : ''}<p class="cut"><b></b><span></span>${PLAY}</p>${plot()}${S ? '<div class="flow"><p></p><div><canvas></canvas><div></div><time></time></div></div>' : ''}${open ? '' : '<div class="fate"></div>'}<p class="cap"></p><div class="crew"></div>`,
      )
      switch_(null, (v) => (view_ = v))
      const sub = $('.dn_', sheet),
        B = $('.cut b', sheet),
        X = $('.cut span', sheet),
        cap = $('.cap', sheet),
        crew = $('.crew', sheet),
        cv_ = $('.his', sheet),
        g = fit(cv_),
        tick = reel(),
        line_ = Graph.bright(col),
        last = Math.min(end, T(id).steps - 1),
        parts = S ? split100(f, id) : null,
        fl = $('.flow', sheet),
        tall_ = cv_.offsetHeight,
        more_ = fl ? fl.offsetHeight + 12 : 0,
        room = (on) => {
          if (!fl || fl.hidden !== on) return
          fl.hidden = !on
          cv_.style.height = tall_ + (on ? 0 : more_) + 'px'
          Object.assign(g, fit(cv_))
          g.old = g.last = g.key = null
        },
        base = {
          col: line_,
          from: f.from_,
          to: last,
          start: f.from_ > 3 ? f.from_ : null,
          end: end < T(id).steps - 1 ? end : null,
        }
      g.canPeek = true
      Graph.hands(cv_, g, `${f.n}, week by week`)
      B.style.color = line_
      const put = (n, s) => {
        if (n.innerHTML !== s) n.innerHTML = s
      }
      page.upd = () => {
        const t = clock.t,
          k = stepOf(t),
          on = alive(f, k)
        if (on !== state) return build(on)
        tick()
        const key = on ? pick_() : S ? 'sales' : 'staff',
          v = V[key]
        room(key === 'sales')
        Graph.line(g, v.s, t, { ...base, ...v, key })
        Graph.spoken(cv_, t, on ? `${v.n} ${v.unit(v.s[k])}` : 'Not open')
        if (key === 'sales') parts?.(t)
        const team = T(id).hh.filter((h) => h.J[k] < NOT_WORKING && h.P.firms[h.J[k]] === f)
        if (on) {
          const j = k - f.from_,
            text = `${TRADES[f.k] || 'shop'}${{ s: ', struggling', g: ', hiring' }[f.z[j]] || ''}${S ? `. Sold ${money(val(f, 'rv', k) * grow(id))} last week` : ''}`
          put(sub, text[0].toUpperCase() + text.slice(1))
          put(B, v.big(k))
          put(X, v.say(k))
          put(
            cap,
            !team.length
              ? 'Nobody works here now'
              : key === 'staff'
                ? 'Tap anyone'
                : `${count_(many_(id, team.length))} staff. Tap anyone`,
          )
          faces(crew, team, id, (h, k) => months(run(h, k, (z, i) => z.J[i] === h.J[k])))
        } else if (k < f.from_) {
          put(sub, `Opens ${dated(f.from_)}`)
          put(B, '')
          put(X, 'Not here yet')
          $('.fate', sheet).innerHTML = ''
          put(cap, '')
          faces(crew, [], id)
        } else {
          put(sub, `Closed ${dated(end + 1)}`)
          let a = end
          const at = (z) => T(id).hh.filter((h) => h.J[z] < NOT_WORKING && h.P.firms[h.J[z]] === f)
          let men = at(a)
          while (!men.length && a > f.from_) men = at(--a)
          put(B, S ? '$' + Math.round(Math.max(...f.sh) * 100) : '')
          put(X, `of every $100 spent ${spent(f)}, at its best`)
          const G_ = { work: [], beach: [], ill: [], gone: [] }
          men.forEach((h) =>
            G_[h.J[k] < NOT_WORKING ? 'work' : h.J[k] === LOOKING ? 'beach' : h.J[k] === UNABLE ? 'ill' : 'gone'].push(
              h,
            ),
          )
          const n = men.length,
            bits = [
              ['work', 'in work', '#bfe6a4'],
              ['beach', 'out of work', '#fff1d2'],
              ['ill', 'too ill to work', SICK],
              ['gone', 'left town', '#9fb0b4'],
            ].filter((z) => G_[z[0]].length)
          $('.fate', sheet).innerHTML = n
            ? `<p>Where its last ${many_(id, n) === 1 ? 'worker is' : `${count_(many_(id, n))} staff are`} now</p><div>${bits.map(([z, w, c]) => `<span style="flex:${Math.max(G_[z].length, n * 0.24)}"><i style="background:${c}"></i><b>${count_(many_(id, G_[z].length))}</b> ${w}</span>`).join('')}</div>`
            : ''
          put(cap, '')
          faces(crew, men, id, (h, k) =>
            h.J[k] < NOT_WORKING
              ? h.P.firms[h.J[k]].n.split(' ')[0]
              : h.J[k] === LOOKING
                ? 'no job'
                : h.J[k] === UNABLE
                  ? 'ill'
                  : 'left',
          )
        }
      }
      upd()
    }
    build(alive(f, stepOf(clock.t)))
  }

  // the whole town, one thing at a time, with the same week in the other places under it
  let town_ = 'jobs'
  const month = (id, key) => ((month.c ||= {})[id + key] ||= series_(id, (k) => avg(id, key, weekOf(k))))
  const TOWN = {
    jobs: {
      n: 'Jobs',
      w: 'out',
      col: '#fdf0cf',
      unit: (v) => `${Math.round(v)} of 100`,
      say: () => 'of 100 want a job',
      big: (v) => Math.round(v),
    },
    pay: { n: 'Pay', w: 'pay', col: '#ffc05e', unit: money, say: () => 'a week, typical pay', big: money },
    food: { n: 'Food', w: 'pf', col: '#ef8f6c', unit: cents, say: () => 'average food price', big: cents },
    rent: {
      n: 'Rent',
      w: 'ph',
      col: '#c3a4ee',
      unit: cents,
      say: (id, t) =>
        `a week. ${((n) => (n ? `${count_(n)} ${n === 1 ? 'home' : 'homes'} behind` : 'Nobody behind'))(many_(id, avg(id, 'late', t, 1)))}`,
      big: cents,
    },
    saved: {
      n: 'Savings',
      w: 'mid',
      col: '#bfe6a4',
      unit: money,
      say: (id, t) => `middle household. Top tenth: ${money(avg(id, 'hi', t))}+`,
      big: money,
    },
    mood: {
      n: 'Mood',
      w: 'mood',
      col: '#f7c65c',
      unit: (v) => `${Math.round(v)} of 100`,
      full: 100,
      say: () => 'of 100, how life feels',
      big: (v) => Math.round(v),
    },
  }
  function town() {
    const { id } = sel
    frame_(
      `How ${P(id).name} is doing`,
      `${tabs_(TOWN, town_)}<p class="cut"><b></b><span></span>${PLAY}</p>${plot()}<p class="cap">Other places, same week</p><div class="cmp">${PLACES.map((p) => `<div class="${p.id === id ? 'me' : ''}"><span>${p.name}</span><i><s></s></i><b></b></div>`).join('')}</div>`,
    )
    switch_(null, (v) => (town_ = v))
    const B = $('.cut b', sheet),
      X = $('.cut span', sheet),
      cv_ = $('.his', sheet),
      g = fit(cv_),
      tick = reel(),
      rows = $$('.cmp div', sheet)
    g.canPeek = true
    Graph.hands(cv_, g, `${P(id).name}, week by week`)
    page.upd = () => {
      const t = clock.t,
        o = TOWN[town_],
        s = month(id, o.w),
        v = avg(id, o.w, t)
      tick()
      Graph.line(g, s, t, { ...o, key: town_ })
      Graph.spoken(cv_, t, o.unit(v))
      B.style.color = o.col
      const a = '' + o.big(v),
        b = o.say(id, t)
      if (B.textContent !== a) B.textContent = a
      if (X.textContent !== b) X.textContent = b
      // a place that is still on its way has an empty row until it is here
      const L = PLACES.map((p) => (T(p.id) ? avg(p.id, o.w, t) : null)),
        m = Math.max(...L, 1e-6)
      rows.forEach((n, i) => {
        const [, bar, val_] = n.children,
          s = L[i] == null ? '' : o.w === 'mood' || o.w === 'out' ? '' + Math.round(L[i]) : o.unit(L[i])
        bar.firstChild.style.width = (L[i] / m) * 100 + '%'
        bar.firstChild.style.background = i === PLACES.findIndex((p) => p.id === id) ? o.col : ''
        if (val_.textContent !== s) val_.textContent = s
      })
    }
    upd()
  }

  // the beach, the care garden, the tents, a home: a number out of everyone, five years of it, and the people themselves
  function group(o) {
    frame_(
      o.title,
      `<p class="cut"><b style="color:${o.col}"></b><span></span>${PLAY}</p>${plot()}<p class="cap"></p><div class="crew"></div>`,
    )
    const { id } = sel,
      sub = $('.dn_', sheet),
      B = $('.cut b', sheet),
      X = $('.cut span', sheet),
      cap = $('.cap', sheet),
      crew = $('.crew', sheet),
      cv_ = $('.his', sheet),
      g = fit(cv_),
      tick = reel(),
      series = Array.from({ length: T(id).steps }, (_, k) =>
        many_(
          id,
          folkOf(id).reduce((n, h) => n + (o.in(h, k) ? 1 : 0), 0),
        ),
      )
    const O = { key: o.title, col: o.col, unit: count_ }
    g.canPeek = true
    Graph.hands(cv_, g, `${o.title}, week by week`)
    let was = -1
    page.upd = () => {
      const t = clock.t,
        k = stepOf(t)
      tick()
      Graph.line(g, series, t, O)
      Graph.spoken(cv_, t, `${series[k]} people`)
      if (k === was) return
      was = k
      const L = folkOf(id).filter((h) => o.in(h, k)),
        W = new Map(L.map((h) => [h, run(h, k, o.in)]))
      L.sort((a, b) => W.get(b) - W.get(a))
      B.textContent = count_(series[k])
      X.textContent = o.text(L, k)
      sub.textContent = o.sub(k)
      cap.textContent = o.cap(L, k, W)
      faces(crew, L, id, o.word || ((h) => months(W.get(h))))
    }
    upd()
  }
  const mid_ = (a) => (a.length ? a[a.length >> 1] : 0)
  const beach = (id) =>
    group({
      title: 'Waiting for work',
      col: '#fdf0cf',
      in: (h, k) => h.J[k] === LOOKING,
      text: (L) => `of ${all_(id)} want a job`,
      sub: () => 'On the beach',
      cap: (L, k, W) =>
        L.length
          ? `Half have waited ${longer(Math.max(1, W.get(mid_(L))))} or more`
          : 'Everyone who can work has a job',
    })
  const care = (id) =>
    group({
      title: 'Care garden',
      col: SICK,
      in: (h, k) => h.J[k] === UNABLE,
      text: (L) => `of ${all_(id)} too ill to work`,
      sub: (k) => {
        const F = T(id).firms.filter((f) => f.k === 'Healthcare' && alive(f, k)),
          n = many_(
            id,
            F.reduce((a, f) => a + staff(f, k), 0),
          )
        return `${count_(n)} care staff`
      },
      cap: (L, k) => {
        const n = many_(
          id,
          folkOf(id)
            .filter((h) => h.J[k] < NOT_WORKING || h.J[k] === LOOKING)
            .filter((h) => h.he[k] < 50).length,
        )
        return `${count_(n)} more ${n === 1 ? 'is' : 'are'} poorly but up`
      },
    })
  const tents = (id) =>
    group({
      title: 'No home',
      col: '#f0a45a',
      in: (h, k) => h.noHome(k),
      text: () => `of ${all_(id)} have no home`,
      sub: () => 'Tents by the river',
      cap: (L, k) => {
        const n = many_(id, L.filter((h) => h.J[k] < NOT_WORKING).length),
          z = many_(id, L.filter((h) => h.J[k] === UNABLE).length)
        return [
          n ? `${count_(n)} ${n === 1 ? 'has' : 'have'} a job` : L.length ? 'Nobody has a job' : '',
          z ? `${count_(z)} too ill to work` : '',
        ]
          .filter(Boolean)
          .join(', ')
      },
    })
  function home() {
    const { home: i, id } = sel,
      I = Isle.isl[id],
      all = () =>
        I.folk
          .filter(
            (p) =>
              p.home === i &&
              p.i < Math.max(I.n, N(id)) &&
              !p.h.noHome(stepOf(clock.t)) &&
              p.h.J[stepOf(clock.t)] !== GONE,
          )
          .map((p) => p.h)
    frame_('A home', `<p class="cut"><b></b><span></span></p><p class="cap"></p><div class="crew"></div>`)
    const B = $('.cut b', sheet),
      X = $('.cut span', sheet),
      crew = $('.crew', sheet)
    page.upd = () => {
      const L = all(),
        k = stepOf(clock.t),
        rent = mid_(L.map((h) => h.rent).sort((a, b) => a - b))
      $('.dn_', sheet).textContent = L.length ? `Rent about ${money(rent)} a week` : 'Empty'
      B.textContent = L.length
      X.textContent = L.length === 1 ? 'household here' : 'households here'
      const l = L.filter((h) => h.late(k)).length
      $('.cap', sheet).textContent = l ? `${l} behind on rent` : L.length ? 'Nobody is behind on rent' : ''
      faces(crew, [...new Set(L)], id, (h, k) =>
        h.J[k] < NOT_WORKING ? 'in work' : h.J[k] === LOOKING ? 'no job' : 'ill',
      )
    }
    upd()
  }
  return {
    open: (z) =>
      z.town
        ? town()
        : z.h
          ? person()
          : z.f
            ? shop()
            : z.beach
              ? beach(z.id)
              : z.care
                ? care(z.id)
                : z.tents
                  ? tents(z.id)
                  : z.home != null
                    ? home()
                    : Hall.open(),
  }
}
