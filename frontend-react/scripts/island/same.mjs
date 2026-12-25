// The same views at two addresses, pixel by pixel. Time is stepped by hand, so both show the same moment.
import fs from 'node:fs'
import path from 'node:path'
import { open, ready } from './page.mjs'
import { nap } from './browser.mjs'
import { LIMITS } from './limits.mjs'

const OUT = path.join(import.meta.dirname, 'out')
export const VIEWS = [
  ['places', 'places'],
  ['halden', 'halden'],
  ['verity', 'verity'],
  ['quill', 'quill'],
  ['brack', 'brack'],
  ['salt', 'salt'],
  ['compare', 'compare'],
  ['leaders', 'leaders'],
  ['one leader', 'leaders-builder'],
  ['town hall', 'halden', { hall: 1 }],
  ['beach', 'salt', { beach: 1 }],
  ['a home', 'quill', { home: 4 }],
  ['a person', 'brack', { person: 5 }],
  ['a shop', 'verity', { shop: 0 }],
  ['care garden', 'halden', { care: 1 }],
  ['whole town', 'halden', { town: 1 }],
]

// Runs before the page's own code: frames and their clock only move when asked to.
function byHand() {
  let t = 1000
  let due = []
  let id = 0
  let seed = 7
  const real = window.requestAnimationFrame.bind(window)
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  performance.now = () => t
  window.requestAnimationFrame = (f) => (due.push([++id, f]), id)
  window.cancelAnimationFrame = (n) => (due = due.filter((d) => d[0] !== n))
  let steps = 0
  // boats, clouds and people depend on how long the page has run, so both sides go on to the same frame
  window.__steps = () => steps
  window.__stepTo = (n) => window.__step(Math.max(0, n - steps))
  window.__step = async (n) => {
    steps += Math.ceil(n / 4) * 4
    for (let i = 0; i < n; i += 4) {
      await new Promise(real)
      for (let j = 0; j < 4; j++) {
        t += 1000 / 60
        const now = due
        due = []
        for (const [, f] of now) f(t)
      }
    }
  }
}

async function shoot(browser, url, [, hash, card], at) {
  const [w, h] = at
  const { page, errors, close } = await open(browser, url, hash, { w, h, still: true, before: byHand })
  try {
    // let everything load, a frame at a time, before counting
    const names = hash === 'places' ? ['halden', 'salt'] : hash === 'compare' ? ['halden', 'verity'] : hash.startsWith('leaders') ? ['L_builder'] : [hash]
    const small = !hash.includes('-') && !names.includes(hash) && hash !== 'compare'
    const wait = Promise.all(names.map((n) => ready(page, n, 0, small)))
    let done = false
    wait.then(() => (done = true), () => (done = true))
    while (!done) {
      await page.evaluate(() => window.__step(4))
      await nap(50)
    }
    await wait
    await page.evaluate(() => document.fonts.ready.then(() => {}))
    await page.evaluate(() => { window.__chk.week(150); return window.__stepTo(600) })
    const ran = await page.evaluate(() => window.__steps())
    if (ran > 600) throw new Error(`loading took ${ran} frames, too long to compare`)
    if (card)
      await page.evaluate(([id, card]) => {
        const { eco, T, isl } = window.__chk
        if (card.person != null) eco.dig({ h: T(id).hh[card.person], id })
        else if (card.shop != null) eco.dig({ f: isl[id].shops.filter((s) => s.live)[card.shop].f, id })
        else eco.dig({ ...card, id })
      }, [hash, card])
    await page.evaluate(() => window.__step(120))
    await nap(700)
    return { png: await page.screenshot({ animations: 'disabled' }), errors }
  } finally {
    await close()
  }
}

// Both pictures and their difference, compared inside the browser so nothing has to be installed for it.
const compare = (page, a, b) =>
  page.evaluate(async (two) => {
    const [A, B] = await Promise.all(
      two.map(async (s) => createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob())),
    )
    const w = Math.max(A.width, B.width)
    const h = Math.max(A.height, B.height)
    const read = (img) => {
      const c = new OffscreenCanvas(w, h).getContext('2d')
      c.drawImage(img, 0, 0)
      return c.getImageData(0, 0, w, h)
    }
    const p = read(A).data
    const q = read(B).data
    const D = new ImageData(w, h)
    let n = 0
    let box = [w, h, 0, 0]
    for (let i = 0; i < p.length; i += 4) {
      const d = [0, 1, 2].map((k) => Math.abs(p[i + k] - q[i + k]))
      for (let k = 0; k < 3; k++) D.data[i + k] = Math.min(255, d[k] * 4)
      D.data[i + 3] = 255
      if (0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2] <= 30) continue
      const x = (i / 4) % w
      const y = Math.floor(i / 4 / w)
      n++
      box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)]
    }
    const c = document.createElement('canvas')
    c.width = w * 3
    c.height = h
    const g = c.getContext('2d')
    g.drawImage(A, 0, 0)
    g.drawImage(B, w, 0)
    g.putImageData(D, w * 2, 0)
    return { share: n / (w * h), n, box: n ? box : null, sheet: c.toDataURL().split(',')[1] }
  }, [a.toString('base64'), b.toString('base64')])

export async function same({ browser, url, against, at }) {
  fs.mkdirSync(OUT, { recursive: true })
  const blank = await browser.newPage()
  const rows = []
  const problems = []
  let worst = 0
  for (const view of VIEWS) {
    const name = `${view[0]}`
    try {
      const a = await shoot(browser, against, view, at)
      const b = await shoot(browser, url, view, at)
      const d = await compare(blank, a.png, b.png)
      worst = Math.max(worst, d.share)
      const file = path.join(OUT, `same-${name.replaceAll(' ', '-')}-${at[0]}.png`)
      fs.writeFileSync(file, Buffer.from(d.sheet, 'base64'))
      rows.push(`${name.padEnd(12)} ${(d.share * 100).toFixed(3)}% differs${d.box ? `, ${d.n} pixels within ${d.box.join(' ')}` : ''}`)
      if (d.share > LIMITS.same.differs.most) problems.push(`${name}: ${(d.share * 100).toFixed(2)}% of the picture differs`)
      for (const e of b.errors) problems.push(`${name}: ${e}`)
    } catch (e) {
      problems.push(`${name}: ${e.message.split('\n')[0]}`)
    }
    if (rows.length) console.log('  ' + rows.at(-1))
  }
  await blank.close()
  return { got: `at most ${(worst * 100).toFixed(3)}% differs, ${VIEWS.length} views`, problems }
}
