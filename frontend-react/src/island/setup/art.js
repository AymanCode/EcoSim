// The island at each size. All pictures share one frame, so they can be laid on top of each other.
import a100 from './art/a-100.webp'
import a1000 from './art/a-1000.webp'
import a2500 from './art/a-2500.webp'
import a5000 from './art/a-5000.webp'
import a10000 from './art/a-10000.webp'

const ART = { 100: a100, 1000: a1000, 2500: a2500, 5000: a5000, 10000: a10000 }
export const ART_SIZES = Object.keys(ART).map(Number)
export const artFor = n => ART[n]
// Only the illustration changes in steps. The chosen count is always exact.
export const nearestArt = n => ART_SIZES.reduce((best, size) =>
  Math.abs(size - n) < Math.abs(best - n) ? size : best)
