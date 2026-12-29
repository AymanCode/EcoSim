// What a place becomes when it has more people than were recorded: a city. At the recorded size nothing in this file draws anything.
// The land keeps its shape, so a border still means what it meant. Everything that stands on it gets smaller and there is far more of it.
import { Crowd } from './crowd.js'
import { GONE, NOT_WORKING } from '../codes.js'
import { GX } from './gl.js'
import { Geo } from '../land/geo.js'
import { Land } from './land.js'
import { Planet } from './planet.js'
import { T } from './towns.js'
import { clamp, lerp } from './core.js'
import { hp, mixh, rnd, weak, wide } from './kit.js'
import { HEALTH_GLSL } from './health.js'
import { later } from './lease.js'

export let City = null
export const bootCity = () => (City = build())
const build = () => {
  const { U, HALL, F0, sized, CARE, CR, PIER } = Land,
    { midY, wig, outR, TAU } = Geo,
    { gl } = GX,
    P_ = Planet,
    FH = 0.56,
    K_ = 0.92
  // 0 at the recorded size, 1 at ten thousand
  const level = (I) => of(I.id, I.n)
  const of = (id, n) => {
    // a recorded town becomes a city when it is drawn with more people than it has, a live one when it has that many
    const { hh, recorded } = T(id)
    return (recorded ? n > hh.length : n > 700) ? clamp(Math.log(n / 1000) / Math.log(10), 0.25, 1) : 0
  }
  // where the eye rests: a village is seen whole, a city from low over its roofs, too big for one look
  const rest = (c) => ({
      turn: 0,
      tilt: lerp(1, 0.52, c),
      zoom: lerp(1, wide ? 2.15 : 3.05, c),
      pan: [-1.2 * c, 0.02 * c],
    }),
    away = (c) => lerp(62, 25, Math.sqrt(c))
  // Pinched all the way out, a village fits on the screen. A city runs past both edges of it.
  const least = (c) => lerp(1, 1.45, c),
    lift = (c, z) => {
      const a = Math.log(least(c)),
        b = Math.log(rest(c).zoom)
      return (1 - P_.smooth(0, 1, clamp((Math.log(z) - a) / Math.max(0.01, b - a), 0, 1))) * 0.36 * c
    }
  // green squares in the middle of the streets: where they are along the river, how far back, and how wide
  const PARKS = [
      [-29, 11, 5.4, 3.6],
      [25.2, 11.4, 4.1, 3.4],
    ],
    inPark = (x, y, g = 0) =>
      PARKS.some(([a, o, w, h]) => ((x - a) / (w + g)) ** 2 + ((y - midY(x) - o) / (h + g)) ** 2 < 1)

  // ---- who lives where. Homes near the hall hold the most people, so the middle of town is the tallest.
  const LOW = { halden: 1.62, verity: 2.1, quill: 1.45, brack: 1.32, salt: 0.95, home: 1.2 }
  function settle(I) {
    const c = (I.city = level(I))
    I.addr = null
    I.homes.forEach((h) => {
      h.wd = 1
      h.tall = 0
      h.floors = 0
      h.segs = null
    })
    if (!c) return
    const u = I.hs / U,
      L = []
    if (grand(I)) railway(I)
    const stops_ = grand(I) ? stops(I) : []
    let A = I.homes.filter(
      (h) =>
        !inPark(h.x, h.y, u * 0.4) && !stops_.some((x) => Math.abs(h.x - x) < 1 + u * 0.5 && h.y - midY(h.x) < 5.7),
    )
    // some neighbours become one wide building
    for (let i = 0; i < A.length; i++) {
      const a = A[i],
        b = A[i + 1]
      if (b && b.r === a.r && b.side === a.side && b.x - a.x < u * 1.5 && rnd(a.i * 5.3 + 1) < 0.2 + 0.3 * c) {
        L.push({ ...a, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, wd: 2.2, yaw: (a.side < 0 ? 0 : Math.PI) + 0.1194 })
        i++
      } else L.push(a)
    }
    L.forEach((h, i) => (h.i = i))
    I.homes = L
    let sum = 0
    const W = L.map((h, i_) => {
      const off = h.y - midY(h.x),
        pk = Math.exp(-(((h.x + 6) / (8.5 + 4 * c)) ** 2)) + 0.62 * Math.exp(-(((h.x - 13.6) / 4.4) ** 2)),
        front =
          off > HALL[1] + 1 && Math.abs(h.x - HALL[0]) < 7 + 2 * u ? 0.1 : lerp(1.3, 0.72, clamp((off - 4) / 13, 0, 1))
      const w_ = (0.38 + 7.4 * Math.pow(c, 1.7) * pk * front * (0.4 + 1.2 * rnd(h.i * 7.7 + 2))) * (h.wd > 1 ? 1.75 : 1)
      sum += w_
      return w_
    })
    for (let r = 0; r < 4; r++) {
      const top = (lerp(64, 232, P_.smooth(0.4, 1, c)) / I.n) * sum
      sum = 0
      W.forEach((v, i) => {
        W[i] = Math.min(v, top)
      })
      W.length && W.reduce((a, v) => (sum = a + v), 0)
    }
    {
      let a = 0
      W.forEach((v, i) => (W[i] = a += v))
      sum = a
    }
    const who = (I.addr = new Uint16Array(I.n))
    L.forEach((h) => (h.who = []))
    for (let i = 0; i < I.n; i++) {
      const v = ((i * 0.6180339887 + 0.37) % 1) * sum
      let a = 0,
        b = W.length - 1
      while (a < b) {
        const m = (a + b) >> 1
        if (W[m] < v) a = m + 1
        else b = m
      }
      who[i] = a
      L[a].who.push(i)
    }
    for (const h of L) {
      if (h.wd > 1 || h.who.length > 12) plan(I, h)
      h.tall = (h.segs ? h.top : LOW[I.st]) * I.hs * K_
    }
  }

  // A building, floor by floor. One window for each household in it.
  function plan(I, h) {
    const st = I.st,
      n = h.who.length,
      w = h.wd > 1 ? 2.26 : 0.98,
      d = 0.86,
      S = []
    let left = n,
      start = 0,
      y = st === 'brack' ? 0.3 : 0.1
    const seg = (W, D, floors, cf, cs, x = 0, z = 0) => {
        const per = 2 * (cf + cs)
        S.push({ y, W, D, f: floors, cf, cs, start, x, z })
        start += per * floors
        left -= per * floors
        y += floors * FH
      },
      wide_ = h.wd > 1,
      cf = wide_ ? 6 : 3,
      per = 2 * (cf + 2),
      fl = Math.max(1, Math.ceil(n / per)),
      r = rnd(h.i * 3.9 + 7)
    if (st === 'salt' && fl > 2) {
      const a = Math.ceil(fl * 0.5)
      seg(w, d, a, cf, 2)
      const cf2 = wide_ ? 4 : 2
      let b = Math.max(1, Math.ceil(left / (2 * (cf2 + 2))))
      if (b > 4 && wide_) {
        b = Math.ceil(b * 0.6)
        seg(w * 0.7, d * 0.86, b, cf2, 2, (r - 0.5) * 0.5, -0.04)
        seg(w * 0.4, d * 0.72, Math.max(1, Math.ceil(left / 8)), 2, 2, (r - 0.5) * 0.7, -0.08)
      } else seg(w * 0.74, d * 0.82, b, cf2, 2, (r < 0.5 ? -1 : 1) * w * 0.1, -0.06)
    } else if (st === 'brack' && fl > 3) {
      let f = fl
      while (f > 0 && left > 0) {
        const a = f > 4 ? 3 : f
        seg(w - S.length * 0.07, d - S.length * 0.05, a, cf, 2)
        f -= a
        y += 0.1
      }
    } else if (fl > 7 && !wide_ && st !== 'quill') {
      seg(w, d, fl - 3, 3, 2)
      const b = Math.max(1, Math.ceil(left / 8))
      seg(w * 0.74, d * 0.74, b, 2, 2)
    } else seg(w, d, fl, cf, 2)
    h.segs = S
    h.floors = S.reduce((a, s) => a + s.f, 0)
    h.roofY = y
    h.top =
      y +
      { halden: 0.62, verity: 0.4, quill: 0.5, brack: 0.46, salt: 0.3, home: 0.45 }[st] +
      (st === 'halden' && h.floors > 7 ? 0.7 : 0)
  }

  // The first 250 texels are windows. The last seven give the shares
  // unable, working, unwell, happy, low, behind on rent and housed here.
  const WD = 257
  function lights(I, k) {
    if (!I.addr) return
    const key = k + '|' + I.n
    if (I.litKey === key) return
    I.litKey = key
    const R = I.homes.length,
      A = I.litA?.length === WD * R ? I.litA : (I.litA = new Uint8Array(WD * R))
    A.fill(0)
    for (const h of I.homes) {
      if (!h.segs) continue
      const o = h.i * WD,
        c = [0, 0, 0, 0, 0, 0, 0]
      h.who.forEach((i, j) => {
        const z = I.folk[i].h,
          J = z.J[k],
          here = J !== GONE && !z.noHome(k),
          work = here && J < NOT_WORKING,
          health = here ? hp(z, k) + 1 : 0,
          m = z.m[k],
          owe = z.owe[k] > 0 || z.noHome(k)
        if (j < 250)
          A[o + j] =
            (work ? 1 : 0) | (health << 5) | (here && m >= 60 ? 4 : 0) | (here && m < 40 ? 8 : 0) | (owe ? 16 : 0)
        c[0] += health === 1
        c[1] += work
        c[2] += health === 1 || health === 2
        c[3] += here && m >= 60
        c[4] += here && m < 40
        c[5] += owe
        c[6] += here
      })
      c.forEach((v, j) => (A[o + 250 + j] = Math.round((255 * v) / Math.max(1, h.who.length))))
    }
    I.litT ||= gl.createTexture()
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, I.litT)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, WD, R, 0, gl.RED, gl.UNSIGNED_BYTE, A)
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST)
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE)
  }

  let Fr, FrD
  const make = () => {
      if (Fr) return
      Fr = GX.program(
        GX.VSobj.replace('out vec4 vE;', 'out vec4 vE;flat out vec4 vF;out vec3 vO;flat out vec3 vM;').replace(
          'vP=q.xyz;',
          'vP=q.xyz;vO=aP;vM=aN;vF=vec4(iC.w,iE.z,iE.w,0.);',
        ),
        GX.FSobj.replace(
          'out vec4 o;',
          'out vec4 o;flat in vec4 vF;in vec3 vO;flat in vec3 vM;uniform sampler2D uLit;uniform float uQ;',
        )
          .replace('float e=vE.x,', 'float e=0.,')
          .replace(
            'c=mix(c,vec3(1.,.96,.86),rg);',
            `
 if(abs(vM.y)<.5){int id=int(vF.x+.5),pk=int(-vF.y+.5),fl=pk&31,cf=(pk>>5)&15,cs=(pk>>9)&15,st=int(vF.z+.5),C,f0,per=2*(cf+cs);float u;if(vM.z>.5){u=vO.x+.5;C=cf;f0=0;}else if(vM.x>.5){u=.5-vO.z;C=cs;f0=cf;}else if(vM.z<-.5){u=.5-vO.x;C=cf;f0=cf+cs;}else{u=vO.z+.5;C=cs;f0=2*cf+cs;}
  vec2 g=vec2(clamp(u,0.,.9999)*float(C),clamp(vO.y,0.,.9999)*float(fl)),w=max(fwidth(vec2(u*float(C),vO.y*float(fl))),1e-4),q=fract(g);int n=st+int(g.y)*per+f0+int(g.x),fg=int(texelFetch(uLit,ivec2(min(n,249),id),0).r*255.+.5),qi=int(uQ+.5);
  int health=fg>>5;
  bool on=qi==0?(fg&1)>0:qi==1?health>0:qi==2?(fg&12)>0:(fg&16)>0;bool cold=qi==2&&(fg&8)>0;
  float far=smoothstep(.30,.75,max(w.x,w.y)),A=texelFetch(uLit,ivec2(251+(qi==0?0:qi==1?1:qi==2?2:4),id),0).r,A2=qi==2?texelFetch(uLit,ivec2(254,id),0).r:0.;
  vec2 e0=vec2(.2,.24),e1=vec2(.8,.80),aw=min(w,vec2(.2));vec2 in2=smoothstep(e0-aw*.5,e0+aw*.5,q)*(1.-smoothstep(e1-aw*.5,e1+aw*.5,q)),in3=smoothstep(e0-.07-aw*.5,e0-.07+aw*.5,q)*(1.-smoothstep(e1+.07-aw*.5,e1+.07+aw*.5,q));float win=in2.x*in2.y,fr=in3.x*in3.y;
  vec3 unable=${HEALTH_GLSL[0]},poorly=${HEALTH_GLSL[1]},well=${HEALTH_GLSL[2]};
  vec3 gold=qi==1?(health==1?unable:health==2?poorly:well):qi==3?vec3(1.,.30,.20):vec3(1.,.80,.40),cool=vec3(.50,.72,1.),slate=vec3(.15,.21,.28)*(uAmbS*1.1+uSunC*.18),wc=on?(cold?cool:gold):slate;float dim=qi==0?1.-.7*uLens:1.;wc=mix(slate,wc,on?dim:1.);
  float line=(1.-smoothstep(.03,.03+w.y,q.y))*step(1.,g.y)*.22;vec3 near_=mix(c*(1.-line),c*1.18+.03,fr*.7);near_=mix(near_,wc,win);vec3 far_=mix(c*1.06,mix(mix(slate,gold*1.06,A*dim),cool,A2),.46);
  if(qi==1){
    // At a distance keep the three shares separate instead of blending red and green into brown.
    float sick=texelFetch(uLit,ivec2(250,id),0).r,here=texelFetch(uLit,ivec2(256,id),0).r;
    far_=mix(c*1.06,u<sick?unable:u<A?poorly:u<here?well:slate,.66);
  }
  c=mix(near_,far_,far);}
 c=mix(c,vec3(1.,.96,.86),rg);`,
          ),
      )
      FrD = GX.program(
        `#version 300 es
precision highp float;layout(location=0)in vec3 aP;layout(location=2)in vec4 i0;layout(location=3)in vec4 i1;layout(location=4)in vec4 i2;uniform mat4 uVP;void main(){gl_Position=uVP*vec4(dot(i0.xyz,aP)+i0.w,dot(i1.xyz,aP)+i1.w,dot(i2.xyz,aP)+i2.w,1.);}`,
        `#version 300 es
precision highp float;void main(){}`,
      )
    },
    ID = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    WHOLE = new Float32Array(4)
  // have the city's programs built ahead of the first picture, true when they are
  const ahead = () => {
    make()
    return Fr.done() && FrD.done()
  }
  function draw(I, V, shadow, q) {
    if (!I.city || !I.blocks) return
    make()
    const p = shadow ? FrD : Fr
    gl.useProgram(p.p)
    if (!shadow) {
      gl.activeTexture(gl.TEXTURE6)
      gl.bindTexture(gl.TEXTURE_2D, I.litT)
    }
    p.set({ ...V, uM: ID, uCut: WHOLE, uLit: 6, uQ: q || 0 })
    I.blocks.draw()
  }

  // ---- the buildings themselves, each town in its own manner
  const COPPER = ['#5f9a86', '#6d8f8a', '#74a08d']
  function streets(I, o) {
    if (!I.city) {
      if (I.blocks) {
        I.blocks.clear().send()
        I.tops_?.clear().send()
        I.cityKey = null
      }
      return
    }
    const { sn, skip, front, hop, key } = o
    if (I.cityKey === key) return
    I.cityKey = key
    I.shk++
    const B = (I.blocks ||= new GX.Bag()).clear(),
      Q = (I.tops_ ||= new GX.Bag()).clear(),
      st = I.st,
      K = P_.LOOK[st],
      O = skip >= 0 ? I.homes[skip] : front >= 0 ? I.homes[front] : null,
      wt = '#eef4fb',
      snow = sn > 0.4
    for (const h of I.homes) {
      if (!h.segs || skip === h.i || h.up < 0.02 || h.sk >= 1 || (O && Land.inFront(I, h, O, skip >= 0 ? 1.9 : 2.5)))
        continue
      const g = I.hs * K_,
        up = (h.up ?? 1) * (h.sk ? 1 - P_.smooth(0, 1, h.sk) : 1),
        F1 = F0(I, h.x, h.y, h.yaw, hop === h.i ? 0.05 : 0),
        F = {
          o: F1.o,
          x: GX.mul(F1.x, g * Math.min(1, up * 2.5)),
          y: GX.mul(F1.y, g * up),
          z: GX.mul(F1.z, g * Math.min(1, up * 2.5)),
        },
        r = rnd(h.i * 3.3 + 5),
        wall = K.walls[Math.floor(r * K.walls.length)],
        P = (kd, ...a) => Q.put(kd, F, ...a),
        f = h.floors,
        S = h.segs,
        a0 = S[0],
        z = S[S.length - 1],
        wide_ = h.wd > 1,
        T0 = h.roofY,
        roof = snow ? wt : mixh(K.roof, h.i % 3 ? '#201a22' : '#e0a070', 0.06 + rnd(h.i) * 0.16)
      if (st === 'brack') {
        for (const x of wide_ ? [-1, -0.35, 0.35, 1] : [-0.4, 0.4])
          for (const zz of [-0.38, 0.38]) P('cyl', x, -2.1, zz, 0.1, 2.42, 0.1, '#5f4a38')
        P('box', 0, 0.24, 0.04, a0.W + 0.16, 0.07, a0.D + 0.22, '#b0906a')
      } else P('box', 0, -0.5, 0, a0.W + 0.05, 0.62, a0.D + 0.05, mixh(K.ro, '#6d655c', 0.3))
      S.forEach((s, j) => {
        const col = j && st !== 'salt' ? mixh(wall, '#fff6e4', 0.1 * j) : wall
        B.put('box', F, s.x, s.y, s.z, s.W, s.f * FH, s.D, col, 0, {
          keep: 0,
          a: 1,
          e: h.i || 1e-9,
          sway: -(s.f + 32 * s.cf + 512 * s.cs),
          w: s.start,
        })
        if (j < S.length - 1 || st === 'brack') {
          if (st === 'brack')
            P(
              'hip',
              s.x,
              s.y + s.f * FH - 0.02,
              s.z,
              s.W + (j < S.length - 1 ? 0.16 : 0.34),
              j < S.length - 1 ? 0.2 : 0.44,
              s.D + (j < S.length - 1 ? 0.16 : 0.34),
              roof,
            )
          else P('box', s.x, s.y + s.f * FH, s.z, s.W + 0.05, 0.05, s.D + 0.05, snow ? wt : mixh(wall, '#fff6e4', 0.4))
        }
      })
      // the way in, and a little canopy over it
      {
        const dz = a0.D / 2,
          dy = a0.y
        for (const x of wide_ ? [-0.377, 0.377] : [0]) {
          P('box', x, dy - 0.02, dz + 0.01, wide_ ? 0.16 : 0.2, 0.49, 0.04, mixh(wall, '#1a1420', 0.62))
          P(
            'box',
            x,
            dy + 0.48,
            dz + 0.08,
            wide_ ? 0.26 : 0.34,
            0.035,
            0.18,
            ['#c9503f', '#3f7f86', '#d9a03f', '#5f9b86', '#a35a86'][h.i % 5],
          )
        }
        if (st === 'brack') P('box', wide_ ? 0.377 : 0, 0.1, dz + 0.13, 0.24, 0.04, 0.34, '#94744f', 0, { rx: 1.0 })
      }
      if (st === 'halden') {
        if (f > 7 && !wide_) {
          P('box', 0, T0, 0, z.W + 0.06, 0.05, z.D + 0.06, '#f1eadc')
          P('hip', 0, T0 + 0.05, 0, z.W + 0.02, 1.05, z.D + 0.02, snow ? wt : COPPER[h.i % 3])
          P('cyl', 0, T0 + 0.95, 0, 0.04, 0.4, 0.04, '#f3c65a')
        } else if (wide_) {
          for (const x of [-0.56, 0.56]) {
            P('roof', x, T0, 0, 1.12, 0.6, z.D, wall)
            for (const e of [-1, 1])
              P('box', x + e * 0.29, T0 + 0.27, 0, 0.72, 0.05, z.D + 0.1, roof, 0, { rz: e * -0.82 })
          }
        } else {
          P('roof', 0, T0, 0, z.W, 0.62, z.D, wall)
          for (const e of [-1, 1]) P('box', e * 0.255, T0 + 0.28, 0, 0.74, 0.05, z.D + 0.1, roof, 0, { rz: e * -0.9 })
        }
        if (h.i % 3 === 0) P('box', z.W * 0.28, T0 + 0.2, -0.2, 0.13, 0.46, 0.13, '#7a6660')
      } else if (st === 'verity') {
        for (let j = 1; j < a0.f; j++)
          if ((j + h.i) % 2) {
            P('box', 0, a0.y + j * FH - 0.02, a0.D / 2 + 0.07, a0.W * 0.94, 0.035, 0.15, '#f0e4cf')
            P('box', 0, a0.y + j * FH + 0.015, a0.D / 2 + 0.14, a0.W * 0.94, 0.1, 0.015, '#4a5763')
          }
        P('box', 0, T0, 0, z.W + 0.1, 0.07, z.D + 0.1, '#f0e4cf')
        if (h.i % 3) P('hip', 0, T0 + 0.07, 0, z.W + 0.02, 0.34, z.D + 0.02, roof)
        else {
          P('box', 0, T0 + 0.07, -0.1, z.W * 0.5, 0.26, z.D * 0.5, mixh(wall, '#fff6e4', 0.2))
          P('box', -z.W * 0.3, T0 + 0.07, 0.22, 0.24, 0.05, 0.2, '#5fb0b8')
        }
      } else if (st === 'quill') {
        if (wide_ || f > 4) {
          const n = wide_ ? 3 : 1
          for (let j = 0; j < n; j++)
            P('saw', (j - (n - 1) / 2) * (z.W / n), T0, 0, z.W / n, 0.36, z.D, snow ? wt : '#5b5a6a')
          for (const x of wide_ ? [-0.95] : h.i % 2 ? [0.3] : []) {
            P('taper', x, T0 - 0.1, -0.3, 0.26, 1.5, 0.26, mixh(wall, '#2a1614', 0.16))
            P('cyl', x, T0 + 1.38, -0.3, 0.23, 0.08, 0.23, '#e9dcc6')
          }
        } else {
          P('roof', 0, T0, 0, z.D + 0.06, 0.42, z.W + 0.06, roof, 1.571)
          for (const x of [-1, 1]) P('box', x * z.W * 0.42, T0 + 0.08, 0, 0.15, 0.5, 0.22, mixh(wall, '#2a1a18', 0.16))
        }
      } else if (st === 'salt') {
        P('box', z.x, T0, z.z, z.W + 0.04, 0.1, z.D + 0.04, '#fbf6ec')
        P('box', z.x, T0 + 0.09, z.z, z.W - 0.08, 0.015, z.D - 0.08, snow ? wt : '#d9c39a')
        const m = h.i % 4
        if (m === 0) P('dome', z.x, T0 + 0.08, z.z, 0.6, 0.36, 0.6, '#3a6fb4')
        else if (m === 1) P('dome', z.x + z.W * 0.2, T0 + 0.08, z.z, 0.5, 0.3, 0.5, '#fbf6ec')
        else if (m === 2) P('box', z.x - z.W * 0.2, T0 + 0.1, z.z - 0.1, 0.36, 0.28, 0.36, wall)
        if (S.length > 1) {
          P('box', a0.x - Math.sign(z.x || 1) * a0.W * 0.36, S[1].y, 0.1, 0.2, 0.12, 0.5, '#6f9a52')
        }
      } else if (st !== 'brack') P('hip', 0, T0, 0, z.W + 0.1, 0.42, z.D + 0.1, roof)
    }
    B.send()
    Q.send()
  }

  // ---- trees, smaller and four times as many: round the shore, and in the two parks
  function woods(I) {
    I.trees = null
    if (!I.city) return
    const c = I.city,
      st = I.st,
      L = Land.lands[st],
      S = L.S,
      z = (I.leafK = 0.67 * Math.pow(I.p / 0.194, 0.92)),
      k = z / 0.67,
      h = L.height,
      u = I.hs / U,
      out = [],
      kd = L.K.kind,
      apart = (kd === 'cypress' ? 1.6 : 2.6) * k,
      want = Math.round(110 + 330 * c),
      G_ = new Map(),
      cell = 3,
      near_ = (x, y, s) => {
        for (let a = -1; a <= 1; a++)
          for (let b = -1; b <= 1; b++)
            for (const t of G_.get((Math.floor(x / cell) + a) * 999 + Math.floor(y / cell) + b) || [])
              if (Math.hypot(x - t.x, y - t.y) < apart * (0.5 + (t.s + s) * 0.3)) return true
        return false
      },
      add_ = (x, y, s, i) => {
        const t = { x, y, s, c: Math.floor(rnd(i * 5) * 3), k: rnd(i * 13) },
          q = Math.floor(x / cell) * 999 + Math.floor(y / cell)
        ;(G_.get(q) || G_.set(q, []).get(q)).push(t)
        out.push(t)
      },
      T_ = I.town
    for (let i = 0; i < 1500 && out.length < 46; i++) {
      const p = PARKS[i % 2],
        a = rnd(i * 3.7 + 1) * 6.28,
        r = Math.sqrt(rnd(i * 9.1 + 2)),
        x = p[0] + Math.cos(a) * r * p[2],
        y = midY(x) + p[1] + Math.sin(a) * r * p[3],
        s = 0.62 + rnd(i * 2.3) * 0.5,
        off = y - midY(x),
        f = Math.abs(off - T_.y0 - T_.pitch * clamp(Math.round((off - T_.y0) / T_.pitch), 0, T_.rows - 1))
      if (
        f < T_.half + 0.55 * k + 0.25 ||
        Geo.lane(x) < T_.half + 0.9 ||
        near_(x, y, s) ||
        I.homes.some(
          (q) => Math.abs(q.x - x) < u * 0.5 * (q.wd || 1) + 1.2 * s * k && Math.abs(q.y - y) < u * 0.55 + 1.2 * s * k,
        )
      )
        continue
      add_(x, y, s, i + 0.5)
    }
    for (let i = 0; i < 9000 && out.length < want; i++) {
      const a = rnd(i * 3 + S) * Geo.TAU,
        q = (kd === 'cypress' ? 0.955 : 0.95) + rnd(i * 7 + S) * 0.06,
        r = outR(st, a) * q,
        x = Math.cos(a) * r,
        y = Math.sin(a) * r,
        H = h(x, y),
        off = y - midY(x),
        s = 0.6 + rnd(i) * 0.5
      if (
        H < (st === 'brack' ? 0.19 : 0.3) ||
        H > 2.3 ||
        Math.abs(off - wig(st, x)) < 5.2 ||
        Math.hypot((x - CARE[0]) / CR[0], (y - CARE[1]) / CR[1]) < 1.5 ||
        Math.abs(a > Math.PI ? 9 : a - PIER - 0.06) < 0.17 ||
        L.marks.some((m) => Math.hypot(x - m.x, y - m.y) < m.r + 1.2) ||
        Math.hypot(x - L.span[0], y - L.span[1]) < 4 ||
        rnd(i * 11) > 0.3 + 0.65 * L.cliff(a) ||
        Math.abs(h(x + 0.6, y) - h(x - 0.6, y)) + Math.abs(h(x, y + 0.6) - h(x, y - 0.6)) > 0.4 ||
        near_(x, y, s)
      )
        continue
      if (
        q < 0.957 &&
        (() => {
          const f = off > 0 ? off - Geo.GREEN : -off - Geo.NORTH
          return f < 1.2
        })()
      )
        continue
      add_(x, y, s, i)
    }
    I.trees = out
    I.treeBy = (x, y, r) => {
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const t of G_.get((Math.floor(x / cell) + a) * 999 + Math.floor(y / cell) + b) || [])
            if (Math.hypot(x - t.x, y - t.y) < r(t)) return true
      return false
    }
  }
  // the slow first steps, taken while the list of sizes is open
  const warm = (I) => {
    make()
    later(() => Crowd.relief(I.st, 224), 60)
  }

  // ---- a shop with land enough keeps yards and sheds all over it, not one great pile by the gate. They stand on a grid that turns with its field, and come and go as the border passes.
  const gap = (I) => (4.6 * I.hs) / U + 1.9,
    size = (I) => [(0.62 * I.hs) / U, (0.82 * I.hs) / U]
  function yards(I) {
    for (const s of I.shops) s.deps = null
    if (!I.city) return
    const L = gap(I),
      [w, d] = size(I),
      r = Math.hypot(w, d)
    for (const s of I.shops) {
      if (!s.live || s.P.length < 3 || s.area < L * L * 1.2 || !s.bays.size) continue
      const g = Land.degOf(s.f),
        C = Math.cos(g),
        S = Math.sin(g),
        D = (s.deps = []),
        pad = Land.padOf(I, s)
      let a0 = 1e9,
        a1 = -1e9,
        b0 = 1e9,
        b1 = -1e9
      for (const [x, y] of s.P) {
        const X = x * C + y * S,
          Y = y * C - x * S
        a0 = Math.min(a0, X)
        a1 = Math.max(a1, X)
        b0 = Math.min(b0, Y)
        b1 = Math.max(b1, Y)
      }
      for (let i = Math.floor(a0 / L); i * L < a1; i++)
        for (let j = Math.floor(b0 / L); j * L < b1; j++) {
          const X = (i + 0.5) * L,
            Y = (j + 0.5) * L,
            x = X * C - Y * S,
            y = X * S + Y * C,
            e = Geo.depth(s.P, x, y)
          if (e < r + 1.42) continue
          if (Math.abs(x - pad[0]) < pad[2] + r + 0.9 && Math.abs(y - pad[1]) < pad[3] + r + 0.9) continue
          if (Math.abs(x - s.bx) < r + 1.1 && y > s.box[1]) continue
          if (
            (I.span && Math.hypot(I.span[0] - x, I.span[1] - y) < 5) ||
            (I.board && Math.hypot(I.board[0] - x, I.board[1] - y) < 4.5) ||
            Land.lands[I.st].marks.some((m) => Math.hypot(m.x - x, m.y - y) < m.r + r)
          )
            continue
          const v = P_.smooth(r + 1.42, r + 1.54, e)
          if (v > 0.02) D.push([x, y, v, i, j])
        }
      s.dep = { C, S, w, d }
    }
  }
  // is this spot inside one of those sheds
  const inYard = (s, x, y, g = 0) => {
    if (!s.deps?.length) return false
    const { C, S, w, d } = s.dep
    for (let i = 0, n = s.deps.length; i < n; i++) {
      const D = s.deps[i],
        v = D[2],
        dx = x - D[0],
        dy = y - D[1]
      if (Math.abs(dx * C + dy * S) < w * v + g && Math.abs(dy * C - dx * S) < d * v + g) return true
    }
    return false
  }
  function sheds(I, Q, o) {
    if (!I.city) return
    const { snow, far, k, lens } = o
    for (const s of I.shops) {
      if (!s.deps?.length) continue
      const b = P_.brand(I.id, s.f),
        g = Land.degOf(s.f),
        bad = weak(s.f, k),
        m = I.hs * 1.02
      for (const [x, y, v, i, j] of s.deps) {
        if (s.sk >= 1 || (o.home && Math.hypot(o.home.x - x, o.home.y - y) < (6 * I.hs) / U)) continue
        const F = F0(I, x, y, -g),
          z = m * v * (s.sk ? 1 - P_.smooth(0, 1, s.sk) : 1),
          t = Math.abs(i * 7 + j * 3)
        P_.bay(
          Q,
          {
            o: [F.o[0] + F.z[0] * 0.62 * z, F.o[1], F.o[2] + F.z[2] * 0.62 * z],
            x: GX.mul(F.x, z),
            y: GX.mul(F.y, z),
            z: GX.mul(F.z, z),
          },
          b,
          {
            snow,
            keep: lens === 'biz' && s.live ? 1 : 0,
            weak: bad,
            big: 0,
            n: t,
            up: 1,
            far,
            tone: t % 3,
            ex: s.hiT > 3 ? 0.62 * v : 0,
          },
        )
      }
    }
  }

  // ---- what only a city has: arches over the river, a railway on legs along the bank, a hospital with wings, a ship at the pier
  const grand = (I) => I.city >= 0.6,
    STEEL = {
      halden: '#b8503f',
      verity: '#f1e6d2',
      quill: '#4d5b6b',
      brack: '#8d5a3c',
      salt: '#fbf6ec',
      home: '#d9a03f',
    },
    bar = (Q, a, b, w, h, col, o) => {
      const d = GX.sub(b, a),
        l = GX.len(d) || 1e-6,
        z = GX.mul(d, 1 / l),
        x = GX.norm(GX.cross([0, 1, 0], z)),
        y = GX.cross(z, x)
      Q.put(
        'box',
        { o: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], x, y, z },
        0,
        -h / 2,
        0,
        w,
        h,
        l * 1.02,
        col,
        0,
        o,
      )
    }
  function arches(I, Q) {
    const st = I.st,
      col = STEEL[st]
    for (const X of Crowd.bridges(I)) {
      const w_ = wig(st, X),
        y0 = midY(X) + w_,
        d1 = Math.min(2.75, RAIL - 1.05 - w_),
        d0 = Math.max(d1 - 5.5, -3.4),
        at = (t, e, up) => {
          const d = lerp(d0, d1, t)
          return [X * U + e, Crowd.deckOf(st, X, d) + up, (y0 + d) * U]
        },
        top = (t) => 0.02 + 0.56 * Math.sin(t * Math.PI),
        n = 12
      for (const e of [-0.37, 0.37]) {
        for (const t of [0, 1]) {
          const q = at(t, e, 0),
            F = (y) => ({ o: [q[0], y, q[2]], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] })
          Q.put('box', F(-0.35), 0, 0, 0, 0.13, q[1] + 0.41, 0.2, '#a89c86')
          Q.put('box', F(q[1] + 0.05), 0, 0, 0, 0.16, 0.03, 0.23, '#c9bda8')
        }
        for (let i = 0; i < n; i++)
          bar(Q, at(i / n, e, top(i / n)), at((i + 1) / n, e, top((i + 1) / n)), 0.05, 0.06, col)
        for (let i = 2; i < n - 1; i++) bar(Q, at(i / n, e, 0.02), at(i / n + 1e-3, e, top(i / n)), 0.014, 0.014, col)
      }
      for (const t of [0.36, 0.5, 0.64]) bar(Q, at(t, -0.37, top(t)), at(t, 0.37, top(t)), 0.03, 0.03, col)
    }
  }
  const RAIL = 3.4,
    railAt = (I, x) => {
      const y = midY(x) + RAIL
      return [x * U, I.railY, y * U]
    }
  function railway(I) {
    const st = I.st,
      h = Land.lands[st].height,
      lim = (s) => {
        let x = 0
        while (
          Math.abs(x) < 42 &&
          Math.hypot(x, midY(x) + RAIL) < outR(st, Math.atan2(midY(x) + RAIL, x)) * 0.9 &&
          !Land.lands[st].marks.some((m) => Math.hypot(m.x - x - s, m.y - midY(x) - RAIL) < m.r + 1.4)
        )
          x += s * 0.5
        return x
      }
    I.rail = [lim(-1), lim(1)]
    let m = 0
    for (let x = I.rail[0]; x <= I.rail[1]; x += 0.5) m = Math.max(m, h(x, midY(x) + RAIL))
    for (const X of Crowd.bridges(I)) m = Math.max(m, Crowd.deckOf(st, X, RAIL))
    I.railY = m + 0.23
  }
  // where the trains stop: one station at each end and one by the hall. The street in front of each door stays free.
  const stops = (I) => [I.rail[0] + 3.2, HALL[0], I.rail[1] - 3.2]
  function viaduct(I, Q) {
    railway(I)
    const [a, b] = I.rail,
      n = Math.round((b - a) / 1.6),
      h = (x, y) => Math.max(-0.2, Land.lands[I.st].height(x, y))
    for (let i = 0; i < n; i++) {
      const p = railAt(I, lerp(a, b, i / n)),
        q = railAt(I, lerp(a, b, (i + 1) / n))
      bar(Q, [p[0], p[1] - 0.02, p[2]], [q[0], q[1] - 0.02, q[2]], 0.3, 0.05, '#b9ad99')
      for (const e of [-0.075, 0.075])
        bar(Q, [p[0], p[1] + 0.012, p[2] + e], [q[0], q[1] + 0.012, q[2] + e], 0.07, 0.012, '#6d6257')
      for (const e of [-0.15, 0.15])
        bar(Q, [p[0], p[1] + 0.02, p[2] + e], [q[0], q[1] + 0.02, q[2] + e], 0.015, 0.035, '#e4dac6')
      const x = p[0] / U
      if (i % 2 || Geo.landing(x) < 1.9) continue
      const g = h(x, p[2] / U) - 0.1
      Q.put(
        'box',
        { o: [p[0], g, p[2]], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
        0,
        0,
        0,
        0.06,
        p[1] - 0.06 - g,
        0.16,
        '#a89c86',
      )
    }
    for (const [x, e] of [
      [a, -1],
      [b, 1],
    ]) {
      const p = railAt(I, x),
        n_ = railAt(I, x - e * 2),
        q_ = GX.norm([e * (p[0] - n_[0]), 0, e * (p[2] - n_[2])]),
        z_ = [-q_[2], 0, q_[0]]
      Q.put(
        'box',
        { o: [p[0] - e * 0.05 * q_[0], p[1], p[2] - e * 0.05 * q_[2]], x: q_, y: [0, 1, 0], z: z_ },
        0,
        0,
        0,
        0.05,
        0.09,
        0.3,
        '#c9503f',
      )
      Q.put(
        'box',
        { o: [p[0] - e * 0.05 * q_[0], p[1] + 0.04, p[2] - e * 0.05 * q_[2]], x: q_, y: [0, 1, 0], z: z_ },
        0,
        0,
        0,
        0.055,
        0.025,
        0.305,
        '#fbf6ec',
      )
    }
    // a station at each end and one by the hall
    for (const x of stops(I)) {
      const p = railAt(I, x),
        n_ = [railAt(I, x - 2), railAt(I, x + 2)],
        q_ = GX.norm([n_[1][0] - n_[0][0], 0, n_[1][2] - n_[0][2]]),
        F = { o: p, x: q_, y: [0, 1, 0], z: [-q_[2], 0, q_[0]] }
      for (const e of [-1]) {
        Q.put('box', F, 0, -0.02, e * 0.19, 0.95, 0.05, 0.09, '#c9bda8')
        for (const q of [-0.4, 0, 0.4]) Q.put('box', F, q, 0.02, e * 0.2, 0.014, 0.15, 0.014, '#efe6d3')
        Q.put('roof', F, 0, 0.165, e * 0.19, 0.13, 0.05, 1.0, STEEL[I.st], 1.571)
      }
      const g = Math.min(...[-1.9, 0, 1.9].flatMap((a) => [3.2, 4.1].map((b) => h(x + a, midY(x + a) + b)))) - 0.06,
        H = p[1] - 0.07 - g,
        G = { ...F, o: [p[0], g, p[2]] },
        t0 = Math.max(h(x, midY(x) + 4.2) - g, 0.05),
        hi = Math.min(0.11, H - t0 - 0.05)
      Q.put('box', G, 0, 0, 0.05, 0.8, H, 0.19, '#cdbfa6')
      Q.put('box', G, 0, H - 0.035, 0.05, 0.84, 0.035, 0.23, STEEL[I.st])
      for (const q of [-0.4, 0.4]) {
        const o = [p[0] + F.x[0] * q - F.z[0] * 0.19, 0, p[2] + F.x[2] * q - F.z[2] * 0.19],
          y = h(o[0] / U, o[2] / U) - 0.12
        Q.put('box', { ...F, o: [o[0], y, o[2]] }, 0, 0, 0, 0.05, p[1] - 0.02 - y, 0.05, '#a89c86')
      }
      if (hi > 0.05) Q.put('box', G, 0, t0, 0.147, 0.11, hi, 0.012, '#3a2c2a')
      for (const q of [-0.28, 0.28])
        for (const s of [-1, 1])
          if (hi > 0.05)
            Q.put('box', G, q, t0 + hi * 0.35, s > 0 ? 0.147 : -0.047, 0.17, hi * 0.6, 0.01, '#ffdc94', 0, { e: 0.95 })
      for (const q of [-0.4, 0.4]) Q.put('box', F, q, -0.07, -0.16, 0.05, 0.05, 0.12, '#a89c86')
    }
  }
  function trains(I, B, t) {
    if (!I.rail) return
    const [a, b] = I.rail,
      len = 6,
      car = 1.55,
      lo = a + 1,
      hi = b - 1 - 0,
      x_ = GX.norm([1, 0, -0.12]),
      y_ = [0, 1, 0],
      z_ = GX.norm([0.12, 0, 1])
    for (const e of [-1, 1]) {
      const span = hi - lo - len * car,
        T_ = span / 4.2 + 5,
        v = (t / T_ + (e > 0 ? 0.45 : 0)) % 2,
        w = v < 1 ? v : 2 - v,
        u = P_.smooth(0, 1, clamp(w * (1 + 5 / T_) - 2.5 / T_, 0, 1)),
        x0 = lo + u * span
      for (let i = 0; i < len; i++) {
        const x = x0 + (i + 0.5) * car,
          p = railAt(I, x),
          F = {
            o: [p[0], p[1] + 0.02, p[2] + e * 0.075],
            x: x_,
            y: y_,
            z: z_,
          },
          end = i === 0 || i === len - 1
        B.put(
          'box',
          F,
          0,
          0,
          0,
          car * U * 0.94,
          0.09,
          0.1,
          STEEL[I.st] === '#fbf6ec' || STEEL[I.st] === '#f1e6d2' ? '#3a6fb4' : '#f2ead9',
        )
        B.put('box', F, 0, 0.045, 0, car * U * 0.86, 0.03, 0.104, '#33424d')
        B.put('box', F, 0, 0.09, 0, car * U * 0.9, 0.012, 0.085, STEEL[I.st] === '#f1e6d2' ? '#d5503d' : '#c8452f')
        if (end) B.put('box', F, (i ? 1 : -1) * car * U * 0.46, 0.035, 0, 0.012, 0.035, 0.08, '#ffe9b0', 0, { e: 1.4 })
      }
    }
  }
  // the hospital stands where the little clinic stood: half its width and depth, for everybody who has to walk round it
  const ward = (I) => (grand(I) ? [3.4, 1.35] : [(0.95 * I.cz) / U, (0.5 * I.cz) / U])
  function hospital(I, Q, keep, sn, up) {
    const F = F0(I, CARE[0], CARE[1] - CR[1] * 0.62, 0, up),
      k = { keep },
      P = (kd, x, y, z, a, h, d, c, ry = 0, o) => Q.put(kd, F, x, y, z, a, h, d, c, ry, { ...k, ...o }),
      wt = sn ? '#f2f6fc' : '#f6f3ea',
      gr = sn ? '#e9f0f7' : '#5fae93',
      rows = (x, z, w, y, n, m) => {
        for (let j = 0; j < n; j++)
          for (let i = 0; i < m; i++)
            P(
              'box',
              x - w / 2 + ((i + 0.5) * w) / m,
              y + j * 0.1,
              z,
              (w / m) * 0.56,
              0.05,
              0.012,
              (i * 7) % 5 ? '#ffdc94' : '#5b6f7c',
              0,
              { e: 0.95 },
            )
      }
    P('box', 0, -0.2, 0, 1.34, 0.24, 0.5, '#a79c90')
    P('box', 0, 0.04, -0.06, 0.46, 0.74, 0.3, wt)
    P('box', 0, 0.78, -0.06, 0.5, 0.03, 0.34, gr)
    for (const x of [-0.44, 0.44]) {
      P('box', x, 0.04, 0, 0.4, 0.42, 0.38, wt)
      P('box', x, 0.46, 0, 0.43, 0.025, 0.41, gr)
      rows(x, 0.193, 0.36, 0.1, 4, 5)
    }
    for (const x of [-0.44, 0.44]) rows(x, -0.193, 0.36, 0.1, 4, 5)
    rows(0, -0.213, 0.42, 0.12, 6, 5)
    for (const e of [-1, 1])
      for (let j = 0; j < 4; j++)
        for (let i = 0; i < 4; i++)
          P(
            'box',
            e * 0.643,
            0.1 + j * 0.1,
            -0.135 + i * 0.09,
            0.012,
            0.05,
            0.05,
            ((i + j) * 7) % 5 ? '#ffdc94' : '#5b6f7c',
            0,
            { e: 0.95 },
          )
    rows(0, 0.093, 0.42, 0.22, 5, 5)
    P('box', 0, 0.04, 0.12, 0.3, 0.12, 0.1, '#cfe6ea', 0, { e: 0.5 })
    P('box', 0, 0.16, 0.14, 0.36, 0.02, 0.16, gr)
    P('cyl', 0, 0.81, -0.06, 0.3, 0.02, 0.3, '#6d7680')
    P('box', 0, 0.832, -0.06, 0.16, 0.006, 0.05, '#ffffff', 0, { e: 1.1 })
    P('box', 0, 0.832, -0.06, 0.05, 0.007, 0.16, '#ffffff', 0, { e: 1.1 })
    for (const x of [-0.44, 0.44]) {
      P('box', x, 0.487, 0, 0.17, 0.012, 0.055, '#e2607f', 0, { e: 1.1 })
      P('box', x, 0.487, 0, 0.055, 0.013, 0.17, '#e2607f', 0, { e: 1.1 })
    }
  }
  // a ship, long as a street. n: how many rows of boxes it carries
  function ship(B, F, l, hull, n) {
    const w = l * 0.17
    B.put('box', F, 0, -0.06, 0, w, 0.06 + l * 0.07, l * 0.8, hull)
    B.put('hip', { ...F, o: F.o }, 0, -0.06, 0, 0.001, 0.001, 0.001, hull)
    B.put('box', F, 0, -0.06, l * 0.4, w * 0.707, 0.06 + l * 0.07, w * 0.707, hull, 0.785)
    B.put('box', F, 0, l * 0.07, 0, w * 0.9, 0.01, l * 0.78, '#8d8076')
    B.put('box', F, 0, l * 0.07, -l * 0.33, w * 0.86, l * 0.12, l * 0.1, '#fbf6ec')
    B.put('box', F, 0, l * 0.15, -l * 0.275, w * 0.8, l * 0.022, 0.01, '#33424d')
    B.put('cyl', F, 0, l * 0.19, -l * 0.35, w * 0.26, l * 0.06, w * 0.26, '#d5503d')
    if (n)
      for (let i = 0; i < n; i++)
        for (let j = 0; j < 3; j++)
          for (let y = 0; y < 1 + ((i * 5 + j * 3) % 3); y++)
            B.put(
              'box',
              F,
              (j - 1) * w * 0.28,
              l * (0.075 + y * 0.032),
              l * (-0.2 + (i * 0.54) / n),
              w * 0.26,
              l * 0.03,
              (l * 0.5) / n,
              ['#d5503d', '#3f7f9c', '#e0a53a', '#5f9450', '#f1e6d2'][(i * 3 + j * 7 + y * 2) % 5],
            )
  }
  function harbour(I, Q) {
    const r = outR(I.st, PIER),
      a = PIER,
      d = [Math.cos(a), Math.sin(a)],
      n = [-d[1], d[0]],
      q = r + 12.6
    for (const e of [1]) {
      const x = d[0] * q + n[0] * 3.5 * e,
        y = d[1] * q + n[1] * 3.5 * e
      ship(Q, { o: [x * U, 0, y * U], x: [n[0], 0, n[1]], y: [0, 1, 0], z: [d[0], 0, d[1]] }, 2.1, '#2f4a5e', 0)
    }
  }
  const still = (I, Q) => {
    if (!grand(I)) {
      I.rail = null
      return
    }
    arches(I, Q)
    viaduct(I, Q)
    harbour(I, Q)
  }
  // how much further out a lane runs because of one thing in its way
  const bend = (st, n, a, k, gap, a0, far, w0, w1) => {
    const d = Math.abs(((((a - a0 + Math.PI) % TAU) + TAU) % TAU) - Math.PI),
      w = 1 - P_.smooth(w0, w0 + w1, d)
    return w > 0 ? Math.max(0, far + n * gap - outR(st, a0) * k) * w : 0
  }
  // Shipping lanes, one outside the other, that bend out round the pier and the care island. Everybody in a lane sails the same way, so nobody meets.
  const lane = (st, n, a, k, gap) => {
    const off = Math.sqrt(CARE[0] * CARE[0] + CARE[1] * CARE[1]), // where the care island lies, and how wide it is
      wide = Math.max(CR[0], CR[1])
    const r =
      outR(st, a) * k +
      bend(st, n, a, k, gap, PIER, outR(st, PIER) + 19.8, 0.13, 0.34) +
      bend(st, n, a, k, gap, Math.atan2(CARE[1], CARE[0]), off + wide + 5, Math.asin(wide / off) + 0.1, 0.5)
    return [Math.cos(a) * r, Math.sin(a) * r]
  }
  // small boats by the dozen, and three great ships far slower than they are
  // `aside` takes a spot at sea and gives the one a small boat may use, clear of the words on the water
  function sea(I, B, t, aside = (p) => p) {
    const c = I.city || 0,
      st = I.st,
      z = c ? clamp(I.p / 0.194, 0.4, 1) * 0.62 : clamp((I.landK || 1) * 1.05, 0.45, 1),
      N = c ? 7 : 3,
      all = Math.round(6 + 16 * c),
      gap = c ? 2.6 : 4.4
    for (let i = 0; i < all; i++) {
      const n = i % N,
        dir = n % 2 ? 1 : -1,
        m = Math.floor((all - 1 - n) / N) + 1,
        a =
          dir *
            (t * (c ? 0.011 + n * 0.0012 : 0.03 - n * 0.004) + ((Math.floor(i / N) + (c ? 0.13 * n : 0)) / m) * TAU) +
          (c ? dir * n * 2.4 : [-1, -2.2, -1.5][n]),
        k = c ? 1.2 + n * 0.075 : 1.36 + n * 0.14,
        [x, y] = aside(lane(st, n, a, k, gap)),
        [u, v] = aside(lane(st, n, a + dir * 0.02, k, gap)),
        l = Math.sqrt((u - x) ** 2 + (v - y) ** 2) || 1,
        dx = (u - x) / l,
        dy = (v - y) / l,
        F = sized({ o: [x * U, 0, y * U], x: [dy, 0, -dx], y: [0, 1, 0], z: [dx, 0, dy] }, z)
      B.put('box', F, 0, -0.05, 0, 0.22, 0.16, 0.62, '#7a5236')
      B.put('hip', F, 0, -0.05, 0.36, 0.21, 0.16, 0.24, '#7a5236')
      if (i % 3 !== 2) {
        if (!c) B.put('cyl', F, 0, 0.08, 0.02, 0.025, 0.9, 0.025, '#efe6d3')
        B.put(
          'roof',
          F,
          0,
          c ? 0.12 : 0.2,
          -0.12,
          0.02,
          c ? 0.8 : 0.7,
          0.46,
          ['#f4efe4', '#d5503d', '#3f7f9c', '#e0a53a'][i % 4],
          0,
          { rz: 0.16 },
        )
        B.put('roof', F, 0, c ? 0.14 : 0.22, 0.17, 0.02, c ? 0.52 : 0.46, 0.24, '#fff6e2', 0, { rz: 0.16 })
      } else B.put('box', F, 0, 0.1, -0.05, 0.16, 0.14, 0.2, '#f4efe4')
    }
    if (grand(I))
      for (let i = 0; i < 3; i++) {
        const dir = i % 2 ? -1 : 1,
          a = dir * t * 0.006 + i * 2.2 + 0.5,
          at_ = (a) => lane(st, 8 + i * 3, a, 1.92 + i * 0.17, gap),
          [x, y] = at_(a),
          [u, v] = at_(a + dir * 0.02),
          l = Math.hypot(u - x, v - y) || 1,
          dx = (u - x) / l,
          dy = (v - y) / l,
          F = { o: [x * U, 0, y * U], x: [dy, 0, -dx], y: [0, 1, 0], z: [dx, 0, dy] },
          big = 1.9 * (I.cam ? P_.smooth(66, 110, I.cam.px(F.o)[1]) : 1)
        if (big > 0.05) ship(B, F, big, ['#8e3b32', '#2f4a5e', '#3f5f4a'][i], 7)
      }
  }
  return {
    least,
    lift,
    warm,
    of,
    rest,
    away,
    level,
    settle,
    woods,
    lights,
    ahead,
    draw,
    streets,
    yards,
    inYard,
    sheds,
    still,
    sea,
    trains,
    ward,
    hospital,
    lane,
    grand,
    PARKS,
    gap,
    size,
    FH,
  }
}
