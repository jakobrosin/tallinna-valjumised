import { useEffect, useRef } from 'react'
import { t } from '../i18n'
import { formatClock } from '../lib/time'
import type { LivePollingState, RunResult, TimedResponse } from './useDepartures'

export type LiveState = 'loading' | 'live' | 'stale' | 'unavailable'

export function liveStateOf(
  hasData: boolean,
  stale: boolean,
  online: boolean,
  failed: boolean,
  initialLoading: boolean,
): LiveState {
  if (!hasData) return failed || !online ? 'unavailable' : initialLoading ? 'loading' : 'unavailable'
  return stale || !online ? 'stale' : 'live'
}

export interface LiveStatusInput<R> {
  live: LivePollingState<R> & {
    refresh: () => Promise<RunResult>
    latestSnapshot: () => TimedResponse<R> | null
  }
  online: boolean
  onlineSince: number
  offlineSettled: boolean
  /** The view's coarse clock. */
  now: number
  announce: (text: string) => void
  /**
   * The sentence for the first data and for a successful Refresh, built from
   * what the snapshot shows now: on a stop page its first departure, on a
   * place page the count of its stops; either way "Lähiajal väljumisi ei
   * ole." when nothing is due. Read at the moment of announcing.
   */
  departuresSentence: (snapshot: TimedResponse<R> | null, refreshed: boolean) => string
}

export interface LiveStatus {
  /** What the page shows now; follows the data's age and the connection at once. */
  shownState: LiveState
  /** The status part of the line after the heading: "Reaalajas. Uuendatud just praegu." */
  statusText: string
  /** The Refresh button's handler: one request, one announced outcome, repeat presses ignored. */
  onRefresh: () => Promise<void>
}

/**
 * The status line, the announcements and the Refresh outcome of a live page,
 * shared by the stop page and the place page.
 *
 * Stale means only that three polling intervals passed since the last good
 * response (src/lib/polling.ts). A single failed attempt is reported in the
 * status text but is not a state change, so flaky mobile networks do not
 * produce "lost" and "restored" chatter.
 *
 * Two views of staleness: what is shown follows the data's real age and the
 * connection at once, so after a long time in the background the rows and
 * status switch to the stale form instead of counting down an old
 * prediction, and going offline shows at once. What is announced waits:
 * nothing while resuming (the comparison is made once resuming ends,
 * against the state from before the lock), and going offline only once it
 * has lasted OFFLINE_ANNOUNCE_AFTER_MS. Data that predates the connection
 * coming back after such a spell is stale too, however young: "live again"
 * is only true once a request has succeeded over the restored connection.
 */
export function useLiveStatus<R>({
  live,
  online,
  onlineSince,
  offlineSettled,
  now,
  announce,
  departuresSentence,
}: LiveStatusInput<R>): LiveStatus {
  const { snapshot, lastSuccessAt, failed, initialLoading, resuming, paused, staleAfterMs, attempt, refresh, latestSnapshot } =
    live
  /** The newest connection state and sentence builder, for the Refresh outcome, which is known only after an await. */
  const onlineNow = useRef(online)
  const sentence = useRef(departuresSentence)
  useEffect(() => {
    onlineNow.current = online
    sentence.current = departuresSentence
  })
  const manualPending = useRef(false)
  const previousState = useRef<LiveState | null>(null)
  const previousAttempt = useRef(0)
  /**
   * Whether this page has announced its departures once, by the open
   * announcement or by a Refresh outcome. Until then the first data that
   * arrives, also after a failed or offline first load, gets the open
   * sentence; afterwards a return to live is "taas saadaval".
   */
  const departuresAnnounced = useRef(false)

  const dataStale = lastSuccessAt !== null && (now - lastSuccessAt > staleAfterMs || lastSuccessAt < onlineSince)
  const shownState = liveStateOf(snapshot !== null, dataStale, online, failed, initialLoading)
  const announcedState = liveStateOf(snapshot !== null, dataStale, online || !offlineSettled, failed, initialLoading)

  // Announce only material changes caused by automatic refreshes (or by the
  // clock or network, e.g. data going stale), and once the first departures
  // arrive. A manual refresh announces its own outcome, so a transition in
  // the same render as a manual attempt is skipped; when that outcome
  // carried departures it also stands in for the open announcement.
  useEffect(() => {
    // While paused for idleness, wait too: the pause sentence already said
    // that updates stopped, so the data going stale is not announced, and
    // when polling resumes the comparison is with the state before the pause.
    if (paused) return
    // While resuming from the background, wait. The refs are left as they
    // were before the lock, so when resuming ends the comparison is made
    // against that state: unlocking after a loss was announced says
    // "taas saadaval" only once new data has arrived.
    if (resuming) return
    const prev = previousState.current
    previousState.current = announcedState
    const attemptChanged = attempt.seq !== previousAttempt.current
    previousAttempt.current = attempt.seq
    if (prev === null || prev === announcedState) return
    if (attemptChanged && attempt.manual) {
      if (announcedState === 'live') departuresAnnounced.current = true
      return
    }
    if (announcedState === 'live' && !departuresAnnounced.current) {
      departuresAnnounced.current = true
      announce(sentence.current(snapshot, false))
      return
    }
    if (prev === 'loading') {
      if (announcedState === 'unavailable') announce(t.stop.unavailable)
      return
    }
    if (prev === 'live' && (announcedState === 'stale' || announcedState === 'unavailable')) announce(t.stop.liveLost)
    else if (prev !== 'live' && announcedState === 'live') announce(t.stop.liveRestored)
  }, [announcedState, attempt, announce, resuming, paused, snapshot])

  // The idle pause is announced once, when it begins, with the sentence the
  // status line then shows. Resuming says nothing of its own.
  const wasPaused = useRef(false)
  useEffect(() => {
    if (paused && !wasPaused.current) announce(t.stop.paused)
    wasPaused.current = paused
  }, [paused, announce])

  // The button is never disabled (that would drop keyboard focus) and its
  // label never changes; the outcome is announced once when it is known. A
  // press during an automatic poll waits for that poll instead of being lost.
  // It always tries the network, whatever the browser's offline flag says;
  // the offline sentence is used only when that attempt failed while the
  // flag said offline.
  const onRefresh = async () => {
    if (manualPending.current) return
    manualPending.current = true
    try {
      const result = await refresh()
      if (result === 'ok') {
        departuresAnnounced.current = true
        announce(sentence.current(latestSnapshot(), true))
      } else if (result === 'failed') {
        if (!onlineNow.current) announce(t.stop.refreshOffline)
        else announce(latestSnapshot() ? t.stop.departuresUpdateFailed : t.stop.departuresUpdateFailedNoData)
      }
    } finally {
      manualPending.current = false
    }
  }

  const statusText = (() => {
    if (paused) return t.stop.statusPaused(lastSuccessAt === null ? null : formatClock(lastSuccessAt))
    const updatedAt = formatClock(lastSuccessAt ?? now)
    if (!online) return snapshot ? t.stop.statusOfflineStale(updatedAt) : t.stop.offline
    const secondsAgo = lastSuccessAt === null ? 0 : Math.max(0, Math.floor((now - lastSuccessAt) / 1000))
    switch (shownState) {
      case 'loading':
        return t.stop.loadingDepartures
      case 'unavailable':
        return t.stop.unavailable
      case 'stale':
        return t.stop.statusStale(updatedAt)
      case 'live':
        return failed ? t.stop.statusLiveAfterFailure(secondsAgo) : t.stop.statusLive(secondsAgo)
    }
  })()

  return { shownState, statusText, onRefresh }
}
