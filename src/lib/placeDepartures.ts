import { stopResponse, type SiriMultiResponse } from '../adapters/siri'
import { departureRows, emptyReason, type DepartureRow, type Snapshot } from './departures'

/** One answer about all of a place's stops and the client clock when it arrived. */
export interface PlaceSnapshot {
  response: SiriMultiResponse
  fetchedAtMs: number
}

/**
 * What a place page shows under one stop's heading:
 * - `pending`: no answer yet (loading, failed or offline without data); nothing is shown.
 * - `rows`: its departure rows, grouped exactly as on the stop page.
 * - `empty`: nothing due ("none"), also when the answer left the stop out, which
 *   is how the feed answers for a stop with nothing due; or while stale every
 *   known departure has passed ("allPassed").
 */
export type PlaceStopContent =
  | { kind: 'pending' }
  | { kind: 'rows'; rows: DepartureRow[] }
  | { kind: 'empty'; reason: 'none' | 'allPassed' }

/** One stop's part of a place answer, in the shape a stop page's answer has; a stop left out has no departures. */
export function stopSnapshot(snapshot: PlaceSnapshot, liveId: string): Snapshot {
  return { response: stopResponse(snapshot.response, liveId), fetchedAtMs: snapshot.fetchedAtMs }
}

/** The content under one stop's heading. Rows are never merged across stops. */
export function placeStopContent(snapshot: PlaceSnapshot | null, liveId: string, nowMs: number, stale: boolean): PlaceStopContent {
  if (!snapshot) return { kind: 'pending' }
  const own = stopSnapshot(snapshot, liveId)
  const rows = departureRows(own, nowMs, stale)
  const empty = emptyReason(own, rows, stale)
  return empty ? { kind: 'empty', reason: empty } : { kind: 'rows', rows }
}

/**
 * Which sentence the first data or a successful Refresh announces:
 * "departures" ("Väljumised laaditud, 7 peatust.") when any stop has a
 * departure to show; "none" ("Lähiajal väljumisi ei ole.") when no stop
 * has anything due, including an answer with the header line alone.
 */
export function placeAnnouncementKind(
  snapshot: PlaceSnapshot | null,
  liveIds: readonly string[],
  nowMs: number,
): 'departures' | 'none' {
  if (!snapshot) return 'none'
  for (const liveId of liveIds) {
    if (departureRows(stopSnapshot(snapshot, liveId), nowMs, false).length > 0) return 'departures'
  }
  return 'none'
}
