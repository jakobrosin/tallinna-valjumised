import { useCallback, useEffect, useMemo, type MouseEvent, type RefObject } from 'react'
import { placePath, stopPath } from '../app/router'
import { BackLink } from '../components/BackLink'
import { DepartureList } from '../components/DepartureList'
import { RetryStopsButton } from '../components/RetryStopsButton'
import { StatusEcho } from '../components/StatusEcho'
import { StatusMessage } from '../components/StatusMessage'
import { stopLinkText } from '../components/stopLinkText'
import { useAnnouncer } from '../hooks/useAnnouncer'
import { usePlaceDepartures } from '../hooks/useDepartures'
import { useLiveStatus } from '../hooks/useLiveStatus'
import { useNow } from '../hooks/useNow'
import { useOnline } from '../hooks/useOnline'
import type { PressRecord } from '../hooks/usePressRecord'
import { t } from '../i18n'
import { placeAnnouncementKind, placeStopContent, type PlaceSnapshot } from '../lib/placeDepartures'
import { PLACES, placeStops, type Place, type PlaceStop } from '../lib/places'
import type { Stop } from '../lib/stops'

interface Props {
  place: Place
  /** The stop list; null while it loads or after it failed. */
  stops: Stop[] | null
  stopsError: boolean
  onRetryStops: () => Promise<boolean>
  retryPress: PressRecord
  onBack: () => void
  /** A stop heading was activated: open that stop's page as a new history entry. */
  onSelectStop: (stop: Stop) => void
  headingRef: RefObject<HTMLHeadingElement | null>
}

/**
 * A named place's page: the place's name as the heading, then a line that
 * says how many stops there are, where the distances are measured from and
 * that it is not the person's position, with the live status; "Uuenda";
 * then stop by stop, nearest first, a level-two heading that is the link to
 * that stop's page (the first screen's stop link text) followed by that
 * stop's departures. One request per refresh serves every stop.
 *
 * The heading is there at once, because the name comes from the place
 * record. The stop headings appear as soon as the stop list is loaded,
 * before any departures, so a visitor without a connection still learns
 * which stops are there and which lines board where.
 */
export function PlaceView({ place, stops, stopsError, onRetryStops, retryPress, onBack, onSelectStop, headingRef }: Props) {
  const words = t.places[place.slug]
  useEffect(() => {
    document.title = t.place.documentTitle(words.name)
  }, [words.name])

  const items = useMemo(() => (stops ? placeStops(place, stops) : null), [place, stops])

  let content
  if (items === null) {
    content = stopsError ? (
      <>
        <p className="update-status" data-state="unavailable">
          {t.nearby.stopsLoadFailed}
        </p>
        <RetryStopsButton onRetry={onRetryStops} retryPress={retryPress} />
      </>
    ) : (
      <p className="update-status" data-state="loading">
        {t.stop.loadingDepartures}
      </p>
    )
  } else if (items.length === 0) {
    content = <p className="empty-state">{t.place.noStops}</p>
  } else {
    // Keyed by the stops asked about, so a different set starts polling afresh.
    content = (
      <PlaceDepartures
        key={items.map((i) => i.stop.id).join(',')}
        elative={words.elative}
        items={items}
        onSelectStop={onSelectStop}
      />
    )
  }

  return (
    <>
      <BackLink onBack={onBack} />
      <h1 ref={headingRef} tabIndex={-1}>
        {words.name}
      </h1>
      {content}
    </>
  )
}

function PlaceDepartures({
  elative,
  items,
  onSelectStop,
}: {
  elative: string
  items: PlaceStop[]
  onSelectStop: (stop: Stop) => void
}) {
  // Nothing on this screen shows seconds, so a coarse tick is enough.
  const now = useNow(5000)
  const { online, onlineSince, offlineSettled, confirmOnline } = useOnline()
  const liveIds = useMemo(() => items.map((i) => i.stop.liveId), [items])
  // A successful response proves the device is online, whatever the browser's flag says.
  const live = usePlaceDepartures(liveIds, confirmOnline)
  const [message, announce] = useAnnouncer()
  const count = items.length
  const departuresSentence = useCallback(
    (snapshot: PlaceSnapshot | null, refreshed: boolean) => {
      if (placeAnnouncementKind(snapshot, liveIds, Date.now()) === 'none') {
        return refreshed ? t.stop.refreshedEmpty : t.stop.openedEmpty
      }
      return refreshed ? t.place.refreshed(count) : t.place.opened(count)
    },
    [liveIds, count],
  )
  const { shownState, statusText, onRefresh } = useLiveStatus({
    live,
    online,
    onlineSince,
    offlineSettled,
    now,
    announce,
    departuresSentence,
  })
  const stale = shownState === 'stale'

  // Identity and status are one text node so the paragraph is one element
  // for VoiceOver: "7 peatust, kaugused bussijaamast, mitte sinu
  // asukohast. Reaalajas. Uuendatud just praegu."
  const statusLine = `${t.place.identity(count, elative)} ${statusText}`

  // As on the stop page: the spoken status region is the last element of
  // main and visually hidden, and StatusEcho shows the same text after
  // "Uuenda" for sighted people. The departure lists are never live regions.
  return (
    <>
      <div className="update-bar">
        <p className="update-status" data-state={live.paused ? 'paused' : shownState}>
          {statusLine}
        </p>
        <button type="button" className="button-secondary" onClick={onRefresh}>
          {t.stop.refresh}
        </button>
      </div>
      <StatusEcho message={message} />

      {items.map(({ stop, distanceMetres }) => {
        const headingId = `place-stop-${stop.id}`
        const content = placeStopContent(live.snapshot, stop.liveId, now, stale)
        return (
          <div key={stop.id} className="place-stop">
            <h2 id={headingId} className="place-stop-heading">
              <a
                href={stopPath(stop.id)}
                data-stop-id={stop.id}
                data-list="place"
                onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
                  e.preventDefault()
                  onSelectStop(stop)
                }}
              >
                {stopLinkText(stop, distanceMetres).label}
              </a>
            </h2>
            {content.kind === 'rows' && <DepartureList rows={content.rows} labelledBy={headingId} />}
            {content.kind === 'empty' && (
              <p className="empty-state">{content.reason === 'allPassed' ? t.stop.allPassed : t.stop.noDepartures}</p>
            )}
            {content.kind === 'missing' && <p className="empty-state">{t.place.stopMissing}</p>}
          </div>
        )
      })}
      <StatusMessage message={message} visuallyHidden />
    </>
  )
}

/**
 * An address under /place/ that names no place: the heading says so and
 * offers the places as links, in a list named by the heading. Nothing is
 * announced and nothing is requested.
 */
export function UnknownPlaceView({
  onBack,
  onSelectPlace,
  headingRef,
}: {
  onBack: () => void
  onSelectPlace: (place: Place) => void
  headingRef: RefObject<HTMLHeadingElement | null>
}) {
  useEffect(() => {
    document.title = t.place.unknownTitle
  }, [])
  return (
    <>
      <BackLink onBack={onBack} />
      <h1 ref={headingRef} tabIndex={-1} id="unknown-place-heading">
        {t.place.unknownHeading}
      </h1>
      {/* role="list" because WebKit drops list semantics from lists without bullets. */}
      <ul className="stop-list" role="list" aria-labelledby="unknown-place-heading">
        {PLACES.map((p) => (
          <li key={p.slug}>
            <a
              className="stop-link"
              href={placePath(p.slug)}
              data-place={p.slug}
              onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
                e.preventDefault()
                onSelectPlace(p)
              }}
            >
              <span className="stop-name">{t.places[p.slug].name}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  )
}
