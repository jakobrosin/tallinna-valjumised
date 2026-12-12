import { describe, expect, it } from 'vitest'
import { BUILD_DATE, parseBuildDate } from './buildDate'
import { tallinnIsoDate } from './tallinnDate'

describe('build date (decision D10)', () => {
  it('reads an ISO calendar date and rejects anything else', () => {
    expect(parseBuildDate('2026-12-12')).toEqual({ year: 2026, month: 12, day: 12 })
    expect(parseBuildDate('2027-01-05')).toEqual({ year: 2027, month: 1, day: 5 })
    expect(parseBuildDate('2026-02-30')).toBeNull()
    expect(parseBuildDate('12.12.2026')).toBeNull()
    expect(parseBuildDate('')).toBeNull()
    expect(parseBuildDate(null)).toBeNull()
  })

  it('takes the calendar date in Tallinn, not in UTC', () => {
    // 23:30 UTC on 31 December is already 1 January in Tallinn (UTC+2 in winter).
    expect(tallinnIsoDate(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
    // 21:30 UTC on 30 June is 00:30 on 1 July in summer time (UTC+3).
    expect(tallinnIsoDate(new Date('2026-06-30T21:30:00Z'))).toBe('2026-07-01')
    expect(tallinnIsoDate(new Date('2026-12-12T10:00:00Z'))).toBe('2026-12-12')
  })

  it('is written into the bundle by the Vite config', () => {
    expect(BUILD_DATE).not.toBeNull()
  })
})
