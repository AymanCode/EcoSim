import { memo, useId, useMemo } from 'react'
import { COPY, METRICS, WARMUP_TICKS, formatMetric } from '../catalog.js'
import { sessionHistory } from '../data/session.js'
import { compareAt, seriesUpTo } from '../data/derive.js'
import '../next.css'

const VIEW_W = 200
const VIEW_H = 36

function toPath(points, start, end, x, y) {
  let path = ''
  for (let i = start; i < end; i += 1) {
    const { tick, value } = points[i]
    path += (i === start ? 'M' : ' L') + x(tick).toFixed(1) + ' ' + y(value).toFixed(1)
  }
  return path || null
}

// One sparkline per town through `tick`, all on one scale so heights compare.
// The scale comes from the real weeks; the warm-up weeks are drawn dashed
// inside a "setting up" band (`band`, a percent of the width, or null).
function sparklines(arms, metricKey, tick) {
  const lines = arms.map(arm => seriesUpTo(arm, metricKey, tick).filter(point => point.value !== null))
  let t0 = Infinity
  let t1 = -Infinity
  let low = Infinity
  let high = -Infinity
  let liveLow = Infinity
  let liveHigh = -Infinity
  for (const line of lines) {
    for (const { tick, value } of line) {
      t0 = Math.min(t0, tick)
      t1 = Math.max(t1, tick)
      if (tick > WARMUP_TICKS) {
        liveLow = Math.min(liveLow, value)
        liveHigh = Math.max(liveHigh, value)
      } else {
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
    }
  }
  if (t0 === Infinity) return { paths: lines.map(() => null), band: null }
  const lo = t1 > WARMUP_TICKS ? liveLow : low
  const hi = t1 > WARMUP_TICKS ? liveHigh : high
  const x = t => (t1 > t0 ? 2 + ((t - t0) / (t1 - t0)) * (VIEW_W - 4) : VIEW_W / 2)
  const y = v => (hi > lo ? 4 + (1 - (v - lo) / (hi - lo)) * (VIEW_H - 8) : VIEW_H / 2)
  const paths = lines.map(line => {
    if (!line.length) return null
    const firstLive = line.findIndex(point => point.tick > WARMUP_TICKS)
    const warmEnd = firstLive < 0 ? line.length : firstLive > 0 ? firstLive + 1 : 0
    return {
      warm: toPath(line, 0, warmEnd, x, y),
      live: firstLive < 0 ? null : toPath(line, firstLive, line.length, x, y),
    }
  })
  let band = null
  if (t0 <= WARMUP_TICKS) band = t1 <= WARMUP_TICKS ? 100 : Math.round((x(WARMUP_TICKS) / VIEW_W) * 1000) / 10
  return { paths, band }
}

// The values row keeps room for one line per town, so values
// that wrap in some weeks never resize the card (spec section 6).
export default memo(function StatCard({ metricKey, arms, tick }) {
  const clipId = `nx-mini-${useId().replace(/:/g, '')}`
  const metric = METRICS[metricKey] ?? { name: metricKey, meaning: '' }
  const rows = compareAt(arms, metricKey, tick)
  const ticksKey = arms.map(arm => arm.ticks.length + ':' + (sessionHistory(arm)?.rewrite ?? '')).join(',')
  const { paths, band } = useMemo(() => sparklines(arms, metricKey, tick), [arms, metricKey, tick, ticksKey]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="nx-stat" data-stable={`stat:${metricKey}`}>
      <h4>{metric.name}</h4>
      <div className="pair" style={{ '--nx-pv-lines': rows.length }}>
        {rows.map(row => (
          <div className="nx-pv" key={row.label}>
            <b><i style={{ background: row.color }} aria-hidden="true" />{formatMetric(metricKey, row.value)}</b>
            <small>{row.label}</small>
          </div>
        ))}
      </div>
      <div className="nx-mini-wrap" aria-hidden="true">
        {band !== null && (
          <div className="nx-mini-warm" style={{ width: `${band}%` }}><span>{COPY.chart.settingUp}</span></div>
        )}
        <svg className="nx-mini" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" focusable="false">
          <defs>
            <clipPath id={clipId}><rect x={-2} y={0} width={VIEW_W + 4} height={VIEW_H} /></clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            {paths.map((path, i) => path && (
              <g key={arms[i].label}>
                {path.warm && <path className="is-warm" d={path.warm} style={{ stroke: arms[i].color }} />}
                {path.live && <path d={path.live} style={{ stroke: arms[i].color }} />}
              </g>
            ))}
          </g>
        </svg>
      </div>
      <p className="def">{metric.meaning}</p>
    </div>
  )
})
