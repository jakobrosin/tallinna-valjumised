/**
 * Typed adapter for Tallinn's legacy SIRI stop-departures endpoint.
 *
 *   https://transport.tallinn.ee/siri-stop-departures.php?stopid={live_id}
 *
 * The feed is keyed by the provider's own stop id, which GTFS carries in the
 * thoreb_id column of stops.txt (`Stop.liveId`), not by the GTFS stop_id. For
 * most stops the two are equal; for about 200 they differ (Lennujaam is
 * stop_id 138215, live id 708). Asked with an id it does not know, the feed
 * answers with the header line alone, which is how this bug went unnoticed
 * until December 2026.
 *
 * Observed response (CSV-like, UTF-8, may carry a BOM):
 *
 *   Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,{feed_time},version20201024
 *   stop,{live_id}
 *   bus,21,77500,77404,Landi,38,Z
 *
 * Row fields: mode, line, expected seconds since service-day start, scheduled
 * seconds, destination, seconds-until-expected at generation time, provider
 * status code. Everything provider-specific stays in this file.
 *
 * Header line alone, no "stop" line: what the feed sends for an unknown or
 * malformed id (observed 29 October and 12 December 2026). Whether a known
 * stop with nothing due gets the same answer or a "stop" line with no rows
 * has not been settled; the fixture no-departures.txt has the latter shape.
 * Either way the parser reads it as zero departures. Trams are sent as
 * "T1"…"T6" with mode "tram", and the app keeps that name (src/lib/lines.ts).
 *
 * Several stops in one request: `stopid=1262,1261,1264`. The answer is the
 * header line once, then for each id the feed knows a "stop,<id>" line
 * followed by that stop's rows (none when nothing is due). Sections may come
 * in any order; an id the feed does not know gets no section at all
 * (observed 14 December 2026). With 15 ids every stop comes back; with 16
 * or more the feed answers with the header line alone, HTTP 200 and no
 * error, so a request is never built for more than 15
 * (`MAX_STOPS_PER_REQUEST`) and an answer about several stops without any
 * section is a failure, not "no departures".
 */

import { publicLineName } from '../lib/lines'

export const SIRI_ENDPOINT = 'https://transport.tallinn.ee/siri-stop-departures.php'
export const MAX_RESPONSE_BYTES = 256 * 1024
const HEADER_PREFIX = 'Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds'
/**
 * The feed's own seconds-until value is the primary source: it is computed
 * on the provider's clock and does not depend on which service day the
 * seconds-since-midnight fields count from (which goes wrong on the night
 * the clocks change). It is used whenever it is present and within this
 * range; otherwise expected − feed time is the fallback.
 */
const SECONDS_UNTIL_MIN = -3600
const SECONDS_UNTIL_MAX = 2 * 86_400

export interface SiriDeparture {
  mode: string
  line: string
  destination: string
  /** Seconds since the service-day boundary; may exceed 86 400. */
  expectedSeconds: number
  scheduledSeconds: number
  /** Seconds until expected arrival as of `feedTimeSeconds`: the feed's own value, or derived when it is missing. */
  secondsUntil: number
  /** True when the provider gave a usable predicted (expected) time. */
  hasPrediction: boolean
  /** Opaque provider status; never shown to users. */
  status: string
}

export interface SiriResponse {
  /** The live id the response is for (echoed by the feed's "stop" line). */
  liveId: string
  feedTimeSeconds: number
  version: string
  departures: SiriDeparture[]
  /** Rows that were skipped, for development diagnostics. */
  skippedRows: number
}

export type SiriParseErrorCode =
  | 'empty'
  | 'html'
  | 'too-large'
  | 'bad-header'
  | 'bad-stop-line'
  | 'stop-mismatch'
  /** An answer about several stops that has a section for none of them. */
  | 'no-sections'

export class SiriParseError extends Error {
  readonly code: SiriParseErrorCode
  constructor(message: string, code: SiriParseErrorCode) {
    super(message)
    this.name = 'SiriParseError'
    this.code = code
  }
}

/**
 * The feed answered with an HTTP error status. `throttled` is true for 429
 * and 403, which mean "stop and wait" rather than "try again soon";
 * `retryAfter` is the raw Retry-After header when the browser lets the page
 * read it (cross-origin, only if the server lists it in
 * Access-Control-Expose-Headers), else null.
 */
export class SiriHttpError extends Error {
  readonly status: number
  readonly retryAfter: string | null
  readonly throttled: boolean
  constructor(status: number, retryAfter: string | null) {
    super(`Departures request failed: HTTP ${status}`)
    this.name = 'SiriHttpError'
    this.status = status
    this.retryAfter = retryAfter
    this.throttled = status === 429 || status === 403
  }
}

