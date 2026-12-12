/**
 * Downloads the official Tallinn GTFS archive, extracts stops.txt, validates
 * it and writes the compact asset the PWA loads at public/stops.json.
 *
 * Usage: npm run stops:update
 * Set GTFS_URL to override the source, or GTFS_FILE to use a local archive.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildStopsAsset, enrichStops, stopsFromCsv } from './gtfs.ts'
import { extractZipEntry, listZipEntries } from './zip.ts'

const DEFAULT_URL = 'https://transport.tallinn.ee/data/gtfs.zip'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outPath = resolve(root, 'public/stops.json')
const cacheDir = resolve(root, '.gtfs-cache')

async function loadArchive(): Promise<{ buf: Buffer; source: string }> {
  if (process.env.GTFS_FILE) {
    const file = resolve(process.env.GTFS_FILE)
    return { buf: readFileSync(file), source: `file:${file}` }
  }
  const url = process.env.GTFS_URL ?? DEFAULT_URL
  console.log(`Downloading ${url}`)
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!res.ok) throw new Error(`GTFS download failed: HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 1024) throw new Error(`GTFS download suspiciously small (${buf.length} bytes)`)
  mkdirSync(cacheDir, { recursive: true })
  writeFileSync(resolve(cacheDir, 'gtfs.zip'), buf)
  return { buf, source: url }
}

const { buf, source } = await loadArchive()
const csv = extractZipEntry(buf, 'stops.txt').toString('utf8')
const { stops, skipped, liveIdFallbacks } = stopsFromCsv(csv)

const entries = new Set(listZipEntries(buf))
const optional = (name: string) => (entries.has(name) ? extractZipEntry(buf, name).toString('utf8') : undefined)
const { enriched } = enrichStops(stops, {
  routes: optional('routes.txt'),
  trips: optional('trips.txt'),
  stopTimes: optional('stop_times.txt'),
})
if (enriched === 0) console.warn('Warning: no stop received line/direction information')

const asset = buildStopsAsset(stops, source, new Date())
writeFileSync(outPath, JSON.stringify(asset))

const cut = stops.filter((s) => s[7]).length
const cutDirections = stops.filter((s) => s[8]).length
const liveDiffers = stops.filter((s) => s[9] !== s[0]).length
console.log(
  `Wrote ${stops.length} stops to ${outPath} (${skipped.length} rows skipped, ${enriched} with lines, ${cut} with more lines than kept, ${cutDirections} with more directions than kept)`,
)
console.log(`Live id differs from stop_id for ${liveDiffers} stops; ${liveIdFallbacks} fell back to stop_id (thoreb_id absent, blank or not a number)`)
if (liveIdFallbacks > 0) console.warn('Warning: some stops have no usable thoreb_id; their live departures may come back empty')
for (const s of skipped.slice(0, 20)) console.log(`  skipped ${s}`)
if (skipped.length > 20) console.log(`  … and ${skipped.length - 20} more`)
