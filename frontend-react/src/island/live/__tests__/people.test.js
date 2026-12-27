import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { decodePeople } from '../people.js'
import { flowsOf, pack, peopleOf } from './madeUp.js'

describe('decodePeople', () => {
  it('reads every column in little-endian order', () => {
    const message = peopleOf(4, 3, i => ({ firm: 70000 + i, savings: 4000000000 + i, pay: 300 + i, owes: i, rent: 65535, mood: i, health: 100 - i, home: 7, work: i }))
    // 0x01020304 on the wire is 04 03 02 01.
    message.columns.savings = Buffer.from([4, 3, 2, 1, 0, 0, 0, 0, 255, 255, 255, 255]).toString('base64')
    const people = decodePeople(message, 3)
    expect([...people.savings]).toEqual([0x01020304, 0, 4294967295])
    expect([...people.firm]).toEqual([70000, 70001, 70002])
    expect([...people.pay]).toEqual([300, 301, 302])
    expect([...people.rent]).toEqual([65535, 65535, 65535])
    expect([...people.work]).toEqual([0, 1, 2])
    expect([...people.health]).toEqual([100, 99, 98])
    expect(people).toMatchObject({ tick: 4, count: 3 })
  })

  it.each([
    ['a missing column', m => { delete m.columns.pay }, /column "pay" is missing/],
    ['a short column', m => { m.columns.firm = pack(new Uint32Array(2)) }, /column "firm" has 8 bytes, expected 12 for 3 people/],
    ['a long column', m => { m.columns.mood = pack(new Uint8Array(4)) }, /column "mood" has 4 bytes, expected 3/],
    ['broken base64', m => { m.columns.home = '***' }, /column "home" is not valid base64/],
    ['a mood over 100', m => { m.columns.mood = pack(new Uint8Array([1, 101, 2])) }, /column "mood" has 101 for person 1/],
    ['an unknown kind of work', m => { m.columns.work = pack(new Uint8Array([0, 0, 9])) }, /column "work" has 9/],
    ['no columns', m => { delete m.columns }, /column "work" is missing/],
    ['another number of people', m => { m.count = 4 }, /has 4 people, expected 3/],
    ['no week', m => { delete m.tick }, /no usable week/],
  ])('refuses %s', (_, spoil, error) => {
    const message = peopleOf(8, 3)
    spoil(message)
    expect(() => decodePeople(message, 3)).toThrow(error)
  })

  it('reads where the money came from, with its sign and size', () => {
    const message = { ...peopleOf(8, 2), flows: flowsOf(5, 2, i => (i ? { bank: -2147483648 } : { share: 2147483647, shop: -1, firm: 4000000000 })) }
    const { flows } = decodePeople(message, 2)
    expect(flows).toMatchObject({ from: 5, to: 8 })
    expect([...flows.share]).toEqual([2147483647, 0])
    expect([...flows.shop]).toEqual([-1, 0])
    expect([...flows.bank]).toEqual([0, -2147483648])
    expect([...flows.firm]).toEqual([4000000000, 0])
  })

  it('knows a server that sends no flows from one that sends zeros', () => {
    expect(decodePeople(peopleOf(8, 2), 2).flows).toBeNull()
    expect([...decodePeople({ ...peopleOf(8, 2), flows: flowsOf(5, 2) }, 2).flows.paid]).toEqual([0, 0])
  })

  it.each([
    ['a missing kind of money', f => { delete f.columns.pool }, /column "flows.pool" is missing/],
    ['a short one', f => { f.columns.rent = pack(new Int32Array(1)) }, /column "flows.rent" has 4 bytes, expected 8/],
    ['no first week', f => { delete f.from }, /flows start in no usable week/],
    ['a first week after the last', f => { f.from = 9 }, /flows start in no usable week: 9/],
  ])('refuses flows with %s', (_, spoil, error) => {
    const message = { ...peopleOf(8, 2), flows: flowsOf(5, 2) }
    spoil(message.flows)
    expect(() => decodePeople(message, 2)).toThrow(error)
  })
})
