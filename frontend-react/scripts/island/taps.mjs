// Real taps on everything that opens. A tap lands on the place where a thing stands in the picture, and the card that
// opens has to be about that thing, or about something that really stands in front of it.
import { open, ready } from './page.mjs'
import { nap } from './browser.mjs'
import { LIMITS } from './limits.mjs'

// Where things stand on the screen right now, nearest the viewer last.
function targets(town) {
  const { isl, Land, Geo, Crowd } = window.__chk
  const I = isl[town]
  const U = Land.U
  const on = (x, y, up) => I.cam.px([x * U, Land.height(I, x, y) + up, y * U])
  const L = []
  const put = (kind, id, x, y, up, name = '') => {
    const [sx, sy, far] = on(x, y, up)
    L.push({ kind, id, x: sx, y: sy, far, name })
  }
  for (const s of I.shops) if (s.live && s.bays.size) put('shop', s.f.id, s.bx, s.by - (0.3 * s.m) / U, 0.6 * s.m, s.f.n)
  // a home is only something to touch once it is big enough on the screen for a finger
  for (const h of I.homes) if (I.cam.s * I.hs > 32 || (I.city && I.cam.s * h.tall > 9)) put('home', h.i, h.x, h.y, (h.segs ? h.tall : I.hs) * 0.6)
  for (const p of I.folk) {
    if (p.size < 0.9 || p.ghost || p.on === false || !/^(work|wait|queue|sit)$/.test(p.st)) continue
    const [sx, sy, far] = I.cam.px([p.x * U, p.z + I.p * 0.45, p.y * U])
    L.push({ kind: 'person', id: p.h.i, x: sx, y: sy, far, name: p.h.name, tall: I.cam.scale([p.x * U, p.z, p.y * U]) * I.p })
  }
  const H = Land.HALL
  put('hall', 0, H[0], Geo.midY(H[0]) + H[1], 0.5 * Land.hallScale(I))
  put('care', 0, Land.CARE[0], Land.CARE[1] - Land.CR[1] * 0.62, 0.4 * (I.cz || 1))
  put('beach', 0, I.board[0], I.board[1], 0.5 * I.hs)
  const tents = I.slots.tent || []
  const j = tents.findIndex((v) => v != null)
  if (j >= 0) put('tents', 0, ...Crowd.camp(I, j).slice(0, 2), 0.3 * I.p)
  return L
}

// What is open: the kind of card, whose it is, and the words at the top of it.
function opened() {
  const s = window.__chk.eco.sel
  if (!s) return null
  const kind = s.h ? 'person' : s.f ? 'shop' : s.home != null ? 'home' : ['hall', 'care', 'beach', 'tents', 'town'].find((k) => s[k])
  return { kind, id: s.h ? s.h.i : s.f ? s.f.id : (s.home ?? 0), title: document.querySelector('#sheet h2')?.textContent || '' }
}

const TITLES = { hall: /Town hall/, care: /Care garden/, beach: /Waiting for work/, tents: /No home/, home: /home/i, town: /doing/ }

