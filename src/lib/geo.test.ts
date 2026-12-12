import { describe, expect, it } from 'vitest'
import { haversineMetres, nearest } from './geo'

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
