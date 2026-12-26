import { describe, expect, it } from 'vitest'
import { uniquePlaces, type Feature } from './places'

function feature(lon: number, lat: number, properties: Feature['properties']): Feature {
  return {
    geometry: { coordinates: [lon, lat] },
    properties: { countrycode: 'US', state: 'Texas', ...properties },
  }
}

describe('uniquePlaces', () => {
  it('puts towns first, drops repeats and skips other countries', () => {
    const places = uniquePlaces([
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
    const labels = uniquePlaces([
      feature(-97, 32, { name: 'Depot', housenumber: '5', street: 'Elm St', city: 'Dallas' }),
      feature(-101, 35, { name: 'Potter County', type: 'county', city: 'Amarillo' }),
    ]).map((place) => place.label)
    expect(labels).toEqual(['Depot, 5 Elm St, Dallas, TX', 'Potter County, TX'])
  })
})
