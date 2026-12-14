// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  departuresRequestUrl,
  fetchDepartures,
  fetchDeparturesForStops,
  MAX_STOPS_PER_REQUEST,
  parseSiriResponse,
  parseSiriSections,
  SiriHttpError,
  SiriParseError,
  withTimeout,
} from './siri'

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

describe('parseSiriResponse', () => {
  it('parses a representative valid response', () => {
    const r = parseSiriResponse(fixture('valid.txt'), '1013')
    expect(r.liveId).toBe('1013')
    expect(r.feedTimeSeconds).toBe(78418)
    expect(r.version).toBe('version20201024')
    expect(r.departures).toHaveLength(5)
    expect(r.skippedRows).toBe(0)
    expect(r.departures[0]).toMatchObject({
      mode: 'bus',
      line: '57',
      destination: 'Kalev',
      expectedSeconds: 78459,
      scheduledSeconds: 78435,
      secondsUntil: 41,
      hasPrediction: true,
      status: 'Z',
    })
  })

  it('tolerates a BOM, CRLF, blank lines and trailing fields', () => {
    const r = parseSiriResponse(fixture('bom-crlf-blank.txt'), '1013')
    expect(r.departures).toHaveLength(2)
    expect(r.departures[0].destination).toBe('Landi')
    expect(r.departures[0].secondsUntil).toBe(-918)
    expect(r.departures[1].mode).toBe('tram')
  })

  it('skips malformed rows instead of failing', () => {
    const r = parseSiriResponse(fixture('malformed-rows.txt'), '1013')
    // The row with an unreadable expected time keeps its scheduled time.
    expect(r.departures.map((d) => [d.destination, d.hasPrediction])).toEqual([
      ['Kalev', true],
      ['Kopli', false],
      ['Kopli', true],
    ])
    expect(r.skippedRows).toBe(3)
  })

  it('keeps service-day values above 86 400 (midnight crossing)', () => {
    const r = parseSiriResponse(fixture('midnight.txt'), '1013')
    expect(r.feedTimeSeconds).toBe(86100)
    expect(r.departures[1].expectedSeconds).toBe(87900)
    expect(r.departures[1].secondsUntil).toBe(1800)
  })

  it('returns no departures for a stop line with no rows after it', () => {
    const r = parseSiriResponse(fixture('no-departures.txt'), '1013')
    expect(r.departures).toEqual([])
  })

  it('falls back to the scheduled time when no prediction exists', () => {
    const r = parseSiriResponse(fixture('schedule-only.txt'), '1013')
    expect(r.departures).toHaveLength(2)
    expect(r.departures[0]).toMatchObject({ hasPrediction: false, expectedSeconds: 78700, secondsUntil: 282 })
    expect(r.departures[1]).toMatchObject({ hasPrediction: false, expectedSeconds: 79000, secondsUntil: 582 })
  })

  it('trusts the reported seconds-until value even when it disagrees with expected − feed time', () => {
    const text =
      'Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,1000,version20201024\nstop,7\nbus,1,1300,1300,X,5,Z\n'
    const r = parseSiriResponse(text, '7')
    expect(r.departures[0].secondsUntil).toBe(5)
  })

  it('derives seconds-until only when it is missing or absurd', () => {
    const head = 'Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,1000,version20201024\nstop,7\n'
    expect(parseSiriResponse(head + 'bus,1,1300,1300,X,,Z\n', '7').departures[0].secondsUntil).toBe(300)
    expect(parseSiriResponse(head + 'bus,1,1300,1300,X,abc,Z\n', '7').departures[0].secondsUntil).toBe(300)
    expect(parseSiriResponse(head + 'bus,1,1300,1300,X,999999,Z\n', '7').departures[0].secondsUntil).toBe(300)
    expect(parseSiriResponse(head + 'bus,1,1300,1300,X,-7200,Z\n', '7').departures[0].secondsUntil).toBe(300)
  })

  // header-only.txt is a real answer from 29 October 2026 to stopid=138215,
  // Lennujaam's GTFS stop_id, which the feed does not know (Lennujaam's live
  // id is 708). It is what any unknown id gets. The parser still reads a
  // header alone as zero departures, because nothing in the body says why.
  it('treats a header-only response (real feed, asked with an id it does not know) as zero departures', () => {
    const r = parseSiriResponse(fixture('header-only.txt'), '138215')
    expect(r.liveId).toBe('138215')
    expect(r.feedTimeSeconds).toBe(52530)
    expect(r.departures).toEqual([])
    expect(r.skippedRows).toBe(0)
  })

  it('parses Lennujaam asked by its live id 708 (real response, 12 December 2026 at 6.03)', () => {
    const r = parseSiriResponse(fixture('lennujaam-708.txt'), '708')
    expect(r.liveId).toBe('708')
    expect(r.feedTimeSeconds).toBe(21825)
    expect(r.skippedRows).toBe(0)
    expect(r.departures.map((d) => [d.mode, d.line, d.destination, d.secondsUntil])).toEqual([
      ['tram', 'T2', 'Kopli', 205],
      ['tram', 'T4', 'Tondi', 685],
      ['tram', 'T2', 'Kopli', 1645],
      ['tram', 'T4', 'Tondi', 2125],
      ['tram', 'T2', 'Kopli', 3025],
      ['tram', 'T4', 'Tondi', 3505],
    ])
    // The response names the live id, so checking it against the GTFS stop_id fails.
    expect(() => parseSiriResponse(fixture('lennujaam-708.txt'), '138215')).toThrow(/expected 138215/)
  })

  it('still rejects a body that has rows but no stop line', () => {
    const text =
      'Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,1000,version20201024\nbus,1,1300,1300,X,300,Z\n'
    expect(() => parseSiriResponse(text, '7')).toThrow(/stop line/)
  })

  it('keeps the city names of tram lines, T included, as the stop list does (real Hobujaama response)', () => {
    const r = parseSiriResponse(fixture('trams.txt'), '3605')
    expect(r.departures).toHaveLength(22)
    expect(r.departures.map((d) => d.line).slice(0, 4)).toEqual(['T4', 'T1', 'T3', 'T6'])
    expect(r.departures.every((d) => d.mode === 'tram')).toBe(true)
    // The name does not depend on the mode: any line keeps the name the feed sends.
    const bus = parseSiriResponse(
      'Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,1000,version20201024\nstop,7\nbus,T9,1300,1300,X,300,Z\n',
      '7',
    )
    expect(bus.departures[0].line).toBe('T9')
  })

  it('rejects HTML', () => {
    expect(() => parseSiriResponse(fixture('html.txt'), '1013')).toThrow(SiriParseError)
    try {
      parseSiriResponse(fixture('html.txt'), '1013')
    } catch (e) {
      expect((e as SiriParseError).code).toBe('html')
    }
  })

  it('rejects empty, oversized and badly headed responses', () => {
    expect(() => parseSiriResponse('', '1013')).toThrow(/Empty/)
    expect(() => parseSiriResponse('   \n\n', '1013')).toThrow(/Empty/)
    expect(() => parseSiriResponse('x'.repeat(300_000), '1013')).toThrow(/too large/)
    expect(() => parseSiriResponse('foo,bar\nstop,1013\n', '1013')).toThrow(/header/)
    expect(() =>
      parseSiriResponse('Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,abc,v\nstop,1013\n', '1013'),
    ).toThrow(/feed time/)
  })

  it('rejects a response for a different stop', () => {
    expect(() => parseSiriResponse(fixture('valid.txt'), '9999')).toThrow(/expected 9999/)
  })

  it('handles unexpectedly encoded bytes without crashing', () => {
    const latin1 = Buffer.from(
      'Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,78418,version20201024\nstop,1013\nbus,1,78500,78500,V\xe4ike-\xd5ismäe,82,Z\n',
      'latin1',
    ).toString('utf8')
    const r = parseSiriResponse(latin1, '1013')
    expect(r.departures).toHaveLength(1)
    expect(typeof r.departures[0].destination).toBe('string')
  })
})

