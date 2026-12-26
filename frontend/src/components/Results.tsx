import type { TripPlan, TripRequest } from '../api'
import { formatFull } from '../lib/format'
import { CheckpointTable } from './CheckpointTable'
import { RouteTable } from './RouteTable'

type Props = {
  request: TripRequest
  plan: TripPlan
  routeId: string
  checkpoint: number | null
  onSelectRoute: (id: string) => void
  onSelectCheckpoint: (index: number | null) => void
}

export function Results(props: Props) {
  const { request, plan, routeId, checkpoint, onSelectRoute, onSelectCheckpoint } = props
  const best = plan.routes.find((route) => route.id === plan.recommendation.route_id)!
  const selected = plan.routes.find((route) => route.id === routeId)!

  return (
    <div className="results">
      <section className={plan.recommendation.passable ? 'verdict' : 'verdict stop'}>
        <p className="trip-line">
          {request.origin.label} to {request.destination.label}, leaving{' '}
          {formatFull(new Date(plan.departure), plan.timezone)}, {plan.load_lb.toLocaleString('en-US')}{' '}
          lb
        </p>
        {plan.recommendation.passable ? (
          <>
            <h2>
              Take Route {best.id}, {best.name}
            </h2>
            <p>{plan.recommendation.reason}</p>
          </>
        ) : (
          <>
            <h2>Do not leave at this time</h2>
            <p>
              Every route crosses No Travel weather. Route {best.id} has the least of it. Try another
              departure time.
            </p>
          </>
        )}
      </section>

      <RouteTable
        routes={plan.routes}
        recommendedId={plan.recommendation.passable ? best.id : null}
        selectedId={routeId}
        onSelect={onSelectRoute}
      />
      {plan.routes.length < plan.routes_wanted && (
        <p className="footnote">
          Only {plan.routes.length} clearly different truck{' '}
          {plan.routes.length === 1 ? 'route exists' : 'routes exist'} for this trip.
        </p>
      )}

      <CheckpointTable
        route={selected}
        interval={plan.interval_miles}
        selected={checkpoint}
        onSelect={onSelectCheckpoint}
      />
      <p className="footnote">
        Times assume driving straight through, with no fuel or rest stops. Risk uses sustained wind.
        Forecast by Open-Meteo.
      </p>
    </div>
  )
}
