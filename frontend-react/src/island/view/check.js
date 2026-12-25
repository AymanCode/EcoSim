// With ?check in the address, everything the files share can be read from the console: window.__island.
import * as codes from '../codes.js'
import { session } from '../game.js'
import Geo from '../land/geo.js'
import * as cards from './cards.js'
import * as city from './city.js'
import * as core from './core.js'
import * as crowd from './crowd.js'
import * as everyone from './everyone.js'
import * as folk from './folk.js'
import * as gl from './gl.js'
import * as graph from './graph.js'
import * as hall from './hall.js'
import * as isle from './isle.js'
import * as kit from './kit.js'
import * as land from './land.js'
import * as people from './people.js'
import * as planet from './planet.js'
import * as record from './record.js'
import * as recorded from './recorded.js'
import * as solid from './solid.js'
import * as towns from './towns.js'

const FILES = [
  codes,
  { session },
  { Geo },
  towns,
  recorded,
  everyone,
  core,
  kit,
  gl,
  folk,
  planet,
  people,
  land,
  city,
  solid,
  crowd,
  graph,
  record,
  hall,
  cards,
  isle,
]
export function expose() {
  const all = {}
  // read through to the file each time, so what changes there changes here
  for (const file of FILES)
    for (const name of Object.keys(file))
      if (!(name in all)) Object.defineProperty(all, name, { enumerable: true, get: () => file[name] })
  window.__island = all
  window.__eco = kit.eco
  window.__i = isle.Isle
}
