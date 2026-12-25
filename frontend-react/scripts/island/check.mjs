// Checks the island against what the prototype measured, see limits.mjs. Start the app first, best the built one.
//   node scripts/island/check.mjs walls|doors|taps|same|speed|all
//     --url http://localhost:5173/?view=island   what to check, this address when left out
//     --against URL     an older version of the app that `same` compares with, needed for `same`
//     --town halden     one town instead of all five
//     --size 2500       that many people instead of everyone recorded
//     --at 390x844      one screen size
//     --verbose         every finding, not only the biggest
import { parseArgs } from 'node:util'
import { launch } from './browser.mjs'
import { TOWNS } from './limits.mjs'
import { walls } from './walls.mjs'
import { doors } from './doors.mjs'
import { taps } from './taps.mjs'
import { same } from './same.mjs'
import { speed } from './speed.mjs'

const CHECKS = { walls, doors, taps, same, speed }
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: 'http://localhost:5173/?view=island' },
    against: { type: 'string' },
    town: { type: 'string' },
    size: { type: 'string' },
    at: { type: 'string' },
    verbose: { type: 'boolean', default: false },
  },
})
const names = positionals.includes('all') || !positionals.length ? Object.keys(CHECKS).filter((n) => n !== 'same' || o.against) : positionals
const wrong = names.find((n) => !CHECKS[n])
if (wrong || (o.town && !TOWNS.includes(o.town)) || (o.at && !/^\d+x\d+$/.test(o.at))) {
  console.error(wrong ? `There is no check called ${wrong}. Pick from ${Object.keys(CHECKS).join(', ')}, all.` : 'That town or screen size does not exist.')
  process.exit(2)
}

if (names.includes('same') && !o.against) {
  console.error('`same` compares two versions. Say where the older one is with --against.')
  process.exit(2)
}

const { browser, card, real } = await launch()
console.log(`Drawn by ${card}`)
const rows = []
try {
  for (const name of names) {
    const began = Date.now()
    console.log(`\n${name}`)
    const size = o.size == null ? undefined : +o.size
    const run = {
      browser, card, real, size,
      url: o.url,
      against: o.against,
      towns: o.town ? [o.town] : TOWNS,
      at: (o.at || '390x844').split('x').map(Number),
      ats: o.at ? [o.at.split('x').map(Number)] : [[390, 844], [1280, 800]],
      verbose: o.verbose,
    }
    const r = await CHECKS[name](run).catch((e) => ({ got: 'stopped', problems: [e.message] }))
    for (const p of r.problems) console.log('  WORSE ' + p)
    rows.push([name, r.problems.length ? 'WORSE' : 'fine', `${Math.round((Date.now() - began) / 1000)} s`, r.got])
  }
} finally {
  await browser.close()
}
console.log()
for (const [a, b, c, d] of rows) console.log(`${a.padEnd(7)}${b.padEnd(7)}${c.padStart(6)}  ${d}`)
process.exitCode = rows.some((r) => r[1] !== 'fine') ? 1 : 0
