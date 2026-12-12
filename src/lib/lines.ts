/**
 * One place that decides how a line is named for people. Shared by the
 * build-time GTFS script and the live-feed adapter so the stop list and the
 * departures never disagree.
 *
 * Tallinn's GTFS names tram routes "T1"…"T6" (route_type 900) and the live
 * feed sends the same "T4" with mode "tram". Riders, signs and the city's
 * own timetables say "tramm 4", so the prefix is dropped and the mode word
 * carries the meaning.
 */
export function publicLineName(shortName: string, isTram: boolean): string {
  const name = shortName.trim()
  if (isTram && /^T\d+[A-Za-z]?$/.test(name)) return name.slice(1)
  return name
}

/**
 * Transport mode codes, spelled the way the live SIRI feed spells them in its
 * first column ("bus", "trol", "tram", "train"), so a line in the stop list
 * and the same line in the departures carry the same mode. Anything the app
 * does not recognise becomes "other".
 */
export type LineMode = 'tram' | 'trol' | 'bus' | 'train' | 'other'

/**
 * Maps a GTFS route_type (basic or extended code) to a mode code.
 *
 * Tallinn's feed (checked 29 October 2026) uses 3 for buses, including the
 * night buses 91 to 96, 800 for trolleybuses and 900 for trams. The live feed
 * sends "trol" for the 800 lines. The other codes are mapped for safety in
 * case the city switches between basic and extended values.
 */
export function modeFromRouteType(routeType: string): LineMode {
  const t = routeType.trim()
  if (!/^\d+$/.test(t)) return 'other'
  const n = Number(t)
  if (n === 0 || (n >= 900 && n <= 999)) return 'tram'
  if (n === 11 || n === 800) return 'trol'
  if (n === 3 || (n >= 700 && n <= 799)) return 'bus'
  if (n === 2 || (n >= 100 && n <= 199)) return 'train'
  return 'other'
}

/** True for GTFS tram route types (900 to 999 extended, 0 basic). */
export function isTramRouteType(routeType: string): boolean {
  return modeFromRouteType(routeType) === 'tram'
}
