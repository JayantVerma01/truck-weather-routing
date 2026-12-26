import { memo, useEffect, useRef } from 'react'
import type { Checkpoint, TruckRoute } from '../api'
import { formatDayTime, formatMiles, zoneName } from '../lib/format'
import { RISK_COLOR, RISK_LABEL } from '../lib/risk'

type Props = {
  route: TruckRoute
  interval: number
  selected: number | null
  onSelect: (index: number | null) => void
}

export function CheckpointTable({ route, interval, selected, onSelect }: Props) {
  const body = useRef<HTMLTableSectionElement>(null)

  // Bring the row into view when a checkpoint is picked on the map.
  useEffect(() => {
    if (selected === null || window.matchMedia('(max-width: 820px)').matches) return
    body.current?.rows[selected]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selected])

  return (
    <section>
      <h3>
        Route {route.id} checkpoints <span className="hint">every {interval} miles</span>
      </h3>
      <table className="checkpoints">
        <thead>
          <tr>
            <th scope="col">Mile</th>
            <th scope="col">Arrival</th>
            <th scope="col">
              Wind <span className="hint">mph</span>
            </th>
            <th scope="col">
              Rain <span className="hint">in/hr</span>
            </th>
            <th scope="col">
              Snow <span className="hint">in/hr</span>
            </th>
            <th scope="col">Risk</th>
          </tr>
        </thead>
        <tbody ref={body}>
          {route.checkpoints.map((checkpoint, index) => (
            <Row
              key={checkpoint.mile}
              checkpoint={checkpoint}
              index={index}
              selected={index === selected}
              onSelect={onSelect}
            />
          ))}
        </tbody>
      </table>
    </section>
  )
}

type RowProps = {
  checkpoint: Checkpoint
  index: number
  selected: boolean
  onSelect: (index: number | null) => void
}

const Row = memo(function Row({ checkpoint, index, selected, onSelect }: RowProps) {
  const eta = new Date(checkpoint.eta)
  return (
    <tr
      className={selected ? 'selected' : undefined}
      onClick={() => onSelect(selected ? null : index)}
    >
      <th scope="row">
        <button type="button" aria-pressed={selected}>
          {formatMiles(checkpoint.mile)}
        </button>
        <small>{checkpoint.road}</small>
      </th>
      <td>
        {formatDayTime(eta, checkpoint.timezone)}
        <small>{zoneName(eta, checkpoint.timezone)}</small>
      </td>
      <td>
        {Math.round(checkpoint.wind_mph)}
        <small>gusts {Math.round(checkpoint.gust_mph)}</small>
      </td>
      <td>{checkpoint.rain_in.toFixed(2)}</td>
      <td>{checkpoint.snow_in.toFixed(1)}</td>
      <td className="risk">
        <i style={{ background: RISK_COLOR[checkpoint.level] }} />
        {RISK_LABEL[checkpoint.level]}
        {checkpoint.raised_by_load && <small>raised by load</small>}
      </td>
    </tr>
  )
})
