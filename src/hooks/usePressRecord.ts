import { useEffect, useMemo, useRef } from 'react'
import { hasNotMovedOn, withinPressWindow } from '../lib/focus'

export interface PressRecord {
  /** Remembers that `control` was pressed; call from its click handler. */
  record: (control: Element) => void
  /**
   * Starts the time window again without changing the pressed control. For
   * the moment a system prompt that the press opened has been answered: the
   * person was busy with the prompt, not reading elsewhere.
   */
  extend: () => void
  /** Forgets the press. */
  clear: () => void
  /**
   * True when a press is recorded, it is recent enough
   * (PRESS_FOCUS_WINDOW_MS, src/lib/focus.ts) and the person has not moved
   * on since: no focus event has landed on any other element, and focus is
   * on the pressed control or on the body.
   */
  stillHere: () => boolean
}

/**
 * Records a press so that a focus move that follows from it, once a result
 * arrives, does not depend on the browser having focused the pressed
 * control: WebKit does not focus a button on click or tap, Chromium does.
 * Any focus event on another element forgets the press, and so does time:
 * a screen reader's cursor can leave without any focus event, so a result
 * that arrives late must not pull the person back.
 */
export function usePressRecord(): PressRecord {
  const pressed = useRef<Element | null>(null)
  const startedAt = useRef<number | null>(null)

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      if (pressed.current !== null && e.target !== pressed.current) {
        pressed.current = null
        startedAt.current = null
      }
    }
    document.addEventListener('focusin', onFocusIn, true)
    return () => document.removeEventListener('focusin', onFocusIn, true)
  }, [])

  return useMemo(
    () => ({
      record: (control: Element) => {
        pressed.current = control
        startedAt.current = Date.now()
      },
      extend: () => {
        if (pressed.current !== null) startedAt.current = Date.now()
      },
      clear: () => {
        pressed.current = null
        startedAt.current = null
      },
      stillHere: () =>
        pressed.current !== null &&
        withinPressWindow(startedAt.current, Date.now()) &&
        hasNotMovedOn(document.activeElement, pressed.current, document.body),
    }),
    [],
  )
}
