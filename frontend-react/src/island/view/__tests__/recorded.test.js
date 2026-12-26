import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { constants, deflateSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import { Inflate } from '../inflate.js'
import { need } from '../recorded.js'
import { towns } from '../towns.js'

afterEach(() => {
  towns.remove('salt')
  vi.unstubAllGlobals()
})

test.each([
  ['stored', { level: 0 }, 0],
  ['fixed', { strategy: constants.Z_FIXED }, 1],
  ['dynamic', {}, 2],
])('reads %s blocks across byte boundaries', (_, options, type) => {
  const data = Buffer.from('a town with many readings '.repeat(3000))
  const packed = deflateSync(data, options)
  expect((packed[2] >> 1) & 3).toBe(type)
  expect(Buffer.from(Inflate(packed.toString('base64'), data.length)).equals(data)).toBe(true)
})

test('shares a pending request, retries a failure and reuses the decoded town', async () => {
  const file = JSON.parse(readFileSync('public/island/salt.json', 'utf8'))
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: false, status: 503 })
    .mockResolvedValueOnce({ ok: true, json: async () => file })
  vi.stubGlobal('fetch', fetch)
  const first = need('salt')
  expect(need('salt')).toBe(first)
  await expect(first).rejects.toThrow('503')
  const town = await need('salt')
  expect(await need('salt')).toBe(town)
  expect(fetch).toHaveBeenCalledTimes(2)
})
