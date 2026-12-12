/**
 * The single polite live region. Keep messages short and only for things
 * worth interrupting a screen-reader user for. The departure list itself is
 * never inside this element.
 *
 * `visuallyHidden` is for the stop page, where the region is the last
 * element of main and a sighted person reads the same text in
 * `StatusEcho` after the Refresh button instead.
 */
export function StatusMessage({ message, visuallyHidden = false }: { message: string; visuallyHidden?: boolean }) {
  return (
    <p className={visuallyHidden ? 'visually-hidden' : 'status-message'} role="status" aria-live="polite">
      {message}
    </p>
  )
}
