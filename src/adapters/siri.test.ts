// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { fetchDepartures, parseSiriResponse, SiriHttpError, SiriParseError, withTimeout } from './siri'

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