function toInt(s: string | undefined): number | null {
  if (s === undefined) return null
  const t = s.trim()
  if (!/^-?\d+$/.test(t)) return null
  return Number.parseInt(t, 10)
}

/** The most stop ids one request may ask for. With 16 or more the feed answers with its header line alone and no error. */
export const MAX_STOPS_PER_REQUEST = 15

/**
 * The address for one request about one or more stops, asked for by their
 * live ids (`Stop.liveId`). Ids are trimmed and repeated ids asked for once,
 * in the order given; the ids are joined with commas, which the feed reads
 * as one request for several stops. Throws a RangeError for no ids, a blank
 * id, or more than `MAX_STOPS_PER_REQUEST` distinct ids, because the feed
 * would answer such a request as if no stop had any departures.
 */
export function departuresRequestUrl(liveIds: readonly string[], endpoint: string = SIRI_ENDPOINT): string {
  const ids = distinctLiveIds(liveIds)
  if (ids.length === 0) throw new RangeError('A departures request needs at least one stop id')
  if (ids.length > MAX_STOPS_PER_REQUEST) {
    throw new RangeError(`A departures request can ask for at most ${MAX_STOPS_PER_REQUEST} stops, not ${ids.length}`)
  }
  return `${endpoint}?stopid=${ids.map(encodeURIComponent).join(',')}`
}

