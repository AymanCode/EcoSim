// Unpacks the readings of a recorded town.
export const Inflate = (() => {
  const LB = new Uint16Array([
      3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
    ]),
    LX = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]),
    DB = new Uint16Array([
      1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
      8193, 12289, 16385, 24577,
    ]),
    DX = new Uint8Array([0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]),
    ORDER = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15])

  const FAST_BITS = 9,
    FAST_SIZE = 1 << FAST_BITS,
    FAST_MASK = FAST_SIZE - 1
  const REV9 = new Uint16Array(FAST_SIZE)
  for (let i = 0; i < FAST_SIZE; i++) {
    let v = i,
      r = 0
    for (let b = 0; b < FAST_BITS; b++) {
      r = (r << 1) | (v & 1)
      v >>>= 1
    }
    REV9[i] = r
  }

  const tree = (L, len = L.length) => {
    const n = new Uint16Array(16),
      at = new Uint16Array(16),
      s = new Uint16Array(len),
      fast = new Uint32Array(FAST_SIZE)
    for (let i = 0; i < len; i++) n[L[i]]++
    n[0] = 0
    for (let i = 1; i < 16; i++) at[i] = at[i - 1] + n[i - 1]
    for (let i = 0; i < len; i++) {
      const l = L[i]
      if (l) s[at[l]++] = i
    }
    // Populate 9-bit O(1) lookup table for codes up to length 9 (bits reversed for LSB-first stream).
    let code = 0,
      idx = 0
    for (let l = 1; l <= FAST_BITS; l++) {
      const count = n[l],
        step = 1 << l,
        shift = FAST_BITS - l
      for (let k = 0; k < count; k++) {
        const entry = (l << 12) | s[idx++]
        for (let r = REV9[code] >>> shift; r < FAST_SIZE; r += step) fast[r] = entry
        code++
      }
      code <<= 1
    }
    return { n, s, fast }
  }

  // Fixed Huffman tables never change — build them once.
  const fixedLit = new Uint8Array(288)
  for (let i = 0; i < 288; i++) fixedLit[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8
  const FIXED_A = tree(fixedLit),
    FIXED_B = tree(new Uint8Array(30).fill(5))

  const hasFromBase64 = typeof Uint8Array.fromBase64 === 'function'
  const decodeBase64 = (b64) => {
    if (hasFromBase64) {
      const raw = Uint8Array.fromBase64(b64)
      const padded = new Uint8Array(raw.length + 4)
      padded.set(raw)
      return padded
    }
    const bin = atob(b64),
      len = bin.length,
      padded = new Uint8Array(len + 4)
    for (let i = 0; i < len; i++) padded[i] = bin.charCodeAt(i)
    return padded
  }

  return (b64, size) => {
    const src = decodeBase64(b64),
      srcLen = src.length - 4,
      bitLimit = srcLen * 8,
      out = new Uint8Array(size)
    if (srcLen < 2) throw new Error('Truncated recorded town stream')
    let pos = 16, // skip the zlib header
      o = 0
    // A DEFLATE code is at most 15 bits, even across a byte boundary.
    const bits = (n) => {
        if (pos + n > bitLimit) throw new Error('Truncated recorded town stream')
        const p = pos >>> 3
        const v = ((src[p] | (src[p + 1] << 8) | (src[p + 2] << 16)) >>> (pos & 7)) & ((1 << n) - 1)
        pos += n
        return v
      },
      sym = (t) => {
        if (pos >= bitLimit) throw new Error('Truncated recorded town stream')
        const p = pos >>> 3
        let code = (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16)) >>> (pos & 7)
        const v = t.fast[code & FAST_MASK]
        if (v !== 0) {
          pos += v >>> 12
          return v & 0xfff
        }
        let c = 0,
          f = 0,
          i = 0
        const tn = t.n
        for (let l = 1; l < 16; l++) {
          c |= code & 1
          code >>>= 1
          const count = tn[l]
          if (c - count < f) {
            pos += l
            if (pos > bitLimit) throw new Error('Truncated recorded town stream')
            return t.s[i + c - f]
          }
          i += count
          f = (f + count) << 1
          c <<= 1
        }
        throw new Error('Invalid Huffman code in recorded town')
      }
    let end = 0
    while (!end) {
      end = bits(1)
      const k = bits(2)
      if (k === 3) throw new Error('Invalid DEFLATE block in recorded town')
      if (!k) {
        const p = (pos + 7) >>> 3
        if (p + 4 > srcLen) throw new Error('Truncated recorded town stream')
        const n = src[p] | (src[p + 1] << 8)
        if (p + 4 + n > srcLen) throw new Error('Truncated recorded town stream')
        out.set(src.subarray(p + 4, p + 4 + n), o)
        o += n
        pos = (p + 4 + n) * 8
        continue
      }
      let A, B
      if (k === 1) {
        A = FIXED_A
        B = FIXED_B
      } else {
        const a = bits(5) + 257,
          b = bits(5) + 1,
          c = bits(4) + 4,
          l = new Uint8Array(19)
        for (let i = 0; i < c; i++) l[ORDER[i]] = bits(3)
        const T_ = tree(l, 19),
          L = new Uint8Array(a + b)
        for (let i = 0; i < a + b;) {
          const s = sym(T_)
          if (s < 16) L[i++] = s
          else {
            let v = 0,
              n
            if (s === 16) {
              v = L[i - 1]
              n = 3 + bits(2)
            } else n = s === 17 ? 3 + bits(3) : 11 + bits(7)
            while (n--) L[i++] = v
          }
        }
        A = tree(L, a)
        B = tree(L.subarray(a), b)
      }
      const fastA = A.fast,
        fastB = B.fast
      for (;;) {
        const p0 = pos >>> 3
        if (p0 >= srcLen) throw new Error('Truncated recorded town stream')
        const codeA = (src[p0] | (src[p0 + 1] << 8) | (src[p0 + 2] << 16)) >>> (pos & 7)
        const vA = fastA[codeA & FAST_MASK]
        let s
        if (vA !== 0) {
          pos += vA >>> 12
          s = vA & 0xfff
        } else {
          s = sym(A)
        }
        if (s < 256) out[o++] = s
        else if (s === 256) break
        else {
          const li = s - 257,
            lx = LX[li],
            n = LB[li] + (lx ? bits(lx) : 0)
          const p1 = pos >>> 3
          const codeB = (src[p1] | (src[p1 + 1] << 8) | (src[p1 + 2] << 16)) >>> (pos & 7)
          const vB = fastB[codeB & FAST_MASK]
          let d
          if (vB !== 0) {
            pos += vB >>> 12
            d = vB & 0xfff
          } else {
            d = sym(B)
          }
          const dx = DX[d],
            q = DB[d] + (dx ? bits(dx) : 0)
          if (q === 1) {
            out.fill(out[o - 1], o, o + n)
            o += n
          } else if (q >= n) {
            out.copyWithin(o, o - q, o - q + n)
            o += n
          } else {
            for (let i = 0; i < n; i++, o++) out[o] = out[o - q]
          }
        }
      }
    }
    return out
  }
})()
