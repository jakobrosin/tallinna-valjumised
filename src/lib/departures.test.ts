import { describe, expect, it } from 'vitest'
import { parseSiriResponse } from '../adapters/siri'
import { departureRows, emptyReason, groupDepartures } from './departures'

const header = (feed: number) =>
  `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024\nstop,1013\n`

// 2026-12-01 21:46:58 Tallinn → feed 78418
const fetchedAt = Date.parse('2026-12-01T19:46:58Z')

describe('groupDepartures', () => {
  it('groups by mode, line and destination with next and following, sorted by next', () => {
    const text =
      header(78418) +
      'bus,33,79557,79557,Kopli,1139,Z\n' +
      'bus,57,78459,78435,Kalev,41,Z\n' +
      'bus,57,80451,80451,Kalev,2033,Z\n' +
      'bus,33,80714,80714,Kopli,2296,Z\n' +
      'tram,T3,78500,78500,Kadriorg,82,Z\n'
    const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: fetchedAt }
    const groups = groupDepartures(snapshot, fetchedAt)
    expect(groups.map((g) => g.key)).toEqual(['bus|57|Kalev', 'tram|T3|Kadriorg', 'bus|33|Kopli'])
    expect(groups[0].next.remainingSeconds).toBe(41)
    expect(groups[0].following?.remainingSeconds).toBe(2033)
    expect(groups[1].following).toBeNull()
  })

  it('counts down with the client clock and drops departures more than 30 s in the past', () => {
    const text = header(78418) + 'bus,57,78459,78435,Kalev,41,Z\nbus,57,80451,80451,Kalev,2033,Z\n'
    const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: fetchedAt }
    const later = groupDepartures(snapshot, fetchedAt + 60_000)
    expect(later[0].next.remainingSeconds).toBe(-19)
    const muchLater = groupDepartures(snapshot, fetchedAt + 80_000)
    expect(muchLater[0].next.remainingSeconds).toBe(1953)
    expect(muchLater[0].following).toBeNull()
  })

  it('computes absolute arrival instants across midnight', () => {
    // Feed generated 23:55 (86100 s), departure at 24:25 → 00:25 next day Tallinn = 22:25 UTC
    const at = Date.parse('2026-12-01T21:55:00Z')
    const text = header(86100) + 'bus,33,87900,87900,Kopli,1800,Z\n'
    const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: at }
    const groups = groupDepartures(snapshot, at)
    expect(new Date(groups[0].next.arrivalMs).toISOString()).toBe('2026-12-01T22:25:00.000Z')
  })

  it('keeps clock times right on the autumn change night (25 October 2026, 04:00 becomes 03:00)', () => {
    // 02:50 local summer time = 23:50Z the evening before. 20 minutes later the
    // clocks have gone back, so the arrival is 03:10 local winter time (01:10Z).
    const at = Date.parse('2026-10-24T23:50:00Z')
    const text = header(10_200) + 'bus,33,11400,11400,Kopli,1200,Z\n'
    const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: at }
    const [g] = groupDepartures(snapshot, at)
    expect(g.next.remainingSeconds).toBe(1200)
    expect(new Date(g.next.arrivalMs).toISOString()).toBe('2026-10-25T00:10:00.000Z')
  })

  it('keeps clock times right on the spring change night (29 March 2026, 03:00 becomes 04:00)', () => {
    // 02:50 local winter time = 00:50Z; 20 minutes later it is 04:10 local summer time (01:10Z).
    const at = Date.parse('2026-03-29T00:50:00Z')
    const text = header(10_200) + 'bus,33,11400,11400,Kopli,1200,Z\n'
    const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: at }
    const [g] = groupDepartures(snapshot, at)
    expect(g.next.remainingSeconds).toBe(1200)
    expect(new Date(g.next.arrivalMs).toISOString()).toBe('2026-03-29T01:10:00.000Z')
  })

  it('does not depend on which service day the feed counts from', () => {
    // Feed time says 00:30 after midnight but still counts from yesterday (88 200 s);
    // the arrival instant must still be fetchedAt + seconds-until.
    const at = Date.parse('2026-12-01T22:30:00Z')
    const text = header(88_200) + 'bus,33,89100,89100,Kopli,900,Z\n'
    const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: at }
    const [g] = groupDepartures(snapshot, at)
    expect(new Date(g.next.arrivalMs).toISOString()).toBe('2026-12-01T22:45:00.000Z')
  })

  it('never makes an arrival later than the feed said when the view clock lags the response', () => {
    const text = header(78418) + 'bus,57,78718,78718,Kalev,300,Z\n'
    const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: fetchedAt }
    expect(groupDepartures(snapshot, fetchedAt - 4000)[0].next.remainingSeconds).toBe(300)
  })

  it('returns an empty list when there are no departures', () => {
    const snapshot = { response: parseSiriResponse(header(78418), '1013'), fetchedAtMs: fetchedAt }
    expect(groupDepartures(snapshot, fetchedAt)).toEqual([])
  })
})