describe('fetchDepartures', () => {
  it('requests the id it is given and parses the body', async () => {
    const fetchImpl = vi.fn(async () => new Response(fixture('valid.txt'), { status: 200 }))
    const r = await fetchDepartures('1013', { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(r.departures).toHaveLength(5)
    const url = (fetchImpl.mock.calls[0] as unknown as [string])[0]
    expect(url).toBe('https://transport.tallinn.ee/siri-stop-departures.php?stopid=1013')
  })

  it('requests Lennujaam by its live id', async () => {
    const fetchImpl = vi.fn(async () => new Response(fixture('lennujaam-708.txt'), { status: 200 }))
    const r = await fetchDepartures('708', { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(r.departures).toHaveLength(6)
    const url = (fetchImpl.mock.calls[0] as unknown as [string])[0]
    expect(url).toBe('https://transport.tallinn.ee/siri-stop-departures.php?stopid=708')
  })

  it('throws on HTTP errors', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 503 }))
    await expect(fetchDepartures('1013', { fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(/503/)
  })

  it('exposes the status and Retry-After of an HTTP error through SiriHttpError', async () => {
    const respond = (status: number, headers?: Record<string, string>) =>
      vi.fn(async () => new Response('nope', { status, headers })) as unknown as typeof fetch
    const caught = async (fetchImpl: typeof fetch) => {
      try {
        await fetchDepartures('1013', { fetchImpl })
      } catch (err) {
        return err
      }
      throw new Error('expected a rejection')
    }
    const tooMany = await caught(respond(429, { 'Retry-After': '90' }))
    expect(tooMany).toBeInstanceOf(SiriHttpError)
    expect(tooMany).toMatchObject({ status: 429, retryAfter: '90', throttled: true })
    expect(await caught(respond(403))).toMatchObject({ status: 403, retryAfter: null, throttled: true })
    expect(await caught(respond(503, { 'Retry-After': '30' }))).toMatchObject({ status: 503, retryAfter: '30', throttled: false })
  })

  it('works without AbortSignal.any (iOS before 17.4)', async () => {
    const original = AbortSignal.any
    // @ts-expect-error simulating an older WebKit
    AbortSignal.any = undefined
    try {
      const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
        expect(init?.signal).toBeInstanceOf(AbortSignal)
        return new Response(fixture('valid.txt'), { status: 200 })
      })
      const r = await fetchDepartures('1013', { fetchImpl: fetchImpl as unknown as typeof fetch })
      expect(r.departures).toHaveLength(5)
    } finally {
      AbortSignal.any = original
    }
  })

  it('times out through the combined signal and clears the timer afterwards', async () => {
    vi.useFakeTimers()
    try {
      const { signal, done } = withTimeout(undefined, 1000)
      expect(signal.aborted).toBe(false)
      vi.advanceTimersByTime(1000)
      expect(signal.aborted).toBe(true)
      expect((signal.reason as DOMException).name).toBe('TimeoutError')
      const second = withTimeout(undefined, 1000)
      second.done()
      vi.advanceTimersByTime(2000)
      expect(second.signal.aborted).toBe(false)
      done()
    } finally {
      vi.useRealTimers()
    }
  })

  it('aborts when the caller aborts', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const ctrl = new AbortController()
    const p = fetchDepartures('1013', { fetchImpl: fetchImpl as unknown as typeof fetch, signal: ctrl.signal })
    ctrl.abort()
    await expect(p).rejects.toThrow(/Aborted/)
  })
})

