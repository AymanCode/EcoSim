import { expect, it } from 'vitest'
import { clearAngle, nearbyBuildings, turnBy } from '../sightline.js'

const eye = [0, 0, 0]
const front = [0.42, 0]

it('sees past the Halden gable that clips Tariq at week 157', () => {
  // The closest roof is offset to his left. At the old angle the ray down
  // the middle clears the edge by a few pixels but his shoulders do not.
  const roof = new Float32Array([
    0.34, 0, 0, -0.191, 0, 0.317, 0, 0.284, 0, 0, 0.386, 0.295,
  ])
  const walls = []
  nearbyBuildings(walls, { N: 20, m: { roof: { n: 1, a: roof } } }, eye, 0.194)
  const [el, az] = clearAngle(eye, 0.194, 'work', walls, [0.62, 0])
  expect(az).toBeGreaterThan(0)
  expect(el).toBeLessThan(1.2)
})

it('keeps a clear bearing and changes it for an obstruction at either body height', () => {
  const side = [0.5, -Math.PI / 2]
  expect(clearAngle(eye, 1, 'go', [], side)).toEqual(side)
  for (const y of [0.54, 0.94]) {
    const ledge = [[-8, y, 0.13], [0.1, y + 0.05, 0.21]]
    expect(clearAngle(eye, 1, 'go', [ledge], front)).not.toEqual(front)
  }
})

it('turns toward the open side when the starting point is already within a wall', () => {
  const wall = [[-6, 0, -0.05], [6, 4, 2]]
  const [, az] = clearAngle(eye, 1, 'go', [wall], front)
  expect(Math.cos(az)).toBeLessThan(-0.8)
})

it('takes the short way around in either direction', () => {
  expect(turnBy(3, -3)).toBeCloseTo(2 * Math.PI - 6)
  expect(turnBy(-3, 3)).toBeCloseTo(6 - 2 * Math.PI)
})
