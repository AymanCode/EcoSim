// One person of a live town. Holds no readings of their own: everything is looked up in the town's folk arrays,
// so ten thousand of them stay light and an extended run needs no second pass over them.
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

  constructor(town, i, seen) {
    this.#town = town
    this.#seen = seen
    this.i = i
  }

  // This person's row of one folk array, one value per reading.
  #row(key) {
    const { folk, steps } = this.#town
    return folk[key].subarray(this.i * steps, (this.i + 1) * steps)
  }

  // One entry per reading that is in.
  #read(value) {
    const row = this.#row('J')
    return Array.from({ length: this.#town.k + 1 }, (_, k) => value(row[k]))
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
  get s() { return this.#read(code => STATE_LETTER[code] ?? 'w').join('') }
  // The kind of shop they work in, '-' without one.
  get sec() { return this.#read(code => (worksAt(code) < 0 ? '-' : SECTOR_LETTER[this.#town.firms[code].k] ?? '-')).join('') }
  // The id of their employer, 0 without one.
  get j() { return this.#read(code => (worksAt(code) < 0 ? 0 : this.#town.firms[code].id)) }

  noHome(k) { return Boolean(this.#town.folk.X[this.i * this.#town.steps + k] & NO_HOME) }
  late(k) { return Boolean(this.#town.folk.X[this.i * this.#town.steps + k] & BEHIND_ON_RENT) }
}
