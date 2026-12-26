import { describe, expect, it } from 'vitest'
import type { TruckRoute } from '../api'
import { decodePolyline, labelSpots, Track } from './track'

// Google's documented sample: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
const SAMPLE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@'

function route(path = SAMPLE): TruckRoute {
  const stop = (mile: number, eta: string, road: string) => ({ mile, eta, road })
  return {
    miles: 500,
    sections: [{ path }],
    checkpoints: [
      stop(0, '2026-01-01T06:00:00Z', 'I-5'),
      stop(100, '2026-01-01T08:00:00Z', 'US 20'),
      stop(500, '2026-01-01T16:00:00Z', 'US 20'),
    ],
  } as unknown as TruckRoute
}

describe('decodePolyline', () => {
  it('returns longitude first', () => {
    expect(decodePolyline(SAMPLE)).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ])
  })
})

describe('Track', () => {
  const track = new Track(route())

  it('finds the truck between checkpoints', () => {
    expect(track.at(1)).toEqual({ mile: 50, road: 'I-5', arrived: false })
    expect(track.at(6)).toEqual({ mile: 300, road: 'US 20', arrived: false })
  })

  it('stays at the destination after arriving', () => {
    expect(track.at(10)).toMatchObject({ mile: 500, arrived: true })
    expect(track.at(48)).toMatchObject({ mile: 500, arrived: true })
  })

  it('starts and ends on the ends of the line', () => {
    expect(track.pointAt(0)).toEqual([-120.2, 38.5])
    expect(track.pointAt(500)[0]).toBeCloseTo(-126.453)
  })
})

describe('labelSpots', () => {
  it('copes with a single route', () => {
    expect(labelSpots([new Track(route())])).toHaveLength(1)
  })
})
