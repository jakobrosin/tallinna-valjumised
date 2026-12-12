/**
 * Time helpers for Tallinn's service-day based feed. The SIRI endpoint
 * reports times as seconds since the local service-day boundary (midnight
 * in Europe/Tallinn), and values past midnight exceed 86 400.
 */
export const TIME_ZONE = 'Europe/Tallinn'
const DAY_MS = 86_400_000

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

const clockFormatter = new Intl.DateTimeFormat('et-EE', {
  timeZone: TIME_ZONE,
  // A numeric hour ("6:05", not "06:05") so a synthesiser never reads a leading zero.
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h23',
})

function wallClockParts(ms: number) {
  const p: Record<string, number> = {}
  for (const part of partsFormatter.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value)
  }
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number }
}

/** Epoch ms of local midnight (Europe/Tallinn) for the calendar day containing `ms`. */
export function tallinnMidnight(ms: number): number {
  const p = wallClockParts(ms)
  // Start from the UTC instant with the same wall-clock date, then correct by
  // the zone offset in force at that instant. Re-check once for DST edges.
  let guess = Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0)
  for (let i = 0; i < 2; i++) {
    const q = wallClockParts(guess)
    const wallAsUtc = Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second)
    const target = Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0)
    const diff = wallAsUtc - target
    if (diff === 0) break
    guess -= diff
  }
  return guess
}

/**
 * Chooses the service-day start that makes `feedSeconds` land closest to
 * `nowMs`. Handles feeds generated after midnight that still count from the
 * previous day (values above 86 400) and the opposite case.
 */
export function resolveServiceDayStart(nowMs: number, feedSeconds: number): number {
  const today = tallinnMidnight(nowMs)
  const candidates = [today - DAY_MS, today, today + DAY_MS]
  let best = today
  let bestDistance = Number.POSITIVE_INFINITY
  for (const c of candidates) {
    const d = Math.abs(c + feedSeconds * 1000 - nowMs)
    if (d < bestDistance) {
      bestDistance = d
      best = c
    }
  }
  return best
}

export function serviceSecondsToMs(serviceDayStartMs: number, seconds: number): number {
  return serviceDayStartMs + seconds * 1000
}

/** "H:MM" in Europe/Tallinn, hour without a leading zero. */
export function formatClock(ms: number): string {
  return clockFormatter.format(new Date(ms))
}

export type ArrivalDisplay =
  | { kind: 'now' }
  | { kind: 'minutes'; minutes: number }
  | { kind: 'clock'; hhmm: string }

/**
 * Presentation rule from the PRD: ≤60 s → "Now"; otherwise whole minutes
 * rounded up; ≥60 min → local clock time. The hour test uses the rounded
 * minutes, so 3541 to 3599 seconds (which round up to 60) show the clock
 * time and never "60 minuti pärast".
 */
export function arrivalDisplay(remainingSeconds: number, arrivalMs: number): ArrivalDisplay {
  if (remainingSeconds <= 60) return { kind: 'now' }
  const minutes = Math.ceil(remainingSeconds / 60)
  if (minutes >= 60) return { kind: 'clock', hhmm: formatClock(arrivalMs) }
  return { kind: 'minutes', minutes }
}
