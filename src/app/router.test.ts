import { afterEach, describe, expect, it } from 'vitest'
import { currentHistoryState, manualPath, parseRoute, placePath, stopPath } from './router'

describe('parseRoute', () => {
  it('parses home and stop routes at the root', () => {
    expect(parseRoute('/', '/')).toEqual({ view: 'home' })
    expect(parseRoute('/stop/1280', '/')).toEqual({ view: 'stop', stopId: '1280' })
    expect(parseRoute('/stop/1280/', '/')).toEqual({ view: 'stop', stopId: '1280' })
    expect(parseRoute('/nonsense', '/')).toEqual({ view: 'home' })
  })
  it('parses routes under a deployment sub-path', () => {
    expect(parseRoute('/app/', '/app/')).toEqual({ view: 'home' })
    expect(parseRoute('/app/stop/a%20b', '/app/')).toEqual({ view: 'stop', stopId: 'a b' })
  })
  it('parses the manual page, at the root and under a sub-path, with or without a trailing slash', () => {
    expect(parseRoute('/juhend', '/')).toEqual({ view: 'manual' })
    expect(parseRoute('/juhend/', '/')).toEqual({ view: 'manual' })
    expect(parseRoute('/app/juhend', '/app/')).toEqual({ view: 'manual' })
    expect(parseRoute('/juhend/x', '/')).toEqual({ view: 'home' })
    expect(parseRoute('/stop/juhend', '/')).toEqual({ view: 'stop', stopId: 'juhend' })
  })
  it('builds the manual path from the base path', () => {
    expect(manualPath()).toBe('/juhend')
    expect(parseRoute(manualPath())).toEqual({ view: 'manual' })
  })
  it('keeps a malformed percent-encoding as the raw id instead of throwing', () => {
    expect(() => parseRoute('/stop/%E0%A4%A', '/')).not.toThrow()
    expect(parseRoute('/stop/%E0%A4%A', '/')).toEqual({ view: 'stop', stopId: '%E0%A4%A' })
    expect(parseRoute('/stop/%', '/')).toEqual({ view: 'stop', stopId: '%' })
  })
})

describe('place routes', () => {
  it('parses a place address at the root and under a sub-path, with or without a trailing slash', () => {
    expect(parseRoute('/place/bussijaam', '/')).toEqual({ view: 'place', slug: 'bussijaam' })
    expect(parseRoute('/place/balti-jaam/', '/')).toEqual({ view: 'place', slug: 'balti-jaam' })
    expect(parseRoute('/tallinna-valjumised/place/lennujaam', '/tallinna-valjumised/')).toEqual({
      view: 'place',
      slug: 'lennujaam',
    })
  })
  it('keeps an unknown or malformed slug as it is, for the unknown-place page', () => {
    expect(parseRoute('/place/tartu-bussijaam', '/')).toEqual({ view: 'place', slug: 'tartu-bussijaam' })
    expect(parseRoute('/place/%E0%A4%A', '/')).toEqual({ view: 'place', slug: '%E0%A4%A' })
    expect(parseRoute('/place/', '/')).toEqual({ view: 'home' })
    expect(parseRoute('/place/a/b', '/')).toEqual({ view: 'home' })
  })
  it('builds place paths beside stop paths from the base path', () => {
    expect(placePath('bussijaam')).toBe('/place/bussijaam')
    expect(stopPath('1261')).toBe('/stop/1261')
    expect(parseRoute(placePath('a-terminal'))).toEqual({ view: 'place', slug: 'a-terminal' })
  })
})

describe('currentHistoryState', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))
  it('reads the fromHome mark and ignores anything else', () => {
    window.history.replaceState({ fromHome: true }, '', '/stop/1')
    expect(currentHistoryState()).toEqual({ fromHome: true })
    window.history.replaceState(null, '', '/stop/1')
    expect(currentHistoryState()).toEqual({})
    window.history.replaceState({ fromHome: 'yes' }, '', '/stop/1')
    expect(currentHistoryState()).toEqual({})
  })
  it('reads the fromApp mark of a manual entry pushed from the footer link', () => {
    window.history.replaceState({ fromApp: true }, '', '/juhend')
    expect(currentHistoryState()).toEqual({ fromApp: true })
    window.history.replaceState({ fromApp: 1, other: true }, '', '/juhend')
    expect(currentHistoryState()).toEqual({})
  })
  it('reads the fromPlace mark of a stop entry pushed from a place page', () => {
    window.history.replaceState({ fromPlace: 'bussijaam' }, '', '/stop/1261')
    expect(currentHistoryState()).toEqual({ fromPlace: 'bussijaam' })
    window.history.replaceState({ fromPlace: '' }, '', '/stop/1261')
    expect(currentHistoryState()).toEqual({})
    window.history.replaceState({ fromPlace: true }, '', '/stop/1261')
    expect(currentHistoryState()).toEqual({})
  })
})
