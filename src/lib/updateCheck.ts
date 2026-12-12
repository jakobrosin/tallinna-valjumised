/** The service worker is asked for an update at most this often (plan item 2.4). */
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000

/**
 * True when it is time to ask for a new version again: never asked yet, or
 * the last ask was at least `intervalMs` ago. A clock that went backwards
 * (the user changed the time) also counts as due, so a check is never
 * blocked for days.
 */
export function updateCheckDue(nowMs: number, lastCheckMs: number | null, intervalMs = UPDATE_CHECK_INTERVAL_MS): boolean {
  if (lastCheckMs === null) return true
  const since = nowMs - lastCheckMs
  return since < 0 || since >= intervalMs
}
