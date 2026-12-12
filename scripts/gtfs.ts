/**
 * Pure GTFS stops.txt processing: CSV parsing, validation and conversion to
 * the compact asset the client loads. Kept free of I/O so it can be unit
 * tested; scripts/update-stops.ts does the downloading and writing.
 */

import { isTramRouteType, modeFromRouteType, publicLineName } from '../src/lib/lines.ts'
import type { LineMode } from '../src/lib/lines.ts'

export const REQUIRED_COLUMNS = ['stop_id', 'stop_code', 'stop_name', 'stop_lat', 'stop_lon'] as const

/** One line serving a stop: [public line name, mode code]. Example: ["4", "tram"]. */
export type CompactLine = [name: string, mode: LineMode]

/**
 * Compact row, schema version 4:
 * [stop_id, stop_code, stop_name, lat, lon, lines, directions, moreLines, moreDirections, liveId].
 *
 * lines: up to MAX_LINES_PER_STOP [name, mode] pairs, most trips first.
 * directions: up to MAX_DIRECTIONS_PER_STOP headsigns, most trips first.
 * moreLines: true when the stop has more lines than were kept, so the UI
 * can say the list is not complete.
 * moreDirections: the same for directions (not shown by the UI yet).
 * liveId: the id the live departures feed is keyed by, from stops.txt's
 * thoreb_id column; stop_id when that column is absent or the value is blank
 * or not a whole number. It differs from stop_id for about 200 stops. The
 * stop's address in the app stays /stop/<stop_id>.
 *
 * Lines and directions describe where one can go from the stop: a trip's
 * final stop and stop_times where boarding is not allowed are not counted.
 *
 * Example (Lennujaam, December 2026):
 * ["138215", "13513-1", "Lennujaam", 59.41814, 24.79954, [["2", "tram"], ["4", "tram"]],
 *  ["Kopli", "Tondi", "Pärnu mnt depoo"], false, false, "708"]
 */
export type CompactStop = [
  id: string,
  code: string,
  name: string,
  lat: number,
  lon: number,
  lines: CompactLine[],
  directions: string[],
  moreLines: boolean,
  moreDirections: boolean,
  liveId: string,
]

export interface StopsAsset {
  schemaVersion: 4
  source: string
  generatedAt: string
  stops: CompactStop[]
}

export const STOPS_SCHEMA_VERSION = 4
/** How many lines / headsigns to keep per stop for display. */
export const MAX_LINES_PER_STOP = 6
export const MAX_DIRECTIONS_PER_STOP = 3

/** RFC 4180-style CSV parser that tolerates a BOM, CRLF and blank lines. */
export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.some((f) => f !== '')) rows.push(row)
      row = []
    } else {
      field += ch
    }
  }
  row.push(field)
  if (row.some((f) => f !== '')) rows.push(row)
  return rows
}

export class GtfsValidationError extends Error {}

/**
 * Converts the raw stops.txt content into compact stops. Throws when the
 * header lacks required columns or when no usable stop remains, so an
 * upstream feed change fails the update job loudly instead of shipping an
 * empty or broken asset.
 */
export function stopsFromCsv(text: string): { stops: CompactStop[]; skipped: string[]; liveIdFallbacks: number } {
  const rows = parseCsv(text)
  if (rows.length === 0) throw new GtfsValidationError('stops.txt is empty')

  const header = rows[0].map((h) => h.trim())
  const index: Record<string, number> = {}
  header.forEach((h, i) => (index[h] = i))
  const missing = REQUIRED_COLUMNS.filter((c) => !(c in index))
  if (missing.length > 0) {
    throw new GtfsValidationError(`stops.txt is missing required columns: ${missing.join(', ')}`)
  }

  const locationTypeIdx = index['location_type']
  const liveIdIdx = index['thoreb_id']
  const stops: CompactStop[] = []
  const skipped: string[] = []
  const seen = new Set<string>()
  let liveIdFallbacks = 0

  for (const row of rows.slice(1)) {
    const id = (row[index.stop_id] ?? '').trim()
    const name = (row[index.stop_name] ?? '').trim()
    const code = (row[index.stop_code] ?? '').trim()
    const lat = Number.parseFloat(row[index.stop_lat] ?? '')
    const lon = Number.parseFloat(row[index.stop_lon] ?? '')
    const locationType = locationTypeIdx === undefined ? '' : (row[locationTypeIdx] ?? '').trim()

    // Only boarding points (location_type 0 or blank) are selectable stops.
    if (locationType !== '' && locationType !== '0') {
      skipped.push(`${id}: location_type ${locationType}`)
      continue
    }
    if (!id || !name) {
      skipped.push(`${id || '(no id)'}: missing id or name`)
      continue
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      skipped.push(`${id}: invalid coordinates`)
      continue
    }
    if (seen.has(id)) {
      skipped.push(`${id}: duplicate stop_id`)
      continue
    }
    seen.add(id)
    const liveId = liveIdOf(row, liveIdIdx)
    if (liveId === null) liveIdFallbacks++
    stops.push([id, code, name, round5(lat), round5(lon), [], [], false, false, liveId ?? id])
  }

  if (stops.length === 0) throw new GtfsValidationError('stops.txt contains no usable stops')
  return { stops, skipped, liveIdFallbacks }
}

/**
 * The live feed's id for a stop: thoreb_id when it is a whole number, or
 * null when the column is absent or the value is blank or junk, in which
 * case the caller falls back to the stop_id.
 */
