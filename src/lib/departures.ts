import type { SiriDeparture, SiriResponse } from '../adapters/siri'
import { arrivalDisplay, formatClock } from './time'

/** Departures more than this far in the past are dropped. */
export const PAST_TOLERANCE_SECONDS = 30

export interface Arrival {
  /** Seconds from `nowMs` until the arrival (negative if past). */
  remainingSeconds: number
  /** Absolute arrival instant, for clock-time display. */
  arrivalMs: number
  hasPrediction: boolean
}

export interface DepartureGroup {
  key: string
  mode: string
  line: string
  destination: string
  next: Arrival
  following: Arrival | null
}

export interface Snapshot {
  response: SiriResponse
  /** Client clock when the response was received. */
  fetchedAtMs: number
}

/**
 * Every arrival is anchored to the client clock at the moment the response
 * arrived plus the feed's seconds-until value. Nothing here resolves a
 * service day, so the night the clocks change cannot shift a time by an
 * hour or drop a departure.
 */
function arrivalFor(d: SiriDeparture, snapshot: Snapshot, nowMs: number): Arrival {
  // The view's clock ticks coarsely, so `nowMs` can predate the response;
  // time elapsed since the response is never negative.
  const elapsed = Math.max(0, nowMs - snapshot.fetchedAtMs) / 1000
  return {
    remainingSeconds: d.secondsUntil - elapsed,
    arrivalMs: snapshot.fetchedAtMs + d.secondsUntil * 1000,
    hasPrediction: d.hasPrediction,
  }
}

/**
 * Groups departures by mode + line + destination, keeps the next two per
 * group, drops clearly past departures and sorts groups by next arrival.
 */
export function groupDepartures(snapshot: Snapshot, nowMs: number): DepartureGroup[] {
  const byKey = new Map<string, { mode: string; line: string; destination: string; arrivals: Arrival[] }>()

  for (const d of snapshot.response.departures) {
    const arrival = arrivalFor(d, snapshot, nowMs)
    if (arrival.remainingSeconds < -PAST_TOLERANCE_SECONDS) continue
    const key = `${d.mode}|${d.line}|${d.destination}`
    let g = byKey.get(key)
    if (!g) {
      g = { mode: d.mode, line: d.line, destination: d.destination, arrivals: [] }
      byKey.set(key, g)
    }
    g.arrivals.push(arrival)
  }

  const groups: DepartureGroup[] = []
  for (const [key, g] of byKey) {
    g.arrivals.sort((a, b) => a.remainingSeconds - b.remainingSeconds)
    groups.push({
      key,
      mode: g.mode,
      line: g.line,
      destination: g.destination,
      next: g.arrivals[0],
      following: g.arrivals[1] ?? null,
    })
  }
  groups.sort((a, b) => a.next.remainingSeconds - b.next.remainingSeconds)
  return groups
}

/**
 * How one arrival is presented. `clock` with `basis` "plan" is the last
 * known prediction shown once the data is stale; "schedule" marks a row
 * that never had a prediction, so it keeps saying "graafiku järgi".
 */
export type ArrivalView =
  | { kind: 'now'; scheduled: boolean }
  | { kind: 'minutes'; minutes: number; scheduled: boolean }
  | { kind: 'clock'; hhmm: string; scheduled: boolean }

export interface DepartureRow {
  key: string
  mode: string
  line: string
  destination: string
  /** True once the data is stale: the row shows clock times and never counts down. */
  stale: boolean
  next: ArrivalView
  following: ArrivalView | null
}

function liveArrival(a: Arrival): ArrivalView {
  const d = arrivalDisplay(a.remainingSeconds, a.arrivalMs)
  const scheduled = !a.hasPrediction
  if (d.kind === 'now') return { kind: 'now', scheduled }
  if (d.kind === 'minutes') return { kind: 'minutes', minutes: d.minutes, scheduled }
  return { kind: 'clock', hhmm: d.hhmm, scheduled }
}

/** Stale: the last known clock time, never minutes, so nothing counts down from an old prediction. */
function staleArrival(a: Arrival): ArrivalView {
  return { kind: 'clock', hhmm: formatClock(a.arrivalMs), scheduled: !a.hasPrediction }
}

/**
 * The rows to show. Live rows count down from the response; stale rows
 * show each arrival's last known clock time. Either way an arrival more
 * than 30 s in the past is dropped (groupDepartures does that).
 */
export function departureRows(snapshot: Snapshot, nowMs: number, stale: boolean): DepartureRow[] {
  const toView = stale ? staleArrival : liveArrival
  return groupDepartures(snapshot, nowMs).map((g) => ({
    key: g.key,
    mode: g.mode,
    line: g.line,
    destination: g.destination,
    stale,
    next: toView(g.next),
    following: g.following ? toView(g.following) : null,
  }))
}

/**
 * Why the list is empty, which decides the paragraph shown instead of it.
 * "allPassed" only when the data is stale and the feed did list departures:
 * saying "no departures soon" would then be a false claim, since newer
 * departures may exist that this device has not heard about.
 */
export function emptyReason(snapshot: Snapshot, rows: readonly DepartureRow[], stale: boolean): 'none' | 'allPassed' | null {
  if (rows.length > 0) return null
  return stale && snapshot.response.departures.length > 0 ? 'allPassed' : 'none'
}
