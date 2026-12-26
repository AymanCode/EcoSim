// The way in to Start a town, for the island's header.
import './start.css'

export default function StartButton({ onClick, label = 'New town' }) {
  return (
    <button type="button" className="st-open" aria-haspopup="dialog" onClick={onClick}>
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <path d="M2 19c2-5 6-7 11-7s9 2 11 7c-3 3-7 4-11 4S5 22 2 19z" fill="#2a2005" />
        <path d="M13 2v10M8 7h10" stroke="#2a2005" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {label}
    </button>
  )
}
