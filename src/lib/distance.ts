/**
 * Distance rounding for the stop link (DESIGN.md section 7.1). The wording
 * lives in the i18n layer; this decides only the numbers, so the rules are
 * testable without any language.
 */

/**
 * A reported accuracy worse than this many metres makes the location
 * approximate: distances say "umbes" and are rounded to 100 metres, and the
 * notice is shown. 100 metres since 12 December 2026 (decision D9; it was
 * 500), because a fix good to 65 metres can swap the two sides of a street.
 * To be tuned at a real stop on the device.
 */
export const APPROXIMATE_ACCURACY_METRES = 100

export type RoundedDistance =
  | { unit: 'metres'; value: number; approximate: boolean }
  /** Kilometres in tenths, so 1.4 km is 14; the i18n layer writes the decimal comma. */
  | { unit: 'kilometres'; tenths: number; approximate: boolean }

/**
 * Exact location: at least 10 metres (nothing ever reads "0 meetri"), then
 * the nearest 10 metres, and kilometres with one decimal once the rounded
 * metre value would reach 1000, so 995 to 999 metres never read "1000 meetri".
 *
 * Approximate location: the nearest 100 metres, at least 100, and
 * kilometres from the same switch point.
 */
export function roundDistance(metres: number, approximate = false): RoundedDistance {
  const m = Number.isFinite(metres) && metres > 0 ? metres : 0
  const step = approximate ? 100 : 10
  const rounded = Math.max(step, Math.round(m / step) * step)
  if (rounded >= 1000) {
    // Integer arithmetic on whole metres avoids 9.95 rounding down in floating point.
    const tenths = Math.max(10, Math.floor((Math.round(m) + 50) / 100))
    return { unit: 'kilometres', tenths, approximate }
  }
  return { unit: 'metres', value: rounded, approximate }
}

/** True when the reported accuracy is too coarse to claim distances to the metre. */
export function isApproximate(accuracyMetres: number | null | undefined): boolean {
  return typeof accuracyMetres === 'number' && accuracyMetres > APPROXIMATE_ACCURACY_METRES
}
