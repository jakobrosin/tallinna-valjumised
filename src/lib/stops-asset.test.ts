// @vitest-environment node
/**
 * Guards the committed public/stops.json: it must parse with the current
 * schema and look like Tallinn. Fails when the asset was not regenerated
 * after a schema change, or when an upstream feed change produced junk.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODE_ORDER } from './lineGroups'
import { STOPS_SCHEMA_VERSION, parseStopsAsset } from './stops'

const raw: unknown = JSON.parse(readFileSync(resolve(__dirname, '../../public/stops.json'), 'utf8'))
const stops = parseStopsAsset(raw)

// Tallinn with Viimsi, Maardu edge and Harku; generous margins around the real extremes.
const BOX = { minLat: 59.3, maxLat: 59.6, minLon: 24.45, maxLon: 25.05 }

describe('committed public/stops.json', () => {
  it('uses the current schema version and names its source', () => {
    const asset = raw as { schemaVersion: number; source: string; generatedAt: string }
    expect(asset.schemaVersion).toBe(STOPS_SCHEMA_VERSION)
    expect(asset.source).toBe('https://transport.tallinn.ee/data/gtfs.zip')
    expect(Number.isNaN(Date.parse(asset.generatedAt))).toBe(false)
  })

  it('has more than 1000 stops with unique ids and names', () => {
    expect(stops.length).toBeGreaterThan(1000)
    expect(new Set(stops.map((s) => s.id)).size).toBe(stops.length)
    expect(stops.every((s) => s.name.trim() !== '')).toBe(true)
  })

  it('places every stop inside the Tallinn and Viimsi box', () => {
    const outside = stops.filter(
      (s) => !(s.lat >= BOX.minLat && s.lat <= BOX.maxLat && s.lon >= BOX.minLon && s.lon <= BOX.maxLon),
    )
    expect(outside.map((s) => `${s.id} ${s.name}`)).toEqual([])
  })

  it('gives more than 90 percent of stops at least one line', () => {
    const withLines = stops.filter((s) => s.lines.length > 0).length
    expect(withLines / stops.length).toBeGreaterThan(0.9)
  })

  it('stores a known mode for every line and flags cut lists consistently', () => {
    const modes = new Set(stops.flatMap((s) => s.lines.map((l) => l.mode)))
    for (const m of modes) expect(MODE_ORDER).toContain(m)
    expect(modes.has('tram')).toBe(true)
    expect(modes.has('bus')).toBe(true)
    // A cut list is always a full one: six lines kept.
    expect(stops.filter((s) => s.moreLines).every((s) => s.lines.length === 6)).toBe(true)
    expect(stops.every((s) => s.lines.length <= 6)).toBe(true)
  })

  it('gives every stop a numeric live id, and the raw rows carry it explicitly', () => {
    const rows = (raw as { stops: unknown[][] }).stops
    expect(rows.every((r) => r.length === 10 && typeof r[9] === 'string' && /^\d+$/.test(r[9] as string))).toBe(true)
    expect(rows.every((r) => typeof r[8] === 'boolean')).toBe(true)
    expect(stops.filter((s) => !/^\d+$/.test(s.liveId)).map((s) => s.id)).toEqual([])
  })

  it('has a healthy share of stops whose live id differs from the stop id', () => {
    // About 200 in December 2026; if this drops near zero, thoreb_id was probably lost.
    expect(stops.filter((s) => s.liveId !== s.id).length).toBeGreaterThan(100)
  })

  it('knows Lennujaam 138215 by its live id 708', () => {
    const lennujaam = stops.find((s) => s.id === '138215')
    expect(lennujaam?.name).toBe('Lennujaam')
    expect(lennujaam?.liveId).toBe('708')
  })

  it('never gives one stop a live id that is another stop\'s stop id', () => {
    // If it did, that stop would show the other stop's departures.
    const ids = new Set(stops.map((s) => s.id))
    expect(stops.filter((s) => s.liveId !== s.id && ids.has(s.liveId)).map((s) => `${s.id}→${s.liveId}`)).toEqual([])
  })

  it('names trams as the city does, T1 to T6', () => {
    const trams = stops.flatMap((s) => s.lines.filter((l) => l.mode === 'tram').map((l) => l.name))
    expect(trams.length).toBeGreaterThan(0)
    expect(trams.every((n) => /^T\d+[A-Za-z]?$/.test(n))).toBe(true)
  })
})

describe('parseStopsAsset', () => {
  const row = (lines: unknown, moreLines: unknown = false, moreDirections: unknown = false, liveId: unknown = '708') => ({
    schemaVersion: STOPS_SCHEMA_VERSION,
    source: 's',
    generatedAt: '2026-10-29T00:00:00Z',
    stops: [['1', 'c', 'A', 59.4, 24.7, lines, ['X'], moreLines, moreDirections, liveId]],
  })

  it('rejects earlier schema versions', () => {
    expect(() => parseStopsAsset({ ...row([]), schemaVersion: 3 })).toThrow(/Unsupported stops schema version 3/)
    expect(() => parseStopsAsset({ ...row([]), schemaVersion: 2 })).toThrow(/Unsupported stops schema version 2/)
  })

  it('reads the live id and the cut-directions flag', () => {
    const [stop] = parseStopsAsset(row([], false, true, '708'))
    expect(stop.id).toBe('1')
    expect(stop.liveId).toBe('708')
    expect(stop.moreDirections).toBe(true)
  })

  it('falls back to the stop id when the live id is missing, blank or not a string', () => {
    for (const bad of ['', '  ', 708, null]) {
      const [stop] = parseStopsAsset(row([], false, 'yes', bad))
      expect(stop.liveId).toBe('1')
      expect(stop.moreDirections).toBe(false)
    }
    const short = row([])
    short.stops[0] = short.stops[0].slice(0, 8)
    expect(parseStopsAsset(short)[0].liveId).toBe('1')
  })

  it('reads [name, mode] pairs and the cut flag', () => {
    const [stop] = parseStopsAsset(row([['T4', 'tram'], ['5', 'bus']], true))
    expect(stop.lines).toEqual([
      { name: 'T4', mode: 'tram' },
      { name: '5', mode: 'bus' },
    ])
    expect(stop.moreLines).toBe(true)
    expect(stop.directions).toEqual(['X'])
  })

  it('drops malformed line entries and treats a missing flag as false', () => {
    const [stop] = parseStopsAsset(row([['T4', 'tram'], '5', ['6'], [7, 'bus'], ['', 'bus'], null], undefined))
    expect(stop.lines).toEqual([{ name: 'T4', mode: 'tram' }])
    expect(stop.moreLines).toBe(false)
  })

  it('treats a row from the old shape (plain line names) as having no lines', () => {
    const [stop] = parseStopsAsset(row(['4', '5'], 'yes'))
    expect(stop.lines).toEqual([])
    expect(stop.moreLines).toBe(false)
  })
})
