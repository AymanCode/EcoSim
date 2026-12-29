// One small 3D painter shared by Small worlds and Whose land. No library: WebGL2, a handful of unit shapes, soft sun shadows.
import { RM } from './core.js'
import { cv, now } from './kit.js'
import { on, onClose, watchSize } from './lease.js'

export let GX = null
export const bootGX = () => {
  GX = build()
  onClose(() => { GX = null })
}
const build = () => {
  const canvas = document.createElement('canvas')
  canvas.id = 'gl'
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none'
  cv.before(canvas)
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  })
  if (!gl) return null
  onClose(() => {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    canvas.remove()
  })
  const F32 = Float32Array,
    sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
    dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len = (a) => Math.hypot(a[0], a[1], a[2]),
    norm = (a) => {
      const l = len(a) || 1
      return [a[0] / l, a[1] / l, a[2] / l]
    },
    mixv = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
  const _c = new Map(),
    rgb = (h) => {
      if (typeof h !== 'string') return h
      let c = _c.get(h)
      if (!c) {
        if (h[0] === '#') {
          const v = parseInt(h.slice(1, 7), 16)
          c = [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
        } else
          c = h
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map((v) => v / 255)
        _c.set(h, c)
      }
      return c
    }
  // 4x4, column major
  const mm = (a, b, o = new F32(16)) => {
      for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++) {
          let s = 0
          for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]
          o[c * 4 + r] = s
        }
      return o
    },
    tf = (m, p) => {
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
      return [
        (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w,
        (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w,
        (m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]) / w,
        w,
      ]
    }
  // The same 16 numbers are written over each time, so the result is only good until the next call.
  const bas_ = new F32(16)
  const basis = (x, y, z, o) => {
    for (let i = 0; i < 3; i++) {
      bas_[i * 4] = x[i]
      bas_[i * 4 + 1] = y[i]
      bas_[i * 4 + 2] = z[i]
    }
    bas_[12] = -dot(x, o)
    bas_[13] = -dot(y, o)
    bas_[14] = -dot(z, o)
    bas_[15] = 1
    return bas_
  }
  // rotations as quaternions [x,y,z,w]
  const quat = (ax, a) => {
      const s = Math.sin(a / 2),
        n = norm(ax)
      return [n[0] * s, n[1] * s, n[2] * s, Math.cos(a / 2)]
    },
    qm = (a, b) => [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ],
    qn = (q) => {
      const l = Math.hypot(...q)
      return q.map((v) => v / l)
    },
    slerp = (a, b, u) => {
      let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
      if (d < 0) {
        b = b.map((v) => -v)
        d = -d
      }
      if (d > 0.9995) return qn(a.map((v, i) => v + (b[i] - v) * u))
      const t = Math.acos(d),
        s = Math.sin(t),
        p = Math.sin((1 - u) * t) / s,
        r = Math.sin(u * t) / s
      return a.map((v, i) => v * p + b[i] * r)
    },
    qr = (q, v) => {
      const u = [q[0], q[1], q[2]],
        t = mul(cross(u, v), 2)
      return add(add(v, t, q[3]), cross(u, t))
    },
    qi = (q) => [-q[0], -q[1], -q[2], q[3]],
    qmat = (q, s = 1) => {
      const [x, y, z, w] = q
      return new F32([
        (1 - 2 * (y * y + z * z)) * s,
        2 * (x * y + z * w) * s,
        2 * (x * z - y * w) * s,
        0,
        2 * (x * y - z * w) * s,
        (1 - 2 * (x * x + z * z)) * s,
        2 * (y * z + x * w) * s,
        0,
        2 * (x * z + y * w) * s,
        2 * (y * z - x * w) * s,
        (1 - 2 * (x * x + y * y)) * s,
        0,
        0,
        0,
        0,
        1,
      ])
    }
  // the rotation that puts three given axes onto x, y, z
  const qFrom = (x, y, z) => {
    const m = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]],
      t = m[0] + m[4] + m[8]
    let q
    if (t > 0) {
      const s = Math.sqrt(t + 1) * 2
      q = [(m[5] - m[7]) / s, (m[6] - m[2]) / s, (m[1] - m[3]) / s, s / 4]
    } else if (m[0] > m[4] && m[0] > m[8]) {
      const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2
      q = [s / 4, (m[1] + m[3]) / s, (m[6] + m[2]) / s, (m[5] - m[7]) / s]
    } else if (m[4] > m[8]) {
      const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2
      q = [(m[1] + m[3]) / s, s / 4, (m[5] + m[7]) / s, (m[6] - m[2]) / s]
    } else {
      const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2
      q = [(m[6] + m[2]) / s, (m[5] + m[7]) / s, s / 4, (m[1] - m[3]) / s]
    }
    return qn(q)
  }

  // ---- unit shapes: position, normal
  const shapes = {}
  const flat = (tri) => {
      const o = []
      for (let i = 0; i < tri.length; i += 3) {
        const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]],
          n = norm(cross(sub(b, a), sub(c, a)))
        for (const p of [a, b, c]) o.push(...p, ...n)
      }
      return o
    },
    quad4 = (a, b, c, d) => [a, b, c, a, c, d]
  {
    const X = 0.5,
      b = [
        [-X, 0, X],
        [X, 0, X],
        [X, 0, -X],
        [-X, 0, -X],
        [-X, 1, X],
        [X, 1, X],
        [X, 1, -X],
        [-X, 1, -X],
      ]
    shapes.box = flat([
      ...quad4(b[0], b[1], b[5], b[4]),
      ...quad4(b[1], b[2], b[6], b[5]),
      ...quad4(b[2], b[3], b[7], b[6]),
      ...quad4(b[3], b[0], b[4], b[7]),
      ...quad4(b[4], b[5], b[6], b[7]),
    ])
    const r0 = [0, 1, X],
      r1 = [0, 1, -X]
    shapes.roof = flat([b[0], b[1], r0, b[2], b[3], r1, ...quad4(b[1], b[2], r1, r0), ...quad4(b[3], b[0], r0, r1)])
    const t = [0, 1, 0]
    shapes.hip = flat([b[0], b[1], t, b[1], b[2], t, b[2], b[3], t, b[3], b[0], t])
    shapes.saw = flat([
      b[0],
      b[1],
      [X, 1, X],
      b[2],
      b[3],
      [X, 1, -X],
      ...quad4(b[1], b[2], [X, 1, -X], [X, 1, X]),
      ...quad4(b[3], b[0], [X, 1, X], [X, 1, -X]),
    ])
    shapes.slab = flat([...quad4([-X, 0, X], [X, 0, X], [X, 0, -X], [-X, 0, -X])])
    shapes.wall = flat([...quad4([-X, 0, 0], [X, 0, 0], [X, 1, 0], [-X, 1, 0])])
    const ring = (n, r0, r1, cap, smooth) => {
      const o = []
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28319,
          b_ = ((i + 1) / n) * 6.28319,
          P = (t, r, y) => [Math.sin(t) * r, y, Math.cos(t) * r],
          N = (t) => norm([Math.sin(t), r0 - r1, Math.cos(t)]),
          p = [P(a, r0, 0), P(b_, r0, 0), P(b_, r1, 1), P(a, r1, 1)],
          n_ = [N(a), N(b_), N(b_), N(a)]
        for (const j of [0, 1, 2, 0, 2, 3]) o.push(...p[j], ...n_[j])
        if (cap && r1) for (const q of [P(a, r1, 1), P(b_, r1, 1), [0, 1, 0]]) o.push(...q, 0, 1, 0)
      }
      return o
    }
    shapes.cyl = ring(12, 0.5, 0.5, 1)
    shapes.cone = ring(9, 0.5, 0.02, 0)
    shapes.taper = ring(10, 0.5, 0.34, 1)
    const ball = (sub_, low, jitter) => {
      const g = (1 + Math.sqrt(5)) / 2
      let v = [
          [-1, g, 0],
          [1, g, 0],
          [-1, -g, 0],
          [1, -g, 0],
          [0, -1, g],
          [0, 1, g],
          [0, -1, -g],
          [0, 1, -g],
          [g, 0, -1],
          [g, 0, 1],
          [-g, 0, -1],
          [-g, 0, 1],
        ].map(norm),
        f = [
          [0, 11, 5],
          [0, 5, 1],
          [0, 1, 7],
          [0, 7, 10],
          [0, 10, 11],
          [1, 5, 9],
          [5, 11, 4],
          [11, 10, 2],
          [10, 7, 6],
          [7, 1, 8],
          [3, 9, 4],
          [3, 4, 2],
          [3, 2, 6],
          [3, 6, 8],
          [3, 8, 9],
          [4, 9, 5],
          [2, 4, 11],
          [6, 2, 10],
          [8, 6, 7],
          [9, 8, 1],
        ].map((t) => t.map((i) => v[i]))
      for (let s = 0; s < sub_; s++)
        f = f.flatMap(([a, b, c]) => {
          const p = norm(add(a, b)),
            q = norm(add(b, c)),
            r = norm(add(c, a))
          return [
            [a, p, r],
            [p, b, q],
            [r, q, c],
            [p, q, r],
          ]
        })
      if (jitter) {
        const J = (p) => {
          const n = Math.sin(p[0] * 37.1 + p[1] * 91.7 + p[2] * 53.3) * 4375.5,
            k = 1 + (n - Math.floor(n) - 0.5) * jitter
          return mul(p, k)
        }
        return flat(f.flatMap((t) => t.map((p) => mul(J(p), 0.5))))
      }
      return f.flatMap((t) => t.flatMap((p) => [p[0] * 0.5, p[1] * 0.5, p[2] * 0.5, ...p]))
    }
    shapes.ico = ball(0)
    shapes.ball = ball(1)
    shapes.orb = ball(1)
    shapes.puff = ball(1, 0, 0.16)
    shapes.rock = ball(1, 0, 0.5)
    shapes.dome = ball(2).slice()
    for (let i = 0; i < shapes.dome.length; i += 6) {
      if (shapes.dome[i + 1] < 0) {
        shapes.dome[i + 1] = 0
      }
      shapes.dome[i + 1] *= 2
    }
  }
  // a clump of standing corn: thin stalks with heavy heads, all in one unit box
  {
    const o = []
    for (let i = 0; i < 8; i++) {
      const h = (n) => {
          const v = Math.sin(i * 12.9 + n * 78.2) * 4375.5
          return v - Math.floor(v)
        },
        x = ((i % 4) + 0.5 + (h(1) - 0.5) * 0.7) / 4 - 0.5,
        z = ((i >> 2) + 0.5 + (h(2) - 0.5) * 0.7) / 2 - 0.5,
        y = 0.74 + h(3) * 0.26,
        lx = (h(4) - 0.5) * 0.16,
        r = 0.042,
        t = [x + lx, y, z],
        b = [x, 0, z],
        m = y - 0.42,
        c = [x + lx * 0.8, m + 0.2, z],
        q = [x + lx * 0.5, m, z]
      o.push(...quad4([b[0] - 0.02, 0, z], [b[0] + 0.02, 0, z], [c[0] + 0.02, m + 0.02, z], [c[0] - 0.02, m + 0.02, z]))
      const R = [
        [c[0] - r, c[1], z - r * 1.7],
        [c[0] + r, c[1], z - r * 1.7],
        [c[0] + r, c[1], z + r * 1.7],
        [c[0] - r, c[1], z + r * 1.7],
      ]
      for (let j = 0; j < 4; j++) o.push(R[(j + 1) % 4], R[j], t, R[j], R[(j + 1) % 4], q)
    }
    shapes.corn = flat(o)
  }
  const KINDS = Object.keys(shapes),
    shapeBuf = gl.createBuffer(),
    range = {}
  {
    let n = 0,
      all = []
    for (const k of KINDS) {
      range[k] = [n / 6, shapes[k].length / 6]
      all.push(...shapes[k])
      n += shapes[k].length
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuf)
    gl.bufferData(gl.ARRAY_BUFFER, new F32(all), gl.STATIC_DRAW)
  }

  // ---- shaders
  const SH = 2048,
    LIGHT = `
uniform vec3 uSun,uSunC,uAmbS,uAmbG,uEye,uFogC;uniform vec4 uFog;uniform float uGlobe,uLens,uNight;uniform mat4 uSM;uniform highp sampler2DShadow uSh;uniform float uShOn;
float shade(vec3 p,vec3 n){if(uShOn<.5)return 1.;vec3 q=(uSM*vec4(p+n*.045,1.)).xyz*.5+.5;if(q.x<.004||q.y<.004||q.x>.996||q.y>.996||q.z>1.)return 1.;q.z-=.0012;float t=1.1/float(textureSize(uSh,0).x);if(uShOn<1.5)return texture(uSh,q);return (texture(uSh,q)*2.+texture(uSh,q+vec3(t,t,0))+texture(uSh,q+vec3(-t,t,0))+texture(uSh,q+vec3(t,-t,0))+texture(uSh,q+vec3(-t,-t,0)))/6.;}
vec3 upAt(vec3 p){return uGlobe>.5?normalize(p):vec3(0,1,0);}
float dayAt(vec3 up){return (uGlobe>.5?smoothstep(-.3,.28,dot(up,uSun)):1.)*(1.-uNight);}
vec3 lit(vec3 base,vec3 n,vec3 p,float ao,float keep){vec3 up=upAt(p);float day=dayAt(up),d=smoothstep(-.08,.9,dot(n,uSun)),s=shade(p,n);vec3 amb=mix(uAmbG,uAmbS,dot(n,up)*.5+.5)*mix(.52,1.,day);
 vec3 c=base*(amb*ao+uSunC*d*s*day);float g=dot(c,vec3(.3,.55,.15));c=mix(c,mix(vec3(g),c,.45)*vec3(.46,.5,.55),uLens*(1.-keep));float f=smoothstep(uFog.x,uFog.y,distance(uEye,p))*uFog.z;return mix(c,uFogC,f*mix(.45,1.,day));}`,
    VS = `#version 300 es
precision highp float;layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec4 i0;layout(location=3)in vec4 i1;layout(location=4)in vec4 i2;layout(location=5)in vec4 iC;layout(location=6)in vec4 iE;
uniform mat4 uVP,uM;uniform float uT;out vec3 vP,vN,vC;out float vY;out vec4 vE;
void main(){vec3 p=aP;if(iE.z>0.){float s=sin(uT*1.6+i0.w*2.1+i2.w*1.7)*.035*iE.z*p.y;p.x+=s;}vec3 w=vec3(dot(i0.xyz,p)+i0.w,dot(i1.xyz,p)+i1.w,dot(i2.xyz,p)+i2.w);vec3 c0=vec3(i0.x,i1.x,i2.x),c1=vec3(i0.y,i1.y,i2.y),c2=vec3(i0.z,i1.z,i2.z);
 vec3 n=c0*aN.x/max(dot(c0,c0),1e-6)+c1*aN.y/max(dot(c1,c1),1e-6)+c2*aN.z/max(dot(c2,c2),1e-6);vec4 q=uM*vec4(w,1.);vP=q.xyz;vN=mat3(uM)*n;vC=iC.rgb;vY=aP.y;vE=vec4(iC.w,iE.x,iE.y,iE.w);gl_Position=uVP*q;}`,
    FS = `#version 300 es
precision highp float;in vec3 vP,vN,vC;in float vY;in vec4 vE;out vec4 o;uniform vec4 uCut;${LIGHT}
void main(){float rg=0.;if(uCut.w>.01){vec3 d=uCut.xyz-uEye;float L=length(d);d/=L;vec3 k=vP-uEye;float t=dot(k,d);if(t<L-.14){float r=length(k-d*t)/(uCut.w*mix(.8,1.,t/L));if(r<1.)discard;rg=1.-smoothstep(1.03,1.06,r);}}vec3 n=normalize(vN);vec3 b=vC;float e=vE.x,ao=mix(.74,1.,smoothstep(-.05,.55,vY));if(e>.001&&e<=1.)b=mix(vC,vec3(.19,.26,.33),.7);vec3 c=lit(b,n,vP,ao,vE.y);
 if(e>.001&&e<=1.){float nt=1.-dayAt(upAt(vP));c=mix(c,vC*1.12,e*mix(.18,1.,smoothstep(.15,.75,nt))*mix(1.,.5+.5*vE.y,uLens));}else if(e>1.)c=mix(c,vC,min(1.,e-1.)*mix(1.,vE.y,uLens));
 c=mix(c,vec3(1.,.96,.86),rg);o=vec4(c,1.)*vE.z;}`,
    DV = `#version 300 es
precision highp float;layout(location=0)in vec3 aP;layout(location=2)in vec4 i0;layout(location=3)in vec4 i1;layout(location=4)in vec4 i2;uniform mat4 uVP,uM;void main(){gl_Position=uVP*(uM*vec4(dot(i0.xyz,aP)+i0.w,dot(i1.xyz,aP)+i1.w,dot(i2.xyz,aP)+i2.w,1.));}`,
    DF = `#version 300 es
precision highp float;void main(){}`,
    // pictures on flat cards: people and painted signs
    SV = `#version 300 es
precision highp float;layout(location=0)in vec3 aP;layout(location=2)in vec4 i0;layout(location=3)in vec4 i1;layout(location=4)in vec4 i2;layout(location=5)in vec4 iC;layout(location=6)in vec4 iE;uniform mat4 uVP,uM;out vec3 vP,vN;out vec2 vU;out vec4 vE;
void main(){vec4 q=uM*vec4(dot(i0.xyz,aP)+i0.w,dot(i1.xyz,aP)+i1.w,dot(i2.xyz,aP)+i2.w,1.);vP=q.xyz;vN=mat3(uM)*vec3(i0.y,i1.y,i2.y);vU=vec2(mix(iC.x,iC.z,aP.x+.5),mix(iC.w,iC.y,aP.y));vE=iE;gl_Position=uVP*q;
 // The clickable health marks sit over roofs, in the same order as their hit targets.
 if(iE.x>1.5)gl_Position.z=0.;}`,
    SF = `#version 300 es
precision highp float;in vec3 vP,vN;in vec2 vU;in vec4 vE;out vec4 o;uniform sampler2D uTex;${LIGHT}
void main(){vec4 t=texture(uTex,vU,-.9);if(t.a<.06)discard;
 // A health symbol already carries its final colour, even at night.
 if(vE.x>1.5){o=t*vE.w;return;}
 vec3 b=t.rgb/max(t.a,.01);vec3 n=normalize(vN);vec3 c=lit(b,normalize(n*.7+uSun),vP+upAt(vP)*.25,1.,vE.y);c=mix(c,b,.3*(1.-uLens*(1.-vE.y)));float nt=1.-dayAt(upAt(vP));c=mix(c,b*.9,.32*nt+vE.x);o=vec4(c,1.)*t.a*vE.w;}`,
    // stars and the glow of the air round a globe
    AV = `#version 300 es
precision highp float;layout(location=0)in vec3 aP;out vec2 q;void main(){q=vec2(aP.x*2.,aP.y*2.-1.);gl_Position=vec4(q,.9999,1.);}`,
    AF = `#version 300 es
precision highp float;in vec2 q;out vec4 o;uniform vec3 uEye,uX,uY,uZ,uAir,uSun,uC;uniform vec4 uL;uniform float uR,uA;void main(){vec3 d=normalize(uX*(q.x-uL.x)*uL.z+uY*(q.y-uL.y)*uL.w-uZ);vec3 e=uEye-uC;float b=dot(e,d);vec3 m=e-d*b;float r=length(m);if(b>0.)discard;float g=r>uR*.97?exp(-(r-uR)/(uR*.085)):1.;float s=smoothstep(-.75,.8,dot(normalize(m),uSun));float a=clamp(g,0.,1.)*mix(.16,.85,s)*uA;o=vec4(uAir*a,a*.55);}`
  // The graphics card builds a program by itself, and only waits for us when we ask about it. So nothing is asked until
  // the program is first used: one that is made a few pictures ahead costs no pause.
  const later = gl.getExtension('KHR_parallel_shader_compile')
  const prog = (v, f) => {
    const p = gl.createProgram(),
      parts = []
    for (const [t, s] of [
      [gl.VERTEX_SHADER, v],
      [gl.FRAGMENT_SHADER, f],
    ]) {
      const h = gl.createShader(t)
      gl.shaderSource(h, s)
      gl.compileShader(h)
      parts.push(h)
      gl.attachShader(p, h)
    }
    gl.linkProgram(p)
    let u = null
    const list = [] // the same, in a row: [name, place, type]
    const ask = () => {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        for (const h of parts)
          if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) console.error('shader ' + gl.getShaderInfoLog(h))
        throw new Error('WebGL link failed: ' + gl.getProgramInfoLog(p))
      }
      u = {}
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
      for (let i = 0; i < n; i++) {
        const a = gl.getActiveUniform(p, i)
        u[a.name] = [gl.getUniformLocation(p, a.name), a.type]
        list.push([a.name, ...u[a.name]])
      }
    }
    return {
      p,
      get u() {
        if (!u) ask()
        return u
      },
      // without the extension there is no way to know, and waiting would not help
      done: () => !!u || !later || gl.getProgramParameter(p, later.COMPLETION_STATUS_KHR),
      set(o) {
        if (!u) ask()
        for (let i = 0; i < list.length; i++) {
          const z = list[i],
            v = o[z[0]]
          if (v === undefined) continue
          switch (z[2]) {
            case gl.FLOAT:
              gl.uniform1f(z[1], v)
              break
            case gl.FLOAT_VEC2:
              gl.uniform2fv(z[1], v)
              break
            case gl.FLOAT_VEC3:
              gl.uniform3fv(z[1], v)
              break
            case gl.FLOAT_VEC4:
              gl.uniform4fv(z[1], v)
              break
            case gl.FLOAT_MAT4:
              gl.uniformMatrix4fv(z[1], false, v)
              break
            default:
              gl.uniform1i(z[1], v)
          }
        }
      },
    }
  }
  const Obj = prog(VS, FS),
    Dep = prog(DV, DF),
    Spr = prog(SV, SF),
    Air = prog(AV, AF)
  const shTex = gl.createTexture(),
    shFb = gl.createFramebuffer()
  gl.bindTexture(gl.TEXTURE_2D, shTex)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SH, SH)
  for (const [a, b] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
    [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
  ])
    gl.texParameteri(gl.TEXTURE_2D, a, b)
  gl.bindFramebuffer(gl.FRAMEBUFFER, shFb)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shTex, 0)
  gl.drawBuffers([gl.NONE])
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)

  // ---- a bag of shapes, 20 numbers each: 3x4 placement, colour + glow, keep / fade / sway / spare
  const N = 20
  let I4 = [0, 1, 0]
  class Bag {
    constructor(kinds, root) {
      this.m = {}
      this.kinds = kinds || KINDS
      this.N = root ? 24 : 20
    }
    get(k) {
      return (this.m[k] ||= { a: new F32(this.N * 64), n: 0, b: gl.createBuffer(), v: null, cap: 0 })
    }
    clear() {
      for (const k in this.m) this.m[k].n = 0
      return this
    }
    // F: { o, x, y, z } a place to stand. The shape goes at (px,py,pz) in it, sized (sx,sy,sz), turned by ry (about up), then rx, rz.
    put(k, F, px, py, pz, sx, sy, sz, col, ry = 0, opt) {
      const m = this.get(k),
        N = this.N
      if ((m.n + 1) * N > m.a.length) {
        const a = new F32(m.a.length * 2)
        a.set(m.a)
        m.a = a
      }
      const a = m.a,
        i = m.n++ * N,
        { x, y, z, o } = F,
        X0 = x[0],
        X1 = x[1],
        X2 = x[2],
        Y0 = y[0],
        Y1 = y[1],
        Y2 = y[2],
        Z0 = z[0],
        Z1 = z[1],
        Z2 = z[2],
        rx = opt ? opt.rx : 0,
        rz = opt ? opt.rz : 0
      a[i + 3] = o[0] + X0 * px + Y0 * py + Z0 * pz
      a[i + 7] = o[1] + X1 * px + Y1 * py + Z1 * pz
      a[i + 11] = o[2] + X2 * px + Y2 * py + Z2 * pz
      if (!ry && !rx && !rz) {
        // most things stand straight
        a[i] = X0 * sx
        a[i + 1] = Y0 * sy
        a[i + 2] = Z0 * sz
        a[i + 4] = X1 * sx
        a[i + 5] = Y1 * sy
        a[i + 6] = Z1 * sz
        a[i + 8] = X2 * sx
        a[i + 9] = Y2 * sy
        a[i + 10] = Z2 * sz
      } else {
        const c = Math.cos(ry),
          s = Math.sin(ry)
        let ax = c,
          ay = 0,
          az = -s,
          bx = 0,
          by = 1,
          bz = 0,
          cx = s,
          cy = 0,
          cz = c
        if (rx) {
          const u = Math.cos(rx),
            v = Math.sin(rx),
            nx = bx * u + cx * v,
            ny = by * u + cy * v,
            nz = bz * u + cz * v
          cx = cx * u - bx * v
          cy = cy * u - by * v
          cz = cz * u - bz * v
          bx = nx
          by = ny
          bz = nz
        }
        if (rz) {
          const u = Math.cos(rz),
            v = Math.sin(rz),
            nx = ax * u + bx * v,
            ny = ay * u + by * v,
            nz = az * u + bz * v
          bx = bx * u - ax * v
          by = by * u - ay * v
          bz = bz * u - az * v
          ax = nx
          ay = ny
          az = nz
        }
        a[i] = (X0 * ax + Y0 * ay + Z0 * az) * sx
        a[i + 1] = (X0 * bx + Y0 * by + Z0 * bz) * sy
        a[i + 2] = (X0 * cx + Y0 * cy + Z0 * cz) * sz
        a[i + 4] = (X1 * ax + Y1 * ay + Z1 * az) * sx
        a[i + 5] = (X1 * bx + Y1 * by + Z1 * bz) * sy
        a[i + 6] = (X1 * cx + Y1 * cy + Z1 * cz) * sz
        a[i + 8] = (X2 * ax + Y2 * ay + Z2 * az) * sx
        a[i + 9] = (X2 * bx + Y2 * by + Z2 * bz) * sy
        a[i + 10] = (X2 * cx + Y2 * cy + Z2 * cz) * sz
      }
      const q = i + 12
      if (!opt) {
        const C = rgb(col)
        a[q] = C[0]
        a[q + 1] = C[1]
        a[q + 2] = C[2]
        a[q + 3] = 0
        a[q + 4] = this.keep ?? 0
        a[q + 5] = 1
        a[q + 6] = 0
        a[q + 7] = 1
      } else {
        const uv = opt.uv,
          C = uv || rgb(col)
        a[q] = C[0]
        a[q + 1] = C[1]
        a[q + 2] = C[2]
        a[q + 3] = uv ? C[3] : opt.e || 0
        a[q + 4] = uv ? opt.e || 0 : (opt.keep ?? this.keep ?? 0)
        a[q + 5] = uv ? (opt.keep ?? this.keep ?? 0) : (opt.a ?? 1)
        a[q + 6] = opt.sway || 0
        a[q + 7] = opt.w ?? opt.a ?? 1
      }
      if (N === 24) {
        a[q + 8] = o[0]
        a[q + 9] = o[1]
        a[q + 10] = o[2]
        a[q + 11] = F.who
      }
    }
    send() {
      const N = this.N
      for (const k in this.m) {
        const m = this.m[k]
        if (!m.v) {
          m.v = gl.createVertexArray()
          gl.bindVertexArray(m.v)
          gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuf)
          for (const [l, o] of [
            [0, 0],
            [1, 12],
          ]) {
            gl.enableVertexAttribArray(l)
            gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o)
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, m.b)
          for (let l = 0; l < N / 4; l++) {
            gl.enableVertexAttribArray(2 + l)
            gl.vertexAttribPointer(2 + l, 4, gl.FLOAT, false, N * 4, l * 16)
            gl.vertexAttribDivisor(2 + l, 1)
          }
          gl.bindVertexArray(null)
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, m.b)
        if (m.cap < m.a.length) {
          m.cap = m.a.length
          gl.bufferData(gl.ARRAY_BUFFER, m.cap * 4, gl.DYNAMIC_DRAW)
        }
        if (m.n) gl.bufferSubData(gl.ARRAY_BUFFER, 0, m.a, 0, m.n * N)
      }
      return this
    }
    draw(part = 1, swap) {
      for (const k in this.m) {
        const m = this.m[k],
          n = part < 1 ? Math.ceil(m.n * part) : m.n,
          g = range[swap?.[k] || k]
        if (!n || !m.v) continue
        gl.bindVertexArray(m.v)
        gl.drawArraysInstanced(gl.TRIANGLES, g[0], g[1], n)
      }
    }
    get count() {
      let n = 0
      for (const k in this.m) n += (this.m[k].n * range[k][1]) / 3
      return n
    }
  }
  // ---- a ground made of any triangles: position, normal and eight free numbers per corner
  class Ground {
    constructor(frag, vary = '') {
      this.p = prog(
        `#version 300 es
precision highp float;layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec4 aA;layout(location=3)in vec4 aB;uniform mat4 uVP,uM;out vec3 vP,vN,vL;out vec4 vA,vB;void main(){vec4 q=uM*vec4(aP,1.);vP=q.xyz;vL=aP;vN=mat3(uM)*aN;vA=aA;vB=aB;gl_Position=uVP*q;}`,
        `#version 300 es
precision highp float;in vec3 vP,vN,vL;in vec4 vA,vB;out vec4 o;uniform float uT;${LIGHT}
uniform sampler2D uNz;float vn(vec3 p){vec2 q=p.xz+p.y*vec2(3.1,1.7),i=floor(q),f=fract(q);f=f*f*(3.-2.*f);return texture(uNz,(i+f+.5)/256.).r;}
${frag}`,
      )
    }
    mesh(verts, idx) {
      const v = gl.createVertexArray(),
        b = gl.createBuffer(),
        e = idx.map(() => gl.createBuffer())
      gl.bindVertexArray(v)
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
      ;[
        [0, 3, 0],
        [1, 3, 12],
        [2, 4, 24],
        [3, 4, 40],
      ].forEach(([l, n, o]) => {
        gl.enableVertexAttribArray(l)
        gl.vertexAttribPointer(l, n, gl.FLOAT, false, 56, o)
      })
      idx.forEach((x, i) => {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e[i])
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, x, gl.STATIC_DRAW)
      })
      gl.bindVertexArray(null)
      return {
        v,
        e,
        n: idx.map((x) => x.length),
        draw(l) {
          gl.bindVertexArray(v)
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e[l])
          gl.drawElements(gl.TRIANGLES, this.n[l], gl.UNSIGNED_INT, 0)
        },
      }
    }
  }
  const picture = (w, h) => {
    const o = document.createElement('canvas')
    o.width = w
    o.height = h
    const c = o.getContext('2d'),
      t = gl.createTexture()
    return {
      o,
      c,
      w,
      h,
      t,
      send(mip = true) {
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, t)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, o)
        if (mip) gl.generateMipmap(gl.TEXTURE_2D)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      },
    }
  }

  // ---- camera: look at L from distance d, raised by el, turned by az; L lands on the screen point (ax, ay) with s pixels to one unit
  let W = 1,
    H = 1,
    D = 1,
    quality = 1,
    turned = true // the window has another size than the one read last
  const turn_ = () => (turned = true)
  on(window, 'resize', turn_)
  watchSize(canvas, turn_)
  const P_ = new F32(16) // for the camera, written over each time
  const size = () => {
    D = Math.min(devicePixelRatio || 1, 2) * quality
    // asking the page for its size makes it lay out everything that changed, so it is only asked when it has to be
    if (turned || W <= 1 || H <= 1) {
      W = innerWidth
      H = innerHeight
      turned = false
    }
    const w = Math.round(W * D),
      h = Math.round(H * D)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
  }
  const camera = (c) => {
    const e = [Math.sin(c.az || 0) * Math.cos(c.el), Math.sin(c.el), Math.cos(c.az || 0) * Math.cos(c.el)],
      eye = add(c.L, e, c.d),
      z = e,
      x = norm(cross([0, 1, 0], z)),
      y = cross(z, x),
      f = c.s * c.d,
      n = c.near || Math.max(0.4, c.d * 0.08),
      far = c.d + (c.far || 40),
      P = P_
    P[0] = (2 * f) / W
    P[5] = (2 * f) / H
    P[8] = -((2 * c.ax) / W - 1)
    P[9] = -(1 - (2 * c.ay) / H)
    P[10] = -(far + n) / (far - n)
    P[11] = -1
    P[14] = (-2 * far * n) / (far - n)
    const VP = mm(P, basis(x, y, z, eye))
    return {
      ...c,
      eye,
      x,
      y,
      z,
      VP,
      L4: [(2 * c.ax) / W - 1, 1 - (2 * c.ay) / H, W / 2 / f, H / 2 / f],
      px(p) {
        const q = tf(VP, p)
        return [((q[0] + 1) / 2) * W, ((1 - q[1]) / 2) * H, q[3]]
      },
      scale(p) {
        return f / tf(VP, p)[3]
      },
    }
  }
  // Draw one thing: { cam, M, q, ground, mesh, lod, bags, sprites, tex, light, clip:[x0,y0,x1,y1] in px }
  let started = false
  // A little less sharp when a device can't keep up, but only if that truly helps. Each kind of view learns its own.
  let tl = 0,
    ts = [],
    kind = '',
    trial = null,
    stuck = false
  const kept = {},
    pace = (k) => {
      if (k === kind) return
      kind = k
      quality = kept[k] || 1
      ts = []
      trial = null
      stuck = false
    },
    begin = () => {
      const tn = performance.now()
      if (tl && tn - tl < 400) ts.push(tn - tl)
      tl = tn
      if (ts.length > 50) {
        const m = ts.slice(8).sort((a, b) => a - b)[21]
        ts = []
        if (trial) {
          if (m > trial.m * 0.87) {
            quality = trial.q
            stuck = true
          }
          kept[kind] = quality
          trial = null
        } else if (m > 23 && quality > 0.55 && !stuck) {
          trial = { m, q: quality }
          quality = Math.max(0.5, quality * 0.83)
        }
      }
      size()
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.disable(gl.SCISSOR_TEST)
      gl.clearColor(0, 0, 0, 0)
      gl.clearDepth(1)
      gl.depthMask(true)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      started = true
    }
  const noiseTex = gl.createTexture()
  {
    const a = new Uint8Array(65536)
    let z = 7
    for (let i = 0; i < 65536; i++) {
      z = (Math.imul(z, 1664525) + 1013904223) >>> 0
      a[i] = z >>> 24
    }
    gl.bindTexture(gl.TEXTURE_2D, noiseTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, a)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  }
  const shade = (n) => {
    const t = gl.createTexture(),
      f = gl.createFramebuffer()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, n, n)
    for (const [a, b] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
      [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
    ])
      gl.texParameteri(gl.TEXTURE_2D, a, b)
    gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0)
    gl.drawBuffers([gl.NONE])
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return { t, f, n, key: null, M: new F32(16) }
  }
  // Two pictures painted in one go by a full-screen formula: what the ground looks like, and whose it is.
  class Plan {
    // starts building the program, so it is ready by the time the first ground is painted
    static warm(frag) {
      Plan.p ||= prog(
        `#version 300 es
precision highp float;layout(location=0)in vec3 aP;out vec2 vQ;void main(){vQ=vec2(aP.x*2.,aP.y*2.-1.);gl_Position=vec4(vQ,0.,1.);}`,
        frag,
      )
    }
    constructor(n, frag) {
      this.n = n
      Plan.warm(frag)
      const mk = (mip) => {
        const t = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, t)
        gl.texStorage2D(gl.TEXTURE_2D, mip ? Math.floor(Math.log2(n)) + 1 : 1, gl.RGBA8, n, n)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mip ? gl.LINEAR : gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        return t
      }
      this.a = mk(true)
      this.b = mk(false)
      this.f = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.a, 0)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.b, 0)
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }
    paint(U, V) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.f)
      gl.viewport(0, 0, this.n, this.n)
      gl.disable(gl.SCISSOR_TEST)
      gl.disable(gl.DEPTH_TEST)
      gl.disable(gl.BLEND)
      gl.useProgram(Plan.p.p)
      gl.activeTexture(gl.TEXTURE4)
      gl.bindTexture(gl.TEXTURE_2D, noiseTex)
      Plan.p.set(U)
      Plan.p.set(NZ)
      for (const k in V) {
        const u = Plan.p.u[k + '[0]']
        if (u && V[k].length) gl.uniform4fv(u[0], V[k])
      }
      drawWall()
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, this.a)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, canvas.width, canvas.height)
    }
  }
  const I4x4 = new F32([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    NZ = { uNz: 4 },
    A_ = { uA: 1 },
    // where the sun looks from, written over for each scene
    SP = new F32(16),
    SM_ = new F32(16)
  const scene = (s) => {
    const { cam, light: l } = s,
      M = s.M || I4x4,
      movers = s.movers,
      extra = s.extra,
      sh = s.shade,
      on = !!sh && s.shadow !== false,
      live = on && !s.still && sh.live,
      kept_ = on && sh.key === s.shKey && sh.key != null
    let SM = SM_
    if (kept_) SM = sh.M
    else {
      const x = norm(cross([0, 1, 0.01], l.sun)),
        y = cross(l.sun, x),
        r = s.shR || 12,
        ce = s.shC || [0, 0, 0],
        ds = s.shD || 40
      SP[0] = SP[5] = 1 / r
      SP[10] = -2 / ds
      SP[14] = -1
      SP[15] = 1
      mm(SP, basis(x, y, l.sun, add(ce, l.sun, ds / 2)), SM)
    }
    if (on) {
      if (!kept_) {
        sh.key = s.shKey
        sh.M.set(SM)
        gl.bindFramebuffer(gl.FRAMEBUFFER, sh.f)
        gl.disable(gl.SCISSOR_TEST)
        gl.viewport(0, 0, sh.n, sh.n)
        gl.depthMask(true)
        gl.clear(gl.DEPTH_BUFFER_BIT)
        gl.enable(gl.DEPTH_TEST)
        gl.disable(gl.BLEND)
        gl.disable(gl.CULL_FACE)
        gl.useProgram(Dep.p)
        Dep.set({ uVP: SM, uM: M })
        for (const b of s.bags) if (!b.noShadow) b.draw()
        if (extra) for (const d of extra) d({ uVP: SM, uT: now % 1000 }, true)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, canvas.width, canvas.height)
      }
      // what stands still keeps its shadow from one picture to the next; what moves is laid over a copy of it
      if (live) {
        gl.disable(gl.SCISSOR_TEST)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sh.f)
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, live.f)
        gl.blitFramebuffer(0, 0, sh.n, sh.n, 0, 0, sh.n, sh.n, gl.DEPTH_BUFFER_BIT, gl.NEAREST)
        gl.bindFramebuffer(gl.FRAMEBUFFER, live.f)
        gl.viewport(0, 0, sh.n, sh.n)
        gl.depthMask(true)
        gl.enable(gl.DEPTH_TEST)
        gl.disable(gl.BLEND)
        gl.disable(gl.CULL_FACE)
        gl.useProgram(Dep.p)
        Dep.set({ uVP: SM, uM: M })
        if (movers) {
          for (const b of movers) if (typeof b !== 'function' && !b.noShadow) b.draw()
          for (const d of movers) if (typeof d === 'function') d({ uVP: SM, uT: now % 1000 }, true)
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, canvas.width, canvas.height)
      }
    }
    if (s.clip) {
      const a = Math.round(s.clip[0] * D),
        b = Math.round(s.clip[1] * D),
        c_ = Math.round(s.clip[2] * D),
        d = Math.round(s.clip[3] * D)
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(a, canvas.height - d, Math.max(0, c_ - a), Math.max(0, d - b))
    } else gl.disable(gl.SCISSOR_TEST)
    gl.depthMask(true)
    if (s.fresh !== false) gl.clear(gl.DEPTH_BUFFER_BIT)
    const tex = (u, t) => {
      gl.activeTexture(gl.TEXTURE0 + u)
      gl.bindTexture(gl.TEXTURE_2D, t)
    }
    tex(0, live ? live.t : on ? sh.t : shTex)
    tex(4, noiseTex)
    if (s.map) {
      tex(2, s.map.a)
      tex(3, s.win ? s.win.a : s.map.a)
      tex(5, s.map.b)
    }
    const U = {
      uVP: cam.VP,
      uM: M,
      uT: RM ? 0 : now % 1000,
      uSun: l.sun,
      uSunC: l.sunC,
      uAmbS: l.ambS,
      uAmbG: l.ambG,
      uEye: cam.eye,
      uFogC: l.fogC || [0, 0, 0],
      uFog: l.fog || [0, 1, 0, 0],
      uGlobe: 0,
      uLens: s.lens || 0,
      uHealth: s.health ? 1 : 0,
      uNight: l.night || 0,
      uSM: SM,
      uSh: 0,
      uShOn: on ? (s.fine ? 2 : 1) : 0,
      uTex: 1,
      uMap: 2,
      uWin: 3,
      uNz: 4,
      uMeta: 5,
      uCut: [0, 0, 0, 0],
    }
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    const fade = s.a != null && s.a < 1
    if (fade) {
      gl.enable(gl.BLEND)
      gl.blendColor(s.a, s.a, s.a, s.a)
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA)
    }
    if (s.ground) {
      gl.useProgram(s.ground.p.p)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      A_.uA = s.a ?? 1
      s.ground.p.set(U)
      s.ground.p.set(A_)
      if (s.gu) s.ground.p.set(s.gu)
      s.mesh.draw(s.lod || 0)
      if (fade) gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA)
      else gl.disable(gl.BLEND)
    }
    if (s.bags.length || movers?.some((b) => typeof b !== 'function')) {
      gl.useProgram(Obj.p)
      Obj.set(U)
      for (const b of s.bags) b.draw()
      if (movers) for (const b of movers) if (typeof b !== 'function') b.draw()
    }
    if (extra) for (const d of extra) d(U, false)
    if (movers) for (const d of movers) if (typeof d === 'function') d(U, false)
    if (s.sprites) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      gl.useProgram(Spr.p)
      Spr.set(U)
      for (const [b, tx] of s.sprites) {
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, tx.t)
        b.draw()
      }
      gl.depthMask(true)
    }
    gl.disable(gl.SCISSOR_TEST)
  }
  const wallBag = new Bag()
  wallBag.put('wall', { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, 0, 0, 0, 1, 1, 1, '#ffffff')
  wallBag.send()
  const drawWall = () => wallBag.draw()
  return {
    pace,
    gl,
    canvas,
    program: prog,
    shade,
    Plan,
    warmPlan: Plan.warm,
    VSobj: VS,
    FSobj: FS,
    noiseTex,
    LIGHT,
    Bag,
    Ground,
    picture,
    camera,
    begin,
    scene,
    size,
    get D() {
      return D
    },
    set quality(v) {
      quality = v
    },
    get quality() {
      return quality
    },
    add,
    sub,
    mul,
    dot,
    cross,
    len,
    norm,
    mixv,
    rgb,
    quat,
    qm,
    qn,
    qr,
    qi,
    qmat,
    qFrom,
    slerp,
    tf,
  }
}
