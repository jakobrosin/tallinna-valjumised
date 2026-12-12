import { describe, expect, it } from 'vitest'
import { arrivalDisplay, formatClock, resolveServiceDayStart, tallinnMidnight } from './time'

const utc = (iso: string) => Date.parse(iso)

describe('tallinnMidnight', () => {
  it('finds local midnight in summer time (UTC+3)', () => {
    // 2026-07-15 12:00 Tallinn = 09:00 UTC
    const ms = tallinnMidnight(utc('2026-07-15T09:00:00Z'))
    expect(new Date(ms).toISOString()).toBe('2026-07-14T21:00:00.000Z')
  })
  it('finds local midnight in winter time (UTC+2)', () => {
    const ms = tallinnMidnight(utc('2026-12-01T10:00:00Z'))
    expect(new Date(ms).toISOString()).toBe('2026-11-30T22:00:00.000Z')
  })
  it('handles just after local midnight', () => {
    // 2026-12-01 00:30 Tallinn = 2026-11-30 22:30 UTC
    const ms = tallinnMidnight(utc('2026-11-30T22:30:00Z'))
    expect(new Date(ms).toISOString()).toBe('2026-11-30T22:00:00.000Z')
  })
  it('handles the DST switch day', () => {
    // 2026-10-25 is the autumn switch in Europe; 12:00 local = 10:00 UTC after the switch.
    const ms = tallinnMidnight(utc('2026-10-25T10:00:00Z'))
    // Midnight on that day was still summer time: 2026-10-24T21:00Z
    expect(new Date(ms).toISOString()).toBe('2026-10-24T21:00:00.000Z')
  })
})

describe('resolveServiceDayStart', () => {
  it('uses today when the feed time matches the current wall clock', () => {
    const now = utc('2026-12-01T19:46:58Z') // 21:46:58 Tallinn → 78418 s
    expect(resolveServiceDayStart(now, 78418)).toBe(utc('2026-11-30T22:00:00Z'))
  })
  it('uses yesterday for a post-midnight feed counting past 86 400', () => {
    const now = utc('2026-12-01T22:30:00Z') // 00:30 Tallinn on Dec 2
    expect(resolveServiceDayStart(now, 88_200)).toBe(utc('2026-11-30T22:00:00Z'))
  })
  it('uses today for a post-midnight feed that restarted at zero', () => {
    const now = utc('2026-12-01T22:30:00Z')
    expect(resolveServiceDayStart(now, 1800)).toBe(utc('2026-12-01T22:00:00Z'))
  })
})

describe('arrivalDisplay', () => {
  const at = utc('2026-12-01T20:15:00Z') // 22:15 Tallinn
  it('shows Now at or under 60 seconds', () => {
    expect(arrivalDisplay(60, at)).toEqual({ kind: 'now' })
    expect(arrivalDisplay(0, at)).toEqual({ kind: 'now' })
    expect(arrivalDisplay(-20, at)).toEqual({ kind: 'now' })
  })
  it('rounds minutes up', () => {
    expect(arrivalDisplay(61, at)).toEqual({ kind: 'minutes', minutes: 2 })
    expect(arrivalDisplay(120, at)).toEqual({ kind: 'minutes', minutes: 2 })
    expect(arrivalDisplay(3540, at)).toEqual({ kind: 'minutes', minutes: 59 })
  })
  it('switches to clock time once the rounded-up minutes reach 60 (plan item 2.11)', () => {
    // 3541 to 3599 seconds round up to 60 minutes: never "60 minuti pärast".
    expect(arrivalDisplay(3541, at)).toEqual({ kind: 'clock', hhmm: '22:15' })
    expect(arrivalDisplay(3599, at)).toEqual({ kind: 'clock', hhmm: '22:15' })
    expect(arrivalDisplay(3600, at)).toEqual({ kind: 'clock', hhmm: '22:15' })
  })
  it('formats clock time in Europe/Tallinn', () => {
    expect(formatClock(utc('2026-07-15T09:05:00Z'))).toBe('12:05')
  })
  it('writes the hour without a leading zero so it is not spoken as "null six"', () => {
    expect(formatClock(utc('2026-12-01T04:05:00Z'))).toBe('6:05')
    expect(formatClock(utc('2026-12-01T22:07:00Z'))).toBe('0:07')
  })
})
