import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { addHours, formatDayTime, formatFull, formatMiles } from '../lib/format'
import type { Track } from '../lib/track'

const LAST_HOUR = 48
const HOURS_PER_SECOND = 4
const TICKS = [0, 12, 24, 36, 48]

type Props = {
  hour: number
  onChange: (hour: number) => void
  departure: string
  timezone: string
  routeId: string
  track: Track
}

export function Timeline({ hour, onChange, departure, timezone, routeId, track }: Props) {
  const [playing, setPlaying] = useState(false)
  const start = new Date(departure)
  const position = useRef(hour)

  useEffect(() => {
    position.current = hour
  }, [hour])

  useEffect(() => {
    if (!playing) return
    let previous = performance.now()
    let frame = requestAnimationFrame(function advance(now) {
      const next = position.current + ((now - previous) / 1000) * HOURS_PER_SECOND
      previous = now
      position.current = Math.min(LAST_HOUR, next)
      onChange(position.current)
      if (next >= LAST_HOUR) setPlaying(false)
      else frame = requestAnimationFrame(advance)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, onChange])

  function togglePlay() {
    if (!playing && hour >= LAST_HOUR) {
      position.current = 0
      onChange(0)
    }
    setPlaying(!playing)
  }

  // The slider drags in fine steps, but the arrow keys move by whole hours.
  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    setPlaying(false)
    const from = step > 0 ? Math.floor(hour) : Math.ceil(hour)
    onChange(Math.max(0, Math.min(LAST_HOUR, from + step)))
  }

  const truck = track.at(hour)
  const moment = formatFull(addHours(start, hour), timezone)
  const place = truck.arrived
    ? `Route ${routeId}: arrived`
    : `Route ${routeId}: mile ${formatMiles(truck.mile)}${truck.road ? ` on ${truck.road}` : ''}`

  return (
    <div className="timeline">
      <button type="button" className="play" onClick={togglePlay}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d={playing ? 'M4 3h3v10H4zM9 3h3v10H9z' : 'M4 2.5v11l9-5.5z'} fill="currentColor" />
        </svg>
        <span className="visually-hidden">{playing ? 'Pause forecast' : 'Play forecast'}</span>
      </button>
      <div className="timeline-main">
        <p className="readout">
          <strong>{moment}</strong>
          <span>{hour < 0.05 ? 'at departure' : `${Math.round(hour)} hr after departure`}</span>
          <span className="truck-place">{place}</span>
        </p>
        <input
          type="range"
          min={0}
          max={LAST_HOUR}
          step={0.1}
          value={hour}
          aria-label="Forecast hour"
          aria-valuetext={`${moment}. ${place}`}
          style={{ '--progress': `${(hour / LAST_HOUR) * 100}%` } as React.CSSProperties}
          onChange={(event) => {
            setPlaying(false)
            onChange(Number(event.target.value))
          }}
          onKeyDown={onKeyDown}
        />
        <ol className="ticks">
          {TICKS.map((tick) => (
            <li key={tick} style={{ left: `${(tick / LAST_HOUR) * 100}%` }}>
              {tick ? `+${tick} hr` : 'Departure'}
              <small>{formatDayTime(addHours(start, tick), timezone)}</small>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
