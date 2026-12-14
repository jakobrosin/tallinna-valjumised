/**
 * Typed adapter for Tallinn's legacy SIRI stop-departures endpoint.
 *
 *   https://transport.tallinn.ee/siri-stop-departures.php?stopid={live_id}
 *
 * The feed is keyed by the provider's own stop id, which GTFS carries in the
 * thoreb_id column of stops.txt (`Stop.liveId`), not by the GTFS stop_id. For
 * most stops the two are equal; for about 200 they differ (Lennujaam is
 * stop_id 138215, live id 708). Asked with an id it does not know, the feed
 * answers with the header line alone, which looks the same as a known stop
 * with nothing due, so a wrong id shows as an empty stop rather than an error.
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
 * malformed id (observed 29 October and 12 December 2026), and for a known
 * stop with nothing due (Balti jaam 1, live id 9115, asked alone on 14
 * December 2026 at 7:23). The parser reads it as zero departures; it also
 * reads a "stop" line with no rows that way (fixture no-departures.txt). Trams are sent as
 * "T1"…"T6" with mode "tram", and the app keeps that name (src/lib/lines.ts).
 *
 * Several stops in one request: `stopid=1262,1261,1264`. The answer is the
 * header line once, then for each id the feed knows a "stop,<id>" line
 * followed by that stop's rows. Sections may come in any order. A stop with
 * nothing due gets no section at all, exactly like an id the feed does not
 * know (fixture multi-quiet-8.txt: eight Balti jaam ids asked, sections for
 * three; the five left out had nothing due), so a stop left out of the
 * answer is a stop with nothing due, and the header line alone means every
 * stop asked for is quiet. With 15 ids every stop comes back; with 16 or more
 * the feed answers with the header line alone too, HTTP 200 and no error.
 * That answer would read as "every stop quiet", which is why a request is
 * never built for more than 15 ids (`MAX_STOPS_PER_REQUEST`).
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
 * answer has. A requested stop without a section, like a section with no
 * rows, is a stop with nothing due: `stopResponse` gives it as an empty answer.
 */
export interface SiriMultiResponse {
  feedTimeSeconds: number
  version: string
  stops: ReadonlyMap<string, SiriResponse>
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
    sectionIds,
  }
}

/**
 * One requested stop's part of an answer about several stops, in the shape
 * of a one-stop answer. A stop the answer left out has nothing due, so it
 * comes back with no departures.
 */
export function stopResponse(multi: SiriMultiResponse, liveId: string): SiriResponse {
  return (
    multi.stops.get(liveId) ?? {
      liveId,
      feedTimeSeconds: multi.feedTimeSeconds,
      version: multi.version,
      departures: [],
      skippedRows: 0,
    }
  )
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
  if (!multi.stops.has(expectedLiveId.trim()) && multi.sectionIds.length > 0) {
    throw new SiriParseError(`Response is for stop ${multi.sectionIds[0]}, expected ${expectedLiveId}`, 'stop-mismatch')
  }
  return stopResponse(multi, expectedLiveId.trim())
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
 * A stop the answer leaves out has nothing due, and the header line alone
 * means none of them has. The feed sends the same header line alone when
 * asked for more than 15 ids; the RangeError guard is what keeps that
 * refusal from ever being read as "every stop quiet". HTML, a wrong header,
 * an oversized body and the other parse failures still throw.
 */
export async function fetchDeparturesForStops(
  liveIds: readonly string[],
  { signal, timeoutMs = 10_000, fetchImpl = fetch, endpoint = SIRI_ENDPOINT }: FetchDeparturesOptions = {},
): Promise<SiriMultiResponse> {
  const url = departuresRequestUrl(liveIds, endpoint)
  const text = await fetchText(url, signal, timeoutMs, fetchImpl)
  return parseSiriSections(text, liveIds)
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