/** Trimmed ids in the order given, each once. A blank id throws: it would make the feed's answer unreadable. */
export function distinctLiveIds(liveIds: readonly string[]): string[] {
  const out: string[] = []
  for (const raw of liveIds) {
    const id = raw.trim()
    if (id === '') throw new RangeError('A stop id is blank')
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/**
 * An answer about several stops. Each requested stop that has a section in
 * the answer is in `stops`, keyed by live id, as the same shape a one-stop
 * answer has; a section with no rows is a stop with nothing due.
 */
export interface SiriMultiResponse {
  feedTimeSeconds: number
  version: string
  stops: ReadonlyMap<string, SiriResponse>
  /** Requested ids the answer has no section for, in the order asked. The feed leaves out ids it does not know. */
  missing: string[]
  /** Every "stop" line's id in the order of the answer, requested or not, repeats included. */
  sectionIds: string[]
}

/**
 * Reads an answer section by section. The header is checked once; each
 * "stop,<id>" line starts a section for that id. A section for an id that
 * was not asked for is ignored, and so is a repeated section after the
 * first. Malformed rows are skipped and counted. HTML, an empty or an
 * oversized body, a bad header, or rows before the first "stop" line fail
 * the whole answer.
 */
export function parseSiriSections(text: string, requestedLiveIds: readonly string[]): SiriMultiResponse {
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new SiriParseError(`Response too large (${text.length} chars)`, 'too-large')
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const trimmed = text.trim()
  if (trimmed === '') throw new SiriParseError('Empty response', 'empty')
  if (/^\s*<(!doctype|html|head|body)/i.test(trimmed)) {
    throw new SiriParseError('Received HTML instead of departures', 'html')
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')

  const header = lines[0] ?? ''
  if (!header.startsWith(HEADER_PREFIX)) {
    throw new SiriParseError('Unexpected header line', 'bad-header')
  }
  const headerFields = header.split(',')
  const feedTimeSeconds = toInt(headerFields[4])
  if (feedTimeSeconds === null || feedTimeSeconds < 0) {
    throw new SiriParseError('Header is missing the feed time', 'bad-header')
  }
  const version = (headerFields[5] ?? '').trim()

  const requested = distinctLiveIds(requestedLiveIds)
  const stops = new Map<string, SiriResponse>()
  const sectionIds: string[] = []
  /** The section rows are being read into; null while inside an ignored section. */
  let current: SiriResponse | null = null

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    const fields = line.split(',')
    if ((fields[0] ?? '').trim() === 'stop') {
      const id = (fields[1] ?? '').trim()
      sectionIds.push(id)
      if (requested.includes(id) && !stops.has(id)) {
        current = { liveId: id, feedTimeSeconds, version, departures: [], skippedRows: 0 }
        stops.set(id, current)
      } else {
        current = null
      }
      continue
    }
    if (sectionIds.length === 0) throw new SiriParseError('Missing stop line', 'bad-stop-line')
    if (current === null) continue
    const departure = parseRow(fields, feedTimeSeconds)
    if (departure) current.departures.push(departure)
    else current.skippedRows++
  }

  return {
    feedTimeSeconds,
    version,
    stops,
    missing: requested.filter((id) => !stops.has(id)),
    sectionIds,
  }
}

/** One departure row, or null when the row cannot be read. */
function parseRow(f: readonly string[], feedTimeSeconds: number): SiriDeparture | null {
  const mode = (f[0] ?? '').trim()
  const lineNo = publicLineName(f[1] ?? '')
  const expected = toInt(f[2])
  const scheduled = toInt(f[3])
  const destination = (f[4] ?? '').trim()
  const reportedUntil = toInt(f[5])
  const status = (f[6] ?? '').trim()

  if (!mode || !lineNo || !destination) return null
  const hasPrediction = expected !== null && expected >= 0
  const base = hasPrediction ? expected : scheduled
  if (base === null || base < 0) return null
  const secondsUntil =
    reportedUntil !== null && reportedUntil >= SECONDS_UNTIL_MIN && reportedUntil <= SECONDS_UNTIL_MAX
      ? reportedUntil
      : base - feedTimeSeconds

  return {
    mode,
    line: lineNo,
    destination,
    expectedSeconds: hasPrediction ? expected : base,
    scheduledSeconds: scheduled !== null && scheduled >= 0 ? scheduled : base,
    secondsUntil,
    hasPrediction,
    status,
  }
}

/**
 * Parses an answer about one stop; `expectedLiveId` is the id that was
 * requested and must match the echoed "stop" line. A header with nothing
 * after it is read as "no departures": it is also how the feed answers an
 * id it does not know (see the file comment). An answer whose only sections
 * are for other ids is a mismatch.
 */
export function parseSiriResponse(text: string, expectedLiveId: string): SiriResponse {
  const multi = parseSiriSections(text, [expectedLiveId])
  const own = multi.stops.get(expectedLiveId.trim())
  if (own) return own
  if (multi.sectionIds.length > 0) {
    throw new SiriParseError(`Response is for stop ${multi.sectionIds[0]}, expected ${expectedLiveId}`, 'stop-mismatch')
  }
  return {
    liveId: expectedLiveId,
    feedTimeSeconds: multi.feedTimeSeconds,
    version: multi.version,
    departures: [],
    skippedRows: 0,
  }
}

export interface FetchDeparturesOptions {
  signal?: AbortSignal
  timeoutMs?: number
  fetchImpl?: typeof fetch
  endpoint?: string
}

/**
 * Fetches and parses departures for one stop, asked for by its live id
 * (`Stop.liveId`, never `Stop.id`). Throws on network or parse failure, and
 * `SiriHttpError` on an HTTP error status.
 */
export async function fetchDepartures(
  liveId: string,
  { signal, timeoutMs = 10_000, fetchImpl = fetch, endpoint = SIRI_ENDPOINT }: FetchDeparturesOptions = {},
): Promise<SiriResponse> {
  const text = await fetchText(departuresRequestUrl([liveId], endpoint), signal, timeoutMs, fetchImpl)
  return parseSiriResponse(text, liveId)
}

/**
 * Fetches departures for several stops in one request (at most
 * `MAX_STOPS_PER_REQUEST`, else a RangeError before anything is sent).
 * An answer with no section for any requested stop is a failure
 * (`SiriParseError` "no-sections"), never "no departures": it is what the
 * feed sends when it refuses a request, as it does for too many ids. An
 * answer that leaves out some of the stops is returned with those ids in
 * `missing`; it says nothing about them, so they must not be shown as
 * having nothing due.
 */
export async function fetchDeparturesForStops(
  liveIds: readonly string[],
  { signal, timeoutMs = 10_000, fetchImpl = fetch, endpoint = SIRI_ENDPOINT }: FetchDeparturesOptions = {},
): Promise<SiriMultiResponse> {
  const url = departuresRequestUrl(liveIds, endpoint)
  const text = await fetchText(url, signal, timeoutMs, fetchImpl)
  const multi = parseSiriSections(text, liveIds)
  if (multi.stops.size === 0) {
    throw new SiriParseError(`No section for any of ${multi.missing.length} requested stops`, 'no-sections')
  }
  return multi
}

async function fetchText(url: string, signal: AbortSignal | undefined, timeoutMs: number, fetchImpl: typeof fetch): Promise<string> {
  const { signal: combined, done } = withTimeout(signal, timeoutMs)
  try {
    const res = await fetchImpl(url, {
      signal: combined,
      cache: 'no-store',
      headers: { Accept: 'text/plain' },
    })
    if (!res.ok) throw new SiriHttpError(res.status, res.headers.get('Retry-After'))
    return await res.text()
  } finally {
    done()
  }
}

/**
 * Combines the caller's signal with a timeout. `AbortSignal.any` only exists
 * from iOS 17.4, so older Safari gets one controller fed by both sources.
 */
export function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; done: () => void } {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs)
  const forward = () => ctrl.abort(signal?.reason)
  if (signal) {
    if (signal.aborted) forward()
    else signal.addEventListener('abort', forward, { once: true })
  }
  return {
    signal: ctrl.signal,
    done: () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forward)
    },
  }
}
