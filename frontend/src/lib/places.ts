import { fetchService } from './request'

/** Place search through Photon (OpenStreetMap data). */
const PLACES_URL = 'https://photon.komoot.io/api/'

// The lower 48 states: west, south, east, north.
const SERVICE_AREA = [-125, 24.4, -66.9, 49.4]
const MAX_RESULTS = 6

const STATE_CODES: Record<string, string> = {
  Alabama: 'AL', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO',
  Connecticut: 'CT', Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA',
  Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY',
  Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI',
  Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV',
  'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY',
  'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR',
  Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD',
  Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA',
  'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
}

export type Place = { label: string; lat: number; lon: number }

type Properties = {
  countrycode?: string
  osm_key?: string
  type?: string
  name?: string
  housenumber?: string
  street?: string
  city?: string
  state?: string
}

export type Feature = {
  geometry: { coordinates: [lon: number, lat: number] }
  properties: Properties
}

const found = new Map<string, Place[]>()

export async function searchPlaces(query: string, signal: AbortSignal): Promise<Place[]> {
  const text = query.replace(/\s+/g, ' ').trim().slice(0, 120)
  const key = text.toLowerCase()
  const known = found.get(key)
  if (known) return known

  const search = new URLSearchParams({
    q: text,
    limit: '15',
    lang: 'en',
    bbox: SERVICE_AREA.join(),
  })
  const body = await fetchService<{ features?: Feature[] }>(
    'place search',
    `${PLACES_URL}?${search}`,
    { signal },
    8000,
  )
  const places = uniquePlaces(body.features ?? []).slice(0, MAX_RESULTS)
  found.set(key, places)
  return places
}

export function uniquePlaces(features: Feature[]): Place[] {
  // Cities and towns come before streets and businesses that share their name.
  const isTown = (feature: Feature) => Number(feature.properties.osm_key === 'place')
  const places = new Map<string, Place>()
  for (const { geometry, properties } of features.toSorted((a, b) => isTown(b) - isTown(a))) {
    if (properties.countrycode !== 'US') continue
    const label = labelFor(properties)
    if (!label || places.has(label)) continue
    const [lon, lat] = geometry.coordinates
    places.set(label, { label, lat, lon })
  }
  return [...places.values()]
}

function labelFor(properties: Properties): string {
  const { name, housenumber, city, type } = properties
  const state = STATE_CODES[properties.state ?? ''] ?? properties.state
  const street = [housenumber, properties.street].filter(Boolean).join(' ')
  const title = name || street
  if (type === 'county') return [title, state].filter(Boolean).join(', ')
  return [
    title,
    name && housenumber ? street : '',
    city === title ? '' : city,
    state === title ? '' : state,
  ]
    .filter(Boolean)
    .join(', ')
}
