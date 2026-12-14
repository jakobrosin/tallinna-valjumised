import { describe, expect, it } from 'vitest'
import { modeFromRouteType, publicLineName } from './lines'

describe('publicLineName', () => {
  it('keeps the city name of a tram line, T included', () => {
    expect(publicLineName('T4')).toBe('T4')
    expect(publicLineName('T1')).toBe('T1')
  })
  it('keeps every other name as the city writes it, trimmed', () => {
    expect(publicLineName('4')).toBe('4')
    expect(publicLineName('24A')).toBe('24A')
    expect(publicLineName(' 21 ')).toBe('21')
    expect(publicLineName(' T2 ')).toBe('T2')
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
