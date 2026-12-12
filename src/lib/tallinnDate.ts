/**
 * Kept apart from buildDate.ts so vite.config.ts and the browser tests can
 * import it without the bundle's build-time constant.
 */

/** The calendar date of `at` in Europe/Tallinn as "2026-12-12"; used by vite.config.ts at build time. */
export function tallinnIsoDate(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Tallinn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}
