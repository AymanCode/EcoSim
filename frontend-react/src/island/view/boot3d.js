// Lazy entry for the 3D WebGL island engine so the 2D street map never loads it.
import { register3D } from './mountCore.js'
import { bootCards } from './cards.js'
import { bootCity } from './city.js'
import { bootCrowd } from './crowd.js'
import { bootFolk } from './folk.js'
import { GX, bootGX } from './gl.js'
import { bootGraph } from './graph.js'
import { bootHall } from './hall.js'
import { Isle, bootIsle } from './isle.js'
import { Land, bootLand } from './land.js'
import { on, onClose } from './lease.js'
import { bootPeople } from './people.js'
import { Planet, bootPlanet } from './planet.js'
import { bootRecord } from './record.js'
import { bootSolid } from './solid.js'
import { three } from './three.js'

export function boot3D(onReady, onFailed) {
  bootGX()
  if (!GX) return onFailed()
  three.GX = GX
  onClose(() => {
    three.GX = null
    three.Land = null
    three.Isle = null
    three.Planet = null
  })
  on(GX.canvas, 'webglcontextlost', () => onFailed())
  bootFolk()
  bootPlanet()
  three.Planet = Planet
  bootPeople()
  bootLand()
  three.Land = Land
  bootCity()
  bootSolid()
  bootCrowd()
  bootGraph()
  bootRecord()
  bootHall()
  bootCards()
  bootIsle(onReady)
  three.Isle = Isle
}

register3D(boot3D)