/** The eight stops around the bus station, in the order the real answer of multi-bussijaam-8.txt lists them. */
const BUSSIJAAM_8 = ['1262', '1261', '1264', '11607', '11610', '11609', '5797', '1343']
/** The fifteen stops of multi-15.txt (a real answer, 14 December 2026), in answer order. */
const FIFTEEN = ['1313', '6579', '6575', '1314', '1308', '1319', '6369', '1316', '1317', '1318', '1306', '5501', '3103', '5888', '40']

describe('departuresRequestUrl', () => {
  it('asks for one stop exactly as before', () => {
    expect(departuresRequestUrl(['1013'])).toBe('https://transport.tallinn.ee/siri-stop-departures.php?stopid=1013')
  })

  it('joins several live ids with commas, in the order given, each once and trimmed', () => {
    expect(departuresRequestUrl(['1262', ' 1261 ', '1262', '708'], 'https://example.test/feed')).toBe(
      'https://example.test/feed?stopid=1262,1261,708',
    )
  })

  it('accepts 15 stops, the most the feed answers in one request', () => {
    expect(MAX_STOPS_PER_REQUEST).toBe(15)
    expect(departuresRequestUrl(FIFTEEN)).toBe(`https://transport.tallinn.ee/siri-stop-departures.php?stopid=${FIFTEEN.join(',')}`)
  })

  it('refuses 16 or more distinct stops, which the feed would answer with its header alone', () => {
    const sixteen = [...FIFTEEN, '41']
    expect(() => departuresRequestUrl(sixteen)).toThrow(RangeError)
    expect(() => departuresRequestUrl(sixteen)).toThrow(/at most 15 stops, not 16/)
    // Repeats are asked once, so 15 distinct ids among 20 entries are fine.
    expect(() => departuresRequestUrl([...FIFTEEN, ...FIFTEEN.slice(0, 5)])).not.toThrow()
  })

  it('refuses no ids and a blank id', () => {
    expect(() => departuresRequestUrl([])).toThrow(RangeError)
    expect(() => departuresRequestUrl(['1013', ' '])).toThrow(/blank/)
  })

  it('encodes each id but keeps the commas between them', () => {
    expect(departuresRequestUrl(['1 2', '3&4'], 'https://example.test/f')).toBe('https://example.test/f?stopid=1%202,3%264')
  })
})

