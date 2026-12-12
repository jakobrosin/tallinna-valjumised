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

export const DEFAULT_RADIUS_METRES = 1500
export const DEFAULT_NEARBY_LIMIT = 8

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
