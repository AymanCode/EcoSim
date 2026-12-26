import { describe, expect, it } from 'vitest'
import { createSigns } from './signs.js'

const at = (x, y, w = 160) => ({ x, y, w })
const glide = (a, b) => a + (b - a) * 0.25
const instant = (a, b) => b
const show = (signs, sign, used, ease = glide, key = 'a') => {
  signs.begin()
  const r = signs.place(key, sign, used, ease)
  signs.end()
  return r
}

describe('signs that are in each other’s way', () => {
  it('leaves a sign with room where it is', () => {
    expect(show(createSigns(), at(200, 100), [[200, 200, 160]])).toMatchObject({ y: 100, to: 100, free: true, a: 1 })
  })
  it('glides aside in small steps and ends clear of the other', () => {
    const signs = createSigns()
    let y = show(signs, at(200, 100), []).y
    for (let i = 0; i < 40; i++) {
      const r = show(signs, at(200, 100), [[200, 90, 160]])
      expect(Math.abs(r.y - y)).toBeLessThan(10)
      y = r.y
    }
    expect(y).toBe(126)
  })
  it('is there at once when it first shows, and with less motion', () => {
    expect(show(createSigns(), at(200, 100), [[200, 90, 160]]).y).toBe(126)
    const signs = createSigns()
    show(signs, at(200, 100), [], instant)
    expect(show(signs, at(200, 100), [[200, 90, 160]], instant).y).toBe(126)
  })
  it('does not go back and forth on the edge of fitting', () => {
    for (const other of [(i) => [366 + (i % 2) - 0.5, 100, 160], (i) => [200, 66 + (i % 2) - 0.5, 160]]) {
      const signs = createSigns(),
        ends = []
      for (let i = 0; i < 60; i++) ends.push(show(signs, at(200, 100), [other(i)]).to > 100.6)
      expect(ends.filter((v, i) => i && v !== ends[i - 1]).length).toBeLessThanOrEqual(1)
    }
  })
  it('goes back once there is clearly room', () => {
    const signs = createSigns()
    show(signs, at(200, 100), [[200, 90, 160]])
    for (let i = 0; i < 40; i++) show(signs, at(200, 100), [[400, 90, 160]])
    expect(show(signs, at(200, 100), [[400, 90, 160]]).y).toBe(100)
  })
  it('steps up when it may and there is room, without changing its mind at the limit', () => {
    expect(show(createSigns(), { ...at(200, 100), up: 40 }, [[200, 90, 160]]).to).toBe(54)
    expect(show(createSigns(), { ...at(200, 100), up: 60 }, [[200, 90, 160]]).to).toBe(126)
    const signs = createSigns(),
      ends = []
    for (let i = 0; i < 40; i++) ends.push(show(signs, { ...at(200, 100), up: 54 + (i % 2) - 0.5 }, [[200, 90, 160]]).to)
    expect(new Set(ends).size).toBe(1)
  })
  it('keeps up with a moving camera', () => {
    const signs = createSigns()
    for (let i = 0; i < 40; i++) show(signs, at(200, 100), [[200, 90, 160]])
    expect(show(signs, at(200, 300), [[200, 290, 160]]).y).toBe(326)
  })
  it('fades a sign that never steps', () => {
    const signs = createSigns()
    show(signs, { ...at(200, 100), stay: true }, [])
    const r = show(signs, { ...at(200, 100), stay: true }, [[200, 100, 160]])
    expect(r).toMatchObject({ y: 100, free: false })
    expect(r.a).toBeCloseTo(0.75)
  })
})
