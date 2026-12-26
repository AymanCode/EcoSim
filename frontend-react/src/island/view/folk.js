// People. Everyone keeps the same build, hair, coat and favourite colour for as long as the town lives. The job adds work clothes on top; age, health and mood change how they carry themselves.
import { GONE, LOOKING, NOT_WORKING } from '../codes.js'
import { SEC_ } from './everyone.js'
import { HEALTH_COLORS, SICK, disc, hp, mixh, rnd, rr } from './kit.js'
import { clamp } from './core.js'

export let Folk = null
export const bootFolk = () => (Folk = build())
const build = () => {
  const SK = ['#f2cba8', '#e0ac82', '#b97f57', '#8a5a3c', '#6a4330'],
    HA = ['#2b2022', '#4d3226', '#7c4a2a', '#b8793f', '#1d1b20', '#93432c'],
    CO = [
      '#d9a12f',
      '#7a4a6e',
      '#3f7f7a',
      '#b9553a',
      '#3c5680',
      '#6f8344',
      '#e3d3b0',
      '#94323e',
      '#5b7fa6',
      '#c98a5a',
      '#4d4a5c',
      '#8c6bae',
    ],
    TR = ['#3b3a48', '#5a4a3c', '#2f4552', '#6c5a4e', '#4a5136'],
    SC = ['#f0d080', '#e8e0cf', '#c4574a', '#6db0a4', '#d98fb0', '#7f9ed6']
  const pickd = (id, n, a) => a[Math.floor(rnd(id * 1.37 + n * 17.3) * a.length)],
    looks = new Map()
  const look = (h) => {
    let l = looks.get(h.id)
    if (!l) {
      const r = (n) => rnd(h.id * 2.13 + n * 7.7)
      l = {
        skin: pickd(h.id, 1, SK),
        hair: pickd(h.id, 2, HA),
        coat: pickd(h.id, 3, CO),
        legs: pickd(h.id, 4, TR),
        scarf: r(5) < 0.42 ? pickd(h.id, 6, SC) : null,
        cut: Math.floor(r(7) * 7),
        wear: Math.floor(r(8) * 5),
        bag: r(9) < 0.3 ? 1 : r(9) < 0.45 ? 2 : 0,
        tall: 0.9 + r(10) * 0.16,
        wide: 0.86 + r(11) * 0.34,
        beard: r(12) < 0.24,
        specs: r(13) < 0.2,
        hat: r(14) < 0.16 ? 1 + Math.floor(r(15) * 2) : 0,
        gait: 0.8 + r(16) * 0.5,
      }
      if (l.cut > 3) l.beard = false
      looks.set(h.id, l)
    }
    return l
  }
  const line = (c, a, b, w, col) => {
      c.strokeStyle = col
      c.lineWidth = w
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(...a)
      c.lineTo(...b)
      c.stroke()
    },
    poly = (c, col, ...p) => {
      c.fillStyle = col
      c.beginPath()
      p.forEach((q, i) => (q.length === 4 ? c.quadraticCurveTo(...q) : i ? c.lineTo(...q) : c.moveTo(...q)))
      c.closePath()
      c.fill()
    }
  const WORK = {
    f: ['#fbf4e6', 'cap'],
    s: ['#3f4a56', 'belt'],
    c: ['#8fd3bd', 'tunic'],
    p: ['#f08a2c', 'vest'],
    h: ['#5b4a78', 'tie'],
  }
  // Drawn one unit tall, feet at (0,0), facing right.
  function body(c, h, k, step, still, big) {
    const L = look(h),
      v = hp(h, k),
      age = h.age + k / 13,
      m = h.m[k] / 100,
      code = h.J[k],
      sec = code < NOT_WORKING ? SEC_[h.P.firms[code].k] : null,
      w = WORK[sec],
      sw = still ? 0.05 : Math.sin(step),
      grey = clamp((age - 44) / 16, 0, 1),
      hair = grey > 0.05 ? mixh(L.hair, '#d9d4cc', Math.round(grey * 8) / 8) : L.hair,
      dark = mixh(L.coat, '#16121f', 0.28),
      lean = (v === 1 ? 0.2 : age > 57 ? 0.07 : 0) + (still ? 0 : 0.03),
      W = L.wide
    c.save()
    c.scale(1, L.tall)
    const hip = -0.47,
      leg = (s, col) => {
        const f = s * 0.17,
          ky = -0.24,
          up = still ? 0 : Math.max(0, -Math.cos(step + (s * sw < 0 ? Math.PI : 0))) * 0.03
        line(c, [s > 0 ? 0.035 : -0.035, hip], [f * 0.55 + 0.03, ky], 0.1, col)
        line(c, [f * 0.55 + 0.03, ky], [f, -0.035 - up], 0.085, col)
        line(c, [f - 0.01, -0.025 - up], [f + 0.065, -0.022 - up], 0.05, '#2a2028')
      }
    if (still) {
      leg(-0.32, mixh(L.legs, '#000000', 0.2))
      leg(0.3, L.legs)
    } else {
      leg(-sw, mixh(L.legs, '#000000', 0.22))
      leg(sw, L.legs)
    }
    c.translate(0, hip + 0.02)
    c.rotate(lean)
    c.translate(0, -hip - 0.02)
    const arm = (s, col) => {
      const a = still ? s * 0.12 : s * sw * 0.42
      const e = [Math.sin(a) * 0.16 + s * 0.02, -0.6],
        hd = [Math.sin(a * 1.25) * 0.28 + 0.02, -0.465]
      line(c, [0.0, -0.75], e, 0.082, col)
      line(c, e, hd, 0.07, col)
      disc(c, hd[0], hd[1] + 0.02, 0.036, L.skin)
      return hd
    }
    arm(-1, dark)
    const sh = 0.125 * W + 0.02,
      b = L.wear,
      hem = b === 0 ? -0.27 : b === 1 ? -0.24 : -0.42,
      fl = b === 1 ? 0.17 : b === 0 ? 0.145 : 0.115
    if (L.bag === 2) rr(c, -0.24, -0.74, 0.15, 0.26, 0.05, '#6b4a34')
    poly(c, L.coat, [-sh, -0.77], [0, -0.83, sh, -0.77], [fl * W, hem], [-fl * W - 0.01, hem])
    poly(c, dark, [-sh, -0.77], [-0.05, -0.8], [-0.055, hem], [-fl * W - 0.01, hem])
    if (b === 2) {
      c.fillStyle = mixh(L.coat, '#ffffff', 0.35)
      c.fillRect(-0.005, -0.77, 0.016, 0.34)
    }
    if (b === 3)
      for (const y of [-0.7, -0.62, -0.54]) {
        c.fillStyle = mixh(L.coat, '#ffffff', 0.3)
        c.fillRect(-sh, y, sh * 2, 0.022)
      }
    if (w) {
      const [col, kind] = w
      if (kind === 'cap') {
        poly(c, col, [-0.03, -0.72], [0.1, -0.72], [0.125 * W + 0.02, -0.34], [-0.07, -0.34])
        c.fillStyle = 'rgba(80,60,40,.18)'
        c.fillRect(-0.02, -0.5, 0.13, 0.012)
      }
      if (kind === 'tunic') {
        poly(c, col, [-sh - 0.004, -0.775], [0, -0.83, sh + 0.004, -0.775], [0.125 * W, -0.38], [-0.125 * W, -0.38])
        c.fillStyle = '#ffffff'
        c.fillRect(0.03, -0.68, 0.05, 0.016)
        c.fillRect(0.047, -0.697, 0.016, 0.05)
      }
      if (kind === 'vest') {
        poly(c, col, [-sh - 0.004, -0.775], [0, -0.82, sh + 0.004, -0.775], [0.12 * W, -0.46], [-0.12 * W, -0.46])
        c.fillStyle = '#fff2b8'
        c.fillRect(-0.12 * W, -0.6, 0.24 * W, 0.032)
      }
      if (kind === 'belt') {
        c.fillStyle = '#5a3a24'
        c.fillRect(-0.125 * W, -0.5, 0.25 * W, 0.042)
        c.fillRect(0.03, -0.49, 0.07, 0.1)
        poly(c, col, [-sh, -0.775], [-0.02, -0.8], [-0.03, -0.5], [-0.12 * W, -0.5])
      }
      if (kind === 'tie') {
        poly(c, '#f4efe4', [0, -0.8], [0.07, -0.79], [0.05, -0.6], [0.015, -0.6])
        line(c, [0.035, -0.78], [0.032, -0.62], 0.02, '#a13a3a')
      }
    }
    if (v === 1) {
      poly(
        c,
        HEALTH_COLORS[1],
        [-sh - 0.03, -0.72],
        [-0.03, -0.86, sh + 0.045, -0.75],
        [sh + 0.05, -0.55],
        [0, -0.47, -sh - 0.05, -0.53],
      )
      poly(c, mixh(HEALTH_COLORS[1], '#975800', 0.25), [-sh - 0.03, -0.72], [-0.05, -0.8], [-0.06, -0.5], [-sh - 0.05, -0.53])
    }
    const hd = arm(1, L.coat)
    if (v === 1) line(c, [hd[0] + 0.02, hd[1] - 0.02], [hd[0] + 0.1, 0.0], 0.022, '#7a5536')
    else if (L.bag === 1) {
      line(c, [-0.06, -0.76], [hd[0] * 0.4 - 0.04, -0.5], 0.014, '#4a3324')
      rr(c, hd[0] - 0.06, hd[1] + 0.02, 0.13, 0.11, 0.02, L.scarf || '#8a5a34')
    } else if (code === LOOKING) {
      c.save()
      c.translate(hd[0] + 0.02, hd[1])
      c.rotate(-0.2)
      c.fillStyle = '#fffaf0'
      c.fillRect(-0.02, -0.09, 0.1, 0.12)
      c.fillStyle = '#6d6a78'
      for (const y of [-0.07, -0.04, -0.01]) c.fillRect(-0.005, y, 0.065, 0.01)
      c.restore()
    }
    // head: lowered when mood is low
    c.translate(0.012, -0.8)
    c.rotate((1 - m) * 0.3 - 0.03)
    c.fillStyle = mixh(L.skin, '#3a1a18', 0.14)
    c.fillRect(-0.03, -0.03, 0.06, 0.06)
    const Y = -0.108,
      hr = 0.098
    if (L.cut === 4) {
      rr(c, -0.115, Y - 0.07, 0.13, 0.24, 0.06, hair)
    }
    if (L.cut === 5) disc(c, -0.115, Y - 0.06, 0.055, hair)
    if (L.cut === 6) disc(c, -0.02, Y - 0.035, 0.135, hair)
    c.fillStyle = L.skin
    c.beginPath()
    c.ellipse(0, Y, hr * 0.93, hr * 1.08, 0, 0, 7)
    c.fill()
    disc(c, hr * 0.93, Y + 0.012, 0.017, L.skin)
    if (v === 1) {
      c.fillStyle = 'rgba(255,255,255,.22)'
      c.beginPath()
      c.ellipse(0, Y, hr * 0.93, hr * 1.08, 0, 0, 7)
      c.fill()
    }
    if (L.beard) {
      c.fillStyle = hair
      c.beginPath()
      c.ellipse(0.012, Y + 0.055, 0.08, 0.06, 0, 0, Math.PI)
      c.fill()
    }
    if (big) {
      const q_ = m > 0.5 ? 1 : -1
      c.fillStyle = '#2a1c1c'
      for (const x of [0.018, 0.066]) {
        c.beginPath()
        c.ellipse(x, Y - 0.004, 0.0085, v === 1 ? 0.004 : 0.0125, 0, 0, 7)
        c.fill()
        line(
          c,
          [x - 0.014, Y - 0.032 + (q_ < 0 ? (x > 0.04 ? 0.002 : -0.004) : 0)],
          [x + 0.014, Y - 0.034 + (q_ < 0 ? (x > 0.04 ? -0.004 : 0.003) : 0)],
          0.008,
          hair,
        )
      }
      c.strokeStyle = mixh(L.skin, '#5a1f1c', 0.55)
      c.lineWidth = 0.009
      c.beginPath()
      c.moveTo(0.02, Y + 0.05 - q_ * 0.003)
      c.quadraticCurveTo(0.044, Y + 0.05 + q_ * 0.02 * Math.abs(m - 0.5) * 2, 0.066, Y + 0.048 - q_ * 0.003)
      c.stroke()
      if (m > 0.45 || v === 1) {
        c.fillStyle = 'rgba(224,96,84,.22)'
        c.beginPath()
        c.ellipse(0.0, Y + 0.03, 0.02, 0.013, 0, 0, 7)
        c.fill()
      }
    }
    c.fillStyle = hair
    c.beginPath()
    if (L.cut === 0) {
      c.ellipse(-0.008, Y - 0.025, hr * 1.02, hr * 1.02, 0, Math.PI * 0.93, Math.PI * 1.93)
    } else if (L.cut === 1) {
      c.ellipse(-0.02, Y - 0.03, hr * 1.12, hr * 1.08, -0.2, Math.PI * 0.86, Math.PI * 1.96)
    } else if (L.cut === 2) {
      c.ellipse(-0.03, Y - 0.01, hr * 0.98, hr * 1.08, 0, Math.PI * 0.7, Math.PI * 1.62)
    } else if (L.cut === 3) {
      for (let i = 0; i < 6; i++) {
        const a = Math.PI * (0.95 + i * 0.19)
        c.moveTo(Math.cos(a) * 0.085, Y - 0.02 + Math.sin(a) * 0.085)
        c.arc(Math.cos(a) * 0.085, Y - 0.02 + Math.sin(a) * 0.085, 0.042, 0, 7)
      }
    } else c.ellipse(-0.012, Y - 0.022, hr * 1.07, hr * 1.06, 0, Math.PI * 0.8, Math.PI * 1.95)
    c.fill()
    if (L.specs && big) {
      c.strokeStyle = '#2b2430'
      c.lineWidth = 0.008
      for (const x of [0.014, 0.068]) {
        c.beginPath()
        c.arc(x, Y - 0.002, 0.022, 0, 7)
        c.stroke()
      }
    }
    if (w?.[1] === 'cap') {
      c.fillStyle = '#fbf4e6'
      c.fillRect(-0.09, Y - 0.125, 0.17, 0.045)
      c.beginPath()
      c.ellipse(-0.005, Y - 0.14, 0.1, 0.055, 0, 0, 7)
      c.fill()
    } else if (w?.[1] === 'vest') {
      c.fillStyle = '#ffd24a'
      c.beginPath()
      c.ellipse(-0.002, Y - 0.055, 0.108, 0.085, 0, Math.PI, 0)
      c.fill()
      c.fillRect(-0.11, Y - 0.062, 0.25, 0.02)
    } else if (L.hat === 1) {
      c.fillStyle = dark
      c.beginPath()
      c.ellipse(-0.005, Y - 0.06, 0.102, 0.075, 0, Math.PI, 0)
      c.fill()
      c.fillRect(-0.1, Y - 0.07, 0.23, 0.02)
    } else if (L.hat === 2) {
      c.fillStyle = L.scarf || '#c9b07a'
      c.beginPath()
      c.ellipse(-0.004, Y - 0.045, 0.104, 0.1, 0, Math.PI, 0)
      c.fill()
      c.fillStyle = mixh(L.scarf || '#c9b07a', '#ffffff', 0.3)
      c.fillRect(-0.107, Y - 0.062, 0.208, 0.034)
    }
    c.rotate(-((1 - m) * 0.3 - 0.03))
    if (L.scarf && w?.[1] !== 'tunic' && v !== 1) {
      rr(c, -0.085, -0.035, 0.17, 0.055, 0.026, L.scarf)
      rr(c, -0.1 + (still ? 0 : sw * 0.01), -0.02, 0.05, 0.17, 0.02, mixh(L.scarf, '#000000', 0.14))
    }
    c.restore()
  }
  function lying(c, h, k, up) {
    const L = look(h),
      age = h.age + k / 13,
      grey = clamp((age - 44) / 16, 0, 1),
      hair = grey > 0.05 ? mixh(L.hair, '#d9d4cc', Math.round(grey * 8) / 8) : L.hair
    for (const x of [-0.5, 0.47]) rr(c, x, -0.2, 0.045, 0.2, 0.01, '#9a7a56')
    rr(c, -0.54, -0.25, 1.08, 0.08, 0.02, '#c7a57a')
    rr(c, -0.52, -0.33, 1.04, 0.1, 0.04, '#fbf6ec')
    rr(c, -0.5, -0.42, 0.24, 0.11, 0.045, '#ffffff')
    c.save()
    c.translate(-0.33, -0.43)
    disc(c, -0.02, -0.01, 0.115, hair)
    c.fillStyle = L.skin
    c.beginPath()
    c.ellipse(0.012, 0.008, 0.1, 0.092, 0, 0, 7)
    c.fill()
    c.restore()
    c.fillStyle = SICK
    c.beginPath()
    c.moveTo(-0.22, -0.27)
    c.quadraticCurveTo(-0.24, -0.5, -0.05, -0.47)
    c.quadraticCurveTo(0.22, -0.41, 0.5, -0.4)
    c.quadraticCurveTo(0.54, -0.38, 0.53, -0.25)
    c.closePath()
    c.fill()
    c.fillStyle = mixh(SICK, '#ffffff', 0.45)
    c.beginPath()
    c.moveTo(-0.22, -0.3)
    c.quadraticCurveTo(-0.24, -0.5, -0.05, -0.47)
    c.lineTo(-0.02, -0.28)
    c.closePath()
    c.fill()
  }
  return {
    look,
    draw(c, x, y, z, h, k, step = 0, still = true, big = z > 70) {
      if (h.J[k] === GONE) return
      c.save()
      c.translate(x, y)
      c.scale(z, z)
      hp(h, k) ? body(c, h, k, step, still, big) : lying(c, h, k)
      c.restore()
    },
  }
}
// Every small picture of a person on these two pages comes from here.
export function mini(c, x, y, z, h, k, step) {
  hp(h, k) ? Folk.draw(c, x, y, z, h, k, step, !step, z > 60) : Folk.draw(c, x, y, z * 0.82, h, k)
}
