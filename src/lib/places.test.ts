// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MAX_STOPS_PER_REQUEST } from '../adapters/siri'
import { et } from '../i18n/et'
import { DEFAULT_PLACE_RADIUS_METRES, PLACES, placeBySlug, placeStops, stopsWithinPlace, type Place, type PlaceSlug } from './places'
import { parseStopsAsset, type Stop } from './stops'

const committedStops = parseStopsAsset(JSON.parse(readFileSync(new URL('../../public/stops.json', import.meta.url), 'utf8')))

/**
 * The stop ids each place shows with the committed public/stops.json, in
 * order. When `npm run stops:update` moves, adds or removes a stop near a
 * place, this test fails and names the change; a person then accepts it
 * here or moves the place's point or radius.
 */
const EXPECTED: Record<PlaceSlug, string[]> = {
  bussijaam: ['1261', '1262', '1264', '11607', '11610', '11609', '157894'],
  'balti-jaam': ['1981', '1983', '1234', '1624', '9115', '9112', '9113', '9111', '9114', '1625'],
  'ulemiste-jaam': ['134146', '1362', '134145', '3395', '1427', '1363', '1429'],
  lennujaam: ['138869', '138215', '138901'],
  'a-terminal': ['159197', '159196', '1229', '143814'],
  'd-terminal': ['1229', '143814', '147045'],
  'pimedate-liit': [
    '1313',
    '158793',
    '158792',
    '1308',
    '1314',
    '1319',
    '158791',
    '1316',
    '1317',
    '1318',
    '3103',
    '5501',
    '1306',
    '158790',
  ],
  'pimedate-uhing': ['1087', '1078', '1086', '1088', '1076', '1077'],
}

/** "Balti jaam: 1626 added, 9113 missing" or "Balti jaam: same stops in another order". */
function difference(name: string, expected: readonly string[], actual: readonly string[]): string | null {
  if (expected.join() === actual.join()) return null
  const added = actual.filter((id) => !expected.includes(id))
  const missing = expected.filter((id) => !actual.includes(id))
  const parts = [
    ...(added.length ? [`${added.join(', ')} added`] : []),
    ...(missing.length ? [`${missing.join(', ')} missing`] : []),
  ]
  return `${name}: ${parts.length ? parts.join(', ') : 'same stops in another order'} (now ${actual.join(', ')})`
}

describe('places', () => {
  it('lists eight places in the order they are offered, each with its words', () => {
    expect(PLACES.map((p) => p.slug)).toEqual([
      'bussijaam',
      'balti-jaam',
      'ulemiste-jaam',
      'lennujaam',
      'a-terminal',
      'd-terminal',
      'pimedate-liit',
      'pimedate-uhing',
    ])
    expect(PLACES.map((p) => et.places[p.slug].name)).toEqual([
      'Tallinna bussijaam',
      'Balti jaam',
      'Ülemiste jaam',
      'Lennujaam',
      'Reisisadama A-terminal',
      'Reisisadama D-terminal',
      'Eesti Pimedate Liit',
      'Põhja-Eesti Pimedate Ühing',
    ])
    expect(Object.keys(et.places).sort()).toEqual(PLACES.map((p) => p.slug).sort())
  })

  it('has slugs that are lower-case ASCII words joined by hyphens, each once', () => {
    for (const p of PLACES) expect(p.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    expect(new Set(PLACES.map((p) => p.slug)).size).toBe(PLACES.length)
  })

  it('finds a place by its exact slug only', () => {
    expect(placeBySlug('lennujaam')?.point).toEqual({ lat: 59.417603, lon: 24.798393 })
    expect(placeBySlug('Lennujaam')).toBeNull()
    expect(placeBySlug('tartu-bussijaam')).toBeNull()
    expect(placeBySlug('')).toBeNull()
  })

  it('uses 300 metres unless a place needs another radius', () => {
    expect(DEFAULT_PLACE_RADIUS_METRES).toBe(300)
    expect(Object.fromEntries(PLACES.filter((p) => p.radiusMetres !== 300).map((p) => [p.slug, p.radiusMetres]))).toEqual({
      'a-terminal': 350,
      'pimedate-liit': 250,
    })
  })
})

describe('the stops of each place in the committed stop list', () => {
  for (const place of PLACES) {
    const name = et.places[place.slug].name
    it(`${name} has the expected stops in order`, () => {
      const all = stopsWithinPlace(place, committedStops)
      expect(all.length, `${name} has no stops within ${place.radiusMetres} metres`).toBeGreaterThan(0)
      expect(
        all.length,
        `${name} has ${all.length} stops within ${place.radiusMetres} metres, more than the feed answers in one request (${MAX_STOPS_PER_REQUEST}); make its radius smaller`,
      ).toBeLessThanOrEqual(MAX_STOPS_PER_REQUEST)
      const actual = all.map((s) => s.stop.id)
      expect(difference(name, EXPECTED[place.slug], actual)).toBeNull()
      expect(placeStops(place, committedStops).map((s) => s.stop.id)).toEqual(actual)
    })
  }
})

function stop(id: string, lat: number, lon: number, extra: Partial<Stop> = {}): Stop {
  return {
    id,
    liveId: id,
    code: '',
    name: `Stop ${id}`,
    lat,
    lon,
    lines: [{ name: '1', mode: 'bus' }],
    moreLines: false,
    directions: [],
    moreDirections: false,
    ...extra,
  }
}

describe('stopsWithinPlace and placeStops', () => {
  const place: Place = { slug: 'bussijaam', city: 'tallinn', point: { lat: 59.4, lon: 24.7 }, radiusMetres: 300 }
  /** About 1.11 metres per 0.00001 degree of latitude. */
  const north = (metres: number) => 59.4 + metres / 111_195

  it('keeps boarding stops within the radius, nearest first', () => {
    const stops = [stop('far', north(301), 24.7), stop('b', north(200), 24.7), stop('a', north(50), 24.7), stop('edge', north(299), 24.7)]
    expect(stopsWithinPlace(place, stops).map((s) => s.stop.id)).toEqual(['a', 'b', 'edge'])
  })

  it('skips stops where nobody can board (no lines)', () => {
    const stops = [stop('alight', north(20), 24.7, { lines: [] }), stop('board', north(40), 24.7)]
    expect(stopsWithinPlace(place, stops).map((s) => s.stop.id)).toEqual(['board'])
  })

  it('orders stops at the same shown distance by directions in Estonian order, then by id', () => {
    const stops = [
      stop('z', north(181), 24.7, { directions: ['Õismäe'] }),
      stop('y', north(179), 24.7, { directions: ['Zoo'] }),
      stop('x', north(182), 24.7, { directions: ['Kopli'] }),
      stop('w', north(178), 24.7, { directions: ['Kopli'] }),
    ]
    // All read "180 meetrit". Estonian order puts Z before Õ.
    expect(stopsWithinPlace(place, stops).map((s) => s.stop.id)).toEqual(['w', 'x', 'y', 'z'])
  })

  it('never returns more stops than one request can ask for, whatever count is given', () => {
    const stops = Array.from({ length: 20 }, (_, i) => stop(String(i + 1), north(10 + i * 10), 24.7))
    expect(stopsWithinPlace(place, stops)).toHaveLength(20)
    expect(placeStops(place, stops)).toHaveLength(15)
    expect(placeStops(place, stops, 40)).toHaveLength(15)
    expect(placeStops(place, stops, 8).map((s) => s.stop.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
    expect(placeStops(place, stops, 0)).toEqual([])
  })

  it('returns nothing for an empty stop list', () => {
    expect(placeStops(place, [])).toEqual([])
  })
})
