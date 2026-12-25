// Every rule a leader has passed, down through its years. On the left is the beach where people wait for work: one person for every ten in a hundred, and the more who wait, the wider the sand.
// Each decision is a block that starts on the week it was made: how many were waiting, what the leader saw, and what it did. Scrolling moves time on the island.
import { $, $$, clamp, clock, decisionsOf, el, fit, lerp, low_, stepOf, when, wk } from './core.js'
import { Bot, disc, hp, rr } from './kit.js'
import { Hall } from './hall.js'
import { T } from './towns.js'
import { mini } from './folk.js'

export let Record = null
export const bootRecord = () => (Record = build())
const build = () => {
  const P = 93,
    SPAN = 26,
    ROWS = 3,
    ROW = P / ROWS,
    PIT = 11.6,
    SAND = 9,
    INK = '#fdf8ea',
    GOLD = '#f7cf6b',
    RED = '#ff7d66',
    LOOK = '#b9d2ff'
  // what each leader named as its reason, decision by decision, taken from its own words
  const WORD = {
    jobs: 'Need jobs',
    more: 'More jobs',
    prices: 'High prices',
    shops: 'Weak shops',
    bare: 'Bare shelves',
    cash: 'Cash falling',
    spare: 'Cash to spare',
    mood: 'Low mood',
  }
  const SAW = {
    halden: 'jobs|jobs|jobs|cash|cash|prices|jobs|jobs|shops|mood',
    verity: 'jobs bare|jobs prices|jobs spare|jobs spare|jobs prices|jobs mood|jobs mood|jobs prices|shops|more cash',
    quill: 'jobs shops|jobs bare|jobs prices|jobs bare|prices|jobs mood|jobs|jobs prices|shops|more shops',
    brack: 'jobs|prices|jobs|jobs|prices|jobs|jobs|shops|jobs|more shops',
    salt: 'shops prices|jobs spare|jobs|prices|cash|jobs|prices|jobs spare|prices|prices',
    L_builder: 'jobs shops|jobs shops|jobs bare|jobs|jobs|jobs mood|jobs cash|more cash|more mood|more prices',
    L_fire: 'jobs shops|jobs prices|jobs bare|jobs shops|jobs prices|cash|jobs prices|more mood|more|more spare',
    L_saver: 'jobs|jobs|jobs mood|jobs spare|prices|jobs|shops|jobs|jobs|shops',
  }
  const why = (id, i) => (SAW[id]?.split('|')[i] || '').split(' ').filter(Boolean)

  // ---- small drawings on a 32 by 32 square. One for each kind of rule, one for each reason
  const line = (c, pts, col, w = 2) => {
      c.strokeStyle = col
      c.lineWidth = w
      c.lineCap = c.lineJoin = 'round'
      c.beginPath()
      pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)))
      c.stroke()
    },
    poly = (c, pts, col) => {
      c.fillStyle = col
      c.beginPath()
      pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)))
      c.closePath()
      c.fill()
    }
  const coin = (c, x, y, r) => {
    disc(c, x, y, r, '#a86f16')
    disc(c, x, y - r * 0.1, r * 0.88, '#f7c440')
    c.strokeStyle = '#c98d22'
    c.lineWidth = r * 0.16
    c.beginPath()
    c.arc(x, y - r * 0.1, r * 0.5, 0, 7)
    c.stroke()
  }
  const shop = (c, x, y, w, on = true) => {
    const h = w * 0.62,
      s = w / 5
    rr(c, x, y - h, w, h, w * 0.05, on ? '#f3e3c6' : '#8d8894')
    rr(c, x + w * 0.56, y - h * 0.62, w * 0.26, h * 0.62, 1, on ? '#5a4132' : '#4b4653')
    rr(c, x + w * 0.14, y - h * 0.6, w * 0.3, h * 0.34, 1, on ? '#8cd0e0' : '#5f5a66')
    for (let i = 0; i < 5; i++)
      rr(
        c,
        x - w * 0.04 + i * s * 1.08,
        y - h * 1.3,
        s * 1.1,
        h * 0.46,
        [0, 0, s * 0.5, s * 0.5],
        i % 2 ? (on ? '#fff6e4' : '#77727f') : on ? '#e8644f' : '#5f5a66',
      )
  }
  const bust = (c, x, y, z, coat) => {
    rr(c, x - z * 0.42, y - z * 0.62, z * 0.84, z * 0.62, [z * 0.36, z * 0.36, z * 0.08, z * 0.08], coat)
    disc(c, x, y - z * 0.82, z * 0.3, '#e6b48a')
    c.fillStyle = '#4a3226'
    c.beginPath()
    c.arc(x, y - z * 0.86, z * 0.31, Math.PI, 0)
    c.fill()
  }
  const slice = (c) => {
    const x = 17,
      y = 14,
      r = 12,
      a = -1.45,
      b = -0.15
    c.fillStyle = '#a86f16'
    c.beginPath()
    c.moveTo(x, y + 1.6)
    c.arc(x, y + 1.6, r, b, a + Math.PI * 2)
    c.closePath()
    c.fill()
    c.fillStyle = '#f7c440'
    c.beginPath()
    c.moveTo(x, y)
    c.arc(x, y, r, b, a + Math.PI * 2)
    c.closePath()
    c.fill()
    c.fillStyle = RED
    c.beginPath()
    c.moveTo(x + 2.6, y - 2.6)
    c.arc(x + 2.6, y - 2.6, r * 0.98, a, b)
    c.closePath()
    c.fill()
  }
  const DRAW = {
    'Public jobs': (c) => {
      c.fillStyle = '#f7c440'
      c.beginPath()
      c.arc(16, 22, 11, Math.PI, 0)
      c.fill()
      rr(c, 13.4, 8.5, 5.2, 13, 2.2, '#ffe08a')
      rr(c, 7.4, 13.5, 2, 8, 1, '#d99a25')
      rr(c, 22.6, 13.5, 2, 8, 1, '#d99a25')
      rr(c, 2, 21, 28, 5, 2.5, '#e8ab30')
    },
    'Grocery card': (c) => {
      c.save()
      c.translate(21, 8)
      c.rotate(0.35)
      rr(c, -2.6, -7, 5.2, 16, 2.6, '#e9b769')
      c.restore()
      disc(c, 11, 9.5, 4.6, '#e8644f')
      for (const [x, y] of [
        [14, 5],
        [17.5, 7.5],
        [15.5, 10],
      ])
        disc(c, x, y, 3.2, '#5fbf7a')
      poly(
        c,
        [
          [6, 11],
          [26, 11],
          [24.6, 30],
          [7.4, 30],
        ],
        '#c8955c',
      )
      poly(
        c,
        [
          [6, 11],
          [26, 11],
          [25.7, 14.4],
          [6.3, 14.4],
        ],
        '#a97845',
      )
      rr(c, 11, 19, 10, 6.4, 1.2, '#fff6e4')
      rr(c, 11, 20.6, 10, 1.7, 0, '#3f8fa8')
    },
    'Weekly help': (c) => {
      rr(c, 2, 11, 25, 18, 2.4, '#fdf2d8')
      line(
        c,
        [
          [3.5, 13],
          [14.5, 21.5],
          [25.5, 13],
        ],
        '#c7a566',
        2,
      )
      coin(c, 23.5, 9.5, 7.2)
    },
    'Shop help': (c) => {
      shop(c, 2.5, 29, 23)
      coin(c, 24.8, 24, 6.8)
    },
    'Rescue fund': (c) => {
      c.lineWidth = 7
      c.strokeStyle = '#fff8ea'
      c.beginPath()
      c.arc(16, 16, 10.4, 0, 7)
      c.stroke()
      c.strokeStyle = '#ee5a45'
      for (let i = 0; i < 4; i++) {
        c.beginPath()
        c.lineCap = 'butt'
        c.arc(16, 16, 10.4, i * 1.571 + 0.42, i * 1.571 + 1.15)
        c.stroke()
      }
    },
    'Price cap': (c) => {
      rr(c, 1.5, 2, 29, 4.4, 2, RED)
      poly(
        c,
        [
          [16, 8.6],
          [25, 14.6],
          [25, 30],
          [7, 30],
          [7, 14.6],
        ],
        '#fff1cf',
      )
      disc(c, 16, 14, 1.9, '#0f3743')
      c.fillStyle = '#12303a'
      c.font = '700 13px "Figtree Variable"'
      c.textAlign = 'center'
      c.textBaseline = 'alphabetic'
      c.fillText('$', 16, 27.6)
    },
    'Tax on pay': (c) => {
      slice(c)
      bust(c, 7.5, 31, 13, LOOK)
    },
    'Tax on profits': (c) => {
      slice(c)
      shop(c, 1, 30.5, 14.5)
    },
    'Tax on new ideas': (c) => {
      slice(c)
      bulb(c, 7, 30, 0.62)
    },
    'Community life': (c) => {
      rr(c, 9, 15, 3.6, 14, 1, '#8a5a34')
      disc(c, 10.6, 10.5, 8.6, '#4fae6c')
      disc(c, 7.6, 8, 4.6, '#74cf8e')
      rr(c, 14.5, 18, 16, 2.6, 1, '#d99a58')
      rr(c, 14.5, 22.4, 16, 2.8, 1, '#e8ab68')
      rr(c, 16, 24, 2.2, 5.4, 0.6, '#6b4d36')
      rr(c, 27, 24, 2.2, 5.4, 0.6, '#6b4d36')
    },
    'Roads and tools': (c) => {
      poly(
        c,
        [
          [12, 3],
          [20, 3],
          [30, 29.5],
          [2, 29.5],
        ],
        '#7d8b92',
      )
      for (const [y, h, w] of [
        [5, 4, 1.2],
        [12, 5, 1.8],
        [21, 7, 2.6],
      ])
        rr(c, 16 - w / 2, y, w, h, 0.4, '#fff8ea')
      poly(
        c,
        [
          [24.5, 14],
          [30.4, 28],
          [18.6, 28],
        ],
        '#f58a3c',
      )
      poly(
        c,
        [
          [22.8, 18.2],
          [26.2, 18.2],
          [27.6, 21.6],
          [21.4, 21.6],
        ],
        '#fff8ea',
      )
      rr(c, 17, 27.4, 15, 2.8, 1, '#d96f24')
    },
    'Minimum wage': (c) => {
      rr(c, 2, 8, 28, 16, 2, '#7fcf94')
      c.strokeStyle = '#3d8a55'
      c.lineWidth = 1.6
      c.strokeRect(4.8, 10.8, 22.4, 10.4)
      disc(c, 16, 16, 4, '#3d8a55')
      rr(c, 1.5, 26.4, 29, 3.6, 1.6, GOLD)
    },
    'New technology': (c) => {
      for (let i = 0; i < 3; i++) {
        const p = 9.5 + i * 5
        rr(c, p, 3, 3, 26, 1, '#b9ccd0')
        rr(c, 3, p, 26, 3, 1, '#b9ccd0')
      }
      rr(c, 6.5, 6.5, 19, 19, 3, '#2f5f7a')
      rr(c, 11, 11, 10, 10, 2, '#7ff0d8')
    },
    none: (c) => Bot.draw(c, 16, 31, 29, 0, 1),
    jobs: (c) => bust(c, 16, 31, 27, LOOK),
    more: (c) => {
      bust(c, 16, 31, 27, '#ffe2b8')
      c.fillStyle = '#f7c440'
      c.beginPath()
      c.arc(16, 8, 9, Math.PI, 0)
      c.fill()
      rr(c, 4.5, 7, 23, 3.4, 1.6, '#e8ab30')
    },
    prices: (c) => {
      poly(
        c,
        [
          [12, 5],
          [22, 12],
          [22, 30],
          [2, 30],
          [2, 12],
        ],
        '#fff1cf',
      )
      disc(c, 12, 11.5, 2.2, '#0f3743')
      c.fillStyle = '#12303a'
      c.font = '700 15px "Figtree Variable"'
      c.textAlign = 'center'
      c.textBaseline = 'alphabetic'
      c.fillText('$', 12, 27)
      poly(
        c,
        [
          [25.5, 3],
          [32, 14],
          [19, 14],
        ],
        RED,
      )
    },
    shops: (c) => shop(c, 2.5, 29, 27, false),
    bare: (c) => {
      for (const y of [10, 20, 30]) rr(c, 2, y - 2.6, 28, 3, 1, '#d99a58')
      rr(c, 2, 2, 3, 28, 1, '#a97845')
      rr(c, 27, 2, 3, 28, 1, '#a97845')
      rr(c, 8, 11.6, 6, 5.8, 1, '#8cd0e0')
    },
    cash: (c) => {
      coin(c, 12, 18, 11)
      poly(
        c,
        [
          [25, 30],
          [31.5, 18],
          [18.5, 18],
        ],
        RED,
      )
    },
    spare: (c) => {
      for (let i = 0; i < 4; i++) {
        rr(c, 5, 23 - i * 6, 22, 7, 3, '#a86f16')
        rr(c, 5, 23 - i * 6, 22, 5, 2.5, '#f7c440')
      }
    },
    mood: (c) => {
      disc(c, 16, 17, 13, '#8fb4e8')
      disc(c, 11.5, 14, 2, '#12303a')
      disc(c, 20.5, 14, 2, '#12303a')
      c.strokeStyle = '#12303a'
      c.lineWidth = 2.4
      c.lineCap = 'round'
      c.beginPath()
      c.arc(16, 26, 6, Math.PI * 1.2, Math.PI * 1.8)
      c.stroke()
    },
  }
  function bulb(c, x, y, z) {
    c.save()
    c.translate(x, y)
    c.scale(z, z)
    disc(c, 0, -17, 10, '#ffe38a')
    rr(c, -4, -9, 8, 5, 1, '#ffe38a')
    rr(c, -4, -5, 8, 5, 1.5, '#b9ccd0')
    c.restore()
  }
  const paint = (cv_, k) => {
    const g = fit(cv_)
    g.c.scale(g.w / 32, g.h / 32)
    ;(DRAW[k] || DRAW.none)(g.c)
  }
  const says = (c) => (c.val ? `${c.short}: ${low_(c.val)}` : c.short)

  // ---- the road
  function open(host, id, tap) {
    const D = decisionsOf(id),
      T0 = D[0].t,
      y = (t) => ((t - T0) / SPAN) * P,
      edge = (w) => (wk(id, 'out', w) / 10) * PIT + SAND,
      tick = { n: 0, rows: [] }
    host.innerHTML = `<div class="hd5"><p><b>Want a job</b>of 100 people</p><time></time>${Hall.PLAY}</div><div class="road" tabindex="0" role="region" aria-label="Every rule, oldest first"><div></div></div>`
    const box = $('.road', host),
      road = box.firstChild,
      time = $('time', host),
      reel = Hall.reel()
    let last = null,
      wrote = 0,
      hold = false,
      was = -1
    const people = (w, n) => {
      const L = T(id).hh.filter((h) => h.s[stepOf(w)] === 'l' && hp(h, stepOf(w)))
      return Array.from({ length: n }, (_, i) => L[(i * 13 + Math.floor(w)) % Math.max(1, L.length)]).filter(Boolean)
    }
    const add = (i) => {
      const d = D[i],
        r = why(id, i),
        n = el(
          'button',
          'rul',
          `<b class="n5">${d.s.out}</b><span class="cau">${r.map((k) => `<canvas data-g="${k}"></canvas>${WORD[k]}`).join('')}</span><span class="did">${d.kept ? '<span><canvas data-g="none"></canvas><b>No change</b></span>' : d.list.map((c, j) => `<span><canvas data-g="${c.kind}"></canvas><b>${c.short}</b>${c.val ? `<em class="${c.flip || c.plain ? '' : c.b > c.a ? 'u' : 'd'}">${c.val}</em>` : ''}${d.odd && !j ? '<u class="od">!</u>' : ''}</span>`).join('')}</span>`,
        )
      n.style.top = y(d.t) + 'px'
      n.style.height = P + 'px'
      n.setAttribute(
        'aria-label',
        `${when(d.t)}. ${d.s.out} of 100 want a job. ${r.map((k) => WORD[k]).join(', ')}. ${d.kept ? 'No rule changed' : d.list.map(says).join(', ')}${d.odd ? '. Its words and its rule do not match' : ''}`,
      )
      n.onclick = () => tap(i)
      const cv_ = el('canvas', 'cr')
      cv_.style.cssText = `top:${y(d.t)}px;height:${P + 9}px`
      road.append(n, cv_)
      $$('[data-g]', n).forEach((z) => paint(z, z.dataset.g))
      tick.rows[i] = { d, n, cv_, g: fit(cv_), wk: -1 }
    }
    // one block of beach: sand as wide as the crowd, week by week, then the people on it. Drawn again only while its weeks are still being lived
    const walk = (R) => {
      const w1 = Math.min(clock.live, R.d.t + SPAN),
        key = Math.floor(w1 * 2)
      if (R.wk === key) return
      R.wk = key
      const c = R.g.c,
        W = (q) => Math.min(w1, R.d.t + (q / P) * SPAN),
        bot = Math.min(P, Math.ceil(((w1 - R.d.t + 0.01) / SPAN) * ROWS) * ROW),
        done = clock.live >= R.d.t + SPAN,
        side = (o) => {
          c.beginPath()
          c.moveTo(-40, 0)
          for (let q = 0; q <= bot + 0.01; q += 3) c.lineTo(edge(W(q)) + o + Math.sin((y(R.d.t) + q) * 0.21) * 1.3, q)
          if (!done) c.quadraticCurveTo(edge(w1) + o, bot + 4 + o, edge(w1) - 11, bot + 4 + o)
          c.lineTo(-40, done ? P : bot + 4 + o)
          c.closePath()
          c.fill()
        }
      c.save()
      c.clearRect(0, 0, R.g.w, R.g.h)
      c.translate(R.g.w - 94, 0)
      c.fillStyle = '#2f7f88'
      side(4)
      c.fillStyle = '#dcebe2'
      side(1.5)
      c.fillStyle = '#e2c894'
      side(0)
      for (let j = 0; j < ROWS; j++) {
        const w = R.d.t + (j * SPAN) / ROWS
        if (w > clock.live) break
        const v = (j ? wk(id, 'out', w) : R.d.s.out) / 10,
          foot = (j + 1) * ROW - 3
        const rest = v % 1,
          n = Math.max(v > 0.04 ? 1 : 0, Math.floor(v) + (rest > 0.3 ? 1 : 0))
        people(w, n).forEach((h, i) => {
          const part = v - i > 0.85 ? 1 : Math.max(0.45, v - i)
          c.save()
          if (part < 1) {
            c.beginPath()
            c.rect(i * PIT - 2, foot - ROW, 3 + PIT * part, ROW + 2)
            c.clip()
          }
          mini(c, i * PIT + 6, foot, 27, h, stepOf(w), h.id + i, LOOK)
          c.restore()
        })
      }
      c.restore()
    }
    const at = (t) => clamp((t - T0) / Math.max(1, clock.live - T0), 0, 1)
    box.addEventListener('pointerdown', () => (hold = true))
    for (const e of ['pointerup', 'pointercancel', 'pointerleave']) box.addEventListener(e, () => (hold = false))
    // our own scroll writes come back as events too: only a position we did not write is a finger
    box.addEventListener(
      'scroll',
      () => {
        const m = box.scrollHeight - box.clientHeight
        if (m < 2 || Math.abs(box.scrollTop - wrote) < 1.5) return
        wrote = box.scrollTop
        clock.set(lerp(T0, clock.live, clamp(box.scrollTop / m, 0, 1)), true)
        last = clock.t
      },
      { passive: true },
    )
    return () => {
      const t = clock.t
      while (tick.n < D.length && D[tick.n].t <= clock.live) add(tick.n++)
      const R = tick.rows,
        z = R.at(-1)
      if (z) {
        road.style.height = Math.max(y(z.d.t) + P, y(clock.live) + 8) + 'px'
        R.forEach(walk)
      }
      if (t !== last && !hold) {
        last = t
        wrote = at(t) * (box.scrollHeight - box.clientHeight)
        box.scrollTop = wrote
      }
      let i = R.length - 1
      while (i > 0 && R[i].d.t > t) i--
      if (i !== was) {
        R[was]?.n.classList.remove('now', 'pop')
        R[i]?.n.classList.add('now')
        if (was >= 0 && clock.on && i > was) R[i].n.classList.add('pop')
        was = i
      }
      const s = when(t).replace('y', 'Y')
      if (time.textContent !== s) time.textContent = s
      reel()
    }
  }
  return { open, says, why, WORD, DRAW, SAW }
}