function liveIdOf(row: string[], liveIdIdx: number | undefined): string | null {
  if (liveIdIdx === undefined) return null
  const value = (row[liveIdIdx] ?? '').trim()
  return /^\d+$/.test(value) ? value : null
}

function round5(n: number): number {
  return Math.round(n * 1e5) / 1e5
}

export function buildStopsAsset(stops: CompactStop[], source: string, generatedAt: Date): StopsAsset {
  return { schemaVersion: STOPS_SCHEMA_VERSION, source, generatedAt: generatedAt.toISOString(), stops }
}

/**
 * Fills each stop's lines and directions from routes.txt, trips.txt and
 * stop_times.txt: the lines serving the stop with their mode, ordered by how
 * many trips call there, whether more lines exist than were kept, and the
 * most frequent trip headsigns. A line is identified by mode and name
 * together, so bus 1 and tram 1 stay two lines. Stops without any trip keep
 * empty lists (and are still selectable). Missing optional files are
 * tolerated so the stop list alone can still be produced.
 *
 * Only calls where one can board count, so the lists say where one can go
 * from the stop: each trip's final stop (its highest stop_sequence) is
 * skipped, and so is any stop_time with pickup_type 1. Without this a
 * terminus reads "Kopli, suunas Kopli". A row whose stop_sequence is missing
 * or not a number cannot be judged and is counted.
 */
export function enrichStops(
  stops: CompactStop[],
  files: { routes?: string; trips?: string; stopTimes?: string },
): { enriched: number } {
  if (!files.routes || !files.trips || !files.stopTimes) return { enriched: 0 }

  const routeRows = parseCsv(files.routes)
  const rh = indexOf(routeRows[0] ?? [])
  // Route id → line key "mode<TAB>name"; the tab cannot occur in either part.
  const routeLine = new Map<string, string>()
  for (const r of routeRows.slice(1)) {
    const id = r[rh.route_id]?.trim()
    const short = r[rh.route_short_name]?.trim()
    const type = rh.route_type === undefined ? '' : (r[rh.route_type] ?? '').trim()
    if (id && short) routeLine.set(id, `${modeFromRouteType(type)}\t${publicLineName(short, isTramRouteType(type))}`)
  }

  const tripRows = parseCsv(files.trips)
  const th = indexOf(tripRows[0] ?? [])
  const tripInfo = new Map<string, { line: string; headsign: string }>()
  for (const r of tripRows.slice(1)) {
    const id = r[th.trip_id]?.trim()
    const line = routeLine.get(r[th.route_id]?.trim() ?? '')
    if (!id || !line) continue
    tripInfo.set(id, { line, headsign: (th.trip_headsign === undefined ? '' : r[th.trip_headsign] ?? '').trim() })
  }

  const lineCounts = new Map<string, Map<string, number>>()
  const headsignCounts = new Map<string, Map<string, number>>()
  const stRows = parseCsv(files.stopTimes)
  const sh = indexOf(stRows[0] ?? [])
  const sequenceOf = (r: string[]): number | null => {
    if (sh.stop_sequence === undefined) return null
    const t = (r[sh.stop_sequence] ?? '').trim()
    return /^\d+$/.test(t) ? Number.parseInt(t, 10) : null
  }

  // First pass: each trip's highest stop_sequence, which is its final stop.
  const lastSequence = new Map<string, number>()
  for (const r of stRows.slice(1)) {
    const tripId = r[sh.trip_id]?.trim() ?? ''
    const seq = sequenceOf(r)
    if (seq === null) continue
    const prev = lastSequence.get(tripId)
    if (prev === undefined || seq > prev) lastSequence.set(tripId, seq)
  }

  for (const r of stRows.slice(1)) {
    const tripId = r[sh.trip_id]?.trim() ?? ''
    const trip = tripInfo.get(tripId)
    const stopId = r[sh.stop_id]?.trim()
    if (!trip || !stopId) continue
    const seq = sequenceOf(r)
    if (seq !== null && seq === lastSequence.get(tripId)) continue
    if (sh.pickup_type !== undefined && (r[sh.pickup_type] ?? '').trim() === '1') continue
    bump(lineCounts, stopId, trip.line)
    if (trip.headsign) bump(headsignCounts, stopId, trip.headsign)
  }

  let enriched = 0
  for (const stop of stops) {
    const counts = lineCounts.get(stop[0])
    const headsigns = headsignCounts.get(stop[0])
    const lines = topKeys(counts, MAX_LINES_PER_STOP).map(toCompactLine)
    const directions = topKeys(headsigns, MAX_DIRECTIONS_PER_STOP)
    stop[5] = lines
    stop[6] = directions
    stop[7] = (counts?.size ?? 0) > lines.length
    stop[8] = (headsigns?.size ?? 0) > directions.length
    if (lines.length > 0) enriched++
  }
  return { enriched }
}

function toCompactLine(key: string): CompactLine {
  const tab = key.indexOf('\t')
  return [key.slice(tab + 1), key.slice(0, tab) as LineMode]
}

function indexOf(header: string[]): Record<string, number> {
  const idx: Record<string, number> = {}
  header.forEach((h, i) => (idx[h.trim()] = i))
  return idx
}

function bump(map: Map<string, Map<string, number>>, stopId: string, key: string) {
  let m = map.get(stopId)
  if (!m) {
    m = new Map()
    map.set(stopId, m)
  }
  m.set(key, (m.get(key) ?? 0) + 1)
}

function topKeys(m: Map<string, number> | undefined, limit: number): string[] {
  if (!m) return []
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'et', { numeric: true }))
    .slice(0, limit)
    .map(([k]) => k)
}

