// Browser harness only. Follow rendered centers against shop/fence rectangles in Solid's map coordinates.
const cell = (x) => Math.max(0, Math.min(87, Math.floor((x + 66) / 1.5)))
const kinds = () => ({ shop: 0, fence: 0 })
const crossingKinds = () => ({ moving: 0, static: 0 })

function pieces(grid) {
  const boxes = new Set(), byId = new Map()
  let untracked = 0
  for (const bucket of grid || []) {
    if (!bucket) continue
    for (const b of bucket) {
      if ((b.k !== 'shop' && b.k !== 'fence') || boxes.has(b)) continue
      boxes.add(b)
      if (typeof b.id !== 'string' || !b.id || !(b.w > 0 && b.d > 0)) untracked++
      else if (byId.has(b.id)) {
        untracked += byId.get(b.id) ? 2 : 1
        byId.set(b.id, null)
      } else byId.set(b.id, b)
    }
  }
  return { byId, untracked }
}

function index(before, now) {
  const grid = [], changes = { continuous: 0, discontinuous: 0 }
  for (const [id, b] of now) {
    const a = before.get(id)
    if (!a || !b) continue
    const translation = Math.hypot(b.x - a.x, b.y - a.y)
    const resize = Math.max(Math.abs(b.w - a.w), Math.abs(b.d - a.d))
    const turn = Math.hypot(b.c - a.c, b.s - a.s)
    // Reject abrupt pose changes even if the producer kept the same piece ID.
    if (a.k !== b.k || a.o !== b.o || translation > 0.5 || resize > 0.35 || turn > 0.12) {
      changes.discontinuous++
      continue
    }
    changes.continuous++
    const motion = translation + resize + turn * Math.max(a.w, a.d, b.w, b.d)
    const piece = { id, a, b, motion, visited: 0 }
    // The small rotational allowance covers the corner's arc between observed poses.
    const pad = turn * Math.max(a.w + a.d, b.w + b.d)
    const ax = Math.abs(a.w * a.c) + Math.abs(a.d * a.s), ay = Math.abs(a.w * a.s) + Math.abs(a.d * a.c)
    const bx = Math.abs(b.w * b.c) + Math.abs(b.d * b.s), by = Math.abs(b.w * b.s) + Math.abs(b.d * b.c)
    const x0 = cell(Math.min(a.x - ax, b.x - bx) - pad), x1 = cell(Math.max(a.x + ax, b.x + bx) + pad)
    const y0 = cell(Math.min(a.y - ay, b.y - by) - pad), y1 = cell(Math.max(a.y + ay, b.y + by) + pad)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) (grid[y * 88 + x] ||= []).push(piece)
  }
  return { grid, ...changes }
}

// Approximate between frames by a segment in the piece's normalized local coordinates.
// Clip against the four faces, recording which faces the center actually crosses.
function clip(a, b, x0, y0, x1, y1) {
  const u = ((x0 - a.x) * a.c - (y0 - a.y) * a.s) / a.w
  const v = ((x0 - a.x) * a.s + (y0 - a.y) * a.c) / a.d
  const du = ((x1 - b.x) * b.c - (y1 - b.y) * b.s) / b.w - u
  const dv = ((x1 - b.x) * b.s + (y1 - b.y) * b.c) / b.d - v
  if ((!du && Math.abs(u) >= 1) || (!dv && Math.abs(v) >= 1)) return null
  const ux = du ? (-1 - u) / du : -Infinity, vx = du ? (1 - u) / du : Infinity
  const uy = dv ? (-1 - v) / dv : -Infinity, vy = dv ? (1 - v) / dv : Infinity
  const xIn = Math.min(ux, vx), yIn = Math.min(uy, vy)
  const xOut = Math.max(ux, vx), yOut = Math.max(uy, vy)
  const lo = Math.max(xIn, yIn, 0), hi = Math.min(xOut, yOut, 1)
  if (lo >= hi) return null
  const enter = xIn >= 0 && xIn > yIn ? -Math.sign(du) : yIn >= 0 && yIn > xIn ? -2 * Math.sign(dv) : 0
  const exit = xOut <= 1 && xOut < yOut ? Math.sign(du) : yOut <= 1 && yOut < xOut ? 2 * Math.sign(dv) : 0
  const mid = (lo + hi) / 2
  return { enter, exit, left: hi < 1 || Math.abs(u + du) >= 1 || Math.abs(v + dv) >= 1,
    deep: Math.max(Math.abs(u + du * mid), Math.abs(v + dv * mid)) < 0.98 }
}

