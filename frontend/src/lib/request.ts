export type Point = [lat: number, lon: number]

class ServiceError extends Error {}

/** The service's limit was reached. `waitMs` is how long it asked us to wait, if it said. */
export class BusyError extends ServiceError {
  waitMs: number | null

  constructor(service: string, retryAfter: string | null) {
    super(`The ${service} service is busy. Wait a minute and try again.`)
    this.waitMs = Number(retryAfter) > 0 ? Number(retryAfter) * 1000 : null
  }
}

/**
 * Calls one of the public services. They stall now and then, so a request that times out
 * or gets a server error is tried once more.
 */
export async function fetchService<T>(
  service: string,
  url: string,
  options: RequestInit = {},
  timeoutMs = 15_000,
): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const limit = AbortSignal.timeout(timeoutMs)
    const signal = options.signal ? AbortSignal.any([options.signal, limit]) : limit
    try {
      const response = await fetch(url, { ...options, signal })
      if (response.ok) return (await response.json()) as T
      if (response.status === 429) {
        throw new BusyError(service, response.headers.get('retry-after'))
      }
      if (response.status < 500) break
    } catch (cause) {
      if (options.signal?.aborted || cause instanceof ServiceError) throw cause
    }
  }
  throw new ServiceError(`The ${service} service is not responding. Try again in a minute.`)
}
