import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { wordsFor } from './words.js'
import './status.css'

const CLOSE_MS = 260
const CONNECT_MS = 350 // a town that is ready sooner than this needs no message
const HOLD_MS = 500 // once shown, connecting stays this long, so trying again never looks like nothing happened

// The run as a line of weeks: solid where it has been, dotted where it has not, one mark for each year.
function Weeks({ state, week, weeks, adding }) {
  const years = Math.max(1, Math.round(weeks / 52))
  const step = Math.ceil(years / 10)
  const marks = Array.from({ length: Math.floor(years / step) }, (_, i) => (i + 1) * step)
  const lived = week ? Math.min(1, week / weeks) : 0
  const stopped = lived > 0 && lived < 1
  return (
    <div className={adding ? 'weeks adding' : 'weeks'} aria-hidden="true">
      <div className="span">
        <i className="lived" style={{ width: `${lived * 100}%` }} />
        {marks.map(year => <i key={year} className={year / years <= lived ? 'year on' : 'year'} style={{ left: `${(year / years) * 100}%` }} />)}
        {state === 'connecting' && <i className="walker" />}
        {stopped && <i className="stop" style={{ left: `${lived * 100}%` }} />}
        {stopped && <span className={lived > 0.5 ? 'at end' : 'at'} style={lived > 0.5 ? { right: `${(1 - lived) * 100}%` } : { left: `${lived * 100}%` }}>Week {week}</span>}
        {(!stopped || lived < 0.62) && <span className="at end" style={{ right: 0 }}>{years === 1 ? '1 year' : `${years} years`}</span>}
      </div>
      {state === 'finished' && lived === 1 && <div className="next"><i /></div>}
    </div>
  )
}

// Shows what the player needs to know about the run, and nothing while it simply runs. `onNew` opens the setup.
export function Status({ session, onNew }) {
  const now = useSyncExternalStore(session.subscribe, session.current)
  const [seen, setSeen] = useState(null) // what is drawn: kept while it closes
  const [open, setOpen] = useState(false)
  const drawn = useRef({ state: null, until: 0 })
  const words = wordsFor(now)
  const key = words && `${words.state}|${words.who}|${words.says}|${words.busy ?? ''}|${now.week}|${now.weeks}`

  useEffect(() => {
    const wait = Math.max(0, drawn.current.until - Date.now())
    if (!key) {
      const close = setTimeout(() => setOpen(false), wait)
      const clear = setTimeout(() => {
        drawn.current = { state: null, until: 0 }
        setSeen(null)
      }, wait + CLOSE_MS)
      return () => { clearTimeout(close); clearTimeout(clear) }
    }
    const connecting = words.state === 'connecting'
    const show = setTimeout(() => {
      if (drawn.current.state !== words.state) drawn.current = { state: words.state, until: connecting ? Date.now() + HOLD_MS : 0 }
      setSeen({ words: wordsFor(session.current()) ?? words, now })
      setOpen(true)
    }, connecting && !drawn.current.state ? CONNECT_MS : wait)
    return () => clearTimeout(show)
    // `key` stands for `words` and everything drawn from `now`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, session])

  const does = {
    end: () => session.end(),
    again: () => session.again(),
    year: () => session.addYear(),
    new: () => onNew?.(),
    yes: () => session.answer(true),
    no: () => session.answer(false),
  }
  const { words: say, now: then } = seen ?? {}
  const live = open && Boolean(key)
  const canClose = say && !say.other && say.state !== 'connecting'
  return (
    <div className="island play-status" role="status" data-open={live || undefined}>
      {say && (
        <div className="band" inert={!live} data-ask={say.state === 'ask' || undefined}>
          <div className="say" key={`${say.state}|${say.who}`}>
            <p><b>{say.who}</b> {say.says}</p>
            {!say.other && then.weeks > 0 && <Weeks state={say.state} week={then.week} weeks={then.weeks} adding={say.busy} />}
          </div>
          <div className="acts">
            <button type="button" className={say.minor ? 'act minor' : 'act'} disabled={say.busy} onClick={does[say.act[1]]}>{say.act[0]}</button>
            {say.other && <button type="button" className="act minor" onClick={does[say.other[1]]}>{say.other[0]}</button>}
          </div>
          {canClose && (
            <button type="button" className="shut" aria-label="Close" onClick={() => session.dismiss()}>
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M3 3l12 12M15 3L3 15" /></svg>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
