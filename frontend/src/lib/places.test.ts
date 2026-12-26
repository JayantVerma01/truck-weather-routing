import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addressPlaces,
  cityPlaces,
  searchPlaces,
  spellings,
  splitState,
  type City,
  type Feature,
} from './places'

function feature(lon: number, lat: number, properties: Feature['properties']): Feature {
  return {
    geometry: { coordinates: [lon, lat] },
    properties: { countrycode: 'US', state: 'Texas', ...properties },
  }
}

describe('addressPlaces', () => {
  it('puts towns first, drops repeats and skips other countries', () => {
    const places = addressPlaces([
      feature(-95.6, 30.2, { osm_key: 'highway', name: 'Amarillo Drive', city: 'Magnolia' }),
      feature(-101.8, 35.2, { osm_key: 'place', name: 'Amarillo', type: 'city' }),
      feature(-101.8, 35.2, { osm_key: 'boundary', name: 'Amarillo', type: 'city' }),
      feature(-99.1, 19.4, { osm_key: 'place', name: 'Amarillo', countrycode: 'MX' }),
      feature(-101.9, 35.1, { housenumber: '12', street: 'Main St', city: 'Amarillo' }),
    ])
    expect(places.map((place) => place.label)).toEqual([
      'Amarillo, TX',
      'Amarillo Drive, Magnolia, TX',
      '12 Main St, Amarillo, TX',
    ])
    expect(places[0]).toMatchObject({ lat: 35.2, lon: -101.8 })
  })

  it('names businesses by address and counties without a city', () => {
    const labels = addressPlaces([
      feature(-97, 32, { name: 'Depot', housenumber: '5', street: 'Elm St', city: 'Dallas' }),
      feature(-101, 35, { name: 'Potter County', type: 'county', city: 'Amarillo' }),
    ]).map((place) => place.label)
    expect(labels).toEqual(['Depot, 5 Elm St, Dallas, TX', 'Potter County, TX'])
  })
})

function city(name: string, admin1: string, changes: Partial<City> = {}): City {
  return { name, admin1, latitude: 39, longitude: -100, feature_code: 'PPL', ...changes }
}

describe('cityPlaces', () => {
  it('keeps towns in the lower 48 and drops repeats', () => {
    const labels = cityPlaces([
      city('Salt Lake City', 'Utah', { feature_code: 'PPLA' }),
      city('Salt Lake', 'Hawaii', { latitude: 21.3, longitude: -157.9 }),
      city('Salt Lake Park', 'California', { feature_code: 'PRK' }),
      city('Salt Lake', 'Texas', { feature_code: 'PPLQ' }),
      city('Salt Lake', 'New Mexico'),
      city('Salt Lake', 'New Mexico'),
    ]).map((place) => place.label)
    expect(labels).toEqual(['Salt Lake City, UT', 'Salt Lake, NM'])
  })

  it('narrows by state while it is being typed', () => {
    const portlands = [city('Portland', 'Oregon'), city('Portland', 'Maine')]
    for (const state of ['M', 'me', 'Mai', 'Maine']) {
      expect(cityPlaces(portlands, state).map((place) => place.label)).toEqual(['Portland, ME'])
    }
  })

  it('names the capital the usual way', () => {
    const capital = city('Washington D.C.', 'District of Columbia', { feature_code: 'PPLC' })
    expect(cityPlaces([capital], 'DC')[0].label).toBe('Washington, DC')
  })
})

describe('splitState', () => {
  it('reads a state with or without a comma', () => {
    expect(splitState('Denver, co')).toEqual({ name: 'Denver', state: 'co' })
    expect(splitState('Denver CO')).toEqual({ name: 'Denver', state: 'CO' })
    expect(splitState('Denver,')).toEqual({ name: 'Denver', state: '' })
  })

  it('leaves half-typed names alone', () => {
    expect(splitState('Los al')).toEqual({ name: 'Los al', state: '' })
    expect(splitState('Fort XX')).toEqual({ name: 'Fort XX', state: '' })
  })
})

describe('spellings', () => {
  it('expands short forms', () => {
    expect(spellings('St. Louis')).toEqual(['Saint Louis', 'St Louis', 'St. Louis'])
    expect(spellings('ft worth')).toEqual(['Fort worth'])
    expect(spellings('Stockton')).toEqual(['Stockton'])
  })
})

describe('searchPlaces', () => {
  afterEach(() => vi.unstubAllGlobals())

  const signal = new AbortController().signal

  function serve(results: City[], features: Feature[] | null) {
    const service = vi.fn(async (url: string) => {
      if (url.includes('geocoding')) return Response.json({ results })
      if (features) return Response.json({ features })
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', service)
    return service
  }

  it('does not ask for addresses when a city matches', async () => {
    const service = serve([city('Omaha', 'Nebraska')], null)
    expect((await searchPlaces('Omaha', signal))[0].label).toBe('Omaha, NE')
    expect(service).toHaveBeenCalledTimes(1)
  })

  it('goes straight to addresses for a house number', async () => {
    const properties = { housenumber: '12', street: 'Main St', city: 'Amarillo' }
    const service = serve([], [feature(-101.9, 35.1, properties)])
    expect((await searchPlaces('12 Main St', signal))[0].label).toBe('12 Main St, Amarillo, TX')
    expect(service).toHaveBeenCalledTimes(1)
  })

  it('suggests a city when address search is down', async () => {
    serve([], null)
    await expect(searchPlaces('Main Street Dallas', signal)).rejects.toThrow('Try a city name')
  })
})
