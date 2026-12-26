import { useEffect, useState, type FormEvent } from 'react'
import { findTimezone, type TripRequest } from '../api'
import { addHours, toInputValue, zoneName } from '../lib/format'
import type { Place } from '../lib/places'
import { PlaceInput } from './PlaceInput'

const INTERVALS = [10, 25, 50]
const MAX_LOAD_LB = 80_000
const MAX_DAYS_AHEAD = 12

const EXAMPLE = {
  origin: { label: 'Denver, CO', lat: 39.7392, lon: -104.9849 },
  destination: { label: 'Chicago, IL', lat: 41.8756, lon: -87.6244 },
  load: '42000',
}

type Errors = Partial<Record<'origin' | 'destination' | 'departure' | 'load', string>>

type Props = {
  loading: boolean
  error: string | null
  onSubmit: (trip: TripRequest) => void
}

/** The dates the form allows, worked out once when it opens. */
function departureLimits() {
  const now = new Date()
  return {
    // The origin can be in an earlier time zone than the browser.
    min: toInputValue(addHours(now, -24)),
    max: toInputValue(addHours(now, MAX_DAYS_AHEAD * 24)),
  }
}

function nextHour() {
  const date = addHours(new Date(), 1)
  date.setMinutes(0, 0, 0)
  return toInputValue(date)
}

export function TripForm({ loading, error, onSubmit }: Props) {
  const [origin, setOrigin] = useState<Place | null>(null)
  const [destination, setDestination] = useState<Place | null>(null)
  const [departure, setDeparture] = useState(nextHour)
  const [limits] = useState(departureLimits)
  const [load, setLoad] = useState('')
  const [interval, setInterval] = useState(25)
  const [errors, setErrors] = useState<Errors>({})
  const [timezone, setTimezone] = useState<string | null>(null)

  useEffect(() => {
    if (!origin) return
    const request = new AbortController()
    // Only labels the departure field, so the form works without it.
    findTimezone(origin, request.signal).then(setTimezone, () => undefined)
    return () => {
      request.abort()
      setTimezone(null)
    }
  }, [origin])

  function submit(event: FormEvent) {
    event.preventDefault()
    const loadLb = Number(load)
    const found: Errors = {}
    if (!origin) found.origin = 'Choose a place from the list.'
    if (!destination) found.destination = 'Choose a place from the list.'
    if (!departure) found.departure = 'Enter a date and time.'
    if (!load.trim() || !(loadLb > 0)) found.load = 'Enter the load weight.'
    else if (loadLb > MAX_LOAD_LB) found.load = '80,000 lb is the most.'
    setErrors(found)
    if (origin && destination && !Object.keys(found).length) {
      onSubmit({ origin, destination, departure, loadLb, intervalMiles: interval })
    }
  }

  function fillExample() {
    setOrigin(EXAMPLE.origin)
    setDestination(EXAMPLE.destination)
    setLoad(EXAMPLE.load)
    setErrors({})
  }

  const zone = timezone && departure ? zoneName(new Date(departure), timezone) : null
  const untouched = !origin && !destination && !load

  return (
    <form className="trip-form" onSubmit={submit} noValidate>
      <div className="places">
        <PlaceInput
          label="Origin"
          placeholder="City or address"
          value={origin}
          error={errors.origin}
          onChange={setOrigin}
        />
        <PlaceInput
          label="Destination"
          placeholder="City or address"
          value={destination}
          error={errors.destination}
          onChange={setDestination}
        />
      </div>

      <div className="pair">
        <div className="field">
          <label htmlFor="departure">
            Departure <span className="hint">{zone ?? 'origin time'}</span>
          </label>
          <input
            id="departure"
            type="datetime-local"
            value={departure}
            min={limits.min}
            max={limits.max}
            aria-invalid={Boolean(errors.departure)}
            onChange={(event) => setDeparture(event.target.value)}
          />
          {errors.departure && <p className="field-error">{errors.departure}</p>}
        </div>
        <div className="field load">
          <label htmlFor="load">
            Load <span className="hint">lb</span>
          </label>
          <input
            id="load"
            type="text"
            inputMode="numeric"
            placeholder="38,500"
            value={load && Number(load).toLocaleString('en-US')}
            aria-invalid={Boolean(errors.load)}
            onChange={(event) => setLoad(event.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          {errors.load && <p className="field-error">{errors.load}</p>}
        </div>
      </div>

      <div className="actions">
        <fieldset className="intervals">
          <legend>Check weather every</legend>
          {INTERVALS.map((miles) => (
            <label key={miles}>
              <input
                type="radio"
                name="interval"
                checked={interval === miles}
                onChange={() => setInterval(miles)}
              />
              <span>{miles} mi</span>
            </label>
          ))}
        </fieldset>
        <button type="submit" className="primary" disabled={loading}>
          {loading ? 'Checking' : 'Compare routes'}
        </button>
      </div>

      {loading && <Progress />}
      {error && !loading && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {untouched && !loading && (
        <p className="example">
          No trip in mind?{' '}
          <button type="button" className="link" onClick={fillExample}>
            Use Denver to Chicago, 42,000 lb
          </button>
        </p>
      )}
    </form>
  )
}

function Progress() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 9000)
    return () => clearTimeout(timer)
  }, [])
  return (
    <p className="progress" role="status">
      {slow
        ? 'Still working. Cross-country trips can take a minute or two.'
        : 'Finding routes, then reading the forecast at each checkpoint.'}
    </p>
  )
}
