import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { stopsSharingNameAndDirections } from '../lib/sameName'
import { loadStops, type Stop } from '../lib/stops'

export interface StopsState {
  stops: Stop[] | null
  error: boolean
}

const NONE: ReadonlySet<string> = new Set()

/**
 * Loads the stop list once. When it failed, `retry` loads it again (the
 * "Proovi uuesti" button): the Home Screen app has no reload.
 * While a retry runs the state stays failed, so the failure text and the
 * button that has focus stay on screen until the outcome is known; repeat
 * presses join the running attempt. Resolves true when the list arrived.
 *
 * `needsLines` is worked out once per loaded list: the stops whose name and
 * directions another stop shares, whose stop page adds its lines to tell
 * them apart.
 */
export function useStops(): StopsState & { needsLines: ReadonlySet<string>; retry: () => Promise<boolean> } {
  const [state, setState] = useState<StopsState>({ stops: null, error: false })
  const mounted = useRef(true)
  const running = useRef<Promise<boolean> | null>(null)

  const load = useCallback((): Promise<boolean> => {
    if (running.current) return running.current
    const attempt = loadStops().then(
      (stops) => {
        if (mounted.current) setState({ stops, error: false })
        return true
      },
      () => {
        if (mounted.current) setState({ stops: null, error: true })
        return false
      },
    )
    running.current = attempt.finally(() => {
      running.current = null
    })
    return running.current
  }, [])

  useEffect(() => {
    mounted.current = true
    void load()
    return () => {
      mounted.current = false
    }
  }, [load])

  const needsLines = useMemo(() => (state.stops ? stopsSharingNameAndDirections(state.stops) : NONE), [state.stops])

  return { ...state, needsLines, retry: load }
}
