/**
 * A day on the calendar, with no time and no time zone. Kept apart from
 * buildDate.ts, like tallinnDate.ts, so vite.config.ts can import it (the
 * changelog check, src/lib/changelog.ts) without the bundle's build-time
 * constant.
 */
export interface CalendarDate {
  year: number
  /** 1 to 12. */
  month: number
  /** 1 to 31. */
  day: number
}

/** The date when it exists on the calendar ("31. veebruar" does not), otherwise null. */
export function calendarDate(year: number, month: number, day: number): CalendarDate | null {
  if (![year, month, day].every(Number.isInteger)) return null
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  return { year, month, day }
}
