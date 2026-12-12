import type { LatLon } from './geo'

/** One line serving a stop. `mode` uses the live feed's codes: "tram", "trol", "bus", "train" or "other". */
export interface StopLine {
  name: string
  mode: string
}

export interface Stop extends LatLon {
  /** GTFS stop_id: the stop's identity in the app and in its address, /stop/<id>. */
  id: string
  /**
   * The id the live departures feed is keyed by (GTFS thoreb_id). Equal to
   * `id` for most stops but not all; use it only for live requests.
   */
  liveId: string
  code: string
  name: string
  /** Lines serving the stop with their mode, most frequent first (from GTFS), at most six. */
  lines: StopLine[]
  /** True when the stop has more lines than `lines` holds. */
  moreLines: boolean
  /** Most common trip headsigns at the stop (from GTFS), at most three. */
  directions: string[]
  /** True when the stop has more directions than `directions` holds. Not shown yet. */
  moreDirections: boolean
}

export const STOPS_SCHEMA_VERSION = 4

/**
 * Shape of public/stops.json as written by scripts/update-stops.ts (schema 4).
 * Each row is [id, code, name, lat, lon, lines, directions, moreLines,
 * moreDirections, liveId], where lines is a list of [line name, mode] pairs,
 * the two flags say the lines or directions list was cut, and liveId is the
 * live feed's id for the stop (GTFS thoreb_id). See scripts/gtfs.ts.
 */
export interface StopsAsset {
  schemaVersion: number
  source: string
  generatedAt: string
  stops: [
    id: string,
    code: string,
    name: string,
    lat: number,
    lon: number,
    lines: [name: string, mode: string][],
    directions: string[],
    moreLines: boolean,
    moreDirections: boolean,
    liveId: string,
  ][]
}

export function parseStopsAsset(data: unknown): Stop[] {
  if (!data || typeof data !== 'object') throw new Error('Stops asset is not an object')
  const asset = data as Partial<StopsAsset>
  if (asset.schemaVersion !== STOPS_SCHEMA_VERSION) {
    throw new Error(`Unsupported stops schema version ${String(asset.schemaVersion)}`)
  }
  if (!Array.isArray(asset.stops) || asset.stops.length === 0) throw new Error('Stops asset is empty')
  return asset.stops.map(([id, code, name, lat, lon, lines, directions, moreLines, moreDirections, liveId]) => ({
    id,
    // A missing or blank live id falls back to the stop id, which is right for most stops.
    liveId: typeof liveId === 'string' && liveId.trim() !== '' ? liveId.trim() : id,
    code,
    name,
    lat,
    lon,
    lines: parseLines(lines),
    moreLines: moreLines === true,
    directions: Array.isArray(directions) ? directions.filter((d) => typeof d === 'string') : [],
    moreDirections: moreDirections === true,
  }))
}

/** Keeps only well-formed [name, mode] pairs; a malformed entry is dropped, not fatal. */
function parseLines(lines: unknown): StopLine[] {
  if (!Array.isArray(lines)) return []
  const out: StopLine[] = []
  for (const entry of lines) {
    if (!Array.isArray(entry)) continue
    const [name, mode] = entry as unknown[]
    if (typeof name !== 'string' || name === '' || typeof mode !== 'string' || mode === '') continue
    out.push({ name, mode })
  }
  return out
}

let cached: Promise<Stop[]> | null = null

/** Loads and caches the stop list once per page lifetime. */
export function loadStops(fetchImpl: typeof fetch = fetch): Promise<Stop[]> {
  if (!cached) {
    cached = fetchImpl(`${import.meta.env.BASE_URL}stops.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then(parseStopsAsset)
      .catch((err) => {
        cached = null
        throw err
      })
  }
  return cached
}

/** Test hook: clears the module-level cache. */
export function resetStopsCache() {
  cached = null
}
