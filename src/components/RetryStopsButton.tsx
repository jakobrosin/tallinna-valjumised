import { useRef } from 'react'
import type { PressRecord } from '../hooks/usePressRecord'
import { useAnnouncer } from '../hooks/useAnnouncer'
import { t } from '../i18n'
import { StatusMessage } from './StatusMessage'

/**
 * "Proovi uuesti" after the stop list failed to load, with its own status
 * region for the one outcome it announces: the failure again. Never
 * disabled; repeat presses join the running attempt. A success replaces
 * this button with the page's content, and App moves focus to the level-one
 * heading if the person has not moved on since pressing (`retryPress`).
 */
export function RetryStopsButton({ onRetry, retryPress }: { onRetry: () => Promise<boolean>; retryPress: PressRecord }) {
  const [message, announce] = useAnnouncer()
  const pending = useRef(false)
  const retry = async (button: HTMLButtonElement) => {
    if (pending.current) return
    pending.current = true
    retryPress.record(button)
    try {
      if (!(await onRetry())) {
        retryPress.clear()
        announce(t.nearby.stopsLoadFailed)
      }
    } finally {
      pending.current = false
    }
  }
  return (
    <>
      <button type="button" className="button-secondary" onClick={(e) => void retry(e.currentTarget)}>
        {t.nearby.retryStops}
      </button>
      <StatusMessage message={message} />
    </>
  )
}