describe('parseSiriSections', () => {
  it('reads a real answer about the eight stops around the bus station', () => {
    const r = parseSiriSections(fixture('multi-bussijaam-8.txt'), BUSSIJAAM_8)
    expect(r.feedTimeSeconds).toBe(20801)
    expect(r.version).toBe('version20201024')
    expect([...r.stops.keys()]).toEqual(BUSSIJAAM_8)
    expect(r.missing).toEqual([])
    expect(r.sectionIds).toEqual(BUSSIJAAM_8)
    expect(BUSSIJAAM_8.map((id) => r.stops.get(id)?.departures.length)).toEqual([4, 3, 6, 7, 6, 6, 2, 5])
    const tram = r.stops.get('1264')
    expect(tram?.liveId).toBe('1264')
    expect(tram?.feedTimeSeconds).toBe(20801)
    expect(tram?.departures[0]).toMatchObject({ mode: 'tram', line: 'T2', destination: 'Kopli', secondsUntil: 285, hasPrediction: true })
    expect([...r.stops.values()].every((stop) => stop.skippedRows === 0)).toBe(true)
  })

  it('reads a real answer about fifteen stops', () => {
    const r = parseSiriSections(fixture('multi-15.txt'), FIFTEEN)
    expect(r.stops.size).toBe(15)
    expect(r.missing).toEqual([])
    const rows = [...r.stops.values()].reduce((n, stop) => n + stop.departures.length, 0)
    expect(rows).toBe(164 - 1 - 15)
  })

  it('matches sections to stops by id whatever order they were asked in', () => {
    const asked = [...BUSSIJAAM_8].reverse()
    const r = parseSiriSections(fixture('multi-bussijaam-8.txt'), asked)
    expect(r.missing).toEqual([])
    expect(r.stops.get('1343')?.departures[0].destination).toBe('Sütiste')
    expect(r.stops.get('1262')?.departures[0].destination).toBe('Seli')
  })

  it('lists a requested stop the answer has no section for as missing, not as a stop with nothing due', () => {
    const r = parseSiriSections(fixture('multi-bussijaam-8.txt'), [...BUSSIJAAM_8, '138215'])
    expect(r.stops.has('138215')).toBe(false)
    expect(r.missing).toEqual(['138215'])
  })

  it('ignores sections for stops that were not asked for', () => {
    const r = parseSiriSections(fixture('multi-bussijaam-8.txt'), ['1264', '5797'])
    expect([...r.stops.keys()]).toEqual(['1264', '5797'])
    expect(r.stops.get('5797')?.departures).toHaveLength(2)
    expect(r.sectionIds).toHaveLength(8)
  })

  it('reads a section with no rows as a stop with nothing due, ignores a repeated and an unknown section, and skips a malformed row', () => {
    const r = parseSiriSections(fixture('multi-edge-cases.txt'), ['100', '200', '300'])
    expect(r.missing).toEqual([])
    expect(r.stops.get('100')?.departures).toEqual([])
    // The second "stop,200" section is ignored; the first keeps its two good rows.
    expect(r.stops.get('200')?.departures.map((d) => d.secondsUntil)).toEqual([300, 900])
    expect(r.stops.get('200')?.skippedRows).toBe(1)
    expect(r.stops.get('300')?.departures.map((d) => [d.mode, d.line, d.destination])).toEqual([['tram', 'T4', 'Tondi']])
    expect(r.sectionIds).toEqual(['200', '999', '100', '300', '200'])
  })

  it('reads the real answer to 16 ids, the header line alone, as every stop missing', () => {
    const asked = [...FIFTEEN, '41']
    const r = parseSiriSections(fixture('multi-16-header-only.txt'), asked)
    expect(r.feedTimeSeconds).toBe(23587)
    expect(r.stops.size).toBe(0)
    expect(r.missing).toEqual(asked)
  })

  it('fails the whole answer for HTML, an empty or oversized body, a bad header or rows before the first stop line', () => {
    expect(() => parseSiriSections(fixture('html.txt'), BUSSIJAAM_8)).toThrow(SiriParseError)
    expect(() => parseSiriSections('', BUSSIJAAM_8)).toThrow(/Empty/)
    expect(() => parseSiriSections('x'.repeat(300_000), BUSSIJAAM_8)).toThrow(/too large/)
    expect(() => parseSiriSections('foo\nstop,1262\n', BUSSIJAAM_8)).toThrow(/header/)
    expect(() =>
      parseSiriSections('Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,1,v\nbus,1,2,2,X,1,Z\n', ['1']),
    ).toThrow(/stop line/)
  })
})

