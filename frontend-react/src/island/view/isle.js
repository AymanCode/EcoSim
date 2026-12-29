import {
  $,
  $$,
  ICON,
  P,
  RM,
  avg,
  clamp,
  clock,
  count,
  decisionsOf,
  easeOut,
  el,
  esc,
  folkOf,
  go,
  grow,
  lerp,
  low_,
  money,
  ramp,
  route,
  ruleHeld,
  ruleOnScreen,
  setSize,
  size,
  settled,
  SETTLED,
  stepOf,
  wk,
} from './core.js'
import { comparisonStat, comparisonText, policyLabel } from './policyLabels.js'
import { City } from './city.js'
import { Crowd } from './crowd.js'
import { FID, T } from './towns.js'
import {
  G,
  GIANT,
  LENS,
  SICK,
  SNOW,
  alive,
  cv,
  dig,
  disc,
  drawAsk,
  featuredBusiness,
  giant,
  grab,
  headline,
  leadingLoss,
  householdValue,
  hp,
  labels,
  openFrom,
  lensSay,
  noShops,
  low,
  mHi,
  mLo,
  mixh,
  mood01,
  near,
  now,
  page,
  pair,
  q,
  relabel,
  rnd,
  rr,
  saved,
  sel,
  sells,
  shows,
  shut,
  healthCounts,
  spent,
  stage,
  start,
  swap,
  wide,
  words,
} from './kit.js'
import { GX } from './gl.js'
import { Geo } from '../land/geo.js'
import { Hall } from './hall.js'
import { LEADERS, PLACES } from './recorded.js'
import { GONE, LOOKING, NOT_WORKING, UNABLE } from '../codes.js'
import { clearAngle, nearbyBuildings, turnBy, viewReach } from './sightline.js'
import { lowMoodKey, lowMoodMark, lowMoodSigns, pickMood } from './mood.js'
import { HEALTH_COLORS, healthKey, healthMark, healthSigns, pickHealth } from './health.js'
import { Land } from './land.js'
import { People } from './people.js'
import { Planet } from './planet.js'
import { Record } from './record.js'
import { Solid } from './solid.js'
import { createSigns } from './signs.js'
import { later, on, onClose, watchSize } from './lease.js'
import { player } from './player.js'

