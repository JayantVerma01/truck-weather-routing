const HOUR_MS = 3_600_000

export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} hr ${minutes % 60} min` : `${minutes} min`
}

export function formatMiles(miles: number): string {
  return Math.round(miles).toLocaleString('en-US')
}

function parts(date: Date, timeZone: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-US', { timeZone, ...options }).format(date)
}

/** "Fri, 9:12 AM" */
export function formatDayTime(date: Date, timeZone: string): string {
  const day = parts(date, timeZone, { weekday: 'short' })
  return `${day}, ${parts(date, timeZone, { hour: 'numeric', minute: '2-digit' })}`
}

/** "Fri, Dec 25, 9:12 AM MST" */
export function formatFull(date: Date, timeZone: string): string {
  return parts(date, timeZone, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

export function zoneName(date: Date, timeZone: string): string {
  const full = parts(date, timeZone, { hour: 'numeric', timeZoneName: 'short' })
  return full.split(' ').at(-1) ?? ''
}

export function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * HOUR_MS)
}

/** Value for a datetime-local input, using the browser's clock. */
export function toInputValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return shifted.toISOString().slice(0, 16)
}
