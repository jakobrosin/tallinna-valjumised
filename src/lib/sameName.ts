import type { Stop } from './stops'

/**
 * Same-named platforms that the stop page cannot tell apart by their
 * directions (decision D8, 12 December 2026). Two Vabaduse väljak platforms
 * both read "Suunas Viru keskus, Balti jaam."; for such stops the identity
 * line adds the lines, "Bussid 21, 41.", so the person can confirm which one
 * opened.
 *
 * Returns the ids of every stop for which another stop has exactly the same
 * name and the same set of directions (order ignored, the cut-directions flag
 * ignored). Computed once when the stop list loads; pure, so it is tested
 * against the committed list.
 */
export function stopsSharingNameAndDirections(stops: readonly Stop[]): ReadonlySet<string> {
  const groups = new Map<string, string[]>()
  for (const stop of stops) {
    // A separator that cannot occur in a GTFS name or headsign.
    const key = [stop.name, ...[...stop.directions].sort()].join('\u0000')
    const ids = groups.get(key)
    if (ids) ids.push(stop.id)
    else groups.set(key, [stop.id])
  }
  const out = new Set<string>()
  for (const ids of groups.values()) if (ids.length > 1) for (const id of ids) out.add(id)
  return out
}
