import { describe, expect, it } from 'vitest'
import { isTramRouteType, modeFromRouteType, publicLineName } from './lines'

describe('publicLineName', () => {
  it('drops the T prefix from tram lines only', () => {
    expect(publicLineName('T4', true)).toBe('4')
    expect(publicLineName('T4', false)).toBe('T4')
    expect(publicLineName('24A', false)).toBe('24A')
    expect(publicLineName(' 21 ', false)).toBe('21')
  })
  it('leaves tram names that are not T-prefixed alone', () => {
    expect(publicLineName('4', true)).toBe('4')
    expect(publicLineName('Tx', true)).toBe('Tx')
  })
})

describe('isTramRouteType', () => {
  it('recognises both GTFS tram codes', () => {
    expect(isTramRouteType('900')).toBe(true)
    expect(isTramRouteType('0')).toBe(true)
    expect(isTramRouteType('3')).toBe(false)
    expect(isTramRouteType('')).toBe(false)
  })
})

describe('modeFromRouteType', () => {
  it('maps the codes found in the Tallinn feed to the live feed mode codes', () => {
    expect(modeFromRouteType('3')).toBe('bus')
    expect(modeFromRouteType('800')).toBe('trol')
    expect(modeFromRouteType('900')).toBe('tram')
  })
  it('maps the other basic and extended codes', () => {
    expect(modeFromRouteType('0')).toBe('tram')
    expect(modeFromRouteType('11')).toBe('trol')
    expect(modeFromRouteType('700')).toBe('bus')
    expect(modeFromRouteType('2')).toBe('train')
    expect(modeFromRouteType('109')).toBe('train')
    expect(modeFromRouteType(' 3 ')).toBe('bus')
  })
  it('returns other for unknown, blank or non-numeric codes', () => {
    expect(modeFromRouteType('4')).toBe('other')
    expect(modeFromRouteType('1000')).toBe('other')
    expect(modeFromRouteType('')).toBe('other')
    expect(modeFromRouteType('bus')).toBe('other')
  })
})
