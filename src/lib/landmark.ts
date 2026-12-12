import { roundDistance, type RoundedDistance } from './distance'

/**
 * The landmark sentence above the location button once a position is known
 * (Jakob, 12 December 2026): the nearest stop's name and its rounded
 * distance. The nearest stop is the first item of the nearby list, so the
 * sentence and the first stop link always agree. Worked out on the device
 * from the list already in memory; no address service is asked.
 */
export interface Landmark {
  /** The provider's stop name, unchanged; the sentence never inflects it. */
  name: string
  distance: RoundedDistance
}

/** The nearest stop as a landmark, or null when the nearby list is empty. */
export function nearestLandmark(
  nearby: readonly { stop: { name: string }; distanceMetres?: number }[],
  approximate: boolean,
): Landmark | null {
  const first = nearby[0]
  if (!first || first.distanceMetres === undefined) return null
  return { name: first.stop.name, distance: roundDistance(first.distanceMetres, approximate) }
}
