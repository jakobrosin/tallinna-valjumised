/**
 * One place that decides how a line is named for people. Shared by the
 * build-time GTFS script and the live-feed adapter so the stop list and the
 * departures never disagree.
 *
 * The rule (Jakob, 14 December 2026): a line is called by the city's own
 * name, unchanged apart from surrounding spaces. Tallinn named its lines so
 * that no two share a name across modes: buses are plain numbers (1 to 6
 * included), trolleybuses 72 and 81 to 85, and trams T1 to T6. The GTFS
 * route_short_name and the live feed both send "T4" for tram 4, so the app
 * shows and speaks "tramm T4". Until this date the T was dropped, on the
 * unverified assumption that signs said "tramm 4"; a Tallinn rider corrected
 * that, and without the T a tram would share its name with a bus.
 */
export function publicLineName(shortName: string): string {
  return shortName.trim()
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
