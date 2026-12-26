// Where the signs over a town go when one is in another's way. A sign steps aside in one glide and stays there until
// there is clearly room again, so that one on the edge of fitting does not go back and forth.

const TALL = 34 // closer than this, one sign lies on the other
const STEP = 36
const GAP = 6
// how much more room a sign wants before it goes back
const MORE = { tall: 10, wide: 24 }

export function createSigns() {
  const held = new Map()
  let turn = 0
  // `used` has the signs that are placed already, [x, y, width]
  const inWay = (used, x, y, w, more) =>
    used.find((u) => Math.abs(u[1] - y) < TALL + (more ? MORE.tall : 0) && Math.abs(u[0] - x) < (w + u[2]) / 2 + GAP + (more ? MORE.wide : 0))

  return {
    begin() {
      turn++
    },
    // Forgets the signs that were not shown this time: they come back where they belong.
    end() {
      for (const [key, m] of held) if (m.turn !== turn) held.delete(key)
    },
    /**
     * The place for a sign that wants to be at x, y. `ease(from, to)` moves a number one picture on.
     * Gives { y, to, free, a }: where to draw it, where it will end up, whether it fits there, and how visible it is
     * (a sign that finds no room fades). `up` is the highest it may go if it would rather step up; `stay` means it never steps.
     */
    place(key, { x, y, w, up = null, stay = false }, used, ease) {
      const m = held.get(key),
        moved = !!m && (m.by !== 0 || !m.free),
        first = inWay(used, x, y, w, moved)
      let to = y
      if (first && !stay) {
        // a sign that went up stays up while there is room, and the other way round
        const above = first[1] - STEP,
          line = up == null ? Infinity : up + (m?.by > 0 ? MORE.tall : m?.by < 0 ? -MORE.tall : 0)
        if (above > line && !inWay(used, x, above, w)) to = Math.min(y, above)
        else {
          to = Math.max(y, first[1] + STEP)
          for (let i = 0, u; i < 4 && (u = inWay(used, x, to, w)); i++) to = u[1] + STEP
        }
      }
      const free = stay ? !first : !inWay(used, x, to, w),
        by = to - y,
        now = m || { off: by, a: free ? 1 : 0 }
      // the step is what glides, so a sign keeps up with a moving camera
      now.off = ease(now.off, by)
      if (Math.abs(now.off - by) < 0.3) now.off = by
      now.a = ease(now.a, free ? 1 : 0)
      now.by = by
      now.free = free
      now.turn = turn
      held.set(key, now)
      return { y: y + now.off, to, free, a: now.a }
    },
  }
}
