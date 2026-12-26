// Frames a second at the usual size and with 10,000 people, and how long the island takes to appear.
import { open, settle } from './page.mjs'
import { nap } from './browser.mjs'
import { LIMITS } from './limits.mjs'

// Runs before the page's own code and notes the first frame with a finished island on it.
function watch() {
  const look = () => {
    const shown = window.__island
    const isl = window.__i?.isl ?? shown?.isl ?? Object.values(shown ?? {}).find((v) => v?.isl)?.isl
    if (isl && Object.values(isl).some((I) => I.ready && I.a > 0.5)) window.__first = performance.now()
    else requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

const frames = (page, sec) =>
  page.evaluate(
    (sec) =>
      new Promise((done) => {
        const { clock, GX } = window.__chk
        const F = []
        const start = performance.now()
        let last = start
        clock.on = true
        const next = () => {
          const t = performance.now()
          F.push(t - last)
          last = t
          if (t - start < sec * 1000) return requestAnimationFrame(next)
          clock.on = false
          F.sort((a, b) => a - b)
          done({
            fps: F.length / ((t - start) / 1000),
            slow: F[Math.floor(F.length * 0.99)],
            sharp: GX.quality,
          })
        }
        requestAnimationFrame(next)
      }),
    sec,
  )

export async function speed({ browser, url, towns, size, card, real }) {
  if (!real) return { got: 'not measured', problems: [`No graphics card in use (${card}), so speed would mean nothing`] }
  const problems = []
  const town = towns[0]
  const firsts = []
  for (let i = 0; i < 3; i++) {
    const { page, close } = await open(browser, url, town, { before: watch })
    await page.waitForFunction(() => window.__first, null, { timeout: 45000 })
    firsts.push(await page.evaluate(() => window.__first))
    await close()
  }
  const first = Math.round(firsts.sort((a, b) => a - b)[1])
  if (first > LIMITS.speed.first.most) problems.push(`the island took ${first} ms to appear`)
  const got = []
  for (const n of size == null ? [0, 10000] : [size]) {
    const { page, errors, close } = await open(browser, url, town, { w: 390, h: 700 })
    await settle(page, town, { n })
    await nap(500)
    const f = await frames(page, 8)
    await close()
    const least = LIMITS.speed[n > 2500 ? 'big' : 'usual'].least
    got.push(`${f.fps.toFixed(1)} fps ${n ? `at ${n}` : 'usual size'}`)
    console.log(`  ${got.at(-1)}, slowest 1% ${f.slow.toFixed(0)} ms, sharpness ${f.sharp.toFixed(2)}`)
    if (f.fps < least) problems.push(`${got.at(-1)}, at least ${least} wanted`)
    problems.push(...errors)
  }
  console.log(`  first on screen after ${firsts.map((v) => Math.round(v)).join(', ')} ms`)
  return { got: `${got.join(', ')}, on screen in ${first} ms`, problems }
}
