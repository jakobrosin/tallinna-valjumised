// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { et } from '../i18n/et'
import { nearest } from './geo'
import { nearestLandmark } from './landmark'
import { parseStopsAsset } from './stops'

const realStops = parseStopsAsset(JSON.parse(readFileSync(resolve(__dirname, '../../public/stops.json'), 'utf8')))
const nearbyFrom = (lat: number, lon: number) =>
  nearest({ lat, lon }, realStops).map((r) => ({ stop: r.item, distanceMetres: r.distanceMetres }))
const sentence = (lat: number, lon: number, approximate = false) => {
  const l = nearestLandmark(nearbyFrom(lat, lon), approximate)
  return l && et.nearby.nearestStop(l.name, l.distance)
}

describe('the landmark sentence names the nearest stop (Jakob, 12 December 2026)', () => {
  it('names the same stop as the first link of the nearby list, with its rounded distance', () => {
    const nearby = nearbyFrom(59.4373, 24.7581) // beside Hobujaama
    const landmark = nearestLandmark(nearby, false)
    expect(landmark?.name).toBe(nearby[0].stop.name)
    expect(landmark?.distance).toEqual({ unit: 'metres', value: Math.max(10, Math.round(nearby[0].distanceMetres / 10) * 10), approximate: false })
    expect(sentence(59.4373, 24.7581)).toMatch(/^Lähim peatus Hobujaama, \d+ meetrit\.$/)
  })
  it('says "umbes" and rounds to 100 metres for an approximate position', () => {
    expect(sentence(59.4373, 24.7581, true)).toMatch(/^Lähim peatus Hobujaama, umbes \d00 meetrit\.$/)
  })
  it('is absent when nothing is within the radius', () => {
    expect(nearestLandmark(nearbyFrom(59.0, 23.0), false)).toBeNull()
    expect(nearestLandmark([], false)).toBeNull()
  })
  it('keeps a two-word name in its dictionary form', () => {
    expect(nearestLandmark([{ stop: { name: 'Vabaduse väljak' }, distanceMetres: 57 }], false)).toEqual({
      name: 'Vabaduse väljak',
      distance: { unit: 'metres', value: 60, approximate: false },
    })
  })
})

describe('the landmark sentence wording', () => {
  it('puts the stop first and the distance after it, with the stop link distance words', () => {
    expect(et.nearby.nearestStop('Hobujaama', { unit: 'metres', value: 60, approximate: false })).toBe(
      'Lähim peatus Hobujaama, 60 meetrit.',
    )
    expect(et.nearby.nearestStop('Hobujaama', { unit: 'metres', value: 100, approximate: true })).toBe(
      'Lähim peatus Hobujaama, umbes 100 meetrit.',
    )
    expect(et.nearby.nearestStop('Vabaduse väljak', { unit: 'kilometres', tenths: 12, approximate: false })).toBe(
      'Lähim peatus Vabaduse väljak, 1,2 kilomeetrit.',
    )
  })
})
