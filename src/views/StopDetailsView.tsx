import { useEffect, useMemo, type RefObject } from 'react'
import { BackLink } from '../components/BackLink'
import { DepartureList } from '../components/DepartureList'
import { StatusEcho } from '../components/StatusEcho'
import { StatusMessage } from '../components/StatusMessage'
import { useAnnouncer } from '../hooks/useAnnouncer'
import { useDepartures } from '../hooks/useDepartures'
import { useLiveStatus } from '../hooks/useLiveStatus'
import { useNow } from '../hooks/useNow'
import { useOnline } from '../hooks/useOnline'
import { t } from '../i18n'
import { departureRows, emptyReason, type Snapshot } from '../lib/departures'
import { groupLinesByMode } from '../lib/lineGroups'
import type { Stop } from '../lib/stops'

interface Props {
  stop: Stop
  /** Another platform has the same name and directions, so the identity line adds the lines. */
  showLines?: boolean
  onBack: () => void
  headingRef: RefObject<HTMLHeadingElement | null>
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
  // A successful response proves the device is online, whatever the browser's flag says.
  const live = useDepartures(stop.liveId, confirmOnline)
  const [message, announce] = useAnnouncer()
  const { shownState, statusText, onRefresh } = useLiveStatus({
    live,
    online,
    onlineSince,
    offlineSettled,
    now,
    announce,
    departuresSentence: firstDepartureSentence,
  })
  const { snapshot, paused } = live

  useEffect(() => {
    document.title = t.stop.documentTitle(stop.name, stop.directions)
  }, [stop.name, stop.directions])

  const identity = useMemo(
    () =>
      t.stop.identity(stop.directions, stop.moreDirections, groupLinesByMode(stop.lines), stop.moreLines, showLines),
    [stop.directions, stop.moreDirections, stop.lines, stop.moreLines, showLines],
  )

  const rowsStale = shownState === 'stale'
  const rows = useMemo(() => (snapshot ? departureRows(snapshot, now, rowsStale) : []), [snapshot, now, rowsStale])
  const empty = snapshot ? emptyReason(snapshot, rows, rowsStale) : null

  // Identity and status are one text node so the paragraph is one element
  // for VoiceOver: "Suunas Kadriorg, Tondi. Reaalajas. Uuendatud just praegu."
  const statusLine = identity ? `${identity} ${statusText}` : statusText

  // The one spoken status region is the last element of main and visually
  // hidden, as the first screen's region is at the end of main. A sighted
  // person sees the same text directly after Refresh, in a copy hidden from
  // assistive technology that keeps its height (StatusEcho), so the result
  // of pressing shows where it was pressed, the list never jumps back up,
  // and the next element after Refresh in the reading order is always the
  // first departure.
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
