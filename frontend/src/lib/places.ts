import { fetchService } from './request'

/**
 * Cities come from Open-Meteo. Photon (OpenStreetMap data) also knows streets, but its free
 * server is for occasional use, so it is only asked when no city matches.
 */
const CITIES_URL = 'https://geocoding-api.open-meteo.com/v1/search'
const ADDRESSES_URL = 'https://photon.komoot.io/api/'

export const MIN_QUERY_LENGTH = 3
const TIMEOUT_MS = 8000

// The lower 48 states
const [WEST, SOUTH, EAST, NORTH] = [-125, 24.4, -66.9, 49.4]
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

export type City = {
  name: string
  latitude: number
  longitude: number
  feature_code: string
  admin1?: string
  population?: number
}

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

  // A house number means an address.
  let places = /^\d/.test(text) ? [] : await searchCities(text, signal)
  if (!places.length && text.includes(' ')) places = await searchAddresses(text, signal)
  places = places.slice(0, MAX_RESULTS)
  found.set(key, places)
  return places
}

async function searchCities(text: string, signal: AbortSignal): Promise<Place[]> {
  const { name, state } = splitState(text)
  const lists = await Promise.all(
    spellings(name).map(async (spelling) => {
      const search = new URLSearchParams({ name: spelling, count: '50', countryCode: 'US' })
      const url = `${CITIES_URL}?${search}`
      const body = await fetchService<{ results?: City[] }>(
        'place search',
        url,
        { signal },
        TIMEOUT_MS,
      )
      return body.results ?? []
    }),
  )
  const cities = lists.flat()
  // Each list already has the best match first. Joined lists go by size instead.
  if (lists.length > 1) cities.sort((a, b) => (b.population ?? 0) - (a.population ?? 0))
  return cityPlaces(cities, state)
}

/** "Denver, co" and "Denver CO" both mean Denver in a state starting with "co". */
export function splitState(text: string): { name: string; state: string } {
  const comma = text.indexOf(',')
  if (comma > 0) return { name: text.slice(0, comma).trim(), state: text.slice(comma + 1).trim() }
  const [, name, code] = text.match(/^(.+) ([A-Z]{2})$/) ?? []
  if (Object.values(STATE_CODES).includes(code)) return { name, state: code }
  return { name: text, state: '' }
}

/** The city list spells out most short forms, but is not consistent about "Saint". */
export function spellings(name: string): string[] {
  const [, short, rest] = name.match(/^(st|saint|ft|mt)\.? (.+)$/i) ?? []
  switch (short?.toLowerCase()) {
    case 'st':
    case 'saint':
      return [`Saint ${rest}`, `St ${rest}`, `St. ${rest}`]
    case 'ft':
      return [`Fort ${rest}`]
    case 'mt':
      return [`Mount ${rest}`]
    default:
      return [name]
  }
}

export function cityPlaces(cities: City[], state = ''): Place[] {
  const wanted = state.toLowerCase()
  const places: Place[] = []
  for (const { name, latitude: lat, longitude: lon, feature_code, admin1 = '' } of cities) {
    // Skips parks, airports and towns that no longer exist.
    if (!/^PPL(?![HQW])/.test(feature_code)) continue
    if (lat < SOUTH || lat > NORTH || lon < WEST || lon > EAST) continue
    const code = STATE_CODES[admin1] ?? ''
    const matches = [admin1, code].some((option) => option.toLowerCase().startsWith(wanted))
    if (!matches) continue
    places.push({ label: `${name.replace(' D.C.', '')}, ${code || admin1}`, lat, lon })
  }
  return withoutRepeats(places)
}

async function searchAddresses(text: string, signal: AbortSignal): Promise<Place[]> {
  const search = new URLSearchParams({
    q: text,
    limit: '15',
    lang: 'en',
    bbox: [WEST, SOUTH, EAST, NORTH].join(),
  })
  try {
    const body = await fetchService<{ features?: Feature[] }>(
      'address search',
      `${ADDRESSES_URL}?${search}`,
      { signal },
      TIMEOUT_MS,
    )
    return addressPlaces(body.features ?? [])
  } catch (cause) {
    if (signal.aborted) throw cause
    throw new Error('No city matches, and address search is not responding. Try a city name.')
  }
}

export function addressPlaces(features: Feature[]): Place[] {
  // Cities and towns come before streets and businesses that share their name.
  const isTown = (feature: Feature) => Number(feature.properties.osm_key === 'place')
  const places = features
    .toSorted((a, b) => isTown(b) - isTown(a))
    .filter(({ properties }) => properties.countrycode === 'US')
    .map(({ geometry, properties }) => {
      const [lon, lat] = geometry.coordinates
      return { label: labelFor(properties), lat, lon }
    })
  return withoutRepeats(places.filter(({ label }) => label))
}

function withoutRepeats(places: Place[]): Place[] {
  const labels = new Set<string>()
  return places.filter(({ label }) => !labels.has(label) && labels.add(label))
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
