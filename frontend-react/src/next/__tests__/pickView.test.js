import { describe, expect, test } from 'vitest'
import { pickView } from '../pickView.js'

describe('pickView', () => {
  test('the homepage and unrecognized views open the islands', () => {
    expect(pickView('')).toBe('island')
    expect(pickView(undefined)).toBe('island')
    expect(pickView('?view=Next')).toBe('island')
    expect(pickView('?view=')).toBe('island')
    expect(pickView('?view=island&check')).toBe('island')
  })

  test.each(['/#places', '/#halden', '/#compare', '/#leaders', '/?mode=2d', '/?mode=2d#halden', '/?view=island&mode=2d#halden'])(
    '%s reaches the island router',
    path => expect(pickView(new URL(path, 'https://example.test').search)).toBe('island'),
  )

  test('the Run screen and its recorded demo keep their existing links', () => {
    expect(pickView('?view=next')).toBe('next')
    expect(pickView('?demo=1&view=next')).toBe('next')
    expect(pickView('?view=next&demo&numbers')).toBe('next')
  })

  test('only an explicit classic view opens the original dashboard', () => {
    expect(pickView('?view=classic')).toBe('classic')
    expect(pickView('?view=Classic')).toBe('island')
  })
})