describe('fetchDeparturesForStops', () => {
  const respond = (body: string) => vi.fn(async () => new Response(body, { status: 200 }))

  it('sends one request with all live ids and returns every section', async () => {
    const fetchImpl = respond(fixture('multi-bussijaam-8.txt'))
    const r = await fetchDeparturesForStops(BUSSIJAAM_8, { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const url = (fetchImpl.mock.calls[0] as unknown as [string])[0]
    expect(url).toBe(`https://transport.tallinn.ee/siri-stop-departures.php?stopid=${BUSSIJAAM_8.join(',')}`)
    expect(r.stops.size).toBe(8)
  })

  it('returns a partial answer with the left-out stops in missing', async () => {
    const fetchImpl = respond(fixture('multi-bussijaam-8.txt'))
    const r = await fetchDeparturesForStops([...BUSSIJAAM_8, '138215'], { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(r.stops.size).toBe(8)
    expect(r.missing).toEqual(['138215'])
  })

  it('fails when the answer has a section for none of the stops, as the header alone', async () => {
    const fetchImpl = respond(fixture('multi-16-header-only.txt'))
    await expect(fetchDeparturesForStops(FIFTEEN, { fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toMatchObject({
      name: 'SiriParseError',
      code: 'no-sections',
    })
  })

  it('fails when the answer has sections only for stops that were not asked for', async () => {
    const fetchImpl = respond(fixture('multi-bussijaam-8.txt'))
    await expect(fetchDeparturesForStops(['708'], { fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(
      /No section/,
    )
  })

  it('refuses more than 15 stops before sending anything', async () => {
    const fetchImpl = respond(fixture('multi-15.txt'))
    await expect(
      fetchDeparturesForStops([...FIFTEEN, '41'], { fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow(RangeError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('reports an HTTP error with its status, as for one stop', async () => {
    const fetchImpl = vi.fn(async () => new Response('slow down', { status: 429, headers: { 'Retry-After': '60' } }))
    await expect(
      fetchDeparturesForStops(BUSSIJAAM_8, { fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toMatchObject({ status: 429, retryAfter: '60', throttled: true })
  })
})
