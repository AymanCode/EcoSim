// The island at each size, one picture per size and shape. `a` is the first town, `b` the second.
// All pictures of a shape share one frame, so they can be laid on top of each other.
import a100 from './art/a-100.webp'
import a1000 from './art/a-1000.webp'
import a2500 from './art/a-2500.webp'
import a5000 from './art/a-5000.webp'
import a10000 from './art/a-10000.webp'
import b100 from './art/b-100.webp'
import b1000 from './art/b-1000.webp'
import b2500 from './art/b-2500.webp'
import b5000 from './art/b-5000.webp'

const ART = {
  a: { 100: a100, 1000: a1000, 2500: a2500, 5000: a5000, 10000: a10000 },
  b: { 100: b100, 1000: b1000, 2500: b2500, 5000: b5000 },
}
export const artFor = (shape, n) => ART[shape][n] ?? ART[shape][5000]
