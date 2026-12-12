import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as siri from '../adapters/siri'
import {
  FAST_INTERVAL_MS as POLL_INTERVAL_MS,
  IDLE_PAUSE_COARSE_POINTER_MS,
  IDLE_PAUSE_FINE_POINTER_MS as IDLE_PAUSE_MS,
} from '../lib/polling'
import { RESUME_RETRY_MS, useDepartures } from './useDepartures'

const body = (feed: number) =>
  `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024\nstop,1013\nbus,21,${feed + 300},${feed + 300},Landi,300,Z\n`

/** The spread of each wait is 10 percent either way; 0.5 makes it none, so the times below are exact. */
const NO_SPREAD = { random: () => 0.5 }

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useDepartures', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    setVisibility('visible')
    fetchSpy = vi.spyOn(siri, 'fetchDepartures')
    fetchSpy.mockImplementation(async (stopId: string) => siri.parseSiriResponse(body(50_000), stopId))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('polls once on mount and then every 15 s while visible when the next departure is near', async () => {
    const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(5)
    unmount()
  })

  it('never polls while hidden and refreshes exactly once on becoming visible', async () => {
    const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await act(async () => {
      setVisibility('hidden')
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 4)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await act(async () => {
      setVisibility('visible')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('does not overlap requests and lets a manual press wait for the running poll', async () => {
    let resolveFirst: (() => void) | undefined
    fetchSpy.mockImplementationOnce(
      (stopId: string) =>
        new Promise((resolve) => {
          resolveFirst = () => resolve(siri.parseSiriResponse(body(50_000), stopId))
        }),
    )
    const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2)
    })
    // The first request is still hanging, and the next one is only scheduled once it has an answer.
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    let manual: Promise<string> | undefined
    act(() => {
      manual = result.current.refresh()
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveFirst?.()
      await vi.advanceTimersByTimeAsync(0)
    })
    await expect(manual).resolves.toBe('ok')
    expect(result.current.snapshot).not.toBeNull()
    unmount()
  })

  it('is "resuming" after becoming visible until the refresh lands, with one retry on failure', async () => {
    const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.resuming).toBe(false)
    fetchSpy.mockRejectedValueOnce(new Error('first request after unlock fails'))
    await act(async () => {
      setVisibility('hidden')
      await vi.advanceTimersByTimeAsync(120_000)
      setVisibility('visible')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.resuming).toBe(true)
    expect(result.current.failed).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RESUME_RETRY_MS)
    })
    expect(result.current.resuming).toBe(false)
    expect(result.current.failed).toBe(false)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    unmount()
  })

  it('stays "resuming" when a poll was already pending at the moment of return, until that poll lands', async () => {
    const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    let resolvePending: (() => void) | undefined
    fetchSpy.mockImplementationOnce(
      (stopId: string) =>
        new Promise((resolve) => {
          resolvePending = () => resolve(siri.parseSiriResponse(body(50_000), stopId))
        }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS) // the poll that will hang
      setVisibility('hidden')
      await vi.advanceTimersByTimeAsync(120_000)
      setVisibility('visible')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(result.current.resuming).toBe(true)
    await act(async () => {
      resolvePending?.()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.resuming).toBe(false)
    expect(result.current.failed).toBe(false)
    unmount()
  })

  it('the retry after a failed refresh on return waits for a request that started in the gap (plan item 2.2)', async () => {
    const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
      setVisibility('hidden')
      await vi.advanceTimersByTimeAsync(12_900) // to 13.9 s
    })
    fetchSpy.mockRejectedValueOnce(new Error('first request after unlock fails'))
    let resolvePoll: (() => void) | undefined
    fetchSpy.mockImplementationOnce(
      (stopId: string) =>
        new Promise((resolve) => {
          resolvePoll = () => resolve(siri.parseSiriResponse(body(50_000), stopId))
        }),
    )
    await act(async () => {
      setVisibility('visible') // the refresh fails at once; the retry is due at 15.4 s
      await vi.advanceTimersByTimeAsync(600)
      // In the gap the connection returns; the request that sends starts at 14.5 s and hangs.
      window.dispatchEvent(new Event('online'))
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    // The retry joined the hanging poll instead of being skipped, so the
    // return is not over until that poll has an answer.
    expect(result.current.resuming).toBe(true)
    await act(async () => {
      resolvePoll?.()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.resuming).toBe(false)
    expect(result.current.failed).toBe(false)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    unmount()
  })

  it('a retry still pending from an earlier return is cleared when the page returns again (plan item 2.2)', async () => {
    const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
      setVisibility('hidden')
      await vi.advanceTimersByTimeAsync(4000)
    })
    fetchSpy.mockRejectedValueOnce(new Error('fails'))
    await act(async () => {
      setVisibility('visible') // fails; retry due 1.5 s later
      await vi.advanceTimersByTimeAsync(500)
      setVisibility('hidden')
      await vi.advanceTimersByTimeAsync(200)
      setVisibility('visible') // succeeds
      await vi.advanceTimersByTimeAsync(3000)
    })
    // Mount, the failed return, the second return: no stray retry.
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    unmount()
  })

  it('reports each successful response to the caller with its receipt time', async () => {
    const onSuccess = vi.fn()
    const { result, unmount } = renderHook(() => useDepartures('1013', onSuccess, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenCalledWith(result.current.lastSuccessAt)
    fetchSpy.mockRejectedValueOnce(new Error('down'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('aborts the in-flight request on unmount (stop change)', async () => {
    let signal: AbortSignal | undefined
    fetchSpy.mockImplementationOnce(
      (_stopId: string, opts?: siri.FetchDeparturesOptions) =>
        new Promise((_resolve, reject) => {
          signal = opts?.signal
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(signal?.aborted).toBe(false)
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  describe('gentler polling (DESIGN.md section 8)', () => {
    /** A body whose only departure is `inSeconds` away; none at all for null. */
    const bodyIn = (inSeconds: number | null) => (stopId: string) => {
      const feed = 50_000
      const header = `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024`
      if (inSeconds === null) return siri.parseSiriResponse(`${header}\n`, stopId)
      return siri.parseSiriResponse(
        `${header}\nstop,${stopId}\nbus,21,${feed + inSeconds},${feed + inSeconds},Landi,${inSeconds},Z\n`,
        stopId,
      )
    }
    /** Seconds since mount at which each request was sent. */
    let sentAt: number[]
    let t0: number

    beforeEach(() => {
      t0 = Date.now()
      sentAt = []
      const original = fetchSpy.getMockImplementation()
      fetchSpy.mockImplementation(async (...args: Parameters<typeof siri.fetchDepartures>) => {
        sentAt.push((Date.now() - t0) / 1000)
        return original!(...args)
      })
    })

    /** Makes every request answer with `answer` from now on, still recording when it was sent. */
    function answer(answer: (stopId: string) => siri.SiriResponse | Promise<siri.SiriResponse>) {
      fetchSpy.mockImplementation(async (stopId: string) => {
        sentAt.push((Date.now() - t0) / 1000)
        return answer(stopId)
      })
    }
    const fail = (err: Error) => () => Promise.reject(err)

    async function advance(ms: number) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
    }

    it('changes the interval after each response: 15, 30 and 60 seconds by the next departure', async () => {
      answer(bodyIn(300)) // 5 minutes away: 15 s
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      expect(result.current.staleAfterMs).toBe(45_000)
      await advance(30_000)
      expect(sentAt).toEqual([0, 15, 30])
      answer(bodyIn(1200)) // 20 minutes away: the response at 45 s sets 30 s
      await advance(15_000)
      expect(result.current.staleAfterMs).toBe(90_000)
      await advance(60_000)
      expect(sentAt).toEqual([0, 15, 30, 45, 75, 105])
      answer(bodyIn(2400)) // 40 minutes away: 60 s
      await advance(30_000)
      expect(result.current.staleAfterMs).toBe(180_000)
      await advance(120_000)
      expect(sentAt).toEqual([0, 15, 30, 45, 75, 105, 135, 195, 255])
      answer(bodyIn(null)) // an empty stop: 60 s
      await advance(120_000)
      expect(sentAt.slice(-2)).toEqual([315, 375])
      expect(result.current.staleAfterMs).toBe(180_000)
      unmount()
    })

    it('spreads each wait by the injected random source, never by more than 10 percent', async () => {
      answer(bodyIn(300))
      const { unmount } = renderHook(() => useDepartures('1013', undefined, { random: () => 0 }))
      await advance(0)
      await advance(30_000)
      expect(sentAt).toEqual([0, 13.5, 27])
      unmount()
    })

    it('backs off 15, 30, 60, then 120 seconds after failures and resets on the first success', async () => {
      answer(fail(new Error('down')))
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      await advance(345_000)
      expect(sentAt).toEqual([0, 15, 45, 105, 225, 345])
      expect(result.current.failed).toBe(true)
      answer(bodyIn(300))
      await advance(120_000) // the next try, at 465 s, succeeds
      expect(sentAt.at(-1)).toBe(465)
      await advance(30_000)
      expect(sentAt.slice(-3)).toEqual([465, 480, 495])
      unmount()
    })

    it('waits as long as Retry-After says after HTTP 429', async () => {
      const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      answer(fail(new siri.SiriHttpError(429, '300')))
      await advance(15_000) // the poll at 15 s gets 429
      await advance(299_000)
      expect(sentAt).toEqual([0, 15])
      await advance(1000)
      expect(sentAt).toEqual([0, 15, 315])
      unmount()
    })

    it('waits 2 minutes after HTTP 429 or 403 without a usable Retry-After, and caps a long one at 10 minutes', async () => {
      const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      answer(fail(new siri.SiriHttpError(403, null)))
      await advance(15_000)
      await advance(120_000)
      expect(sentAt).toEqual([0, 15, 135])
      answer(fail(new siri.SiriHttpError(429, '86400')))
      await advance(120_000) // the 403 again at 255 s; now 429 with a day
      expect(sentAt).toEqual([0, 15, 135, 255])
      await advance(600_000)
      expect(sentAt).toEqual([0, 15, 135, 255, 855])
      unmount()
    })

    it('a 503 is an ordinary failure, whatever its Retry-After', async () => {
      const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      answer(fail(new siri.SiriHttpError(503, '600')))
      await advance(30_000)
      expect(sentAt).toEqual([0, 15, 30])
      unmount()
    })

    it('sends no quick retry and no refresh on return while a 429 wait runs', async () => {
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      setVisibility('hidden')
      await advance(60_000)
      answer(fail(new siri.SiriHttpError(429, null)))
      setVisibility('visible') // the refresh on return gets 429
      await advance(0)
      expect(sentAt).toEqual([0, 60])
      await advance(5000)
      expect(sentAt).toEqual([0, 60]) // no retry 1.5 s later
      expect(result.current.resuming).toBe(false)
      // Locked and unlocked again within the 2 minutes: nothing is sent.
      setVisibility('hidden')
      setVisibility('visible')
      await advance(0)
      expect(sentAt).toEqual([0, 60])
      expect(result.current.resuming).toBe(false)
      answer(bodyIn(300))
      await advance(115_000)
      expect(sentAt).toEqual([0, 60, 180])
      unmount()
    })

    it('a manual press sends one request during back-off and a 429 wait, and its outcome resets or continues the back-off', async () => {
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      answer(fail(new siri.SiriHttpError(429, '600')))
      await advance(15_000)
      expect(sentAt).toEqual([0, 15])
      // Pressed 20 s into the 10 minute wait: it is sent, gets 429 again; the wait restarts from the press.
      await advance(20_000)
      let outcome: Promise<string> | undefined
      act(() => {
        outcome = result.current.refresh()
      })
      await advance(0)
      await expect(outcome).resolves.toBe('failed')
      expect(sentAt).toEqual([0, 15, 35])
      // Pressed again, and this time it works: back to the 15 s rate at once.
      answer(bodyIn(300))
      act(() => {
        outcome = result.current.refresh()
      })
      await advance(0)
      await expect(outcome).resolves.toBe('ok')
      await advance(15_000)
      expect(sentAt).toEqual([0, 15, 35, 35, 50])
      // A failed press counts as a failure: the next automatic try is 15 s after it.
      answer(fail(new Error('down')))
      await advance(5000)
      act(() => {
        outcome = result.current.refresh()
      })
      await advance(0)
      await advance(15_000)
      expect(sentAt).toEqual([0, 15, 35, 35, 50, 55, 70])
      unmount()
    })

    it('pauses after 15 minutes without interaction and sends nothing more', async () => {
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      await advance(IDLE_PAUSE_MS - 1000)
      expect(result.current.paused).toBe(false)
      const before = sentAt.length
      expect(before).toBe(60) // at 0, 15, …, 885 s
      await advance(1000)
      expect(result.current.paused).toBe(true)
      await advance(30 * 60_000)
      expect(sentAt).toHaveLength(before)
      unmount()
    })

    it('any interaction moves the pause 15 minutes on', async () => {
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      await advance(10 * 60_000)
      act(() => {
        document.dispatchEvent(new Event('wheel'))
      })
      await advance(10 * 60_000)
      expect(result.current.paused).toBe(false)
      expect(sentAt.at(-1)).toBe(1200)
      await advance(5 * 60_000)
      expect(result.current.paused).toBe(true)
      expect(sentAt.at(-1)).toBe(1485)
      unmount()
    })

    for (const [name, event] of [
      ['a key', () => new KeyboardEvent('keydown', { key: 'Tab' })],
      ['a touch', () => new Event('touchstart')],
      ['a pointer', () => new Event('pointerdown')],
      ['a scroll', () => new Event('scroll')],
      ['focus moving to a control (a screen reader cursor)', () => new FocusEvent('focusin')],
      ['a click (a screen reader activation)', () => new MouseEvent('click')],
    ] as const) {
      it(`resumes on ${name}: fetches at once, "resuming" until it lands, then the usual rate`, async () => {
        const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
        await advance(0)
        await advance(IDLE_PAUSE_MS + 60_000)
        expect(result.current.paused).toBe(true)
        const count = sentAt.length
        let release: (() => void) | undefined
        fetchSpy.mockImplementationOnce(
          (stopId: string) =>
            new Promise((resolve) => {
              sentAt.push((Date.now() - t0) / 1000)
              release = () => resolve(bodyIn(300)(stopId))
            }),
        )
        // The resume waits until the event has been handled (a zero timer), see onInteraction.
        await act(async () => {
          document.dispatchEvent(event())
          await vi.advanceTimersByTimeAsync(0)
        })
        expect(result.current.paused).toBe(false)
        expect(result.current.resuming).toBe(true)
        expect(sentAt).toHaveLength(count + 1)
        await act(async () => {
          release?.()
          await vi.advanceTimersByTimeAsync(0)
        })
        expect(result.current.resuming).toBe(false)
        await advance(15_000)
        expect(sentAt).toHaveLength(count + 2)
        unmount()
      })
    }

    it('resumes on returning to the page', async () => {
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      await advance(IDLE_PAUSE_MS)
      expect(result.current.paused).toBe(true)
      const count = sentAt.length
      setVisibility('hidden')
      await advance(60_000)
      setVisibility('visible')
      await advance(0)
      expect(result.current.paused).toBe(false)
      expect(sentAt).toHaveLength(count + 1)
      await advance(15_000)
      expect(sentAt).toHaveLength(count + 2)
      unmount()
    })

    it('resumes on the Refresh button alone, with no pointer or key event on the document (VoiceOver)', async () => {
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      await advance(IDLE_PAUSE_MS)
      expect(result.current.paused).toBe(true)
      const count = sentAt.length
      let outcome: Promise<string> | undefined
      act(() => {
        outcome = result.current.refresh()
      })
      expect(result.current.paused).toBe(false)
      await advance(0)
      await expect(outcome).resolves.toBe('ok')
      expect(result.current.resuming).toBe(false)
      expect(result.current.attempt.manual).toBe(true)
      await advance(15_000)
      expect(sentAt).toHaveLength(count + 2)
      // And the next pause comes 15 minutes after the press.
      await advance(IDLE_PAUSE_MS - 15_000)
      expect(result.current.paused).toBe(true)
      unmount()
    })

    describe('idle limit by device (item 3, 12 December 2026)', () => {
      afterEach(() => {
        delete (window as { matchMedia?: unknown }).matchMedia
      })
      function pointer(kind: 'coarse' | 'fine') {
        Object.defineProperty(window, 'matchMedia', {
          configurable: true,
          writable: true,
          value: (query: string) => ({ matches: query === `(pointer: ${kind})` }),
        })
      }

      it('a coarse pointer (phone, tablet) polls on past 15 minutes and pauses at 60', async () => {
        pointer('coarse')
        const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
        await advance(0)
        await advance(IDLE_PAUSE_MS + 60_000)
        expect(result.current.paused).toBe(false)
        await advance(IDLE_PAUSE_COARSE_POINTER_MS - IDLE_PAUSE_MS - 61_000)
        expect(result.current.paused).toBe(false)
        const before = sentAt.length
        await advance(1000)
        expect(result.current.paused).toBe(true)
        await advance(10 * 60_000)
        expect(sentAt).toHaveLength(before)
        unmount()
      })

      it('a fine pointer (desktop) pauses at 15 minutes', async () => {
        pointer('fine')
        const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
        await advance(0)
        await advance(IDLE_PAUSE_MS - 1000)
        expect(result.current.paused).toBe(false)
        await advance(1000)
        expect(result.current.paused).toBe(true)
        unmount()
      })

      it('a click with nothing else (a screen reader activation) moves the pause on', async () => {
        const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
        await advance(0)
        await advance(10 * 60_000)
        act(() => {
          document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        })
        await advance(10 * 60_000)
        expect(result.current.paused).toBe(false)
        act(() => {
          document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        })
        await advance(10 * 60_000)
        expect(result.current.paused).toBe(false)
        unmount()
      })
    })

    it('Retry-After 2 repeated: 4 requests in 3 minutes (15, 30, 60 seconds apart), not 12', async () => {
      answer(fail(new siri.SiriHttpError(429, '2')))
      const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      await advance(180_000)
      expect(sentAt).toEqual([0, 15, 45, 105])
      await advance(120_000)
      expect(sentAt).toEqual([0, 15, 45, 105, 225])
      await advance(240_000)
      // And it stays at 2 minutes.
      expect(sentAt).toEqual([0, 15, 45, 105, 225, 345, 465])
      unmount()
    })

    it('50 hide-and-show cycles in one second send one request, not 50; the next return after 5 seconds sends again', async () => {
      const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      expect(sentAt).toEqual([0])
      await advance(1000)
      for (let i = 0; i < 50; i++) {
        setVisibility('hidden')
        setVisibility('visible')
        await advance(20)
      }
      expect(sentAt).toEqual([0, 1])
      await advance(4000)
      setVisibility('hidden')
      setVisibility('visible')
      await advance(0)
      // 6 s after the return that sent: allowed again.
      expect(sentAt).toEqual([0, 1, 6])
      // The automatic timer still runs after suppressed returns.
      await advance(15_000)
      expect(sentAt).toEqual([0, 1, 6, 21])
      unmount()
    })

    it('a return after two failures in a row sends one request and no quick retry', async () => {
      answer(fail(new Error('down')))
      const { result, unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      await advance(15_000) // second failure at 15 s
      expect(sentAt).toEqual([0, 15])
      setVisibility('hidden')
      await advance(5000)
      setVisibility('visible')
      await advance(0)
      expect(sentAt).toEqual([0, 15, 20])
      await advance(5000)
      expect(sentAt).toEqual([0, 15, 20]) // no retry at 21.5 s
      expect(result.current.resuming).toBe(false)
      // The back-off goes on: 60 s after the third failure.
      await advance(55_000)
      expect(sentAt).toEqual([0, 15, 20, 80])
      unmount()
    })

    it('a return after one failure still gets its quick retry (iOS drops the first request after unlock)', async () => {
      const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      answer(fail(new Error('down')))
      await advance(15_000) // one failure at 15 s
      setVisibility('hidden')
      await advance(5000)
      setVisibility('visible')
      await advance(0)
      await advance(RESUME_RETRY_MS)
      expect(sentAt).toEqual([0, 15, 20, 21.5])
      unmount()
    })

    it('interaction while not paused sends nothing extra', async () => {
      const { unmount } = renderHook(() => useDepartures('1013', undefined, NO_SPREAD))
      await advance(0)
      for (let i = 0; i < 50; i++) {
        act(() => {
          document.dispatchEvent(new Event('pointermove'))
        })
        await advance(600)
      }
      expect(sentAt).toEqual([0, 15, 30])
      unmount()
    })
  })
})

