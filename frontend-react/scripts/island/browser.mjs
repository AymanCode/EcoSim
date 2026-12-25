// One browser for the whole run, and the small server that hands out the prototype.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from '@playwright/test'

const SOURCE = path.resolve(import.meta.dirname, '../../island-source')
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8' }
const NEED = 3 * 2 ** 30
export const nap = (ms) => new Promise((done) => setTimeout(done, ms))

// The prototype's scripts in one closed box with only `window.__island` showing, the way the app shows itself.
// It proves that no check leans on a global that only the prototype has.
function boxed() {
  const html = fs.readFileSync(path.join(SOURCE, 'index.html'), 'utf8')
  const files = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1])
  const code = files.map((f) => fs.readFileSync(path.join(SOURCE, f), 'utf8')).join('\n;\n')
  const shown =
    'window.__island={core:{T,clock,route},kit:{},land:{Land},geo:{Geo},solid:{Solid},crowd:{Crowd},city:{City},gl:{GX},' +
    'isle:{isl,camp:window.__i.camp,rest,get view_(){return view_},get fly(){return fly}},__eco:window.__eco};'
  const box = `<script>(()=>{${code}\n;${shown}})()</script>`.replaceAll('$', '$$$$')
  return html.replace(/<script src=[\s\S]*<\/script>/, box)
}

export async function serve({ box = false } = {}) {
  const server = http.createServer((ask, answer) => {
    const name = path.basename(new URL(ask.url, 'http://x').pathname) || 'index.html'
    const file = path.join(SOURCE, name)
    if (!fs.existsSync(file)) return answer.writeHead(404).end()
    answer.writeHead(200, { 'content-type': TYPES[path.extname(name)] || 'application/octet-stream' })
    if (box && name === 'index.html') return answer.end(boxed())
    fs.createReadStream(file).pipe(answer)
  })
  await new Promise((done) => server.listen(0, done))
  return { url: `http://localhost:${server.address().port}/index.html`, close: () => server.close() }
}

async function enoughMemory() {
  for (let tries = 0; os.freemem() < NEED; tries++) {
    if (tries === 120) throw new Error('Ten minutes without 3 GB of free memory. Close something and try again.')
    if (tries % 6 === 0) console.error(`waiting for 3 GB of free memory, ${(os.freemem() / 2 ** 30).toFixed(1)} now`)
    await nap(5000)
  }
}

export async function launch() {
  await enoughMemory()
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  })
  const page = await browser.newPage()
  const card = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const more = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl ? gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : 'no 3D'
  })
  await page.close()
  return { browser, card, real: !/swiftshader|llvmpipe|basic render|warp|no 3D/i.test(card) }
}
