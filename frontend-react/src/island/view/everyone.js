// One person, read out of the arrays of their town.
// P is town.folk, which carries the town's firms, its number of readings, and v, which goes up when readings arrive.
import { BEHIND_ON_RENT, LOOKING, NOT_WORKING, NO_HOME, UNABLE } from '../codes.js'
import { NAMES } from './names.js'

export class Someone {
  constructor(P, i) {
    this.P = P
    this.i = i
    this.id = P.ids[i]
    this.age = P.ages[i]
    this.rent = P.rent[i]
    const STEPS = P.steps,
      k = i * STEPS
    this.he = P.E.subarray(k, k + STEPS)
    this.m = P.M.subarray(k, k + STEPS)
    this.c = P.C.subarray(k, k + STEPS)
    this.J = P.J.subarray(k, k + STEPS)
    this.x = P.X.subarray(k, k + STEPS)
    this.pay = P.W.subarray(k, k + STEPS)
    this.owe = P.O.subarray(k, k + STEPS)
  }
  // the readings as text and lists, made once and made again when new ones arrive
  fresh() {
    if (this._v === this.P.v) return
    this._v = this.P.v
    this._s = this._j = this._e = undefined
  }
  get s() {
    this.fresh()
    return (this._s ??= Array.from(this.J, (v) =>
      v < NOT_WORKING ? 'w' : v === LOOKING ? 'l' : v === UNABLE ? 'o' : 'x',
    ).join(''))
  }
  get j() {
    this.fresh()
    return (this._j ??= Array.from(this.J, (v) => (v < NOT_WORKING ? this.P.firms[v].id : 0)))
  }
  get sec() {
    this.fresh()
    return (this._e ??= Array.from(this.J, (v) => (v < NOT_WORKING ? SEC_[this.P.firms[v].k] : '-')).join(''))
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
