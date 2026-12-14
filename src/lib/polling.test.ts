import { describe, expect, it } from 'vitest'
import { parseSiriResponse, parseSiriSections } from '../adapters/siri'
import {
  afterOutcome,
  backoffMs,
  IDLE_PAUSE_COARSE_POINTER_MS,
  IDLE_PAUSE_FINE_POINTER_MS,
  idlePauseMs,
  INITIAL_POLL_STATE,
  initialPollState,
  intervalForPlaceResponse,
  intervalForResponse,
  isHeld,
  nextDelayMs,
  nextDepartureMs,
  nextDepartureMsAcross,
  PLACE_MIN_INTERVAL_MS,
  placePollIntervalMs,
  parseRetryAfter,
  pollIntervalMs,
  resumeRetryAllowed,
  spread,
  staleAfterMs,
  throttleMs,
  throttleWaitMs,
  visibilityRefreshAllowed,
  VISIBILITY_REFRESH_MIN_GAP_MS,
  wakeAction,
  wakeAtMs,
} from './polling'

const IDLE_PAUSE_MS = IDLE_PAUSE_FINE_POINTER_MS

const MIN = 60_000

/** A response whose departures are `secondsUntil` away at receipt. */
function response(...secondsUntil: number[]) {
  const feed = 50_000
  const header = `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024`
  if (secondsUntil.length === 0) return parseSiriResponse(`${header}\n`, '1013')
  const rows = secondsUntil.map((s) => `bus,21,${feed + s},${feed + s},Landi,${s},Z`)
  return parseSiriResponse([header, 'stop,1013', ...rows, ''].join('\n'), '1013')
}

describe('pollIntervalMs', () => {
  it('is 15 seconds before the first response', () => {
    expect(pollIntervalMs(undefined)).toBe(15_000)
    expect(intervalForResponse(null)).toBe(15_000)
  })

  it('is 15 seconds up to and including 10 minutes away', () => {
    expect(pollIntervalMs(0)).toBe(15_000)
    expect(pollIntervalMs(-20_000)).toBe(15_000)
    expect(pollIntervalMs(10 * MIN - 1)).toBe(15_000)
    expect(pollIntervalMs(10 * MIN)).toBe(15_000)
  })

  it('is 30 seconds above 10 and up to and including 30 minutes away', () => {
    expect(pollIntervalMs(10 * MIN + 1)).toBe(30_000)
    expect(pollIntervalMs(20 * MIN)).toBe(30_000)
    expect(pollIntervalMs(30 * MIN)).toBe(30_000)
  })

  it('is 60 seconds beyond 30 minutes and for a stop with no departures', () => {
    expect(pollIntervalMs(30 * MIN + 1)).toBe(60_000)
    expect(pollIntervalMs(3 * 60 * MIN)).toBe(60_000)
    expect(pollIntervalMs(null)).toBe(60_000)
  })
})

describe('nextDepartureMs and intervalForResponse', () => {
  it('takes the soonest departure, in any order', () => {
    expect(nextDepartureMs(response(2400, 700, 1500))).toBe(700_000)
    expect(intervalForResponse(response(2400, 700, 1500))).toBe(30_000)
  })

  it('is null for an empty stop, which polls at the slow rate', () => {
    expect(nextDepartureMs(response())).toBeNull()
    expect(intervalForResponse(response())).toBe(60_000)
  })

  it('ignores departures more than 30 seconds past, as the screen does', () => {
    expect(nextDepartureMs(response(-31, 2400))).toBe(2_400_000)
    expect(nextDepartureMs(response(-30, 2400))).toBe(-30_000)
    expect(nextDepartureMs(response(-90))).toBeNull()
  })

  it('reads the exact boundaries from a response', () => {
    expect(intervalForResponse(response(600))).toBe(15_000)
    expect(intervalForResponse(response(601))).toBe(30_000)
    expect(intervalForResponse(response(1800))).toBe(30_000)
    expect(intervalForResponse(response(1801))).toBe(60_000)
  })
})

describe('staleAfterMs', () => {
  it('is three intervals: 45, 90 and 180 seconds', () => {
    expect(staleAfterMs(15_000)).toBe(45_000)
    expect(staleAfterMs(30_000)).toBe(90_000)
    expect(staleAfterMs(60_000)).toBe(180_000)
  })
})

