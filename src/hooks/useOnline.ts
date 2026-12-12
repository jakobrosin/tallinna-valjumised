import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Going offline is announced only once it has lasted this long. A network
 * change (home Wi-Fi to mobile data) often reports a brief offline moment,
 * and announcing it would be followed by "restored" seconds later. What is
 * shown changes at once.
 */
export const OFFLINE_ANNOUNCE_AFTER_MS = 5000

export interface OnlineState {
  /** The app's view of the connection: the browser's flag, corrected by any successful request. */
  online: boolean
  /**
   * Client clock when the connection came back after an offline spell that
   * had settled (lasted OFFLINE_ANNOUNCE_AFTER_MS); 0 if there was none.
   * Data received before it is old news. A shorter blip does not move it:
   * data from just before a blip is still young, and moving it would bring
   * back the "lost" and "restored" pair the settling delay prevents.
   */
  onlineSince: number
  /** True once `online` has been false for OFFLINE_ANNOUNCE_AFTER_MS without a break. */
  offlineSettled: boolean
}

function initialState(): OnlineState {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine
  // Offline before the app started is not news: treat it as settled.
  return { online, onlineSince: 0, offlineSettled: !online }
}

/**
 * The connection as the app should judge it. The browser's online and
 * offline events alone are not trusted (plan item 2.1): iOS can report
 * offline late, or not report coming back. So the flag is read again each
 * time the page becomes visible, and `confirmOnline` lets a successful
 * request prove the device is online whatever the flag says.
 */
export function useOnline(): OnlineState & { confirmOnline: (atMs: number) => void } {
  const [state, setState] = useState<OnlineState>(initialState)
  const current = useRef(state)
  const settleTimer = useRef<number | undefined>(undefined)

  const apply = useCallback((next: OnlineState) => {
    current.current = next
    setState(next)
  }, [])

  const goOnline = useCallback(
    (atMs: number) => {
      window.clearTimeout(settleTimer.current)
      settleTimer.current = undefined
      const was = current.current
      if (was.online) return
      apply({ online: true, onlineSince: was.offlineSettled ? atMs : was.onlineSince, offlineSettled: false })
    },
    [apply],
  )

  const goOffline = useCallback(() => {
    if (!current.current.online) return
    apply({ ...current.current, online: false, offlineSettled: false })
    window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = undefined
      if (!current.current.online) apply({ ...current.current, offlineSettled: true })
    }, OFFLINE_ANNOUNCE_AFTER_MS)
  }, [apply])

  useEffect(() => {
    const on = () => goOnline(Date.now())
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (navigator.onLine) goOnline(Date.now())
      else goOffline()
    }
    window.addEventListener('online', on)
    window.addEventListener('offline', goOffline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', goOffline)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearTimeout(settleTimer.current)
    }
  }, [goOnline, goOffline])

  return { ...state, confirmOnline: goOnline }
}