describe('departureRows', () => {
  // 21:46:58 Tallinn. Bus 57 in 41 s and 2033 s; tram T3 has only a schedule.
  const text =
    header(78418) +
    'bus,57,78459,78435,Kalev,300,Z\n' +
    'bus,57,80451,80451,Kalev,1200,Z\n' +
    'tram,T3,,78500,Kadriorg,600,Z\n'
  const snapshot = { response: parseSiriResponse(text, '1013'), fetchedAtMs: fetchedAt }

  it('live rows count down in minutes and mark schedule-only arrivals', () => {
    const rows = departureRows(snapshot, fetchedAt + 60_000, false)
    expect(rows[0]).toMatchObject({
      key: 'bus|57|Kalev',
      stale: false,
      next: { kind: 'minutes', minutes: 4, scheduled: false },
      following: { kind: 'minutes', minutes: 19, scheduled: false },
    })
    expect(rows[1].next.scheduled).toBe(true)
    expect(rows[1].following).toBeNull()
  })

  it('stale rows show the last known clock time and stop counting down', () => {
    const fiveMinutesLater = departureRows(snapshot, fetchedAt + 4 * 60_000, true)
    const tenMinutesLater = departureRows(snapshot, fetchedAt + 4.5 * 60_000, true)
    // 21:46:58 + 300 s = 21:51:58, shown as 21:51.
    expect(fiveMinutesLater[0].next).toEqual({ kind: 'clock', hhmm: '21:51', scheduled: false })
    expect(fiveMinutesLater[0].following).toEqual({ kind: 'clock', hhmm: '22:06', scheduled: false })
    expect(tenMinutesLater[0].next).toEqual(fiveMinutesLater[0].next)
    expect(fiveMinutesLater.every((r) => r.stale)).toBe(true)
  })

  it('a stale row that never had a prediction keeps its schedule flag', () => {
    const rows = departureRows(snapshot, fetchedAt, true)
    const tram = rows.find((r) => r.mode === 'tram')
    expect(tram?.next).toMatchObject({ kind: 'clock', scheduled: true })
  })

  it('drops stale arrivals more than 30 seconds in the past', () => {
    // 330 s after the response the first bus is 30 s past: kept. At 331 s it goes.
    expect(departureRows(snapshot, fetchedAt + 330_000, true)[0].next).toMatchObject({ hhmm: '21:51' })
    const later = departureRows(snapshot, fetchedAt + 331_000, true)
    expect(later.find((r) => r.mode === 'bus')?.next).toMatchObject({ hhmm: '22:06' })
    expect(departureRows(snapshot, fetchedAt + 1300_000, true)).toEqual([])
  })
})

describe('emptyReason', () => {
  const withRows = {
    response: parseSiriResponse(header(78418) + 'bus,57,78459,78459,Kalev,60,Z\n', '1013'),
    fetchedAtMs: fetchedAt,
  }
  const noRows = { response: parseSiriResponse(header(78418), '1013'), fetchedAtMs: fetchedAt }

  it('is null while there are rows', () => {
    expect(emptyReason(withRows, departureRows(withRows, fetchedAt, true), true)).toBeNull()
  })
  it('says the last known departures have passed only when stale data had some', () => {
    const later = fetchedAt + 10 * 60_000
    expect(emptyReason(withRows, departureRows(withRows, later, true), true)).toBe('allPassed')
  })
  it('says there are no departures when the feed listed none, or while live', () => {
    expect(emptyReason(noRows, [], true)).toBe('none')
    expect(emptyReason(noRows, [], false)).toBe('none')
    const later = fetchedAt + 10 * 60_000
    expect(emptyReason(withRows, departureRows(withRows, later, false), false)).toBe('none')
  })
})
