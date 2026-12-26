import type { TruckRoute } from '../api'

export type LngLat = [lng: number, lat: number]

export function decodePolyline(encoded: string): LngLat[] {
  const points: LngLat[] = []
  let index = 0
  let lat = 0
  let lng = 0

  function next() {
    let shift = 0
    let result = 0
    let chunk: number
    do {
      chunk = encoded.charCodeAt(index++) - 63
      result |= (chunk & 31) << shift
      shift += 5
    } while (chunk >= 32)
    return result & 1 ? ~(result >> 1) : result >> 1
  }

  while (index < encoded.length) {
    lat += next()
    lng += next()
    points.push([lng / 1e5, lat / 1e5])
  }
  return points
}

const RADIANS = Math.PI / 180

export function milesBetween([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const a =
    Math.sin(((lat2 - lat1) * RADIANS) / 2) ** 2 +
    Math.cos(lat1 * RADIANS) *
      Math.cos(lat2 * RADIANS) *
      Math.sin(((lng2 - lng1) * RADIANS) / 2) ** 2
  return 7917.6 * Math.asin(Math.sqrt(Math.min(1, a)))
}

/** Index of the last entry that is <= target in an ascending list. */
function lastAtOrBelow(values: ArrayLike<number>, target: number): number {
  let low = 0
  let high = values.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (values[middle] <= target) low = middle
    else high = middle - 1
  }
  return low
}

export type TruckPosition = { mile: number; road: string; arrived: boolean }

/** A route that can be looked up by mile or by time since departure. */
export class Track {
  readonly path: LngLat[]
  private readonly marks: Float64Array
  private readonly miles: number[]
  private readonly hours: number[]
  private readonly roads: string[]

  constructor(route: TruckRoute) {
    this.path = route.sections.flatMap((section) => decodePolyline(section.path))
    this.marks = new Float64Array(this.path.length)
    for (let i = 1; i < this.path.length; i++) {
      this.marks[i] = this.marks[i - 1] + milesBetween(this.path[i - 1], this.path[i])
    }
    const scale = route.miles / (this.marks.at(-1) || 1)
    for (let i = 0; i < this.marks.length; i++) this.marks[i] *= scale

    const start = Date.parse(route.checkpoints[0].eta)
    this.miles = route.checkpoints.map((checkpoint) => checkpoint.mile)
    this.hours = route.checkpoints.map((c) => (Date.parse(c.eta) - start) / 3_600_000)
    this.roads = route.checkpoints.map((checkpoint) => checkpoint.road)
  }

  get length() {
    return this.miles.at(-1)!
  }

  get arrivalHour() {
    return this.hours.at(-1)!
  }

  at(hour: number): TruckPosition {
    const last = this.hours.length - 1
    if (hour >= this.arrivalHour) {
      return { mile: this.length, road: this.roads[last], arrived: true }
    }
    const i = Math.min(lastAtOrBelow(this.hours, Math.max(0, hour)), last - 1)
    const share = (Math.max(0, hour) - this.hours[i]) / (this.hours[i + 1] - this.hours[i])
    return {
      mile: this.miles[i] + (this.miles[i + 1] - this.miles[i]) * share,
      road: this.roads[i],
      arrived: false,
    }
  }

  pointAt(mile: number): LngLat {
    const i = Math.min(lastAtOrBelow(this.marks, mile), this.path.length - 2)
    const gap = this.marks[i + 1] - this.marks[i]
    const share = gap ? Math.max(0, Math.min(1, (mile - this.marks[i]) / gap)) : 0
    const [a, b] = [this.path[i], this.path[i + 1]]
    return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]
  }
}

export type LabelSpot = { at: LngLat; below: boolean }

/**
 * Where to put each route's label: on a stretch the route does not share with the others,
 * as far from the labels already placed as possible, and on the side facing open space.
 */
export function labelSpots(tracks: Track[]): LabelSpot[] {
  const samples = tracks.map((track) =>
    Array.from({ length: 61 }, (_, i) => track.pointAt((track.length * i) / 60)),
  )
  const placed: LabelSpot[] = []
  samples.forEach((own, index) => {
    const others = samples.filter((_, i) => i !== index).flat()
    if (!others.length) {
      placed.push({ at: own[30], below: false })
      return
    }
    const spots = own.slice(6, -6).map((at) => {
      const gaps = others.map((other) => milesBetween(at, other))
      const gap = Math.min(...gaps)
      return { at, gap, below: at[1] < others[gaps.indexOf(gap)][1] }
    })
    const widest = Math.max(...spots.map((spot) => spot.gap))
    const clearance = ({ at }: { at: LngLat }) =>
      Math.min(...placed.map((label) => milesBetween(at, label.at)))
    const best = spots
      .filter((spot) => spot.gap >= widest * 0.7)
      .reduce((a, b) => (clearance(b) > clearance(a) ? b : a))
    placed.push({ at: best.at, below: best.below })
  })
  return placed
}
