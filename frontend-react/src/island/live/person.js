// One person of a live town. Holds no readings of their own: everything is looked up in the town's folk arrays,
// so ten thousand of them stay light and an extended run needs no second pass over them. A row or a text that was
// asked for is kept until the arrays are replaced or a reading arrives, because the island asks many times a second.
import { FIRST_NAMES, householdName } from '../../next/names.js'
import { BEHIND_ON_RENT, GONE, LOOKING, NO_HOME, UNABLE, worksAt } from '../codes.js'

const INITIALS = 'ABCDEFGHIJKLMNOPRSTVWYZ'
const SECTOR_LETTER = { Food: 'f', Housing: 'h', Services: 's', Healthcare: 'c', PublicWorks: 'p' }
const STATE_LETTER = { [LOOKING]: 'l', [UNABLE]: 'o', [GONE]: 'x' }

// First name -> how many people in town have it.
export function countNames(ids) {
  const seen = {}
  for (const id of ids) {
    const name = householdName(id)
    seen[name] = (seen[name] ?? 0) + 1
  }
  return seen
}

// A first name, with an initial when somebody else in town has it too.
export function personName(id, seen) {
  const first = householdName(id)
  if (!(seen[first] > 1)) return first
  const at = (id * 7 + Math.floor(id / FIRST_NAMES.length) * 5) % INITIALS.length
  return `${first} ${INITIALS[at]}.`
}

export class Person {
  #town
  #seen
  #rows = {}
  #text = {}
  #at = -1

  constructor(town, i, seen) {
    this.#town = town
    this.#seen = seen
    this.i = i
  }

  // This person's row of one folk array, one value per reading.
  #row(key) {
    const { folk, steps } = this.#town
    const had = this.#rows[key]
    if (had?.buffer === folk[key].buffer) return had
    return (this.#rows[key] = folk[key].subarray(this.i * steps, (this.i + 1) * steps))
  }

  // One entry per reading that is in.
  #read(name, value, text) {
    if (this.#at !== this.#town.k) {
      this.#at = this.#town.k
      this.#text = {}
    }
    return (this.#text[name] ??= (() => {
      const list = Array.from(this.#row('J').subarray(0, this.#town.k + 1), value)
      return text ? list.join('') : list
    })())
  }

  get id() { return this.#town.folk.ids[this.i] }
  get age() { return this.#town.folk.ages[this.i] }
  get rent() { return this.#town.folk.rent[this.i] }
  get name() { return personName(this.id, this.#seen) }
  get P() { return this.#town.folk }

  get J() { return this.#row('J') }
  get he() { return this.#row('E') }
  get m() { return this.#row('M') }
  get c() { return this.#row('C') }
  get pay() { return this.#row('W') }
  get owe() { return this.#row('O') }
  get x() { return this.#row('X') }

  // 'w' works, 'l' looks for work, 'o' cannot work, 'x' gone.
  get s() { return this.#read('s', code => STATE_LETTER[code] ?? 'w', true) }
  // The kind of shop they work in, '-' without one.
  get sec() { return this.#read('sec', code => (worksAt(code) < 0 ? '-' : SECTOR_LETTER[this.#town.firms[code].k] ?? '-'), true) }
  // The id of their employer, 0 without one.
  get j() { return this.#read('j', code => (worksAt(code) < 0 ? 0 : this.#town.firms[code].id)) }

  noHome(k) { return Boolean(this.#town.folk.X[this.i * this.#town.steps + k] & NO_HOME) }
  late(k) { return Boolean(this.#town.folk.X[this.i * this.#town.steps + k] & BEHIND_ON_RENT) }
}