export async function taps({ browser, url, towns, size, ats, verbose }) {
  const problems = []
  let made = 0
  let front = 0
  let past = 0
  for (const [w, h] of ats)
    for (const n of size == null ? [0, 2500] : [size]) {
      const town = towns[0]
      const tag = `${w}x${h}${n ? ` at ${n}` : ''}`
      let missed = 0
      const bad = (m) => problems.push(`${tag}: ${m}`)
      const { page, errors, close } = await open(browser, url, town, { w, h })
      const now = () => page.evaluate(opened)
      const rest = async () => {
        let was = ''
        for (let i = 0; i < 40; i++) {
          await nap(250)
          // the camera glides, so it is at rest when the picture's own camera stops, not only the wanted view
          const v = await page.evaluate((t) => {
            const { view, flying, isl } = window.__chk
            return flying ? Math.random() + '' : JSON.stringify([view, isl[t].c?.s?.toFixed(2), isl[t].cam?.eye?.map((e) => e.toFixed(2))])
          }, town)
          if (v === was) return
          was = v
        }
        bad('the view never came to rest')
      }
      const shut = async (how = 'key') => {
        if (how === 'key') await page.keyboard.press('Escape')
        else await page.click('#sheet .shead .x')
        await nap(150)
        if (await now()) bad(`closing with the ${how === 'key' ? 'Escape key' : 'cross'} left a card open`)
        await rest()
      }
      try {
        await ready(page, town)
        await page.evaluate(() => window.__chk.week(150))
        if (n) {
          await page.click('#many')
          await page.click(`#sizes [data-n="${n}"]`)
          await ready(page, town, n)
          await nap(2500)
        } else await nap(2000)
        await rest()
        const floor = await page.evaluate(() => (document.querySelector('#dock') || document.body).getBoundingClientRect().top || innerHeight)
        const roof = await page.evaluate(() => document.querySelector('header')?.getBoundingClientRect().bottom || 0)

        const hit = {}
        const tap = async (kind, wanted, order) => {
          const seen = new Set()
          let good = 0
          for (let tries = 0; good < wanted && tries < wanted * 3; tries++) {
            // look again each time: people move and the picture breathes
            const all = await page.evaluate(targets, town)
            const T = all
              .filter((t) => t.kind === kind && !seen.has(t.id) && t.x > 8 && t.x < w - 8 && t.y > roof + 8 && t.y < Math.min(floor, h) - 8 && (!t.tall || t.tall > 15))
              .sort(order || (() => 0))[0]
            if (!T) break
            seen.add(T.id)
            const words = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('#labels button, header button')?.textContent, [T.x, T.y])
            if (words != null) continue
            await page.mouse.click(T.x, T.y)
            await nap(350)
            made++
            const g = await now()
            if (g?.kind === kind && g.id === T.id) {
              good++
              hit[kind] = (hit[kind] || 0) + 1
              if (!g.title.includes(T.name) || !(TITLES[kind] || /./).test(g.title)) bad(`${kind} ${T.name || T.id} opened a card that says ${g.title}`)
            } else {
              const o = g && all.find((t) => t.kind === g.kind && t.id === g.id)
              const covers = o ? o.far < T.far + 0.05 && Math.hypot(o.x - T.x, o.y - T.y) < Math.max(90, h * 0.14) : false
              if (covers) front++
              // a small person at work on a shop's land: a finger just beside them means the shop
              else if (kind === 'person' && g?.kind === 'shop') missed++
              else bad(`a tap on ${kind} ${T.name || T.id} opened ${g ? `${g.kind} ${g.title}` : 'nothing'}`)
              if (verbose) console.log(`    ${kind} ${T.name || T.id} gave ${JSON.stringify(g)}${covers ? ', in front' : ''}`)
            }
            if (g) await shut(tries % 2 ? 'cross' : 'key')
          }
          return seen.size
        }
        for (const [kind, wanted] of [['shop', 4], ['hall', 1], ['care', 1], ['beach', 1], ['tents', 1], ['home', 4], ['person', 3]]) {
          if (kind === 'home' && !n) {
            // homes and people of a small town only answer from close by
            await page.mouse.move(w / 2, h * 0.4)
            for (let i = 0; i < 30; i++) {
              if (await page.evaluate((t) => window.__chk.isl[t].cam.s * window.__chk.isl[t].hs > 45, town)) break
              await page.mouse.wheel(0, -160)
              await nap(120)
            }
            await rest()
          }
          const tried = await tap(kind, wanted, (a, b) => a.far - b.far)
          if (tried && !hit[kind] && !['tents', 'person'].includes(kind)) bad(`no tap opened a ${kind}`)
        }

        // the town as a whole, a person from a shop's staff and back again
        if (!n) {
          await page.click('#more')
          await nap(300)
          if ((await now())?.kind !== 'town') bad('the town button opened something else')
          await shut('cross')
          const shop = (await page.evaluate(targets, town)).filter((t) => t.kind === 'shop').at(-1)
          await page.evaluate(([id, f]) => window.__chk.eco.dig({ f: window.__chk.isl[id].shops.find((s) => s.f.id === f).f, id }), [town, shop.id])
          await nap(900)
          const face = page.locator('#sheet .crew button').first()
          if (await face.count()) {
            const name = await face.locator('span').textContent()
            await face.click()
            await nap(900)
            const g = await now()
            if (g?.kind !== 'person' || !g.title.includes(name)) bad(`${name} in the staff list opened ${g?.title}`)
            const about = (await page.evaluate(() => document.querySelector('#sheet .in')?.textContent)) || ''
            if (/See their home/.test(about) && (await page.locator('#sheet .in').isEnabled())) {
              await page.click('#sheet .in')
              await nap(700)
              if (!/Back outside/.test(await page.locator('#sheet .in').textContent())) bad('See their home does not go inside')
              await page.click('#sheet .in')
            }
            await page.click('#sheet .shead .b')
            await nap(500)
            if ((await now())?.id !== shop.id) bad('back from a person does not return to the shop')
          }
          await shut()
        } else {
          // zoom right out and in with the wheel, then drag during the flight to another size: the hand wins
          await page.mouse.move(w / 2, h * 0.35)
          for (let i = 0; i < 14; i++) await page.mouse.wheel(0, 240)
          await nap(900)
          const far = await page.evaluate(() => window.__chk.view.zoom)
          if (far > 1.46) bad(`zooming out stops at ${far.toFixed(2)}`)
          for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -240)
          await nap(900)
          const close_ = await page.evaluate(() => window.__chk.view.zoom)
          if (close_ < far * 3) bad(`zooming in stops at ${close_.toFixed(2)}`)
          await page.click('#many')
          await page.click('#sizes [data-n="10000"]')
          await nap(900)
          await page.mouse.move(w / 2, h * 0.4)
          await page.mouse.down()
          const zooms = []
          for (let i = 0; i < 12; i++) {
            await page.mouse.move(w / 2 + i * 9, h * 0.4)
            await nap(30)
            zooms.push(await page.evaluate(() => window.__chk.view.zoom))
          }
          await page.mouse.up()
          const jump = Math.max(...zooms.slice(3).map((v, i) => Math.abs(v - zooms[i + 2])))
          if (jump > 0.25) bad(`the view jumps by ${jump.toFixed(2)} under a dragging hand`)
          await nap(600)
          if (await page.evaluate(() => window.__chk.flying)) bad('the flight goes on after a drag')
          const N = await page.evaluate((t) => window.__chk.count(t), town)
          await page.click('#many')
          await page.click(`#sizes [data-n="${N}"]`)
          await ready(page, town, N)
          await rest()
          const z = await page.evaluate(() => window.__chk.view.zoom)
          if (Math.abs(z - 1) > 0.02) bad(`back at the usual size the zoom is ${z.toFixed(2)}`)
        }

        // out to all places by the back button, into another town, and through the pages
        await page.click('#back')
        await nap(1200)
        if (!/places/.test(await page.evaluate(() => location.hash))) bad('the back button does not go to all places')
        await page.locator('#labels button', { hasText: 'Verity' }).click()
        await ready(page, 'verity')
        if (!/verity/.test(await page.evaluate(() => location.hash))) bad('a town on the first page opens another one')
        for (const p of ['compare', 'leaders', 'places']) {
          await page.click(`nav a[href="#${p}"]`)
          await nap(900)
          const on = await page.evaluate(() => [location.hash, document.querySelector('nav [aria-current]')?.hash])
          if (on.some((v) => v !== '#' + p)) bad(`the ${p} button leads to ${on.join(' ')}`)
        }
        console.log(`  ${tag}: ${Object.entries(hit).map(([k, v]) => `${v} ${k}`).join(', ')} opened`)
      } catch (e) {
        bad(e.message.split('\n').slice(0, 3).join(' '))
      }
      for (const e of errors) bad(e)
      past += missed
      if (missed > LIMITS.taps.past.most) bad(`${missed} taps on a person opened the shop beside them, at most ${LIMITS.taps.past.most} wanted`)
      await close()
    }
  return { got: `${made} taps on the island, ${front} on something in front, ${past} just past a person, ${problems.length} wrong`, problems }
}
