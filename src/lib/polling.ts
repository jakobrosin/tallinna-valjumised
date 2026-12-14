import type { SiriMultiResponse, SiriResponse } from '../adapters/siri'
import { PAST_TOLERANCE_SECONDS } from './departures'

/**
 * Every timing decision of the live polling, as pure functions. The hook
 * (src/hooks/useDepartures.ts) only wires timers to them.
 *
 * Live times are fetched only for the page that is open: a stop page asks
 * for its stop, a place page for its stops in one request. Either way it is
 * one request per refresh under the same rules; a place page's interval is
 * never shorter than `PLACE_MIN_INTERVAL_MS`.
 */

/** The fastest automatic rate, used while the next departure is near and before the first response. */
export const FAST_INTERVAL_MS = 15_000
export const MEDIUM_INTERVAL_MS = 30_000
export const SLOW_INTERVAL_MS = 60_000
/** Up to and including this far away, the next departure gets the fast rate. */
export const NEAR_DEPARTURE_MS = 10 * 60_000
/** Up to and including this far away, the medium rate; beyond it, the slow rate. */
export const FAR_DEPARTURE_MS = 30 * 60_000
/** Data is stale after this many intervals without a good response. */
export const STALE_AFTER_INTERVALS = 3
/** Waits after one, two, three and four or more automatic failures in a row. */
export const BACKOFF_STEPS_MS = [15_000, 30_000, 60_000, 120_000] as const
/** The wait after HTTP 429 or 403 when the server gives no usable Retry-After. */
export const THROTTLE_DEFAULT_MS = 120_000
/** A Retry-After is honoured up to this; a larger one is cut to it. */
export const THROTTLE_MAX_MS = 10 * 60_000
/** A Retry-After never makes the app ask sooner than its fastest normal rate. */
export const THROTTLE_MIN_MS = FAST_INTERVAL_MS
/**
 * Automatic polling stops after this long without interaction on a visible
 * page, where the primary pointer is fine (a mouse or trackpad): a desktop
 * tab can sit forgotten for hours.
 */
export const IDLE_PAUSE_FINE_POINTER_MS = 15 * 60_000
/**
 * The same limit where the primary pointer is coarse (a phone or tablet).
 * Those lock their screens and so stop polling anyway, and a screen-reader
 * user listening at a stop produces few of the events that count as
 * interaction, so the limit is longer.
 */
export const IDLE_PAUSE_COARSE_POINTER_MS = 60 * 60_000
/** At most one refresh on returning to the page per this long; returns in between send nothing. */
export const VISIBILITY_REFRESH_MIN_GAP_MS = 5000
/**
 * From this many failed attempts in a row, a return to the page sends its
 * one request but not the quick retry after it: the network or the feed is
 * already known to be failing, so the retry would only add load.
 */
export const NO_RESUME_RETRY_FROM_FAILURES = 2
/** Each automatic wait is spread by up to this fraction either way, so many phones do not ask in the same second. */
export const JITTER_FRACTION = 0.1

/**
 * Milliseconds from the response until its soonest departure; null when it
 * has none (departures more than 30 seconds past count as none, as on screen).
 */
export function nextDepartureMs(response: SiriResponse): number | null {
  let soonest: number | null = null
  for (const d of response.departures) {
    if (d.secondsUntil < -PAST_TOLERANCE_SECONDS) continue
    if (soonest === null || d.secondsUntil < soonest) soonest = d.secondsUntil
  }
  return soonest === null ? null : soonest * 1000
}

/**
 * The automatic interval, decided from the latest good response:
 * `undefined` means no response yet (fast), `null` a stop with no departures
 * (slow). Exactly 10 minutes is still fast; exactly 30 minutes is medium.
 */
export function pollIntervalMs(nextDeparture: number | null | undefined): number {
  if (nextDeparture === undefined) return FAST_INTERVAL_MS
  if (nextDeparture === null) return SLOW_INTERVAL_MS
  if (nextDeparture <= NEAR_DEPARTURE_MS) return FAST_INTERVAL_MS
  if (nextDeparture <= FAR_DEPARTURE_MS) return MEDIUM_INTERVAL_MS
  return SLOW_INTERVAL_MS
}

