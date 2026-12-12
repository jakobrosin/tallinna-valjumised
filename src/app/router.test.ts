import { afterEach, describe, expect, it } from 'vitest'
import { currentHistoryState, manualPath, parseRoute } from './router'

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
  it('keeps a malformed percent-encoding as the raw id instead of throwing (plan item 2.10)', () => {
    expect(() => parseRoute('/stop/%E0%A4%A', '/')).not.toThrow()
    expect(parseRoute('/stop/%E0%A4%A', '/')).toEqual({ view: 'stop', stopId: '%E0%A4%A' })
    expect(parseRoute('/stop/%', '/')).toEqual({ view: 'stop', stopId: '%' })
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
})
