import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { BackLink } from '../components/BackLink'
import { DepartureList } from '../components/DepartureList'
import { StatusEcho } from '../components/StatusEcho'
import { StatusMessage } from '../components/StatusMessage'
import { useAnnouncer } from '../hooks/useAnnouncer'
import { useDepartures } from '../hooks/useDepartures'
import { useNow } from '../hooks/useNow'
import { useOnline } from '../hooks/useOnline'
import { t } from '../i18n'
import { departureRows, emptyReason, type Snapshot } from '../lib/departures'
import { groupLinesByMode } from '../lib/lineGroups'
import type { Stop } from '../lib/stops'
import { formatClock } from '../lib/time'

type LiveState = 'loading' | 'live' | 'stale' | 'unavailable'

interface Props {
  stop: Stop
  /** Another platform has the same name and directions, so the identity line adds the lines (decision D8). */
  showLines?: boolean
  onBack: () => void
  headingRef: RefObject<HTMLHeadingElement | null>
}

function liveStateOf(hasData: boolean, stale: boolean, online: boolean, failed: boolean, initialLoading: boolean): LiveState {
  if (!hasData) return failed || !online ? 'unavailable' : initialLoading ? 'loading' : 'unavailable'
  return stale || !online ? 'stale' : 'live'
}

/** The open and Refresh sentences for what a snapshot shows now: the first departure, or that there are none. */
function firstDepartureSentence(snapshot: Snapshot | null, refreshed: boolean): string {
  const rows = snapshot ? departureRows(snapshot, Date.now(), false) : []
  if (rows.length === 0) return refreshed ? t.stop.refreshedEmpty : t.stop.openedEmpty
  return refreshed ? t.stop.refreshedFirst(rows[0]) : t.stop.openedFirst(rows[0])
}

export function StopDetailsView({ stop, showLines = false, onBack, headingRef }: Props) {
  // Nothing on this screen shows seconds, so a coarse tick is enough; the
  // DOM only changes when a minute boundary or the stale threshold passes.
  const now = useNow(5000)
  const { online, onlineSince, offlineSettled, confirmOnline } = useOnline()
  // A successful response proves the device is online, whatever the browser's flag says (plan item 2.1).
  const { snapshot, lastSuccessAt, failed, initialLoading, resuming, paused, staleAfterMs, attempt, refresh, latestSnapshot } =
    useDepartures(stop.liveId, confirmOnline)
  /** The newest connection state, for the Refresh outcome, which is known only after an await. */
  const onlineNow = useRef(online)
  useEffect(() => {
    onlineNow.current = online
  })
  const [message, announce] = useAnnouncer()
  const manualPending = useRef(false)
  const previousState = useRef<LiveState | null>(null)
  const previousAttempt = useRef(0)
  /**
   * Whether this page has announced its departures once, by the open
   * announcement or by a Refresh outcome. Until then the first data that
   * arrives, also after a failed or offline first load, gets the open
   * sentence (decision D2); afterwards a return to live is "taas saadaval".
   */
  const departuresAnnounced = useRef(false)

  useEffect(() => {
    document.title = t.stop.documentTitle(stop.name, stop.directions)
  }, [stop.name, stop.directions])

  const identity = useMemo(
    () =>
      t.stop.identity(stop.directions, stop.moreDirections, groupLinesByMode(stop.lines), stop.moreLines, showLines),
    [stop.directions, stop.moreDirections, stop.lines, stop.moreLines, showLines],
  )

  // Stale means only that three polling intervals passed since the last
  // good response: 45, 90 or 180 seconds, by the rate that response set
  // (src/lib/polling.ts). A
  // single failed attempt is reported in the status text but is not a state
  // change, so flaky mobile networks do not produce "lost" and "restored"
  // chatter.
  //
  // Two views of staleness (decision B5): what is shown follows the data's
  // real age and the connection at once, so after a long time in the
  // background the rows and status switch to the stale form instead of
  // counting down an old prediction, and going offline shows at once.
  // What is announced waits: nothing while resuming (the effect below
  // compares once resuming ends, against the state from before the lock),
  // and going offline only once it has lasted OFFLINE_ANNOUNCE_AFTER_MS.
  // Data that predates the connection coming back after such a spell is
  // stale too, however young: "live again" is only true once a request has
  // succeeded over the restored connection.
  const dataStale = lastSuccessAt !== null && (now - lastSuccessAt > staleAfterMs || lastSuccessAt < onlineSince)
  const shownState = liveStateOf(snapshot !== null, dataStale, online, failed, initialLoading)
  const announcedState = liveStateOf(snapshot !== null, dataStale, online || !offlineSettled, failed, initialLoading)

  // Announce only material changes caused by automatic refreshes (or by the
  // clock or network, e.g. data going stale), and once the first departures
  // (decision D2). A manual refresh announces its own outcome, so a
  // transition in the same render as a manual attempt is skipped; when that
  // outcome carried departures it also stands in for the open announcement.
  useEffect(() => {
    // While paused for idleness, wait too: the pause sentence already said
    // that updates stopped, so the data going stale is not announced, and
    // when polling resumes the comparison is with the state before the pause.
    if (paused) return
    // While resuming from the background, wait. The refs are left as they
    // were before the lock, so when resuming ends the comparison is made
    // against that state: unlocking after a loss was announced says
    // "taas saadaval" only once new data has arrived (plan item 2.2).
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
      announce(firstDepartureSentence(snapshot, false))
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

  const rowsStale = shownState === 'stale'
  const rows = useMemo(() => (snapshot ? departureRows(snapshot, now, rowsStale) : []), [snapshot, now, rowsStale])
  const empty = snapshot ? emptyReason(snapshot, rows, rowsStale) : null

  // The button is never disabled (that would drop keyboard focus) and its
  // label never changes; the outcome is announced once when it is known. A
  // press during an automatic poll waits for that poll instead of being lost.
  // It always tries the network, whatever the browser's offline flag says;
  // the offline sentence is used only when that attempt failed while the
  // flag said offline (plan item 2.1).
  const onRefresh = async () => {
    if (manualPending.current) return
    manualPending.current = true
    try {
      const result = await refresh()
      if (result === 'ok') {
        departuresAnnounced.current = true
        announce(firstDepartureSentence(latestSnapshot(), true))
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

  // Identity and status are one text node so the paragraph is one element
  // for VoiceOver: "Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu."
  const statusLine = identity ? `${identity} ${statusText}` : statusText

  // The one spoken status region is the last element of main and visually
  // hidden, as the first screen's region is at the end of main. A sighted
  // person sees the same text directly after Refresh, in a copy hidden from
  // assistive technology that keeps its height (StatusEcho), so the result
  // of pressing shows where it was pressed, the list never jumps back up,
  // and the next element after Refresh in the reading order is always the
  // first departure (12 December 2026, replacing decision D4's placement).
  return (
    <>
      <BackLink onBack={onBack} />
      <h1 ref={headingRef} tabIndex={-1}>
        {stop.name}
      </h1>

      <div className="update-bar">
        <p className="update-status" data-state={paused ? 'paused' : shownState}>
          {statusLine}
        </p>
        <button type="button" className="button-secondary" onClick={onRefresh}>
          {t.stop.refresh}
        </button>
      </div>
      <StatusEcho message={message} />

      {rows.length > 0 && <DepartureList rows={rows} />}
      {empty && <p className="empty-state">{empty === 'allPassed' ? t.stop.allPassed : t.stop.noDepartures}</p>}
      <StatusMessage message={message} visuallyHidden />
    </>
  )
}
