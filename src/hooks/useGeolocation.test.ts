import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GEO_WATCHDOG_MS, geoOptions, useGeolocation, type GeoResult } from './useGeolocation'

type Success = (pos: GeolocationPosition) => void
type Failure = (err: GeolocationPositionError) => void

/** A geolocation stand-in whose callbacks the test fires, or never fires. */
function fakeGeolocation() {
  const calls: { success: Success; failure: Failure; options?: PositionOptions }[] = []
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (success: Success, failure: Failure, options?: PositionOptions) =>
        calls.push({ success, failure, options }),
    },
  })
  return calls
}

const position = (accuracy = 20) =>
  ({
    coords: { latitude: 59.4339, longitude: 24.7442, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
    timestamp: Date.now(),
  }) as GeolocationPosition

describe('useGeolocation', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('ends a request that never answers as a timeout after the watchdog (plan item 2.3)', async () => {
    const calls = fakeGeolocation()
    const { result } = renderHook(() => useGeolocation())
    let outcome: GeoResult | undefined
    act(() => {
      void result.current.request().then((r) => (outcome = r))
    })
    expect(result.current.status).toBe('requesting')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GEO_WATCHDOG_MS - 1)
    })
    expect(outcome).toBeUndefined()
    expect(result.current.status).toBe('requesting')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(outcome).toEqual({ status: 'timeout' })
    expect(result.current.status).toBe('timeout')

    // A position that turns up after the timeout was announced is ignored.
    act(() => calls[0].success(position()))
    expect(result.current.status).toBe('timeout')
    expect(result.current.position).toBeNull()
  })

  it('an answer before the watchdog wins and the watchdog does nothing later', async () => {
    const calls = fakeGeolocation()
    const { result } = renderHook(() => useGeolocation())
    let outcome: GeoResult | undefined
    act(() => {
      void result.current.request().then((r) => (outcome = r))
    })
    await act(async () => {
      calls[0].success(position())
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(outcome?.status).toBe('ready')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GEO_WATCHDOG_MS * 2)
    })
    expect(result.current.status).toBe('ready')
  })

  it('asks for high accuracy; accepts a cached position only on the first press (decision D9)', async () => {
    const calls = fakeGeolocation()
    const { result } = renderHook(() => useGeolocation())
    await act(async () => {
      void result.current.request()
      calls[0].success(position())
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(calls[0].options).toEqual({ enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 })
    await act(async () => {
      void result.current.request(true)
      calls[1].success(position())
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(calls[1].options).toEqual({ enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 })
    expect(geoOptions(false).maximumAge).toBe(60_000)
    expect(geoOptions(true).maximumAge).toBe(0)
  })

  it('maps the browser error codes', async () => {
    const calls = fakeGeolocation()
    const { result } = renderHook(() => useGeolocation())
    const outcomes: GeoResult[] = []
    for (const code of [1, 2, 3]) {
      await act(async () => {
        void result.current.request().then((r) => outcomes.push(r))
        calls.at(-1)!.failure({ code, message: '', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError)
        await vi.advanceTimersByTimeAsync(0)
      })
    }
    expect(outcomes.map((o) => o.status)).toEqual(['denied', 'unavailable', 'timeout'])
  })
})
