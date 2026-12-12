/**
 * Estonian month names in the nominative, which is what follows an ordinal
 * day in a written-out date: "12. detsember 2026" (the day's full stop
 * makes it ordinal). The one list: `et.ts` uses it for the footer's build
 * date, and the changelog's release headings are dates in the same form
 * (src/lib/changelog.ts, checked at build time by vite.config.ts).
 *
 * A file of its own with no imports, because vite.config.ts imports it and
 * that project resolves modules the Node way; et.ts itself imports the
 * app's types and cannot be loaded there.
 */
export const MONTHS = [
  'jaanuar',
  'veebruar',
  'märts',
  'aprill',
  'mai',
  'juuni',
  'juuli',
  'august',
  'september',
  'oktoober',
  'november',
  'detsember',
] as const
