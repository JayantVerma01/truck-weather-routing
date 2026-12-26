import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Point } from './request'

const HOUR = 3600
const NOW = Date.UTC(2026, 0, 10, 15, 30)
const TODAY = Date.UTC(2026, 0, 10) / 1000
const START = TODAY + 15 * HOUR
const END = START + 49 * HOUR

let service: ReturnType<typeof vi.fn>
let forecast: typeof import('./forecast')

/** Answers like Open-Meteo. The wind equals the number of hours since midnight today. */
function reply(_url: string, options: RequestInit) {
  const query = options.body as URLSearchParams
  const hour = (key: string) => Date.parse(`${query.get(key)}Z`) / 1000
  const [from, to] = [hour('start_hour'), hour('end_hour')]
  const time = Array.from({ length: (to - from) / HOUR + 1 }, (_, i) => from + i * HOUR)
  const calm = time.map(() => 0)
  const hourly = {
    time,
    wind_speed_10m: time.map((t) => (t - TODAY) / HOUR),
    wind_gusts_10m: calm,
    rain: calm,
    showers: calm,
    snowfall: calm,
  }
  const locations = query.get('latitude')!.split(',').map(() => ({ hourly }))
  return Promise.resolve(Response.json(locations.length === 1 ? locations[0] : locations))
}

function points(count: number): Point[] {
  return Array.from({ length: count }, (_, i) => [30 + i / 100, -100])
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW })
  service = vi.fn(reply)
  vi.stubGlobal('fetch', service)
  // Start each test with nothing saved.
  vi.resetModules()
  forecast = await import('./forecast')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('downloadSpan', () => {
  it('covers whole days in blocks of four', () => {
    expect(forecast.downloadSpan(START, END, NOW / 1000)).toEqual([TODAY, TODAY + 95 * HOUR])
  })

  it('stops at the end of the 16-day forecast', () => {
    const [, to] = forecast.downloadSpan(START, TODAY + 20 * 24 * HOUR, NOW / 1000)
    expect(to).toBe(TODAY + (16 * 24 - 1) * HOUR)
  })

  it('reaches back when the trip left before midnight', () => {
    expect(forecast.downloadSpan(TODAY - HOUR, END, NOW / 1000)[0]).toBe(TODAY - HOUR)
  })
})

describe('fetchForecasts', () => {
  it('returns exactly the hours asked for', async () => {
    const [first] = await forecast.fetchForecasts({ points: points(1), start: START, end: END })
    expect(first).toMatchObject({ lat: 30, lon: -100, start: START })
    expect([first.wind[0], first.wind.at(-1), first.wind.length]).toEqual([15, 64, 50])
  })

  it('reuses the download for a later departure', async () => {
    await forecast.fetchForecasts({ points: points(2), start: START, end: END })
    const later = { points: points(2), start: START + 3 * HOUR, end: END + 3 * HOUR }
    const [first] = await forecast.fetchForecasts(later)
    expect(first.wind[0]).toBe(18)
    expect(service).toHaveBeenCalledTimes(1)
  })

  it('downloads again after half an hour', async () => {
    const need = { points: points(2), start: START, end: END }
    await forecast.fetchForecasts(need)
    vi.advanceTimersByTime(31 * 60_000)
    await forecast.fetchForecasts(need)
    expect(service).toHaveBeenCalledTimes(2)
  })

  it('waits a full minute after the last download finishes', async () => {
    service.mockImplementation(async (url, options) => {
      await new Promise((resolve) => setTimeout(resolve, 5000))
      return reply(url, options)
    })
    const result = forecast.fetchForecasts({ points: points(700), start: START, end: END })
    await vi.advanceTimersByTimeAsync(64_000)
    expect(service).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(7000)
    expect(await result).toHaveLength(700)
    expect(service).toHaveBeenCalledTimes(7)
  })

  it('tries once more after a server error', async () => {
    service.mockResolvedValueOnce(new Response('', { status: 502 }))
    const need = { points: points(1), start: START, end: END }
    expect(await forecast.fetchForecasts(need)).toHaveLength(1)
    expect(service).toHaveBeenCalledTimes(2)
  })

  it('waits as long as a busy service asks, then tries again', async () => {
    service.mockResolvedValueOnce(
      new Response('{}', { status: 429, headers: { 'Retry-After': '20' } }),
    )
    const result = forecast.fetchForecasts({ points: points(1), start: START, end: END })
    await vi.advanceTimersByTimeAsync(19_000)
    expect(service).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await result).toHaveLength(1)
  })

  it('gives up when the wait is longer than a minute', async () => {
    service.mockResolvedValue(
      new Response('{}', { status: 429, headers: { 'Retry-After': '3600' } }),
    )
    const need = { points: points(1), start: START, end: END }
    await expect(forecast.fetchForecasts(need)).rejects.toThrow('busy')
    expect(service).toHaveBeenCalledTimes(1)
  })

  it('says when the weather service is busy', async () => {
    service.mockResolvedValue(new Response('{}', { status: 429 }))
    const need = { points: points(1), start: START, end: END }
    await expect(forecast.fetchForecasts(need)).rejects.toThrow('busy')
    expect(service).toHaveBeenCalledTimes(1)
  })
})
