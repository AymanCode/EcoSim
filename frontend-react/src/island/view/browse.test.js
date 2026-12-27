import { expect, test } from 'vitest'
import { neighbors } from './browse.js'

test('wraps at both ends and uses the gap left by a business closing or a resident leaving', () => {
  const [a, b, c] = [3, 5, 9].map((id) => ({ id }))
  const list = [a, b, c]
  expect(neighbors(list, a, 'id')).toEqual({ index: 0, prev: c, next: b })
  expect(neighbors(list, c, 'id')).toEqual({ index: 2, prev: b, next: a })
  expect(neighbors([a, c], b, 'id')).toEqual({ index: -1, prev: a, next: c })
  expect(neighbors([a, b], c, 'id')).toEqual({ index: -1, prev: b, next: a })
  expect(neighbors([a], b, 'id')).toEqual({ index: -1, prev: a, next: a })
  expect(neighbors([a], a, 'id')).toEqual({ index: 0, prev: a, next: a })
  expect(neighbors([], b, 'id')).toEqual({ index: -1, prev: undefined, next: undefined })
})
