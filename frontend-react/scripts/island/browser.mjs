// One browser for the whole run.
import os from 'node:os'
import { chromium } from '@playwright/test'

const NEED = 3 * 2 ** 30
export const nap = (ms) => new Promise((done) => setTimeout(done, ms))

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
