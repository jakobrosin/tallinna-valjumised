import { useEffect, useState } from 'react'

/** Current time, re-rendered every `intervalMs` while the page is visible. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let id: number | undefined
    const start = () => {
      stop()
      setNow(Date.now())
      id = window.setInterval(() => setNow(Date.now()), intervalMs)
    }
    const stop = () => {
      if (id !== undefined) window.clearInterval(id)
      id = undefined
    }
    const onVisibility = () => (document.visibilityState === 'visible' ? start() : stop())
    document.addEventListener('visibilitychange', onVisibility)
    if (document.visibilityState === 'visible') start()
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [intervalMs])
  return now
}
