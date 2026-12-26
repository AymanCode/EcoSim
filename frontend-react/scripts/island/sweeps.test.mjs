import assert from 'node:assert/strict'
import { test } from 'vitest'
import { sweepGuard } from './sweeps.mjs'

const body = (x, extra = {}) => ({ id: 'firm:bay:0', k: 'shop', o: 2, x, y: 0, w: 0.55, d: 0.7, c: 1, s: 0, ...extra })
const person = (extra = {}) => ({ i: 0, x: 0, y: 0, size: 0.2, st: 'go', ...extra })
const frame = (guard, people, ...boxes) => guard.frame({ seen: people, solid: { B: [boxes, boxes] } })

test('a shop sweeps over a tiny walker for 25 frames', () => {
  const g = sweepGuard(), p = person()
  for (let i = 0; i <= 26; i++) {
    p.x = i * 0.309 / 26
    frame(g, [p], body(0.58 - i * 1.16 / 26 + p.x))
  }
  const out = g.result()
  assert.equal(out.crossings.shop.moving, 1)
  assert.equal(out.tinyCrossings, 1)
  assert.equal(out.coverage.tinyPersonFrames, 27)
  assert.equal(out.examples[0].personTravel.toFixed(3), '0.309')
})

test('same-side contact, edge graze and other people cannot count as crossings', () => {
  const g = sweepGuard(), p = person()
  for (const x of [-0.7, -0.5, -0.6]) frame(g, [p], body(x), body(x, { k: 'bed' }))
  p.y = 0.7
  for (const x of [-0.6, -0.4, 0, 0.4, 0.6]) frame(g, [p], body(x))
  assert.equal(g.result().contacts.shop, 1)
  assert.equal(g.result().crossings.shop.moving, 0)
})

test('one observed interval catches a full crossing of a thin rotated static fence', () => {
  const g = sweepGuard(), p = person({ y: -0.2 })
  const fence = body(0, { k: 'fence', w: 0.04, c: 0, s: 1 })
  frame(g, [p], fence)
  p.y = 0.2
  frame(g, [p], fence)
  assert.equal(g.result().crossings.fence.static, 1)
})

test('a moving fence sweeps across a stationary walker between frames', () => {
  const g = sweepGuard(), p = person({ x: 0.03, y: 0 })
  for (const x of [-0.08, 0.16]) frame(g, [p], body(x, { k: 'fence', w: 0.04 }))
  assert.equal(g.result().crossings.fence.moving, 1)
  assert.equal(g.result().examples[0].personTravel, 0)
})

test('a rider and the destination shop door are excluded, but another shop still counts', () => {
  const g = sweepGuard(), p = person({ ghost: 1, sill: { s: { slot: 2 } } }), rider = person({ i: 1, ride: 2 })
  for (const x of [-0.6, -0.3, 0, 0.3, 0.6]) {
    frame(g, [p, rider], body(x), body(x, { id: 'other', o: 3 }))
  }
  const out = g.result()
  assert.equal(out.crossings.shop.moving, 1)
  assert.equal(out.excludedCrossings.door, 1)
  assert.equal(out.excludedCrossings.rider, 2)
  assert.equal(out.coverage.riderPersonFrames, 5)
})

test('spawn, replacement, offscreen gaps, missing and duplicate IDs break continuity', () => {
  for (const interrupt of [
    (g, p) => frame(g, [], body(0)),
    (g, p) => frame(g, [{ ...p }], body(0)),
    (g, p) => frame(g, [p], body(0, { id: 'another' })),
    (g, p) => frame(g, [p], body(0, { id: undefined })),
    (g, p) => frame(g, [p], body(0), body(0)),
    (g, p) => frame(g, [p], body(1.5)),
  ]) {
    const g = sweepGuard(), p = person()
    frame(g, [p], body(-0.6))
    frame(g, [p], body(-0.3))
    interrupt(g, p)
    frame(g, [p], body(0.3))
    frame(g, [p], body(0.6))
    assert.equal(g.result().crossings.shop.moving, 0)
    assert.equal(g.result().interrupted, 1)
  }
  const g = sweepGuard(), p = person()
  for (const x of [-0.3, 0, 0.3, 0.6]) frame(g, [p], body(x))
  assert.equal(g.result().crossings.shop.moving, 0)
})

test('a jump cannot be a crossing, including for a tiny walker', () => {
  const g = sweepGuard(), p = person({ x: -2 })
  const shop = body(0)
  frame(g, [p], shop)
  p.x = 2
  frame(g, [p], shop)
  assert.equal(g.result().crossings.shop.static, 0)
  assert.equal(g.result().jumps, 1)
})
