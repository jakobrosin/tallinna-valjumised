import { useLayoutEffect, useRef } from 'react'

/**
 * A visible copy of the status message for sighted users, directly after
 * the stop page's Refresh button, so pressing it has a visible result where
 * it was pressed. Hidden from assistive technology: the spoken copy is the
 * page's one status region at the end of main, so this element never stands
 * between Refresh and the first departure in the reading order.
 *
 * It reserves two lines from the first render (CSS) and never gets shorter
 * while mounted at the same width: when a longer message once made it
 * taller, that height is kept as its minimum, so the list below moves at
 * most once, downward, and never back up when the message clears. A change
 * of width starts the measurement again.
 */
export function StatusEcho({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const tallest = useRef(0)
  const width = useRef(0)

  // Measured before paint on every message change; the observer covers a
  // change of width or text size while a message is showing.
  useLayoutEffect(() => {
    const el = ref.current
    if (el) tallest.current = keepTallest(el, tallest.current)
  }, [message])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      // A new width (rotation, a resized window) reflows the whole page
      // anyway, so the kept height starts again there instead of leaving a
      // gap that was measured for a narrower line.
      const now = el.getBoundingClientRect().width
      if (width.current !== 0 && Math.abs(now - width.current) > 1) {
        el.style.removeProperty('--status-echo-floor')
        tallest.current = 0
      }
      width.current = now
      tallest.current = keepTallest(el, tallest.current)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <p ref={ref} className="status-echo" aria-hidden="true">
      {message}
    </p>
  )
}

/**
 * Sets the element's floor to its height when that is a new maximum, and
 * returns the maximum. Through a custom property read by the stylesheet
 * (CSSOM, so the content security policy needs no inline styles).
 */
function keepTallest(el: HTMLElement, tallest: number): number {
  const height = el.getBoundingClientRect().height
  if (height <= tallest) return tallest
  el.style.setProperty('--status-echo-floor', `${height}px`)
  return height
}
