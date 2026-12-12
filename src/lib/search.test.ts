// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { haversineMetres } from './geo'
import { SEARCH_ANNOUNCE_MIN_CHARS, announcesCountWhileTyping, hasDiacritics, normalise, searchStops } from './search'
import { parseStopsAsset, type Stop } from './stops'

const s = (id: string, name: string): Stop => ({ id, liveId: id, code: '', name, lat: 0, lon: 0, lines: [], moreLines: false, directions: [], moreDirections: false })
const stops = [
  s('1', 'Vabaduse väljak'),
  s('2', 'Harkujärve'),
  s('3', 'Väike-Õismäe'),
  s('4', 'Mustamäe'),
  s('5', 'Kalev'),
  s('6', 'Õismäe'),
  s('7', 'Tammsaare tee'),
  s('8', 'Teeääre'),
  s('9', 'Oisu'),
]

/** The committed stop list, so the inputs below are checked against real names. */
const realStops = parseStopsAsset(JSON.parse(readFileSync(resolve(__dirname, '../../public/stops.json'), 'utf8')))
const realNames = (query: string) => searchStops(realStops, query).stops.map((x) => x.name)

describe('normalise', () => {
  it('lower-cases, reads punctuation and hyphens as spaces, collapses and trims spaces', () => {
    expect(normalise('Väike-Õismäe')).toBe('väike õismäe')
    expect(normalise('  J.Vilmsi ')).toBe('j vilmsi')
    expect(normalise('J. Vilmsi')).toBe('j vilmsi')
    expect(normalise('Vabaduse   väljak')).toBe('vabaduse väljak')
    expect(normalise('Tondi.')).toBe('tondi')
    expect(normalise('„Vabaduse“')).toBe('vabaduse')
  })
  it('strips diacritics when asked', () => {
    expect(normalise('Väike-Õismäe', true)).toBe('vaike oismae')
  })
  it('detects accented letters', () => {
    expect(hasDiacritics('õis')).toBe(true)
    expect(hasDiacritics('ois')).toBe(false)
  })
})

describe('searchStops', () => {
  it('returns nothing for a blank query or punctuation alone', () => {
    expect(searchStops(stops, '  ')).toEqual({ stops: [], truncated: false })
    expect(searchStops(stops, ' . - ')).toEqual({ stops: [], truncated: false })
  })
  it('matches without diacritics when the query has none', () => {
    expect(searchStops(stops, 'harkujar').stops.map((x) => x.id)).toEqual(['2'])
    // Both prefix matches; ties sort by the plain name ("oismae" < "oisu").
    expect(searchStops(stops, 'ois').stops.map((x) => x.name)).toEqual(['Õismäe', 'Oisu', 'Väike-Õismäe'])
  })
  it('respects diacritics when the query contains them', () => {
    expect(searchStops(stops, 'õis').stops.map((x) => x.name)).toEqual(['Õismäe', 'Väike-Õismäe'])
    expect(searchStops(stops, 'Õis').stops.map((x) => x.name)).toEqual(['Õismäe', 'Väike-Õismäe'])
  })
  it('compares accents letter by letter: an accented query letter must match, a plain one matches both', () => {
    expect(searchStops(stops, 'väike-oismae').stops.map((x) => x.name)).toEqual(['Väike-Õismäe'])
    expect(searchStops(stops, 'vaike-õismäe').stops.map((x) => x.name)).toEqual(['Väike-Õismäe'])
    // "õ" typed for a name with a plain "o" does not match.
    expect(searchStops(stops, 'õisu').stops).toEqual([])
    expect(searchStops(stops, 'kälev').stops).toEqual([])
  })
  it('ranks whole-name prefix before word prefix before substring', () => {
    // Estonian collation puts Õ after V.
    expect(searchStops(stops, 'mäe').stops.map((x) => x.name)).toEqual(['Mustamäe', 'Väike-Õismäe', 'Õismäe'])
    expect(searchStops(stops, 'tee').stops.map((x) => x.name)).toEqual(['Teeääre', 'Tammsaare tee'])
    // The part after a hyphen is a word of its own.
    expect(searchStops(stops, 'oismae').stops.map((x) => x.name)).toEqual(['Õismäe', 'Väike-Õismäe'])
  })
  it('reports truncation when more matches exist than the limit', () => {
    const r = searchStops(stops, 'e', 3)
    expect(r.stops).toHaveLength(3)
    expect(r.truncated).toBe(true)
    expect(searchStops(stops, 'kalev', 3).truncated).toBe(false)
  })
})

