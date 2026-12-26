import { useMemo, useState } from 'react'
import type { TripPlan } from '../api'
import { legendRanges, RISK_COLOR, RISK_LABEL, RISK_LEVELS, type HeatView } from '../lib/risk'
import { Track } from '../lib/track'
import { RouteMap } from './RouteMap'
import { Timeline } from './Timeline'

type Props = {
  plan: TripPlan | null
  routeId: string
  checkpoint: number | null
  onSelectRoute: (id: string) => void
  onSelectCheckpoint: (index: number | null) => void
}

const VIEWS: [HeatView, string][] = [
  ['risk', 'Overall risk'],
  ['wind', 'Wind'],
  ['rain', 'Rain'],
  ['snow', 'Snow'],
]

/** Owns the slider hour, so dragging it never re-renders the results panel. */
export function MapStage(props: Props) {
  const { plan, routeId } = props
  const [hour, setHour] = useState(0)
  const [view, setView] = useState<HeatView>('risk')
  const [shownPlan, setShownPlan] = useState(plan)

  if (plan !== shownPlan) {
    setShownPlan(plan)
    setHour(0)
  }

  const tracks = useMemo(() => plan?.routes.map((route) => new Track(route)) ?? [], [plan])
  const selected = plan ? plan.routes.findIndex((route) => route.id === routeId) : -1

  return (
    <>
      <RouteMap {...props} tracks={tracks} hour={hour} view={view} />
      {plan && (
        <div className="weather-bar">
          <div className="weather-options">
            <fieldset className="views">
              <legend className="visually-hidden">Heatmap shows</legend>
              {VIEWS.map(([value, label]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="view"
                    checked={view === value}
                    onChange={() => setView(value)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <Legend view={view} loadLb={plan.load_lb} />
          </div>
          <Timeline
            key={plan.departure}
            hour={hour}
            onChange={setHour}
            departure={plan.departure}
            timezone={plan.timezone}
            routeId={routeId}
            track={tracks[selected]}
          />
        </div>
      )}
    </>
  )
}

function Legend({ view, loadLb }: { view: HeatView; loadLb: number }) {
  const ranges = legendRanges(view, loadLb)
  return (
    <ul className="legend">
      {RISK_LEVELS.map((level) => (
        <li key={level}>
          <i style={{ background: RISK_COLOR[level] }} />
          {RISK_LABEL[level]}
          {ranges[level] && <small>{ranges[level]}</small>}
        </li>
      ))}
    </ul>
  )
}