export function sweepGuard() {
  const states = [], active = new Set()
  const counts = {
    crossings: { shop: crossingKinds(), fence: crossingKinds() },
    contacts: kinds(), excludedContacts: { door: 0, rider: 0 }, excludedCrossings: { door: 0, rider: 0 },
    tinyCrossings: 0, jumps: 0, interrupted: 0, examples: [],
    coverage: { frames: 0, personFrames: 0, tinyPersonFrames: 0, riderPersonFrames: 0, doorPersonFrames: 0,
      continuousPieceFrames: 0, untrackedPieceFrames: 0, discontinuousPieceFrames: 0 },
  }
  const { coverage } = counts
  let A, B, still = pieces(), trade = pieces(), current = new Map(), untracked = 0
  let indexed = index(current, current), refresh = true, visit = 0
  function finish(state, episode) {
    state.active.delete(episode.id)
    active.delete(episode)
  }

  function frame(I) {
    const n = ++coverage.frames
    const changed = A !== I.solid?.A || B !== I.solid?.B
    if (changed || refresh) {
      const before = current
      if (changed) {
        if (A !== I.solid?.A) still = pieces(A = I.solid?.A)
        if (B !== I.solid?.B) trade = pieces(B = I.solid?.B)
        current = new Map(still.byId)
        untracked = still.untracked + trade.untracked
        for (const [id, b] of trade.byId) {
          if (current.has(id)) {
            untracked += Number(Boolean(current.get(id))) + Number(Boolean(b))
            current.set(id, null)
          } else current.set(id, b)
        }
      }
      indexed = index(before, current)
      // Include newly appeared pieces in the following interval, once they have a prior pose.
      refresh = changed
    }
    coverage.continuousPieceFrames += indexed.continuous
    coverage.untrackedPieceFrames += untracked
    coverage.discontinuousPieceFrames += indexed.discontinuous

    for (const p of I.seen || []) {
      if (!p || p.px || p.st === 'in' || p.st === 'home') continue
      const tiny = I.tall <= 3 || p.size <= 0.5, rider = Boolean(p.ride || p.vs > 0.05)
      const door = p.ghost ? (p.sill?.s.slot ?? -1) : -1
      coverage.personFrames++
      if (tiny) coverage.tinyPersonFrames++
      if (rider) coverage.riderPersonFrames++
      if (door !== -1) coverage.doorPersonFrames++
      const s = states[p.i] ||= { person: null, active: null }
      if (s.person === p && s.frame === n - 1 && indexed.continuous) {
        const dx = p.x - s.x, dy = p.y - s.y
        // Match the legacy jump distance, but apply it to everyone, including tiny people.
        if (dx * dx + dy * dy > 2.5 ** 2) counts.jumps++
        else {
          const tag = ++visit
          const x0 = cell(Math.min(s.x, p.x)), x1 = cell(Math.max(s.x, p.x))
          const y0 = cell(Math.min(s.y, p.y)), y1 = cell(Math.max(s.y, p.y))
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const bucket = indexed.grid[y * 88 + x]
            if (!bucket) continue
            for (const piece of bucket) {
              if (piece.visited === tag) continue
              piece.visited = tag
              const { id, a, b, motion } = piece
              const hit = clip(a, b, s.x, s.y, p.x, p.y)
              if (!hit) continue
              let e = s.active?.get(id)
              if (!e) {
                if (!hit.enter) continue // An observation that starts inside cannot prove entry.
                e = { id, state: s, enter: hit.enter, start: n - 1, travel: 0, motion: 0 }
                s.active ||= new Map()
                s.active.set(id, e)
                active.add(e)
              }
              e.frame = n
              e.deep ||= hit.deep
              e.tiny ||= tiny || s.tiny
              e.rider ||= rider || s.rider
              e.door ||= b.k === 'shop' && (door === b.o || s.door === a.o) && b.o !== -1
              e.travel += Math.hypot(dx, dy)
              e.motion += motion
              if (!hit.left) continue
              finish(s, e)
              const crossed = e.deep && hit.exit === -e.enter
              if (e.rider || e.door) {
                const excluded = crossed ? counts.excludedCrossings : counts.excludedContacts
                excluded[e.rider ? 'rider' : 'door']++
                continue
              }
              if (!crossed) {
                counts.contacts[b.k]++
                continue
              }
              const type = e.motion >= 0.01 ? 'moving' : 'static' // Ignore small pose jitter in map units.
              counts.crossings[b.k][type]++
              if (e.tiny) counts.tinyCrossings++
              if (counts.examples.length < 20) counts.examples.push({
                kind: b.k, type, piece: id, slot: b.o, person: p.i, size: p.size, tiny: e.tiny, reading: I.k,
                startFrame: e.start, endFrame: n, personTravel: e.travel, solidMotion: e.motion,
              })
            }
          }
        }
      }
      s.person = p
      s.frame = n
      s.x = p.x
      s.y = p.y
      s.tiny = tiny
      s.rider = rider
      s.door = door
    }
    for (const e of active) if (e.frame !== n) {
      finish(e.state, e)
      counts.interrupted++
    }
  }

  return { frame, result: () => ({ ...counts, pending: active.size }) }
}
