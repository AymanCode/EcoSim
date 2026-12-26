// Unpacks the readings of a recorded town.
export const Inflate = (() => {
  const LB = [
      3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
    ],
    LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0],
    DB = [
      1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
      8193, 12289, 16385, 24577,
    ],
    DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
  const tree = (L) => {
    const n = new Uint16Array(16),
      at = new Uint16Array(16),
      s = new Uint16Array(L.length)
    for (const l of L) n[l]++
    n[0] = 0
    for (let i = 1; i < 16; i++) at[i] = at[i - 1] + n[i - 1]
    for (let i = 0; i < L.length; i++) if (L[i]) s[at[L[i]]++] = i
    return { n, s }
  }
  return (b64, size) => {
    const bin = atob(b64),
      src = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) src[i] = bin.charCodeAt(i)
    const out = new Uint8Array(size)
    let pos = 16, // skip the zlib header
      o = 0
    // A DEFLATE code is at most 15 bits, even across a byte boundary.
    const peek = () => {
        const p = pos >>> 3
        return (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16)) >>> (pos & 7)
      },
      bits = (n) => {
        const v = peek() & ((1 << n) - 1)
        pos += n
        return v
      },
      sym = (t) => {
        let code = peek(),
          c = 0,
          f = 0,
          i = 0
        for (let l = 1; l < 16; l++) {
          c |= code & 1
          code >>>= 1
          const n = t.n[l]
          if (c - n < f) {
            pos += l
            return t.s[i + c - f]
          }
          i += n
          f = (f + n) << 1
          c <<= 1
        }
        throw new Error('Invalid Huffman code in recorded town')
      }
    let end = 0
    while (!end) {
      end = bits(1)
      const k = bits(2)
      if (!k) {
        const p = (pos + 7) >>> 3
        const n = src[p] | (src[p + 1] << 8)
        out.set(src.subarray(p + 4, p + 4 + n), o)
        o += n
        pos = (p + 4 + n) * 8
        continue
      }
      let A, B
      if (k === 1) {
        const l = new Uint8Array(288).map((_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))
        A = tree(l)
        B = tree(new Uint8Array(30).fill(5))
      } else {
        const a = bits(5) + 257,
          b = bits(5) + 1,
          c = bits(4) + 4,
          l = new Uint8Array(19)
        ;[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15].forEach((z, i) => {
          if (i < c) l[z] = bits(3)
        })
        const T_ = tree(l),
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
        A = tree(L.subarray(0, a))
        B = tree(L.subarray(a))
      }
      for (;;) {
        const s = sym(A)
        if (s < 256) out[o++] = s
        else if (s === 256) break
        else {
          const n = LB[s - 257] + bits(LX[s - 257]),
            d = sym(B),
            q = DB[d] + bits(DX[d])
          for (let i = 0; i < n; i++, o++) out[o] = out[o - q]
        }
      }
    }
    return out
  }
})()
