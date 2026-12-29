// The land: one island per place, its borders for any week, the crops, fences, shops and homes that stand on it.
// Nothing here is rebuilt when a border moves. The graphics card paints the ground from the shops' positions, and every plant looks up whose ground it is on and grows or shrinks.
import { City } from './city.js'
import { GX } from './gl.js'
import { Geo } from '../land/geo.js'
import { between, boarded as closedLately, castOf, edgeOf, freeSlot, landAt, landBanks, personSize, standNear, stepTo, windowAt } from '../land/growing.js'
import { MARKET_GLSL, createMarket } from './market.js'
import { Planet } from './planet.js'
import { Solid } from './solid.js'
import { T } from './towns.js'
import { alive, mixh, mood01, near, now, rnd, sells, staff, weak } from './kit.js'
import { clamp, easeOut, lerp, stepOf } from './core.js'

export let Land = null
export const bootLand = () => (Land = build())
const build = () => {
  const P_ = Planet,
    { add, mul, norm, mixv, rgb, gl } = GX,
    { TAU, RIVER, NORTH, GREEN, SLOPE, outR, midY, wig, area, mid, cut, inside } = Geo,
    U = 0.2,
    { smooth, fbm } = P_,
    CARE = [41.5, 50.5],
    CR = [18.5, 13.6],
    PIER = Math.PI * 0.72,
    WAS = 20,
    HALL = [-5, 9.2],
    ANNEX = [
      [-2.12, 0.5, 0.6, 0.54],
      [2.12, 0.72, 0.56, 0.24],
    ]
  // things that stand at one spot for good: everything else keeps clear of them
  const SHEDS = [2.565, 2.705, 2.845],
    marksOf = (st) =>
      [
        ...({
          halden: SHEDS.map((a) => [a, 1.02, 3.6]),
          quill: [[-2.35, 0.965, 3.8]],
          verity: [
            [2.62, 1.0, 3],
            [2.98, 1.0, 3],
          ],
          salt: [[-0.72, 1.16, 4]],
        }[st] || []),
        [PIER, 0.985, 2.2],
      ]
        .map(([a, k, r]) => ({ x: Math.cos(a) * outR(st, a) * k, y: Math.sin(a) * outR(st, a) * k, r }))
        .concat(st === 'brack' ? [-9, -5.5, 5.5, 9].map((d) => ({ x: 44, y: midY(44) + wig(st, 44) + d, r: 2.2 })) : [])
  // ---- the island itself, made once per place
  const lands = {}
  function land(st) {
    if (lands[st]) return lands[st]
    const S = Geo.FORM[st][0] * 7,
      steep = { halden: 3.3, verity: 4.6, quill: 4.2, brack: 4.7, salt: 3.9, home: 4.3 }[st],
      cliff = (a) =>
        smooth(-0.15, 0.45, Math.sin(a * 1 + steep) + 0.2 * Math.sin(a * 5 + S)) * (st === 'brack' ? 0.35 : 1),
      rise = { halden: 1.0, verity: 0.8, quill: 0.75, brack: 0.42, salt: 0.7, home: 0.7 }[st],
      peak = { halden: [-0.95, 1.9], quill: [-1.2, 0.8], home: [-1.3, 1.0] }[st]
    const h = (x, y) => {
      const r = Math.sqrt(x * x + y * y),
        a = Math.atan2(y, x),
        q_ = r / outR(st, a),
        c = cliff(a),
        n = fbm([x * 0.02 + 3, y * 0.02, S], 2.4, S, 3),
        off = y - midY(x),
        hill = off > 0 ? smooth(GREEN - 1, GREEN + 7, off) : smooth(4, 9, -off),
        inner = rise * lerp(0.62, 1, hill) + (n - 0.45) * 0.5 * (st === 'quill' ? 1.5 : 1) * hill
      let b =
        q_ < 0.9
          ? inner
          : q_ < 1.0
            ? lerp(inner, 0.16, smooth(0.9, 1.0, q_))
            : q_ < 1.1
              ? lerp(0.16, 0, (q_ - 1) / 0.1)
              : -(q_ - 1.1) * 2.6
      const k = q_ < 1.0 ? inner : lerp(inner, -0.2, smooth(1.0, 1.055, q_ + (n - 0.5) * 0.03))
      let H = lerp(b, q_ > 1.055 ? Math.min(-0.12, -(q_ - 0.98) * 2.6) : k, c)
      if (peak) {
        const da = Math.abs(((a - peak[0] + Math.PI * 3) % TAU) - Math.PI),
          rg = 1 - Math.abs(fbm([x * 0.03, y * 0.03, S + 5], 2.6, S) * 2 - 1)
        H += smooth(0.72, 0.2, da) * smooth(0.86, 1.0, q_) * smooth(1.13, 1.02, q_) * peak[1] * (0.5 + rg)
      }
      const rd = Math.abs(off - wig(st, x)) - RIVER * (1 + 0.5 * smooth(0.8, 1.1, q_) + 1.1 * smooth(0.94, 1.09, q_))
      {
        const b_ =
            rd < 0
              ? Math.max(-0.3, rd * 0.16 - 0.02)
              : rd < 1.72
                ? lerp(-0.02, Math.max(H, 0.1), smooth(0, 1.72, rd))
                : Math.max(H, 0.1) + (rd - 1.72) * 0.3,
          K = 0.75 * smooth(0.88, 1.02, q_),
          e = K > 0.01 ? Math.max(0, K - Math.abs(H - b_)) / K : 0
        H = Math.min(H, b_) - e * e * K * 0.25
      }
      if (st === 'brack' && q_ > 0.92) {
        const ch = Math.abs(fbm([x * 0.02, y * 0.02, S], 3.2, S + 3) - 0.5) * 5 - 0.24 * smooth(0.9, 1, q_),
          da = Math.abs(a - PIER),
          c_ = ch + 0.9 * smooth(0.2, 0.1, da)
        H = Math.min(H, lerp(H, c_ < 0 ? c_ - 0.06 : c_ + 0.04, smooth(0.92, 0.97, q_)))
      }
      return H
    }
    // how far a spot is from the middle of the care garden, 1 at its edge
    const garden = (x, y) => {
      const a = (x - CARE[0]) / CR[0],
        b = (y - CARE[1]) / CR[1]
      return Math.sqrt(a * a + b * b)
    }
    const care = (x, y) => {
      const d = garden(x, y) + (fbm([x * 0.05, y * 0.05, S], 2, S) - 0.5) * 0.1
      return d < 0.84 ? 0.3 : d < 1.12 ? lerp(0.3, -0.5, smooth(0.84, 1.12, d)) : -0.5 - (d - 1.12) * 3
    }
    // the care garden is an island of its own: the town's beach stops short of it
    const shore = (x, y) => {
        const dc = garden(x, y),
          H = h(x, y)
        return dc < 1.26 ? Math.min(H, lerp(H, -0.4, smooth(1.26, 1.06, dc))) : H
      },
      raw = (x, y) => Math.max(shore(x, y), care(x, y))
    // the little bridge to the care garden: from the garden's edge out over the water to the first dry ground
    const span = (() => {
      const a0 = Math.atan2(CARE[1] - 7, CARE[0] - 12),
        r0 = outR(st, a0) * 0.985,
        b = [CARE[0] - CR[0] * 0.62, CARE[1] - CR[1] * 0.5],
        dx = Math.cos(a0) * r0 - b[0],
        dy = Math.sin(a0) * r0 - b[1],
        l = Math.hypot(dx, dy),
        ux = dx / l,
        uy = dy / l
      let t = 4
      for (; t < 26; t += 0.25) {
        const x = b[0] + ux * t,
          y = b[1] + uy * t
        if (Math.hypot((x - CARE[0]) / CR[0], (y - CARE[1]) / CR[1]) > 1.16 && raw(x, y) > 0.1) break
      }
      t += 0.9
      const x = b[0] + ux * t,
        y = b[1] + uy * t
      return [x, y, -ux, -uy, t, Math.max(0.13, raw(x, y)), raw(b[0], b[1])]
    })()
    // flat shelves: under the windmill, under each boat shed and at the foot of that bridge
    const pads = marksOf(st)
      .filter((m, i) => (st === 'halden' && i < 3) || (st === 'quill' && !i))
      .map((m) => ({
        ...m,
        r: st === 'halden' ? 3.4 : 3.3,
        b: 2.6,
        h: st === 'halden' ? 0.19 : raw(m.x * 0.985, m.y * 0.985),
      }))
    pads.push({ x: span[0] - span[2] * 0.7, y: span[1] - span[3] * 0.7, r: 1.3, b: 3.2, h: span[5] })
    const full_ = (x, y) => {
      let H = raw(x, y)
      for (const p of pads) {
        const dx = x - p.x,
          dy = y - p.y,
          d = Math.sqrt(dx * dx + dy * dy)
        const b = p.b || 1.5
        if (d < p.r + b) H = lerp(H, p.h, smooth(p.r + b, p.r, d))
      }
      return H
    }
    // the grid bends with the river: four rows out from its middle lie exactly on the water's edge, so both banks and the roads on them are clean lines
    const N = 232,
      E = ((RIVER / 4) * N) / 2,
      W = N + 1,
      V = new Float32Array(W * W * 14),
      hs = new Float32Array(W * W),
      Y_ = new Float32Array(W * W),
      at = (i) => ((i / N) * 2 - 1) * E,
      bend = Float64Array.from({ length: W + 1 }, (_, i) => midY(at(i)) + wig(st, at(i))),
      A_ = 14,
      B_ = 62,
      yOf = (c, v) => v + c * clamp((B_ - Math.abs(v)) / (B_ - A_), 0, 1)
    for (let i = 0; i <= N; i++)
      for (let j = 0; j <= N; j++) {
        const k = i * W + j,
          y = (Y_[k] = yOf(bend[i], at(j)))
        hs[k] = full_(at(i), y)
      }
    const w_ = (2 * E) / N,
      // writes which way the ground faces at a grid point into V, from o on
      nrm = (i, j, o) => {
        const row = i * W,
          n = row + (j < N ? j + 1 : N),
          s = row + (j > 0 ? j - 1 : 0),
          e = (i < N ? i + 1 : N) * W + j,
          w = (i > 0 ? i - 1 : 0) * W + j,
          hy = (Math.max(0, hs[n]) - Math.max(0, hs[s])) / Math.max(0.01, Y_[n] - Y_[s]),
          hx = (Math.max(0, hs[e]) - Math.max(0, hs[w]) - hy * (Y_[e] - Y_[w])) / (2 * w_),
          x = -hx / U,
          z = -hy / U,
          l = Math.sqrt(x * x + 1 + z * z)
        V[o] = x / l
        V[o + 1] = 1 / l
        V[o + 2] = z / l
      }
    for (let i = 0; i <= N; i++)
      for (let j = 0; j <= N; j++) {
        const k = i * W + j
        let x = at(i),
          y = Y_[k],
          H = hs[k],
          // the grid point the ground faces like
          ni = i,
          nj = j
        const q_ = Math.sqrt(x * x + y * y) / outR(st, Math.atan2(y, x)),
          dc = garden(x, y)
        // the last wet corner of the grid slides onto the true water line, so the land ends in a shore and not in a row of teeth
        if (H < 0) {
          let bd = 9
          for (let a = -1; a <= 1; a++)
            for (let c = -1; c <= 1; c++) {
              if ((!a && !c) || i + a < 0 || i + a > N || j + c < 0 || j + c > N) continue
              const q = hs[(i + a) * W + j + c]
              if (q < 0.03) continue
              const d = ((a && c ? Math.SQRT2 : 1) * H) / (H - q)
              if (d < bd) {
                bd = d
                ni = i + a
                nj = j + c
              }
            }
          if (ni !== i || nj !== j) {
            const bx = at(ni),
              by = Y_[ni * W + nj]
            let lo = 0,
              hi = 1
            for (let n = 0; n < 6; n++) {
              const m = (lo + hi) / 2
              if (full_(lerp(x, bx, m), lerp(y, by, m)) < 0) lo = m
              else hi = m
            }
            x = lerp(x, bx, lo)
            y = lerp(y, by, lo)
            H = -0.004
          }
        }
        const o = k * 14
        V[o] = x * U
        V[o + 1] = Math.max(0, H)
        V[o + 2] = y * U
        nrm(ni, nj, o + 3)
        V[o + 6] = H
        V[o + 7] = Math.min(q_, 0.98 + Math.max(0, dc - 0.98))
        V[o + 8] = smooth(0.8, 0.7, dc) // the other five stay 0
      }
    // the same heights, read back smoothly between the grid points: people and houses stand on exactly what is drawn
    const perE = 1 / E,
      halfN = N / 2,
      last = N - 0.001,
      perAB = 1 / (B_ - A_)
    const height = (x, y) => {
      let u = (x * perE + 1) * halfN
      if (u < 0) u = 0
      else if (u > last) u = last
      const i = u | 0,
        a = u - i,
        c = bend[i] + (bend[i + 1] - bend[i]) * a,
        d = y - c
      // which row that is, on a grid that bends with the river
      let v = d
      if (d > A_ || d < -A_) {
        const m = c * perAB
        v = (y - m * B_) / (d > 0 ? 1 - m : 1 + m)
        if (v > B_ || v < -B_) v = y
      }
      v = (v * perE + 1) * halfN
      if (v < 0) v = 0
      else if (v > last) v = last
      const j = v | 0,
        b = v - j,
        k = i * W + j,
        p = hs[k],
        q_ = hs[k + 1],
        r = hs[k + W],
        s = hs[k + W + 1]
      return b < a ? p + (r - p) * a + (s - r) * b : p + (s - q_) * a + (q_ - p) * b
    }
    const ix = (s) => {
      const o = new Uint32Array((N / s) * (N / s) * 6)
      let q = 0
      for (let i = 0; i < N; i += s)
        for (let j = 0; j < N; j += s) {
          const a = i * (N + 1) + j,
            b = a + s * (N + 1)
          o[q++] = a
          o[q++] = a + s
          o[q++] = b + s
          o[q++] = a
          o[q++] = b + s
          o[q++] = b
        }
      return o
    }
    const L = (lands[st] = {
        st,
        K: P_.LOOK[st],
        height,
        cliff,
        V,
        idx: [ix(1), ix(2)],
        mesh: null,
        S,
        peak,
        trees: [],
        span,
        marks: marksOf(st),
      }),
      apart = P_.LOOK[st].kind === 'cypress' ? 1.6 : 2.8
    for (let i = 0; i < 2200 && L.trees.length < 110; i++) {
      const a = rnd(i * 3 + S) * TAU,
        q_ = 0.97 + rnd(i * 7 + S) * 0.042,
        r = outR(st, a) * q_,
        x = Math.cos(a) * r,
        y = Math.sin(a) * r,
        H = height(x, y),
        off = y - midY(x)
      if (
        H < (st === 'brack' ? 0.19 : 0.3) ||
        H > 2.1 ||
        Math.abs(off - wig(st, x)) < 6 ||
        garden(x, y) < 1.62 ||
        Math.abs(a > Math.PI ? 9 : a - PIER - 0.06) < 0.17 ||
        L.marks.some((m) => Math.hypot(x - m.x, y - m.y) < m.r + 1.6) ||
        L.trees.some((t) => Math.hypot(x - t.x, y - t.y) < apart * (0.5 + (t.s + 0.6 + rnd(i) * 0.5) * 0.3)) ||
        rnd(i * 11) > 0.35 + 0.6 * cliff(a)
      )
        continue
      L.trees.push({ x, y, s: 0.6 + rnd(i) * 0.5, c: Math.floor(rnd(i * 5) * 3), k: rnd(i * 13) })
    }
    return L
  }

  // ---- the painted ground
  const KIND = [
      'wheat',
      'beds',
      'vines',
      'orchard',
      'glass',
      'flowers',
      'meadow',
      'sheets',
      'cars',
      'crates',
      'garden',
      'paper',
      'timber',
    ],
    SOIL = {
      wheat: '#cbb262',
      beds: '#7a5f40',
      vines: '#a58c5c',
      orchard: '#83a455',
      glass: '#8b9f76',
      flowers: '#6f8f42',
      meadow: '#8fae5c',
      sheets: '#97b76c',
      cars: '#a79c8c',
      crates: '#bda47a',
      garden: '#84b064',
      paper: '#b7b0a4',
      timber: '#a88d68',
    }
  const CROP = (f) =>
    (f._c ||= (() => {
      const n = f.n
      if (f.b) return 'meadow'
      if (f.k === 'Food')
        return /Bakery/.test(n)
          ? 'wheat'
          : /Market/.test(n)
            ? 'beds'
            : /Deli/.test(n)
              ? 'vines'
              : /Pantry/.test(n)
                ? 'orchard'
                : /Grocers/.test(n)
                  ? 'flowers'
                  : 'glass'
      return /Laundry/.test(n)
        ? 'sheets'
        : /Garage/.test(n)
          ? 'cars'
          : /Repairs/.test(n)
            ? 'timber'
            : /Couriers/.test(n)
              ? 'crates'
              : /Salon/.test(n)
                ? 'garden'
                : /Print/.test(n)
                  ? 'paper'
                  : 'meadow'
    })())
  const degOf = (f) => ((f.id * 2.399) % 1.3) - 0.65,
    // most shops with land at once, and most that the plants can tell apart
    MAXS = 64,
    ROW = MAXS * 4,
    ALLS = 128
  const nearX = (L) => L.map((v) => `abs(p.x-(${v.toFixed(1)}))`).reduce((a, b) => `min(${a},${b})`)
  const PLAN = `#version 300 es
precision highp float;in vec2 vQ;layout(location=0)out vec4 oA;layout(location=1)out vec4 oB;uniform sampler2D uNz;

// one column for each shop: where it is, its colour, its yard, its gate, and the ground cleared round closed shops
uniform highp sampler2D uD;
#define uS(i) texelFetch(uD,ivec2(i,0),0)
#define uI(i) texelFetch(uD,ivec2(i,1),0)
#define uJ(i) texelFetch(uD,ivec2(i,2),0)
#define uG(i) texelFetch(uD,ivec2(i,3),0)
#define uR(i) texelFetch(uD,ivec2(i,4),0)
uniform vec4 uN,uV,uForm,uTn;uniform vec3 uRoad;uniform vec4 uCty,uPk1,uPk2;uniform vec2 uEnd;
${MARKET_GLSL}float nz(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return texture(uNz,(i+f+.5)/256.).r;}
float outR(float a){return ${Geo.R0}.*(1.+uForm.y*sin(a*2.+uForm.x)+uForm.z*sin(a*3.+uForm.x*2.3)+uForm.w*sin(a*5.+uForm.x*1.7));}
float band(float v,float w,float a){float f=abs(fract(v)-.5)*2.;return smoothstep(1.-w-a,1.-w+a,f);}
void main(){vec2 p=uV.xy+vQ*uV.z;float px=uV.z/512.,r=length(p),R=outR(atan(p.y,p.x)),dO=(.945-r/R)*R*.97,ln=p.y+${SLOPE}*p.x+1.5,dL;int i0,i1;if(ln<0.){dL=uEnd.x-ln;i0=0;i1=int(uN.x);}else{dL=min(ln-${GREEN.toFixed(1)},uEnd.y-ln);i0=int(uN.x);i1=int(uN.y);}
 float land=min(dO,dL);oA=vec4(0.);oB=vec4(0.);float g1=nz(p*.9),g2=nz(p*3.1+9.);
 if(land<-.35){ // the town strip along the river: streets, a square, and grass between
  if(dO>-.6&&dL<=-.35){float off=ln<0.?-1.:ln,c=0.;if(ln>0.){float f=abs(ln-uTn.x-uTn.y*clamp(floor((ln-uTn.x)/uTn.y+.5),0.,uTn.z));c=smoothstep(uTn.w+.18,uTn.w-.18,f);float cx=${nearX(Geo.LANES)},cb=${nearX(Geo.SPANS)};c=max(c,smoothstep(uTn.w*.8+.15,uTn.w*.8-.15,cx)*step(uTn.x-.5,ln)*step(ln,${(GREEN - 0.3).toFixed(1)}));c=max(c,smoothstep(1.7,1.4,cb)*step(3.4,ln)*step(ln,${(GREEN - 0.3).toFixed(1)}));vec2 h=vec2(p.x-(${HALL[0].toFixed(1)}),ln-${(HALL[1] + 1.4).toFixed(1)});c=max(c,smoothstep(1.03,.97,length(h/vec2(8.2,4.9))));}else{c=smoothstep(.95,.7,abs(ln+${(NORTH - 0.85).toFixed(2)}));}
   c*=smoothstep(-.6,.4,dO);vec3 k=uRoad*(.9+.14*g2)*(1.-.10*band(p.x*.9+floor(p.y*1.8)*.5,.09,.06))*(1.-.08*band(p.y*1.8,.10,.06));if(uCty.x>0.&&ln>0.){vec2 a1=(vec2(p.x,ln)-uPk1.xy)/uPk1.zw,a2=(vec2(p.x,ln)-uPk2.xy)/uPk2.zw;float pk=smoothstep(1.12,.96,length(a1)+.1*g1)+smoothstep(1.12,.96,length(a2)+.1*g1),pv=step(ln,${GREEN.toFixed(1)})*smoothstep(3.7,4.3,ln+g1*.3)*smoothstep(-.6,.4,dO)*(1.-clamp(pk,0.,1.))*min(1.,uCty.x*1.6);vec3 k2=mix(uRoad,vec3(.56,.55,.53),.45)*(.86+.12*g2)*(1.-.08*band(p.x*1.6,.08,.08))*(1.-.08*band(p.y*1.6,.08,.08));k=mix(k2,k,c);c=max(c,pv*.92);}c=max(c,marketPave(p,ln,g1)*smoothstep(-.6,.4,dO));oA=vec4(k*c,c);oB=vec4(0.,0.,1.,1.);}return;}
 float b=1e9;int o=-1;for(int i=i0;i<i1;i++){vec4 s=uS(i);vec2 d=p-s.xy;float v=dot(d,d)-s.z;if(v<b){b=v;o=i;}}if(o<0)return;vec4 own=uS(o);
 float K=.55,sm=exp(-land/K);for(int i=i0;i<i1;i++)if(i!=o){vec4 s=uS(i);vec2 d=p-s.xy;sm+=exp(-(dot(d,d)-s.z-b)/(2.*distance(s.xy,own.xy))/K);}float e=-K*log(sm);
 vec4 I=uI(o),J=uJ(o),G=uG(o);int kind=int(mod(own.w+.5,16.));vec2 q=vec2(p.x*G.x+p.y*G.y,-p.x*G.y+p.y*G.x);vec3 c=I.rgb*(.92+.16*g1);float a=clamp(px*1.2,.03,.6);
 if(kind==0){c=mix(c,c*.72,band(q.y/1.15,.36,a)*.75);c=mix(c,c*1.18,band(q.y/1.15+.5,.2,a)*.6);}else if(kind==1){c=mix(c,vec3(.42,.54,.26),band(q.y/2.1,.55,a)*.8);}else if(kind==2){c=mix(c,vec3(.38,.47,.23),band(q.y/1.8,.4,a)*.75);}else if(kind==3||kind==10||kind==6||kind==7){c*=1.+.09*(band(q.y/4.,.5,a)-.5);}else if(kind==4){c=mix(c,vec3(.45,.36,.25),band(q.y/3.4,.5,a)*.6);}else if(kind==5){c=mix(c,vec3(.27,.40,.18),band(q.y/1.7,.45,a)*.7);}else{c*=1.-.10*max(band(q.x/2.4,.07,a),band(q.y/2.4,.07,a));}
 // the shop's yard and the path from its door to the lane
 vec2 bd=abs(p-J.xy)-J.zw;float db=length(max(bd,0.))+min(max(bd.x,bd.y),0.),yard=smoothstep(1.7,1.2,db+g2*.3);vec2 pa=vec2(p.x-G.w,p.y-J.y);float path=smoothstep(.85,.65,abs(pa.x)+g2*.1)*step(0.,pa.y)*smoothstep(G.z+1.,G.z,pa.y);yard=max(yard,path);
 for(int i=0;i<int(uN.z);i++){vec4 r_=uR(i);vec2 z=(p-r_.xy)/r_.z;yard=max(yard,smoothstep(1.15,.9,length(z*vec2(1.,1.15))));}
 if(uCty.x>0.){vec2 l=(floor(q/uCty.y)+.5)*uCty.y,z=vec2(l.x*G.x-l.y*G.y,l.x*G.y+l.y*G.x),d0=z-own.xy;float v0=dot(d0,d0)-own.z,lw=z.y+${SLOPE}*z.x+1.5,Rz=outR(atan(z.y,z.x)),rr=length(uCty.zw),mb=min(ln<0.?uEnd.x-lw:min(lw-${GREEN.toFixed(1)},uEnd.y-lw),(.945-length(z)/Rz)*Rz*.97);for(int i=i0;i<i1;i++)if(i!=o){vec4 s=uS(i);vec2 d=z-s.xy;mb=min(mb,(dot(d,d)-s.z-v0)/(2.*distance(s.xy,own.xy)));}float v=smoothstep(rr+1.42,rr+1.54,mb);if((abs(z.x-J.x)<J.z+rr+.9&&abs(z.y-J.y)<J.w+rr+.9)||(abs(z.x-G.w)<rr+1.1&&z.y>J.y))v=0.;vec2 qd=abs(q-l)-uCty.zw*v;float d3=length(max(qd,0.))+min(max(qd.x,qd.y),0.);if(v>.02)yard=max(yard,smoothstep(.75,.35,d3+g2*.2-(kind==4?1.:kind==8?.45:kind>=7?.35:0.)));}
 c=mix(c,uRoad*(.94+.12*g2),yard*.92);
 float gap=smoothstep(.62,.5,e);c=mix(c,uRoad*(.94+.12*g2),gap);c=mix(c,vec3(1.,.95,.78),step(1.5,I.w)*smoothstep(1.35,1.1,e)*smoothstep(.55,.7,e));if(I.w<1.)c=mix(c*.55+vec3(.03,.06,.07),c,I.w);
 float al=smoothstep(-.35,.1,land);if(ln<0.){c=mix(uRoad*(.94+.12*g2),c,smoothstep(-.35,.1,dL));al=smoothstep(-.35,.1,dO);}oA=vec4(c*al,al);float big=kind==4?1.:0.;yard=max(yard,big*.1*max(smoothstep(3.5,3.,db),smoothstep(3.1,2.7,abs(pa.x))*step(0.,pa.y)*smoothstep(G.z+1.,G.z,pa.y)));oB=vec4((floor(own.w/16.+.01)+1.)/255.,clamp((e-big*1.2)/8.,0.,1.),yard,1.);}`
  const FRAG = `uniform vec3 uG1,uG2,uFo,uRo,uSa,uS1,uS2,uRd;uniform vec4 uWinB;uniform float uSnow,uFar,uA,uBusiness,uFine,uTown;uniform sampler2D uMap,uWin;uniform highp sampler2D uMeta;
void main(){
 float h=vA.x;
 vec3 c;
 if(h<0.){
   float al=1.,dist=distance(uEye,vP);
   if(uFar>.5){
     // The open sea mesh is always 1.6 deep, beyond the foam and snow.
     if(uFog.y>2.)al=1.-smoothstep(uFog.y-20.,uFog.y-2.,dist);
     if(al<.01)discard;
     float fall=smoothstep(9.,26.,length(vL.xz));
     c=mix(uS2,uS2*.62,fall);
     c+=smoothstep(.70,.79,vn(vL*vec3(2.4,1.,5.)*uFine+vec3(uT*.1,0,uT*.13)))*.06*(1.-fall*.6);
   }else{
     float d=-h;
     al=(1.-smoothstep(.36,.8,d))*(1.-smoothstep(11.9,13.2,max(abs(vL.x),abs(vL.z))));
     if(al<.01)discard;
     float n2=vn(vec3(vL.x,0.,vL.z)*3.7*uFine+7.);
     c=mix(uS1,uS2,smoothstep(.02,.62,d+n2*.07));
     float ph=d*22.*uFine-uT*.9+n2*5.;
     c+=vec3(.8,.92,.95)*smoothstep(.70,.98,sin(ph))*smoothstep(.36,.03,d)*.5;
     c=mix(c,vec3(.80,.90,.97),smoothstep(.45,.95,uSnow)*smoothstep(.26,.05,d+n2*.14)*.8);
   }
   c*=uAmbS+uSunC*.86;
   c=mix(c,uFogC,smoothstep(uFog.x,uFog.y,dist)*uFog.z);
   o=vec4(c,1.)*al*uA;
   return;
 }
 vec3 n=normalize(vN);
 float n1=vn(vec3(vL.x,0.,vL.z)*1.1*uFine+3.),n2=vn(vec3(vL.x,0.,vL.z)*3.7*uFine+7.);
 float n4=vn(vec3(vL.x,0.,vL.z)*21.);c=mix(uG1,uG2,smoothstep(.3,.72,n1*.6+n2*.4));c*=.93+.14*n4;float sl=1.-n.y;vec2 w=(vL.xz-uWinB.xy)/uWinB.z;vec4 m=uWinB.z>0.&&max(abs(w.x),abs(w.y))<.985?texture(uWin,w*.5+.5):texture(uMap,vL.xz/24.+.5);float on=m.a*(1.-uTown*step(texture(uMeta,vL.xz/24.+.5).r*255.,.5)*smoothstep(.24,.42,sl));c=c*(1.-on)+m.rgb*(on/max(m.a,.001))*(.94+.1*n4);c=mix(c,vec3(.55,.70,.38)*(.94+.1*n4),vA.z);
 float be=1.-smoothstep(.13,.27,h+n2*.05);c=mix(c,uSa*(.95+.08*n4),be*(1.-on)*(1.-vA.z));c=mix(c,uSa*.76,(1.-smoothstep(.0,.05,h))*(1.-vA.z)*.6);float rk=smoothstep(.14,.32,sl+n2*.04)*(1.-on);if(rk>.0){float ly=vn(vL*vec3(1.6,9.,1.6)+n1*3.),bl=vn(vL*vec3(2.1,3.2,2.1)+11.),b2=vn(vL*vec3(5.2,7.5,5.2)+5.);c=mix(c,uRo*(.66+.12*ly+.30*bl+.18*b2)*(.94+.12*n4),rk);}
 if(uSnow>.02){float s0=mix(1.6,.12,pow(uSnow,.62)),sn=smoothstep(s0-.04,s0+.2,min(h,2.)*.22+n1*.38+n2*.3+n4*.12-sl*.5);c=mix(c,mix(vec3(.80,.87,.96),vec3(.96,.975,1.),smoothstep(-.2,.6,dot(n,uSun))),sn*mix(.93,.42,on));}
 vec3 z=lit(c,n,vP,1.,uBusiness*on*step(.5,texture(uMeta,vL.xz/24.+.5).r*255.));o=vec4(z,1.)*uA;}`
  const ground = {},
    wake = (st) => {
      const L = land(st)
      ground.g ||= new GX.Ground(FRAG)
      ground.sea ||= ground.g.mesh(
        new Float32Array(
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].flatMap(([x, z]) => [x * 220, -0.004, z * 220, 0, 1, 0, -1.6, 2, 0, 9, 0, 0, 0, 0]),
        ),
        [new Uint32Array([0, 2, 1, 0, 3, 2])],
      )
      L.mesh ||= ground.g.mesh(L.V, L.idx)
      return L
    }

  // ---- plants: drawn once, then each one asks the map underneath whether it should be there
  const META = `uniform highp sampler2D uMeta;uniform vec4 uF[${ALLS}];uniform float uSnow,uGrow;uniform vec4 uHold;`,
    GROW = `int who=int(iR.w+.5);vec4 mt=texelFetch(uMeta,ivec2(clamp((iR.xz/24.+.5)*1024.,0.,1023.)),0);float mine=step(abs(mt.r*255.-1.-iR.w),.5),bg=uF[who].z,s=mine*smoothstep(mix(.10,.21,bg),mix(.30,.31,bg),mt.g)*(1.-smoothstep(mix(.15,.0,bg),mix(.5,.08,bg),mt.b))*uGrow;s=s*(1.+.35*s*(1.-s)*2.)*mix(1.-.65*uHold.w,1.,smoothstep(uHold.z*.55,uHold.z,distance(iR.xz,uHold.xy)));`
  let Pl, PlD
  const plants = () => {
    if (Pl) return
    const v = GX.VSobj
    Pl = GX.program(
      v
        .replace('uniform mat4 uVP', 'layout(location=7)in vec4 iR;' + META + 'uniform mat4 uVP')
        .replace(
          'void main(){vec3 p=aP;',
          `void main(){${GROW}if(s<.01){gl_Position=vec4(2.,2.,2.,1.);return;}vec3 p=aP;`,
        )
        .replace('vec3 c0=vec3(i0.x', 'w=iR.xyz+(w-iR.xyz)*s;vec3 c0=vec3(i0.x')
        .replace(
          'vC=iC.rgb;',
          'vec4 fi=uF[who];float rn=fract(iR.x*17.3+iR.z*31.7);vC=iC.rgb;if(iE.w<1.){float gd=step(iE.w,.55);vC=mix(vC,vec3(.95,.72,.20)*(.86+.28*rn),fi.x*mix(.35,.92,gd));vC=mix(vC,vec3(.60,.58,.42),fi.w*.5);vC=mix(vC,vec3(.93,.96,1.),step(rn,uSnow*.75)*smoothstep(.3,.6,uSnow)*smoothstep(.55,.9,aP.y)*.75);}',
        )
        .replace('vE=vec4(iC.w,iE.x,iE.y,iE.w)', 'vE=vec4(iC.w,fi.y,1.,1.)'),
      GX.FSobj,
    )
    PlD = GX.program(
      `#version 300 es
precision highp float;layout(location=0)in vec3 aP;layout(location=2)in vec4 i0;layout(location=3)in vec4 i1;layout(location=4)in vec4 i2;layout(location=7)in vec4 iR;${META}uniform mat4 uVP;void main(){${GROW}if(s<.01){gl_Position=vec4(2.,2.,2.,1.);return;}vec3 w=vec3(dot(i0.xyz,aP)+i0.w,dot(i1.xyz,aP)+i1.w,dot(i2.xyz,aP)+i2.w);w=iR.xyz+(w-iR.xyz)*s;gl_Position=uVP*vec4(w,1.);}`,
      `#version 300 es
precision highp float;void main(){}`,
    )
  }
  // have the plants' programs built ahead of the first picture, true when they are
  const ahead = () => {
    plants()
    return Pl.done() && PlD.done()
  }
  const FINE = { box: 'corn', ico: 'ball' }
  const drawPlants = (I, U, shadow) => {
      if (!I.field?.done) return
      plants()
      const p = shadow ? PlD : Pl
      gl.useProgram(p.p)
      if (shadow) {
        gl.activeTexture(gl.TEXTURE5)
        gl.bindTexture(gl.TEXTURE_2D, I.plan.b)
      }
      p.set({
        ...U,
        uMeta: 5,
        uSnow: P_.snowOf(I.mood),
        uGrow: I.grown ?? 1,
        uM: ID,
        uCut: [0, 0, 0, 0],
        uHold: I.hold || [999, 999, 1, 0],
      })
      if (p.u['uF[0]']) gl.uniform4fv(p.u['uF[0]'][0], I.facts)
      if (I.older) {
        I.older.tuft.draw(I.thin, I.fine ? { box: 'corn' } : null)
        I.older.bag.draw(I.thin, I.fine ? { ico: 'ball' } : { orb: 'ico', cyl: 'box' })
        p.set({ uGrow: clamp((now - I.mixed) / 0.6, 0, 1) })
      }
      I.field.tuft.draw(I.thin, I.fine ? { box: 'corn' } : null)
      p.set({ uHold: [999, 999, 1, 0] })
      I.field.bag.draw(I.thin, I.fine ? { ico: 'ball' } : { orb: 'ico', cyl: 'box' })
    },
    ID = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  const GAPS = {
    wheat: [1.45, 0.98],
    beds: [1.5, 2.1],
    vines: [1.55, 1.8],
    orchard: [3.7, 3.7],
    flowers: [1.5, 1.7],
    glass: [6.2, 4.6],
    meadow: [5.4, 5.4],
    sheets: [4.4, 3.6],
    cars: [4.2, 4.6],
    crates: [4.5, 4.3],
    garden: [3.3, 3.3],
    paper: [3.2, 2.8],
    timber: [4.2, 3.2],
  }
  // half the width and depth of the solid things that stand in a yard, and the nearest spot beside one: nobody works inside a crate
  const SOLID = {
    glass: [0.47, 0.27],
    sheets: [0.4, 0.05],
    cars: [0.17, 0.3],
    crates: [0.36, 0.22],
    paper: [0.24, 0.19],
    timber: [0.33, 0.2],
  }
  const beside = (I, s, x, y) => {
    const kind = CROP(s.f),
      h = SOLID[kind]
    if (!h) return [x, y]
    const z = I.zc,
      [gx, gy] = GAPS[kind].map((v) => v * z),
      d = degOf(s.f),
      C = Math.cos(d),
      S = Math.sin(d)
    let X = x * C + y * S,
      Y = y * C - x * S
    const u = X - Math.round(X / gx) * gx,
      v = Y - Math.round(Y / gy) * gy,
      b = (I.p / U) * 0.24,
      a = (h[0] * z) / U + b - Math.abs(u),
      e = (h[1] * z) / U + b - Math.abs(v)
    if (a <= 0 || e <= 0) return [x, y]
    if (e <= a) Y += v < 0 ? -e : e
    else X += u < 0 ? -a : a
    return [X * C - Y * S, X * S + Y * C]
  }
  const solidAt = (I, s, x, y) => {
    const kind = CROP(s.f),
      h = SOLID[kind]
    if (!h || kind === 'sheets') return false
    const z = I.zc,
      [gx, gy] = GAPS[kind],
      d = degOf(s.f),
      C = Math.cos(d),
      S = Math.sin(d),
      X = x * C + y * S,
      Y = y * C - x * S
    return (
      Math.abs(X - Math.round(X / gx / z) * gx * z) < (h[0] * z) / U &&
      Math.abs(Y - Math.round(Y / gy / z) * gy * z) < (h[1] * z) / U
    )
  }
  // Every place where a plant could stand. A recorded town is sown once, for all its weeks. A live one is sown for the readings round the
  // week on screen, and again whenever that moves on. The new field is planted out of sight and takes over when it is whole.
  function* sowing(I) {
    const live = !T(I.id).recorded,
      z = I.zc,
      yard = [],
      bags = (live && I.fallow) || { tuft: new GX.Bag(null, 1), bag: new GX.Bag(null, 1) },
      [lo, hi] = live ? windowAt(readingAt(I, I.lt), T(I.id).k) : [0, 0],
      who = new Set(),
      B = { tuft: bags.tuft.clear(), bag: bags.bag.clear(), done: false, lo, hi, who }
    let list = []
    I.fallow = null
    I.sown = B
    if (live) yield* reaped(I, B, list)
    else yield* recorded(I, list)
    if (live) {
      // the same order every time, so a view that draws only the first half keeps drawing the same plants
      const heaps = Array.from({ length: 64 }, () => [])
      for (const a of list) heaps[Math.floor(rnd(a[2] * 7.7 + a[3] * 3.3) * 64)].push(a)
      list = heaps.flat()
    } else
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(rnd(i * 1.7) * (i + 1))
        ;[list[i], list[j]] = [list[j], list[i]]
      }
    let c = 0
    for (const a of list) {
      plant(I, B, yard, ...a)
      if (++c % (live ? 150 : 700) === 0) yield
    }
    B.tuft.send()
    B.bag.send()
    B.n = list.length
    B.z = z
    B.done = true
    const was = I.field
    I.field = B
    I.yardL = yard
    I.sown = null
    if (!live || !was) return
    // after a leap to other weeks both stand for a moment, the new one growing
    if (was.z === z && (lo > was.hi || hi < was.lo) && I.grown >= 1) {
      I.older = was
      I.mixed = now
    } else I.fallow = was
  }
  const spots = function* (I, s, list, own, R = [-62, 62, -62, 62]) {
    const f = s.f,
      kind = CROP(f),
      [gx, gy] = GAPS[kind].map((v) => v * I.zc),
      deg = degOf(f),
      C = Math.cos(deg),
      S = Math.sin(deg),
      H = I.bank[f.k]
    let n = 0
    for (let j = Math.floor(R[2] / gy); j * gy < R[3]; j++) {
      for (let i = Math.floor(R[0] / gx); i * gx < R[1]; i++) {
        const X = (i + (/orchard|garden|meadow/.test(kind) ? (j & 1) * 0.5 : 0)) * gx,
          Y = j * gy,
          x = X * C - Y * S,
          y = X * S + Y * C
        /* footpaths through the vines */
        if ((kind === 'vines' && ((i % 6) + 6) % 6 === ((j >> 1) & 1) * 3) || !inside(H, x, y) || !own(x, y)) continue
        list.push([s, kind, x, y, -deg, i, j])
      }
      if (++n % 24 === 0) yield
    }
    yield
  }
  function* recorded(I, list) {
    const ks = [4, 6, 8, 11, 14, 18, 23, 28, 33, 38, 43, 48, 53, 58, 63]
    for (const s of I.shops) {
      const same = I.shops.filter((o) => o.f.k === s.f.k)
      yield* spots(I, s, list, (x, y) => {
        for (const k of ks) {
          let b = 1e9,
            w = null
          for (const o of same) {
            const v = (x - o.x) ** 2 + (y - o.y) ** 2 - o.w[k]
            if (v < b) {
              b = v
              w = o
            }
          }
          if (w === s) return true
        }
        return false
      })
    }
  }
  function* reaped(I, B, list) {
    const L = I.all.filter((s) => {
      for (let k = B.lo; k <= B.hi; k++) if (s.share[k] > 0) return true
      return false
    })
    for (const s of L) B.who.add(s)
    for (const s of L) berth(I, s)
    for (const s of L) {
      const PS = [],
        deg = degOf(s.f),
        C = Math.cos(deg),
        S = Math.sin(deg),
        R = [1e9, -1e9, 1e9, -1e9]
      for (let k = B.lo; k <= B.hi; k++) {
        if (!(s.share[k] > 0)) continue
        const on = L.filter((o) => o.f.k === s.f.k && o.share[k] > 0),
          P = Geo.cell(
            I.bank[s.f.k],
            on.map((o) => [o.x, o.y, o.w[k]]),
            on.indexOf(s),
          )
        if (P.length < 3) continue
        PS.push(P)
        for (const [x, y] of P) {
          const X = x * C + y * S,
            Y = y * C - x * S
          R[0] = Math.min(R[0], X)
          R[1] = Math.max(R[1], X)
          R[2] = Math.min(R[2], Y)
          R[3] = Math.max(R[3], Y)
        }
      }
      if (PS.length) yield* spots(I, s, list, (x, y) => PS.some((P) => inside(P, x, y)), R)
    }
  }
  function plant(I, B, yard, s, kind, x, y, yaw, i, j) {
    const f = s.f,
      z = I.zc,
      F = F0(I, x, y, yaw),
      r = rnd(i * 7.3 + j * 3.1 + f.id),
      T = (kd, px, py, pz, a, b_, c, col, ry = 0, o) =>
        B.tuft.put(kd, F, px * z, py * z, pz * z, a * z, b_ * z, c * z, col, ry, { a: 0.5, ...o }),
      P = (kd, px, py, pz, a, b_, c, col, ry = 0, o) =>
        B.bag.put(kd, F, px * z, py * z, pz * z, a * z, b_ * z, c * z, col, ry, { a: 0.9, ...o }),
      W = { a: 1 }
    F.who = s.slot
    Solid.thing(yard, s, kind, x, y, yaw, r, z)
    if (kind === 'wheat')
      T('box', 0, -0.02, 0, 0.3, 0.24 + r * 0.08, 0.13, r < 0.5 ? '#dcb652' : '#cfa746', r < 0.5 ? 0 : 3.14, {
        sway: 1.2,
      })
    else if (kind === 'beds') P('ico', 0, 0.05, 0, 0.24, 0.2, 0.24, ['#6fa04a', '#8fb84e', '#4f8a4a', '#b8543f'][j & 3])
    else if (kind === 'vines') {
      P('box', 0, 0.1, 0, 0.3, 0.19, 0.12, '#5f8f42')
      P('box', 0, 0, 0, 0.025, 0.32, 0.025, '#7a5b42', 0, W)
      if (r < 0.35) P('ico', 0.05, 0.14, 0.07, 0.09, 0.11, 0.07, '#6d3f6f')
    } else if (kind === 'orchard') {
      P('cyl', 0, 0, 0, 0.07, 0.28, 0.07, '#6a4d38', 0, W)
      P('orb', 0, 0.44, 0, 0.54, 0.5, 0.54, ['#5f9446', '#6fa34e', '#548a48'][Math.floor(r * 3)], r * 6, { sway: 0.5 })
      for (const q of [0, 2.1, 4.2])
        P(
          'ico',
          Math.sin(q + r) * 0.22,
          0.42,
          Math.cos(q + r) * 0.22,
          0.08,
          0.08,
          0.08,
          f.id % 2 ? '#e2603f' : '#f4b04a',
          0,
          W,
        )
    } else if (kind === 'flowers') {
      P('box', 0, 0, 0, 0.025, 0.24, 0.025, '#5f8a42', 0, W)
      P('ico', 0, 0.26, 0.02, 0.16, 0.15, 0.09, ['#e98a5a', '#f2c14a', '#f7ecd8'][((j % 3) + 3) % 3], 0, { sway: 0.6 })
    } else if (kind === 'glass') {
      P('box', 0, 0, 0, 0.92, 0.05, 0.46, '#e8e2d2', 0, W)
      P('box', 0, 0.05, 0, 0.9, 0.16, 0.44, '#cfeae3', 0, { e: 1.02 })
      P('roof', 0, 0.21, 0, 0.48, 0.17, 0.92, '#dff3ee', 1.571, { e: 1.02 })
      for (const q of [-0.3, 0, 0.3]) P('box', q, 0.05, 0, 0.025, 0.17, 0.455, '#fbfaf4', 0, W)
      P('box', 0, 0.37, 0, 0.92, 0.02, 0.03, '#fbfaf4', 0, W)
    } else if (kind === 'meadow') {
      if (r < 0.55) {
        P('ball', 0, 0.14, 0, 0.25, 0.2, 0.34, '#fbf6ea', r * 9, W)
        P('box', Math.sin(r * 9) * 0.19, 0.13, Math.cos(r * 9) * 0.19, 0.09, 0.11, 0.11, '#3a3338', r * 9, W)
      }
    } else if (kind === 'sheets') {
      for (const q of [-0.36, 0.36]) P('box', q, 0, 0, 0.03, 0.5, 0.03, '#8d6343', 0, W)
      for (const q of [-0.18, 0.18])
        P('box', q, 0.14, 0, 0.3, 0.33, 0.014, ['#ffffff', '#f7efe0', '#dbe8f4', '#f6dbe0'][Math.floor(r * 4)], 0, {
          sway: 1.4,
          a: 1,
        })
    } else if (kind === 'cars') {
      if (r < 0.78) {
        const c = ['#d9553f', '#3f7fa8', '#e6c04a', '#f1ece0', '#6f8f5a'][Math.floor(r * 6.3) % 5]
        P('box', 0, 0.06, 0, 0.27, 0.13, 0.56, c, 0, W)
        P('box', 0, 0.18, 0, 0.235, 0.12, 0.3, '#2f3d4a', 0, W)
        P('box', 0, 0.29, 0, 0.22, 0.025, 0.27, c, 0, W)
        for (const [a, b_] of [
          [-0.13, 0.17],
          [0.13, 0.17],
          [-0.13, -0.17],
          [0.13, -0.17],
        ])
          P('box', a, 0, b_, 0.05, 0.12, 0.12, '#1f1c22', 0, W)
      } else for (let q = 0; q < 3; q++) P('cyl', 0, q * 0.085, 0, 0.25, 0.08, 0.25, '#33313a', 0, W)
    } else if (kind === 'crates') {
      P('box', 0, 0, 0, 0.3, 0.24, 0.3, '#b98a56', r, W)
      if (r > 0.35) P('box', 0.02, 0.24, 0, 0.26, 0.22, 0.26, '#cda06a', r * 3, W)
      if (r > 0.7) P('box', 0.3, 0, 0.06, 0.22, 0.2, 0.22, '#a9774a', r * 2, W)
    } else if (kind === 'garden') {
      if (r < 0.3) {
        const b = P_.brand(I.id, f)
        P('box', 0, 0, 0, 0.035, 0.5, 0.035, '#fff6e2', 0, W)
        P('cone', 0, 0.44, 0, 0.62, 0.17, 0.62, b.awn, 0, W)
      } else {
        P('ico', 0, 0.08, 0, 0.34, 0.24, 0.34, '#5f9450')
        for (const q of [0, 2.1, 4.2])
          P(
            'ico',
            Math.sin(q) * 0.13,
            0.2,
            Math.cos(q) * 0.13,
            0.1,
            0.1,
            0.1,
            ['#ff8fae', '#fff0dc', '#ffd45e', '#c98be0'][Math.floor(r * 40) % 4],
            0,
            W,
          )
      }
    } else if (kind === 'timber') {
      for (let q = 0; q < 3 + Math.floor(r * 3); q++)
        P(
          'box',
          (q % 2) * 0.06 - 0.03,
          (q >> 1) * 0.07,
          ((q % 2) - 0.5) * 0.12,
          0.62,
          0.06,
          0.1,
          ['#b98a56', '#cda06a', '#a9774a'][q % 3],
          (r - 0.5) * 0.3,
          W,
        )
      if (r > 0.7) {
        P('box', -0.1, 0, 0.3, 0.05, 0.26, 0.05, '#8d6343', 0, W)
        P('box', 0.2, 0, 0.3, 0.05, 0.26, 0.05, '#8d6343', 0, W)
        P('box', 0.05, 0.26, 0.3, 0.44, 0.03, 0.16, '#a9794f', 0, W)
      }
    } else {
      const b = P_.brand(I.id, f).awn
      P('box', 0, 0, 0, 0.44, 0.04, 0.34, '#a9774a', 0, W)
      for (const q of [-1, 1]) {
        const t = 0.08 + (q > 0 ? r : 1 - r) * 0.16
        P('box', q * 0.105, 0.04, 0, 0.19, t, 0.28, '#f7f3ea', 0, W)
        P('box', q * 0.105, 0.04 + t, 0, 0.19, 0.012, 0.28, '#e6dfd0', 0, W)
        P('box', q * 0.105, 0.04, 0, 0.05, t + 0.016, 0.29, b, 0, W)
      }
    }
  }
  const F0 = (I, x, y, yaw = 0, lift = 0) => {
      const c = Math.cos(yaw),
        s = Math.sin(yaw)
      return {
        o: [x * U, Math.max(0, lands[I.st].height(x, y)) + lift, y * U],
        x: [c, 0, -s],
        y: [0, 1, 0],
        z: [s, 0, c],
      }
    },
    sized = (F, k) => ({ o: F.o, x: mul(F.x, k), y: mul(F.y, k), z: mul(F.z, k) })

  // A shop that opens or closes between two readings starts from, or shrinks to, exactly nothing, so its land never appears or vanishes in one go.
  const fades = (bank, shops) => {
    for (const kind of ['Food', 'Services']) {
      const L = shops.filter((s) => s.f.k === kind),
        H = bank[kind],
        full = area(H)
      for (const s of L) {
        s.w = [...s.w]
        const todo = []
        for (let k = 0; k < s.share.length - 1; k++)
          if (s.share[k] > 0 !== s.share[k + 1] > 0) todo.push(s.share[k] > 0 ? [k + 1, k] : [k, k + 1])
        for (const [j, from] of todo) {
          const O = L.filter((o) => o !== s && o.share[j] > 0).map((o) => [o.x, o.y, o.w[j]]),
            size = (w) => {
              const P = Geo.cell(H, [...O, [s.x, s.y, w]], O.length)
              return P.length < 3 ? 0 : area(P) / full
            }
          let hi = s.w[from],
            lo = hi - 50
          while (size(hi) < 1e-5 && hi < 1e5) hi = hi + Math.max(20, Math.abs(hi) * 0.5)
          while (size(lo) > 1e-5 && lo > -1e5) lo -= Math.max(50, Math.abs(lo))
          for (let i = 0; i < 26; i++) {
            const m = (lo + hi) / 2
            if (size(m) > 1e-5) hi = m
            else lo = m
          }
          s.w[j] = lo
        }
      }
    }
  }
  // ---- one island
  const shopOf = (f, site, slot, own) => ({
    f,
    slot,
    x: site.x,
    y: site.y,
    w: site.w,
    ax: site.ax,
    ay: site.ay,
    share: site.a,
    own, // its share of sales at each reading
    P: [],
    area: 0,
    A: 0,
    bays: new Map(),
    up: 0,
    shut: 0,
    target: 0,
    open: 0,
  })
  const make = (id) => {
    const tn = T(id),
      st = tn.recorded ? P_.styleOf(id) : tn.form || P_.styleOf(id),
      bank = tn.recorded ? Geo.banks(st) : landBanks(st, tn.n),
      I = {
        ends: [-NORTH, 1e3], // where the shops' land stops on the side of each market
        room: { ...bank }, // what they have when the markets need nothing extra
        id,
        of: tn,
        st,
        bank,
        all: [], // everyone who ever had land here
        shops: [], // the ones that matter for the week on screen, food first
        by: {},
        berths: [],
        mood: mood01(id, Math.min(60, tn.live)),
        lt: null,
        facts: new Float32Array(ALLS * 4),
      }
    if (!tn.recorded) {
      sync(I)
      return I
    }
    const F = tn.firms.filter(sells).filter((f) => tn.sites[f.id]),
      Fo = F.filter((f) => f.k === 'Food'),
      Se = F.filter((f) => f.k !== 'Food')
    I.all = I.shops = [...Fo, ...Se].map((f, slot) => shopOf(f, tn.sites[f.id], slot, f.sh))
    for (const s of I.shops) {
      s.f._id = id
      I.by[s.f.id] = s
    }
    fades(bank, I.shops)
    return I
  }
  // A live town got a new reading: take in the shops that were given land for the first time.
  function sync(I) {
    const tn = I.of
    if (tn.recorded || I.sawK === tn.k) return
    I.sawK = tn.k
    let more = false
    for (const f of tn.firms) {
      if (I.by[f.id] || !sells(f) || !tn.sites[f.id]) continue
      f._id = I.id
      I.all.push((I.by[f.id] = shopOf(f, tn.sites[f.id], -1, [])))
      more = true
    }
    if (more) I.all.sort((a, b) => (a.f.k !== 'Food') - (b.f.k !== 'Food'))
    // The town evens out a share once the reading after it is in. A building goes by the first figure, or it would twitch.
    for (const s of I.all) while (s.own.length <= tn.k) s.own.push(s.f.sh[s.own.length] || 0)
    I.cast = null
  }
  const readingAt = (I, t) => between(t, T(I.id).k).f
  // Plants know their shop by a number. It stays with a shop for as long as anything of it can be on screen.
  function berth(I, s) {
    if (I.berths[s.slot] === s) return
    const used = (o) => I.shops.includes(o) || I.field?.who.has(o) || I.sown?.who.has(o) || I.older?.who.has(o)
    s.slot = freeSlot(I.berths, ALLS, used)
    I.berths[s.slot] = s
  }
  function pick(I, k, k1) {
    if (T(I.id).recorded || I.cast === k) return
    I.cast = k
    const was = I.shops
    I.shops = castOf(I.all, k, k1)
    for (const s of was)
      if (!I.shops.includes(s)) {
        s.P = []
        s.area = s.A = s.shut = s.target = 0
        s.live = false
        s.deps = s.W = null
        s.silos = []
        s.bays.clear()
      }
    for (const s of I.shops) berth(I, s)
  }
  // The markets of a live town: a stall for everyone who is open and has no land. If one ever needs more ground than was
  // kept free for it, the shops give way.
  function open(I, f) {
    const tn = I.of
    if (I.fairHs !== I.hs) {
      const G = lands[I.st]
      I.fairHs = I.hs
      I.fairK = -1
      I.fair = ['Food', 'Services'].map((bank) =>
        createMarket({
          bank,
          style: I.st,
          house: I.hs / U,
          height: G.height,
          marks: [...G.marks, { x: G.span[0], y: G.span[1], r: 3 }],
        }),
      )
    }
    if (I.fairK !== tn.k) {
      I.fairK = tn.k
      for (const m of I.fair) m.place(tn.k, tn.firms, tn.sites)
    }
    I.f = f
    I.stallOf ||= (id) => doorsOf(I).get(id)
    for (const m of I.fair) I.bank[m.bank] = m.trim(I.room[m.bank], f)
    I.ends = [edgeOf(I.bank.Food), I.room.Services === I.bank.Services && tn.n < 2000 ? 1e3 : edgeOf(I.bank.Services)]
  }
  // where to buy and to work at each stall, worked out again only when the stalls have changed
  const doorsOf = (I) => {
    const key = I.fairHs + I.fair.map((m) => m.key(I.f)).join()
    if (I.doorKey !== key) {
      I.doorKey = key
      I.doors = new Map(I.fair.flatMap((m) => m.doors(I.f)).map((d) => [d.id, d]))
    }
    return I.doors
  }
  // the stalls, drawn again only when one of them changes
  function stalls(I, o) {
    if (!I.fair) return false
    const key = [I.fair.map((m) => m.key(I.f)).join(), I.hs, o.snow, o.far, o.lens, o.k].join('|')
    if (I.fairKey === key) return false
    I.fairKey = key
    const Q = (I.stands ||= new GX.Bag()).clear()
    for (const m of I.fair)
      m.draw(Q, I.f, {
        brand: (f) => P_.brand(I.id, f),
        crop: CROP,
        weak: (f) => weak(f, o.k),
        keep: (f) => o.lens === 'biz' && alive(f, o.k) ? 1 : 0,
        far: o.far,
        snow: o.snow,
      })
    Q.send()
    return true
  }
  // how many people are drawn sets how big one person, one door and one house are; the island itself keeps its shape
  const scale = (I, n) => {
    I.n = n
    I.p = personSize(n)
    I.hs = I.p / 0.44
    I.zc = clamp(Math.sqrt(I.p / 0.43), 0.46, 1)
  }
  // The front shop stands wholly inside its own fence. Where the land has shrunk too far for that, the shop is drawn a little smaller.
  function seat(I, s) {
    const m = (I.hs * lerp(1, 1.3, s.g)) / U
    if (!T(I.id).recorded) {
      // It walks there from where it stood in the last picture. After a leap, or on new land, it is just there.
      const was = !I.leap && s.stood?.v === I.landV - 1 ? s.stood : null
      const { at, fit } = standNear(s.P, m, [s.bx, s.by], was)
      s.stood = { at, fit, v: I.landV }
      s.fit = I.city ? Math.max(fit, 0.66) : fit
      ;[s.bx, s.by] = s.last = at
      return
    }
    const try_ = (k) => Geo.seats(s.P, 0.62 * m * k + 1.05, 1.27 * m * k + 1.05, 0.4 * m * k + 1.15)
    let k = 1,
      Q = try_(1)
    if (!Q.length) {
      let lo = 0.5,
        hi = 1
      Q = try_(lo)
      if (!Q.length) {
        hi = lo
        lo = 0.2
        Q = try_(lo)
      }
      if (Q.length) {
        for (let i = 0; i < 6; i++) {
          const u = (lo + hi) / 2,
            q = try_(u)
          if (q.length) {
            lo = u
            Q = q
          } else hi = u
        }
      }
      k = lo
    }
    if (I.city) k = Math.max(k, 0.66)
    s.fit = k
    if (Q.length) [s.bx, s.by] = Geo.nearest(Q, s.bx, s.by)
    else {
      const c = mid(s.P)
      ;[s.bx, s.by] = [c[0], c[1] + 0.4 * m * k]
    }
    s.last = [s.bx, s.by]
  }
  // The next week to draw on the way to `to`, so that no shop's land jumps in one picture.
  function ease(I, from, to, clock) {
    const banks = ['Food', 'Services'].map((kind) => ({ patch: I.bank[kind], shops: I.all.filter((s) => s.f.k === kind) }))
    // The land it ends on is where the next picture starts, so it is kept.
    const at = (t, plot) => (!plot && I.eased?.[0] === t ? I.eased : (I.eased = [t, landAt(banks, t, T(I.id).k, plot)]))[1]
    return stepTo(from, to, clock, at, (shop) => shop.stood?.v === I.landV ? shop.stood.at : null)
  }
  // Borders for a week, including the ones between two readings.
  function borders(I, t) {
    sync(I)
    const live = !T(I.id).recorded,
      { k, k1, u } = between(t, T(I.id).k),
      step = Math.min(stepOf(t), T(I.id).k)
    pick(I, k, k1)
    if (live) open(I, between(t, T(I.id).k).f)
    I.landV = (I.landV || 0) + 1
    for (const kind of ['Food', 'Services']) {
      const L = I.shops.filter((s) => s.f.k === kind),
        S = [],
        H = I.bank[kind]
      for (const s of L) if (s.share[k] > 0 || s.share[k1] > 0) S.push([s.x, s.y, lerp(s.w[k], s.w[k1], u)])
      let next = 0
      for (const s of L) {
        const i = s.share[k] > 0 || s.share[k1] > 0 ? next++ : -1
        s.A = lerp(s.share[k], s.share[k1], u) / 1000
        s.W = i < 0 ? null : S[i][2]
        s.P = i < 0 ? [] : Geo.cell(H, S, i)
        if (s.P.length < 3) s.P = []
        s.area = s.P.length ? area(s.P) : 0
        s.bx = lerp(s.ax[k], s.ax[k1], u)
        s.by = lerp(s.ay[k], s.ay[k1], u)
        s.live = alive(s.f, step) && (!live || s.share[step] > 0)
        s.sh = lerp(s.own[k], s.own[k1], u)
        s.staff = live ? lerp(staff(s.f, k), staff(s.f, k1), u) : 0
        s.g = s.f.b ? 0 : smooth(0.24, 0.42, s.sh)
        if (s.P.length) seat(I, s)
        else if (s.last) [s.bx, s.by] = s.last
        if (s.P.length) {
          let y = s.by
          while (y < 70 && inside(s.P, s.bx, y + 0.4)) y += 0.4
          s.gate = y
        }
      }
    }
  }
  // What the painter needs to know about each shop, as a small picture: far more fits in one than in plain numbers, on any phone.
  let card = null
  const onCard = (A) => {
    gl.activeTexture(gl.TEXTURE7)
    if (!card) {
      gl.bindTexture(gl.TEXTURE_2D, (card = gl.createTexture()))
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, MAXS, 5)
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST)
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE)
    }
    gl.bindTexture(gl.TEXTURE_2D, card)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAXS, 5, gl.RGBA, gl.FLOAT, A)
  }
  function paint(I, o) {
    I.paintV = (I.paintV || 0) + 1
    const K = lands[I.st].K,
      // five rows, one column for each shop. It belongs to this island: a close view of the ground is painted from it later.
      A = (I.card ||= new Float32Array(5 * ROW)),
      put4 = (row, i, a, b, c, d) => {
        const o = row * ROW + i * 4
        A[o] = a
        A[o + 1] = b
        A[o + 2] = c
        A[o + 3] = d
      }
    A.fill(0)
    // only shops with land this week are handed over, each with the number its plants know it by
    let nF = 0,
      nS = 0,
      nR = 0
    I.shops.forEach((s) => {
      const food = s.f.k === 'Food',
        kind = CROP(s.f),
        deg = degOf(s.f),
        soil = mixv(rgb(SOIL[kind]), rgb('#d9a02e'), s.g * 0.85),
        lit_ = o.keep ? o.keep(s) : 1,
        b_ = s.box ? padOf(I, s) : [s.bx, s.by, 1, 1],
        tiny = 2.6 * smooth(0.85, 0.6, s.fit ?? 1),
        B = (s.padJ = [b_[0], b_[1], b_[2] + tiny, b_[3] + tiny])
      I.facts.set([s.g, o.lens ? (lit_ >= 1 ? 1 : 0) : 0, SOLID[kind] ? 1 : 0, smooth(0.3, 0.05, I.mood)], s.slot * 4)
      if (!s.P.length) return
      if (nS >= MAXS) return
      if (food) nF++
      const c = mixv(soil, rgb(['#ffffff', '#5c7a3c', '#d8b46a', '#3f5a34'][s.f.id % 4]), 0.07 * (1 - s.g))
      put4(0, nS, s.x, s.y, s.W, KIND.indexOf(kind) + 16 * s.slot)
      put4(1, nS, c[0], c[1], c[2], lit_)
      put4(2, nS, B[0], B[1], B[2], B[3])
      put4(3, nS, Math.cos(deg), Math.sin(deg), Math.max(0, (s.gate || s.by) - B[1]), s.bx)
      nS++
    })
    if (I.span) put4(4, nR++, I.span[0] - I.span[2] * 2, I.span[1] - I.span[3] * 2, 4, 0)
    for (const s of I.shops) if (s.shut > 0.02 && nR < MAXS) put4(4, nR++, s.bx, s.by, (2.6 * I.hs) / 0.6, 0)
    const f = Geo.FORM[I.st],
      tn = I.town,
      U_ = {
        uN: [nF, nS, nR, 0],
        uD: 7,
        uEnd: I.ends,
        uForm: f,
        uRoad: mixv(rgb(K.rd), [1, 1, 1], 0.06),
        uTn: [tn.y0, tn.pitch, tn.rows - 1, tn.half],
        uCty: [I.city || 0, City.gap(I), ...City.size(I)],
        uPk1: City.PARKS[0],
        uPk2: City.PARKS[1],
      }
    I.plan ||= new GX.Plan(1024, PLAN)
    const uMk = I.fair ? I.fair.flatMap((m) => m.paint(I.f)) : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    onCard(A)
    I.lastPaint = [U_, A, { uMk }]
    I.plan.paint({ ...U_, uV: [0, 0, 60, 0] }, { uMk })
    if (o.win) {
      I.win ||= new GX.Plan(1024, PLAN)
      I.win.paint({ ...U_, uV: [...o.win, 0] }, { uMk })
      I.winB = [o.win[0] * U, o.win[1] * U, o.win[2] * U, 0]
    }
  }
  const window_ = (I, x, y, h) => {
    if (!I.lastPaint) return
    I.win ||= new GX.Plan(1024, PLAN)
    onCard(I.lastPaint[1])
    I.win.paint({ ...I.lastPaint[0], uV: [x, y, h, 0] }, I.lastPaint[2])
    I.winB = [x * U, y * U, h * U, 0]
  }

  // ---- shops: the first little shop stays the front door; new halls rise around it one at a time
  const ORDER = (() => {
    const o = []
    for (let r = 0; r < 9; r++) for (let c = -8; c <= 8; c++) o.push([c, r, Math.abs(c + (c > 0 ? -0.1 : 0)) + r * 1.5])
    return o.sort((a, b) => a[2] - b[2]).map(([c, r, v]) => [c, r, v, c + ',' + r])
  })()
  const SQUARE = ORDER.map(([c, r, , at]) => [c, r, Math.max(Math.abs(c), r * 1.7) * 10 + r + Math.abs(c) * 0.1, at]).sort(
    (a, b) => a[2] - b[2],
  )
  // In a city a business grows up as well as out: the more it sells, the more storeys. One that takes 3 dollars in 10 also gets a tower. At the recorded size there is none of this.
  const FLOOR = 0.62,
    // with many shops nobody takes much of the money, so there it is the number of people working that counts
    storeys = (I, s) =>
      !(I.city && s.live && s.bays.size > 1)
        ? 0
        : Math.min(9, I.of.recorded ? s.sh * 24 * I.city : 2.2 * Math.log2(1 + s.staff / 25) * (0.4 + 0.6 * I.city)),
    lead = (I, s) => (I.of.recorded ? s.sh : I.first?.[s.f.k] === s ? 0.3 : 0)
  // the biggest business of each trade, until another is clearly bigger
  const leaders = (I) => {
    I.first ||= {}
    for (const s of I.shops) {
      const was = I.first[s.f.k]
      if (s.live && s.staff >= 40 && (!was?.live || s.staff > was.staff * 1.25)) I.first[s.f.k] = s
    }
  }
  // Halls step up towards the back, so the front stays low. The tower stands at the back too, on the side away from the town hall, until its own corner is gone.
  const towerAt = (s, c, r) => s.tp && r === s.tp[1] && (c === s.tp[0] || c === s.tp[0] + 1),
    hiOf = (s, c, r) => (s.ups?.get(c + ',' + r) || 0) * FLOOR
  function grow_(I, s, ease, snap) {
    if (!I.city) {
      s.ups = s.tp = null
      s.hi = s.hiT = 0
      return
    }
    const raw = storeys(I, s),
      set = snap || !s.ups
    if (set || !raw || Math.abs(raw - s.hiT) > 0.8) s.hiT = Math.round(raw * (1 - 0.4 * s.g))
    const has = (c, r) => (s.bays.get(c + ',' + r) || 0) > 0,
      B = [...s.bays.keys()].map((k) => k.split(',').map(Number)),
      rows = Math.max(0, ...B.map((b) => b[1]))
    if (s.tp && (lead(I, s) < 0.27 || !(has(...s.tp) && has(s.tp[0] + 1, s.tp[1])))) s.tp = null
    if (raw && lead(I, s) >= 0.3 && !s.f.b && !s.tp) {
      const side = s.bx < HALL[0] - 1 ? -1 : 1,
        C = [2, 1, 3, 0].map((v) => (side > 0 ? v : -v - 1))
      for (let r = rows; r >= 0 && !s.tp; r--) {
        const c = C.find((c) => has(c, r) && has(c + 1, r))
        if (c != null) s.tp = [c, r]
      }
    }
    // just arrived: the storeys wait until the eye is there to see them go up
    const wait = now < (I.sprout || 0),
      U_ = new Map()
    let hi = 0
    for (const [c, r] of B) {
      const k = c + ',' + r,
        base = rows ? Math.round((s.hiT * (r + 1)) / (rows + 1)) : Math.ceil(s.hiT / 2),
        want =
          !c && !r && s.g > 0.35
            ? base + (base ? 1.1 : 0)
            : base + (towerAt(s, c, r) ? Math.round(8 * I.city * clamp(0.6 + s.sh, 0.85, 1.1)) : 0),
        v = wait ? 0 : set || !s.ups.has(k) ? want : ease(s.ups.get(k), want, 1.7)
      U_.set(k, v)
      hi = Math.max(hi, v)
    }
    s.ups = U_
    s.hi = wait ? 0.01 : hi
  }
  const wallOf = (s, c, r) => (c || r ? lerp(0.92, 1.62, s.g) : 0.92) + hiOf(s, c, r),
    tallOf = (I, s) => {
      let v = 0
      for (const [k, u] of s.bays) {
        const i = k.indexOf(',')
        v = Math.max(v, (wallOf(s, +k.slice(0, i), +k.slice(i + 1)) + 0.45) * u)
      }
      return v
    }
  // where the name of a shop hangs: over the highest part of it, sideways and up
  const crown = (I, s) => {
    const m = s.m || I.hs
    return s.tp
      ? [s.bx + ((s.tp[0] + 0.5) * 1.2 * m) / U, (tallOf(I, s) + 0.15) * m, s.by - ((s.tp[1] + 0.4) * 1.56 * m) / U]
      : [s.bx, (s.hi > 0.2 ? tallOf(I, s) + 0.2 : lerp(1.6, 2.5, s.bays.size > 1 ? s.g : 0)) * m, s.by]
  }
  // sows ahead for a live town, and lets go of what the last leap left behind
  function till(I, step) {
    if (I.older && (now - I.mixed > 0.7 || I.seeds)) {
      I.fallow = I.older
      I.older = null
      I.shk++
    } else if (I.older) I.shk++
    if (I.seeds || !I.field?.done) return
    if (step < I.field.lo || Math.min(step + 1, T(I.id).k) > I.field.hi) I.seeds = sowing(I)
  }
  function works(I, dt, snap) {
    sync(I)
    const live = !T(I.id).recorded,
      step = Math.min(stepOf(I.lt), T(I.id).k)
    if (live) {
      till(I, step)
      leaders(I)
    }
    // nothing moved since the last look, and nothing was still moving then
    const key = [I.landV, I.hs, I.city, now < (I.sprout || 0), live ? '' : step].join()
    if (!snap && !I.restless && I.workKey === key) return false
    I.workKey = key
    I.restless = false
    let busy = false
    const turns = snap || I.workedV === I.landV ? 1 : turnsOf(I)
    I.workedV = I.landV
    I.worked = (I.worked || 0) + 1
    if (turns > 1) I.restless = true // the others get their turn, also when the land stops here
    const shutAt = I.shops.filter((s) => s.shut > 0.3 && !s.live && s.bays.size),
      near_ = (a, b, k) => {
        if (snap || Math.abs(a - b) < 0.004) return b
        busy = true
        return near(a, b, dt, k)
      }
    for (const [n_, s] of I.shops.entries()) {
      const m = I.hs * lerp(1, 1.3, s.g) * (s.fit || 1),
        floor = s.area * U * U * 0.15,
        want = s.live ? clamp(floor / (1.2 * 1.5 * m * m), 1, I.city ? 24 + 24 * s.g : 70) : 1
      s.m = near_(s.m || m, m, 4)
      if (Math.abs(want - s.target) > 0.85 || !s.target || snap) s.target = Math.round(want)
      const was = live ? closedLately(s.f, step) : s.f.from_ <= step && !s.live,
        // boarded up for long enough: it sinks away, and stays boarded while it does
        sinks = live && !was && !s.live && s.shut > 0.3 && s.bays.size > 0
      s.shut = near_(s.shut, was || sinks ? 1 : 0, 3.2)
      const up = s.live || was ? 1 : 0
      let n = 0
      const cw = (1.2 * s.m) / U,
        rh = (1.56 * s.m) / U
      const mine = up + ',' + was
      let D = s.halls
      if (!D || s.hallsFor !== mine || (n_ + I.worked) % turns === 0) {
        D = s.halls = new Set()
        s.hallsFor = mine
        for (const [c, r, , at] of I.city ? SQUARE : ORDER) {
          if (n >= s.target) break
          const x = s.bx + c * cw,
            y = s.by - r * rh
          const o_ = s.bays.has(at) ? 0.95 : 1.35,
            e = cw * 0.5 + o_,
            f = rh * 0.8 + o_,
            g = rh * 0.22 + o_
          if (
            n &&
            (!(
              inside(s.P, x - e, y - f) &&
              inside(s.P, x + e, y - f) &&
              inside(s.P, x - e, y + g) &&
              inside(s.P, x + e, y + g)
            ) ||
              shutAt.some(
                (o) =>
                  Math.abs(o.bx - x) < cw * 0.5 + (1.4 * I.hs) / U &&
                  y + g > o.by - (1.3 * I.hs) / U - 0.3 &&
                  y - f < o.by + 0.5,
              ))
          )
            continue
          D.add(at)
          n++
        }
        if (up) D.add('0,0')
        else D.clear()
        if (was && I.shops.some((o) => o.live && under(o, s.bx, s.by - rh * 0.4, cw * 0.42))) D.clear()
      }
      for (const k of D) if (!s.bays.has(k)) {
        s.bays.set(k, snap ? 1 : 0)
        if (I.spare) s.fence = null
      }
      let x0 = 9e9,
        x1 = -9e9,
        y0 = 9e9,
        y1 = -9e9,
        q = 0
      s.settled = true
      for (const [k, v] of s.bays) {
        const on = D.has(k) ? 1 : 0,
          next = snap ? on : clamp(v + Math.sign(on - v) * dt * (on ? 1.5 : 2.2), 0, 1)
        if (next !== v) busy = true
        if (!on && next <= 0) {
          s.bays.delete(k)
          if (I.spare) s.fence = null
          continue
        }
        if (next < 1) {
          s.settled = false
          if (!live) I.restless = true
        }
        s.bays.set(k, next)
        const [c, r] = k.split(',').map(Number),
          x = s.bx + c * cw,
          y = s.by - r * rh,
          e = easeOut(next)
        x0 = Math.min(x0, lerp(s.bx, x, e) - cw * 0.5 * e)
        x1 = Math.max(x1, lerp(s.bx, x, e) + cw * 0.5 * e)
        y0 = Math.min(y0, lerp(s.by, y, e) - rh * 0.78 * e)
        y1 = Math.max(y1, y * e + s.by * (1 - e) + rh * 0.22 * e)
        q++
      }
      grow_(
        I,
        s,
        (a, b, k) => {
          if (snap || Math.abs(a - b) < 0.004) return b
          I.rising = I.restless = true
          return near(a, b, dt, k)
        },
        snap,
      )
      if (sinks && !q) s.shut = 0
      s.sink = sinks ? easeOut(s.bays.get('0,0') || 0) : 1
      s.box = q ? [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2] : [s.bx, s.by, 0.1, 0.1]
    }
    I.restless ||= busy
    return busy
  }
  // is this spot under one of a shop's halls
  const under = (s, x, y, g = 0, whole = false) => {
    if (s.deps && City.inYard(s, x, y, g)) return true
    if (!s.bays.size) return false
    if (!whole && (Math.abs(x - s.box[0]) > s.box[2] + g || Math.abs(y - s.box[1]) > s.box[3] + g)) return false
    const cw = (1.2 * s.m) / U,
      rh = (1.56 * s.m) / U
    for (const [k, v] of s.bays) {
      if (!whole && v < 0.15) continue
      const i = k.indexOf(','),
        c = +k.slice(0, i),
        r = +k.slice(i + 1)
      if (
        Math.abs(x - s.bx - c * cw) < cw * 0.5 + g &&
        y - s.by + r * rh < rh * 0.12 + g &&
        y - s.by + r * rh > -rh * 0.8 - g
      )
        return true
    }
    return false
  }
  const rise = (u) => (u >= 1 ? 1 : 1 - Math.pow(1 - u, 3) * Math.cos(u * 5.2))
  // a building stands on the highest ground under it, never half buried in a slope
  const level = (I, s, x, y, m) => {
    const h = lands[I.st].height,
      w = (0.5 * m) / U
    let v = Math.max(0, h(x, y))
    if (s.bays.size < 9)
      for (const [a, b] of [
        [-w, 0],
        [w, 0],
        [-w, -2.4 * w],
        [w, -2.4 * w],
        [-w, -1.2 * w],
        [w, -1.2 * w],
        [0, -1.2 * w],
        [0, -2.4 * w],
      ])
        v = Math.max(v, h(x + a, y + b))
    return v
  }
  const silosOf = (I, s) => {
    const o = []
    if (!(s.g > 0.3 && s.live && s.box && s.P.length > 2)) return o
    const m = s.m,
      n = Math.round(1 + s.sh * 3.2),
      bx = s.box
    for (let i = 0; i < n; i++) {
      const x = bx[0] + bx[2] + (((1.0 + (i >> 1) * 0.95) * m) / U) * 0.8,
        y = bx[1] - ((i % 2) * 0.85 * m) / U
      if (
        Geo.depth(s.P, x, y) < (0.34 * m) / U + 1.15 ||
        lands[I.st].marks.some((z) => Math.hypot(z.x - x, z.y - y) < z.r + 1)
      )
        continue
      o.push([x, y])
    }
    return o
  }
  // the paved patch round a hall, silos included: middle and half sizes
  const padOf = (I, s) => {
    const b = s.box,
      q = silosOf(I, s),
      r = Math.max(b[0] + b[2], ...q.map((z) => z[0] + (0.7 * s.m) / U)),
      l = b[0] - b[2]
    return [(l + r) / 2, b[1], (r - l) / 2, b[3]]
  }
  const stallAt = (I, x, y, finger) => {
    for (const m of I.fair || []) {
      const f = m.pick(x, y, { cam: I.cam, f: I.f, finger })
      if (f) return f
    }
    return null
  }
  // where a stall is on the map, for the camera
  const stallSpot = (I, f) => {
    for (const m of I.fair || []) {
      const s = m.at(f.id, I.f)
      if (s) return s
    }
    return null
  }
  const stallNames = (I, box, c) => {
    const dt = clamp(now - (I.namedAt ?? now), 0, 0.1)
    I.namedAt = now
    c.font = '600 16px "Figtree Variable"'
    const wide = (t) => c.measureText(t).width + 20
    return (I.fair || []).flatMap((m) => m.label({ cam: I.cam, f: I.f, box, dt, wide }))
  }
  function build(I, Q, o) {
    const { snow, far, k, open, lens, home: H_ } = o
    if (stalls(I, o)) I.shk++
    for (const s of I.shops) {
      if (!s.bays.size) continue
      if ((H_ && over(I, s, H_)) || s.sk >= 1) {
        s.silos = []
        continue
      }
      const b = P_.brand(I.id, s.f),
        bad = weak(s.f, k) || (s.live && s.f.sh[k] < 0.004),
        keep = lens === 'biz' && s.live ? 1 : 0,
        F = s.sk ? sized(F0(I, s.bx, s.by, 0, s.lift || 0), 1 - smooth(0, 1, s.sk)) : F0(I, s.bx, s.by, 0, s.lift || 0),
        m = s.m
      const cutaway = open?.s === s ? open.u : 0
      if (s.shut > 0.02) boarded(I, Q, s, b, snow, s.sink < 1 ? sized(F, Math.max(0.01, s.sink)) : F)
      for (const [key, v] of s.bays) {
        const [c, r] = key.split(',').map(Number),
          first = !c && !r
        if (first && s.shut > 0.5) continue
        const x = c * 1.2 * m,
          z = -r * 1.56 * m,
          y = level(I, s, s.bx + x / U, s.by + z / U, m) - F.o[1] + (s.lift || 0),
          G = {
            o: add(F.o, [x, y * (I.city ? 1 : 0.5), z + (first ? 0.06 * m : 0)]),
            x: [m, 0, 0],
            y: [0, m, 0],
            z: [0, 0, m],
          }
        if (cutaway > 0.001) Q.rooms.push({ G, c, r, v })
        const ex = hiOf(s, c, r),
          nb = (a, b_) => (s.bays.has(a + ',' + b_) ? hiOf(s, a, b_) : 0)
        P_.bay(Q, G, b, {
          ex,
          hid: ex ? Math.min(nb(c - 1, r), nb(c + 1, r), nb(c, r - 1), nb(c, r + 1)) : 0,
          tower: towerAt(s, c, r),
          snow,
          keep,
          weak: bad,
          big: first ? 0 : s.g,
          n: c + 20 + r * 3,
          up: rise(I.city || first ? v : clamp((v - 0.3) / 0.7, 0, 1)) * (first ? 1 - s.shut : 1),
          far,
          back: r > 0 && s.bays.has(c + ',' + (r - 1)),
          cut: cutaway,
          tone: first ? 0 : (c * 3 + r) % 3,
        })
      }
      s.silos = []
      if (!far) {
        for (const [x_, y_] of silosOf(I, s)) {
          const H = F0(I, x_, y_),
            h = (1.9 + 0.3 * (s.hi || 0)) * m * s.g
          s.silos.push([H.o[0] / U, H.o[2] / U, 0.68 * m, h + 0.32 * m])
          Q.put('cyl', H, 0, 0, 0, 0.66 * m, h, 0.66 * m, '#d8d3c8', 0, { keep })
          Q.put('dome', H, 0, h, 0, 0.68 * m, 0.32 * m, 0.68 * m, snow > 0.4 ? '#eef4fb' : '#b8b2a6', 0, { keep })
        }
      }
    }
  }
  // a closed shop stays where it stood, its own colours fading behind the boards
  function boarded(I, Q, s, b, snow, F) {
    const m = s.m || I.hs,
      u = s.shut,
      w_ = mixh(b.wall, '#8f8a80', 0.45),
      z = -0.6,
      P = (kd, x, y, zz, a, h, c, col, ry = 0, o) =>
        Q.put(kd, F, x * m, y * m, zz * m, a * m, h * m, c * m, col, ry, { keep: 0, ...o })
    P('box', 0, -0.3, z, 1.2, 0.34, 1.24, '#8a8078')
    P('box', 0, 0.04, z, 1.2, 0.92, 1.2, w_)
    P('roof', 0, 0.96, z, 1.3, 0.42, 1.24, snow > 0.45 ? '#eef4fb' : mixh(b.awn, '#4a4640', 0.55), 1.571)
    P('box', -0.18, 0.14, 0.012, 0.6, 0.4, 0.04, '#3a332e')
    P('box', 0.4, 0.05, 0.012, 0.24, 0.48, 0.04, '#3a332e')
    P('box', 0, 0.7, 0.02, 1.2, 0.17, 0.06, mixh(b.ink, '#6d6660', 0.4))
    for (let i = 0; i < 6; i++)
      P('box', (i - 2.5) * 0.2, 0.56, 0.06, 0.2, 0.02, 0.16, i % 2 ? '#d9d2c2' : mixh(b.awn, '#8b8378', 0.4), 0, {
        rx: 1.15,
      })
    for (const [x, y, rz, l] of [
      [-0.18, 0.2, 0.42, 0.72],
      [-0.18, 0.42, -0.3, 0.7],
      [0.4, 0.18, -0.5, 0.4],
      [0.4, 0.38, 0.36, 0.4],
    ])
      P('box', x, y, 0.05, l * Math.min(1, u * 1.3), 0.06, 0.025, '#b8946a', 0, { rz })
    for (let i = 0; i < 5; i++)
      P('ico', -0.6 + i * 0.3, -0.02, 0.22 + (i % 2) * 0.12, 0.2, 0.16, 0.2, snow > 0.45 ? '#eef4fb' : '#7d8a52', i)
  }
  // A big town that grows has its shops looked over in turns while the weeks run, a third in each picture: they move so
  // little from one to the next that nobody sees it. Once it stands still all of them are done.
  const turnsOf = (I) => (!T(I.id).recorded && I.shops.length > 24 ? 3 : 1)
  // Everything about a shop's buildings that decides where a fence can stand, as one row of numbers. As long as nothing
  // changed it stays the same row, so two pictures can be compared by it. A growing or retiring bay still occupies its
  // whole floor in Solid: with `whole`, the walkway stays open until that floor is actually gone.
  const SPOT = new Map(),
    spotOf = (key) => {
      let v = SPOT.get(key)
      if (!v) SPOT.set(key, (v = key.split(',').map(Number)))
      return v
    },
    NEAR = 0.4, // a fence keeps this far off the walls
    foot = (s, whole) => {
      const cw = (1.2 * s.m) / U,
        rh = (1.56 * s.m) / U,
        b = s.box,
        d = s.deps?.length ? s.dep : null,
        A = [
          s.bx, s.by, b[0], b[1], b[2] + NEAR, b[3] + NEAR, whole ? 1 : 0, s.live ? 1 : 0, s.fit < 1 ? 1 : 0,
          cw * 0.5 + NEAR, rh * 0.12 + NEAR, -rh * 0.8 - NEAR, d ? d.C : 0, d ? d.S : 0, d ? s.deps.length : 0,
        ]
      if (d) for (const [x, y, v] of s.deps) A.push(x, y, d.w * v + NEAR, d.d * v + NEAR)
      for (const [key, v] of s.bays) {
        if (!whole && v < 0.15) continue
        const [c, r] = spotOf(key)
        A.push(c * cw, r * rh)
      }
      const was = s.foot
      if (was?.length === A.length) {
        let i = 0
        while (i < A.length && was[i] === A[i]) i++
        if (i === A.length) return was
      }
      return (s.foot = A)
    },
    // the same question as under(), asked of such a row
    onFoot = (A, x, y) => {
      const n = 15 + A[14] * 4
      for (let i = 15; i < n; i += 4) {
        const dx = x - A[i],
          dy = y - A[i + 1]
        if (Math.abs(dx * A[12] + dy * A[13]) < A[i + 2] && Math.abs(dy * A[12] - dx * A[13]) < A[i + 3]) return true
      }
      if (!A[6] && (Math.abs(x - A[2]) > A[4] || Math.abs(y - A[3]) > A[5])) return false
      for (let i = n; i < A.length; i += 2) {
        const v = y - A[1] + A[i + 1]
        if (Math.abs(x - A[0] - A[i]) < A[9] && v < A[10] && v > A[11]) return true
      }
      return false
    },
    // closer than d to the edge of a plot, or outside it
    tight = (P, x, y, d) => {
      if (!inside(P, x, y)) return true
      const dd = d * d
      for (let i = 0, n = P.length; i < n; i++) {
        const a = P[i],
          b = P[i + 1 < n ? i + 1 : 0],
          ex = b[0] - a[0],
          ey = b[1] - a[1],
          u = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1), 0, 1),
          gx = x - a[0] - ex * u,
          gy = y - a[1] - ey * u
        if (gx * gx + gy * gy < dd) return true
      }
      return false
    },
    samePlot = (P, Q) => {
      if (P === Q) return true
      if (P.length !== Q.length) return false
      for (let i = 0; i < P.length; i++) if (P[i][0] !== Q[i][0] || P[i][1] !== Q[i][1]) return false
      return true
    },
    sameRow = (A, B) => {
      if (A.length !== B.length) return false
      for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return false
      return true
    }
  // one stretch of fence at a time stands here
  const FF = { o: [0, 0, 0], x: [0, 0, 0], y: [0, 1, 0], z: [0, 0, 0] }
  // Hedges, walls and rails along each border, sliding with it. They lean with the ground, and stop for the gate, for any building in the way and for anything that stands there for good. A plot too thin to walk in has none.
  function fences(I, Q, o) {
    const { snow, far, lens } = o,
      z = clamp(I.hs / 0.62, 0.3, 1.2),
      hgt = lands[I.st].height,
      marks = [
        ...lands[I.st].marks,
        ...(I.board ? [{ x: I.board[0], y: I.board[1], r: 3.4 }] : []),
        ...(I.span ? [{ x: I.span[0], y: I.span[1], r: 3 }] : []),
      ],
      B = I.shops.filter((s) => s.bays.size),
      feet = B.map((s) => foot(s, I.spare && !s.settled))
    I.rails = []
    I.railMap = null
    const turns = turnsOf(I)
    I.fenceV = (I.fenceV || 0) + 1
    I.stale = false
    for (const [n_, s] of I.shops.entries()) {
      if (s.P.length < 3) continue
      const sty = s.g > 0.5 ? 3 : s.f.id % 3,
        was = s.fence,
        IN = was?.P && samePlot(was.P, s.P) ? was.edge : Geo.inset(s.P, 0.8),
        k = { keep: lens === 'biz' && s.live ? 1 : 0 },
        step = (sty === 3 ? 2.6 : 1.9) * lerp(1, z, 0.5) * (far ? 1.9 : 1),
        key = [far, sty, I.hs, s.live].join()
      // the buildings that can be in the way of this fence
      const nearby = () => {
        const F = []
        for (let i = 0; i < B.length; i++) {
          const o = B[i]
          if (Math.abs(o.box[0] - s.box[0]) < 60 && (o === s || !o.live || o.fit < 1 || inside(s.P, o.bx, o.by)))
            F.push(feet[i])
        }
        return F
      }
      const lay = (near_) => {
        const blocked = (x, y) => {
          for (let i = 0; i < near_.length; i++) if (onFoot(near_[i], x, y)) return true
          return false
        }
        let all = 0,
          got = 0
        let L_ = []
        const N_ = IN.length,
          sharp = IN.filter((p, i) => {
            const a = IN[(i + N_ - 1) % N_],
              b = IN[(i + 1) % N_],
              ux = a[0] - p[0],
              uy = a[1] - p[1],
              vx = b[0] - p[0],
              vy = b[1] - p[1]
            return (ux * vx + uy * vy) / (Math.sqrt(ux * ux + uy * uy) * Math.sqrt(vx * vx + vy * vy) || 1) > 0.8
          })
        for (let i = 0; i < IN.length; i++) {
          const p = IN[i],
            q = IN[(i + 1) % IN.length],
            qx = q[0] - p[0],
            qy = q[1] - p[1],
            len = Math.sqrt(qx * qx + qy * qy)
          if (len < 0.35) continue
          const sx = (q[0] - p[0]) / len,
            sy = (q[1] - p[1]) / len
          all += len
          let parts = [[0, len]]
          if (Math.abs(sx) > 0.04) {
            const tg = (s.bx - p[0]) / sx,
              gw = Math.min(1.05 / Math.abs(sx), 1.9)
            if (p[1] + sy * tg > s.by - 0.3 && tg > -gw && tg < len + gw) {
              parts = [
                [0, tg - gw],
                [tg + gw, len],
              ]
              got += Math.min(len, tg + gw) - Math.max(0, tg - gw)
            }
          }
          let j_ = 0
          for (const [t0, t1] of parts)
            for (let j = 0, n = Math.ceil((t1 - t0) / step); t1 - t0 > 0.3 && j < n; j++, j_++) {
              const a = t0 + j * step,
                l = Math.min(step, t1 - a),
                x = p[0] + sx * (a + l / 2),
                y = p[1] + sy * (a + l / 2)
              if (tight(s.P, x, y, 0.55)) continue
              got += l
              if (sharp.some((p) => (x - p[0]) * (x - p[0]) + (y - p[1]) * (y - p[1]) < 1.7 * 1.7)) continue
              if (
                blocked(x, y) ||
                blocked(x - sx * l * 0.45, y - sy * l * 0.45) ||
                blocked(x + sx * l * 0.45, y + sy * l * 0.45) ||
                marks.some((m) => (m.x - x) * (m.x - x) + (m.y - y) * (m.y - y) < m.r * m.r)
              )
                continue
              L_.push([x, y, sx, sy, l, j_])
            }
        }
        if (got < all * 0.62 || s.area < 24 || s.fit < 0.74) return []
        // where a plot ends in a narrow tip its two sides would run through each other: stop short of that
        {
          const X = new Set()
          for (let i = 0; i < L_.length; i++) {
            const a = L_[i],
              ax = a[0],
              ay = a[1],
              au = a[2],
              av = a[3],
              al = a[4]
            for (let j = 0; j < i; j++) {
              const b = L_[j],
                bx = b[0],
                by = b[1],
                bu = b[2],
                bv = b[3],
                bl = b[4],
                d = au * bv - av * bu
              if (
                au * bu + av * bv < -0.8 &&
                Math.abs((bx - ax) * av - (by - ay) * au) < 1.7 &&
                Math.abs((bx - ax) * au + (by - ay) * av) < (al + bl) * 0.5
              ) {
                X.add(i)
                X.add(j)
                continue
              }
              if (Math.abs(d) < 0.05 || (ax - bx) * (ax - bx) + (ay - by) * (ay - by) > 9) continue
              const t = ((bx - ax) * bv - (by - ay) * bu) / d,
                v = ((bx - ax) * av - (by - ay) * au) / d
              if (Math.abs(t) < al * 0.46 && Math.abs(v) < bl * 0.46) {
                X.add(i)
                X.add(j)
              }
            }
          }
          if (X.size) L_ = L_.filter((_, i) => !X.has(i))
        }
        {
          const R = [],
            // does stretch b go on where stretch a stops
            joins = (a, b) => {
              const x = b[0] - (b[2] * b[4]) / 2 - a[0] - (a[2] * a[4]) / 2,
                y = b[1] - (b[3] * b[4]) / 2 - a[1] - (a[3] * a[4]) / 2
              return x * x + y * y < 1
            }
          for (let i = 0; i < L_.length; i++) {
            if (i && joins(L_[i - 1], L_[i])) R[R.length - 1].push(L_[i])
            else R.push([L_[i]])
          }
          if (R.length > 1 && joins(L_[L_.length - 1], L_[0])) R[0] = [...R.pop(), ...R[0]]
          L_ = R.filter((r) => r.reduce((t, p) => t + p[4], 0) > (far ? 5 : 4.2)).flat()
          if (L_.reduce((t, p) => t + p[4], 0) < all * 0.64) return []
        }
        return L_
      }
      // A fast border or a shop approaching its own fence cannot wait for the
      // next scheduled rebuild: someone may be walking in the gap.
      if (o.moved && was?.key === key && (n_ + I.fenceV) % turns &&
          Math.abs(was.x - s.bx) + Math.abs(was.y - s.by) < 0.12 &&
          IN.length === was.edge.length && IN.every(([x, y], j) =>
            Math.abs(x - was.edge[j][0]) + Math.abs(y - was.edge[j][1]) < 0.16)) I.stale = true
      else {
        const N = nearby()
        // the same plot with the same buildings on it gets the same fence
        if (!(was?.near && was.key === key && was.edge === IN && was.x === s.bx && was.y === s.by && was.fit === s.fit &&
            was.board === I.board && was.span === I.span && sameRow(was.near, N)))
          s.fence = { key, L: lay(N), edge: IN, x: s.bx, y: s.by, P: s.P, fit: s.fit, near: N, board: I.board, span: I.span }
      }
      const F = FF
      for (const [x, y, sx, sy, l, j] of s.fence.L) {
        const ha = Math.max(0, hgt(x - (sx * l) / 2, y - (sy * l) / 2)),
          hb = Math.max(0, hgt(x + (sx * l) / 2, y + (sy * l) / 2)),
          w = Math.sqrt(l * U * (l * U) + (hb - ha) * (hb - ha)),
          L = w * 1.03,
          r = rnd(j * 7 + s.f.id),
          b = I.city ? 1 : Math.min(1, (l / step) * 1.5)
        F.o[0] = x * U
        F.o[1] = (ha + hb) / 2
        F.o[2] = y * U
        F.x[0] = sy
        F.x[2] = -sx
        F.z[0] = (sx * l * U) / w
        F.z[1] = (hb - ha) / w
        F.z[2] = (sy * l * U) / w
        I.rails.push([x, y, sx, sy, l, s.slot, ((sty === 0 ? 0.075 : sty === 1 ? 0.055 : 0.03) * z) / U])
        if (sty === 0)
          Q.put(
            'box',
            F,
            0,
            -0.05,
            0,
            0.15 * z,
            (0.2 + r * 0.06) * z * b + 0.05,
            L,
            snow > 0.4 ? '#cfdbe2' : ['#4f7a42', '#5b8848', '#466f3e'][j % 3],
            0,
            k,
          )
        else if (sty === 1)
          Q.put(
            'box',
            F,
            0,
            -0.05,
            0,
            0.11 * z,
            (0.15 + r * 0.04) * z * b + 0.05,
            L,
            ['#b5aa98', '#a89c8a', '#c0b6a4'][j % 3],
            0,
            k,
          )
        else {
          Q.put('box', F, 0, -0.03, 0, 0.035 * z, 0.25 * z * b + 0.03, 0.035 * z, '#efe6d3', 0, k)
          Q.put('box', F, 0, 0.12 * z, 0, 0.018, 0.03 * z, L, '#efe6d3', 0, k)
          if (sty === 3) Q.put('box', F, 0, 0.2 * z, 0, 0.018, 0.03 * z, L, '#efe6d3', 0, k)
        }
      }
    }
  }

  // ---- homes: rows of houses on the streets by the river. More people, more and smaller-looking houses.
  // Bridges, the hall and its square, the cross streets and the slope down to the water are all left free.
  function plots(I) {
    const u = I.hs / U,
      H = u * (I.st === 'brack' ? 1.1 : 0.96),
      lw = Math.max(0.9, u * 0.5),
      top = 4.4,
      room = GREEN - 0.5 - top,
      block = 2 * H + lw,
      full = Math.max(1, Math.floor((room + 0.3) / block)),
      left = room - full * block,
      half_ = left >= H + lw * 0.7 ? 1 : 0,
      y0 = top + H + lw / 2 + Math.max(0, left - half_ * (H + lw)) * 0.3,
      rows = full + half_,
      half = lw / 2,
      w = u * 1.2,
      hgt = lands[I.st].height
    let L = []
    I.town = { y0, pitch: block, rows, half }
    const ok = (x, off) => {
      const y = midY(x) + off,
        R = outR(I.st, Math.atan2(y, x))
      if (Math.hypot(x, y) > R * 0.925 - u * 0.3) return 0
      if (Math.hypot((x - HALL[0]) / (6.8 + u * 0.5), (off - HALL[1] - 1.7) / (5.3 + u * 0.5)) < 1) return 0
      if (lands[I.st].marks.some((m) => Math.hypot(m.x - x, m.y - y) < m.r + u * 0.7)) return 0
      if (Geo.landing(x) < 1.95 + u * 0.5 || Geo.lane(x) < half * 0.8 + u * 0.5) return 0
      const hz = hallScale(I) / U
      if (Math.abs(x - HALL[0]) < 1.5 * hz + u * 0.55 && Math.abs(off - HALL[1]) < 1.0 * hz + u * 0.55) return 0
      for (const [a, b, w, d] of ANNEX) {
        const v = y - midY(HALL[0]) - HALL[1] - b * hz
        if (
          Math.abs(x - HALL[0] - a * hz) < (w + 0.1) * hz + u * 0.55 &&
          v > -(d + 0.1) * hz - u * 0.55 &&
          v < (d + 0.75) * hz + u * 0.55
        )
          return 0
      }
      const c = hgt(x, y)
      return [
        [-0.43, -0.48],
        [0.43, -0.48],
        [-0.43, 0.48],
        [0.43, 0.48],
        [0, -0.48],
      ].every(([a, b]) => hgt(x + a * u, y + b * u) > c - 0.09)
    }
    for (let r = 0; r < rows; r++)
      for (const side of [-1, 1]) {
        if (r === rows - 1 && half_ && side > 0) continue
        const off = y0 + r * block + side * (half + H * 0.5)
        if (off > GREEN - H * 0.5) continue
        const row = []
        for (let i = 0, x = -47 + w * (0.5 + ((r * 2 + (side + 1) / 2) % 2) * 0.4); x < 47; x += w * 0.25, i++) {
          if (!ok(x, off)) continue
          row.push({ x, y: midY(x) + off, yaw: (side < 0 ? 0 : Math.PI) + (rnd(i * 3.1 + r) - 0.5) * 0.06, r, side })
          x += w * 0.75
        }
        // a house on its own between two streets looks lost: at least two in a row, unless the town is very small
        L.push(
          ...row.filter(
            (h, i) =>
              I.n < 300 || (row[i - 1] && h.x - row[i - 1].x < w * 1.4) || (row[i + 1] && row[i + 1].x - h.x < w * 1.4),
          ),
        )
      }
    L.forEach((h, i) => (h.i = i))
    return (I.homes = L)
  }
  const roofOf = (K, i) => mixh(K.roof, i % 3 ? '#201a22' : '#e0a070', 0.06 + rnd(i) * 0.14)
  const over = (I, s, H) =>
    s.box[1] + s.box[3] > H.y &&
    s.box[1] - s.box[3] < H.y + (5.4 * I.hs + (s.hi ? 1.5 * tallOf(I, s) * s.m : 0)) / U &&
    Math.abs(s.box[0] - H.x) < s.box[2] + (2.4 * I.hs) / U
  const inFront = (I, h, O, w) =>
    h.y > O.y + 0.2 &&
    h.y < O.y + (h.segs ? (h.tall * 1.9) / U + 1 : (I.hs / U) * (I.st === 'verity' ? 5.6 : 3.6)) &&
    Math.abs(h.x - O.x) < (I.hs / U) * (w + (h.segs ? (h.wd - 1) * 0.5 : 0))
  function town(I, Q, o) {
    const { snow, far, focus, k, skip, front, hop } = o,
      K = lands[I.st].K,
      u = I.hs
    const O = skip >= 0 ? I.homes[skip] : front >= 0 ? I.homes[front] : null
    for (const h of I.homes) {
      if (h.segs || skip === h.i || h.up < 0.02 || h.sk >= 1 || (O && inFront(I, h, O, skip >= 0 ? 1.9 : 2.5))) continue
      const H = sized(
        F0(I, h.x, h.y, h.yaw, hop === h.i ? 0.06 : 0),
        u * 0.92 * (h.up ?? 1) * (h.sk ? 1 - smooth(0, 1, h.sk) : 1),
      )
      if (!far && (!focus || Math.hypot(h.x - focus[0], h.y - focus[1]) < focus[2]))
        P_.home(Q, H, I.st, { i: h.i }, { snow, keep: 0, garden: h.gd ?? 1 })
      else {
        const wall = K.walls[Math.floor(rnd(h.i * 3.3 + 5) * K.walls.length)],
          tall = I.st === 'verity' ? 1.15 : 0.58,
          rf = snow > 0.5 ? '#eef4fb' : roofOf(K, h.i)
        Q.put('box', H, 0, -0.1, 0, 0.92, tall + 0.1, 0.84, wall, 0)
        Q.put(I.st === 'verity' || I.st === 'brack' ? 'hip' : 'roof', H, 0, tall, 0, 1.02, 0.44, 1.0, rf, 0)
        Q.put('box', H, 0.18, 0, 0.43, 0.18, 0.36, 0.03, mixh(wall, '#1a1420', 0.55))
        Q.put('box', H, -0.18, 0.2, 0.43, 0.22, 0.2, 0.03, '#ffdc94', 0, { e: 0.8 })
      }
    }
  }
  // The programs every island needs, built by the graphics card while the towns are still on their way.
  ground.g = new GX.Ground(FRAG)
  GX.warmPlan(PLAN)
  plants()
  const hallScale = (I) => clamp(I.hs * 1.15, 0.42, 0.95),
    hallAt = (I) => sized(F0(I, HALL[0], midY(HALL[0]) + HALL[1], 0), hallScale(I))
  return {
    hiOf,
    wallOf,
    tallOf,
    crown,
    towerAt,
    silosOf,
    padOf,
    annex: (I) =>
      ANNEX.map(([a, b, w, d]) => {
        const z = hallScale(I) / U
        return [HALL[0] + a * z, midY(HALL[0]) + HALL[1] + b * z, w * z, d * z]
      }),
    ANNEX,
    SHEDS,
    solidAt,
    over,
    inFront,
    under,
    beside,
    SOLID,
    U,
    CARE,
    CR,
    PIER,
    WAS,
    HALL,
    lands,
    land,
    sync,
    stallAt,
    stallSpot,
    stallNames,
    wake,
    ground,
    make,
    scale,
    borders,
    ease,
    paint,
    window: window_,
    works,
    build,
    fences,
    plots,
    town,
    hallAt,
    hallScale,
    sowing,
    ahead,
    drawPlants,
    F0,
    sized,
    CROP,
    SOIL,
    KIND,
    degOf,
    rise,
    height: (I, x, y) => Math.max(0, lands[I.st].height(x, y)),
  }
}