export let Isle = null
export function bootIsle(onReady) {
  onClose(() => { Isle = null })
  // Each place is an island, cut in two by a river. The north bank is every dollar spent on food, the south bank every dollar spent on services. A shop's land is its share of its bank.
  // Everyone in the recording is here: one small person for each. Touch a shop and its roof lifts off, touch a person and you walk with them.
  const { U, lands, HALL, CARE, CR, PIER } = Land,
    { TAU, outR, midY, wig, inside, mid } = Geo,
    { add, mul, norm, sub, dot, mixv, rgb, gl } = GX,
    P_ = Planet,
    { smooth } = P_,
    { BIT } = People,
    isl = {}
  // an island is made the first time its town is shown
  const isle = (id) => (isl[id]?.of === T(id) ? isl[id] : (isl[id] = Land.make(id)))
  const EAST = [1, 0, 0],
    NORTH_ = [0, 0, 1],
    SKY = [0, 1, 0],
    at3 = (o, yaw = 0) => {
      const c = Math.cos(yaw),
        s = Math.sin(yaw)
      return { o, x: [c, 0, -s], y: SKY, z: [s, 0, c] }
    },
    flat3 = (o) => ({ o, x: EAST, y: [0, 0, -1], z: SKY }),
    ONE = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  // ---- what the visitor is doing
  let view_ = { turn: 0, tilt: 1, zoom: 1, pan: [0, 0] },
    hero = { turn: 0, tilt: 0, zoom: 1 },
    tv = 0,
    oldA = 0,
    held = false,
    press = 0,
    touched = null,
    seam = 0.5,
    grip = false,
    lensA = 0,
    inside_ = false,
    closeA = 0
  const NEW =
    '<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><path d="M2 19c2-5 6-7 11-7s9 2 11 7c-3 3-7 4-11 4S5 22 2 19z" fill="#2a2005"/><path d="M13 2v10M8 7h10" stroke="#2a2005" stroke-width="3" stroke-linecap="round"/></svg>'
  const CROWD =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="8" cy="7" r="3.4"/><path d="M1.6 20c0-4.6 2.6-7.6 6.4-7.6s6.4 3 6.4 7.6z"/><circle cx="17" cy="8" r="2.8"/><path d="M15.8 13c3.7-.6 6.7 2 6.7 7h-5.8c0-3-.3-5.200-.9-7z"/></svg>'
  let asked = '',
    own = [] // the player's towns when this view opened; one made since then opens a view of its own
  // On Places the player's town keeps the week it was left at, while the recorded ones play on.
  const weekOf = (id) =>
      route.v === 'places' && !T(id).recorded ? Math.max(0, Math.min(T(id).live, clock.fronts.get(id) ?? T(id).live)) : clock.t,
    placesNow = () => [...own.filter(T).map((id) => ({ id, name: T(id).name, own: 1 })), ...PLACES],
    // looking back at week 20 needs some weeks after it, and a week on screen that has come as far
    canLookBack = () => shows(route).every((id) => (T(id).recorded || T(id).live > 30) && weekOf(id) >= Land.WAS)
  const split = () => route.v === 'leaders' && route.a && route.a !== 'L_fixed',
    lensNow = () => (q === 'all' || q === 'old' || q === 'home' ? '' : q),
    many = (id) => (route.v === 'place' && T(id).recorded && size) || T(id).hh.length,
    onIsle = (id) => sel && (split() ? id === route.a || id === 'L_fixed' : sel.id === id),
    twin = (h, id) => T(id).hh[T(sel.id).hh.indexOf(h)]
  const cityNow = () => (route.v === 'place' ? City.of(route.a, many(route.a)) : 0),
    rest = () => City.rest(cityNow()),
    rel = () => view_.zoom / rest().zoom
  let fingers = () => 0,
    fly = null,
    shy = 0
  const deep = () => sel && !sel.town,
    times = (id, n) => Math.round(n * grow(id)).toLocaleString('en-US'),
    onShore = (id, t, c) => {
      const k = stepOf(t)
      return folkOf(id).reduce((n, h) => n + (h.J[k] === c ? 1 : 0), 0)
    } // something on the island is open, not the town as a whole
  const here = (I) =>
    !deep() || !onIsle(I.id)
      ? null
      : I.id === sel.id
        ? sel
        : sel.h
          ? { ...sel, h: twin(sel.h, I.id), id: I.id }
          : sel.f
            ? FID[I.id][sel.f.id]
              ? { ...sel, f: FID[I.id][sel.f.id], id: I.id }
              : null
            : { ...sel, id: I.id }

  // ---- bring an island to life: heights, houses, people, crops
  function raise(I, full) {
    for (const _ of raising(I, full));
  }
  function* raising(I, full) {
    Land.wake(I.st)
    const n = many(I.id)
    if (I.n === n && I.ready) return
    const again = I.ready
    Land.scale(I, n)
    Land.plots(I)
    City.settle(I)
    yield
    City.woods(I)
    yield
    yield* Crowd.settingUp(I, n)
    yield
    I.litKey = I.cityKey = null
    I.lt ??= weekOf(I.id)
    I.ready = 1
    I.born = again || (player.fresh(I.id) && !RM) ? now : now - 9
    I.sprout = again && full && route.v === 'place' && !RM && I.city ? now + 0.75 : 0
    if (again && full && route.v === 'place') launch(I)
    I.grown = 0
    I.seeds = Land.sowing(I)
    if (!I.farm) {
      for (const b of ['farm', 'still', 'live', 'sky', 'cots', 'marks']) I[b] = new GX.Bag()
      I.sky.noShadow = I.marks.noShadow = true
    }
    I.key = I.fkey = I.ckey = null
    I.fr = 0
    I.kk = -1
  }
  // A town that has just begun is set up out of sight, a part in each picture, and shown when it is ready: all of it in
  // one go would hold the screen still for a second. Goes on for as long as it is asked to.
  function* setUp(I, z) {
    const city = City.of(I.id, many(I.id))
    Land.ahead()
    if (city) City.ahead()
    yield
    Land.wake(I.st)
    yield
    yield* raising(I, !!z.full)
    I.ready = 0
    const age = now - I.born
    yield
    I.c = { ...z, L: [...z.L] }
    const cam = (I.cam = GX.camera(I.c)),
      k = stepOf(weekOf(I.id))
    let o
    do {
      o = tend(I, 0, k, !!z.full, cam)
      yield
    } while (I.seeds)
    civic(I, 0, k, o)
    yield
    yield* Crowd.prepare(I, k)
    I.pt = clock.t
    for (let i = 0; i < 90 && !(Land.ahead() && (!city || City.ahead())); i++) yield
    I.born = now - age // its houses go up from the moment it is seen
    I.key = null
    I.c = null
    I.ready = 1
  }
  const shades = {}
  const shadeFor = (I, full) => {
    const n = full ? (wide ? 2048 : 1536) : 512,
      key = I.id + n
    return (shades[key] ||= (() => {
      const s = GX.shade(n)
      if (full) s.live = GX.shade(n)
      return s
    })())
  }
  const wealthy = (I, h, k) => {
    const v = h.c[k]
    return v < 40 ? 0 : v < 400 ? 1 : v < 2500 ? 2 : 3
  }

  const HOME = [HALL[0] * U - 1.2, (midY(HALL[0]) + HALL[1]) * U - 0.9]
  function launch(I) {
    const z = rest()
    if (RM || deep()) {
      fly = null
      Object.assign(view_, z, { pan: [...z.pan] })
      if (!deep()) relabel()
      return
    }
    const s = I.city && (I.boss || I.shops.filter((s) => s.live).sort((a, b) => b.sh - a.sh)[0])
    fly = { t: 0, up: I.city, to: s ? [s.bx * U, s.by * U - 0.1] : HOME, from: { ...view_, pan: [...view_.pan] } }
    shy = 1
    tv = 0
  }
  function flight(dt) {
    if (fly && (route.v !== 'place' || deep() || grab?.moved)) {
      fly = null
      relabel()
    }
    if (!fly) {
      shy = near(shy, 0, dt, 5)
      return
    }
    shy = 1
    fly.t += Math.min(dt, 0.05)
    const z = rest(),
      c = fly.up,
      e = (u) => u * u * u * (u * (u * 6 - 15) + 10)
    if (!c) {
      const u = e(clamp(fly.t / 1.3, 0, 1)),
        f = fly.from
      view_.zoom = Math.exp(lerp(Math.log(f.zoom), 0, u))
      view_.tilt = lerp(f.tilt, z.tilt, u)
      view_.turn = lerp(f.turn, 0, u)
      view_.pan = f.pan.map((v, i) => lerp(v, z.pan[i], u))
      if (u >= 1) {
        fly = null
        relabel()
      }
      return
    }
    const near_ = z.zoom * lerp(1.4, 1.75, c),
      a = e(clamp(fly.t / 0.8, 0, 1)),
      b = e(clamp((fly.t - 1.15) / 2.5, 0, 1)),
      f = fly.from
    view_.zoom = Math.exp(lerp(lerp(Math.log(f.zoom), Math.log(near_), a), Math.log(z.zoom), b))
    view_.tilt = lerp(lerp(f.tilt, 0.46, a), z.tilt, b)
    view_.turn = lerp(lerp(f.turn, -0.42 * c, a), 0, b)
    view_.pan = f.pan.map((v, i) => lerp(lerp(v, fly.to[i], a), z.pan[i], b))
    if (b >= 1) {
      fly = null
      relabel()
    }
  }
  function tend(I, dt, k, full, cam) {
    const t = weekOf(I.id),
      old = full && oldA > 0.02 && (held || q === 'old'),
      want = old ? Land.WAS : t,
      was = I.lt,
      first = I.fr++ < 1
    // During smooth playback of recorded towns in Places (!full) or large
    // crowds (>2500), pace border/works/fence/plan/shadow rebuilds to ~16 Hz
    // while walkers, boats, clouds and camera keep running at full 60 fps.
    // Paused, scrubbed, reduced-motion, interactive hover/select, and live
    // growing towns still update immediately.
    const smoothPlay =
      !first &&
      !RM &&
      !old &&
      clock.on &&
      !sel &&
      !touched &&
      T(I.id).recorded &&
      (!full || I.n > 2500) &&
      Math.abs(want - was) < 0.5 &&
      Math.abs(want - I.goal) <= 0.5
    const paceLand = smoothPlay && now - (I.ltAt ?? -1) < 0.06
    let workDt = dt
    if (paceLand) {
      I.lt = was
      I.ltDt = (I.ltDt || 0) + dt
    } else {
      workDt = smoothPlay ? dt + (I.ltDt || 0) : dt
      I.ltDt = 0
      I.lt =
        first || RM
          ? want
          : Math.abs(want - was) < 0.02
            ? want
            : near(was, want, workDt, clock.on && Math.abs(want - was) < 3 ? 9 : 5)
      I.ltAt = now
    }
    // A jump along the timeline is a jump. While the weeks just run on, no fence may skip ahead.
    if (first || old || Math.abs(want - I.goal) > 0.5) I.leap = true
    else if (Math.abs(want - was) < 0.5) I.leap = false
    I.goal = want
    if (!I.leap && !T(I.id).recorded && I.lt !== was) I.lt = Land.ease(I, was, I.lt, want)
    const moved = first || Math.abs(I.lt - was) > 1e-4
    I.mood = first ? mood01(I.id, t) : near(I.mood, mood01(I.id, t), dt, 3)
    const top = giant(I.id, stepOf(I.lt))
    I.boss = top && (top.sh[stepOf(I.lt)] >= GIANT || (full && lensNow() === 'biz')) ? I.by[top.id] : null
    if (moved) Land.borders(I, I.lt)
    if (first)
      for (const s of I.shops) {
        s.bays.clear()
        s.target = 0
      }
    const busy = paceLand ? false : Land.works(I, workDt, first || RM) || first
    if (moved || busy) City.yards(I)
    const lens = full ? lensNow() : '',
      me = full ? here(I) : null,
      px = cam.s
    I.fine = px * I.zc > 22
    I.thin = full ? 1 : 0.5
    let hop = !!I.rising
    if (hop) I.shk++
    I.rising = false
    for (const s of I.shops) {
      const w = touched?.f === s.f && touched.id === I.id ? (0.07 * I.hs) / 0.6 : 0,
        l = near(s.lift || 0, w, dt, 18)
      if (Math.abs(l - (s.lift || 0)) > 0.0005) hop = true
      s.lift = Math.abs(l) < 0.0006 ? 0 : l
    }
    const q_ = me?.h && !inside_ ? I.folk[idx(me.h)] : null,
      W_ = q_?.st === 'in' ? I.by[+q_.key.slice(1)] : null
    I.inA = near(I.inA || 0, W_ ? 1 : 0, dt, 6)
    if (W_) I.inS = W_
    else if (I.inA < 0.02) I.inS = null
    const S = me?.f ? I.by[me.f.id] : I.inS,
      u = !S || S.shut ? 0 : me?.f ? closeA : closeA * I.inA
    I.cutS = S && S.live && u > 0.01 ? S : null
    I.cutU = u
    const lit = (s) =>
      touched?.f === s.f && touched.id === I.id
        ? 2
        : S
          ? s === S
            ? 2
            : 0.82
          : lens === 'biz' && !s.live ? 0.4 : 1
    const pk = [lens, me?.f?.id || '', touched?.id === I.id ? touched.f?.id || '' : ''].join(),
      draw_ = moved || busy || I.pk !== pk
    if (draw_) {
      I.pk = pk
      I.dirtyWin = true
      Land.paint(I, { keep: lit, lens: lens === 'biz', mem: 0 })
    }
    // the finer picture of the ground under a close camera
    const W = ((1.25 * Math.max(G.w, G.h)) / px / U) * 0.62
    if (full && W < 46) {
      const [x, y] = [cam.L[0] / U, cam.L[2] / U],
        b = I.wb
      if (!b || Math.hypot(x - b[0], y - b[1]) > b[2] * 0.3 || W > b[2] * 0.95 || W < b[2] * 0.45 || I.dirtyWin) {
        I.wb = [x, y, Math.min(W * 1.3, 60)]
        Land.window(I, ...I.wb)
        I.dirtyWin = false
      }
    } else I.wb = I.winB = null
    const roomFor_ =
      closeA > 0.02
        ? me?.h && inside_
          ? I.homes[I.folk[idx(me.h)].home]
          : me?.home != null
            ? I.homes[me.home]
            : null
        : null // nothing stands in front of a home you look into
    const sw = P_.snowOf(I.mood),
      s8 = Math.round(sw * 8) / 8,
      sn = sw >= SNOW ? Math.max(0.5, s8) : Math.min(0.375, s8),
      far = px * I.hs < 8,
      fk = [
        sn,
        far,
        lens,
        I.cutS?.f.id || '',
        Math.round(u * 40),
        I.boss?.f.id,
        k,
        roomFor_ ? roomFor_.i : '',
        I.parting ? now : I.apart,
      ].join()
    if (draw_ || hop || I.stale || I.fkey !== fk) {
      I.fkey = fk
      I.farmV = (I.farmV || 0) + 1
      const Q = I.farm.clear()
      Q.rooms = []
      Land.build(I, Q, { snow: sn, far, k: stepOf(I.lt), lens, home: roomFor_, open: I.cutS ? { s: I.cutS, u } : null })
      City.sheds(I, Q, { snow: sn, far, k: stepOf(I.lt), lens, home: roomFor_ })
      Land.fences(I, Q, { snow: sn, far, lens, moved })
      Q.send()
      I.shk = (I.shk || 0) + 1
      if (I.cutS) furnish(I, I.cutS, Q.rooms)
    }
    if (I.seeds) {
      const e = performance.now() + (first ? 2 : 5)
      while (performance.now() < e)
        if (I.seeds.next().done) {
          I.seeds = null
          I.shk++
          break
        }
    } else if (I.grown < 1) {
      I.grown = RM ? 1 : Math.min(1, I.grown + dt * 1.3)
      I.shk++
    }
    if (moved || busy) I.shk++
    return { sn, far, lens, me, busy, moved, old }
  }

  // ---- everything that stands still between readings: homes, trees, bridges, pier, hall, tents, care garden
  const landK = (I) => clamp(Math.pow(I.p / 0.43, 0.42), 0.4, 1) * (I.st === 'brack' ? 1 : lerp(1, 0.6, I.city || 0)),
    { camp } = Crowd
  function civic(I, dt, k, o) {
    const { sn, far, me } = o,
      homeOpen = me?.h && inside_ ? (I.homes[I.folk[idx(me.h)]?.home]?.i ?? -1) : -1,
      tents = I.slots.tent || [],
      grow = now - I.born < (I.city ? 3.6 : 2.2),
      room = homeOpen >= 0 && closeA > 0.02 ? homeOpen : -1,
      front = me?.home != null && closeA > 0.02 ? me.home : -1,
      house = me?.home != null ? me.home : touched?.home != null && touched.id === I.id ? touched.home : -1,
      key = [
        sn,
        far,
        k,
        room,
        front,
        I.n,
        grow ? now : 0,
        tents.filter((x) => x != null).length,
        touched?.id === I.id ? touched.hall + '' + touched.care + touched.beach + (touched.home ?? '') : '',
        o.lens,
        I.parting ? now : I.apart,
        I.leafy,
      ].join()
    if (key === I.key) return
    I.key = key
    I.shk++
    const Q = I.still.clear(),
      st = I.st,
      K = lands[st].K,
      F_ = (x, y, yaw = 0, z = 1, up = 0) => {
        const F = Land.F0(I, x, y, yaw, up)
        return z === 1 ? F : Land.sized(F, z)
      },
      hop = (key_) => (touched?.id === I.id && touched[key_] ? 0.07 : 0)
    if (grow)
      for (const h of I.homes)
        h.up = Land.rise(
          clamp(
            (now - I.born - (I.city ? 0.45 : 0)) * (I.city ? 1.25 : 1.9) -
              Math.hypot(h.x - HALL[0], h.y - midY(HALL[0]) - HALL[1]) * (I.city ? 0.045 : 0.035),
            0,
            1,
          ),
        )
    else if (I.homes[0]?.up !== 1) for (const h of I.homes) h.up = 1
    if (!far) for (const h of I.homes) h.gd = Math.min(2, wealthy(I, I.folk[(h.i * 7) % I.folk.length].h, k))
    Land.town(I, Q, { snow: sn, far, skip: room, front, k, hop: touched?.id === I.id ? touched.home : null })
    City.streets(I, {
      sn,
      skip: room,
      front,
      hop: touched?.id === I.id ? touched.home : null,
      key: [
        sn,
        room,
        front,
        I.n,
        grow ? now : 0,
        I.parting ? now : I.apart,
        touched?.id === I.id ? (touched.home ?? '') : '',
      ].join(),
    })
    const rz = clamp(I.hs / 0.44, 0.36, 1)
    {
      const H = Land.hallAt(I)
      P_.hall(Q, { ...H, o: add(H.o, SKY, hop('hall')) }, st, 0, sn)
    }
    for (const X of Crowd.bridges(I)) {
      const y = midY(X) + wig(st, X),
        n = City.grand(I) ? 39 : 13,
        R_ = Crowd.REACH + 0.25
      for (const e of [-1, 1])
        for (const g of [-0.24, 0.24]) {
          const d = e * 1.9,
            h = Crowd.deckOf(st, X, d),
            F = at3([X * U + g, -0.3, (y + d) * U])
          Q.put('box', F, 0, 0, 0, 0.1, h + 0.24, 0.12, '#a89c86')
        }
      for (let i = 0; i < n; i++) {
        const d = (((i + 0.5) / n) * 2 - 1) * R_,
          h = Crowd.deckOf(st, X, clamp(d, -Crowd.REACH, Crowd.REACH)),
          F = at3([X * U, h - 0.06, (y + d) * U])
        Q.put(
          'box',
          F,
          0,
          0,
          0,
          0.68,
          0.06,
          ((2 * R_ * U) / n) * 1.06,
          st === 'brack' ? '#9b7a55' : i % 2 ? '#c9bda8' : '#bfb29c',
        )
        for (const e of [-0.33, 0.33]) {
          if (n < 20 || i % 3 === 1) Q.put('box', F, e, 0.06, 0, 0.035 * rz, 0.11 * rz, 0.035 * rz, '#efe6d3')
          Q.put('box', F, e, 0.06 + 0.09 * rz, 0, 0.03 * rz, 0.03 * rz, ((2 * R_ * U) / n) * 1.06, '#efe6d3')
        }
      }
    }
    {
      const a = PIER,
        r = outR(st, a),
        yaw = Math.PI / 2 - a
      for (let i = 0; i < 8; i++) {
        const v = r - 0.9 + i * 2.2,
          up_ = (w) =>
            i < 4
              ? Math.max(
                  0.2,
                  ...[-1.5, 0, 1.5].flatMap((q) =>
                    (w < r - 1.6 ? [0, 0.5, 1] : [-0.6, 0, 0.6]).map(
                      (e) =>
                        lands[st].height(
                          Math.cos(a) * (w + e) - Math.sin(a) * q,
                          Math.sin(a) * (w + e) + Math.cos(a) * q,
                        ) + 0.015,
                    ),
                  ),
                )
              : 0.2,
          h0 = up_(v - 1.1),
          h1 = up_(v + 1.1),
          wl = Math.hypot(0.44, h1 - h0),
          F = {
            ...at3([Math.cos(a) * v * U, (h0 + h1) / 2, Math.sin(a) * v * U], yaw),
            z: [(Math.cos(a) * 0.44) / wl, (h1 - h0) / wl, (Math.sin(a) * 0.44) / wl],
          }
        if (!i)
          Q.put(
            'box',
            { ...at3([Math.cos(a) * (v - 1.35) * U, h0 - 0.8, Math.sin(a) * (v - 1.35) * U], yaw) },
            0,
            0,
            0,
            0.7,
            0.83,
            0.22,
            '#a89c86',
          )
        const np = I.city ? 4 : 1
        for (let j = 0; j < np; j++)
          Q.put(
            'box',
            F,
            0,
            0,
            ((j + 0.5) / np - 0.5) * wl,
            0.6,
            0.05,
            (wl / np) * 1.02,
            (i * np + j) % 2 ? '#a9794f' : '#b58658',
          )
        if (I.city) {
          for (const e of [-0.28, 0.28]) {
            Q.put('box', F, e, 0.12, 0, 0.014, 0.014, wl * 1.02, '#efe6d3')
            for (const g of [-0.33, 0, 0.33]) Q.put('box', F, e, 0.05, g * wl, 0.014, 0.08, 0.014, '#efe6d3')
            for (const g of [-0.25, 0.25]) Q.put('box', F, e * 0.96, -0.6, g * wl, 0.035, 0.62, 0.035, '#6b4d36')
          }
        } else for (const e of [-0.27, 0.27]) Q.put('box', F, e, -0.6, 0, 0.06, 0.74, 0.06, '#6b4d36')
      } // the board where jobs are pinned
      const z = clamp(I.hs * 1.15, 0.34, 1),
        F = F_(I.board[0], I.board[1], 0.35, z, hop('beach')),
        jobs = clamp(Math.round(16 - (count(I.id, weekOf(I.id), 'l') / T(I.id).hh.length) * 30), 1, 15)
      for (const e of [-0.6, 0.6]) Q.put('box', F, e, 0, 0, 0.07, 1.12, 0.07, '#6b4d36')
      Q.put('box', F, 0, 0.42, 0, 1.3, 0.66, 0.06, '#3c5f80')
      Q.put('roof', F, 0, 1.08, 0, 0.3, 0.16, 1.5, '#6b4d36', 1.571)
      for (let i = 0; i < jobs; i++)
        Q.put(
          'box',
          F,
          -0.5 + (i % 5) * 0.25,
          0.5 + ((i / 5) | 0) * 0.19,
          0.036,
          0.17,
          0.14,
          0.012,
          ['#fffaf0', '#fff2c9', '#e4f0f4'][i % 3],
          0,
          { rz: ((i % 3) - 1) * 0.06 },
        )
    }
    {
      const n = tents.length
      if (n) camp(I, 0)
      const w = I.tentShare || 1
      for (let j = 0; j < n; j += w)
        if (tents.slice(j, j + w).some((v) => v != null)) {
          const [x, y] = camp(I, j),
            z = (I.p / 0.43) * 0.84 * I.tentK
          P_.tent(Q, F_(x, y - ((0.5 * z) / U) * 0.4, (rnd(j) - 0.5) * 0.22, z), j / w, 0)
        }
    }
    {
      const kp = o.lens === 'health' ? 1 : 0,
        z = I.cz
      City.grand(I)
        ? City.hospital(I, Q, kp, sn > 0.4, hop('care'))
        : P_.clinic(Q, F_(CARE[0], CARE[1] - CR[1] * 0.62, 0, z, hop('care')), kp, sn > 0.4)
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * TAU,
          x = CARE[0] + Math.cos(a) * CR[0] * 0.84,
          y = CARE[1] + Math.sin(a) * CR[1] * 0.84,
          dx = x - I.span[0],
          dy = y - I.span[1],
          off = Math.abs(dx * I.span[3] - dy * I.span[2])
        if (off < 2.0 && x < CARE[0]) continue
        const l_ = (TAU / 40) * 0.84 * Math.hypot(CR[0] * Math.sin(a), CR[1] * Math.cos(a)) * U
        Q.put(
          'box',
          F_(x, y, -Math.atan2(Math.sin(a) * CR[0], Math.cos(a) * CR[1])),
          0,
          -0.03,
          0,
          0.13 - 0.05 * (I.city || 0),
          0.17 - 0.05 * (I.city || 0),
          l_ + 0.025,
          sn > 0.4 ? '#d5e0e8' : i % 3 ? '#5a8450' : '#4f7a48',
          0,
          { keep: kp },
        )
      }
      const [ax, ay, dx, dy, l] = I.span,
        n = Math.max(4, Math.round(l / (I.city ? 0.4 : 1.0)))
      for (const [v, h] of [
        [-0.25, I.span[5]],
        [l + 0.1, I.span[6]],
      ])
        Q.put(
          'box',
          { o: [(ax + dx * v) * U, h - 0.5, (ay + dy * v) * U], x: [dy, 0, -dx], y: SKY, z: [dx, 0, dy] },
          0,
          0,
          0,
          0.56,
          0.525,
          0.24,
          '#a89c86',
        )
      for (let i = 0; i < n; i++) {
        const a = i / n,
          b = (i + 1) / n,
          ha = Crowd.careDeck(I, a),
          hb = Crowd.careDeck(I, b),
          w = Math.hypot((l * U) / n, hb - ha),
          v = (a + b) / 2,
          F = {
            o: [(ax + dx * l * v) * U, (ha + hb) / 2 - 0.02, (ay + dy * l * v) * U],
            x: [dy, 0, -dx],
            y: SKY,
            z: [(dx * l * U) / n / w, (hb - ha) / w, (dy * l * U) / n / w],
          }
        Q.put('box', F, 0, 0, 0, 0.46, 0.05, w * 1.02, i % 2 ? '#c9a77a' : '#bd9a6c')
        for (const e of [-0.22, 0.22]) {
          if (!I.city || i % 2)
            Q.put('box', F, e, 0.05, 0, I.city ? 0.016 : 0.03, 0.12, I.city ? 0.016 : 0.03, '#efe6d3')
          Q.put('box', F, e, 0.15, 0, I.city ? 0.016 : 0.024, I.city ? 0.016 : 0.026, w * 1.02, '#efe6d3')
          if (i % (I.city ? 7 : 3) === 1) Q.put('box', F, e, -0.7, 0, 0.05, 0.72, 0.05, '#8d6b4c')
        }
      }
    }
    {
      const L = lands[st],
        z0 = I.leafK || clamp(Math.sqrt(I.p / 0.43), 0.55, 1),
        tk = I.trees ? I.leafK / 0.67 : 1
      I.tops = []
      let sum = 0
      for (const [ti, t] of (I.trees || L.trees).entries()) {
        if (
          (st === 'brack' && Math.abs(t.x - 44) < 3 && Math.abs(t.y - midY(44)) < 15) ||
          I.shops.some((s_) => s_.bays.size && Land.under(s_, t.x, t.y, 1.9 * t.s * tk)) ||
          I.homes.some(
            (h_) =>
              Math.abs(h_.x - t.x) < (I.hs / U) * 0.5 * (h_.wd || 1) + 1.4 * t.s * tk &&
              Math.abs(h_.y - t.y) < (I.hs / U) * 0.5 + 1.4 * t.s * tk,
          )
        )
          continue
        const F = F_(t.x, t.y, t.k * 6),
          kd = L.K.kind,
          s0 = t.s * z0,
          down_ =
            (((sum = (sum * 31 + ti + 7) % 1e9), I.tops).push([
              ti,
              t.x * U,
              Land.height(I, t.x, t.y) + (kd === 'pine' ? 0.6 : kd === 'cypress' ? 1 : 0.9) * s0,
              t.y * U,
              (kd === 'cypress' ? 0.5 : 0.8) * s0,
            ]) &&
              I.leaf?.[ti]) ||
            0,
          s = s0 * (1 - smooth(0, 1, down_)),
          col = sn > 0.4 && t.k > 0.4 ? '#dbe6ee' : L.K.tree[t.c],
          o_ = { keep: 0, sway: far ? 0 : 0.8 }
        if (down_ >= 1) continue
        if (kd === 'pine') {
          for (let i = 0; i < 3; i++)
            Q.put(
              'cone',
              F,
              0,
              (0.1 + i * 0.3) * s,
              0,
              (0.7 - i * 0.17) * s,
              0.55 * s,
              (0.7 - i * 0.17) * s,
              i === 1 ? mixh(col, '#fff2b8', 0.1) : col,
              0,
              o_,
            )
        } else if (kd === 'cypress') Q.put('ball', F, 0, 0.5 * s, 0, 0.26 * s, 1.1 * s, 0.26 * s, col, 0, o_)
        else {
          Q.put('cyl', F, 0, 0, 0, 0.09 * s, 0.4 * s, 0.09 * s, '#6a4d38')
          Q.put('ball', F, 0, 0.6 * s, 0, 0.72 * s, 0.62 * s, 0.72 * s, col, 0, o_)
          Q.put('ball', F, 0.13 * s, 0.8 * s, 0.08, 0.48 * s, 0.4 * s, 0.48 * s, mixh(col, '#fff2b8', 0.14), 0, o_)
        }
      }
      I.topV = sum
    }
    City.still(I, Q)
    fixed(I, Q, F_)
    Q.send()
  }
  // the strongroom, the notice board, the notices on the doors and the gold on the roofs change on their own, so they have their own bag
  // one landmark each, plus what moves around the shore
  function fixed(I, Q, F_) {
    const st = I.st,
      z = (I.landK = landK(I)),
      P = (F, kd, ...a) => Q.put(kd, F, ...a),
      rim = (a, k, yaw = 0, y = 0) => {
        const r = outR(st, a) * k,
          F = at3([Math.cos(a) * r * U, y, Math.sin(a) * r * U], yaw)
        return Land.sized(F, z)
      }
    if (st === 'salt') {
      const F = rim(-0.72, 1.16)
      P(F, 'rock', 0, 0.1, 0, 1.7, 1.4, 1.5, '#cdbfa8', 1)
      P(F, 'rock', 0.2, 0.5, 0, 1.1, 0.9, 0.9, '#ddd0ba', 2)
      P(F, 'taper', 0, 0.8, 0, 0.6, 2.3, 0.6, '#fbf6ec')
      for (const [y, w] of [
        [1.24, 0.605],
        [1.92, 0.545],
        [2.6, 0.485],
      ])
        P(F, 'cyl', 0, y, 0, w, 0.3, w, '#d8503f')
      P(F, 'box', 0, 0.8, 0.28, 0.17, 0.34, 0.08, '#3a6fb4')
      P(F, 'box', 0, 1.68, 0.255, 0.1, 0.14, 0.04, '#33424d')
      P(F, 'cyl', 0, 3.1, 0, 0.6, 0.07, 0.6, '#3f4d5e')
      P(F, 'cyl', 0, 3.16, 0, 0.32, 0.34, 0.32, '#ffe9b0', 0, { e: 1.9 })
      P(F, 'dome', 0, 3.48, 0, 0.46, 0.3, 0.46, '#d8503f')
    }
    if (st === 'verity')
      for (const [a, c] of [
        [2.62, '#d5503d'],
        [2.98, '#e0a02f'],
      ]) {
        const F = rim(a, 1.0, 0, 0.1)
        for (const x of [-0.4, 0.4]) for (const z_ of [-0.32, 0.32]) P(F, 'box', x, -0.5, z_, 0.1, 2.3, 0.1, c)
        P(F, 'box', 0, 1.0, 0.32, 0.8, 0.08, 0.08, c)
        P(F, 'box', 0, 1.75, 0, 1.0, 0.14, 0.8, mixh(c, '#2a1c20', 0.2))
      }
    if (st === 'quill') {
      const m = lands[st].marks[0],
        F = rim(-2.35, 0.965, 0.5, Math.max(0, lands[st].height(m.x, m.y)))
      I.mill = F
      P(F, 'cyl', 0, -0.7, 0, 1.25, 0.75, 1.25, '#a39a8c')
      P(F, 'taper', 0, 0, 0, 1.1, 1.8, 1.1, '#e9dcc6')
      P(F, 'cone', 0, 1.8, 0, 0.92, 0.6, 0.92, '#5b5a6a')
      P(F, 'box', 0, 0, 0.5, 0.26, 0.5, 0.1, '#6b4d36')
    }
    // three boat sheds in a row along the beach, each on its own bit of flat ground, doors and slipways to the water
    if (st === 'halden')
      Land.SHEDS.forEach((a, i) => {
        const r = outR(st, a) * 1.02,
          x = Math.cos(a) * r,
          y = Math.sin(a) * r,
          F = Land.sized(at3([x * U, Math.max(0.05, lands[st].height(x, y)), y * U], -0.72), z),
          [w, h, d, c, door] = [
            [0.8, 0.72, 1.05, '#ece5d6', '#3f5f7a'],
            [0.92, 0.8, 1.15, '#a9443a', '#f1e6d2'],
            [0.8, 0.7, 1.05, '#d9a03f', '#7a4a35'],
          ][i],
          f = d / 2 + 0.01
        P(F, 'box', 0, -0.4, 0, w + 0.1, 0.44, d + 0.1, '#8f8a82')
        P(F, 'box', 0, 0.04, 0, w, h, d, c)
        P(F, 'roof', 0, h + 0.04, 0, w + 0.12, 0.5, d + 0.12, '#465467')
        P(F, 'box', 0, 0.04, f, w * 0.66, h * 0.8, 0.03, door)
        P(F, 'box', 0, 0.04, f + 0.012, 0.02, h * 0.8, 0.03, '#2f3a44')
        P(F, 'box', 0, h + 0.1, f, 0.16, 0.16, 0.04, '#ffdc94', 0, { e: 0.9 })
        const g_ = (s) =>
          Math.max(
            0.015,
            ...[-0.25, 0, 0.25].map((e) =>
              lands[st].height((F.o[0] + F.z[0] * s + F.x[0] * e) / U, (F.o[2] + F.z[2] * s + F.x[2] * e) / U),
            ),
          ) + 0.02
        for (let j = 0; j < (I.city ? 60 : 9); j++) {
          const s = f + j * 0.16,
            a0 = g_(s),
            b0 = g_(s + 0.16)
          if (j > 8 && a0 < 0.04) break
          const l = 0.16 * Math.hypot(F.z[0], F.z[2]),
            n = Math.hypot(l, b0 - a0),
            d_ = Math.hypot(F.z[0], F.z[2])
          Q.put(
            'box',
            {
              o: [F.o[0] + F.z[0] * (s + 0.08), (a0 + b0) / 2 - 0.02, F.o[2] + F.z[2] * (s + 0.08)],
              x: F.x,
              y: SKY,
              z: [((F.z[0] / d_) * l) / n, (b0 - a0) / n, ((F.z[2] / d_) * l) / n],
            },
            0,
            0,
            0,
            w * 0.6,
            0.035,
            n * 1.03,
            j % 2 ? '#a9794f' : '#b58658',
          )
        }
      })
    // loose rocks break up the bare face of Halden's mountain
    const put_ = []
    if (st === 'halden')
      for (let i = 0; i < 90 && put_.length < 34; i++) {
        const a = -0.95 + (rnd(i * 3.1) - 0.5) * 1.25,
          k = 0.965 + rnd(i * 5.3) * 0.08,
          r = outR(st, a) * k,
          x = Math.cos(a) * r,
          y = Math.sin(a) * r,
          h = lands[st].height(x, y),
          g = (0.28 + rnd(i * 7.7) * 0.5) * (1 - 0.62 * (I.city || 0))
        const tip = Math.hypot(
          lands[st].height(x + 1, y) - lands[st].height(x - 1, y),
          lands[st].height(x, y + 1) - lands[st].height(x, y - 1),
        )
        if (
          h < 0.3 ||
          lands[st].height(x + 1, y) + lands[st].height(x - 1, y) > 9 ||
          tip < 0.5 ||
          tip > 2.4 ||
          put_.some((q) => Math.hypot(q[0] - x, q[1] - y) < (q[2] + g) * 3.6)
        )
          continue
        put_.push([x, y, g])
        Q.put(
          'rock',
          at3([x * U, h - g * (0.3 + 0.3 * tip), y * U], i),
          0,
          0,
          0,
          g * 1.2,
          g,
          g,
          i % 3 ? '#8f8d8a' : '#a39f99',
        )
      }
    if (st === 'brack') {
      const X = 44,
        F = Land.sized(at3([X * U, 0, (midY(X) + wig(st, X)) * U], Math.PI / 2), z * 1.1)
      I.lock = F
      for (const e of [-1, 1]) {
        P(F, 'box', e * 0.72, -0.4, 0, 0.36, 2.0, 0.44, '#a89a86')
        P(F, 'hip', e * 0.72, 1.6, 0, 0.52, 0.44, 0.6, '#a2492e')
        {
          const w = I.city ? 0.9 : 1.75,
            x = I.city ? 1.32 : 1.75
          P(F, 'box', e * x, -0.5, 0, w, 0.86, 0.3, '#a89a86')
          P(F, 'box', e * x, 0.36, 0, w, 0.05, 0.38, '#c9bda8')
        }
      }
      P(F, 'box', 0, 1.35, 0, 1.4, 0.12, 0.3, '#8b5a3c')
    }
  }
  // Who the van may be carrying. Only somebody too ill to work ever sends for it, and it stays until it has faded, so
  // looking through the sick finds every van without looking at ten thousand people. Kept up in every picture.
  function ward(I) {
    const S = I.folk,
      J = I.now.J,
      N = J.length,
      asks = (p) => p.want === 2 || p.ride === 2 || p.vs > 0
    let W = I.ward
    const add_ = (i) => {
      if (W.on[i]) return
      W.on[i] = 1
      W.L.push(i)
    }
    if (W?.S !== S) {
      W = I.ward = { S, on: new Uint8Array(S.length), L: [] }
      for (const p of S) if (asks(p)) add_(p.i)
    }
    for (let n = 0; n < N; n++)
      if (J[n] === UNABLE || J[n] === GONE) for (let i = n; i < S.length; i += N) add_(i)
    let m = 0
    for (const i of W.L) {
      const j = J[i % N]
      if (j === UNABLE || j === GONE || asks(S[i])) W.L[m++] = i
      else W.on[i] = 0
    }
    W.L.length = m
    return W.L
  }
  function moving(I, cam, k, full) {
    const sick = ward(I),
      B = I.live.clear(),
      t = RM ? 3 : now,
      st = I.st,
      z = landK(I),
      P = (F, kd, ...a) => B.put(kd, F, ...a)
    if (st === 'verity')
      for (const [a, c] of [
        [2.62, '#d5503d'],
        [2.98, '#e0a02f'],
      ]) {
        const r = outR(st, a),
          F = Land.sized(
            at3([Math.cos(a) * r * U, 0.1 + 0.9 * z, Math.sin(a) * r * U], -a + 1.571 + Math.sin(t * 0.22 + a) * 0.5),
            z,
          ),
          A = { o: add(add(F.o, F.y, 1.12), F.z, 0.2), x: F.x, y: F.y, z: norm(add(mul(F.z, 0.9), F.y, 0.42)) },
          tip = 2.75
        P(F, 'box', 0, 0.87, -0.05, 0.5, 0.5, 0.66, '#f2ead9')
        P(F, 'box', 0, 1.02, 0.29, 0.36, 0.2, 0.02, '#33424d')
        P(F, 'box', 0, 1.37, -0.05, 0.56, 0.07, 0.72, c)
        P(F, 'box', 0, 0.92, -0.52, 0.4, 0.34, 0.3, '#4a4650')
        P(A, 'box', 0, 0, tip / 2, 0.15, 0.13, tip, c)
        const T_ = add(A.o, A.z, tip - 0.08),
          H_ = { o: T_, x: F.x, y: mul(SKY, z), z: F.z },
          d = (T_[1] - 0.42 - Math.sin(t * 0.3 + a) * 0.18) / z - 0.3
        P(H_, 'box', 0, -d, 0, 0.025, d, 0.025, '#2b2a31')
        P(H_, 'box', 0, -d - 0.3, 0, 0.46, 0.3, 0.32, '#3f7f9c')
      }
    if (I.mill) {
      const F = I.mill
      for (let i = 0; i < 4; i++) {
        const b = t * 0.55 + i * 1.571,
          G_ = {
            o: add(add(F.o, F.y, 1.75), F.z, 0.56),
            x: add(mul(F.x, Math.cos(b)), F.y, Math.sin(b)),
            y: add(mul(F.y, Math.cos(b)), F.x, -Math.sin(b)),
            z: F.z,
          }
        P(G_, 'box', 0, 0, 0, 0.05, 1.35, 0.04, '#7a5b42')
        P(G_, 'box', 0.13, 0.3, 0, 0.24, 1.0, 0.02, '#fdf6e6')
      }
    }
    if (I.lock) {
      const v = (t / 26) % 1,
        op = smooth(0.1, 0.3, v) * (1 - smooth(0.6, 0.8, v))
      P(I.lock, 'box', 0, -0.4 + op * 0.8, 0, 1.1, 1.0, 0.1, '#37736c')
    }
    if (I.city) {
      City.sea(I, B, t)
      City.trains(I, B, t)
    } else if (cam.s < 60) City.sea(I, B, t, wet.length || names.length ? (p) => aside(cam, p) : undefined)
    if (!full) return B.send()
    // harvesters work up and down a giant's corn
    const b = I.boss
    I.reapers = []
    if (b?.P.length && Land.CROP(b.f) === 'wheat' && !I.hush) {
      const m = mid(b.P),
        R = Math.sqrt(b.area) * 0.34,
        d = Land.degOf(b.f),
        C = Math.cos(d),
        S = Math.sin(d),
        hz = clamp(I.hs / 0.6, 0.5, 1.1)
      for (let i = 0; i < 2; i++) {
        const s = (t * 0.028 + i * 0.5) % 1,
          up = s < 0.5 ? 1 : -1,
          u = (s < 0.5 ? s * 2 : 2 - s * 2) * 2 - 1,
          L_ = City.gap(I),
          M_ = m[1] * C - m[0] * S,
          v0 = (i ? 1 : -1) * R * 0.72,
          v = b.deps?.length ? Math.round((M_ + v0) / L_) * L_ - M_ : v0,
          x = m[0] + C * u * R * 1.1 - S * v,
          y = m[1] + S * u * R * 1.1 + C * v,
          pad = Land.padOf(I, b),
          clear = Math.min(
            Geo.depth(b.P, x, y) - 1.2 - 2.3 * hz,
            Math.max(Math.abs(x - pad[0]) - pad[2] - 1.6, Math.abs(y - pad[1]) - pad[3] - 1.6),
          )
        if (clear <= 0.02) continue
        I.reapers.push([x, y, 1.45 * hz * Math.min(1, clear / 1.2), -1])
        const F = Land.F0(I, x, y, Math.PI / 2 - d + (up < 0 ? Math.PI : 0)),
          k_ = { keep: lensNow() === 'biz' ? 1 : 0 },
          G_ = Land.sized(F, hz * 0.74 * Math.min(1, clear / 1.2))
        P(G_, 'box', 0, 0.1, 0, 0.42, 0.32, 0.66, '#c8452f', 0, k_)
        P(G_, 'box', 0, 0.42, 0.12, 0.34, 0.24, 0.28, '#33424d', 0, k_)
        P(G_, 'box', 0, 0.66, 0.12, 0.38, 0.04, 0.32, '#c8452f', 0, k_)
        for (const e of [-0.2, 0.2])
          P(G_, 'cyl', e + 0.03, 0.13, -0.2, 0.26, 0.06, 0.26, '#2b2a31', 0, { rz: 1.571, ...k_ })
        P(G_, 'cyl', 0.4, 0.12, 0.46, 0.2, 0.8, 0.2, '#f0c24a', 0, { rz: 1.571, ...k_ })
      }
    }
    // the small white van that carries people who fall ill
    for (const i of sick.filter((i) => I.folk[i].vs > 0.05).sort((a, b) => a - b)) {
      const p = I.folk[i]
      const F = Land.sized(at3([p.x * U, p.z, p.y * U], p.yaw), (I.p / 0.43) * 0.95 * p.vs),
        kp = { keep: lensNow() === 'health' ? 1 : 0 }
      P(F, 'box', 0, 0.07, -0.08, 0.34, 0.34, 0.56, '#fbf8f0', 0, kp)
      P(F, 'box', 0, 0.07, 0.28, 0.32, 0.2, 0.2, '#fbf8f0', 0, kp)
      P(F, 'box', 0, 0.25, 0.24, 0.29, 0.13, 0.1, '#33424d', 0, kp)
      P(F, 'box', 0, 0.2, -0.08, 0.35, 0.06, 0.57, SICK, 0, kp)
      P(F, 'box', 0, 0.41, -0.05, 0.16, 0.012, 0.05, '#e2607f', 0, kp)
      P(F, 'box', 0, 0.41, -0.05, 0.05, 0.013, 0.16, '#e2607f', 0, kp)
      for (const [a, c] of [
        [-0.15, 0.22],
        [0.15, 0.22],
        [-0.15, -0.24],
        [0.15, -0.24],
      ])
        P(F, 'box', a, 0, c, 0.05, 0.13, 0.13, '#1f1c22', 0, kp)
    }
    if (split() && I.id !== 'L_fixed')
      I.deeds > 0.02 &&
        decisionsOf(I.id)
          .filter((d) => d.lever && !(t && clock.t < d.t))
          .forEach((d, i, L) => {
            if (i < L.length - 5) return
            const [a, b] = [
                [-2.45, 1.8],
                [-1.3, 2.25],
                [0, 2.4],
                [1.3, 2.25],
                [2.45, 1.8],
              ][i % 5],
              z = Math.min(3, Land.hallScale(I) / U)
            P_.deed(
              B,
              Land.sized(
                Land.F0(I, HALL[0] + a * z, midY(HALL[0]) + HALL[1] + b * z),
                clamp(I.hs * 1.15, 0.42, 0.85) * I.deeds,
              ),
              d,
              weekOf(I.id),
            )
          })
    Hall.live(I, B, closeA > 0.2)
    B.send()
  }
  function clouds(I, full, close) {
    const B = I.sky.clear()
    if (close) return B.send()
    const c_ = I.city || 0,
      cz = 1 - 0.52 * c_,
      thin = c_ ? smooth(1.6, 1.1, rel()) : 1
    const m = I.mood,
      t = RM ? 3 : now
    for (let i = 0; i < (full ? 5 + Math.round(8 * c_) : 2); i++) {
      const grey = clamp((0.5 - m) * 2, 0, 1),
        a = i * (c_ ? 2.399 : 1.7) + t * 0.012 * cz,
        F = at3(
          full
            ? [
                Math.cos(a) * (12.5 + (i % 6) * 0.9 + (c_ ? rnd(i) * 2 : 0)) * (1 + 0.35 * c_),
                3.2 + (i % 5) * 0.3 - c_,
                Math.sin(a) * (10 + (i % 6) * 0.8) * (1 + 0.3 * c_) - 2,
              ]
            : [Math.cos(a) * 7, 2.6, Math.sin(a) * 4 + 1.5],
        ),
        c = mixh('#ffffff', '#8f9bb0', Math.round(grey * 5) / 5),
        /* no white cloud behind white words */ k_ = thin * (full && I.cam ? clearOf(I.cam.px(F.o)) : 1)
      if (k_ > 0.01)
        for (const [x, y, z, r] of [
          [0, 0, 0, 1.0],
          [0.6, -0.06, 0.1, 0.74],
          [-0.62, -0.08, -0.05, 0.7],
          [0.15, 0.2, -0.2, 0.66],
        ])
          B.put(
            'ball',
            F,
            x * cz * k_,
            y * cz * k_,
            z * cz * k_,
            r * 1.2 * cz * k_,
            r * 0.5 * cz * k_,
            r * 0.9 * cz * k_,
            c,
            0,
            { e: 1.3, a: 1 },
          )
    }
    B.send()
  }
  // a bed for everyone lying in the care garden, there from the moment they arrive
  function cots(I, lens) {
    const tk = T(I.id).k
    if (I.unableF !== I.folk || I.unableK !== I.kk || I.unableN !== I.n || I.unableTK !== tk) {
      const J = I.now.J,
        list = []
      for (let i = 0, len = I.folk.length; i < len; i++) {
        const p = I.folk[i]
        if (J[p.n] === UNABLE) list.push(p)
      }
      I.unable = list
      I.unableF = I.folk
      I.unableK = I.kk
      I.unableN = I.n
      I.unableTK = tk
    }
    const list = I.unable,
      J = I.now.J
    let n = 0,
      s = 0
    for (let i = 0, len = list.length; i < len; i++) {
      const p = list[i]
      if (p.st === 'lie' && J[p.n] === UNABLE && p.size > 0.02) {
        n++
        s += p.i * 7 + (p.size < 1 ? now : 0)
      }
    }
    const key = n + '|' + s + lens
    if (key === I.ckey) return
    I.ckey = key
    I.shk++
    const B = I.cots.clear(),
      k = { keep: lens === 'health' ? 1 : 0 },
      quilt = { ...k, e: k.keep ? 1.85 : 0 },
      z = I.p
    for (let i = 0, len = list.length; i < len; i++) {
      const p = list[i]
      if (p.st === 'lie' && J[p.n] === UNABLE && p.size > 0.02) {
        const F = at3([p.x * U, Math.max(0, lands[I.st].height(p.x, p.y)), p.y * U]),
          u = p.size,
          w = z * I.bedK * u
        B.put('box', F, 0, 0.02 * z, 0, 0.5 * w, 0.14 * z * u, 1.14 * w, '#fbf6ec', 0, k)
        B.put('box', F, 0, 0, -0.55 * w, 0.52 * w, 0.34 * z * u, 0.05 * w, '#c9a77a', 0, k)
        B.put('box', F, 0, 0.16 * z, -0.42 * w, 0.34 * w, 0.06 * z * u, 0.2 * w, '#ffffff', 0, k)
        B.put('box', F, 0, 0.13 * z, 0.2 * w, 0.52 * w, 0.2 * z * u, 0.74 * w, SICK, 0, quilt)
        B.put('ball', F, 0, 0.3 * z * u, 0.12 * w, 0.4 * w, 0.17 * z * u, 0.62 * w, SICK, 0, quilt)
        B.put('box', F, 0, 0.3 * z * u, -0.14 * w, 0.5 * w, 0.06 * z * u, 0.1 * w, '#fff3f6', 0, k)
      }
    }
    B.send()
  }

  // ---- inside a shop: floor, low walls, and what the trade needs. Bays are 1.2 wide and 1.56 deep.
  function furnish(I, s, rooms) {
    const B = (I.live2 ||= new GX.Bag()),
      have = new Set(rooms.map((r) => r.c + ',' + r.r)),
      kind = Land.CROP(s.f),
      b = P_.brand(I.id, s.f),
      u = easeOut(clamp(I.cutU * 1.3 - 0.15, 0, 1)),
      pz = (0.44 * I.hs) / s.m
    B.clear()
    I.indoor = []
    const G0 = rooms[0]?.G
    for (const { G: g, c, r, v } of rooms) {
      const P = (kd, x, y, z, a, h, d, col, ry, o) =>
          B.put(kd, g, x, y * u, z, a, Math.max(0.002, h * u), d, col, ry || 0, o),
        dz = (s.g > 0.35 && (c || r)) || have.has(c + ',' + (r + 1)) ? 1.56 : 1.24,
        z1 = -dz,
        gap = (a, b_) => !have.has(a + ',' + b_),
        wl = mixh(b.wall, '#fff6e4', 0.25)
      P('box', 0, -0.02, z1 / 2, 1.22, 0.055, dz, '#b98a5c')
      for (let i = 0; i < 5; i++) P('box', 0, 0.034, (-(i + 0.5) * dz) / 5, 1.2, 0.004, 0.012, '#8f6640')
      if (gap(c, r + 1)) P('box', 0, 0.03, z1 + 0.03, 1.24, 0.62, 0.06, wl)
      if (gap(c - 1, r)) P('box', -0.6, 0.03, z1 / 2, 0.05, 0.3, dz, wl)
      if (gap(c + 1, r)) P('box', 0.6, 0.03, z1 / 2, 0.05, 0.3, dz, wl)
      if (r === 0 && (c || r)) P('box', 0, 0.03, -0.02, 1.2, 0.12, 0.05, wl)
      if (!c && !r) {
        for (const x of [-0.46, 0.46]) P('box', x, 0.03, -0.02, 0.3, 0.12, 0.05, wl)
      }
      const N = Math.abs(c * 5 + r * 3),
        goods = {
          wheat: ['#d9a24f', '#c98a3a', '#e8c07a'],
          beds: ['#6fa04a', '#b8543f', '#e0923a'],
          vines: ['#8d3f56', '#e6d9a8', '#c9654c'],
          orchard: ['#e2603f', '#f4b04a', '#7fa84a'],
          flowers: ['#e98a5a', '#f2c14a', '#f7ecd8'],
          glass: ['#5f9450', '#c94f5a', '#8fb84e'],
        }[kind] || ['#d9a12f', '#5b7fa6', '#94323e']
      if (!c && !r) {
        P('box', 0.08, 0.03, -0.62, 0.78, 0.3, 0.2, '#a9794f')
        P('box', 0.08, 0.33, -0.62, 0.82, 0.025, 0.24, '#efe1c8')
        P('box', 0.34, 0.355, -0.62, 0.14, 0.1, 0.13, '#4a4650')
        P('box', 0.34, 0.4, -0.55, 0.09, 0.04, 0.02, '#ffdc94', 0, { e: 1.2 })
        for (let i = 0; i < 4; i++) P('ball', -0.22 + i * 0.1, 0.36, -0.6, 0.085, 0.08, 0.085, goods[i % 3])
        I.indoor.push([g, 0.12, -0.86, 0])
      }
      const shelf = (x, z, w, ry = 0) => {
        P('box', x, 0.03, z, w, 0.5, 0.14, '#8d6343', ry)
        for (let y = 0; y < 3; y++)
          for (let i = 0; i < Math.round(w / 0.1); i++)
            P(
              'box',
              x + (ry ? 0 : -w / 2 + (i + 0.5) * 0.1),
              0.07 + y * 0.16,
              z + (ry ? -w / 2 + (i + 0.5) * 0.1 : 0.06),
              0.08,
              0.1,
              0.07,
              goods[(i + y + N) % 3],
              ry,
            )
      }
      if (kind === 'wheat') {
        if (N % 2 || (!c && !r)) {
          P('box', -0.36, 0.03, z1 + 0.22, 0.36, 0.5, 0.3, '#8a5a46')
          P('box', -0.36, 0.16, z1 + 0.375, 0.22, 0.16, 0.02, '#ffb34a', 0, { e: 1.8 })
          P('box', -0.36, 0.53, z1 + 0.16, 0.12, 0.4, 0.12, '#6d463a')
        }
        shelf(0.24, z1 + 0.12, 0.5)
        if (c || r) {
          P('box', 0.1, 0.03, -0.55, 0.62, 0.26, 0.3, '#cda06a')
          for (let i = 0; i < 6; i++)
            P('ball', -0.12 + (i % 3) * 0.2, 0.3, -0.62 + ((i / 3) | 0) * 0.14, 0.15, 0.09, 0.1, goods[i % 3])
        }
      } else if (kind === 'sheets') {
        for (let i = 0; i < 3; i++) {
          const x = -0.38 + i * 0.38
          P('box', x, 0.03, z1 + 0.2, 0.32, 0.38, 0.28, '#f4f1ea')
          P('cyl', x, 0.2, z1 + 0.35, 0.2, 0.02, 0.2, '#7fb3c8', 0, { rx: 1.571, e: 0.5 })
        }
        if (c || r) {
          P('box', 0, 0.03, -0.5, 0.8, 0.26, 0.3, '#a9794f')
          for (let i = 0; i < 4; i++)
            P(
              'box',
              -0.28 + i * 0.19,
              0.29,
              -0.5,
              0.15,
              0.05 + (i % 3) * 0.04,
              0.2,
              ['#ffffff', '#dbe8f4', '#f6dbe0', '#f7efe0'][i],
            )
        }
      } else if (kind === 'cars' || kind === 'timber') {
        P('box', 0.22, 0.03, z1 + 0.14, 0.62, 0.26, 0.2, '#8d6343')
        P('box', 0.22, 0.29, z1 + 0.14, 0.66, 0.03, 0.24, '#cda06a')
        for (let i = 0; i < 5; i++)
          P(
            'box',
            0 + i * 0.11,
            0.42 + (i % 2) * 0.04,
            z1 + 0.07,
            0.03,
            0.14,
            0.02,
            ['#c9d2d8', '#d9553f', '#e6c04a'][i % 3],
          )
        if (kind === 'cars' && (c || r))
          P_.car(B, { ...g, y: mul(g.y, u) }, 0, -0.62, 0.3, ['#d9553f', '#3f7fa8', '#e6c04a'][N % 3], 0)
        else if (c || r)
          for (let i = 0; i < 5; i++)
            P(
              'box',
              -0.2 + (i % 2) * 0.1,
              0.03 + (i >> 1) * 0.07,
              -0.6 + (i % 2) * 0.14,
              0.7,
              0.06,
              0.11,
              ['#b98a56', '#cda06a', '#a9774a'][i % 3],
            )
      } else if (kind === 'crates' || kind === 'paper') {
        for (let i = 0; i < 7; i++)
          P(
            'box',
            -0.4 + (i % 4) * 0.26,
            0.03 + (i > 3 ? 0.24 : 0),
            z1 + 0.2,
            0.22,
            0.22,
            0.22,
            ['#b98a56', '#cda06a', '#a9774a'][(i + N) % 3],
            (rnd(i + N) - 0.5) * 0.3,
          )
        if (kind === 'paper') {
          P('box', -0.2, 0.03, -0.5, 0.4, 0.34, 0.36, '#5a6672')
          P('cyl', -0.2, 0.4, -0.5, 0.16, 0.36, 0.16, '#c9d2d8', 0, { rz: 1.571 })
          P('box', 0.28, 0.03, -0.5, 0.26, 0.1 + (N % 4) * 0.07, 0.3, '#ffffff')
        } else if (c || r) P('box', 0.1, 0.03, -0.52, 0.5, 0.26, 0.36, '#cda06a')
      } else if (kind === 'garden') {
        for (const x of [-0.3, 0.3]) {
          P('box', x, 0.22, z1 + 0.07, 0.26, 0.36, 0.02, '#cfe6ea', 0, { e: 0.5 })
          P('box', x, 0.03, z1 + 0.42, 0.16, 0.16, 0.16, '#a35a86')
          P('box', x, 0.19, z1 + 0.5, 0.16, 0.2, 0.03, '#a35a86')
        }
      } else {
        shelf(-0.1, z1 + 0.12, 0.9)
        if (c || r)
          for (let i = 0; i < 2; i++) {
            P('box', -0.3 + i * 0.6, 0.03, -0.55, 0.36, 0.2, 0.5, '#a87f55')
            for (let j = 0; j < 6; j++)
              P(
                'ball',
                -0.4 + i * 0.6 + (j % 2) * 0.18,
                0.22,
                -0.72 + (j >> 1) * 0.17,
                0.15,
                0.13,
                0.15,
                goods[(j + i + N) % 3],
              )
          }
      }
      if (c || r) I.indoor.push([g, N % 2 ? 0.38 : -0.4, -0.8, N % 2 ? -1.2 : 1.2])
      else if (s.live && s.f.st[0] > 1) I.indoor.push([g, -0.34, z1 + 0.52, Math.PI])
    }
    B.send()
  }

  // ---- inside a home. The furniture is what they can afford, the box on the table is what they have put by.
  function roomOf(I, h, k, t, u) {
    const B = (I.live2 ||= new GX.Bag()),
      p = I.folk[idx(h)],
      H_ = I.homes[p.home],
      F = Land.sized(Land.F0(I, H_.x, H_.y, 0, I.st === 'brack' ? (0.62 * I.p) / 0.6 : 0.02), I.p / 0.6),
      v = hp(h, k),
      sv = saved(h, t),
      gd = garden(sv),
      m = householdValue(h, 'm', t) / 100,
      st = I.st,
      K = P_.LOOK[st],
      wall = K.walls[Math.floor(rnd(H_.i * 3.3 + 5) * K.walls.length)],
      o = { keep: 1, e: 1.38 },
      W = 1.7,
      D = 1.25,
      H = 1.05,
      hex = (c) =>
        c.replace(
          /rgb\((\d+),(\d+),(\d+)\)/,
          (_, a, b, c_) => '#' + [a, b, c_].map((x) => (+x).toString(16).padStart(2, '0')).join(''),
        ),
      paper = mixh(hex(ramp(['#7d8fae', '#cdb796', '#f0cf94'], Math.round(m * 12) / 12)), wall, 0.12),
      P = (kd, x, y, z, a, b, c, col, ry, op) =>
        B.put(kd, F, x, y * u, z, a, Math.max(0.002, b * u), c, col, ry || 0, op || o)
    B.clear()
    P('box', 0, -0.3, 0, W + 0.16, 0.32, D + 0.14, '#8d8378')
    P('box', 0, 0, 0, W, 0.03, D, '#b98a5c')
    for (let i = 0; i < 6; i++) P('box', 0, 0.028, -D / 2 + ((i + 0.5) * D) / 6, W, 0.006, 0.012, '#8f6640')
    P('box', 0, 0.03, -D / 2, W + 0.1, H, 0.06, paper)
    for (const e of [-1, 1]) P('box', e * (W / 2 + 0.03), 0.03, 0, 0.06, H * 0.62, D + 0.06, wall)
    if (st === 'verity' || st === 'salt') P('box', 0, 0.03 + H, -D / 2, W + 0.2, 0.1, 0.12, '#f6ead6')
    else P('roof', 0, 0.03 + H, -D / 2, W + 0.16, 0.5, 0.07, wall)
    if (st === 'brack') {
      P('box', 0, -0.32, 0.1, W + 0.36, 0.06, D + 0.5, '#b0906a')
      for (const x of [-0.8, 0.8]) for (const z of [-0.55, 0.8]) P('cyl', x, -0.75, z, 0.1, 0.45, 0.1, '#5f4a38')
    }
    P('box', 0, 0.1, -D / 2 + 0.035, W, 0.06, 0.02, '#fff4e2')
    const sky = hex(ramp(['#5f7fae', '#8fa9bf', '#ffd98a'], Math.round(m * 12) / 12))
    P('box', 0.02, 0.48, -D / 2 + 0.035, 0.4, 0.4, 0.03, '#fff4e2')
    P('box', 0.02, 0.51, -D / 2 + 0.05, 0.34, 0.34, 0.02, sky, 0, { keep: 1, e: 1.7 })
    P('box', 0.02, 0.51, -D / 2 + 0.065, 0.02, 0.34, 0.01, '#fff4e2')
    P('box', 0.02, 0.67, -D / 2 + 0.065, 0.34, 0.02, 0.01, '#fff4e2')
    for (const x of [-0.24, 0.28]) P('box', x, 0.44, -D / 2 + 0.08, 0.1, 0.5, 0.03, gd > 0 ? '#c9654c' : '#b9b0a2')
    P('box', -0.56, 0.03, -0.22, 0.46, 0.16, 0.8, '#8d6343')
    P('box', -0.56, 0.17, -0.22, 0.43, 0.09, 0.77, '#fbf6ec')
    P('box', -0.56, 0.03, -0.6, 0.48, 0.42, 0.05, '#8d6343')
    P('box', -0.56, 0.25, -0.5, 0.3, 0.06, 0.16, '#ffffff')
    const blanket = h.J[k] === GONE || (v === 2 && !I.health) ? K.tree[0] : HEALTH_COLORS[v]
    P('box', -0.56, 0.24, 0, 0.45, 0.05, 0.36, blanket)
    P('box', -0.24, 0.03, -0.5, 0.16, 0.24, 0.16, '#a9794f')
    if (v < 2 && h.J[k] !== GONE) {
      P('cyl', -0.26, 0.27, -0.5, 0.05, 0.12, 0.05, '#c94f6d')
      P('cyl', -0.21, 0.27, -0.47, 0.04, 0.08, 0.04, '#f4efe4')
    } else P('box', -0.24, 0.27, -0.5, 0.1, 0.03, 0.12, '#5f7fae', 0.4)
    P('box', 0.66, 0.03, -0.44, 0.34, 0.4, 0.3, '#4a4650')
    P('box', 0.66, 0.43, -0.44, 0.36, 0.03, 0.32, '#6d6a78')
    P('cyl', 0.6, 0.46, -0.44, 0.13, 0.1, 0.13, '#c9553f')
    P('box', 0.66, 0.12, -0.285, 0.2, 0.16, 0.02, '#ffb34a', 0, { keep: 1, e: 1.8 })
    P('cyl', 0.76, 0.46, -0.52, 0.07, 0.6, 0.07, '#4a4650')
    P('box', 0.66, 0.74, -0.56, 0.4, 0.025, 0.12, '#a9794f')
    for (let i = 0; i < 4; i++)
      P(
        'cyl',
        0.52 + i * 0.09,
        0.765,
        -0.56,
        0.06,
        0.08 + (i % 2) * 0.03,
        0.06,
        ['#d9a12f', '#94323e', '#6f8344', '#e8e0cf'][i],
      )
    P('box', 0.42, 0.3, 0.12, 0.5, 0.035, 0.34, '#a9794f')
    for (const x of [0.2, 0.64]) for (const z of [-0.01, 0.25]) P('box', x, 0.03, z, 0.035, 0.28, 0.035, '#8d6343')
    if (gd === 0) {
      P('cyl', 0.42, 0.335, 0.12, 0.1, 0.1, 0.1, '#a9b4bd')
      if (sv > 8) P('cyl', 0.42, 0.43, 0.12, 0.06, 0.015, 0.06, '#e0b03f')
    } else if (gd < 3) {
      P('box', 0.4, 0.335, 0.12, 0.2, 0.1 + (gd - 1) * 0.03, 0.15, '#7a4f34')
      P('box', 0.4, 0.435 + (gd - 1) * 0.03, 0.05, 0.2, 0.02, 0.15, '#8f6040', 0, { ...o, rx: -1.0 })
      const n = clamp(Math.round(sv / 120), 1, 12)
      for (let i = 0; i < n; i++)
        P(
          'box',
          0.34 + (i % 3) * 0.06,
          0.42 + (gd - 1) * 0.03 + Math.floor(i / 3) * 0.014,
          0.12,
          0.05,
          0.012,
          0.11,
          i % 2 ? '#8fbf8a' : '#79ad78',
        )
    } else {
      P('box', 0.42, 0.335, 0.12, 0.3, 0.26, 0.26, '#5d6b78')
      P('box', 0.42, 0.36, 0.25, 0.24, 0.2, 0.02, '#7f8f9c')
      P('cyl', 0.47, 0.45, 0.265, 0.07, 0.02, 0.07, '#e0b03f', 0, { ...o, rx: 1.571 })
      const n = clamp(Math.round(sv / 1500), 1, 16)
      for (let i = 0; i < n; i++)
        P(
          'box',
          0.32 + (i % 4) * 0.068,
          0.6 + Math.floor(i / 4) * 0.032,
          0.12,
          0.058,
          0.03,
          0.13,
          i % 2 ? '#8fbf8a' : '#79ad78',
        )
    }
    if (h.s[k] === 'l')
      for (let i = 0; i < 4; i++)
        P('box', 0.26 + i * 0.1, 0.337 + i * 0.002, 0.23 - (i % 2) * 0.06, 0.085, 0.004, 0.11, '#fffaf0', i * 0.5)
    const job =
      h.s[k] === 'w' ? { f: '#fbf4e6', s: '#3f4a56', c: '#8fd3bd', p: '#f08a2c', h: '#5b4a78' }[h.sec[k]] : null
    P('box', 0.38, 0.86, -D / 2 + 0.05, 0.2, 0.025, 0.05, '#8d6343')
    if (job) P('box', 0.38, 0.5, -D / 2 + 0.06, 0.16, 0.36, 0.03, job)
    if (gd > 0) {
      P('cyl', 0, 0.032, 0.22, 0.8, 0.01, 0.6, '#b8553f')
      P('cyl', 0, 0.036, 0.22, 0.6, 0.01, 0.44, '#e6c58c')
      P('box', -0.42, 0.62, -D / 2 + 0.04, 0.22, 0.18, 0.02, '#d9a03f')
      P('box', -0.42, 0.64, -D / 2 + 0.05, 0.18, 0.14, 0.02, '#4f8f8a')
    }
    if (gd > 1) {
      P('box', -0.81, 0.03, 0.36, 0.1, 0.6, 0.34, '#7a4f34')
      for (let r = 0; r < 2; r++)
        for (let i = 0; i < 5; i++)
          P(
            'box',
            -0.77,
            0.1 + r * 0.25,
            0.24 + i * 0.06,
            0.09,
            0.16 - (i % 2) * 0.03,
            0.045,
            ['#94323e', '#3f7f7a', '#d9a12f', '#3c5680', '#e3d3b0'][(i + r) % 5],
          )
    }
    if (gd > 2) {
      P('cyl', 0.76, 0.03, -0.12, 0.03, 0.72, 0.03, '#3f3d47')
      P('taper', 0.76, 0.7, -0.12, 0.22, 0.16, 0.22, '#ffe0a0', 0, { keep: 1, e: 1.8 })
    }
    if (m > 0.55) {
      P('cyl', 0.58, 0.335, 0.06, 0.06, 0.09, 0.06, '#5f8fb8')
      for (let i = 0; i < 3; i++)
        P('ball', 0.55 + i * 0.03, 0.46 + (i % 2) * 0.03, 0.06, 0.06, 0.06, 0.06, ['#ff8f6b', '#ffd45e', '#fff0f4'][i])
    }
    B.send()
    return F
  }
  const garden = (v) => (v < 40 ? 0 : v < 400 ? 1 : v < 2500 ? 2 : 3),
    idx = (h) => h.i

  // ---- where the camera wants to be
  const rowH = (s) => (s.y1 - s.y0) / Math.max(3, Math.ceil(placesNow().length / 2))
  // the lowest, straightest angle from which nothing stands between you and the person; kept until something does
  function clearView(I, p) {
    const last = I.vw?.p === p ? I.vw : null
    if (last && last.pose === p.st && last.key === I.key && last.farm === I.farmV) {
      if (now - last.t < 0.25 || (last.x === p.x && last.y === p.y && last.z === p.z)) return last.a
    }
    const origin = [p.x * U, p.z, p.y * U]
    const walls = solids(I, { s: 1e4 })
    for (const b of I.yardL || []) {
      const t = { glass: 0.4, sheets: 0.5, orchard: 0.7 }[b.kd]
      if (!t || !Solid.shown(I, b)) continue
      const r = b.d < 0 ? (0.27 * I.zc) / U : 0,
        X = r || Math.abs(b.w * b.c) + Math.abs(b.d * b.s),
        Y = r || Math.abs(b.w * b.s) + Math.abs(b.d * b.c),
        h = Land.height(I, b.x, b.y)
      walls.push([[(b.x - X) * U, h, (b.y - Y) * U], [(b.x + X) * U, h + t * I.zc, (b.y + Y) * U], {}])
    }
    const nearby = walls.filter(([lo, hi, z]) => {
      const r = viewReach(hi[1] - p.z, I.p)
      return !z.tents && hi[0] >= origin[0] - r && lo[0] <= origin[0] + r &&
        hi[2] >= origin[2] - r && lo[2] <= origin[2] + r
    })
    for (const bag of [I.still, I.farm, I.tops_]) nearbyBuildings(nearby, bag, origin, I.p)
    const a = clearAngle(origin, I.p, p.st, nearby, !p.fade && last?.a)
    I.vw = { p, pose: p.st, x: p.x, y: p.y, z: p.z, key: I.key, farm: I.farmV, t: now, a }
    return a
  }
  function aim(I, z) {
    const h = I.hs,
      box = (x, y, w, up = 0.3, el = 0.62, tall = w * 0.8) => ({
        L: [x * U, Land.height(I, x, y) + up, y * U],
        w,
        tall,
        el,
      })
    if (z.h) {
      const p = I.folk[idx(z.h)]
      if (inside_) {
        const H = I.homes[p.home]
        return box(H.x, H.y, I.p * 3.5, I.p * 0.75, 0.42, I.p * 2.7)
      }
      if (p.st === 'in' && I.by[+p.key.slice(1)]) {
        const s = I.by[+p.key.slice(1)]
        if (p.px && I.cutS === s)
          return { L: [p.px[0], p.px[1] + I.p * 0.5, p.px[2]], w: I.p * 5.4, tall: I.p * 4.2, el: 0.72, az: 0, live: 1 }
        return { ...box(s.bx, s.by - (0.6 * s.m) / U, 2.0 * s.m, 0.3 * s.m, 0.85, 1.8 * s.m) }
      }
      const v = clearView(I, p)
      I.want = { p, at: [p.x * U, p.y * U, I.p * 1.7] }
      return {
        L: [p.x * U, p.z + I.p * (p.st === 'lie' ? 0.1 : 0.52), p.y * U],
        w: I.p * 4.4,
        tall: I.p * 3.1,
        el: v[0],
        az: v[1],
        live: 1,
      }
    }
    if (z.f) {
      const s = I.by[z.f.id]
      // A business can move from its old field to a market stall.
      const stall = !s?.live && Land.stallSpot(I, z.f)
      if (stall) return box(stall.x, stall.y, 3.2 * h, 0.3 * h, 0.6)
      if (s && (s.live || s.shut)) {
        const w = Math.max(2.5 * h, s.box[2] * 2 * U * 1.5),
          d = s.box[3] * 2 * U
        return {
          ...box(
            s.box[0],
            s.box[1] + (0.25 * h) / U,
            Math.min(w, 7),
            0.28 * h,
            0.74,
            Math.max(w * 0.6, d * 0.9 + h * 1.6),
          ),
        }
      }
      if (z.f.k === 'Healthcare') return aim(I, { care: 1 })
      return aim(I, { hall: 1 })
    }
    if (z.care) return box(CARE[0], CARE[1] - 1, CR[0] * 2 * U * 0.98, 0.1, 0.86, CR[1] * 2 * U * 0.9)
    if (z.beach) {
      const a = PIER + 0.06
      return box(
        Math.cos(a) * outR(I.st, a) * 0.985,
        Math.sin(a) * outR(I.st, a) * 0.985,
        4.4 * clamp(h / 0.6, 0.55, 1.2),
        0.15,
        0.66,
      )
    }
    if (z.tents) {
      const [x, y] = camp(I, 1)
      return box(x, y, 3.4 * clamp(I.p / 0.3, 0.5, 1.3), 0.1, 0.7)
    }
    if (z.home != null) {
      const H = I.homes[z.home]
      if (H.segs)
        return box(
          H.x,
          H.y + (0.5 * h) / U,
          Math.max(2.4 * h * H.wd, H.tall * 0.8),
          H.tall * 0.42,
          0.5,
          H.tall * 1.05 + 1.1 * h,
        )
      return box(H.x, H.y + (0.5 * h) / U, 2.7 * h, 0.3 * h, 0.5)
    }
    if (z.hall && sel?.hall) {
      const A = Hall.aim(I, box)
      if (split() && Hall.tab === 'money') A.w *= 1.3
      return A
    }
    return box(
      HALL[0],
      midY(HALL[0]) + HALL[1] + 0.6,
      5.0 * Land.hallScale(I) * (split() ? 1.35 : 1),
      0.5 * Land.hallScale(I),
      0.55,
    )
  }
  function camsFor(s) {
    const w = s.x1 - s.x0,
      h = s.y1 - s.y0,
      v = route.v,
      out = {},
      V = view_,
      put = (id, x, y, r, clip, o = {}) =>
        (out[id] = {
          L: [1.2 + V.pan[0], 0.2, 0.9 + V.pan[1]],
          el: V.tilt,
          az: V.turn,
          d: City.away(cityNow()),
          s: r / 11.6,
          ax: x,
          ay: y,
          far: 70,
          clip,
          full: 0,
          ...o,
        }),
      still = { L: [1.35, 0.2, 1.0], el: 0.95, az: 0 }
    if (v === 'places') {
      if (wide) {
        const L = placesNow(),
          top = Math.ceil(L.length / 2),
          H = (h - 6) / 2,
          r = Math.min((w * 0.42) / top, (H - 70) / 1.66),
          x = (i) =>
            L.length === 5
              ? [0.18, 0.5, 0.82, 0.36, 0.68][i]
              : i < top
                ? 0.18 + (i * 0.64) / (top - 1)
                : 0.18 + ((i - top + (L.length % 2) / 2) * 0.64) / (top - 1)
        L.forEach((p, i) =>
          put(
            p.id,
            s.x0 + w * x(i),
            s.y0 + H * (i >= top ? 1 : 0) + 66 + r * 0.66,
            r,
            null,
            still,
          ),
        )
      } else {
        const H = rowH(s),
          r = Math.min(w * 0.222, (H - 44) * 0.6)
        placesNow().forEach((p, i) =>
          put(p.id, s.x0 + w * (i % 2 ? 0.75 : 0.255), s.y0 + H * (i >> 1) + 42 + (H - 44) * 0.5, r, null, still),
        )
      }
    }
    if (v === 'place')
      put(
        route.a,
        s.x0 + w * 0.5,
        s.y0 + h * (wide ? 0.475 : 0.5),
        (wide ? Math.min(w * 0.4, h * 0.5) : Math.min(w * 0.468, h * 0.56)) * V.zoom,
        null,
        { full: 1 },
      )
    if (v === 'compare')
      pair.forEach((id, i) =>
        wide
          ? put(
              id,
              s.x0 + w * (i ? 0.75 : 0.25),
              s.y0 + h * 0.52,
              Math.min(w * 0.22, h * 0.485) * V.zoom,
              [s.x0 + (i ? w / 2 + 1.5 : 0), 0, s.x0 + (i ? w : w / 2 - 1.5), s.y1],
              { full: 1 },
            )
          : put(
              id,
              s.x0 + w * 0.56,
              s.y0 + h * (i ? 0.77 : 0.27),
              Math.min(w * 0.4, h * 0.275) * V.zoom,
              [0, i ? s.y0 + h / 2 + 1.5 : 0, G.w, i ? s.y1 : s.y0 + h / 2 - 1.5],
              { full: 1 },
            ),
      )
    if (v === 'leaders' && !route.a)
      LEADERS.forEach((p, i) =>
        wide
          ? put(p.id, s.x0 + w * (0.13 + i * 0.247), s.y0 + h * 0.52, Math.min(w * 0.115, h * 0.3), null, still)
          : put(
              p.id,
              s.x0 + w * (i % 2 ? 0.75 : 0.255),
              s.y0 + h * (i > 1 ? 0.5 : 0) + 42 + (h / 2 - 44) * 0.46,
              Math.min(w * 0.225, (h / 2 - 44) * 0.5),
              null,
              still,
            ),
      )
    if (v === 'leaders' && route.a) {
      const X = s.x0 + w * seam,
        o = { full: 1 },
        r = Math.min(w * 0.43, h * 0.485) * V.zoom,
        x = s.x0 + w * 0.5,
        y = s.y0 + h * 0.535
      if (split()) {
        put(route.a, x, y, r, [s.x0, 0, X, s.y1], o)
        put('L_fixed', x, y, r, [X, 0, s.x1, s.y1], o)
      } else put(route.a, x, y, r, null, o)
    }
    // a town can join while Places is open, before anything has asked for its island
    for (const id in out) isle(id).want = null
    if (deep())
      for (const id in out) {
        const I = isl[id],
          z = here(I)
        if (!z || !out[id].full || !I.ready) continue
        const A = aim(I, z),
          c = out[id].clip,
          X0 = c ? Math.max(c[0], s.x0) : s.x0,
          X1 = c ? Math.min(c[2], s.x1) : s.x1,
          Y0 = c ? Math.max(c[1], s.y0) : s.y0,
          Y1 = c ? Math.min(c[3], s.y1) : s.y1,
          ww = Math.max(60, X1 - X0),
          hh = Math.max(80, Y1 - Y0)
        Object.assign(out[id], {
          L: A.L,
          el: clamp(A.el + hero.tilt, 0.2, 1.35),
          az: hero.turn + (A.az || 0),
          d: 26,
          s: Math.min((ww * 0.94) / A.w, (hh * 0.8) / A.tall) * hero.zoom,
          ax: (X0 + X1) / 2,
          ay: Y0 + hh * 0.54,
          hero: 1,
          live: A.live,
        })
      }
    for (const id in out) duck(isl[id])
    return out
  }
  // The crops round the person you follow bend down, and stand up again behind them, a little on every frame.
  function duck(I) {
    const w = I.want,
      d = RM ? 1 : Math.min(0.1, now - (I.duckT ?? now)) / 0.4
    if (!w) I.vw = null
    I.duckT = now
    if (w && (!I.duckU || I.duckP === w.p)) {
      I.duckP = w.p
      I.duckA = w.at
      I.duckU = Math.min(1, (I.duckU || 0) + d)
    } else I.duckU = Math.max(0, (I.duckU || 0) - d)
    const u = I.duckU
    I.hold = u ? [...I.duckA, u * u * (3 - 2 * u)] : null
  }
  function leaves(I, dt) {
    const p = sel?.h && !inside_ && onIsle(I.id) && closeA > 0.02 && I.want ? I.want.p : null,
      L = (I.leaf ||= {})
    if (!p && !I.leafy) return
    const c = I.c,
      d = [Math.sin(c.az) * Math.cos(c.el), Math.sin(c.el), Math.cos(c.az) * Math.cos(c.el)],
      o = p && [p.x * U, p.z + I.p * 0.5, p.y * U]
    let hid = '',
      on = 0
    for (const [i, x, y, z, r] of I.tops || []) {
      let w = 0
      if (p) {
        const q = [x - o[0], y - o[1], z - o[2]],
          u = q[0] * d[0] + q[1] * d[1] + q[2] * d[2]
        w = u > -r && u < 12 && Math.hypot(q[0] - d[0] * u, q[1] - d[1] * u, q[2] - d[2] * u) < r + I.p * 0.5 ? 1 : 0
      }
      const a = L[i] || 0
      if (a !== w) {
        L[i] = RM ? w : clamp(a + (Math.sign(w - a) * Math.min(dt, 0.05)) / 0.34, 0, 1)
        on = 1
      }
      if (L[i]) hid += i + ','
    }
    I.leafy = on ? now : hid
  }
  // Closing in, the thing you touched slides straight to the middle and never leaves the picture on the way.
  function glide(c, z, dt) {
    if (RM) return Object.assign(c, z, { L: [...z.L] })
    const drag = grab?.moved,
      r = drag ? 26 : z.hero ? 5.2 : 5.5,
      e = 1 - Math.exp(-dt * r),
      s1 = Math.exp(lerp(Math.log(c.s), Math.log(z.s), e))
    if (z.hero && z.s > c.s * 1.002 && !drag) {
      const o = c.L.map((v, i) => ((z.L[i] - v) * c.s * (1 - e)) / s1)
      c.L = z.L.map((v, i) => v - o[i])
    } else c.L = c.L.map((v, i) => lerp(v, z.L[i], z.live && !drag ? 1 - Math.exp(-dt * 7) : e))
    c.s = s1
    for (const n of ['el', 'd', 'ax', 'ay']) c[n] = lerp(c[n], z[n], e)
    c.az += turnBy(c.az, z.az) * e
    Object.assign(c, { clip: z.clip, hero: z.hero, far: z.far, full: z.full })
  }
  const HAZE = rgb('#588c9c')
  // the light of one mood. The haze over a city is hung onto it afresh for each picture.
  const lightOf = (I) => {
    if (I.sunny?.m !== I.mood) I.sunny = { m: I.mood, L: light(I.mood) }
    const L = I.sunny.L
    L.fogC = L.fog = undefined
    return L
  }
  const light = (m) => {
    const w = smooth(0.35, 0.95, m),
      c = 1 - smooth(0.08, 0.5, m),
      a = -0.72
    return {
      sun: norm([Math.sin(a) * 0.8, 0.78, Math.cos(a) * 0.28 + 0.24]),
      sunC: mixv(mixv([0.58, 0.52, 0.42], [0.7, 0.55, 0.32], w), [0.42, 0.48, 0.57], c),
      ambS: mixv(mixv([0.5, 0.54, 0.59], [0.51, 0.51, 0.5], w), [0.46, 0.54, 0.67], c),
      ambG: mixv([0.38, 0.35, 0.35], [0.33, 0.36, 0.45], c),
      night: 0,
    }
  }

  // ---- one island, one picture
  const spotTex = (() => {
    let p
    return () =>
      (p ||= (() => {
        const g = GX.picture(640, 128),
          c = g.c
        const glow = c.createRadialGradient(64, 64, 0, 64, 64, 62)
        glow.addColorStop(0, 'rgba(255,214,120,.95)')
        glow.addColorStop(0.35, 'rgba(255,214,120,.55)')
        glow.addColorStop(1, 'rgba(255,180,70,0)')
        c.fillStyle = glow
        c.fillRect(0, 0, 128, 128)
        lowMoodMark(c, 192, 64, 46)
        for (const i of [0, 1, 2]) healthMark(c, i, 64 + (i + 2) * 128, 64, 46)
        g.send()
        return g
      })())
  })()
  const UVS = [0, 1, 2, 3, 4].map((i) => [(i * 128 + 2) / 640, 2 / 128, (i * 128 + 126) / 640, 126 / 128])
  const healthUV = UVS.slice(2)
  function draw(I, a, k, dt, full) {
    const c = I.c,
      cam = GX.camera(c),
      L = Land.wake(I.st)
    I.cam = cam
    stepAside(I, dt)
    leaves(I, dt)
    const o = tend(I, dt, k, full, cam),
      { sn, far, lens, me, old } = o
    civic(I, dt, k, o)
    if (I.city) City.lights(I, k)
    const farHall = I.city ? c.s * Land.hallScale(I) < 9 : far
    Hall.still(I, k, {
      dt,
      sn,
      far: farHall,
      open: me?.home ?? (me?.h && inside_ ? 'h' : ''),
      skip: me?.h && inside_ && closeA > 0.02 ? I.homes[I.folk[idx(me.h)]?.home]?.i : -1,
      front: me?.home != null && closeA > 0.02 ? me.home : -1,
    })
    const note_ = full && !farHall ? Hall.note(I) : null
    moving(I, cam, k, full)
    clouds(I, full, c.hero || rel() > 1.6)
    // people: only what the screen shows is handed to the painter
    I.hush = near(I.hush || 0, old ? 1 : 0, dt, 9)
    I.close = full
    if (I.live2) I.live2.n_ = 0
    const ph = I.p * cam.s,
      big = lerp(1.75, 1, smooth(9, 26, ph))
    I.look = big
    I.tall = ph
    const lim = full ? I.folk.length : Math.min(140, I.folk.length)
    if ((o.busy || o.moved) && full) {
      if (!I.tm || now - I.tm > 0.7) {
        I.tm = now
        Crowd.terrain(I)
      } else I.late = 1
    } else if (full && (!I.fresh || I.late)) {
      I.late = 0
      Crowd.terrain(I)
    }
    const jump = Math.abs(clock.t - (I.pt ?? clock.t)) > 9
    if (k !== I.kk && !jump && I.kk >= 0 && k === I.kk + 1)
      for (const f of T(I.id).firms) {
        if (!sells(f) || f.b || !I.by[f.id]) continue
        const z = alive(f, k)
        if (z !== alive(f, k - 1)) (I.news ||= []).push({ s: I.by[f.id], f, z, w: clock.t })
      }
    else if (jump) I.news = []
    if (k !== I.kk) I.pt = clock.t
    Crowd.step(I, dt, k, jump || !full || RM, lim, full)
    const V = cam.VP,
      cl = c.clip || [0, 0, G.w, G.h],
      mx = 30,
      rm = (star_) =>
        star_ && inside_ ? I.homes[I.folk[idx(star_)].home] : me?.home != null ? I.homes[me.home] : null,
      H0 = rm(me?.h),
      rr0 = (I.hs / U) * 2,
      see = (x, y) => {
        if (H0 && Math.abs(x - H0.x) < rr0 && y > H0.y - rr0 * 0.4 && y < H0.y + rr0 * 1.6) return false
        const X = x * U,
          Y = 0.6,
          Z = y * U,
          w = V[3] * X + V[7] * Y + V[11] * Z + V[15],
          sx = ((V[0] * X + V[4] * Y + V[8] * Z + V[12]) / w + 1) * 0.5 * G.w,
          sy = (1 - (V[1] * X + V[5] * Y + V[9] * Z + V[13]) / w) * 0.5 * G.h
        return w > 0 && sx > cl[0] - mx && sx < cl[2] + mx && sy > cl[1] - mx && sy < cl[3] + mx + ph
      }
    I.health = lens === 'health'
    const keep = !lens || I.health
        ? null
        : lens === 'biz'
          ? (p) => Number(p.key?.[0] === 'S')
          : (p) => Number(Math.abs(p.h.m[k] - 50) > 10),
      star = me?.h ? idx(me.h) : -1
    // what `see` looks at goes along too, so a crowd of thousands can be sifted without calling it for each one
    Crowd.show(I, see, k, {
      keep,
      hide: star,
      lim,
      hush: 1 - I.hush,
      cut: I.cutS,
      u: I.cutU,
      vp: V,
      cl,
      mx,
      gw: G.w,
      gh: G.h,
      ph,
      H0,
      rr0,
    })
    I.crowd.send()
    let P1 = null
    for (const p of I.group || []) p.grp = false
    I.group = null
    if (me?.home != null && closeA > 0.02) {
      const C = (I.star ||= new People.Crowd(12)),
        H = I.homes[me.home]
      I.group = Crowd.group(I, C, H, k, easeOut(clamp(closeA * 1.6 - 0.5, 0, 1)))
      C.send()
      P1 = C
    }
    if (star >= 0) {
      const C = (I.star ||= new People.Crowd(12)),
        p = I.folk[star]
      Crowd.one(I, C, p, k)
      if (inside_ && closeA > 0.02) {
        const F = roomOf(I, p.h, k, weekOf(I.id), easeOut(clamp(closeA * 1.25 - 0.2, 0, 1)))
        I.live2.n_ = 1
        I.live2.noShadow = true
        if (hp(p.h, k) && !p.h.noHome(k)) {
          const D = C.d,
            at = add(add(add(F.o, F.x, -0.12), F.z, 0.42), F.y, 0.03)
          D.set([at[0], at[1], at[2], 0.12 + (cam.az || 0) * 0.3, 0, 0, hp(p.h, k) === 1 ? 0.2 : 0, 0, 0, 0, 0.15], 0)
          D[11] = (1 - p.h.m[k] / 100) * 0.28 - 0.02
          D[12] = clamp(closeA * 2 - 1, 0, 1)
          C.n = 1
        } else C.n = 0
      }
      C.send()
      P1 = C
    }
    if (I.cutS) {
      I.live2.n_ = 1
      I.live2.noShadow = false
    }
    cots(I, lens)
    const M = I.marks.clear()
    if (I.health && lensA > 0) healthSigns(I, U, healthUV, Math.min(1, lensA * 1.6))
    else if (I.healthHits) I.healthHits.length = 0
    if (lens === 'mood' && lensA > 0) {
      for (const p of I.folk) {
        if (!p.on || p.size < 0.05 || p.st === 'in' || I.now.J[p.n] === GONE || I.now.M[p.n] < 60) continue
        const gz = I.p * 2.3 * big
        M.put('wall', flat3([p.x * U, p.z + 0.035, p.y * U]), 0, -gz / 2, 0, gz, gz, 1, '', 0, {
          uv: UVS[0],
          e: 1,
          keep: 1,
          a: Math.min(1, lensA * 1.6) * 0.9,
        })
      }
      lowMoodSigns(I, U, UVS[1], Math.min(1, lensA * 2))
    } else if (I.moodHits) I.moodHits.length = 0
    const ringed =
      touched?.id === I.id && touched.h ? I.folk[idx(touched.h)] : star >= 0 && !inside_ ? I.folk[star] : null
    if (ringed && ringed.st !== 'in')
      M.put(
        'wall',
        flat3([ringed.x * U, ringed.z + 0.03, ringed.y * U]),
        0,
        -I.p * 0.8,
        0,
        I.p * 1.6,
        I.p * 1.6,
        1,
        '',
        0,
        { uv: UVS[0], e: 1, keep: 1, a: 0.8 },
      )
    M.send()
    const Lg = lightOf(I)
    if (I.city && !c.hero) {
      Lg.fogC = mixv(HAZE, [0.62, 0.7, 0.78], P_.snowOf(I.mood))
      Lg.fog = [c.d * 1.08, c.d * 1.08 + 34, 0.55 * I.city * smooth(3, 1.6, rel()) * smooth(0.65, 1, rel()), 0]
    }
    const U_ = {
        ...P_.paint(L.K, I.mood),
        uWinB: I.winB || [0, 0, 0, 0],
        uBusiness: lens === 'biz' ? 1 : 0,
        uFine: 1 + 1.3 * (I.city || 0),
        uTown: I.city ? 1 : 0,
      },
      base = {
        M: ONE,
        light: Lg,
        a: a > 0.985 ? 1 : a,
        ground: Land.ground.g,
        lens: lensA,
        health: I.health,
        clip: c.clip,
        map: I.plan,
        win: I.winB ? I.win : null,
      }
    if (full) GX.scene({ ...base, cam, mesh: Land.ground.sea, lod: 0, bags: [], shadow: false, gu: { ...U_, uFar: 1 } })
    const sh = shadeFor(I, full),
      tight = c.hero,
      cc = tight ? [Math.round(cam.L[0] * 1.5) / 1.5, 0.4, Math.round(cam.L[2] * 1.5) / 1.5] : [0.3, 0, 1.2],
      sr = tight
        ? Math.max(1.4, Math.min(13.8, Math.pow(2, Math.ceil(Math.log2((Math.max(G.w, G.h) / cam.s) * 0.75) * 2) / 2)))
        : 13.8,
      dots = ph * big * GX.D,
      lod = ph > 60 ? 0 : ph > 15 ? 1 : dots > 13 ? 2 : 3,
      H = I.p * big
    const people = (u, shadow) => {
        gl.disable(gl.CULL_FACE)
        I.crowd.draw(u, shadow ? (ph > 26 ? 1 : ph > 15 ? 2 : 3) : lod, H, shadow)
        if (P1?.n) P1.draw(u, shadow ? 1 : ph > 26 ? 0 : lod, H, shadow)
      },
      plants = (u, shadow) => Land.drawPlants(I, u, shadow)
    I.cots.noShadow = false
    GX.scene({
      ...base,
      cam,
      mesh: L.mesh,
      lod: far && !full ? 1 : 0,
      fresh: true,
      bags: [I.farm, ...(I.stands ? [I.stands] : []), I.still, I.purse, I.cots, I.sky, ...(I.city ? [I.tops_] : [])],
      extra: I.city
        ? [
            plants,
            (u, sh_) =>
              City.draw(
                I,
                u,
                sh_,
                lens === 'health' ? 1 : lens === 'mood' ? 2 : me?.hall && Hall.tab === 'rent' ? 3 : 0,
              ),
          ]
        : [plants],
      movers: [I.live, ...(I.live2?.n_ ? [I.live2] : []), people],
      sprites: [[I.marks, spotTex()], ...(note_ ? [note_] : [])],
      still: ph < 8,
      shade: sh,
      shKey: [I.shk, cc, sr, I.fine].join(),
      fine: full && (wide || cam.s > 40),
      shC: cc,
      shR: sr,
      shD: 40,
      gu: { ...U_, uFar: 0 },
    })
  }

  // ---- flat on top: falling snow, the names that matter now, the seam between a leader and fixed rules
  // The same few signs stand there picture after picture, so what they measured is kept until the letters change.
  const sizes = new Map(),
    forget = () => sizes.clear()
  if (document.fonts) {
    on(document.fonts, 'loadingdone', forget)
    document.fonts.ready.then(forget)
  }
  const plateSize = (c, txt, sub) => {
    const key = txt + '\n' + (sub || '')
    let v = sizes.get(key)
    if (!v) {
      c.font = '600 16px "Figtree Variable"'
      const w1 = c.measureText(txt).width
      c.font = '500 15px "Figtree Variable"'
      v = [w1, w1 + (sub ? c.measureText(sub).width + 7 : 0) + 20]
      if (sizes.size > 256) sizes.clear()
      sizes.set(key, v)
    }
    return v
  }
  // the middle of a sign once it is kept on the screen
  const plateX = (x, w) => clamp(x, w / 2 + 6, G.w - w / 2 - 6)
  function plate(c, x, y, txt, bg, ink, a = 1, sub = '', side = 0) {
    c.globalAlpha = a
    const [w1, w] = plateSize(c, txt, sub)
    if (side) x += side * (w / 2 + 8)
    x = plateX(x, w)
    rr(c, x - w / 2, y - 14, w, 28, 5, bg)
    c.beginPath()
    if (side) {
      const e = x - side * (w / 2 - 1)
      c.moveTo(e, y - 6)
      c.lineTo(e, y + 6)
      c.lineTo(e - side * 7, y)
    } else {
      c.moveTo(x - 6, y + 13)
      c.lineTo(x + 6, y + 13)
      c.lineTo(x, y + 20)
    }
    c.fillStyle = bg
    c.fill()
    c.fillStyle = ink
    c.textBaseline = 'middle'
    c.textAlign = 'left'
    c.font = '600 16px "Figtree Variable"'
    c.fillText(txt, x - w / 2 + 10, y + 1)
    if (sub) {
      c.font = '500 15px "Figtree Variable"'
      c.fillText(sub, x - w / 2 + 17 + w1, y + 1)
    }
    c.globalAlpha = 1
  }
  const roofTop = (I, s) => {
    const [x, up, y] = Land.crown(I, s)
    return [x * U, Land.height(I, s.bx, s.by) + (s.lift || 0) + (s.shut > 0.5 ? 1.5 * (s.m || I.hs) : up), y * U]
  }
  let bankO = null // how clear the words on the shore are now, null when they have just been written
  function over(c, s, L) {
    const v = route.v,
      t = clock.t,
      k = stepOf(t),
      one_ = v === 'place' || (v === 'leaders' && route.a)
    for (const [I, on] of L) {
      if (!on || !I.c.full || I.a < 0.6 || !I.cam) continue
      const [x0, y0, x1, y1] = I.c.clip || [0, s.y0 - 20, G.w, s.y1],
        sn = P_.snowOf(I.mood),
        cam = I.cam
      c.save()
      c.beginPath()
      c.rect(x0, y0, x1 - x0, y1 - y0)
      c.clip()
      if (!RM && sn > SNOW) {
        c.fillStyle = 'rgba(240,246,255,.8)'
        const n = (50 * sn * (x1 - x0) * (y1 - y0)) / 220000
        for (let i = 0; i < n; i++) {
          const y = y0 + ((rnd(i * 3.3) * (y1 - y0) + now * (20 + rnd(i) * 22)) % (y1 - y0)),
            x = x0 + ((rnd(i * 7.7) * (x1 - x0) + Math.sin(now * 0.6 + i) * 12 + (x1 - x0)) % (x1 - x0))
          c.beginPath()
          c.arc(x, y, 0.8 + rnd(i * 2) * 1.5, 0, 7)
          c.fill()
        }
      }
      const show_ = (1 - clamp(closeA * 3, 0, 1)) * (1 - clamp(oldA * 2.5, 0, 1)),
        used = [],
        me = here(I)
      let name_ = null
      // In a growing town the signs glide out of each other's way. A recorded one keeps the places it has always had.
      const live = !T(I.id).recorded,
        dt_ = clamp(now - (I.signedAt ?? now), 0, 0.1),
        ease = (a, b) => near(a, b, dt_, 10),
        aside = (key, x, y, w, o) => I.signs.place(key, { x: plateX(x, w), y, w, ...o }, used, ease)
      I.signedAt = now
      if (!(show_ > 0.02 && !split() && !me)) I.signs = null
      else {
        I.signs ||= createSigns()
        I.signs.begin()
        const featured = q === 'biz' && v === 'place' ? featuredBusiness() : null
        const b = featured ? I.by[featured.id] : I.boss
        const stall = featured && !b?.live && Land.stallSpot(I, featured)
        if (stall) {
          const [x, y] = cam.px([stall.x * U, stall.h, stall.y * U])
          name_ = () => plate(c, x, y - 20, featured.n, '#ffd778', '#33240a', show_)
        } else if (b && b.bays.size && (q === 'all' || q === 'biz')) {
          const p = cam.px(roofTop(I, b))
          if (p[0] > x0 && p[0] < x1) {
            const lo = v === 'compare' ? Math.max(y0, s.y0) + 80 : s.y0 + 52
            const side = b.tp && p[1] - 22 < lo - 8 ? (p[0] > (x0 + x1) * 0.62 ? -1 : 1) : 0,
              x = p[0] + side * cam.s * b.m * 1.26,
              y = Math.max(p[1] - 22, lo)
            const seen = !I.city
              ? 1
              : P_.smooth(lo - 40, lo, cam.px([b.bx * U, Land.height(I, b.bx, b.by), b.by * U])[1])
            name_ = () => seen > 0.02 && plate(c, x, y, b.f.n, '#ffd778', '#33240a', show_ * seen, '', side)
            if (seen > 0.3) {
              const w = plateSize(c, b.f.n)[1]
              used.push(live ? [plateX(side ? x + side * (w / 2 + 8) : x, w), y, w] : [x + side * 60, y])
            }
          }
        }
        // the way in to the town hall: what it has, or the rule it has just changed
        if (one_ && q === 'all' && v === 'place' && rel() < 2.2) {
          const F = Land.hallAt(I),
            p = cam.px(Hall.at(F, 0, 2.75, 0)),
            d = decisionsOf(I.id)
              .filter((d) => d.t <= t)
              .at(-1),
            fresh = d && !d.kept && t - d.t < 7,
            at_ = clamp(p[0], 105, G.w - 105),
            gone = I.city && (p[0] < x0 - 8 || p[0] > x1 + 8 || p[1] < s.y0 + 24 || p[1] > s.y1 - 6),
            clash = (y) => used.find((u) => Math.abs(u[1] - y) < 34 && Math.abs(clamp(u[0], 75, G.w - 75) - at_) < 190)
          const word = fresh ? (T(I.id).ai && !d.mine ? 'AI leader' : 'New rule') : 'Town hall',
            says = fresh ? low_(Record.says(d.list[0])) : money(wk(I.id, 'hall', t) * grow(I.id)),
            wide_ = plateSize(c, word, says)[1]
          let y = p[1] - 16,
            to = y,
            up = null
          if (I.city && !gone) {
            const q = Math.min(
              ...I.homes
                .filter((h) => h.tall && Math.abs(h.x - HALL[0]) < 13 && h.y < midY(h.x) + HALL[1] + 2)
                .map((h) => cam.px([h.x * U, Land.height(I, h.x, h.y) + h.tall, h.y * U])[1]),
            )
            if (q < p[1]) {
              y = to = Math.max(s.y0 + 40, q - 20)
              const u = !live && clash(y)
              up = s.y0 + 36
              if (live) ({ y, to } = aside('hall', p[0], y, wide_, { up }))
              else if (u) y = u[1] - 36 > s.y0 + 36 ? u[1] - 36 : u[1] + 36
              if (y < p[1] - 30) {
                c.globalAlpha = show_ * 0.95
                c.lineCap = 'round'
                for (const [w_, k_] of [
                  [4.5, 'rgba(18,48,58,.45)'],
                  [2.2, '#fff1cf'],
                ]) {
                  c.lineWidth = w_
                  c.strokeStyle = k_
                  c.beginPath()
                  c.moveTo(p[0], y + 12)
                  c.lineTo(p[0], p[1] + 1)
                  c.stroke()
                }
                disc(c, p[0], p[1] + 2, 4, '#fff1cf')
                c.globalAlpha = 1
              }
            }
          }
          if (live) {
            if (!gone) {
              if (up == null) ({ y, to } = aside('hall', p[0], y, wide_))
              used.push([plateX(p[0], wide_), to, wide_])
            }
          } else {
            for (const u of used) if (Math.abs(u[1] - y) < 34 && Math.abs(u[0] - p[0]) < 170) y = u[1] + 36
            if (!gone) used.push([p[0], y])
          }
          if (!gone)
            plate(
              c,
              p[0],
              y,
              word,
              fresh ? '#fff' : '#fff1cf',
              '#33240a',
              show_,
              says,
            )
        }
        name_?.()
        if (!me)
          for (const l of Land.stallNames(I, [x0, y0, x1, y1], c)) {
            // the market's own name steps below a sign that is in its way, a stall's name gives up its place
            const w = plateSize(c, l.text, l.sub)[1],
              z = aside('m' + (l.firm ? l.firm.id : l.text), l.x, l.y, w, { stay: !!l.firm })
            if (z.free && !l.firm && l.a > 0.3) used.push([plateX(l.x, w), z.to, w])
            if (z.a > 0.02) plate(c, plateX(l.x, w), z.y, l.text, '#fff1cf', '#33240a', l.a * show_ * z.a, l.sub)
          }
        if (one_ && q === 'all')
          for (const z of (I.news || []).slice(-2)) {
            const age = t - z.w
            if (age < 0 || age > 9) continue
            const p = cam.px(roofTop(I, z.s))
            p[1] -= 22
            if (live) {
              const w = plateSize(c, z.f.n, z.z ? 'opens' : 'closes')[1],
                { y, to } = aside(`n${z.f.id}:${z.w}`, p[0], p[1], w)
              used.push([plateX(p[0], w), to, w])
              p[1] = y
            } else {
              for (const u of used) if (Math.abs(u[1] - p[1]) < 34 && Math.abs(u[0] - p[0]) < 210) p[1] = u[1] + 36
              used.push(p)
            }
            plate(
              c,
              p[0],
              p[1],
              z.f.n,
              z.z ? '#d6f0c4' : '#e6e2dc',
              '#1f2a22',
              show_ * clamp(Math.min(age * 2, (9 - age) / 2), 0, 1),
              z.z ? 'opens' : 'closes',
            )
          }
        I.signs.end()
      }
      // the simulator's own word for each shop: struggling, or growing and taking people on
      if (q === 'biz' && !me && show_ > 0.02)
        for (const s_ of I.shops) {
          if (!s_.live || !s_.bays.size) continue
          const w = s_.f.z[k - s_.f.from_]
          if (w !== 's' && w !== 'g') continue
          const p = cam.px(roofTop(I, s_)),
            up = w === 'g',
            y = p[1] + (s_.f === featuredBusiness() || (v === 'compare' && s_ === I.boss) ? 14 : -4),
            x = p[0],
            z = one_ ? 9 : 7
          c.globalAlpha = show_
          c.beginPath()
          c.moveTo(x - z, y + (up ? z * 0.6 : -z * 0.6))
          c.lineTo(x + z, y + (up ? z * 0.6 : -z * 0.6))
          c.lineTo(x, y + (up ? -z : z))
          c.closePath()
          c.lineJoin = 'round'
          c.lineWidth = 5
          c.strokeStyle = '#12303a'
          c.stroke()
          c.lineWidth = 2
          c.strokeStyle = c.fillStyle = up ? '#7fe39a' : '#ff7d66'
          c.stroke()
          c.fill()
          c.globalAlpha = 1
        }
      if (me && closeA > 0.6) {
        const a = clamp(closeA * 2.5 - 1.5, 0, 1)
        let p = null,
          n = ''
        if (me.h && inside_) {
          const H = I.homes[I.folk[idx(me.h)].home]
          p = cam.px([H.x * U, Land.height(I, H.x, H.y) + I.p * 1.9, H.y * U])
          if (me.h.J[k] === UNABLE)
            n = I.folk[idx(me.h)].st === 'lie' ? `${me.h.name} is in the care garden` : `${me.h.name} is too ill to work`
        } else if (me.h) {
          const f = I.folk[idx(me.h)]
          if (f.st !== 'in' || f.px) {
            p = cam.px(
              f.px
                ? [f.px[0], f.px[1] + I.p * 1.12, f.px[2]]
                : [f.x * U, f.z + I.p * (f.st === 'lie' ? 0.5 : f.st === 'sit' ? 0.75 : 1.12), f.y * U],
            )
            n = me.h.name
          }
        }
        if (n) plate(c, clamp(p[0], x0 + 50, x1 - 50), Math.max(p[1] - 20, s.y0 + 18), n, '#fffaf0', '#1f2a22', a)
        if (me.hall) Hall.plates(c, I, cam, plate, a, s)
      }
      if (oldA > 0.02 && !me)
        plate(
          c,
          (x0 + x1) / 2,
          Math.max(y0, s.y0) + (v === 'compare' && !wide ? 84 : 24),
          'Week 20',
          '#fffaf0',
          '#1f2a22',
          oldA,
          `${shopsAt(I.id, 5)} shops`,
        )
      c.restore()
    }
    if (closeA > 0.02 || cityNow() || (one_ && view_.zoom > 1.2)) {
      const a = Math.max(closeA, cityNow() * 0.8, clamp((rel() - 1.2) * 2, 0, 1)),
        y = s.y0 + (split() ? 44 : 14),
        g = c.createLinearGradient(0, 0, 0, y)
      g.addColorStop(0, `rgba(8,36,46,${0.86 * a})`)
      g.addColorStop(0.6, `rgba(8,36,46,${0.62 * a})`)
      g.addColorStop(1, 'rgba(8,36,46,0)')
      c.fillStyle = g
      c.fillRect(0, 0, G.w, y)
    }
    if (split()) {
      const X = s.x0 + (s.x1 - s.x0) * seam,
        Y = s.y0 + (s.y1 - s.y0) * 0.9
      c.fillStyle = '#fffaf0'
      c.fillRect(X - 1.5, s.y0 - 4, 3, s.y1)
      rr(c, X - 21, Y - 17, 42, 34, 7, '#fffaf0')
      c.fillStyle = '#12303a'
      for (const e of [-1, 1]) {
        c.beginPath()
        c.moveTo(X + e * 14, Y)
        c.lineTo(X + e * 5, Y - 7)
        c.lineTo(X + e * 5, Y + 7)
        c.fill()
      }
    }
    const o =
      (1 - shy) *
      clamp(1 - Math.abs(view_.turn) * 2.5, 0, 1) *
      clamp(2 - Math.max(rel(), 1 / rel()) * (cityNow() ? 1.6 : 1) + (cityNow() ? 0.6 : 0), 0, 1) *
      (cityNow()
        ? clamp(1.6 - 1.2 * Math.hypot(view_.pan[0] - rest().pan[0], view_.pan[1] - rest().pan[1]), 0, 1)
        : 1) *
      (1 - clamp(oldA * 3, 0, 1))
    if (o !== bankO) {
      bankO = o
      for (const n of labels.querySelectorAll('.bank')) {
        n.style.opacity = o
        n.style.pointerEvents = o < 0.4 ? 'none' : ''
      }
    }
  }
  // the two places on the shore that hold people, named from the sea beside them
  // the word for the south bank sits in the sea just off its shore, between the pier and the care garden
  function southOf(I, z, s) {
    const a = 1.72,
      r = outR(I.st, a) * 1.03 + 1.5,
      p = GX.camera({ ...z, clip: null }).px([Math.cos(a) * r * U, 0, Math.sin(a) * r * U])
    return { x: p[0] - 45, y: Math.min(s.y1 - 30, p[1] + (cityNow() ? 30 : 9)) }
  }
  // The words that stand on the water of my own town. Boats sail round them, on the side away from the land.
  // In a recorded town boats and clouds go their usual way.
  let wet = []
  const onWater = (L) => {
    wet = T(route.a).recorded ? [] : L
    return L
  }
  // How much of a cloud there may be at p: none over the name at the top, or over the words of a town.
  let names = []
  const onNames = (L) => {
    names = pair.every((id) => T(id).recorded) ? [] : L
    return L
  }
  const clearOf = ([x, y]) =>
    [...wet, ...names].reduce(
      (k, l) => {
        const dx = Math.max(l.x - x, x - l.x - Math.min(l.w, 160), 0),
          dy = Math.max(l.y - y, y - l.y - 48, 0)
        return Math.min(k, smooth(16, 52, Math.hypot(dx, dy)))
      },
      smooth(74, 118, y),
    )
  function aside(cam, [x, y]) {
    const at = (a, b) => cam.px([a * U, 0, b * U]),
      p = at(x, y)
    let dy = 0
    for (const l of [...wet, ...names]) {
      const top = l.y - 16,
        end = l.y + (l.h || (/data-n/.test(l.html) ? 48 : 26)) + 16,
        up = names.includes(l) || end < G.h * 0.4, // over the island the way out is up, under it down
        w_ = Math.min(l.w, 200),
        mid_ = l.x + w_ / 2,
        near_ = 1 - smooth(w_ / 2 + 12, w_ / 2 + 80, Math.abs(p[0] - mid_)),
        // a boat well on the land side of the words is somewhere else on its way round
        by = up ? 1 - smooth(end, end + 70, p[1]) : smooth(top - 70, top, p[1]),
        go_ = up ? Math.min(0, top - p[1]) : Math.max(0, end - p[1])
      if (Math.abs(go_ * near_ * by) > Math.abs(dy)) dy = go_ * near_ * by
    }
    if (!dy) return [x, y]
    // the step over the ground that moves the boat dy up or down the screen
    const a = at(x + 0.1, y),
      b = at(x, y + 0.1),
      ax = (a[0] - p[0]) * 10,
      ay = (a[1] - p[1]) * 10,
      bx = (b[0] - p[0]) * 10,
      by = (b[1] - p[1]) * 10,
      det = ax * by - ay * bx
    return Math.abs(det) < 1e-6 ? [x, y] : [x - (bx * dy) / det, y + (ax * dy) / det]
  }
  function shoreLabels(I, z, s) {
    const cam = GX.camera({ ...z, clip: null }),
      W = wide ? 150 : 104,
      spot_ = (x, y) => cam.px([x * U, 0, y * U]),
      a = PIER,
      r = outR(I.st, a) * 1.02 + 18,
      b0 = spot_(Math.cos(a) * r, Math.sin(a) * r),
      b = [b0[0] - 34, b0[1] + 12],
      c = wide
        ? spot_(CARE[0] + CR[0] * 1.14, CARE[1] - CR[1] * 0.3)
        : spot_(CARE[0] - CR[0] * 0.2, CARE[1] + CR[1] * 1.15),
      put = (p, n, txt, go_) => ({
        x: clamp(p[0], s.x0 + 14, s.x1 - W - 8),
        y: clamp(p[1], s.y0 + 4, s.y1 - 58),
        w: W,
        cls: 'bank',
        css: 'text-align:left',
        html: `<span class="sh"><b data-n="${n}:${I.id}"></b>${txt}</span>`,
        go: go_,
      })
    return [
      put(b, 'l', 'want a job', (e) => openFrom(e.currentTarget, () => dig({ beach: 1, id: I.id }))),
      !wide && c[1] > s.y1 - 30
        ? {
            tight: 1,
            x: s.x1 - 180,
            y: s.y1 - 52,
            w: 172,
            cls: 'bank',
            css: 'text-align:right',
            html: `<span class="sh on"><b data-n="o:${I.id}"></b> too ill to work</span>`,
            go: () => dig({ care: 1, id: I.id }),
          }
        : put(c, 'o', 'too ill to work', () => dig({ care: 1, id: I.id })),
    ]
  }
  const shopsAt = (id, k) => T(id).firms.filter((f) => sells(f) && alive(f, k) && f.sh[k] > 0.002).length,
    topS = (id, t) => Math.round((giant(id, stepOf(t))?.sh[stepOf(t)] || 0) * 100),
    poorHealthPercent = (id, t) => {
      const { unable, poorly, here } = healthCounts(id, t)
      return here ? Math.round((unable + poorly) * 100 / here) : 0
    }

  // ---- what is under a finger: the first thing the eye would meet there, never something hidden behind it
  function shoot(cam, x, y) {
    const a = (2 * x) / G.w - 1,
      b = 1 - (2 * y) / G.h,
      d = norm(add(add(mul(cam.x, (a - cam.L4[0]) * cam.L4[2]), cam.y, (b - cam.L4[1]) * cam.L4[3]), cam.z, -1))
    return [cam.eye, d]
  }
  const boxHit = ([o, d], lo, hi) => {
    let a = 0,
      b = 1e9
    for (let i = 0; i < 3; i++) {
      const u = (lo[i] - o[i]) / d[i],
        v = (hi[i] - o[i]) / d[i]
      a = Math.max(a, Math.min(u, v))
      b = Math.min(b, Math.max(u, v))
    }
    return a <= b ? a : null
  }
  // what stands between you and the strongroom or the notice board sinks away as you come in, and rises again as you leave
  function stepAside(I, dt) {
    const O = closeA > 0.02 ? Hall.gap(I) : null,
      go_ = (z, w) => {
        const a = z.sk || 0
        if (a === w) return
        z.sk = RM ? w : clamp(a + (Math.sign(w - a) * Math.min(dt, 0.05)) / 0.34, 0, 1)
        I.parting = 1
      }
    I.parting = 0
    I.deeds = near(I.deeds ?? 1, O ? 0 : 1, RM ? 9 : dt, 9)
    if (!O && !I.apart) return
    for (const h of I.homes) go_(h, O && Land.inFront(I, h, O, 3) ? 1 : 0)
    for (const s of I.shops) go_(s, O && s.bays.size && Land.over(I, s, O) ? 1 : 0)
    I.apart = O ? O.i : I.parting ? '-' : ''
  }
  function solids(I, cam) {
    const O = [],
      h = I.hs,
      G_ =
        sel && onIsle(I.id) && closeA > 0.1
          ? sel.home != null
            ? I.homes[sel.home]
            : sel.h && inside_
              ? I.homes[I.folk[idx(sel.h)].home]
              : null
          : null,
      put = (x, y, w, d, up, z) => {
        const g = Land.height(I, x, y)
        O.push([[x * U - w / 2, g - 0.1, y * U - d / 2], [x * U + w / 2, g + up, y * U + d / 2], z])
      }
    for (const s of I.shops)
      if (s.bays.size) {
        if ((s === I.cutS && I.cutU > 0.5) || s.sk > 0.5 || (G_ && Land.over(I, s, G_))) continue
        const up = (s.bays.size > 1 ? lerp(1.4, 2.1, s.g) : 1.35) * s.m,
          cw = 1.2 * s.m,
          rh = 1.56 * s.m,
          z = { f: s.f, kind: 'shop' }
        for (const [k, v] of s.bays) {
          if (v < 0.15) continue
          const i = k.indexOf(',')
          put(
            s.bx + (+k.slice(0, i) * cw) / U,
            s.by - ((+k.slice(i + 1) + 0.34) * rh) / U,
            cw * 1.02,
            rh * 0.96,
            (up + (s.hi ? Land.hiOf(s, +k.slice(0, i), +k.slice(i + 1)) * s.m : 0)) * v,
            z,
          )
        }
        for (const [x, y, w, up_] of s.silos || []) put(x, y, w, w, up_, z)
      }
    {
      const z = Land.hallScale(I)
      put(HALL[0], midY(HALL[0]) + HALL[1], 2.9 * z, 1.5 * z, 2.2 * z, { hall: 1, kind: 'hall' })
      const [V, B_] = Hall.spots(I)
      put(V[0], V[1], 1.16 * z, 1.02 * z, 0.8 * z, { hall: 1, part: 'money', kind: 'hall' })
      put(B_[0], B_[1], 1.1 * z, 0.3 * z, 1.35 * z, { hall: 1, part: 'leader', kind: 'hall' })
    }
    {
      const W_ = City.ward(I)
      put(CARE[0], CARE[1] - CR[1] * 0.62, 2 * W_[0] * U, 2 * W_[1] * U, City.grand(I) ? 0.8 : 1.2 * I.cz, {
        care: 1,
        kind: 'care',
      })
    }
    {
      const z = clamp(h * 1.15, 0.34, 1)
      put(I.board[0], I.board[1], 1.4 * z, 0.5, 1.2 * z, { beach: 1, kind: 'beach' })
    }
    const O_ =
      sel && onIsle(I.id)
        ? sel.home != null
          ? I.homes[sel.home]
          : sel.h && inside_
            ? I.homes[I.folk[idx(sel.h)].home]
            : null
        : null
    for (const H of I.homes)
      if (
        (cam.s * h > 30 || (I.city && cam.s * H.tall > 8)) &&
        !(H.sk > 0.5) &&
        (!O_ || !Land.inFront(I, H, O_, sel.h ? 1.9 : 2.5))
      )
        put(H.x, H.y, 0.86 * h * (H.wd || 1), 0.8 * h, H.segs ? H.tall : h * (I.st === 'verity' ? 1.4 : 0.95), {
          home: H.i,
          kind: 'home',
        })
    ;(I.slots.tent || []).forEach((v, j) => {
      if (v == null || j % (I.tentShare || 1)) return
      const [x, y] = camp(I, j)
      put(x, y, I.p * 1.5 * I.tentK, I.p * 1.7 * I.tentK, I.p * 1.2 * I.tentK, { tents: 1, kind: 'tents' })
    })
    return O
  }
  function find(x, y) {
    for (const id in isl) {
      const I = isl[id],
        c = I.c
      if (!c?.full || !I.cam || I.a < 0.5) continue
      const C = c.clip
      if (C && (x < C[0] || x > C[2] || y < C[1] || y > C[3])) continue
      const cam = I.cam,
        R = shoot(cam, x, y),
        k = stepOf(clock.t),
        sh = I.homes && I.hush < 0.3,
        tag = (z) => ({
          ...z,
          id: split() && z.h ? route.a : I.id,
          ...(split() && z.h ? { h: T(route.a).hh[z.h.i] } : {}),
        })
      if (q === 'mood' && I.moodHits && lensA > 0.15) {
        const h = pickMood(I.moodHits, x, y)
        if (h && h.J[k] !== GONE && h.m[k] < 40) return tag({ h, kind: 'person' })
      }
      if (q === 'health' && I.healthHits && lensA > 0.15) {
        const h = pickHealth(I.healthHits, x, y)
        if (h && h.J[k] !== GONE) return tag({ h, kind: 'person' })
      }
      let bt = 1e9,
        bz = null
      for (const [lo, hi, z] of solids(I, cam)) {
        const t = boxHit(R, lo, hi)
        if (t != null && t < bt) {
          bt = t
          bz = z
        }
      }
      let g = null,
        gt = 1e9
      {
        const [o, d] = R
        let a = Math.max(0, (o[1] - 3) / -d[1]),
          b = o[1] / -d[1]
        for (let i = 0; i <= 60; i++) {
          const t = lerp(a, b, i / 60),
            X = (o[0] + d[0] * t) / U,
            Y = (o[2] + d[2] * t) / U
          if (Math.hypot(X, Y) < 78 && o[1] + d[1] * t <= Land.height(I, X, Y) + 0.004) {
            g = [X, Y]
            gt = t
            break
          }
          if (i === 60) ((g = [X, Y]), (gt = t))
        }
      }
      // a stall right under the finger counts before the shop that stands behind it
      if (bz) {
        const f = Land.stallAt(I, x, y, 0),
          at = f && Land.stallSpot(I, f),
          t = at ? dot(sub([at.x * U, at.h, at.y * U], R[0]), R[1]) : 1e9
        if (t < bt) ((bz = { f, kind: 'shop' }), (bt = Math.min(t, gt)))
      }
      if (sh) {
        let near_ = null,
          nd = 15,
          hit = null,
          ht = 1e9
        for (const p of I.folk) {
          if (!p.grp && (p.size < 0.5 || p.ride === 2)) continue
          if (!p.grp && p.st === 'in' && !(I.cutS && p.key === 'S' + I.cutS.f.id && I.cutU > 0.6)) continue
          const w = p.px ? p.px : [p.x * U, p.z, p.y * U],
            s = cam.scale(w),
            hh = s * I.p * (p.st === 'sit' ? 0.62 : p.st === 'lie' ? 0.5 : 1)
          if (s * I.p < 15) break
          const q0 = cam.px(w),
            w2 = s * I.p * (p.st === 'lie' ? 0.42 : 0.2),
            dx = Math.max(0, Math.abs(q0[0] - x) - w2),
            dy = Math.max(0, y - q0[1] - 2, q0[1] - hh - y),
            t = dot(sub(w, R[0]), R[1])
          if (t > Math.min(bt, gt + 1.2) + 0.12) continue
          if (!dx && !dy) {
            if (t < ht) {
              ht = t
              hit = p
            }
          } else {
            const dd = Math.hypot(dx, dy)
            if (dd < nd) {
              nd = dd
              near_ = p
            }
          }
        }
        if (hit) return tag({ h: hit.h, kind: 'person' })
        if (bz && bt < gt + 0.05) return tag(bz)
        if (near_) return tag({ h: near_.h, kind: 'person' })
      }
      if (bz && bt < gt + 0.05) return tag(bz)
      if (!g) return null
      const [X, Y] = g
      if (Math.hypot((X - CARE[0]) / CR[0], (Y - CARE[1]) / CR[1]) < 0.9) return tag({ care: 1, kind: 'care' })
      const stall = Land.stallAt(I, x, y)
      if (stall) return tag({ f: stall, kind: 'shop' })
      {
        let d_ = 20,
          S_ = null
        for (const s of I.shops)
          if (s.bays.size === 1 && (!s.live || s.m < I.hs * 0.75)) {
            const q = cam.px([s.bx * U, Land.height(I, s.bx, s.by) + 0.4 * s.m, (s.by - (0.5 * s.m) / U) * U]),
              e = Math.hypot(q[0] - x, q[1] - y)
            if (e < d_) {
              d_ = e
              S_ = s
            }
          }
        if (S_) return tag({ f: S_.f, kind: 'shop' })
      } // a stall is small on a phone: a finger beside it means the stall
      for (const s of I.shops) if (s.live && s.P.length && inside(s.P, X, Y)) return tag({ f: s.f, kind: 'shop' })
      const a = Math.atan2(Y, X),
        qr = Math.hypot(X, Y) / outR(I.st, a),
        da = ((((a - PIER + Math.PI) % TAU) + TAU) % TAU) - Math.PI
      if (qr > 0.915 && qr < 1.09 && da > -0.9 && da < 2.1 && I.slots.seek?.some((v) => v != null))
        return tag({ beach: 1, kind: 'beach' })
      if (Math.hypot((X - HALL[0]) / 8, (Y - midY(HALL[0]) - HALL[1] - 1.4) / 4.8) < 1)
        return tag({ hall: 1, kind: 'hall' })
      const n = (I.slots.tent || []).filter((v) => v != null).length
      if (n && Y - midY(X) < -2.6 && Y - midY(X) > -6.2) return tag({ tents: 1, kind: 'tents' })
      return null
    }
    return null
  }

  const KEYS = [
      ['Gold', 'one giant shop', '#ffd36b'],
      ['Beach', 'wants a job', '#fdf8ea'],
      ['Snow', 'mood under 40', '#e4eefa'],
      ['Islet', 'too ill to work', SICK],
    ],
    KEY = KEYS.map(([a, b, c]) => `<span class="key"><i style="color:${c}">${a}</i>${b}</span>`).join(''),
    per = (id, n) => Math.round((n / T(id).hh.length) * 100)
  // Keep building one town at a time. The opaque loading screen already
  // fades away, so only draw the first picture once the whole set is ready.
  let opening = true
  cv.setAttribute('aria-label', 'Island map. Choose a person, business or town hall.')
  cv.setAttribute('aria-describedby', 'key')
  start(null, {
    loose: 1,
    tells: 1,
    tones: {
      '--bg': ['#12304a', '#0b3440', '#0b4149'],
      '--dock': ['#0e2438', '#092830', '#0a3238'],
      '--fill': ['#1f4563', '#1a4a57', '#15595f'],
    },
    soil: '#0b2a35',
    temp: ['#7fb2e6', '#8fb3b0', '#f7c65c'],
    title: (v, a) =>
      v === 'places'
        ? ['Whose land is it?', 'More sales, more land']
        : v === 'place'
          ? [P(a).name, cityNow() ? ruleOnScreen(a).replace('Small town, c', 'C') : ruleOnScreen(a), ruleHeld(a)]
          : v === 'leaders'
            ? a
              ? [P(a).name, P(a).rule]
              : ['One island, four leaders', 'Fixed rules against three AI leaders']
            : null,
    frame(c, dt, s, k) {
      GX.pace(route.v + (route.v === 'leaders' && route.a ? 1 : '') + (size > 2000 ? 'big' : ''))
      GX.begin()
      if ((route.v === 'place' || route.v === 'compare') && asked !== route.v + canLookBack()) {
        if (asked) drawAsk()
        asked = route.v + canLookBack()
      }
      if (press && now - press > 0.34 && grab && !grab.moved && !grip && !sel && canLookBack()) {
        held = true
        touched = null
      }
      if (!grab) {
        held = false
        press = 0
        touched = null
      }
      oldA = near(oldA, held || q === 'old' ? 1 : 0, dt, 8)
      closeA = near(closeA, deep() ? 1 : 0, dt, 5)
      if (!deep() && closeA < 0.004) closeA = 0
      if (deep() && closeA > 0.996) closeA = 1
      lensA = near(lensA, Hall.dim() || (!lensNow() || sel ? 0 : q === 'mood' ? 0.5 : 1), dt, 7)
      if (lensA < 0.003) lensA = 0
      const V = deep() ? hero : view_
      if (!grab && !RM) {
        V.turn += tv * dt
        tv *= Math.exp(-dt * 2.6)
      }
      flight(dt)
      const Z = camsFor(s),
        L = []
      let made = 0,
        warmed = false
      for (const id in isl) {
        const I = isl[id],
          z = Z[id]
        if (!z) {
          I.a = near(I.a || 0, 0, dt, 12)
          if (I.a < 0.02 || !I.c) {
            I.c = null
            I.fr = 0
            continue
          }
        } else {
          if ((!I.ready || I.n !== many(id)) && made++) continue
          if (!I.ready && !T(id).recorded) {
            I.setting ||= setUp(I, z)
            if (!I.setting.next().done) continue
          } else raise(I, z.full)
          I.setting = null
          if (!I.c) I.c = { ...z, L: [...z.L] }
          I.a = opening ? 1 : near(I.a || 0, 1, dt, 9)
          // while the towns stand small beside each other, what opening one of them needs is made in the spare time
          if (!opening && !z.full && I.a > 0.98 && !warmed && !I.warm) {
            warmed = true
            I.warming ||= Crowd.ground(I)
            I.warm = I.warming.next().done
          }
          glide(I.c, z, dt)
        }
        if (I.a > 0.02) L.push([I, !!z])
      }
      if (opening && !Object.keys(Z).every((id) => isl[id].ready && isl[id].c)) return
      if (L.length && !L.some(([I]) => I.c.full))
        GX.scene({
          a: 1,
          cam: GX.camera({
            L: [0, 0.2, 0.5],
            el: 0.92,
            az: 0,
            d: 62,
            s: 9,
            ax: G.w / 2,
            ay: s.y0 + (s.y1 - s.y0) * 0.5,
            far: 300,
          }),
          M: ONE,
          light: light(0.55),
          ground: Land.ground.g,
          mesh: Land.ground.sea,
          lod: 0,
          bags: [],
          shadow: false,
          map: L[0][0].plan,
          gu: {
            ...P_.paint(P_.LOOK.home, 0.55),
            uFine: 1,
            uTown: 0,
            uFar: 1,
            uS1: rgb('#17505f'),
            uS2: rgb('#164b5a'),
            uWinB: [0, 0, 0, 0],
          },
        })
      for (const [I, on] of L) draw(I, clamp(I.a, 0, 1), route.v === 'places' ? stepOf(weekOf(I.id)) : k, dt, !!I.c.full)
      over(c, s, L)
      player.onDraw?.((id) => L.some(([I, on]) => on && I.id === id && I.c.full && I.ready))
      if (opening) {
        opening = false
        onReady?.()
        // the finer figures, one at a time, so the first look up close does not have to wait for them
        const finer = () => People.warm() || later(finer, 150)
        later(finer, 1200)
      }
    },
    labels(s) {
      bankO = null
      wet = names = []
      const was_ = view_
      if (cityNow() && !sel) view_ = rest()
      try {
        return this.names(s)
      } finally {
        view_ = was_
      }
    },
    names(s) {
      const v = route.v,
        w = s.x1 - s.x0,
        h = s.y1 - s.y0
      if (v === 'places' || (v === 'leaders' && !route.a)) {
        const Z = camsFor(s),
          L = v === 'places' ? placesNow() : LEADERS,
          H = v === 'places' ? rowH(s) : h / 2,
          // The islands shrink on short laptops. Keep the policy readable
          // within the horizontal space between adjacent island centers.
          gallery = wide && v === 'places',
          spacing = (w * 0.64) / (Math.ceil(L.length / 2) - 1),
          out = L.map((l, i) => {
            const z = Z[l.id],
              r = z.s * 11.6,
              W = gallery ? Math.min(spacing - 8, Math.max(260, r * 2)) : wide ? r * 2 : w * 0.47,
              top = wide ? z.ay - r * 0.66 - 66 : s.y0 + H * (i >> 1)
            return {
              x: wide ? z.ax - W / 2 : s.x0 + (i % 2 ? w * 0.515 : 14),
              y: top,
              w: W,
              h: wide ? r * 1.62 + 66 : H - 4,
              cls: 'isl',
              town: l.id,
              hit: v === 'places' ? 'place' : 'leader',
              css: 'display:flex;flex-direction:column;justify-content:flex-start;' +
                (gallery ? 'align-items:center;text-align:center' : 'text-align:left'),
              html: `<b${l.own ? ' class="own"' : ''}>${esc(l.name)}</b>` +
                (v === 'places'
                  ? `<small class="town-policy" data-n="policy:${l.id}"></small><span data-n="share:${l.id}"><u></u><em></em></span>`
                  : `<span><u data-n="n:${l.id}"></u><em data-n="x:${l.id}"></em></span>`),
              go: () => go(v === 'places' ? l.id : 'leaders-' + l.id.slice(2)),
            }
          })
        if (v === 'places' && L.length === 5)
          out.push(
            wide
              ? { x: s.x0 + 40, y: s.y1 - 116, w: 220, html: KEY }
              : { x: s.x0 + w * 0.515, y: s.y1 - clamp(H - 34, 94, 122), w: w * 0.475, html: KEY },
          )
        return out
      }
      if (v === 'compare')
        return sel && !wide
          ? []
          : onNames(pair.map((id, i) => ({
              x: wide ? s.x0 + (i * w) / 2 + 40 : 16,
              y: wide ? 24 : s.y0 + (i ? h / 2 + 6 : 6),
              w: wide ? 320 : 210,
              ...swap(i),
              css: 'text-align:left',
              html: `<b class="ch" style="font-size:${wide ? 32 : 23}px">${esc(P(id).name)}${ICON.down}</b><span class="town-policy" data-n="policy:${id}"></span><span style="color:var(--ink)"><u data-n="n:${id}"></u><em data-n="x:${id}"></em></span>`,
            })))
      if (split()) {
        const X = s.x0 + w * seam,
          W = wide ? 214 : 146,
          xr0 = Math.min(X + 16, s.x1 - 122),
          xl = Math.max(s.x0 + 14, Math.min(X - W - 16, xr0 - W - 14)),
          xr = Math.max(xr0, xl + W + 14)
        return [
          {
            x: xl,
            y: s.y0 + 4,
            w: W,
            cls: 'e',
            html: `<b style="font-size:19px">${low(P(route.a).name).replace('the ', 'The ')}</b><span style="color:var(--ink)" data-n="${sel ? 'z' : 'h'}:${route.a}"></span>`,
          },
          {
            x: xr,
            y: s.y0 + 4,
            w: Math.min(W, s.x1 - xr),
            html: `<b style="font-size:19px">Fixed rules</b><span style="color:var(--ink)" data-n="${sel ? 'z' : 'h'}:L_fixed"></span>`,
          },
        ]
      }
      if (v === 'place' && !sel) {
        const z = camsFor(s)[route.a],
          r = z.s * 11.6
        const nw = cityNow() ? GX.camera({ ...z, clip: null }).px([-5.5, 0.6, -9.6]) : null,
          L_ = [
            {
              x: nw ? clamp(nw[0] - 60, s.x0 + 16, s.x1 - 130) : Math.max(s.x0 + 16, z.ax - r),
              y: nw ? Math.max(s.y0 + 2, nw[1] - 34) : Math.max(s.y0 + 2, z.ay - r * 0.84 - (T(route.a).recorded ? 0 : 16)),
              w: 120,
              cls: 'bank',
              html: '<span style="color:var(--ink)">Food shops</span>',
            },
            {
              ...southOf(isl[route.a], z, s),
              w: 90,
              cls: 'bank',
              html: '<span style="color:var(--ink)">Services</span>',
            },
            ...shoreLabels(isl[route.a], z, s),
          ],
          [, S_, B_, C_] = L_,
          sign_ = {
            ...B_,
            x: s.x0 + 14,
            y: s.y1 - (C_.tight ? 52 : 54),
            w: C_.tight ? 160 : 192,
            cls: 'bank',
            html: `<span class="sh on"><b data-n="l:${route.a}"></b> want a job</span>`,
          }
        if (C_.tight && cityNow() < 0.6) return onWater([sign_, C_])
        // on a short screen the words no longer fit on the water: both numbers get a sign and the two shore names go
        if (cityNow() && Math.abs(S_.y - B_.y) < 46) S_.x = Math.max(S_.x, B_.x + 112) // a city is bigger than the screen: no open water to write on, so only the crowd by the shore gets a sign
        return cityNow() < 0.6 ? onWater(L_) : [sign_]
      }
      return []
    },
    beat: () => q + (rel() > 2),
    share(node, id) {
      const k = stepOf(weekOf(id))
      const shop = giant(id, k)
      const sector = shop?.k === 'Food' ? 'food' : 'services'
      const percent = shop ? Math.round(shop.sh[k] * 100) + '%' : ''
      const label = shop ? `Top in ${sector}` : noShops(id, k)
      node.firstElementChild.textContent = percent
      node.lastElementChild.textContent = label
      const detail = shop ? `Top shop takes ${percent} of ${sector} sales` : label
      node.parentElement.setAttribute('aria-label', `${P(id).name}. ${detail}`)
    },
    num(k, id) {
      const t = weekOf(id)
      if (k === 'policy') return policyLabel(id, t)
      if (route.v === 'compare' && (k === 'n' || k === 'x')) {
        if (!settled(id, t)) return k === 'x' ? `joins in week ${SETTLED + 1}` : ''
        return comparisonStat(k, id, q, t)
      }
      return k === 'l'
        ? times(id, onShore(id, t, LOOKING))
        : k === 'o'
          ? times(id, onShore(id, t, UNABLE))
          : k === 'z'
            ? ''
            : k === 'h'
              ? `${shopsAt(id, stepOf(t))} shops`
              : k === 'x'
                ? { health: 'of 100 in poor health', mood: 'mood, of 100', biz: 'of $100 to one shop' }[q] ||
                  (route.v === 'leaders'
                    ? 'of 100 have work'
                    : 'of $100 to one shop')
                : q === 'health'
                  ? poorHealthPercent(id, t)
                  : q === 'mood'
                    ? Math.round(avg(id, 'mood', t))
                    : route.v === 'leaders' && q !== 'biz'
                      ? per(id, count(id, t, 'w'))
                      : '$' + topS(id, t)
    },
    loss: () => (route.v === 'place' && q === 'all' ? leadingLoss(route.a) : null),
    say(t) {
      const v = route.v,
        k = stepOf(t)
      if (v === 'places') return ''
      if (v === 'place') {
        const id = route.a,
          N = T(id).hh.length
        if (size > N && q === 'all')
          return `<b>${size.toLocaleString('en-US')}</b>people. The ${N.toLocaleString('en-US')} recorded ones, repeated`
        return q === 'old'
          ? (() => {
              const g = giant(id, k),
                a = g && Math.round(g.sh[5] * 100),
                b = g && Math.round(g.sh[k] * 100)
              return g && g.sh[k] >= GIANT && b - a >= 5
                ? `<b>$${a}</b>of $100 went to ${g.n} in week 20. Now it gets $${b}`
                : `<b>${shopsAt(id, 5)}</b>shops shared this land in week 20. ${shopsAt(id, k)} share it now`
            })()
          : q !== 'all'
            ? lensSay(id, t)
            : headline(
                id,
                t,
                ((g) =>
                  g ? `<b>$${Math.round(g.sh[k] * 100)}</b>of every $100 ${spent(g)} goes to ${esc(g.n)}` : noShops(id, k))(
                  giant(id, k),
                ),
              )
      }
      if (v === 'compare') {
        const late = pair.find((x) => !settled(x, t))
        if (late) return `${esc(P(late).name)} can be compared from week ${SETTLED + 1}`
        return comparisonText(pair[0], pair[1], q, t)
      }
      if (!route.a) {
        if (t < 16) return 'Four copies of one island. Nobody has decided anything yet.'
        const f =
            q === 'health'
              ? (x) => poorHealthPercent(x, t)
              : q === 'mood'
                ? (x) => Math.round(avg(x, 'mood', t))
                : (x) => per(x, count(x, t, 'w')),
          L = LEADERS.map((l) => [l, f(l.id)]).sort((x, y) => y[1] - x[1]),
          a = low(L[0][0].name),
          b = low(L[3][0].name),
          d = L[0][1] - L[3][1]
        return q === 'health'
          ? `<b>${d}</b>more of 100 in poor health under ${a} than under ${b}`
          : q === 'mood'
            ? `<b>${d}</b>points warmer under ${a} than under ${b}`
            : `<b>${d}</b>more of 100 have work under ${a} than under ${b}`
      }
      return ''
    },
    asks: {
      get place() {
        return canLookBack() ? [...LENS, ['old', 'Week 20']] : LENS
      },
      get compare() {
        return this.place
      },
      leaders: [
        ['all', 'Work'],
        ['health', 'Health'],
        ['mood', 'Mood'],
      ],
    },
    key: () => {
      const v = route.v,
        i = (c, w) => `<span><i class="${c}"></i>${w}</span>`
      if (v === 'places' && own.length)
        return KEYS.map(([a, b, c]) => `<span><b style="color:${c}">${a}</b> ${b}</span>`).join('')
      if (v === 'places' || (v === 'leaders' && route.a)) return ''
      return (
        {
          all: cityNow()
            ? rel() > 2
              ? i('wn', 'Lit window: has work') + i('ct', 'Yellow shawl: poorly but able to work')
              : i('fd', 'Bigger: more sales') + i('wn', 'Lit window: has work')
            : view_.zoom > 2
              ? i('ct', 'Yellow shawl: poorly but able to work') + i('bd', 'Red bed: too ill to work')
              : i('fd', 'More sales, more land') + i('sn', 'Snow: mood under 40'),
          health: healthKey,
          biz: i('gd', v === 'place' ? 'Selected' : 'Biggest') + i('up', 'Hiring') + i('dn', 'Struggling'),
          mood: i('go', '60 or more') + lowMoodKey + i('sn', 'Snow: town under 40'),
          old: i('fd', 'One field, one shop. More sales, more land'),
        }[q] || ''
      )
    },
    more: () => route.v === 'place' && !sel
      ? ['How the town is doing', () => openFrom($('#more'), () => dig({ town: 1, id: route.a }))]
      : null,
    view() {
      page.q = 'all'
      drawAsk()
      tv = 0
      view_ = { turn: 0, tilt: 1, zoom: 1, pan: [0, 0] }
      hero = { turn: 0, tilt: 0, zoom: 1 }
      seam = 0.5
      held = false
      inside_ = false
      setSize(0)
      own = player.mine()
      const ids = shows(route)
      ids.forEach(isle)
      player.at((route.v === 'place' || route.v === 'compare') && player.mine().find((id) => ids.includes(id)))
      asked = ''
      crowdBtn()
    },
    at: find,
    touch(z) {
      touched = z
    },
    get inside() {
      return inside_
    },
    enter(v) {
      inside_ = v
      hero = { turn: 0, tilt: 0, zoom: 1 }
      if (isl[sel.id]) for (const I of Object.values(isl)) I.key = null
      closeA = Math.min(closeA, 0.35)
    },
    grab(e) {
      grip = split() && Math.abs(e.clientX - (stage().x0 + (stage().x1 - stage().x0) * seam)) < 26
      press = now
      tv = 0
      if (!grip) touched = find(e.clientX, e.clientY)
    },
    drag(dx, dy, ms) {
      if (held) return
      touched = null
      if (grip) {
        seam = clamp(seam + dx / (stage().x1 - stage().x0), 0.1, 0.9)
        relabel()
        return
      }
      if (fingers() > 1 || route.v === 'places' || (route.v === 'leaders' && !route.a)) return
      const V = deep() ? hero : view_,
        w = Math.min(G.w, 900)
      if (!deep() && V.zoom > (wide && cityNow() ? City.least(cityNow()) * 1.05 : 1.15)) {
        const id = route.v === 'compare' ? pair[0] : route.a,
          S_ = isl[id].c?.s || 20,
          C = Math.cos(V.turn),
          S = Math.sin(V.turn),
          a = -dx / S_,
          b = -dy / S_ / Math.sin(V.tilt)
        V.pan = [clamp(V.pan[0] + a * C + b * S, -9, 11), clamp(V.pan[1] - a * S + b * C, -9, 11)]
        return
      }
      const a = (-dx / w) * 2.6
      V.turn += a
      if (deep()) V.tilt = clamp(V.tilt + (dy / G.h) * 1.6, -0.4, 0.7)
      else V.tilt = clamp(V.tilt + (dy / G.h) * 1.6, 0.45, 1.3)
      tv = clamp(lerp(tv, (a / ms) * 1000, 0.5), -2.5, 2.5)
    },
    refocus() {
      hero = { turn: 0, tilt: 0, zoom: 1 }
      tv = 0
    },
    repin() {
      for (const I of Object.values(isl)) I.noteKey = I.pkey = null
    },
    drop() {
      grip = false
      held = false
      touched = null
    },
    held: () => held,
    select() {
      if (q === 'old') {
        page.q = 'all'
        drawAsk()
      }
      showSizes(false)
      inside_ = false
      hero = { turn: 0, tilt: 0, zoom: 1 }
      tv = 0
      relabel()
    },
    unselect() {
      showSizes(false)
      inside_ = false
      relabel()
    },
    was: () => ({ q, hero: { ...hero } }),
    again(z) {
      if (z.q !== q) {
        page.q = z.q
        drawAsk()
      }
      hero = { ...z.hero }
      inside_ = false
      relabel()
    },
    after(id, t) {
      const k = stepOf(t),
        A = T(id).hh,
        B = T('L_fixed').hh
      let up = 0,
        dn = 0
      const bed = [0, 0]
      A.forEach((h, i) => {
        if (h.J[k] === UNABLE) bed[0]++
        if (B[i].J[k] === UNABLE) bed[1]++
        const a = h.J[k] < NOT_WORKING,
          b = B[i].J[k] < NOT_WORKING
        if (a && !b) up++
        if (b && !a) dn++
      })
      const d = bed[0] - bed[1]
      if (Math.abs(d) >= A.length * 0.05) return [Math.abs(d), `${d > 0 ? 'more' : 'fewer'} people too ill to work`]
      return up === dn
        ? ['Even', 'As many people in work']
        : [Math.abs(up - dn), `${up > dn ? 'more' : 'fewer'} people in work`]
    },
    pic(g, k, d) {
      const c = g.c
      if (k === 'out')
        for (let i = 0; i < 10; i++) {
          const on = i < Math.round(d.s.out / 10),
            x = 7 + (i * (g.w - 14)) / 9.3,
            z = Math.min(26, g.w / 4.6)
          rr(c, x - z * 0.16, g.h - 3 - z * 0.5, z * 0.32, z * 0.5, z * 0.13, on ? '#f7cf6b' : '#3f6d78')
          disc(c, x, g.h - 3 - z * 0.64, z * 0.16, on ? '#f2cba8' : '#5b8791')
        }
      if (k === 'hall') {
        const u = clamp(d.s.hall / 3.4e6, 0, 1),
          w = g.w - 8
        rr(c, 0, g.h - 13, w, 11, 3, '#092630')
        rr(c, 0, g.h - 13, w * u, 11, 3, '#8fbf9a')
        c.fillStyle = '#f2ead9'
        c.fillRect(2, g.h - 23, 28, 10)
        c.fillStyle = '#b8553f'
        c.beginPath()
        c.moveTo(-1, g.h - 23)
        c.lineTo(16, g.h - 33)
        c.lineTo(33, g.h - 23)
        c.fill()
      }
      if (k === 'mood') {
        const u = clamp((d.s.mood - mLo) / (mHi - mLo), 0, 1)
        c.beginPath()
        c.ellipse(g.w * 0.42, g.h - 7, g.w * 0.41, 7, 0, 0, 7)
        c.fillStyle = '#e8d6ab'
        c.fill()
        c.beginPath()
        c.ellipse(g.w * 0.42, g.h - 9, g.w * 0.36, 6, 0, 0, 7)
        c.fillStyle = ramp(['#dfe9f4', '#7f9a6a', '#a8bf48'], u)
        c.fill()
        for (let i = 0; i < 5; i++) {
          const x = g.w * 0.14 + i * g.w * 0.14,
            y = g.h - 9 - (i % 2) * 3
          c.fillStyle = '#5a4636'
          c.fillRect(x - 1, y - 7, 2, 8)
          disc(c, x, y - 11, 6, ramp(['#dfe9f4', '#5d8a56', '#3f8f5b'], u))
        }
      }
    },
  })
  {
    const pts = new Map()
    let d0 = 0,
      z0 = 1,
      a0 = 0,
      tw = 0
    const ang = () => {
      const [a, b] = [...pts.values()]
      return Math.atan2(b[1] - a[1], b[0] - a[0])
    }
    const V = () => (deep() ? hero : view_),
      cap = () => (deep() ? 3 : (5 * 0.43) / (isl[route.v === 'compare' ? pair[0] : route.a]?.p || 0.43)),
      gap = () => {
        const [a, b] = [...pts.values()]
        return Math.hypot(a[0] - b[0], a[1] - b[1])
      },
      set = (v) => {
        const lo = deep() ? 0.4 : City.least(cityNow())
        const c_ = deep() ? 0 : cityNow(),
          was_ = view_.zoom
        V().zoom = clamp(v, lo, cap())
        if (c_) view_.tilt = clamp(view_.tilt + City.lift(c_, view_.zoom) - City.lift(c_, was_), 0.3, 1.35)
        if (!c_ && !deep() && view_.zoom === lo) view_.pan = [0, 0]
      }
    cv.addEventListener(
      'pointerdown',
      (e) => {
        pts.set(e.pointerId, [e.clientX, e.clientY])
        if (pts.size === 2) {
          d0 = gap()
          z0 = V().zoom
          a0 = ang()
          tw = 0
          held = false
          press = 0
          touched = null
        }
      },
      true,
    )
    on(
      window,
      'pointermove',
      (e) => {
        if (!pts.has(e.pointerId)) return
        pts.set(e.pointerId, [e.clientX, e.clientY])
        if (pts.size === 2) {
          const a = ang(),
            da = Math.atan2(Math.sin(a - a0), Math.cos(a - a0))
          a0 = a
          tw += da
          if (!deep() && route.v === 'place' && cityNow() && Math.abs(tw) > 0.16) view_.turn += da
          set((z0 * gap()) / d0)
          if (grab) grab.moved = true
        }
      },
      true,
    )
    for (const n of ['pointerup', 'pointercancel']) on(window, n, (e) => pts.delete(e.pointerId), true)
    cv.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        set(V().zoom * Math.exp(-e.deltaY * 0.0012))
      },
      { passive: false },
    )
    fingers = () => pts.size
  }
  // how many people to draw: everyone recorded, or a preview of a bigger island
  // what each size looks like, as a row of roofs: from one house to towers
  function skyline(n) {
    const SKY_ = (n) =>
      n <= 100
        ? [[56, 9]]
        : n < 2500
          ? [
              [26, 8],
              [41, 9],
              [57, 8],
            ]
          : n < 1e4
            ? [
                [8, 8],
                [22, 9],
                [35, 18],
                [48, 24],
                [62, 9],
              ]
            : [
                [1, 10],
                [12, 22],
                [23, 15],
                [33, 36],
                [44, 27],
                [54, 40],
                [65, 19],
              ]
    return `<svg width="76" height="42" viewBox="0 0 76 42" aria-hidden="true">${SKY_(n)
      .map(([x, h], i) => {
        const y = 42 - h,
          c = ['#c9694a', '#e9ddc4', '#4b8f96', '#d9a548'][i % 4]
        let s = `<path d="M${x} 42V${y}h10V42z" fill="${c}"/>`
        if (h < 14)
          s += `<path d="M${x - 1.5} ${y}l6.5-6 6.5 6z" fill="#7f3d32"/><path d="M${x + 3.5} 42v-5h3v5z" fill="#ffd36b"/>`
        else
          for (let r = 0; r < Math.floor((h - 3) / 5); r++)
            s += [2, 6]
              .map(
                (k) =>
                  `<path d="M${x + k} ${y + 3 + r * 5}h2.400v2.800h-2.400z" fill="${(r * 3 + k + i) % 4 ? '#2c4a55' : '#ffd36b'}"/>`,
              )
              .join('')
        return s
      })
      .join('')}</svg>`
  }
  // A desktop card covers this button. A bottom card leaves the header available.
  function showSizes(open) {
    const sizes = $('#sizes')
    if (!sizes) return
    const button = $('#many')
    button.hidden = wide && !!sel
    sizes.hidden = button.hidden || !open
    button.setAttribute('aria-expanded', !sizes.hidden)
  }
  function crowdBtn() {
    const C = $('#corner'),
      N = route.v === 'place' ? T(route.a).hh.length : 0
    if (!N) {
      C.innerHTML = route.v === 'places' && player.ready ? `<button id="begin" class="st-open" aria-haspopup="dialog">${NEW}New town</button>` : ''
      if ($('#begin')) $('#begin').onclick = () => player.setup()
      return
    }
    if (!T(route.a).recorded) {
      C.innerHTML = `<span id="many" role="img" aria-label="${N.toLocaleString('en-US')} people">${CROWD}<b>${N.toLocaleString('en-US')}</b></span>`
      return
    }
    C.innerHTML = `<button id="many" aria-haspopup="true" aria-expanded="false" aria-label="How many people">${CROWD}<b></b></button><div id="sizes" hidden></div>`
    const b = $('#many'),
      S = $('#sizes'),
      lab = () => {
        $('b', b).textContent = (size || N).toLocaleString('en-US')
      }
    lab()
    showSizes(false)
    const opts = [...new Set([100, N, 2500, 10000])]
    S.innerHTML = opts
      .map(
        (n) =>
          `<button data-n="${n}">${skyline(n)}<b>${n.toLocaleString('en-US')}</b><span>${n === N ? 'everyone recorded' : n < N ? 'a small sample' : 'people repeated'}</span></button>`,
      )
      .join('')
    b.onclick = (e) => {
      e.stopPropagation()
      showSizes(S.hidden)
      if (!S.hidden) City.warm(isl[route.a])
      $$('button', S).forEach((x) => x.setAttribute('aria-pressed', +x.dataset.n === (size || N)))
    }
    $$('button', S).forEach(
      (x) =>
        (x.onclick = () => {
          setSize(+x.dataset.n === N ? 0 : +x.dataset.n)
          if (sel) shut()
          showSizes(false)
          lab()
          words(true)
        }),
    )
  }
  const corner = $('#corner')
  on(corner, 'keydown', (e) => {
    if (e.key !== 'Escape' || !$('#sizes:not([hidden])')) return
    e.stopPropagation()
    showSizes(false)
    $('#many').focus({ preventScroll: true })
  })
  const outside = (e) => {
    if (!corner.contains(e.target) && $('#sizes:not([hidden])')) showSizes(false)
  }
  on(window, 'pointerdown', outside, true)
  on(window, 'focusin', outside, true)
  const dock = $('#dock')
  $('#more').prepend(el('span', 'trends', 'Town trends'))
  watchSize(dock, () => player.dock(dock.offsetHeight))
  Isle = {
    isl,
    camp,
    get rest() {
      return rest()
    },
    get fly() {
      return fly
    },
    set fly(v) {
      fly = v
    },
    get closeA() {
      return closeA
    },
    get oldA() {
      return oldA
    },
    get view() {
      return view_
    },
    get hero() {
      return hero
    },
    get seam() {
      return seam
    },
    get touched() {
      return touched
    },
    get size() {
      return size
    },
    set size(v) {
      setSize(v)
      crowdBtn()
    },
    find,
  }
}
