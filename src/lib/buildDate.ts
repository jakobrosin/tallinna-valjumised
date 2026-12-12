/**
 * The build date shown at the end of every screen (decision D10, 12 December
 * 2026), so a tester can tell which version is running. vite.config.ts
 * writes it into the bundle at build time as an ISO calendar date in
 * Europe/Tallinn ("2026-12-12"); nothing is computed at run time and no
 * inline script is involved. Wording is left to the i18n layer.
 */
import { calendarDate, type CalendarDate } from './calendarDate'

export type { CalendarDate }

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Reads "2026-12-12"; anything else, including an impossible date, gives null. */
export function parseBuildDate(iso: string | null | undefined): CalendarDate | null {
  const m = ISO_DATE.exec(iso ?? '')
  if (!m) return null
  return calendarDate(Number(m[1]), Number(m[2]), Number(m[3]))
}

/** The date this bundle was built, or null in a context that was not built by Vite. */
export const BUILD_DATE: CalendarDate | null = parseBuildDate(
  typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : null,
)
