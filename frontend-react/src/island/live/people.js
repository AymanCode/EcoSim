// Reads a PEOPLE message (docs/ISLAND.md): one base64 column per reading, little-endian, in the order of the
// town's ids. A column that is missing, broken or the wrong length throws, so a bad message never becomes a
// town that looks right.
const COLUMNS = {
  work: Uint8Array,
  firm: Uint32Array,
  savings: Uint32Array,
  pay: Uint16Array,
  owes: Uint16Array,
  rent: Uint16Array,
  mood: Uint8Array,
  health: Uint8Array,
  home: Uint8Array,
}
// The largest value that means something, where the type allows more.
const MOST = { work: 3, mood: 100, health: 100, home: 7 }

const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

function bytesOf(text) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text)
  const raw = atob(text)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function readColumn(name, Type, text, count, tick) {
  const where = `PEOPLE week ${tick}: column "${name}"`
  if (typeof text !== 'string') throw new Error(`${where} is missing`)
  let bytes
  try {
    bytes = bytesOf(text)
  } catch (cause) {
    throw new Error(`${where} is not valid base64`, { cause })
  }
  const width = Type.BYTES_PER_ELEMENT
  if (bytes.length !== count * width) {
    throw new Error(`${where} has ${bytes.length} bytes, expected ${count * width} for ${count} people`)
  }
  if (!LITTLE && width > 1) for (let i = 0; i < bytes.length; i += width) bytes.subarray(i, i + width).reverse()
  const column = new Type(bytes.buffer, bytes.byteOffset, count)
  const most = MOST[name]
  if (most !== undefined) {
    for (let i = 0; i < count; i += 1) {
      if (column[i] > most) throw new Error(`${where} has ${column[i]} for person ${i}, the most is ${most}`)
    }
  }
  return column
}

// -> { tick, count, work, firm, savings, pay, owes, rent, mood, health, home }, each column a typed array.
export function decodePeople(message, expected = message?.count) {
  const { tick, count, columns } = message ?? {}
  if (!Number.isInteger(tick) || tick < 1) throw new Error(`PEOPLE has no usable week: ${tick}`)
  if (!Number.isInteger(count) || count < 0) throw new Error(`PEOPLE week ${tick} has no usable count: ${count}`)
  if (count !== expected) throw new Error(`PEOPLE week ${tick} has ${count} people, expected ${expected}`)
  const out = { tick, count }
  for (const [name, Type] of Object.entries(COLUMNS)) out[name] = readColumn(name, Type, columns?.[name], count, tick)
  return out
}