describe('backoffMs', () => {
  it('waits 15, 30, 60, then 120 seconds and stays there', () => {
    expect([1, 2, 3, 4, 5, 50].map(backoffMs)).toEqual([15_000, 30_000, 60_000, 120_000, 120_000, 120_000])
  })

  it('treats nonsense counts as the first step', () => {
    expect(backoffMs(0)).toBe(15_000)
    expect(backoffMs(-3)).toBe(15_000)
  })
})

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-12T15:00:00Z')

  it('reads whole seconds', () => {
    expect(parseRetryAfter('120', now)).toBe(120_000)
    expect(parseRetryAfter(' 0 ', now)).toBe(0)
  })

  it('reads an HTTP date relative to now, and a past date as zero', () => {
    expect(parseRetryAfter('Sat, 12 Dec 2026 15:02:00 GMT', now)).toBe(120_000)
    expect(parseRetryAfter('Sat, 12 Dec 2026 14:00:00 GMT', now)).toBe(0)
  })

  it('gives null for junk, missing and signed or fractional numbers', () => {
    for (const junk of [null, undefined, '', '   ', 'soon', '-5', '1.5', '12abc', 'Sat, 99 Foo 2026']) {
      expect(parseRetryAfter(junk, now), String(junk)).toBeNull()
    }
  })

  it('reads an absurdly large number without overflowing; throttleMs caps it', () => {
    const huge = parseRetryAfter('99999999999999999999999', now)
    expect(huge).toBeGreaterThan(10 * MIN)
    expect(throttleMs(huge)).toBe(10 * MIN)
  })
})

describe('throttleMs', () => {
  it('honours a sane Retry-After', () => {
    expect(throttleMs(90_000)).toBe(90_000)
  })
  it('is 2 minutes without one', () => {
    expect(throttleMs(null)).toBe(120_000)
    expect(throttleMs(Number.NaN)).toBe(120_000)
  })
  it('never asks again sooner than 15 seconds and never waits more than 10 minutes', () => {
    expect(throttleMs(0)).toBe(15_000)
    expect(throttleMs(3 * 60 * MIN)).toBe(10 * MIN)
    expect(throttleMs(Number.POSITIVE_INFINITY)).toBe(120_000)
  })
})

describe('afterOutcome and nextDelayMs', () => {
  const now = 1_000_000

  it('starts at the fast rate', () => {
    expect(nextDelayMs(INITIAL_POLL_STATE, now)).toBe(15_000)
  })

  it('takes the interval from a good response and resets the failures', () => {
    let s = afterOutcome(INITIAL_POLL_STATE, { kind: 'failed' }, now)
    s = afterOutcome(s, { kind: 'failed' }, now)
    expect(nextDelayMs(s, now)).toBe(30_000)
    s = afterOutcome(s, { kind: 'ok', intervalMs: intervalForResponse(response(2400)) }, now)
    expect(s.failures).toBe(0)
    expect(nextDelayMs(s, now)).toBe(60_000)
  })

  it('backs off 15, 30, 60, 120 seconds whatever the rate was', () => {
    let s = afterOutcome(INITIAL_POLL_STATE, { kind: 'ok', intervalMs: intervalForResponse(response(2400)) }, now)
    const waits: number[] = []
    for (let i = 0; i < 5; i++) {
      s = afterOutcome(s, { kind: 'failed' }, now)
      waits.push(nextDelayMs(s, now))
    }
    expect(waits).toEqual([15_000, 30_000, 60_000, 120_000, 120_000])
  })

  it('holds for Retry-After, or 2 minutes, after 429 or 403', () => {
    const withHeader = afterOutcome(INITIAL_POLL_STATE, { kind: 'throttled', retryAfterMs: 300_000 }, now)
    expect(isHeld(withHeader, now)).toBe(true)
    expect(nextDelayMs(withHeader, now)).toBe(300_000)
    expect(nextDelayMs(withHeader, now + 100_000)).toBe(200_000)
    expect(isHeld(withHeader, now + 300_000)).toBe(false)
    const without = afterOutcome(INITIAL_POLL_STATE, { kind: 'throttled', retryAfterMs: null }, now)
    expect(nextDelayMs(without, now)).toBe(120_000)
  })

  it('a short Retry-After repeated never asks faster than the back-off: 15, 30, 60, then 120 seconds', () => {
    let s = INITIAL_POLL_STATE
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      s = afterOutcome(s, { kind: 'throttled', retryAfterMs: 2000 }, now)
      waits.push(nextDelayMs(s, now))
    }
    expect(waits).toEqual([15_000, 30_000, 60_000, 120_000, 120_000, 120_000])
  })

  it('a long Retry-After still wins over the back-off, up to 10 minutes', () => {
    let s = afterOutcome(INITIAL_POLL_STATE, { kind: 'failed' }, now)
    s = afterOutcome(s, { kind: 'failed' }, now)
    s = afterOutcome(s, { kind: 'failed' }, now)
    s = afterOutcome(s, { kind: 'throttled', retryAfterMs: 300_000 }, now)
    expect(nextDelayMs(s, now)).toBe(300_000)
    s = afterOutcome(s, { kind: 'throttled', retryAfterMs: 86_400_000 }, now)
    expect(nextDelayMs(s, now)).toBe(600_000)
  })

  it('after the hold ends, an ordinary failure continues the back-off and a success clears it', () => {
    let s = afterOutcome(INITIAL_POLL_STATE, { kind: 'throttled', retryAfterMs: null }, now)
    s = afterOutcome(s, { kind: 'failed' }, now + 120_000)
    expect(isHeld(s, now + 120_000)).toBe(false)
    expect(nextDelayMs(s, now + 120_000)).toBe(30_000)
    s = afterOutcome(s, { kind: 'ok', intervalMs: intervalForResponse(response(60)) }, now + 150_000)
    expect(s).toEqual({ intervalMs: 15_000, failures: 0, holdUntilMs: null })
  })
})

