import type { SiriMultiResponse } from '../adapters/siri'
import { departureRows, emptyReason, type DepartureRow, type Snapshot } from './departures'

/** One answer about all of a place's stops and the client clock when it arrived. */
export interface PlaceSnapshot {
  response: SiriMultiResponse
  fetchedAtMs: number
}

/**
 * What a place page shows under one stop's heading:
 * - `pending`: no answer yet (loading, failed or offline without data); nothing is shown.
 * - `missing`: the latest answer left this stop out, so nothing is known about it.
 * - `rows`: its departure rows, grouped exactly as on the stop page.
 * - `empty`: nothing due ("none"), or while stale every known departure has passed ("allPassed").
 */
export type PlaceStopContent =
  | { kind: 'pending' }
  | { kind: 'missing' }
  | { kind: 'rows'; rows: DepartureRow[] }
  | { kind: 'empty'; reason: 'none' | 'allPassed' }

/** One stop's part of a place answer, in the shape a stop page's answer has; null when the answer left it out. */
export function stopSnapshot(snapshot: PlaceSnapshot, liveId: string): Snapshot | null {
  const response = snapshot.response.stops.get(liveId)
  return response ? { response, fetchedAtMs: snapshot.fetchedAtMs } : null
}

/** The content under one stop's heading. Rows are never merged across stops. */
export function placeStopContent(snapshot: PlaceSnapshot | null, liveId: string, nowMs: number, stale: boolean): PlaceStopContent {
  if (!snapshot) return { kind: 'pending' }
  const own = stopSnapshot(snapshot, liveId)
  if (!own) return { kind: 'missing' }
  const rows = departureRows(own, nowMs, stale)
  const empty = emptyReason(own, rows, stale)
  return empty ? { kind: 'empty', reason: empty } : { kind: 'rows', rows }
}

/**
 * Which sentence the first data or a successful Refresh announces:
 * "departures" ("Väljumised laaditud, 7 peatust.") when any stop has a
 * departure to show, or when the answer left some stop out (nothing is
 * known about it, so "no departures" would be a false claim); "none"
 * ("Lähiajal väljumisi ei ole.") only when every stop answered and none
 * has anything due.
 */
export function placeAnnouncementKind(
  snapshot: PlaceSnapshot | null,
  liveIds: readonly string[],
  nowMs: number,
): 'departures' | 'none' {
  if (!snapshot) return 'none'
  let anyMissing = false
  for (const liveId of liveIds) {
    const own = stopSnapshot(snapshot, liveId)
    if (!own) {
      anyMissing = true
      continue
    }
    if (departureRows(own, nowMs, false).length > 0) return 'departures'
  }
  return anyMissing ? 'departures' : 'none'
}
