// Small drawings for Start a town: the ideas, the town hall, and a tree that is as old as the run is long.
import { Pic } from './pics.jsx'

const KIND = { wage: 'Minimum wage', net: 'Weekly help', jobs: 'Public jobs', limits: 'Price cap', loans: 'Rescue fund' }

export function Hall({ size = 42 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 42 42" aria-hidden="true">
      <path d="M21 3v6" stroke="#fdf8ea" strokeWidth="1.8" /><path d="M21.9 3h6l-1.6 2 1.6 2h-6z" fill="#ff7d66" />
      <path d="M12 17c0-5 4-8.5 9-8.5s9 3.5 9 8.5z" fill="#3f8a72" /><path d="M14.5 17c.300-4 2.2-6.5 5-7.3-1 2-1.6 4.3-1.7 7.3z" fill="#63b397" />
      <path d="M5 17h32v4H5z" fill="#fff6e4" /><path d="M7 21h28v13H7z" fill="#ead9b8" />
      {[8, 13.5, 26, 31.5].map(x => <path key={x} d={`M${x} 21h3v13h-3z`} fill="#fffaf0" />)}
      <path d="M18.5 34v-7a2.5 2.5 0 0 1 5 0v7z" fill="#5a4132" /><path d="M4 34h34v3H4z" fill="#fff6e4" /><path d="M2 37h38v2.5H2z" fill="#d8c49c" />
    </svg>
  )
}

// A whole coin, safe in a hand: nothing taken off it.
function WholeCoin({ size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 42 42" aria-hidden="true">
      <circle cx="21" cy="16" r="12.5" fill="#a86f16" /><circle cx="21" cy="14.8" r="11.5" fill="#f7c440" />
      <circle cx="21" cy="14.8" r="7.5" fill="none" stroke="#c98d22" strokeWidth="1.9" /><path d="M14 10a8.5 8.5 0 0 1 5-3.8" stroke="#ffe9a6" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      <path d="M4 27c4-1 7 .5 10 2.5h8c3 0 3 4 0 4h-6 8l9-5c3-1.5 5 1.5 3 3.5l-10 7c-2 1-4 1.3-6 1H4z" fill="#e6b48a" /><path d="M1.5 26h4.5v14H1.5z" fill="#3f8fa8" />
    </svg>
  )
}

// The rule scales, waiting to be moved.
function Scales({ size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 42 42" aria-hidden="true">
      {[[9, 27], [21, 13], [33, 22]].map(([y, x]) => (
        <g key={y}><path d={`M4 ${y}h34`} stroke="#3f6d78" strokeWidth="5" strokeLinecap="round" /><path d={`M4 ${y}H${x}`} stroke="#f7cf6b" strokeWidth="5" strokeLinecap="round" /><circle cx={x} cy={y} r="5" fill="#fdf8ea" /></g>
      ))}
    </svg>
  )
}

export function IdeaPic({ id, size = 42 }) {
  if (id === 'usual') return <Hall size={size} />
  if (id === 'notax') return <WholeCoin size={size} />
  if (id === 'own') return <Scales size={size} />
  return <Pic kind={KIND[id]} size={size} />
}

// Four ages of one tree, all standing on the same ground.
const CROWNS = [
  [[30, 57, 4.5], [36, 53, 5]],
  [[32, 42, 9], [27, 47, 6], [38, 47, 6.5]],
  [[32, 30, 13], [22, 38, 9], [42, 38, 10], [32, 41, 9]],
  [[32, 17, 14], [17, 28, 12], [47, 27, 13], [26, 36, 11], [41, 37, 11.5]],
]
const TRUNKS = ['M32.5 66V56', 'M32 66V47', 'M32 66V40', 'M32 66V36']
export function Tree({ age }) {
  return (
    <svg className="st-tree" viewBox="0 0 64 72" aria-hidden="true">
      <ellipse cx="32" cy="66" rx={9 + age * 6} ry={2.5 + age * 0.7} fill="#0a2a33" />
      <g className="st-sway">
        <path d={TRUNKS[age]} stroke="#8a5a34" strokeWidth={2 + age * 1.9} strokeLinecap="round" />
        {age > 1 && <path d={age > 2 ? 'M32 48l-10-9M32 45l10-8' : 'M32 50l-7-6M32 48l7-6'} stroke="#8a5a34" strokeWidth="3" strokeLinecap="round" />}
        {CROWNS[age].map(([x, y, r], i) => <circle key={i} cx={x} cy={y + r * 0.12} r={r} fill="#3b8f58" />)}
        {CROWNS[age].map(([x, y, r], i) => <circle key={i} cx={x - r * 0.14} cy={y - r * 0.12} r={r * 0.8} fill="#4fae6c" />)}
        {CROWNS[age].map(([x, y, r], i) => <circle key={i} cx={x - r * 0.3} cy={y - r * 0.34} r={r * 0.38} fill="#7dd097" />)}
        {age > 2 && [[20, 30], [44, 34], [34, 20], [48, 22], [30, 40]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.3" fill="#ff8b6e" />)}
      </g>
    </svg>
  )
}