describe('throttleWaitMs', () => {
  it('is the larger of the server wait and the back-off step', () => {
    expect(throttleWaitMs(2000, 1)).toBe(15_000)
    expect(throttleWaitMs(2000, 3)).toBe(60_000)
    expect(throttleWaitMs(2000, 9)).toBe(120_000)
    expect(throttleWaitMs(45_000, 1)).toBe(45_000)
    expect(throttleWaitMs(45_000, 3)).toBe(60_000)
    expect(throttleWaitMs(null, 1)).toBe(120_000)
    expect(throttleWaitMs(null, 9)).toBe(120_000)
    expect(throttleWaitMs(3_600_000, 9)).toBe(600_000)
  })
})

describe('returning to the page', () => {
  const t = 9_000_000
  it('allows one refresh per 5 seconds', () => {
    expect(VISIBILITY_REFRESH_MIN_GAP_MS).toBe(5000)
    expect(visibilityRefreshAllowed(t, null)).toBe(true)
    expect(visibilityRefreshAllowed(t + 4999, t)).toBe(false)
    expect(visibilityRefreshAllowed(t + 5000, t)).toBe(true)
  })

  it('keeps the quick retry for the ordinary case and drops it after two failures in a row', () => {
    expect(resumeRetryAllowed(0)).toBe(true)
    expect(resumeRetryAllowed(1)).toBe(true)
    expect(resumeRetryAllowed(2)).toBe(false)
    expect(resumeRetryAllowed(7)).toBe(false)
  })
})

describe('spread', () => {
  it('is unchanged at 0.5 and within 10 percent either way', () => {
    expect(spread(15_000, () => 0.5)).toBe(15_000)
    expect(spread(15_000, () => 0)).toBe(13_500)
    expect(spread(15_000, () => 0.999_999)).toBe(16_500)
    expect(spread(60_000, () => 0.75)).toBe(63_000)
  })

  it('never shortens a wait the server asked for', () => {
    expect(spread(120_000, () => 0, 120_000)).toBe(120_000)
    expect(spread(120_000, () => 1, 120_000)).toBe(132_000)
  })

  it('clamps a misbehaving random source', () => {
    expect(spread(10_000, () => 7)).toBe(11_000)
    expect(spread(10_000, () => -1)).toBe(9000)
  })
})

