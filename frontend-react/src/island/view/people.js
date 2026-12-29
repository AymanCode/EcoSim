// People as small solid figures. One shape, bent at hip, knee, shoulder, elbow and neck by the graphics card, so a crowd of thousands costs one drawing.
// Feet are planted: a foot on the ground stays where it is until it is lifted, because each step is worked out from the ground covered.
import { NOT_WORKING } from '../codes.js'
import { SEC_ } from './everyone.js'
import { Folk } from './folk.js'
import { GX } from './gl.js'
import { clamp, lerp } from './core.js'
import { hp, mixh, rnd } from './kit.js'
import { HEALTH_GLSL } from './health.js'

export let People = null
export const bootPeople = () => (People = build())
const build = () => {
  const { gl } = GX,
    V3 = (x, y, z) => [x, y, z]
  const B = { torso: 0, head: 1, thigh: 2, shin: 3, foot: 4, arm: 5, fore: 6, hem: 7, root: 8, wheel: 9 },
    C = {
      skin: 0,
      hair: 1,
      coat: 2,
      legs: 3,
      shoe: 4,
      trim: 5,
      dark: 6,
      white: 7,
      kit: 8,
      eye: 9,
      shawl: 10,
      wood: 11,
      metal: 12,
      mouth: 13,
      brow: 14,
      cheek: 15,
    }
  // what a person can wear or carry; each is one bit
  const W = [
      'crop',
      'sweep',
      'bob',
      'long',
      'bun',
      'curl',
      'ring',
      'beard',
      'longcoat',
      'skirt',
      'scarf',
      'pack',
      'specs',
      'beanie',
      'cap',
      'baker',
      'apron',
      'vest',
      'helmet',
      'tunic',
      'belt',
      'tie',
      'shawl',
      'bag',
      'crate',
      'hoe',
      'paper',
      'stick',
      'bike',
      'brim',
    ],
    BIT = Object.fromEntries(W.map((n, i) => [n, 1 << i]))
  const rad = (d) => (d * Math.PI) / 180
  function mesh(q) {
    // q: 1 up close, .5 in between, 0 far away
    const P = [],
      I = [],
      add = (rows, cols, fn, o) => {
        if (!q && o.g && !keepFar[o.g]) return
        const { b = 0, c = 2, g = '', s = 0, wrap = true, flip = false } = o,
          n = cols + (wrap ? 0 : 1),
          at = []
        for (let i = 0; i <= rows; i++) for (let j = 0; j < n; j++) at.push(fn(i / rows, j / cols))
        const G = (i, j) =>
            at[Math.max(0, Math.min(rows, i)) * n + (wrap ? (j + n) % n : Math.max(0, Math.min(n - 1, j)))],
          base = P.length / 10
        for (let i = 0; i <= rows; i++)
          for (let j = 0; j < n; j++) {
            const p = G(i, j),
              u = GX.sub(G(i + 1, j), G(i - 1, j)),
              v = GX.sub(G(i, j + 1), G(i, j - 1))
            let N = GX.cross(u, v)
            if (GX.len(N) < 1e-9) {
              const a = G(i ? i - 1 : 1, j),
                m = [0, 0, 0]
              for (let z = 0; z < n; z++) {
                const w = G(i ? i - 1 : 1, z)
                m[0] += w[0] / n
                m[1] += w[1] / n
                m[2] += w[2] / n
              }
              N = GX.sub(p, m)
              if (Math.abs(N[1]) > 1e-5) N = [0, N[1], 0]
            } else if (flip) N = GX.mul(N, -1)
            N = GX.norm(N)
            P.push(...p, ...N, b, c, g ? W.indexOf(g) + 1 : 0, s)
          }
        for (let i = 0; i < rows; i++)
          for (let j = 0; j < cols; j++) {
            const a = base + i * n + j,
              d = base + i * n + ((j + 1) % (wrap ? n : 1e9)),
              e = a + n,
              f = d + n
            I.push(a, e, d, d, e, f)
          }
      }
    const keepFar = { longcoat: 1, shawl: 1, bike: 1, crate: 1, baker: 1, helmet: 1, crop: 1 },
      hi = q >= 1,
      md = q >= 0.5,
      K = (a, b, c) => (hi ? a : md ? b : c),
      TAU = Math.PI * 2
    // a stack of oval rings: [y, half width, half depth, forward]
    const stack = (R, o, seg = K(12, 7, 4), cx = 0) => {
      const r = q ? R : R.filter((_, i) => i === 0 || i === R.length - 1 || R[i][4])
      add(
        r.length - 1,
        seg,
        (u, v) => {
          const [y, a, d, z = 0] = r[Math.round(u * (r.length - 1))],
            t = v * TAU
          return [cx + Math.sin(t) * a, y, z + Math.cos(t) * d]
        },
        { flip: r[0][0] < r.at(-1)[0], ...o },
      )
    }
    const ball = (x, y, z, a, b_, d, o, r = K(5, 3, 2), s = K(8, 5, 4)) =>
      add(
        r,
        s,
        (u, v) => {
          const e = Math.PI * u,
            t = v * TAU
          return [x + Math.sin(e) * Math.sin(t) * a, y + Math.cos(e) * b_, z + Math.sin(e) * Math.cos(t) * d]
        },
        o,
      )
    const box = (x, y, z, w, h, d, o, ry = 0) => {
      const c = Math.cos(ry),
        s = Math.sin(ry),
        T = (a, b_, e) => [
          x + ((a * w) / 2) * c + ((e * d) / 2) * s,
          y + (b_ * h) / 2,
          z - ((a * w) / 2) * s + ((e * d) / 2) * c,
        ]
      for (const [p, u, v] of [
        [
          [0, 0, 1],
          [1, 0, 0],
          [0, 1, 0],
        ],
        [
          [0, 0, -1],
          [-1, 0, 0],
          [0, 1, 0],
        ],
        [
          [1, 0, 0],
          [0, 0, -1],
          [0, 1, 0],
        ],
        [
          [-1, 0, 0],
          [0, 0, 1],
          [0, 1, 0],
        ],
        [
          [0, 1, 0],
          [1, 0, 0],
          [0, 0, -1],
        ],
        [
          [0, -1, 0],
          [1, 0, 0],
          [0, 0, 1],
        ],
      ])
        add(1, 1, (i, j) => T(...[0, 1, 2].map((n) => p[n] + u[n] * (j * 2 - 1) + v[n] * (i * 2 - 1))), {
          ...o,
          wrap: false,
          flip: true,
        })
    }
    // cloth or hair over the head: from the crown down to a hairline that depends on the side
    const HY = 0.905,
      shell = (k, line, o, top = 90, fat = 1, seg = K(15, 8, 5), rows = K(6, 3, 1), dy = 0) =>
        add(
          rows,
          seg,
          (u, v) => {
            const t = v * TAU - Math.PI,
              a = (Math.abs(t) * 180) / Math.PI,
              e = rad(top + (line(a, t) - top) * u),
              r =
                (u > 0.97 ? 0.985 : 1) *
                (typeof k === 'function' ? (u ? lerp(k(0, 0, 0), k(u, a, t), Math.min(1, u * 2.2)) : k(0, 0, 0)) : k)
            return [
              Math.cos(e) * Math.sin(t) * 0.09 * r,
              HY + dy + Math.sin(e) * 0.106 * r * fat,
              Math.cos(e) * Math.cos(t) * 0.096 * r - 0.004,
            ]
          },
          { b: B.head, c: C.hair, ...o },
        )
    const mix3 = (a, f, s, b) => (a < 90 ? f + (s - f) * (a / 90) ** 1.6 : s + (b - s) * ((a - 90) / 90))

    // ---- legs and shoes
    for (const s of [-1, 1]) {
      const x = s * 0.05
      stack(
        [
          [0.49, 0.054, 0.06, 0],
          [0.4, 0.054, 0.058, 0.003, 1],
          [0.32, 0.046, 0.05, 0.004],
          [0.25, 0.041, 0.044, 0.004],
        ],
        { b: B.thigh, c: C.legs, s },
        K(9, 5, 3),
        x,
      )
      stack(
        [
          [0.27, 0.04, 0.043, 0.004],
          [0.2, 0.041, 0.045, -0.004],
          [0.11, 0.034, 0.037, -0.002],
          [q ? 0.052 : 0.0, 0.035, 0.038, 0],
        ],
        { b: B.shin, c: C.legs, s },
        K(9, 5, 3),
        x,
      )
      if (q)
        add(
          K(5, 3, 2),
          K(9, 6, 4),
          (u, v) => {
            const e = Math.PI * u,
              t = v * TAU,
              y = 0.03 + Math.cos(e) * 0.034
            return [
              x + Math.sin(e) * Math.sin(t) * 0.037,
              Math.max(0, y) + (Math.cos(t) < -0.2 ? 0.004 : 0),
              0.026 + Math.sin(e) * Math.cos(t) * 0.074,
            ]
          },
          { b: B.foot, c: C.shoe, s },
        )
    }
    // ---- body
    stack(
      [
        [0.42, 0.088, 0.07],
        [0.47, 0.1, 0.076],
        [0.55, 0.094, 0.07],
        [0.63, 0.106, 0.076],
        [0.7, 0.119, 0.079, 0.002, 1],
        [0.75, 0.118, 0.073, 0],
        [0.778, 0.096, 0.062, 0],
        [0.795, 0.05, 0.046, 0],
      ],
      { b: B.torso, c: C.coat },
      K(14, 8, 5),
    )
    if (q)
      stack(
        [
          [0.77, 0.037, 0.037, 0.002],
          [0.83, 0.034, 0.036, 0.006],
        ],
        { b: B.torso, c: C.skin },
        K(8, 5, 4),
      )
    if (hi)
      stack(
        [
          [0.772, 0.064, 0.056, 0],
          [0.8, 0.056, 0.052, 0.002],
          [0.812, 0.046, 0.044, 0.002],
        ],
        { b: B.torso, c: C.dark },
        12,
      )
    if (hi) {
      add(6, 1, (u, v) => [(v - 0.5) * 0.012, 0.775 - u * 0.3, 0.0815 - Math.abs(u - 0.3) * 0.012 + 0.003], {
        b: B.torso,
        c: C.dark,
        wrap: false,
      })
      for (const y of [0.7, 0.62, 0.54]) ball(0.018, y, 0.081, 0.007, 0.007, 0.004, { b: B.torso, c: C.white }, 3, 6)
    }
    // ---- arms and hands
    for (const s of [-1, 1]) {
      const x = s * 0.114
      if (q) ball(x * 0.96, 0.742, 0, 0.041, 0.043, 0.043, { b: B.arm, c: C.coat, s }, K(5, 3, 2), K(8, 5, 4))
      stack(
        [
          [0.75, 0.04, 0.042],
          [0.67, 0.037, 0.039],
          [0.6, 0.033, 0.035],
        ],
        { b: B.arm, c: C.coat, s },
        K(8, 5, 3),
        x,
      )
      stack(
        [
          [0.615, 0.033, 0.035],
          [0.55, 0.031, 0.033],
          [0.482, 0.029, 0.031],
        ],
        { b: B.fore, c: C.coat, s },
        K(8, 5, 3),
        x,
      )
      if (hi)
        stack(
          [
            [0.496, 0.032, 0.034],
            [0.478, 0.0315, 0.0335],
          ],
          { b: B.fore, c: C.dark, s },
          8,
          x,
        )
      if (q) {
        ball(x, 0.452, 0.004, 0.022, 0.034, 0.027, { b: B.fore, c: C.skin, s }, K(5, 3, 2), K(7, 5, 4))
        if (hi) ball(x - s * 0.012, 0.458, 0.026, 0.009, 0.02, 0.011, { b: B.fore, c: C.skin, s }, 3, 6)
      }
    }
    // ---- head
    add(
      K(10, 5, 3),
      K(14, 8, 5),
      (u, v) => {
        const e = Math.PI * u,
          t = v * TAU,
          y = Math.cos(e),
          jaw = y < 0 ? 1 - 0.16 * y * y : 1
        return [
          Math.sin(e) * Math.sin(t) * 0.087 * jaw,
          HY + y * 0.104,
          Math.sin(e) * Math.cos(t) * 0.093 * (y < 0 ? 1 - 0.06 * y * y : 1),
        ]
      },
      { b: B.head, c: C.skin },
    )
    if (hi) {
      ball(0, HY - 0.012, 0.094, 0.0125, 0.016, 0.014, { b: B.head, c: C.skin }, 4, 7)
      for (const s of [-1, 1]) {
        ball(s * 0.087, HY - 0.008, 0, 0.011, 0.022, 0.015, { b: B.head, c: C.skin }, 4, 6)
        ball(s * 0.033, HY + 0.008, 0.0855, 0.0088, 0.0125, 0.006, { b: B.head, c: C.eye }, 5, 8)
        ball(s * 0.031, HY + 0.0125, 0.0912, 0.0026, 0.0032, 0.002, { b: B.head, c: C.white }, 3, 5)
        add(
          1,
          5,
          (u, v) => [
            s * (0.016 + v * 0.036),
            HY + 0.032 + u * 0.007 + Math.sin(v * 3.14) * 0.004,
            0.0905 - v * v * 0.012,
          ],
          { b: B.head, c: C.brow, wrap: false, s },
        )
        ball(s * 0.05, HY - 0.024, 0.074, 0.016, 0.01, 0.008, { b: B.head, c: C.cheek }, 4, 7)
      }
      add(
        1,
        8,
        (u, v) => {
          const x = (v - 0.5) * 2
          return [x * 0.024, HY - 0.044 + (u - 0.5) * (0.008 - Math.abs(x) * 0.004), 0.0862 - x * x * 0.003]
        },
        { b: B.head, c: C.mouth, wrap: false },
      )
    }
    // ---- hair
    shell(
      (u) => 1.09 - u * 0.03,
      (a) => mix3(a, 40, 8, -38),
      { g: q ? 'crop' : '' },
    )
    shell(
      (u, a, t) => 1.13 + 0.05 * Math.max(0, Math.cos(t - 0.7)) * (1 - u * 0.6),
      (a, t) => mix3(a, 26 + 16 * Math.sin(t * 1.0), 0, -44),
      { g: 'sweep' },
    )
    shell(
      (u, a) => 1.13 + (a > 55 ? 0.1 * u : 0),
      (a) => mix3(a, 34, -46, -58),
      { g: 'bob' },
    )
    shell(1.11, (a) => mix3(a, 42, 4, -30), { g: 'long' })
    shell(1.09, (a) => mix3(a, 46, 14, -34), { g: 'bun' })
    shell(
      (u, a, t) => 1.24 + (q ? 0.055 * Math.sin(t * 7) * Math.sin(u * 14) : 0),
      (a) => mix3(a, 32, -8, -34),
      { g: 'curl' },
    )
    shell(1.07, (a) => mix3(a, 28, -10, -40), { g: 'ring' }, 12)
    if (q) {
      stack(
        [
          [0.965, 0.05, 0.02, -0.072],
          [0.93, 0.088, 0.04, -0.066],
          [0.84, 0.094, 0.04, -0.066],
          [0.74, 0.088, 0.034, -0.076],
          [0.66, 0.05, 0.018, -0.082],
        ],
        { b: B.head, c: C.hair, g: 'long' },
        K(10, 6, 4),
      )
      ball(0, 0.985, -0.075, 0.046, 0.044, 0.044, { b: B.head, c: C.hair, g: 'bun' }, K(5, 3, 2), K(9, 6, 4))
      add(
        K(5, 3, 2),
        K(10, 6, 4),
        (u, v) => {
          const t = rad((v - 0.5) * 168),
            e = rad(-14 - u * 66 + Math.abs(v - 0.5) * 16),
            r = u < 0.02 || u > 0.98 ? 1.0 : 1.1
          return [
            Math.cos(e) * Math.sin(t) * 0.087 * r,
            HY + Math.sin(e) * 0.106 * r,
            Math.cos(e) * Math.cos(t) * 0.093 * r,
          ]
        },
        { b: B.head, c: C.hair, g: 'beard', wrap: false, flip: true },
      )
    }
    // ---- hats
    shell(1.17, (a) => mix3(a, 26, 12, -14), { g: 'beanie', c: C.trim })
    if (hi)
      shell(
        (u) => 1.21,
        (a) => mix3(a, 17, 4, -20),
        { g: 'beanie', c: C.trim },
        30,
        1,
        16,
        2,
      )
    shell(1.16, (a) => mix3(a, 30, 22, 6), { g: 'cap', c: C.dark })
    if (q)
      add(
        2,
        K(8, 5, 3),
        (u, v) => {
          const t = rad((v - 0.5) * 130)
          return [Math.sin(t) * (0.092 + u * 0.02), HY + 0.052 - u * 0.012, Math.cos(t) * (0.092 + u * 0.055)]
        },
        { b: B.head, c: C.dark, g: 'cap', wrap: false },
      )
    stack(
      [
        [0.965, 0.094, 0.1, -0.002],
        [1.0, 0.092, 0.098, -0.004],
        [1.012, 0.108, 0.113, -0.004],
        [1.046, 0.1, 0.104, -0.006],
        [1.062, 0.05, 0.052, -0.006],
        [1.064, 0.001, 0.001, -0.006],
      ],
      { b: B.head, c: C.white, g: 'baker' },
      K(12, 7, 5),
    )
    shell(1.24, (a) => 14, { g: 'helmet', c: C.kit }, 90, 0.98)
    if (q)
      stack(
        [
          [0.932, 0.136, 0.15, 0.01],
          [0.926, 0.11, 0.118, 0],
        ],
        { b: B.head, c: C.kit, g: 'helmet' },
        K(14, 8, 5),
      )
    if (q) {
      stack(
        [
          [0.975, 0.16, 0.165, 0],
          [0.968, 0.1, 0.106, 0],
        ],
        { b: B.head, c: C.trim, g: 'brim' },
        K(16, 8, 6),
      )
    }
    shell(1.13, (a) => 34, { g: 'brim', c: C.trim }, 90, 1.12)
    // ---- clothes
    stack(
      [
        [0.5, 0.103, 0.08],
        [0.42, 0.115, 0.092],
        [0.33, 0.126, 0.106],
        [0.285, 0.13, 0.112],
      ],
      { b: B.hem, c: C.coat, g: 'longcoat' },
      K(14, 8, 5),
    )
    stack(
      [
        [0.5, 0.1, 0.078],
        [0.42, 0.116, 0.096],
        [0.32, 0.132, 0.116],
        [0.262, 0.138, 0.122],
      ],
      { b: B.hem, c: C.legs, g: 'skirt' },
      K(14, 8, 5),
    )
    if (q) {
      stack(
        [
          [0.772, 0.078, 0.068, 0.002],
          [0.79, 0.082, 0.074, 0.004],
          [0.822, 0.07, 0.064, 0.006],
          [0.834, 0.05, 0.046, 0.006],
        ],
        { b: B.torso, c: C.trim, g: 'scarf' },
        K(12, 7, 4),
      )
      add(
        4,
        1,
        (u, v) => {
          const y = 0.79 - u * 0.17
          return [0.034 + (v - 0.5) * 0.046, y, (y > 0.74 ? 0.078 : 0.086) + Math.sin(v * 3.14) * 0.008]
        },
        { b: B.torso, c: C.trim, g: 'scarf', wrap: false },
      )
      box(0, 0.635, -0.118, 0.17, 0.21, 0.085, { b: B.torso, c: C.trim, g: 'pack' })
      if (hi) {
        box(0, 0.6, -0.166, 0.12, 0.09, 0.03, { b: B.torso, c: C.dark, g: 'pack' })
        for (const s of [-1, 1])
          add(
            6,
            1,
            (u, v) => {
              const t = u * 3.0
              return [
                s * (0.07 + (v - 0.5) * 0.026),
                0.775 - (1 - Math.cos(t)) * 0.08,
                Math.sin(t + 0.15) * 0.088 - 0.004,
              ]
            },
            { b: B.torso, c: C.dark, g: 'pack', wrap: false },
          )
      }
    }
    if (hi)
      for (const s of [-1, 1])
        add(
          1,
          12,
          (u, v) => {
            const t = v * TAU,
              r = 0.0195 + u * 0.004
            return [
              s * 0.033 + Math.cos(t) * r,
              HY + 0.008 + Math.sin(t) * r,
              0.0915 - Math.max(0, Math.cos(t) * s) * 0.012,
            ]
          },
          { b: B.head, c: C.eye, g: 'specs' },
        )
    const part = (R, half, o, seg = K(8, 5, 3), off = 0.007) =>
      add(
        R.length - 1,
        seg,
        (u, v) => {
          const [y, a, d] = R[Math.round(u * (R.length - 1))],
            t = rad((v - 0.5) * 2 * half)
          return [Math.sin(t) * (a + off), y, Math.cos(t) * (d + off)]
        },
        { wrap: false, ...o },
      )
    part(
      [
        [0.73, 0.118, 0.079],
        [0.63, 0.106, 0.076],
        [0.55, 0.094, 0.07],
        [0.47, 0.1, 0.076],
      ],
      46,
      { b: B.torso, c: C.kit, g: 'apron' },
    )
    part(
      [
        [0.52, 0.1, 0.078],
        [0.42, 0.116, 0.094],
        [0.3, 0.128, 0.108],
      ],
      74,
      { b: B.hem, c: C.kit, g: 'apron' },
      K(8, 5, 3),
      0.012,
    )
    if (hi)
      part(
        [
          [0.535, 0.096, 0.072],
          [0.52, 0.097, 0.073],
        ],
        180,
        { b: B.torso, c: C.dark, g: 'apron' },
        14,
        0.011,
      )
    const vest = [
      [0.47, 0.1, 0.076],
      [0.55, 0.094, 0.07],
      [0.63, 0.106, 0.076],
      [0.7, 0.119, 0.079],
      [0.755, 0.117, 0.073],
      [0.782, 0.092, 0.06],
    ]
    part([...vest].reverse(), 180, { b: B.torso, c: C.kit, g: 'vest' }, K(14, 8, 5), 0.009)
    if (q)
      for (const y of [0.56, 0.66])
        part(
          [
            [y + 0.014, 0.1, 0.074],
            [y - 0.014, 0.1, 0.074],
          ],
          180,
          { b: B.torso, c: C.white, g: 'vest' },
          K(14, 8, 5),
          0.0155,
        )
    part(
      [
        [0.782, 0.092, 0.06],
        [0.7, 0.119, 0.079],
        [0.6, 0.1, 0.074],
        [0.5, 0.1, 0.078],
      ],
      180,
      { b: B.torso, c: C.kit, g: 'tunic' },
      K(14, 8, 5),
      0.008,
    )
    part(
      [
        [0.52, 0.1, 0.078],
        [0.42, 0.112, 0.09],
        [0.37, 0.116, 0.095],
      ],
      180,
      { b: B.hem, c: C.kit, g: 'tunic' },
      K(14, 8, 5),
      0.01,
    )
    if (hi) {
      box(0.05, 0.69, 0.089, 0.034, 0.011, 0.006, { b: B.torso, c: C.white, g: 'tunic' })
      box(0.05, 0.69, 0.0892, 0.011, 0.034, 0.006, { b: B.torso, c: C.white, g: 'tunic' })
    }
    if (q) {
      part(
        [
          [0.506, 0.097, 0.073],
          [0.47, 0.1, 0.076],
        ],
        180,
        { b: B.torso, c: C.shoe, g: 'belt' },
        K(14, 8, 5),
        0.009,
      )
      box(0.1, 0.45, 0.03, 0.035, 0.075, 0.06, { b: B.torso, c: C.wood, g: 'belt' })
      box(0, 0.688, 0.086, 0.024, 0.15, 0.01, { b: B.torso, c: C.trim, g: 'tie' })
      part(
        [
          [0.79, 0.05, 0.046],
          [0.7, 0.105, 0.077],
          [0.6, 0.06, 0.078],
        ],
        15,
        { b: B.torso, c: C.white, g: 'tie' },
        3,
        0.004,
      )
      stack(
        [
          [0.838, 0.05, 0.05, 0.002],
          [0.81, 0.078, 0.07, 0.002],
          [0.775, 0.135, 0.092, 0],
          [0.71, 0.166, 0.106, 0],
          [0.63, 0.172, 0.114, 0],
          [0.585, 0.166, 0.112, 0.004],
        ],
        { b: B.torso, c: C.shawl, g: 'shawl' },
        K(14, 8, 5),
      )
    }
    // ---- things people carry
    box(0.114, 0.395, 0.02, 0.036, 0.1, 0.12, { b: B.fore, c: C.trim, s: 1, g: 'bag' })
    box(0, 0.6, 0.235, 0.22, 0.17, 0.19, { b: B.torso, c: C.wood, g: 'crate' })
    if (hi) for (const y of [0.57, 0.63]) box(0, y, 0.332, 0.222, 0.012, 0.004, { b: B.torso, c: C.dark, g: 'crate' })
    if (q) {
      box(0.114, 0.455, 0.28, 0.016, 0.016, 0.74, { b: B.fore, c: C.wood, s: 1, g: 'hoe' })
      box(0.114, 0.42, 0.64, 0.09, 0.08, 0.012, { b: B.fore, c: C.metal, s: 1, g: 'hoe' })
      box(0.09, 0.45, 0.07, 0.085, 0.008, 0.11, { b: B.fore, c: C.white, s: 1, g: 'paper' })
    }
    box(0.15, 0.235, 0.05, 0.014, 0.47, 0.014, { b: B.root, c: C.wood, g: 'stick' })
    // ---- a bicycle: two wheels, a frame, a saddle
    for (const z of [-0.3, 0.34])
      add(
        K(3, 2, 1),
        K(18, 10, 6),
        (u, v) => {
          const t = v * TAU,
            w = u * TAU
          return [
            Math.cos(w) * 0.012,
            0.175 + Math.sin(t) * (0.165 + Math.sin(w) * 0.012),
            z + Math.cos(t) * (0.165 + Math.sin(w) * 0.012),
          ]
        },
        { b: B.root, c: C.eye, g: 'bike' },
      )
    {
      const bar = (a, b, r, c) => {
        const d = GX.sub(b, a),
          l = GX.len(d),
          y = GX.norm(d),
          x = [1, 0, 0],
          z = GX.cross(x, y)
        add(
          1,
          K(5, 4, 3),
          (u, v) => {
            const t = v * TAU
            return GX.add(GX.add(GX.add(a, d, u), x, Math.cos(t) * r), z, Math.sin(t) * r)
          },
          { b: B.root, c, g: 'bike' },
        )
      }
      bar([0, 0.175, -0.3], [0, 0.43, -0.12], 0.011, C.trim)
      bar([0, 0.175, -0.3], [0, 0.17, 0.0], 0.011, C.trim)
      bar([0, 0.17, 0], [0, 0.45, 0.24], 0.014, C.trim)
      bar([0, 0.17, 0], [0, 0.5, -0.14], 0.012, C.trim)
      bar([0, 0.43, -0.12], [0, 0.45, 0.24], 0.013, C.trim)
      bar([0, 0.175, 0.34], [0, 0.58, 0.22], 0.012, C.metal)
      bar([-0.13, 0.58, 0.2], [0.13, 0.58, 0.2], 0.01, C.metal)
      box(0, 0.505, -0.15, 0.06, 0.025, 0.13, { b: B.root, c: C.shoe, g: 'bike' })
    }
    return shape(P, I)
  }

  // someone a few dots tall: a coat, a head and two legs, eight-sided nothing
  function speck() {
    const P = [],
      I = [],
      box = (x, y, z, w, h, d, b, c, s = 0) => {
        for (const [n, u, v] of [
          [
            [0, 0, 1],
            [1, 0, 0],
            [0, 1, 0],
          ],
          [
            [0, 0, -1],
            [-1, 0, 0],
            [0, 1, 0],
          ],
          [
            [1, 0, 0],
            [0, 0, -1],
            [0, 1, 0],
          ],
          [
            [-1, 0, 0],
            [0, 0, 1],
            [0, 1, 0],
          ],
          [
            [0, 1, 0],
            [1, 0, 0],
            [0, 0, -1],
          ],
        ]) {
          const base = P.length / 10
          for (const [i, j] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ])
            P.push(
              x + ((n[0] + u[0] * i + v[0] * j) * w) / 2,
              y + ((n[1] + u[1] * i + v[1] * j) * h) / 2,
              z + ((n[2] + u[2] * i + v[2] * j) * d) / 2,
              ...n,
              b,
              c,
              0,
              s,
            )
          I.push(base, base + 1, base + 2, base, base + 2, base + 3)
        }
      }
    box(0, 0.6, 0, 0.25, 0.4, 0.17, B.torso, C.coat)
    box(0, 0.92, 0, 0.17, 0.2, 0.18, B.head, C.skin)
    box(0, 1.0, -0.01, 0.18, 0.07, 0.19, B.head, C.hair)
    for (const s of [-1, 1]) {
      box(s * 0.05, 0.36, 0, 0.1, 0.25, 0.12, B.thigh, C.legs, s)
      box(s * 0.05, 0.13, 0, 0.08, 0.26, 0.1, B.shin, C.legs, s)
    }
    return shape(P, I)
  }
  const shape = (P, I) => {
    const vb = gl.createBuffer(),
      ib = gl.createBuffer()
    // the list of corners would otherwise be hung onto whatever is being drawn
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, vb)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(P), gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW)
    return { vb, ib, n: I.length, tris: I.length / 3 }
  }

  const POSE = `
layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec4 aB;layout(location=3)in vec4 d0;layout(location=4)in vec4 d1;layout(location=5)in vec4 d2;layout(location=6)in vec4 d3;layout(location=7)in vec4 c0;layout(location=8)in vec4 c1;layout(location=9)in vec4 c2;layout(location=10)in vec4 c3;layout(location=11)in uint aM;
uniform mat4 uVP;uniform float uH,uT;
// d0 place and heading, d1 step, stride (for somebody sitting: how much lower the ground is at their feet), lean, mode plus how far into it (1 sit on the ground, 2 cycle, 3 lie, 4 sit on a seat), d2 arm left, arm right, elbows, head down, d3 size, keep, mood, head turn
void rot(inout vec2 v,float a){float c=cos(a),s=sin(a);v=vec2(v.x*c+v.y*s,-v.x*s+v.y*c);}
void pose(out vec3 w,out vec3 n){vec3 p=aP;n=aN;int b=int(aB.x+.5);int g=int(aB.z+.5);if(g>0&&((aM>>uint(g-1))&1u)==0u){w=d0.xyz;n=vec3(0,1,0);w.y-=9.;return;}
 int md=int(floor(d1.w+.001));float bl=clamp(fract(d1.w+.001)/.97,0.,1.);bl=bl*bl*(3.-2.*bl);float sit=md==1?bl:0.,bike=md==2?bl:0.,lie=md==3?bl:0.,seat=md==4?bl:0.;
 float a=d1.y*(1.-sit),fall=d1.y*sit,u0=d1.x,S=.42*min(a,1.35),idle=sin(uT*1.3+d0.x*9.+d0.z*7.),side=aB.w;p.x*=b==0||b==7||b==5||b==6?mix(.9,1.2,c0.w):1.;n.x/=b==0||b==7||b==5||b==6?mix(.9,1.2,c0.w):1.;
 float H=.45-.0325*a*(.75+.25*cos(u0*12.566))-.004*idle*(1.-min(a,1.));H=mix(H,.1,sit);H=mix(H,.52,bike);H=mix(H,.33,seat);
 float lean=d1.z+.05*a+.32*bike-.1*sit;float tw=sin(u0*6.2832)*.12*min(a,1.)*(1.-bike);
 if(b==2||b==3||b==4){float u=fract(u0+(side>0.?0.:.5)),z,y=0.,pt=0.;if(u<.5){z=S*(.5-2.*u);pt=smoothstep(.34,.5,u)*.75;}else{float q=(u-.5)*2.;z=S*(-.5+q*q*(3.-2.*q));y=.1*min(a,1.2)*sin(q*3.1416);pt=.75*(1.-smoothstep(0.,.55,q))-.3*smoothstep(.6,1.,q);}pt*=min(a,1.);y+=max(0.,pt)*.055;
  z+=(1.-min(a,1.))*side*.022;z=mix(z,.36+side*.03,sit);y=mix(y,-fall,sit);pt=mix(pt,-.25-fall,sit);float cr=u0*6.2832+(side>0.?0.:3.1416);z=mix(z,.0+cos(cr)*.075,bike);y=mix(y,.14+sin(cr)*.075,bike);pt=mix(pt,.15,bike);z=mix(z,.24,seat);y=mix(y,0.,seat);pt=mix(pt,0.,seat);
  vec2 hip=vec2(H+.02,0.),ank=vec2(y+.052,z),d=ank-hip;float l1=.22,l2=.2,L=clamp(length(d),.05,l1+l2-.0008),al=atan(d.y,-d.x),be=acos(clamp((l1*l1+L*L-l2*l2)/(2.*l1*L),-1.,1.)),ga=acos(clamp((l1*l1+l2*l2-L*L)/(2.*l1*l2),-1.,1.)),t1=al+be,t2=t1-(3.14159-ga);vec2 kn=hip+l1*vec2(-cos(t1),sin(t1)),an=kn+l2*vec2(-cos(t2),sin(t2));
  if(b==2){p.y-=.47;rot(p.yz,t1);rot(n.yz,t1);p.yz+=hip;}else if(b==3){p.y-=.25;rot(p.yz,t2);rot(n.yz,t2);p.yz+=kn;}else{p.y-=.052;rot(p.yz,-pt);rot(n.yz,-pt);p.yz+=an;}}
 else if(b==8){if(g==29)p*=bike;}
 else{
  if(b==5||b==6){float arm=side<0.?d2.x:d2.y,el=d2.z+.16*a;arm+=side*sin(u0*6.2832-.35)*-.55*min(a,1.3)*(1.-step(.01,abs(arm)))*(1.-bike);float ab=.055+.06*sit;arm=mix(arm,1.12,bike);el=mix(el,.22,bike);
   if(b==6){p.y-=.6;rot(p.yz,el);rot(n.yz,el);p.y+=.6;}p.y-=.755;rot(p.yz,arm);rot(n.yz,arm);float c=cos(ab*side),s=sin(ab*side);p.xy=vec2(p.x-side*.114,p.y);p.xy=vec2(p.x*c-p.y*s,p.x*s+p.y*c);n.xy=vec2(n.x*c-n.y*s,n.x*s+n.y*c);p.x+=side*.114*mix(.9,1.2,c0.w);p.y+=.755;}
  if(b==1){if(aB.y>12.5&&aB.y<13.5){float x=p.x/.024;p.y+=(x*x-.35)*.017*clamp(d3.z*2.-1.,-1.,1.);}if(aB.y>13.5&&aB.y<14.5){float x=(abs(p.x)-.016)/.036;p.y+=(x-.5)*.012*clamp(d3.z*2.-1.,-1.,0.)*1.;}p.y-=.8;rot(p.yz,-d2.w);rot(n.yz,-d2.w);float yw=d3.w-tw,c=cos(yw),s=sin(yw);p.xz=vec2(p.x*c+p.z*s,-p.x*s+p.z*c);n.xz=vec2(n.x*c+n.z*s,-n.x*s+n.z*c);p.y+=.8;}
  if(b==7){float k=(.5-p.y)/.24;p.z*=1.+k*.55*min(a,1.2);p.z+=k*(.1*sit+.05*seat);p.y=mix(p.y,max(p.y,.43),max(sit,seat));}
  {float c=cos(tw),s=sin(tw),k=b==1?1.:smoothstep(.45,.75,p.y);c=mix(1.,c,k);s*=k;p.xz=vec2(p.x*c+p.z*s,-p.x*s+p.z*c);}
  if(b==0||b==1||b==5||b==6){p.y-=.47;float br=b==0?1.+.012*idle*(1.-min(a,1.)):1.;p.z*=br;rot(p.yz,-lean);rot(n.yz,-lean);p.y+=H+.02;}else p.y+=H-.45;}
 if(lie>.0){float q=lie*1.5708;p.y-=.03;rot(p.yz,q);rot(n.yz,q);p.z+=.5*lie;p.y+=.09*lie;}
 float k=uH*d3.x*mix(.88,1.1,c1.w),c=cos(d0.w),s=sin(d0.w);p*=k;w=vec3(p.x*c+p.z*s,p.y,-p.x*s+p.z*c)+d0.xyz;n=normalize(vec3(n.x*c+n.z*s,n.y,-n.x*s+n.z*c));}`
  const VS = `#version 300 es
precision highp float;precision highp int;${POSE}
uniform vec3 uSkin[6],uKit[8];uniform float uHealth;out vec3 vP,vN,vC,vR;flat out vec4 vK;
void main(){vec3 w,n;pose(w,n);vP=w;vN=n;vR=aP;int c=int(aB.y+.5);vec3 k=vec3(.17,.12,.13),sk=uSkin[int(c2.w*255.+.5)&7];float pale=d3.w>90.?1.:0.;if(c==0)k=sk;else if(c==1||c==14)k=c1.rgb;else if(c==2)k=c0.rgb;else if(c==3)k=c2.rgb;else if(c==4)k=vec3(.2,.15,.16);else if(c==5)k=c3.rgb;else if(c==6)k=c0.rgb*.62;else if(c==7)k=vec3(1.,.97,.91);else if(c==8)k=uKit[int(c3.w*255.+.5)&7];else if(c==10)k=${HEALTH_GLSL[1]};else if(c==11)k=vec3(.66,.46,.29);else if(c==12)k=vec3(.62,.66,.70);else if(c==13)k=sk*vec3(.58,.34,.33);else if(c==15)k=mix(sk,vec3(.93,.45,.38),.3);
 // Every level of detail, including the box-sized distant coat and legs,
 // reads the same current state. Leave skin, hair and carried goods alone.
 bool cloth=c==2||c==3||c==6||c==8||c==10;
 bool mark=uHealth>.5&&d3.y>.5&&cloth;
 if(mark)k=d3.y>2.5?${HEALTH_GLSL[2]}:d3.y>1.5?${HEALTH_GLSL[1]}:${HEALTH_GLSL[0]};
 float pat=0.;if(c==2&&!mark)pat=floor(c2.w*255./8.+.01);
 vK=vec4(pat,min(d3.y,1.),mark?1.:0.,c);vC=k;gl_Position=uVP*vec4(w,1.);}`
  const FS = (LIGHT) => `#version 300 es
precision highp float;in vec3 vP,vN,vC,vR;flat in vec4 vK;out vec4 o;uniform float uFlat;${LIGHT}
void main(){vec3 b=vC;if(vK.x>.5){float s=0.;if(vK.x<1.5)s=step(.5,fract(vR.y*19.));else if(vK.x<2.5)s=step(.86,fract(vR.y*24.))+step(.86,fract((vR.x+vR.z)*24.));else if(vK.x<3.5)s=step(.62,vR.y)*.8;else s=step(.8,fract(vR.x*26.));b=mix(b,b*.55+vec3(.42,.40,.36),clamp(s,0.,1.)*.55);}
 vec3 n=normalize(vN);vec3 c=lit(b,n,vP,mix(.78,1.,smoothstep(.0,.6,vR.y)),vK.y);float rim=pow(1.-max(0.,dot(n,normalize(uEye-vP))),3.);c+=rim*.09*uSunC;c=mix(c,b,.16*(1.-uLens*(1.-vK.y)));o=vec4(mix(c,b,.8*vK.z),1.);}`
  const DV = `#version 300 es
precision highp float;precision highp int;${POSE}
void main(){vec3 w,n;pose(w,n);gl_Position=uVP*vec4(w,1.);}`
  const SKIN = ['#f2cba8', '#e0ac82', '#b97f57', '#8a5a3c', '#6a4330'],
    KIT = ['#fbf4e6', '#3f4a56', '#8fd3bd', '#f08a2c', '#5b4a78', '#ffd24a']
  let Fig,
    Dep,
    dyed = false // skin and work clothes never change colour, so they are handed over once
  const boot = () => {
    if (Fig) return
    Fig = GX.program(VS, FS(GX.LIGHT))
    Dep = GX.program(DV, '#version 300 es\nprecision highp float;void main(){}')
  }
  // Each figure is made when it is first drawn. A town seen from above needs only the simplest.
  const lods = [null, null, null, null],
    lod = (l) => (lods[l] ||= l === 3 ? speck() : mesh([1, 0.5, 0][l])),
    // makes the next figure nobody has asked for yet, true when all are there
    warm = () => {
      const l = lods.lastIndexOf(null)
      if (l >= 0) lod(l)
      return !lods.includes(null)
    }
  const TALL = { uH: 1 }
  // A crowd: 16 numbers that change every frame, 17 plus a bit field that rarely do.
  class Crowd {
    constructor(n) {
      this.n = 0
      this.size(n)
    }
    size(n) {
      if (n <= (this.cap || 0)) return
      this.cap = n
      this.d = new Float32Array(n * 16)
      this.c = new Uint8Array(n * 16)
      this.m = new Uint32Array(n)
      this.dirty = true
      if (this.db) for (const b of [this.db, this.cb, this.mb]) gl.deleteBuffer(b)
      if (this.vaos) for (const v of this.vaos) if (v) gl.deleteVertexArray(v)
      this.vaos = [null, null, null, null] // how to read this crowd, for each figure
      this.db = gl.createBuffer()
      this.cb = gl.createBuffer()
      this.mb = gl.createBuffer()
      this.v = null
    }
    send() {
      boot()
      if (!this.v) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.db)
        gl.bufferData(gl.ARRAY_BUFFER, this.d.byteLength, gl.DYNAMIC_DRAW)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cb)
        gl.bufferData(gl.ARRAY_BUFFER, this.c.byteLength, gl.DYNAMIC_DRAW)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.mb)
        gl.bufferData(gl.ARRAY_BUFFER, this.m.byteLength, gl.DYNAMIC_DRAW)
        this.v = 1
      }
      gl.bindVertexArray(null)
      if (!this.n) return this
      gl.bindBuffer(gl.ARRAY_BUFFER, this.db)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.d, 0, this.n * 16)
      if (this.dirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cb)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.c, 0, this.n * 16)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.mb)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.m, 0, this.n)
        this.dirty = false
      }
      return this
    }
    bind(l) {
      if (this.vaos[l]) return gl.bindVertexArray(this.vaos[l])
      const { vb, ib } = lod(l)
      gl.bindVertexArray((this.vaos[l] = gl.createVertexArray()))
      gl.bindBuffer(gl.ARRAY_BUFFER, vb)
      for (const [i, n, o] of [
        [0, 3, 0],
        [1, 3, 12],
        [2, 4, 24],
      ]) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, o)
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.db)
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(3 + i)
        gl.vertexAttribPointer(3 + i, 4, gl.FLOAT, false, 64, i * 16)
        gl.vertexAttribDivisor(3 + i, 1)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.cb)
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(7 + i)
        gl.vertexAttribPointer(7 + i, 4, gl.UNSIGNED_BYTE, true, 16, i * 4)
        gl.vertexAttribDivisor(7 + i, 1)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.mb)
      gl.enableVertexAttribArray(11)
      gl.vertexAttribIPointer(11, 1, gl.UNSIGNED_INT, 4, 0)
      gl.vertexAttribDivisor(11, 1)
    }
    draw(U, l, h, shadow) {
      if (!this.n) return
      const p = shadow ? Dep : Fig
      gl.useProgram(p.p)
      TALL.uH = h
      p.set(U)
      p.set(TALL)
      if (!shadow && !dyed) {
        dyed = true
        gl.uniform3fv(gl.getUniformLocation(p.p, 'uSkin'), SKIN.flatMap(GX.rgb))
        gl.uniform3fv(gl.getUniformLocation(p.p, 'uKit'), KIT.flatMap(GX.rgb))
      }
      this.bind(l)
      gl.drawElementsInstanced(gl.TRIANGLES, lod(l).n, gl.UNSIGNED_SHORT, 0, this.n)
      gl.bindVertexArray(null)
    }
  }
  // The clothes and colours of one person, the same for all five years apart from grey hair and what the job adds.
  const trade = (code, firms) => (code < NOT_WORKING ? SEC_[firms[code].k] : ''),
    // changes only when dress() would give this person something else to wear
    wears = (age, k, code, health, firms) =>
      Math.round(clamp((age + k / 13 - 44) / 16, 0, 1) * 8) * 64 +
      (age + k / 13 > 52 ? 32 : 0) +
      (age + k / 13 > 44.8 ? 16 : 0) +
      (health === 1 ? 8 : 0) +
      ' fshcp'.indexOf(trade(code, firms) || ' ')
  const HAIRS = ['crop', 'sweep', 'bob', 'long', 'bun', 'curl', 'ring'],
    dress = (h, k, C, i, carry = 0) => {
      const L = Folk.look(h),
        v = hp(h, k),
        age = h.age + k / 13,
        grey = clamp((age - 44) / 16, 0, 1),
        c = C.c,
        o = i * 16,
        set = (a, col, w) => {
          const r = GX.rgb(col)
          c[o + a] = r[0] * 255
          c[o + a + 1] = r[1] * 255
          c[o + a + 2] = r[2] * 255
          c[o + a + 3] = w
        },
        R = (n) => rnd(h.id * 3.7 + n * 5.1),
        sec = trade(h.J[k], h.P.firms),
        fem = R(1) < 0.5
      let hs = fem ? [2, 3, 4, 5, 2, 3][Math.floor(R(2) * 6)] : [0, 1, 0, 5, 1, 0][Math.floor(R(2) * 6)]
      if (!fem && age > 52 && R(3) < 0.5) hs = 6
      const on = [HAIRS[hs]]
      if (!fem && L.beard) on.push('beard')
      if (L.wear < 2) on.push('longcoat')
      else if (fem && R(4) < 0.45) on.push('skirt')
      if (L.specs) on.push('specs')
      let kit = 0
      if (sec === 'f') {
        on.push('apron', 'baker')
      } else if (sec === 's') {
        on.push('apron', 'belt')
        kit = 1
      } else if (sec === 'c') {
        on.push('tunic')
        kit = 2
      } else if (sec === 'p') {
        on.push('vest', 'helmet')
        kit = 3
      } else if (sec === 'h') {
        on.push('tie')
      } else {
        if (L.hat) on.push(L.hat === 1 ? 'cap' : 'beanie')
        else if (R(6) < 0.1) on.push('brim')
        if (L.bag === 1) on.push('pack')
      }
      if (L.scarf && sec !== 'c' && v !== 1) on.push('scarf')
      if (v === 1) on.push('shawl', 'stick')
      set(0, L.coat, ((L.wide - 0.86) / 0.34) * 255)
      set(
        4,
        grey > 0.05 ? mixh(L.hair, '#d9d4cc', Math.round(grey * 8) / 8) : L.hair,
        clamp((L.tall - 0.9) / 0.16, 0, 1) * 255,
      )
      set(8, L.legs, SKIN.indexOf(L.skin) + 8 * [0, 4, 0, 1, 2][L.wear])
      set(12, L.scarf || ['#c4574a', '#d9a12f', '#5b7fa6', '#6f8344'][h.id % 4], sec === 'p' ? 3 : kit)
      C.m[i] = on.reduce((m, n) => m | BIT[n], 0) | carry
      C.dirty = true
    }
  // the graphics card builds the programs while the towns are still on their way
  boot()
  return {
    Crowd,
    dress,
    wears,
    BIT,
    boot,
    warm,
    get tris() {
      return lods.map((_, l) => lod(l).tris)
    },
  }
}
