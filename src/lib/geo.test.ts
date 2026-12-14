import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NEARBY_LIMIT,
  DEFAULT_RADIUS_METRES,
  NEARBY_ALL_WITHIN_METRES,
  haversineMetres,
  nearbyStops,
  nearest,
  selectNearby,
  type WithDistance,
} from './geo'

const vabadus = { lat: 59.4339, lon: 24.7442 } // Vabaduse väljak
const viru = { lat: 59.4369, lon: 24.7536 } // Viru keskus, ~630 m away

describe('haversineMetres', () => {
  it('is zero for identical points', () => {
    expect(haversineMetres(vabadus, vabadus)).toBe(0)
  })
  it('matches a known short distance within a few metres', () => {
    const d = haversineMetres(vabadus, viru)
    expect(d).toBeGreaterThan(600)
    expect(d).toBeLessThan(660)
  })
  it('is symmetric', () => {
    expect(haversineMetres(vabadus, viru)).toBeCloseTo(haversineMetres(viru, vabadus), 6)
  })
})

describe('nearest', () => {
  const stops = [
    { id: 'far', lat: 59.5, lon: 24.9 },
    { id: 'b', ...viru },
    { id: 'a', lat: 59.434, lon: 24.7445 },
    { id: 'c', lat: 59.44, lon: 24.76 },
  ]
  it('returns stops within the radius ordered by distance', () => {
    const r = nearest(vabadus, stops, 1500, 8)
    expect(r.map((x) => x.item.id)).toEqual(['a', 'b', 'c'])
    expect(r[0].distanceMetres).toBeLessThan(r[1].distanceMetres)
  })
  it('honours the limit', () => {
    expect(nearest(vabadus, stops, 1500, 2).map((x) => x.item.id)).toEqual(['a', 'b'])
  })
  it('returns nothing when no stop is in range', () => {
    expect(nearest({ lat: 58, lon: 22 }, stops)).toEqual([])
  })
})

describe('the first screen\'s rule: all within 300 metres, at least the nearest 8 within 1500', () => {
  it('has the named limits', () => {
    expect(NEARBY_ALL_WITHIN_METRES).toBe(300)
    expect(DEFAULT_NEARBY_LIMIT).toBe(8)
    expect(DEFAULT_RADIUS_METRES).toBe(1500)
  })

  /** Stops at the given distances, named by their distance, given in a shuffled order. */
  const at = (...metres: number[]): WithDistance<string>[] =>
    metres
      .map((d) => ({ item: String(d), distanceMetres: d }))
      .sort((a, b) => (a.item.length * 7 + Number(a.item)) % 13 - ((b.item.length * 7 + Number(b.item)) % 13))
  const ids = (r: WithDistance<string>[]) => r.map((x) => x.item)

  it('more than 8 within 300 metres: all of them, nearest first, nothing beyond 300', () => {
    const r = selectNearby(at(10, 40, 60, 80, 100, 120, 150, 180, 200, 250, 290, 310, 400))
    expect(ids(r)).toEqual(['10', '40', '60', '80', '100', '120', '150', '180', '200', '250', '290'])
  })

  it('exactly 8 within 300 metres: those 8', () => {
    expect(ids(selectNearby(at(500, 10, 50, 90, 130, 170, 210, 250, 299, 301)))).toEqual([
      '10', '50', '90', '130', '170', '210', '250', '299',
    ])
  })

  it('fewer than 8 within 300 but more within 1500: the nearest 8', () => {
    expect(ids(selectNearby(at(100, 200, 350, 500, 700, 900, 1100, 1300, 1400, 1500, 1600)))).toEqual([
      '100', '200', '350', '500', '700', '900', '1100', '1300',
    ])
  })

  it('fewer than 8 within 1500: all of those', () => {
    expect(ids(selectNearby(at(1200, 50, 800, 1501, 2000)))).toEqual(['50', '800', '1200'])
  })

  it('none within 1500: empty, the "nothing nearby" state', () => {
    expect(selectNearby(at(1501, 1800, 3000))).toEqual([])
    expect(selectNearby([])).toEqual([])
  })

  it('a stop at exactly 300 metres counts as within 300, and one at exactly 1500 as within 1500', () => {
    expect(ids(selectNearby(at(10, 20, 30, 40, 50, 60, 70, 80, 300, 300.0001)))).toEqual([
      '10', '20', '30', '40', '50', '60', '70', '80', '300',
    ])
    expect(ids(selectNearby(at(1500, 1500.0001)))).toEqual(['1500'])
  })

  it('measures real positions: in the city centre more than 8 stops are within 300 metres', () => {
    // Twelve points on a ring 250 metres from Vabaduse väljak, and one 400 metres away.
    const ring = Array.from({ length: 12 }, (_, i) => {
      const angle = (i / 12) * 2 * Math.PI
      return {
        id: `r${i}`,
        lat: vabadus.lat + (250 * Math.cos(angle)) / 111_195,
        lon: vabadus.lon + (250 * Math.sin(angle)) / (111_195 * Math.cos((vabadus.lat * Math.PI) / 180)),
      }
    })
    const r = nearbyStops(vabadus, [...ring, { id: 'far', ...viru }])
    expect(r).toHaveLength(12)
    expect(r.every((x) => x.distanceMetres <= 300)).toBe(true)
  })
})
