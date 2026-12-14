import { MAX_STOPS_PER_REQUEST } from '../adapters/siri'
import { roundDistance } from './distance'
import { haversineMetres, type LatLon } from './geo'
import type { Stop } from './stops'

/**
 * Named places whose surrounding stops have a page of their own, at
 * /place/<slug>. The place's point stands in for the person's position in
 * the same nearest-stops calculation the first screen makes, so the page
 * shows what someone standing there would see. The words for each place
 * (its name, the elative of the identity sentence, the Home Screen name)
 * live in the strings file, keyed by slug.
 */
export interface Place {
  /**
   * The address part: lower-case ASCII, never changed or reused once
   * published, because bookmarks and Home Screen icons keep the address.
   */
  slug: PlaceSlug
  /** The city the place is in; every place is in Tallinn for now. */
  city: 'tallinn'
  /** The place itself: its main entrance, or the middle of the building where there is no single one. */
  point: LatLon
  /** Boarding stops up to this far from the point are shown, nearest first. */
  radiusMetres: number
}

/** The radius of a place unless its record sets another. */
export const DEFAULT_PLACE_RADIUS_METRES = 300

export type PlaceSlug =
  | 'bussijaam'
  | 'balti-jaam'
  | 'ulemiste-jaam'
  | 'lennujaam'
  | 'a-terminal'
  | 'd-terminal'
  | 'pimedate-liit'
  | 'pimedate-uhing'

/**
 * The places, in the order they are offered. Points are taken from a map:
 * Balti jaam is the station building (the railway yard's own point misses
 * the stops); the A-terminal's radius reaches the D-terminal bus stops
 * about 300 metres away; Eesti Pimedate Liit (Raua 1) is the corner of the
 * building at Gonsiori and Raua, with a radius that keeps it within the
 * feed's 15 stops.
 */
export const PLACES: readonly Place[] = [
  { slug: 'bussijaam', city: 'tallinn', point: { lat: 59.4273843, lon: 24.7735394 }, radiusMetres: DEFAULT_PLACE_RADIUS_METRES },
  { slug: 'balti-jaam', city: 'tallinn', point: { lat: 59.44, lon: 24.7372 }, radiusMetres: DEFAULT_PLACE_RADIUS_METRES },
  { slug: 'ulemiste-jaam', city: 'tallinn', point: { lat: 59.4235504, lon: 24.7971709 }, radiusMetres: DEFAULT_PLACE_RADIUS_METRES },
  { slug: 'lennujaam', city: 'tallinn', point: { lat: 59.417603, lon: 24.798393 }, radiusMetres: DEFAULT_PLACE_RADIUS_METRES },
  { slug: 'a-terminal', city: 'tallinn', point: { lat: 59.4447101, lon: 24.7618788 }, radiusMetres: 350 },
  { slug: 'd-terminal', city: 'tallinn', point: { lat: 59.4434918, lon: 24.7667353 }, radiusMetres: DEFAULT_PLACE_RADIUS_METRES },
  { slug: 'pimedate-liit', city: 'tallinn', point: { lat: 59.4354949, lon: 24.76272 }, radiusMetres: 250 },
  { slug: 'pimedate-uhing', city: 'tallinn', point: { lat: 59.4151396, lon: 24.7380969 }, radiusMetres: DEFAULT_PLACE_RADIUS_METRES },
]

/** The place with this slug, or null. Matching is exact: slugs are lower-case. */
export function placeBySlug(slug: string): Place | null {
  return PLACES.find((p) => p.slug === slug) ?? null
}

export interface PlaceStop {
  stop: Stop
  distanceMetres: number
}

/**
 * Every stop where one can board (a non-empty line list) within the place's
 * radius, nearest first. Stops at the same distance as shown (rounded to 10
 * metres) are ordered by their directions in Estonian alphabetical order,
 * as same-named search results are, then by id so the order never depends
 * on the stop list's own order.
 */
export function stopsWithinPlace(place: Place, stops: readonly Stop[]): PlaceStop[] {
  const out: PlaceStop[] = []
  for (const stop of stops) {
    if (stop.lines.length === 0) continue
    const distanceMetres = haversineMetres(place.point, stop)
    if (distanceMetres <= place.radiusMetres) out.push({ stop, distanceMetres })
  }
  return out.sort(comparePlaceStops)
}

/**
 * The stops a place page shows and asks the feed about: `stopsWithinPlace`
 * cut to `count`, which can never exceed the feed's limit of 15 stops per
 * request. The cut only guards the request; the place records are tested so
 * that no place has more stops than that within its radius.
 */
export function placeStops(place: Place, stops: readonly Stop[], count: number = MAX_STOPS_PER_REQUEST): PlaceStop[] {
  const limit = Math.max(0, Math.min(Math.floor(count), MAX_STOPS_PER_REQUEST))
  return stopsWithinPlace(place, stops).slice(0, limit)
}

function comparePlaceStops(a: PlaceStop, b: PlaceStop): number {
  return (
    shownMetres(a.distanceMetres) - shownMetres(b.distanceMetres) ||
    a.stop.directions.join(', ').localeCompare(b.stop.directions.join(', '), 'et') ||
    a.stop.id.localeCompare(b.stop.id)
  )
}

/** The distance as the page says it, so two stops that read the same are ordered by directions. */
function shownMetres(metres: number): number {
  const r = roundDistance(metres)
  return r.unit === 'metres' ? r.value : r.tenths * 100
}