/** The interval that follows a response, or the first one when there is none yet. */
export function intervalForResponse(response: SiriResponse | null | undefined): number {
  return pollIntervalMs(response ? nextDepartureMs(response) : undefined)
}

/**
 * A place page's shortest interval. One request there asks about up to 15
 * stops, and one of them almost always has a departure within 10 minutes,
 * so the stop page's 15 seconds would apply nearly all the time; the rows
 * show whole minutes, so 30 seconds still changes every figure on time.
 */
export const PLACE_MIN_INTERVAL_MS = MEDIUM_INTERVAL_MS

/** The soonest departure across several stops' answers, as `nextDepartureMs`; null when none has one. */
export function nextDepartureMsAcross(responses: Iterable<SiriResponse>): number | null {
  let soonest: number | null = null
  for (const response of responses) {
    const next = nextDepartureMs(response)
    if (next !== null && (soonest === null || next < soonest)) soonest = next
  }
  return soonest
}

/** A place page's interval: the stop page's rule for the soonest departure of all its stops, never under 30 seconds. */
export function placePollIntervalMs(nextDeparture: number | null | undefined): number {
  return Math.max(PLACE_MIN_INTERVAL_MS, pollIntervalMs(nextDeparture))
}

/** The interval that follows a place answer (30 or 60 seconds), or the first one when there is none yet (30). */
export function intervalForPlaceResponse(response: SiriMultiResponse | null | undefined): number {
  return placePollIntervalMs(response ? nextDepartureMsAcross(response.stops.values()) : undefined)
}

/** Data older than this without a good response is stale: 45, 90 or 180 seconds. */
export function staleAfterMs(intervalMs: number): number {
  return STALE_AFTER_INTERVALS * intervalMs
}

/** The wait after `failures` automatic failures in a row (1 or more): 15, 30, 60, then 120 seconds. */
export function backoffMs(failures: number): number {
  const i = Math.min(Math.max(1, Math.floor(failures)), BACKOFF_STEPS_MS.length) - 1
  return BACKOFF_STEPS_MS[i]
}

/**
 * Reads an HTTP Retry-After value: whole seconds ("120") or an HTTP date
 * ("Fri, 12 Dec 2026 15:02:00 GMT"), relative to `nowMs`. A date in the
 * past gives 0. Anything else, including a negative or fractional number,
 * gives null.
 */
export function parseRetryAfter(value: string | null | undefined, nowMs: number): number | null {
  if (value == null) return null
  const v = value.trim()
  if (v === '') return null
  if (/^\d+$/.test(v)) {
    const seconds = Number(v)
    return Number.isFinite(seconds) ? seconds * 1000 : null
  }
  // A date always names a day or a month; this keeps strings such as "-5"
  // or "1.5", which Date.parse would accept as years, out.
  if (!/[A-Za-z]{3}/.test(v)) return null
  const at = Date.parse(v)
  if (Number.isNaN(at)) return null
  return Math.max(0, at - nowMs)
}

/** The wait after HTTP 429 or 403: the server's Retry-After within 15 seconds and 10 minutes, else 2 minutes. */
export function throttleMs(retryAfterMs: number | null): number {
  if (retryAfterMs === null || !Number.isFinite(retryAfterMs)) return THROTTLE_DEFAULT_MS
  return Math.min(THROTTLE_MAX_MS, Math.max(THROTTLE_MIN_MS, retryAfterMs))
}

export type PollOutcome =
  /** A good answer; `intervalMs` is the rate it sets, from `intervalForResponse` or `intervalForPlaceResponse`. */
  | { kind: 'ok'; intervalMs: number }
  | { kind: 'failed' }
  /** HTTP 429 or 403; `retryAfterMs` as read by `parseRetryAfter`. */
  | { kind: 'throttled'; retryAfterMs: number | null }

export interface PollState {
  /** The interval decided by the latest good response. */
  intervalMs: number
  /** Failed attempts since the last good response. */
  failures: number
  /** While set and in the future, no automatic request is sent (Retry-After). */
  holdUntilMs: number | null
}

/** The state before the first answer; `intervalMs` is the page's rate without data (15 seconds on a stop page). */
export function initialPollState(intervalMs: number): PollState {
  return { intervalMs, failures: 0, holdUntilMs: null }
}

export const INITIAL_POLL_STATE: PollState = initialPollState(FAST_INTERVAL_MS)

