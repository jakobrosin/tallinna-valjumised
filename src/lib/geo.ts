export interface LatLon {
  lat: number
  lon: number
}

const EARTH_RADIUS_M = 6_371_008.8

/** Great-circle distance in metres (Haversine). */
export function haversineMetres(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const la1 = toRad(a.lat)
  const la2 = toRad(b.lat)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export interface WithDistance<T> {
  item: T
  distanceMetres: number
}

/** The first screen's search radius: no stop farther than this is ever listed. */
export const DEFAULT_RADIUS_METRES = 1500
/** The least the first screen lists when that many stops are within the search radius. */
export const DEFAULT_NEARBY_LIMIT = 8
/** Every stop at most this far away is listed, however many there are. */
export const NEARBY_ALL_WITHIN_METRES = 300

/** Closest `limit` items within `radiusMetres`, nearest first. */
export function nearest<T extends LatLon>(
  origin: LatLon,
  items: readonly T[],
  radiusMetres = DEFAULT_RADIUS_METRES,
  limit = DEFAULT_NEARBY_LIMIT,
): WithDistance<T>[] {
  const out: WithDistance<T>[] = []
  for (const item of items) {
    const d = haversineMetres(origin, item)
    if (d <= radiusMetres) out.push({ item, distanceMetres: d })
  }
  out.sort((a, b) => a.distanceMetres - b.distanceMetres)
  return out.slice(0, limit)
}

/**
 * The first screen's rule, on candidates already measured: every one within
 * `allWithinMetres` (300) of the person, nearest first; when that gives fewer
 * than `minimum` (8), the nearest `minimum` within `radiusMetres` (1500)
 * instead. A distance exactly at a limit counts as within it. In a dense
 * centre a person standing among a dozen stops sees all of them; elsewhere
 * the list is never shorter than it used to be.
 */
export function selectNearby<T>(
  measured: readonly WithDistance<T>[],
  allWithinMetres = NEARBY_ALL_WITHIN_METRES,
  minimum = DEFAULT_NEARBY_LIMIT,
  radiusMetres = DEFAULT_RADIUS_METRES,
): WithDistance<T>[] {
  const inRadius = measured.filter((m) => m.distanceMetres <= radiusMetres)
  inRadius.sort((a, b) => a.distanceMetres - b.distanceMetres)
  const close = inRadius.filter((m) => m.distanceMetres <= allWithinMetres)
  return close.length >= minimum ? close : inRadius.slice(0, minimum)
}

/** The stops the first screen lists for a position (see `selectNearby`), nearest first. */
export function nearbyStops<T extends LatLon>(origin: LatLon, items: readonly T[]): WithDistance<T>[] {
  return selectNearby(items.map((item) => ({ item, distanceMetres: haversineMetres(origin, item) })))
}
