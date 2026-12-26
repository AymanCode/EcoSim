// One person, read out of the arrays of their town.
// P is town.folk, which carries the town's firms, its number of readings, and v, which goes up when readings arrive.
import { BEHIND_ON_RENT, GONE, LOOKING, NOT_WORKING, NO_HOME, UNABLE } from '../codes.js'
import { NAMES } from './names.js'

export class Someone {
  constructor(P, i) {
    this.P = P
    this.i = i
    this.id = P.ids[i]
    this.age = P.ages[i]
  }
  // This person's part of one array. The arrays are made anew when a year is added, so a part of the old one is never handed out.
  row(key) {
    const a = this.P[key],
      had = (this._r ||= {})[key]
    if (had?.buffer === a.buffer) return had
    const n = this.P.steps
    return (this._r[key] = a.subarray(this.i * n, (this.i + 1) * n))
  }
  get rent() {
    return this.P.rent[this.i]
  }
  get he() {
    return this.row('E')
  }
  get m() {
    return this.row('M')
  }
  get c() {
    return this.row('C')
  }
  get J() {
    return this.row('J')
  }
  get x() {
    return this.row('X')
  }
  get pay() {
    return this.row('W')
  }
  get owe() {
    return this.row('O')
  }
  // the readings as text and lists, as far as they have come, made once and made again when new ones arrive
  fresh() {
    if (this._v === this.P.v) return
    this._v = this.P.v
    this._s = this._j = this._e = undefined
  }
  get codes() {
    return this.J.subarray(0, this.P.k + 1)
  }
  get s() {
    this.fresh()
    return (this._s ??= Array.from(this.codes, (v) =>
      v < NOT_WORKING ? 'w' : v === LOOKING ? 'l' : v === UNABLE ? 'o' : 'x',
    ).join(''))
  }
  get j() {
    this.fresh()
    return (this._j ??= Array.from(this.codes, (v) => (v < NOT_WORKING ? this.P.firms[v].id : 0)))
  }
  get sec() {
    this.fresh()
    return (this._e ??= Array.from(this.codes, (v) => (v < NOT_WORKING ? SEC_[this.P.firms[v].k] : '-')).join(''))
  }
  get name() {
    return (this._n ??= nameOf(this.P, this.i))
  }
  noHome(k) {
    return !!(this.x[k] & NO_HOME)
  }
  late(k) {
    return !!(this.x[k] & BEHIND_ON_RENT)
  }
}
export const SEC_ = { Food: 'f', Housing: 'h', Services: 's', Healthcare: 'c', PublicWorks: 'p' },
  nameOf = (P, i) => {
    const N = NAMES,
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

// One reading of everybody, side by side. A crowd of ten thousand looks here every frame, and no person is touched for it.
export class Reading {
  n = 0
  take(town, k) {
    const { J, E, M, X } = town.folk,
      n = town.hh.length,
      steps = n ? J.length / n : 0
    if (this.n !== n) {
      this.n = n
      this.J = new Uint16Array(n)
      this.E = new Uint8Array(n)
      this.M = new Uint8Array(n)
      this.X = new Uint8Array(n)
    }
    this.seek = 0
    for (let i = 0, q = k; i < n; i++, q += steps) {
      if ((this.J[i] = J[q]) === LOOKING) this.seek++
      this.E[i] = E[q]
      this.M[i] = M[q]
      this.X[i] = X[q]
    }
  }
  // 2 well, 1 poorly but able to work, 0 too ill to work
  well(i) {
    const j = this.J[i]
    return j === UNABLE || j === GONE ? 0 : this.E[i] < 50 ? 1 : 2
  }
  noHome(i) {
    return !!(this.X[i] & NO_HOME)
  }
}

// The most people ever looking for work, without a home and too ill to work, in the readings that have come in.
export class Peaks {
  k = -1
  seek = 0
  tent = 0
  ill = 0
  read(town) {
    const { J, X } = town.folk,
      n = town.hh.length,
      steps = n ? J.length / n : 0
    while (this.k < town.k) {
      let seek = 0,
        tent = 0,
        ill = 0
      for (let i = 0, q = ++this.k; i < n; i++, q += steps) {
        const j = J[q]
        if (j === LOOKING) seek++
        if (j === UNABLE) ill++
        else if (j !== GONE && X[q] & NO_HOME) tent++
      }
      this.seek = Math.max(this.seek, seek)
      this.tent = Math.max(this.tent, tent)
      this.ill = Math.max(this.ill, ill)
    }
  }
}