/** The state after an attempt finished at `nowMs`, manual or automatic alike. */
export function afterOutcome(state: PollState, outcome: PollOutcome, nowMs: number): PollState {
  switch (outcome.kind) {
    case 'ok':
      return { intervalMs: outcome.intervalMs, failures: 0, holdUntilMs: null }
    case 'failed':
      return { ...state, failures: state.failures + 1, holdUntilMs: null }
    case 'throttled': {
      // A short Retry-After never lets repeated 429 or 403 answers ask
      // faster than the back-off would after the same number of failures.
      const failures = state.failures + 1
      return { ...state, failures, holdUntilMs: nowMs + throttleWaitMs(outcome.retryAfterMs, failures) }
    }
  }
}

/**
 * The wait after the `failures`-th failure in a row that was a 429 or 403:
 * the larger of the server's wait (`throttleMs`, 15 seconds to 10 minutes,
 * or 2 minutes without a usable header) and the back-off step (15 seconds
 * to 2 minutes). Retry-After 2 thus waits 15, 30, 60, then 120 seconds.
 */
export function throttleWaitMs(retryAfterMs: number | null, failures: number): number {
  return Math.max(throttleMs(retryAfterMs), backoffMs(failures))
}

/** The wait before the next automatic request, before the spread is applied. */
export function nextDelayMs(state: PollState, nowMs: number): number {
  if (state.holdUntilMs !== null && state.holdUntilMs > nowMs) return state.holdUntilMs - nowMs
  if (state.failures === 0) return state.intervalMs
  return backoffMs(state.failures)
}

/** True while a Retry-After wait is running: automatic requests, the resume refresh and its retry all hold back. */
export function isHeld(state: PollState, nowMs: number): boolean {
  return state.holdUntilMs !== null && state.holdUntilMs > nowMs
}

/**
 * Spreads a wait by up to 10 percent either way. `random` returns a number
 * in [0, 1), as Math.random does; 0.5 gives the wait unchanged. A wait the
 * server asked for (`notBefore`) is never shortened.
 */
export function spread(ms: number, random: () => number, notBefore = 0): number {
  const r = Math.min(1, Math.max(0, random()))
  const spreadMs = Math.round(ms * (1 + JITTER_FRACTION * (2 * r - 1)))
  return Math.max(notBefore, spreadMs)
}

/** The idle limit for the device: 60 minutes where the primary pointer is coarse, otherwise 15. */
export function idlePauseMs(coarsePointer: boolean): number {
  return coarsePointer ? IDLE_PAUSE_COARSE_POINTER_MS : IDLE_PAUSE_FINE_POINTER_MS
}

/**
 * When the poll timer should next wake: when the request is due, or earlier
 * when the page would become idle first (`idleMs` from `idlePauseMs`).
 */
export function wakeAtMs(dueAtMs: number, lastInteractionMs: number, idleMs: number): number {
  return Math.min(dueAtMs, lastInteractionMs + idleMs)
}

/** What to do when the poll timer wakes: pause for idleness first, else poll if due, else wait on. */
export function wakeAction(
  nowMs: number,
  dueAtMs: number,
  lastInteractionMs: number,
  idleMs: number,
): 'pause' | 'poll' | 'wait' {
  if (nowMs - lastInteractionMs >= idleMs) return 'pause'
  if (nowMs >= dueAtMs) return 'poll'
  return 'wait'
}

/**
 * Whether returning to the page may send its refresh now: not within
 * `VISIBILITY_REFRESH_MIN_GAP_MS` of the last one, so switching apps or
 * locking and unlocking quickly cannot flood the feed. `lastAtMs` is null
 * before the first return.
 */
export function visibilityRefreshAllowed(nowMs: number, lastAtMs: number | null): boolean {
  return lastAtMs === null || nowMs - lastAtMs >= VISIBILITY_REFRESH_MIN_GAP_MS
}

/**
 * Whether a failed refresh on return gets its quick retry 1.5 seconds
 * later (iOS often drops the first request after unlock). `failuresBefore`
 * is the number of failed attempts in a row before that refresh was sent.
 */
export function resumeRetryAllowed(failuresBefore: number): boolean {
  return failuresBefore < NO_RESUME_RETRY_FROM_FAILURES
}
