import { describe, expect, it } from 'vitest'
import { parseSiriSections } from '../adapters/siri'
import { placeAnnouncementKind, placeStopContent, stopSnapshot, type PlaceSnapshot } from './placeDepartures'

const FEED = 50_000
const AT = Date.UTC(2026, 11, 14, 10, 0, 0)

/** An answer with a section per entry of `sections` (seconds until each departure); ids not in it are left out. */
function snapshot(asked: string[], sections: Record<string, number[]>): PlaceSnapshot {
  const lines = [`Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${FEED},version20201024`]
  for (const [id, secondsUntil] of Object.entries(sections)) {
    lines.push(`stop,${id}`)
    for (const s of secondsUntil) lines.push(`bus,21,${FEED + s},${FEED + s},Landi,${s},Z`)
  }
  return { response: parseSiriSections(lines.join('\n'), asked), fetchedAtMs: AT }
}

describe('placeStopContent', () => {
  const asked = ['1', '2', '3']
  const answer = snapshot(asked, { '1': [120, 900], '2': [] })

  it('shows nothing before the first answer', () => {
    expect(placeStopContent(null, '1', AT, false)).toEqual({ kind: 'pending' })
  })

  it('gives each stop its own rows, grouped as on the stop page', () => {
    const c = placeStopContent(answer, '1', AT, false)
    expect(c.kind).toBe('rows')
    if (c.kind !== 'rows') return
    expect(c.rows).toHaveLength(1)
    expect(c.rows[0]).toMatchObject({ line: '21', destination: 'Landi', next: { kind: 'minutes', minutes: 2 } })
    expect(c.rows[0].following).toMatchObject({ kind: 'minutes', minutes: 15 })
  })

  it('says nothing is due for a stop whose section has no rows', () => {
    expect(placeStopContent(answer, '2', AT, false)).toEqual({ kind: 'empty', reason: 'none' })
  })

  it('says nothing is due for a stop the answer left out, which is how the feed answers for a quiet stop', () => {
    expect(placeStopContent(answer, '3', AT, false)).toEqual({ kind: 'empty', reason: 'none' })
    expect(placeStopContent(answer, '3', AT + 20 * 60_000, true)).toEqual({ kind: 'empty', reason: 'none' })
  })

  it('while stale shows clock times, and "all passed" once every known departure is gone', () => {
    const c = placeStopContent(answer, '1', AT + 60_000, true)
    expect(c.kind === 'rows' && c.rows[0].stale).toBe(true)
    expect(placeStopContent(answer, '1', AT + 20 * 60_000, true)).toEqual({ kind: 'empty', reason: 'allPassed' })
    // A stop that never had departures still says none.
    expect(placeStopContent(answer, '2', AT + 20 * 60_000, true)).toEqual({ kind: 'empty', reason: 'none' })
  })

  it('reads one stop in the shape of a stop page answer', () => {
    expect(stopSnapshot(answer, '1').response.liveId).toBe('1')
    expect(stopSnapshot(answer, '3')).toEqual({
      response: { liveId: '3', feedTimeSeconds: FEED, version: 'version20201024', departures: [], skippedRows: 0 },
      fetchedAtMs: AT,
    })
  })
})

describe('placeAnnouncementKind', () => {
  it('announces the departures when any stop has one', () => {
    expect(placeAnnouncementKind(snapshot(['1', '2'], { '1': [], '2': [300] }), ['1', '2'], AT)).toBe('departures')
  })

  it('says none only when every stop answered with nothing due', () => {
    expect(placeAnnouncementKind(snapshot(['1', '2'], { '1': [], '2': [] }), ['1', '2'], AT)).toBe('none')
  })

  it('says none when the stops with nothing due were left out of the answer', () => {
    expect(placeAnnouncementKind(snapshot(['1', '2'], { '1': [] }), ['1', '2'], AT)).toBe('none')
    expect(placeAnnouncementKind(snapshot(['1', '2'], { '1': [300] }), ['1', '2'], AT)).toBe('departures')
  })

  it('says none for an answer with the header line alone', () => {
    expect(placeAnnouncementKind(snapshot(['1', '2', '3'], {}), ['1', '2', '3'], AT)).toBe('none')
  })

  it('ignores departures already more than 30 seconds past', () => {
    expect(placeAnnouncementKind(snapshot(['1'], { '1': [-60] }), ['1'], AT)).toBe('none')
  })
})
