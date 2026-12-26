import type { RiskLevel } from './lib/risk'

export type Place = {
  label: string
  lat: number
  lon: number
  timezone: string
}

export type TripRequest = {
  origin: Place
  destination: Place
  departure: string
  loadLb: number
  intervalMiles: number
}

export type Checkpoint = {
  mile: number
  lat: number
  lon: number
  eta: string
  timezone: string
  road: string
  wind_mph: number
  gust_mph: number
  rain_in: number
  snow_in: number
  level: RiskLevel
  wind_level: RiskLevel
  rain_level: RiskLevel
  snow_level: RiskLevel
  raised_by_load: boolean
}

export type Section = {
  level: RiskLevel
  start_mile: number
  end_mile: number
  path: string
}

export type TruckRoute = {
  id: string
  name: string
  miles: number
  seconds: number
  arrival: string
  passable: boolean
  average_risk: number
  worst_level: RiskLevel
  miles_by_level: Record<RiskLevel, number>
  sections: Section[]
  checkpoints: Checkpoint[]
}

export type HeatLayer = 'wind' | 'rain' | 'snow'

export type Heatmap = {
  south: number
  west: number
  lat_step: number
  lon_step: number
  radius_miles: number
  nodes: [row: number, column: number][]
  scale: number
  layers: Record<HeatLayer, number[][]>
}

export type TripPlan = {
  departure: string
  timezone: string
  load_lb: number
  interval_miles: number
  routes_wanted: number
  recommendation: { route_id: string; passable: boolean; reason: string }
  routes: TruckRoute[]
  heatmap: Heatmap
}

const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_URL}/api/${path}`, options)
  } catch (error) {
    if (options?.signal?.aborted) throw error
    throw new Error('Could not reach the server. Check your connection and try again.')
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(firstMessage(body) ?? 'The server had a problem. Try again in a minute.')
  }
  return body as T
}

/** Error bodies are either {detail: "..."} or lists of messages keyed by field. */
function firstMessage(body: unknown): string | null {
  if (typeof body === 'string') return body
  if (body && typeof body === 'object') {
    for (const value of Object.values(body)) {
      const message = firstMessage(value)
      if (message) return message
    }
  }
  return null
}

export function searchPlaces(query: string, signal: AbortSignal) {
  return request<Place[]>(`places/?q=${encodeURIComponent(query)}`, { signal })
}

export function planTrip(trip: TripRequest) {
  return request<TripPlan>('trips/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: { lat: trip.origin.lat, lon: trip.origin.lon },
      destination: { lat: trip.destination.lat, lon: trip.destination.lon },
      departure: trip.departure,
      load_lb: trip.loadLb,
      interval_miles: trip.intervalMiles,
    }),
  })
}

/** Free hosting puts the API to sleep, so wake it while the form is being filled in. */
export function wakeServer() {
  request('health/').catch(() => undefined)
}
