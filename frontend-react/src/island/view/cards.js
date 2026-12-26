// What opens when you touch something. Each thing answers for itself: a shop, a shop that closed, a person, a home, the beach, the care garden, the tents, the town hall.
import {
  $,
  $$,
  P,
  RM,
  avg,
  busiest,
  clock,
  doing,
  el,
  esc,
  fit,
  folkOf,
  grow,
  money,
  route,
  SETTLED,
  stepF,
  stepOf,
  when,
  yearWeek,
} from './core.js'
import { FID, T, towns } from './towns.js'
import { hasNoHome, howMany, isGone, lasted, lastHere, lively, series, version, who, worksIn } from './readings.js'
import { frame, onClose } from './lease.js'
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
  householdValue,
  saved,
  sel,
  sells,
  sheet,
  show,
  shut,
  spent,
  staff,
  story,
  upd,
  wide,
} from './kit.js'
import { Hall } from './hall.js'
import { Isle } from './isle.js'
import { PLACES, need } from './recorded.js'

export let Cards = null
export const bootCards = () => (Cards = build())
const build = () => {
  // an open card follows its town: it is brought up to date when weeks arrive, also while the clock stands still
  onClose(
    towns.on((what, id) => {
      if (what === 'remove') return sel?.id === id && shut()
      if (what === 'grew' && sel) frame(() => sel && T(sel.id) && upd?.())
    }),
  )
  const N = (id) => T(id).hh.length,
    here_ = (id, k) =>
      T(id).recorded ? folkOf(id).length : howMany(id, k, (F, q) => !isGone(F, q), folkOf(id).length),
    all_ = (id, k) => Math.round(here_(id, k) * grow(id)).toLocaleString('en-US'),
    stamp = (id, k) => `${k}|${version(id)}`,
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
  const shopOf = (h, k) => (h.J[k] < NOT_WORKING ? h.P.firms[h.J[k]] : null)
  // a row of people to touch, each with a word underneath. False when some could not be drawn yet
  const faces = (host, list, id, word, max = 30) => {
    const men = (host.men ||= new Map()),
      now_ = list.slice(0, max)
    let all = true
    for (const [h, b] of men)
      if (!now_.includes(h)) {
        b.remove()
        men.delete(h)
      }
    now_.forEach((h, i) => {
      const k = stepOf(clock.t),
        sig = [hp(h, k), h.J[k], (h.m[k] / 25) | 0].join()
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
        if (!b.offsetWidth) return (all = false)
        b.sig = sig
        const g = (b.g_ ||= fit($('canvas', b)))
        g.c.clearRect(0, 0, g.w, g.h)
        hp(h, k)
          ? Folk.draw(g.c, g.w / 2, g.h - 4, g.h - 10, h, k, 0.5, true, false)
          : Folk.draw(g.c, g.w / 2, g.h - 3, 40, h, k)
      }
    })
    host.style.display = list.length ? '' : 'none'
    return all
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
  const frame_ = (title, body) => show(head(esc(title), '<span class="dn_"></span>') + body)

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
    let seen_ = '',
      tale = ''
    page.upd = () => {
      const t = clock.t,
        now_ = stepOf(t),
        // somebody who left the town keeps the numbers they left with
        k = T(id).recorded ? now_ : Math.max(0, lastHere(h, now_)),
        left = k !== now_,
        t_ = left ? weekOf(k) : t,
        m = householdValue(h, 'm', t_),
        v = hp(h, k),
        sv = left ? h.c[k] : saved(h, t)
      tick()
      const now2 = stamp(id, now_)
      if (seen_ !== now2) {
        seen_ = now2
        const f = shopOf(h, k)
        sub.textContent = left
          ? `Left town ${dated(k + 1)}`
          : `${Math.floor(h.age + k / 13)}, ${v && f ? `works at ${f.n}` : doing(h, t)}${h.noHome(k) ? ', no home' : ''}`
        const owe = h.owe[k] * (T(id).recorded ? 2 : 1)
        tale = left
          ? 'These are the last numbers from before they left.'
          : story(h, id, t) + (owe ? ` Owes ${money(owe)} in rent.` : '')
      }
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
      } else if (cap.textContent !== tale) cap.textContent = tale
      Graph.person(g, h, id, t, short())
      Graph.spoken(cv_, t, `${W[0]} saved, health ${W[1]}, mood ${W[2]}, ${paid ? W[3] + ' a week' : 'no job'}`)
      bi.textContent = app.inside ? 'Back outside' : 'See their home'
      bi.disabled = (left || h.noHome(k)) && !app.inside
    }
    upd()
    bi.onclick = () => {
      app.enter(!app.inside)
      upd()
    }
    $('.nx', sheet).onclick = () => {
      const L = T(id).recorded ? busiest(id) : lively(id),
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
    cents = (v) => '$' + (v >= 100 ? Math.round(v) : v.toFixed(2)),
    count_ = (v) => Math.round(v).toLocaleString('en-US'),
    kinds = (f) => (f.k === 'Food' ? 'food shop' : 'service shop')
  function views(f, id) {
    const S = sells(f),
      m_ = grow(id),
      near_ = T(id).firms.filter((z) => z !== f && z.k === f.k),
      old =
        S &&
        series(id, (k) => {
          let a = 0,
            b = 0
          for (const z of near_)
            if (alive(z, k)) {
              a += z.sh[k] * val(z, 'pr', k)
              b += z.sh[k]
            }
          return b ? a / b : 0
        })(),
      V = {}
    if (S)
      V.sales = {
        n: 'Sales',
        s: series(id, (k) => f.sh[k])(),
        unit: Graph.dollars,
        big: (k) => (f.sh[k] < 0.005 ? '<$1' : Graph.dollars(f.sh[k])),
        say: (k) => `of every $100 spent ${spent(f)}`,
      }
    if (f.k !== 'PublicWorks')
      V.price = {
        n: f.k === 'Housing' ? 'Rent' : 'Price',
        s: series(id, (k) => val(f, 'pr', k))(),
        unit: cents,
        others: old?.some((v) => v > 0) ? old : null,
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
      s: series(id, (k) => val(f, 'cash', k) * m_)(),
      unit: money,
      big: (k) => money(val(f, 'cash', k) * m_),
      say: (k) => {
        const p = val(f, 'pf', k) * m_
        return `in the bank. ${Math.abs(p) < 0.5 ? 'Broke even' : `${p > 0 ? 'Made' : 'Lost'} ${money(Math.abs(p))}`} last week`
      },
    }
    V.staff = {
      n: 'Staff',
      s: series(id, (k) => many_(id, staff(f, k)))(),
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
    const end = stepOf(clock.live),
      K = [Math.min(5, end), stepOf(clock.t), end]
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
      cv_ = $('canvas', host),
      ul = $(':scope > div > div', host),
      day = $('time', host)
    $('p', host).textContent = `Where every $100 ${spent(f)} goes`
    const g = fit(cv_)
    let R, who, L
    const name = () => {
      who = [f, ...R]
      ul.innerHTML = [...who, null]
        .map((z, i) =>
          !z
            ? '<span><b></b><em></em></span>'
            : i
              ? `<button data-f="${z.id}"><b></b><em>${esc(z.n)}</em></button>`
              : `<span class="me"><b></b><em>${esc(z.n)}</em></span>`,
        )
        .reverse()
        .join('')
      $$('button', ul).forEach((b) => (b.onclick = () => dig({ f: FID[id][b.dataset.f], id })))
      L = [...ul.children].reverse()
    }
    R = rivals_(f, id)
    name()
    cv_.setAttribute('role', 'img')
    // a rival that has grown past all the ones shown takes its place among them
    const passed = () => {
      const k = T(id).k,
        big = Math.max(0, ...R.map((z) => z.sh[k] || 0))
      return T(id).firms.some((z) => z.k === f.k && !who.includes(z) && alive(z, k) && z.sh[k] > Math.max(0.01, big))
    }
    let seen_ = version(id)
    return (t) => {
      if (seen_ !== version(id)) {
        seen_ = version(id)
        if (passed()) {
          R = rivals_(f, id)
          name()
        }
      }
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
        if (i && z) n.disabled = z.from_ > k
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
      pick_ = () => (V[view_] ? view_ : S ? 'sales' : 'staff')
    let state = null,
      V = views(f, id),
      end = lastDay(f),
      seen_ = version(id)
    const build = (open) => {
      // it opened or closed while its card was open: the same card, at the same place, with what there is to say now
      const again = state !== null,
        down = sheet.scrollTop,
        held = again && $('.pl', sheet) === document.activeElement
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
        base = () => {
          const over = end < T(id).k
          return {
            col: line_,
            from: f.from_,
            to: over ? end : T(id).steps - 1,
            start: f.from_ > 3 ? f.from_ : null,
            end: over ? end : null,
          }
        }
      let told = ''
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
        if (seen_ !== version(id)) {
          seen_ = version(id)
          V = views(f, id)
          end = lastDay(f)
        }
        if (on !== state) return build(on)
        tick()
        const key = on ? pick_() : S ? 'sales' : 'staff',
          v = V[key]
        // how the money was split says nothing yet in a town's first weeks
        const split = key === 'sales' && stepF(t) > 2.2
        room(split)
        Graph.line(g, v.s, t, { ...base(), ...v, key })
        Graph.spoken(cv_, t, on ? `${v.n} ${v.unit(v.s[k])}` : 'Not open')
        if (split) parts?.(t)
        // the words and the people change with a reading, not with every frame
        const now_ = stamp(id, k) + key
        if (told === now_) return
        const { hh, firms } = T(id),
          job = firms.indexOf(f),
          at = (z) => who(id, z, (F, q) => F.J[q] === job).map((i) => hh[i])
        let drawn = true
        if (on) {
          const j = k - f.from_,
            team = at(k),
            fresh = !T(id).recorded && f.from_ > 0 && j < 3 ? 'new ' : '',
            text = `${fresh}${TRADES[f.k] || 'shop'}${{ s: ', struggling', g: ', hiring' }[f.z[j]] || ''}${S ? `. Sold ${money(val(f, 'rv', k) * grow(id))} last week` : ''}`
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
          drawn = faces(crew, team, id, (h, k) => months(lasted(h, k, (F, q) => F.J[q] === job)))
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
          drawn = faces(crew, men, id, (h, k) =>
            h.J[k] < NOT_WORKING
              ? h.P.firms[h.J[k]].n.split(' ')[0]
              : h.J[k] === LOOKING
                ? 'no job'
                : h.J[k] === UNABLE
                  ? 'ill'
                  : 'left',
          )
        }
        if (drawn) told = now_
      }
      upd()
      if (!again) return
      sheet.scrollTop = down
      if (held) $('.pl', sheet).focus()
      if (!RM) $('.fate', sheet)?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 })
    }
    build(alive(f, stepOf(clock.t)))
  }

  // the whole town, one thing at a time, with the same week in the other places under it
  let town_ = 'jobs'
  const month = (id, key) => series(id, (k) => avg(id, key, weekOf(k)))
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
    const { id } = sel,
      mine = PLACES.some((p) => p.id === id) ? [] : [{ id, name: P(id).name }],
      ROWS = [...mine, ...PLACES],
      name = (p) => (T(id).recorded ? p.name : esc(p.name)),
      S = {}
    frame_(
      `How ${P(id).name} is doing`,
      `${tabs_(TOWN, town_)}<p class="cut"><b></b><span></span>${PLAY}</p>${plot()}<p class="cap"></p><div class="cmp${mine.length ? ' named' : ''}">${ROWS.map((p) => `<div class="${p.id === id ? 'me' : ''}"><span>${name(p)}</span><i><s></s></i><b></b></div>`).join('')}</div>`,
    )
    // the other places come with their files; each fills its row as it arrives
    for (const p of PLACES)
      if (!T(p.id))
        need(p.id).then(
          () => sel?.town && sel.id === id && upd?.(),
          () => {},
        )
    switch_(null, (v) => (town_ = v))
    const B = $('.cut b', sheet),
      X = $('.cut span', sheet),
      cv_ = $('.his', sheet),
      g = fit(cv_),
      tick = reel(),
      cap = $('.cap', sheet),
      list = $('.cmp', sheet),
      rows = [...list.children]
    g.canPeek = true
    Graph.hands(cv_, g, `${P(id).name}, week by week`)
    page.upd = () => {
      const t = clock.t,
        o = TOWN[town_],
        s = (S[o.w] ||= month(id, o.w))(),
        v = avg(id, o.w, t)
      tick()
      Graph.line(g, s, t, { ...o, key: town_, id, of: (z) => month(z, o.w)() })
      Graph.spoken(cv_, t, o.unit(v))
      B.style.color = o.col
      const a = '' + o.big(v),
        b = o.say(id, t)
      if (B.textContent !== a) B.textContent = a
      if (X.textContent !== b) X.textContent = b
      // a recorded place has five years; a longer run is set beside the last week it has
      const end = Math.min(...PLACES.map((p) => T(p.id)?.live ?? Infinity)),
        early = mine.length > 0 && t < SETTLED,
        c_ = early
          ? `Other places join in week ${SETTLED + 1}`
          : t > end + 1
            ? `Other places, end of year ${yearWeek(end).y}`
            : 'Other places, same week'
      if (cap.textContent !== c_) cap.textContent = c_
      list.hidden = early
      if (early) return
      const L = ROWS.map((p) => (T(p.id) ? avg(p.id, o.w, Math.min(t, T(p.id).live)) : null)),
        m = Math.max(...L, 1e-6)
      rows.forEach((n, i) => {
        const [, bar, val_] = n.children
        n.classList.toggle('wait', L[i] == null)
        if (L[i] == null) return
        const s = o.w === 'mood' || o.w === 'out' ? '' + Math.round(L[i]) : o.unit(L[i])
        bar.firstChild.style.width = (L[i] / m) * 100 + '%'
        bar.firstChild.style.background = ROWS[i].id === id ? o.col : ''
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
      most = folkOf(id).length,
      counts = series(id, (k) => many_(id, howMany(id, k, o.in, most)))
    const O = {
      key: o.title,
      col: o.col,
      unit: count_,
      id,
      of: (z) => series(z, (k) => many_(z, howMany(z, k, o.in, folkOf(z).length)))(),
    }
    g.canPeek = true
    Graph.hands(cv_, g, `${o.title}, week by week`)
    let was = ''
    page.upd = () => {
      const t = clock.t,
        k = stepOf(t),
        now_ = stamp(id, k),
        series = counts()
      tick()
      Graph.line(g, series, t, O)
      Graph.spoken(cv_, t, `${series[k]} people`)
      if (now_ === was) return
      const L = who(id, k, o.in, most).map((i) => T(id).hh[i]),
        W = new Map(L.map((h) => [h, lasted(h, k, o.in)]))
      L.sort((a, b) => W.get(b) - W.get(a))
      B.textContent = count_(series[k])
      X.textContent = o.text(L, k)
      sub.textContent = o.sub(k)
      cap.textContent = o.cap(L, k, W)
      if (faces(crew, L, id, o.word || ((h) => months(W.get(h))))) was = now_
    }
    upd()
  }
  const mid_ = (a) => (a.length ? a[a.length >> 1] : 0)
  const beach = (id) =>
    group({
      title: 'Waiting for work',
      col: '#fdf0cf',
      in: (F, q) => F.J[q] === LOOKING,
      text: (L, k) => `of ${all_(id, k)} want a job`,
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
      in: (F, q) => F.J[q] === UNABLE,
      text: (L, k) => `of ${all_(id, k)} too ill to work`,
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
          howMany(id, k, (F, q) => (worksIn(F, q) || F.J[q] === LOOKING) && F.E[q] < 50, folkOf(id).length),
        )
        return `${count_(n)} more ${n === 1 ? 'is' : 'are'} poorly but up`
      },
    })
  const tents = (id) =>
    group({
      title: 'No home',
      col: '#f0a45a',
      in: (F, q) => hasNoHome(F, q) && !isGone(F, q),
      text: (L, k) => `of ${all_(id, k)} have no home`,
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
      all = () => {
        const I = Isle.isl[id]
        return (I?.folk || [])
          .filter(
            (p) =>
              p.home === i &&
              p.i < Math.max(I.n, N(id)) &&
              !p.h.noHome(stepOf(clock.t)) &&
              p.h.J[stepOf(clock.t)] !== GONE,
          )
          .map((p) => p.h)
      }
    let told = '',
      next = 0
    frame_('A home', `<p class="cut"><b></b><span></span></p><p class="cap"></p><div class="crew"></div>`)
    const B = $('.cut b', sheet),
      X = $('.cut span', sheet),
      crew = $('.crew', sheet)
    page.upd = () => {
      // people move in and out a little after a reading lands, so look again now and then, not on every frame
      const now_ = stamp(id, stepOf(clock.t))
      if (now_ === told && performance.now() < next) return
      next = performance.now() + 500
      const L = all(),
        k = stepOf(clock.t),
        rent = mid_(L.map((h) => h.rentAt?.(k) ?? h.rent).sort((a, b) => a - b))
      $('.dn_', sheet).textContent = L.length ? `Rent about ${money(rent)} a week` : 'Empty'
      B.textContent = L.length
      X.textContent = L.length === 1 ? 'household here' : 'households here'
      const l = L.filter((h) => h.late(k)).length
      $('.cap', sheet).textContent = l ? `${l} behind on rent` : L.length ? 'Nobody is behind on rent' : ''
      if (
        faces(crew, [...new Set(L)], id, (h, k) =>
          h.J[k] < NOT_WORKING ? 'in work' : h.J[k] === LOOKING ? 'no job' : 'ill',
        )
      )
        told = now_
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
