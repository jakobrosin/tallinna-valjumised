import { useCallback, useEffect, useRef, useState } from 'react'

/** Gap between clearing the live region and setting the new text; short enough to feel immediate, long enough for WebKit to notice the change. */
const RESET_MS = 150
/** An old announcement is removed after this so it is not re-read when the user explores the page later. */
const CLEAR_AFTER_MS = 10_000

/**
 * Text for the view's single polite status region. Clearing before setting
 * makes a repeated identical message speak again; pending timers are
 * cancelled on every call and on unmount so two announcements never race.
 */
export function useAnnouncer(): [message: string, announce: (text: string) => void] {
  const [message, setMessage] = useState('')
  const setTimer = useRef<number | undefined>(undefined)
  const clearTimer = useRef<number | undefined>(undefined)

  const announce = useCallback((text: string) => {
    window.clearTimeout(setTimer.current)
    window.clearTimeout(clearTimer.current)
    setMessage('')
    setTimer.current = window.setTimeout(() => {
      setMessage(text)
      clearTimer.current = window.setTimeout(() => setMessage(''), CLEAR_AFTER_MS)
    }, RESET_MS)
  }, [])

  useEffect(
    () => () => {
      window.clearTimeout(setTimer.current)
      window.clearTimeout(clearTimer.current)
    },
    [],
  )

  return [message, announce]
}