describe('idle pause', () => {
  const t0 = 5_000_000

  it('is 15 minutes with a fine pointer and 60 with a coarse one', () => {
    expect(IDLE_PAUSE_FINE_POINTER_MS).toBe(15 * MIN)
    expect(IDLE_PAUSE_COARSE_POINTER_MS).toBe(60 * MIN)
    expect(idlePauseMs(false)).toBe(15 * MIN)
    expect(idlePauseMs(true)).toBe(60 * MIN)
  })

  it('with a coarse pointer it polls on at 59 minutes and pauses at 60', () => {
    const idle = idlePauseMs(true)
    expect(wakeAtMs(t0 + 90 * MIN, t0, idle)).toBe(t0 + 60 * MIN)
    expect(wakeAction(t0 + 59 * MIN, t0 + 59 * MIN, t0, idle)).toBe('poll')
    expect(wakeAction(t0 + 60 * MIN, t0 + 60 * MIN, t0, idle)).toBe('pause')
  })

  it('wakes at the due time, or at 15 minutes without interaction if that comes first', () => {
    expect(wakeAtMs(t0 + 15_000, t0, IDLE_PAUSE_MS)).toBe(t0 + 15_000)
    expect(wakeAtMs(t0 + IDLE_PAUSE_MS + 60_000, t0, IDLE_PAUSE_MS)).toBe(t0 + IDLE_PAUSE_MS)
  })

  it('pauses at exactly 15 minutes, not a moment before', () => {
    expect(wakeAction(t0 + IDLE_PAUSE_MS - 1, t0 + IDLE_PAUSE_MS - 1, t0, IDLE_PAUSE_MS)).toBe('poll')
    expect(wakeAction(t0 + IDLE_PAUSE_MS, t0 + IDLE_PAUSE_MS, t0, IDLE_PAUSE_MS)).toBe('pause')
  })

  it('waits on when woken early by an interaction that moved the deadline', () => {
    expect(wakeAction(t0 + IDLE_PAUSE_MS, t0 + IDLE_PAUSE_MS + 30_000, t0 + 60_000, IDLE_PAUSE_MS)).toBe('wait')
  })
})

/** A place answer: one section per array, each departure `secondsUntil` away at receipt. */
function placeAnswer(...stops: number[][]) {
  const feed = 50_000
  const lines = [`Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024`]
  stops.forEach((secondsUntil, i) => {
    lines.push(`stop,${i + 1}`)
    for (const s of secondsUntil) lines.push(`bus,21,${feed + s},${feed + s},Landi,${s},Z`)
  })
  return parseSiriSections(lines.join('\n'), stops.map((_, i) => String(i + 1)))
}

describe('the place page interval', () => {
  it('is never under 30 seconds and otherwise follows the stop page rule', () => {
    expect(PLACE_MIN_INTERVAL_MS).toBe(30_000)
    expect(placePollIntervalMs(undefined)).toBe(30_000)
    expect(placePollIntervalMs(60_000)).toBe(30_000)
    expect(placePollIntervalMs(30 * MIN)).toBe(30_000)
    expect(placePollIntervalMs(30 * MIN + 1)).toBe(60_000)
    expect(placePollIntervalMs(null)).toBe(60_000)
  })

  it('takes the soonest departure across all stops of the answer', () => {
    expect(nextDepartureMsAcross(placeAnswer([2400], [], [700, 1500]).stops.values())).toBe(700_000)
    expect(nextDepartureMsAcross(placeAnswer([], []).stops.values())).toBeNull()
    expect(nextDepartureMsAcross([])).toBeNull()
  })

  it('is 30 seconds before the first answer and while any departure is within 30 minutes, 60 beyond or with none', () => {
    expect(intervalForPlaceResponse(undefined)).toBe(30_000)
    expect(intervalForPlaceResponse(placeAnswer([3000], [120]))).toBe(30_000)
    expect(intervalForPlaceResponse(placeAnswer([3000], [1801]))).toBe(60_000)
    expect(intervalForPlaceResponse(placeAnswer([], []))).toBe(60_000)
  })

  it('makes the data stale after 90 or 180 seconds', () => {
    expect(staleAfterMs(intervalForPlaceResponse(placeAnswer([120])))).toBe(90_000)
    expect(staleAfterMs(intervalForPlaceResponse(placeAnswer([])))).toBe(180_000)
  })

  it('starts the place state at 30 seconds and keeps the stop page back-off after failures', () => {
    const now = 1_000_000
    let s = initialPollState(PLACE_MIN_INTERVAL_MS)
    expect(nextDelayMs(s, now)).toBe(30_000)
    s = afterOutcome(s, { kind: 'failed' }, now)
    expect(nextDelayMs(s, now)).toBe(15_000)
    s = afterOutcome(s, { kind: 'ok', intervalMs: intervalForPlaceResponse(placeAnswer([60])) }, now)
    expect(nextDelayMs(s, now)).toBe(30_000)
  })
})
