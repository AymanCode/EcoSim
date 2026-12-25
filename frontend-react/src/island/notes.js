import { yearWeek } from './view/core.js'

const dated = (t) => {
  const { y, w } = yearWeek(t)
  return y > 1 ? `year ${y}, week ${w}` : `week ${w}`
}
// For every lever the player changed: since when it holds, or when it starts if the island is not there yet.
export function notesOf(town, shown) {
  const notes = {}
  for (const { t, ok, ch, mine } of town.ai)
    if (ok && mine) for (const [lever] of ch) notes[lever] = `${t > shown ? 'Starts' : 'Since'} ${t > shown ? 'in ' : ''}${dated(t)}`
  return notes
}
