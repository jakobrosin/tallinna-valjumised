import { useCallback, useState } from 'react'
import type { LatLon } from '../lib/geo'

export type GeoFailure = 'denied' | 'unavailable' | 'timeout'
export type GeoStatus = 'idle' | 'requesting' | 'ready' | GeoFailure
export type GeoPosition = LatLon & { accuracyMetres: number }

export interface GeoState {
  status: GeoStatus
  /** The last good position. A failed update keeps it, so the earlier list stays on screen. */
  position: GeoPosition | null
}

export type GeoResult = { status: 'ready'; position: GeoPosition } | { status: GeoFailure }

/** How old a cached position may be on the first press. */
export const GEO_FIRST_MAX_AGE_MS = 60_000

/**
 * One request per button press (decision D9, 12 December 2026): high
 * accuracy, at most 15 s. The first press accepts a position up to a minute
 * old, so it answers quickly; "Uuenda asukohta" asks for a fresh one, since
 * the person pressed it because they moved or doubt the list.
 */
export function geoOptions(update: boolean): PositionOptions {
  return { enableHighAccuracy: true, timeout: 15_000, maximumAge: update ? 0 : GEO_FIRST_MAX_AGE_MS }
}

/**
 * The app's own limit (plan item 2.3). The browser's timeout does not count
 * while a permission prompt is open, and a prompt left unanswered, or
 * dismissed in Firefox, never calls either callback. After this long the
 * request ends as a timeout, so the button is released and search counts
 * are no longer held back. A position arriving later is ignored.
 */
export const GEO_WATCHDOG_MS = 30_000

/**
 * One-shot geolocation. The request is only ever made from `request()`, i.e.
 * after the user activates a button, never on load. Coordinates stay in
 * component state and are never persisted or sent anywhere. A failure keeps
 * the earlier position, if any.
 */
export function useGeolocation() {
  const [state, setState] = useState<GeoState>({ status: 'idle', position: null })

  /** `update` is true for "Uuenda asukohta": a cached position is not accepted then. */
  const request = useCallback((update = false): Promise<GeoResult> => {
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, status: 'unavailable' }))
      return Promise.resolve({ status: 'unavailable' })
    }
    setState((s) => ({ ...s, status: 'requesting' }))
    return new Promise((resolve) => {
      let settled = false
      const fail = (status: GeoFailure) => {
        if (settled) return
        settled = true
        window.clearTimeout(watchdog)
        setState((s) => ({ ...s, status }))
        resolve({ status })
      }
      const watchdog = window.setTimeout(() => fail('timeout'), GEO_WATCHDOG_MS)
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return
          settled = true
          window.clearTimeout(watchdog)
          const position = {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracyMetres: pos.coords.accuracy,
          }
          setState({ status: 'ready', position })
          resolve({ status: 'ready', position })
        },
        (err) => {
          fail(err.code === err.PERMISSION_DENIED ? 'denied' : err.code === err.TIMEOUT ? 'timeout' : 'unavailable')
        },
        geoOptions(update),
      )
    })
  }, [])

  return { ...state, request }
}
