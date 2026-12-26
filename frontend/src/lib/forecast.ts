import { BusyError, fetchService, type Point } from './request'

/**
 * Hourly forecasts from Open-Meteo. The browser downloads them because free use is limited
 * by address, and a hosted server shares its address with other people's apps.
 */
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'

const HOUR = 3600
const DAY = 24 * HOUR
const FORECAST_DAYS = 16
const BLOCK_DAYS = 4
const KEEP_MS = 30 * 60_000

const POINTS_PER_REQUEST = 100
const POINTS_AT_ONCE = 500
// The free tier counts every location, up to 600 a minute.
const POINTS_PER_MINUTE = 580
const MINUTE_MS = 60_000

const VARIABLES = {
  wind: 'wind_speed_10m',
  gust: 'wind_gusts_10m',
  rain: 'rain',
  showers: 'showers',
  snow: 'snowfall',
} as const

type Series = Record<keyof typeof VARIABLES, (number | null)[]>

/** Hourly values for one place. `start` is unix time. */
export type Forecast = Series & { lat: number; lon: number; start: number }

/** What the server needs. `start` and `end` are unix times on the hour. */
export type ForecastNeed = { points: Point[]; start: number; end: number }

type Location = { hourly: { time: number[] } & Record<string, (number | null)[]> }

const saved = new Map<string, { forecast: Forecast; until: number }>()
let used: { at: number; points: number }[] = []

export async function fetchForecasts({ points, start, end }: ForecastNeed): Promise<Forecast[]> {
  const now = Date.now()
  for (const [key, { until }] of saved) if (until <= now) saved.delete(key)

  const missing = points.filter((point) => !covers(saved.get(String(point))?.forecast, start, end))
  const span = downloadSpan(start, end, now / 1000)
  for (const group of chunks(missing, POINTS_AT_ONCE)) {
    await waitForRoom(group.length)
    try {
      await Promise.all(chunks(group, POINTS_PER_REQUEST).map((batch) => download(batch, span)))
    } finally {
      // Counted from the end, because the service counts each request when it arrives.
      used.push({ at: Date.now(), points: group.length })
    }
  }
  return points.map((point) => trim(saved.get(String(point))!.forecast, start, end))
}

/** Whole days from today, in blocks, so a changed departure can reuse the download. */
export function downloadSpan(start: number, end: number, now: number): [from: number, to: number] {
  const today = Math.floor(now / DAY) * DAY
  const blocks = Math.ceil((end + HOUR - today) / DAY / BLOCK_DAYS)
  const days = Math.min(FORECAST_DAYS, blocks * BLOCK_DAYS)
  return [Math.min(today, start), today + days * DAY - HOUR]
}

async function download(points: Point[], span: [number, number]) {
  let body: Location | Location[]
  try {
    body = await request(points, span)
  } catch (cause) {
    // Another tab or someone on the same network may have used up this minute.
    if (!(cause instanceof BusyError) || !cause.waitMs || cause.waitMs > MINUTE_MS) throw cause
    await sleep(cause.waitMs)
    body = await request(points, span)
  }
  // A single location comes back as an object instead of a list.
  const locations = Array.isArray(body) ? body : [body]
  if (locations.length !== points.length) {
    throw new Error('The weather service returned an incomplete forecast.')
  }
  const until = Date.now() + KEEP_MS
  locations.forEach(({ hourly }, index) => {
    const [lat, lon] = points[index]
    const values = series((name) => hourly[VARIABLES[name]])
    saved.set(String(points[index]), {
      forecast: { lat, lon, start: hourly.time[0], ...values },
      until,
    })
  })
}

function request(points: Point[], [from, to]: [number, number]) {
  return fetchService<Location | Location[]>('weather', FORECAST_URL, {
    method: 'POST',
    body: new URLSearchParams({
      latitude: points.map(([lat]) => lat).join(),
      longitude: points.map(([, lon]) => lon).join(),
      hourly: Object.values(VARIABLES).join(),
      wind_speed_unit: 'mph',
      precipitation_unit: 'inch',
      timeformat: 'unixtime',
      timezone: 'GMT',
      start_hour: hourText(from),
      end_hour: hourText(to),
    }),
  })
}

function series(read: (name: keyof Series) => (number | null)[]): Series {
  return {
    wind: read('wind'),
    gust: read('gust'),
    rain: read('rain'),
    showers: read('showers'),
    snow: read('snow'),
  }
}

function covers(forecast: Forecast | undefined, start: number, end: number): boolean {
  if (!forecast) return false
  return forecast.start <= start && end <= forecast.start + (forecast.wind.length - 1) * HOUR
}

/** Only the hours the server asked for, to keep the upload small. */
function trim(forecast: Forecast, start: number, end: number): Forecast {
  const first = (start - forecast.start) / HOUR
  const last = (end - forecast.start) / HOUR
  const { lat, lon } = forecast
  return { lat, lon, start, ...series((name) => forecast[name].slice(first, last + 1)) }
}

/** Waits until `points` more fit in the last minute's allowance. */
async function waitForRoom(points: number) {
  for (;;) {
    const now = Date.now()
    used = used.filter(({ at }) => at > now - MINUTE_MS)
    const total = used.reduce((sum, entry) => sum + entry.points, points)
    if (!used.length || total <= POINTS_PER_MINUTE) return
    await sleep(used[0].at + MINUTE_MS - now)
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** "2026-01-10T06:00" */
function hourText(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 16)
}

function chunks<T>(items: T[], size: number): T[][] {
  const groups: T[][] = []
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size))
  return groups
}
