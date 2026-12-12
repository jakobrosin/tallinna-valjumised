/**
 * The build date shown at the end of every screen (decision D10, 12 December
 * 2026), so a tester can tell which version is running. vite.config.ts
 * writes it into the bundle at build time as an ISO calendar date in
 * Europe/Tallinn ("2026-12-12"); nothing is computed at run time and no
 * inline script is involved. Wording is left to the i18n layer.
 */

export interface CalendarDate {
  year: number
  /** 1 to 12. */
  month: number
  /** 1 to 31. */
  day: number
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Reads "2026-12-12"; anything else, including an impossible date, gives null. */
export function parseBuildDate(iso: string | null | undefined): CalendarDate | null {
  const m = ISO_DATE.exec(iso ?? '')
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  return { year, month, day }
}

/** The date this bundle was built, or null in a context that was not built by Vite. */
export const BUILD_DATE: CalendarDate | null = parseBuildDate(
  typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : null,
)
