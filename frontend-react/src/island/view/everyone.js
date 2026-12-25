// Every household of every town, unpacked from the recordings. Loads before anything else reads a person.
const Inflate = (() => {
  // small reader for the packed readings
  const LB = [
      3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
    ],
    LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0],
    DB = [
      1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
      8193, 12289, 16385, 24577,
    ],
    DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
  const tree = (L) => {
    const n = new Uint16Array(16),
      at = new Uint16Array(16),
      s = new Uint16Array(L.length)
    for (const l of L) n[l]++
    n[0] = 0
    for (let i = 1; i < 16; i++) at[i] = at[i - 1] + n[i - 1]
    for (let i = 0; i < L.length; i++) if (L[i]) s[at[L[i]]++] = i
    return { n, s }
  }
  return (b64, size) => {
    const bin = atob(b64),
      src = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) src[i] = bin.charCodeAt(i)
    const out = new Uint8Array(size)
    let p = 2,
      o = 0,
      hold = 0,
      have = 0
    const bits = (n) => {
        while (have < n) {
          hold |= src[p++] << have
          have += 8
        }
        const v = hold & ((1 << n) - 1)
        hold >>>= n
        have -= n
        return v
      },
      sym = (t) => {
        let c = 0,
          f = 0,
          i = 0
        for (let l = 1; l < 16; l++) {
          c |= bits(1)
          const n = t.n[l]
          if (c - n < f) return t.s[i + c - f]
          i += n
          f = (f + n) << 1
          c <<= 1
        }
      }
    let end = 0
    while (!end) {
      end = bits(1)
      const k = bits(2)
      if (!k) {
        hold = have = 0
        const n = src[p] | (src[p + 1] << 8)
        p += 4
        out.set(src.subarray(p, p + n), o)
        o += n
        p += n
        continue
      }
      let A, B
      if (k === 1) {
        const l = new Uint8Array(288).map((_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))
        A = tree(l)
        B = tree(new Uint8Array(30).fill(5))
      } else {
        const a = bits(5) + 257,
          b = bits(5) + 1,
          c = bits(4) + 4,
          l = new Uint8Array(19)
        ;[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15].forEach((z, i) => {
          if (i < c) l[z] = bits(3)
        })
        const T_ = tree(l),
          L = new Uint8Array(a + b)
        for (let i = 0; i < a + b;) {
          const s = sym(T_)
          if (s < 16) L[i++] = s
          else {
            let v = 0,
              n
            if (s === 16) {
              v = L[i - 1]
              n = 3 + bits(2)
            } else n = s === 17 ? 3 + bits(3) : 11 + bits(7)
            while (n--) L[i++] = v
          }
        }
        A = tree(L.subarray(0, a))
        B = tree(L.subarray(a))
      }
      for (;;) {
        const s = sym(A)
        if (s < 256) out[o++] = s
        else if (s === 256) break
        else {
          const n = LB[s - 257] + bits(LX[s - 257]),
            d = sym(B),
            q = DB[d] + bits(DX[d])
          for (let i = 0; i < n; i++, o++) out[o] = out[o - q]
        }
      }
    }
    return out
  }
})()
// Names: a first name each, shared by several people in a town, so an initial is added when it repeats.
const FIRST_ = window.NAMES || []
class Someone {
  constructor(P, i) {
    this.P = P
    this.i = i
    this.id = P.ids[i]
    this.age = P.ages[i]
    this.rent = P.rent[i]
    const k = i * STEPS
    this.he = P.E.subarray(k, k + STEPS)
    this.m = P.M.subarray(k, k + STEPS)
    this.c = P.C.subarray(k, k + STEPS)
    this.J = P.J.subarray(k, k + STEPS)
    this.x = P.X.subarray(k, k + STEPS)
    this.pay = P.W.subarray(k, k + STEPS)
    this.owe = P.O.subarray(k, k + STEPS)
  }
  get s() {
    return (this._s ??= Array.from(this.J, (v) => (v < 250 ? 'w' : v === 255 ? 'l' : v === 254 ? 'o' : 'x')).join(''))
  }
  get j() {
    return (this._j ??= Array.from(this.J, (v) => (v < 250 ? this.P.firms[v].id : 0)))
  }
  get sec() {
    return (this._e ??= Array.from(this.J, (v) => (v < 250 ? SEC_[this.P.firms[v].k] : '-')).join(''))
  }
  get name() {
    return (this._n ??= nameOf(this.P, this.i))
  }
  noHome(k) {
    return !!(this.x[k] & 1)
  }
  late(k) {
    return !!(this.x[k] & 4)
  }
}
const SEC_ = { Food: 'f', Housing: 'h', Services: 's', Healthcare: 'c', PublicWorks: 'p' },
  nameOf = (P, i) => {
    const N = window.NAMES,
      id = P.ids[i],
      a = N[(id * 37 + 11) % N.length]
    P.seen ||= (() => {
      const m = {}
      P.ids.forEach((z) => {
        const q = N[(z * 37 + 11) % N.length]
        m[q] = (m[q] || 0) + 1
      })
      return m
    })()
    return P.seen[a] > 1 ? `${a} ${'ABCDEFGHIJKLMNOPRSTVWYZ'[(id * 7 + ((id / N.length) | 0) * 5) % 23]}.` : a
  }
for (const id in ECO) {
  const P = FOLK[id],
    N = P.ids.length,
    n = N * STEPS,
    rd = (key, back) => {
      const a = Inflate(P[key], n)
      for (let i = 0; i < N; i++)
        for (let k = 1; k < STEPS; k++) {
          const q = i * STEPS + k
          a[q] = (a[q] + a[q - 1]) & 255
        }
      return a
    }
  P.J = rd('j')
  P.E = rd('e')
  P.M = rd('m')
  P.X = rd('x')
  P.W = rd('w')
  P.O = rd('o')
  {
    const a = Inflate(P.cl, n),
      b = Inflate(P.ch, n)
    P.C = new Uint16Array(n)
    for (let i = 0; i < N; i++) {
      let v = 0
      for (let k = 0; k < STEPS; k++) {
        const q = i * STEPS + k
        v = (v + (a[q] | (b[q] << 8))) & 65535
        P.C[q] = v
      }
    }
  }
  for (const k of ['j', 'e', 'm', 'x', 'w', 'o', 'cl', 'ch']) delete P[k]
  P.firms = ECO[id].firms
  ECO[id].hh = P.ids.map((_, i) => new Someone(P, i))
}
if (window.ECO && !Object.keys(DEC).length) buildDecisions()
