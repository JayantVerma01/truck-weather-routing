import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { planTrip, wakeServer, type TripPlan, type TripRequest } from './api'
import { Results } from './components/Results'
import { TripForm } from './components/TripForm'

// The map library is most of the bundle, so the form appears without waiting for it.
const MapStage = lazy(() =>
  import('./components/MapStage').then((module) => ({ default: module.MapStage })),
)

type Trip = { request: TripRequest; plan: TripPlan }

export function App() {
  const [trip, setTrip] = useState<Trip | null>(null)
  const [routeId, setRouteId] = useState('A')
  const [checkpoint, setCheckpoint] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stage = useRef<HTMLElement>(null)

  useEffect(wakeServer, [])

  async function submit(request: TripRequest) {
    setLoading(true)
    setError(null)
    try {
      const plan = await planTrip(request)
      setTrip({ request, plan })
      setRouteId(plan.recommendation.route_id)
      setCheckpoint(null)
      // On phones the map sits below the form.
      if (window.matchMedia('(max-width: 820px)').matches) {
        stage.current?.scrollIntoView({ behavior: 'smooth' })
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  function selectRoute(id: string) {
    if (id === routeId) return
    setRouteId(id)
    setCheckpoint(null)
  }

  return (
    <div className="layout">
      <div className="panel">
        <div className="panel-top">
          <header className="masthead">
            <h1>Truck weather routing</h1>
          </header>
          <TripForm loading={loading} error={error} onSubmit={submit} />
        </div>
        {trip && (
          <Results
            request={trip.request}
            plan={trip.plan}
            routeId={routeId}
            checkpoint={checkpoint}
            onSelectRoute={selectRoute}
            onSelectCheckpoint={setCheckpoint}
          />
        )}
      </div>
      <main className="stage" ref={stage}>
        <Suspense fallback={<div className="map" />}>
          <MapStage
            plan={trip?.plan ?? null}
            routeId={routeId}
            checkpoint={checkpoint}
            onSelectRoute={selectRoute}
            onSelectCheckpoint={setCheckpoint}
          />
        </Suspense>
      </main>
    </div>
  )
}