describe('searchStops against the committed stop list (plan item 2.5)', () => {
  it('finds "Tallinn-Väike" when typed with a space', () => {
    expect(realNames('Tallinn Väike')[0]).toBe('Tallinn-Väike')
  })
  it('finds "Väike-Õismäe" when typed with a space', () => {
    expect(realNames('Väike Õismäe')[0]).toBe('Väike-Õismäe')
  })
  it('finds "Tondi" when dictation adds a full stop', () => {
    expect(realNames('Tondi.')[0]).toBe('Tondi')
  })
  it('finds "J.Vilmsi" when typed with a space after the initial', () => {
    expect(realNames('J. Vilmsi')).toContain('J.Vilmsi')
    expect(realNames('J. Vilmsi')[0]).toBe('J.Vilmsi')
  })
  it('finds "Vabaduse väljak" with two spaces', () => {
    expect(realNames('Vabaduse  väljak')).toEqual(realNames('Vabaduse väljak'))
    expect(realNames('Vabaduse  väljak').length).toBeGreaterThan(1)
    expect(new Set(realNames('Vabaduse  väljak'))).toEqual(new Set(['Vabaduse väljak']))
  })
  it('finds "Väike-Õismäe" with accents on only some letters', () => {
    expect(realNames('väike-oismae')[0]).toBe('Väike-Õismäe')
    expect(realNames('väike-oismae')).toContain('Väike-Õismäe parkla')
  })
})

describe('announcesCountWhileTyping (decision D5)', () => {
  it('announces automatically only from three characters of trimmed query', () => {
    expect(SEARCH_ANNOUNCE_MIN_CHARS).toBe(3)
    expect(announcesCountWhileTyping('')).toBe(false)
    expect(announcesCountWhileTyping('v')).toBe(false)
    expect(announcesCountWhileTyping('va')).toBe(false)
    expect(announcesCountWhileTyping('  va  ')).toBe(false)
    expect(announcesCountWhileTyping('vab')).toBe(true)
    // Letters, not UTF-16 units: "õä" is two characters however it is encoded.
    expect(announcesCountWhileTyping('o\u0303a\u0308')).toBe(false)
    expect(announcesCountWhileTyping('õäk')).toBe(true)
  })
})

describe('same-named search results (decision D8)', () => {
  const vabaduse = realStops.filter((x) => x.name === 'Vabaduse väljak')
  const dirs = (list: Stop[]) => list.map((x) => x.directions.join(', '))

  it('orders platforms with the same name by their directions in Estonian order without a position', () => {
    const shown = searchStops(realStops, 'Vabaduse väljak').stops
    expect(shown.length).toBe(vabaduse.length)
    const expected = [...dirs(shown)].sort((a, b) => a.localeCompare(b, 'et'))
    expect(dirs(shown)).toEqual(expected)
    // Estonian order puts "Väike-Õismäe" after "Viru": ä comes late in the Estonian alphabet.
    const order = dirs(shown)
    expect(order.findIndex((d) => d.startsWith('Väike-Õismäe'))).toBeGreaterThan(order.findIndex((d) => d.startsWith('Viru')))
  })

  it('orders them by distance when a position is known', () => {
    const here = { lat: 59.4331, lon: 24.7445 }
    const shown = searchStops(realStops, 'Vabaduse väljak', 20, here).stops
    const distances = shown.map((x) => haversineMetres(here, x))
    expect(distances).toEqual([...distances].sort((a, b) => a - b))
    expect(new Set(shown.map((x) => x.id))).toEqual(new Set(vabaduse.map((x) => x.id)))
  })

  it('leaves the ranking between different names unchanged by the position', () => {
    const far = { lat: 59.35, lon: 24.6 }
    const names = (origin: { lat: number; lon: number } | null) =>
      [...new Set(searchStops(realStops, 'väljak', 20, origin).stops.map((x) => x.name))]
    expect(names(far)).toEqual(names(null))
    const fixture = [
      { ...s('a', 'Kalev'), directions: ['Tondi'], lat: 59.40, lon: 24.70 },
      { ...s('b', 'Kalevi'), directions: ['Kopli'], lat: 59.44, lon: 24.75 },
      { ...s('c', 'Kalev'), directions: ['Kadriorg'], lat: 59.44, lon: 24.75 },
    ]
    expect(searchStops(fixture, 'kalev').stops.map((x) => x.id)).toEqual(['c', 'a', 'b'])
    expect(searchStops(fixture, 'kalev', 20, { lat: 59.40, lon: 24.70 }).stops.map((x) => x.id)).toEqual(['a', 'c', 'b'])
  })
})
