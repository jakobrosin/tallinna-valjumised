import { useEffect, useId, useMemo, useRef, type FormEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { PlaceLinks } from '../components/PlaceLinks'
import { StatusMessage } from '../components/StatusMessage'
import { StopList, type StopListItem, type StopListName } from '../components/StopList'
import { useAnnouncer } from '../hooks/useAnnouncer'
import { usePressRecord } from '../hooks/usePressRecord'
import type { GeoFailure, GeoResult, GeoState } from '../hooks/useGeolocation'
import { t } from '../i18n'
import { isApproximate } from '../lib/distance'
import { nearbyStops } from '../lib/geo'
import { nearestLandmark } from '../lib/landmark'
import type { Place } from '../lib/places'
import { isOnScreenKeyboardOpen, locationSettingsPlace, whenLocationPromptAnswered } from '../lib/platform'
import { SEARCH_ANNOUNCE_DELAY_MS, SEARCH_LIMIT, announcesCountWhileTyping, searchStops } from '../lib/search'
import type { Stop } from '../lib/stops'

/** How long after a location announcement a search count waits, so the two never overlap. */
export const LOCATION_ANNOUNCEMENT_HOLD_MS = 3000

interface Props {
  stops: Stop[] | null
  stopsError: boolean
  /** Loads the stop list again after it failed ("Proovi uuesti"); resolves true when it arrived. */
  onRetryStops: () => Promise<boolean>
  geo: GeoState & { request: (update?: boolean) => Promise<GeoResult> }
  query: string
  onQueryChange: (q: string) => void
  /** Whether the search disclosure is open; owned by App.tsx beside the query. */
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
  /** Whether the places disclosure ("Olulised kohad") is open; owned by App.tsx beside the search state. */
  placesOpen: boolean
  onPlacesOpenChange: (open: boolean) => void
  onSelect: (stop: Stop, list: StopListName) => void
  /** A place link in the places disclosure was activated. */
  onSelectPlace: (place: Place) => void
  headingRef: RefObject<HTMLHeadingElement | null>
  /**
   * The last search sentence announced for the current query, owned by
   * App.tsx beside the query so it survives this view unmounting while a
   * stop is open: coming Back with text in the field does not repeat the
   * count. Cleared when the field is emptied.
   */
  lastSearchAnnouncement: SearchMemory
}

/** Remembers one sentence outside this view; see `lastSearchAnnouncement`. */
export interface SearchMemory {
  get: () => string | null
  set: (sentence: string | null) => void
}

function failureText(status: GeoFailure): string {
  if (status === 'denied') return t.nearby.locationDenied(locationSettingsPlace())
  if (status === 'timeout') return t.nearby.locationTimeout
  return t.nearby.locationUnavailable
}

function isFailure(status: GeoState['status']): status is GeoFailure {
  return status === 'denied' || status === 'unavailable' || status === 'timeout'
}

export function NearbyStopsView({
  stops,
  stopsError,
  onRetryStops,
  geo,
  query,
  onQueryChange,
  searchOpen,
  onSearchOpenChange,
  placesOpen,
  onPlacesOpenChange,
  onSelect,
  onSelectPlace,
  headingRef,
  lastSearchAnnouncement,
}: Props) {
  const searchId = useId()
  const searchRegionId = useId()
  const placesButtonId = useId()
  const placesRegionId = useId()
  const hintId = useId()
  const headingId = useId()
  const resultsHeadingId = useId()
  const errorId = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const locateRef = useRef<HTMLButtonElement>(null)
  const nearbyRef = useRef<HTMLElement>(null)
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null)
  const [message, announce] = useAnnouncer()
  const locating = useRef(false)
  /**
   * Set when the first successful location is under way: once
   * both the position and the stop list are here, focus moves to the
   * nearest stop link, but only if the person has not moved on since
   * pressing the button (`locatePress`).
   */
  const focusNearestPending = useRef(false)
  /**
   * The presses themselves, not where focus is: WebKit does not focus a
   * button on click or tap, so focus is often on the body after a press.
   */
  const locatePress = usePressRecord()
  const retryPress = usePressRecord()
  /** Set while "Proovi uuesti" is loading the stop list; the outcome is announced once. */
  const retryPending = useRef(false)
  /** Set when the location arrived before the stop list did; announced once the list is here. */
  const announceWhenStopsArrive = useRef(false)
  /**
   * A location outcome has priority over a search count:
   * the count waits while a location request is running and for a few
   * seconds after the outcome was announced, so neither cuts the other off.
   */
  const searchHoldUntil = useRef(0)
  const announceLocation = (text: string) => {
    searchHoldUntil.current = Date.now() + LOCATION_ANNOUNCEMENT_HOLD_MS
    announce(text)
  }

  useEffect(() => {
    document.title = t.nearby.documentTitle
  }, [])

  const approximate = isApproximate(geo.position?.accuracyMetres)

  const nearby: StopListItem[] = useMemo(() => {
    if (!stops || !geo.position) return []
    return nearbyStops(geo.position, stops).map((r) => ({ stop: r.item, distanceMetres: r.distanceMetres }))
  }, [stops, geo.position])

  // Same-named results are ordered by distance when a position is known.
  // Not worked out while the search is closed: nothing of it is shown or announced then.
  const search = useMemo(
    () =>
      stops && searchOpen ? searchStops(stops, query, SEARCH_LIMIT, geo.position) : { stops: [], truncated: false },
    [stops, searchOpen, query, geo.position],
  )
  // Where the app thinks the person is, with the nearest stop as the landmark
  // The same stop as the first nearby link; absent
  // before a position, while the stop list loads, and when nothing is near.
  // After a failed update it keeps describing the earlier position, like the list.
  const landmark = stopsError ? null : nearestLandmark(nearby, approximate)

  const results: StopListItem[] = useMemo(() => search.stops.map((stop) => ({ stop })), [search])
  const searching = query.trim() !== ''

  // Location outcomes are announced through the status region. After the
  // first successful location focus moves to the nearest stop link if it is
  // still on the button; the count is still announced. "Uuenda asukohta"
  // and every failure keep focus on the button. The error is also shown
  // after the button as its description. Moving focus to the search field
  // and making the error the field's description was rejected: VoiceOver
  // speaks a description only as a hint, which many expert users switch
  // off.
  //
  // The button is never disabled: a repeat press while a request is running
  // is ignored, and a position that arrives before the stop list is
  // announced as soon as the list is loaded. A failed update keeps the
  // earlier list and says so.
  const onLocate = async (button: HTMLButtonElement) => {
    if (locating.current) return
    locating.current = true
    const hadPosition = geo.position !== null
    // Set before the request, so the focus effect sees it whenever React renders the position.
    focusNearestPending.current = !hadPosition
    if (!hadPosition) {
      locatePress.record(button)
      // Answering the system's permission prompt takes time that is not reading elsewhere.
      whenLocationPromptAnswered(locatePress.extend)
    }
    try {
      // An update asks for a fresh position; the first press accepts one up to a minute old.
      const result = await geo.request(hadPosition)
      if (result.status !== 'ready') {
        focusNearestPending.current = false
        locatePress.clear()
      }
      if (result.status === 'ready') {
        const approx = isApproximate(result.position.accuracyMetres)
        if (stops) announceLocation(t.nearby.locationReady(nearbyStops(result.position, stops).length, approx))
        else if (stopsError) announceLocation(t.nearby.stopsLoadFailed)
        else announceWhenStopsArrive.current = true
      } else {
        announceLocation(hadPosition ? t.nearby.locationUpdateFailed : failureText(result.status))
      }
    } finally {
      locating.current = false
    }
  }

  useEffect(() => {
    if (!announceWhenStopsArrive.current) return
    if (stops && geo.position) {
      announceWhenStopsArrive.current = false
      announceLocation(
        t.nearby.locationReady(nearbyStops(geo.position, stops).length, isApproximate(geo.position.accuracyMetres)),
      )
    } else if (stopsError) {
      announceWhenStopsArrive.current = false
      announceLocation(t.nearby.stopsLoadFailed)
    }
  })

  // The first successful location moves focus to the nearest
  // stop link once the position and the stop list are both here, whichever
  // came last, but only when the person has not moved on (focus is on the
  // location button or on the body, and has landed nowhere else since the
  // press), the press was recent (a screen reader's cursor can wander off
  // without any focus event, so a late result is announced and focus stays
  // put), and there is a stop to go to.
  useEffect(() => {
    if (!focusNearestPending.current) return
    if (stopsError) {
      focusNearestPending.current = false
      locatePress.clear()
      return
    }
    if (!stops || !geo.position) return
    focusNearestPending.current = false
    const stillHere = locatePress.stillHere()
    locatePress.clear()
    if (!stillHere) return
    nearbyRef.current?.querySelector<HTMLAnchorElement>('a.stop-link')?.focus()
  })

  // "Proovi uuesti" after the stop list failed. Repeat presses while it runs
  // are ignored. A failure is announced again; on success the failure text
  // and the button go, so focus moves to the location button, the next
  // control in the same place, unless the person has moved on since the
  // press; and the outcome is announced: the nearby count when a location
  // is known, otherwise that the list was loaded.
  const onRetry = async (button: HTMLButtonElement) => {
    if (retryPending.current) return
    retryPending.current = true
    retryPress.record(button)
    const ok = await onRetryStops()
    if (!ok) {
      retryPending.current = false
      retryPress.clear()
      announce(t.nearby.stopsLoadFailed)
    }
  }
  useEffect(() => {
    if (!retryPending.current || !stops) return
    retryPending.current = false
    if (retryPress.stillHere()) locateRef.current?.focus()
    retryPress.clear()
    if (geo.position) {
      announceLocation(
        t.nearby.locationReady(nearbyStops(geo.position, stops).length, isApproximate(geo.position.accuracyMetres)),
      )
    } else if (!(searchOpen && searching && announcesCountWhileTyping(query))) {
      // With the search open and a query in the field the search count, which follows by itself, is the outcome.
      announce(t.nearby.stopsLoaded)
    }
  })

  /** The count sentence for the current query, or null while the stop list is still loading. */
  const searchSentence = useMemo((): string | null => {
    if (stopsError) return t.nearby.stopsLoadFailed
    if (!stops) return null
    return t.nearby.searchCount(search.truncated ? SEARCH_LIMIT : search.stops.length, search.truncated)
  }, [stops, stopsError, search])

  // After typing pauses, announce the count once, and only when it differs
  // from the last count announced for this query. Every keystroke restarts
  // the wait (query is a dependency for that reason). Focus never moves.
  // When the stop list is still loading, this runs again once it arrives.
  // Nothing is announced automatically while the trimmed query is shorter
  // than three characters, and nothing at all, with no timer
  // running, while the search is closed. Closing keeps the memory of the
  // last count, so reopening the same search does not repeat it.
  const typedEnough = announcesCountWhileTyping(query)
  useEffect(() => {
    if (!searching) {
      lastSearchAnnouncement.set(null)
      return
    }
    if (!searchOpen || !typedEnough) return
    let timer = 0
    const attempt = () => {
      if (searchSentence === null || searchSentence === lastSearchAnnouncement.get()) return
      // A location request in progress, or an outcome just announced, wins;
      // try again once it is out of the way.
      const holdFor = Math.max(locating.current ? SEARCH_ANNOUNCE_DELAY_MS : 0, searchHoldUntil.current - Date.now())
      if (holdFor > 0) {
        timer = window.setTimeout(attempt, holdFor)
        return
      }
      lastSearchAnnouncement.set(searchSentence)
      announce(searchSentence)
    }
    timer = window.setTimeout(attempt, SEARCH_ANNOUNCE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [searchOpen, searching, typedEnough, query, searchSentence, announce, lastSearchAnnouncement])

  // The search disclosure. Opening is the
  // person's own action, so focus moves into the field, synchronously inside
  // the click: the region is rendered first with flushSync, so on an iPhone
  // the keyboard can open from the same gesture. Closing keeps focus on the
  // button (WebKit does not focus a button on tap, and the field that may
  // have had focus is gone) and announces nothing; the query is kept.
  const searchToggleRef = useRef<HTMLButtonElement>(null)
  const closeSearch = (button: HTMLButtonElement | null) => {
    onSearchOpenChange(false)
    button?.focus()
  }
  const onSearchToggle = (e: MouseEvent<HTMLButtonElement>) => {
    const button = e.currentTarget
    if (searchOpen) {
      closeSearch(button)
      return
    }
    flushSync(() => onSearchOpenChange(true))
    searchRef.current?.focus()
  }

  // Escape closes the open disclosure from anywhere inside it, the field, a
  // result link or the expanded button itself,
  // exactly as pressing the button does: focus on the button, the text kept,
  // nothing announced. preventDefault keeps the browser from clearing the
  // search field, which Chromium does on Escape. While it is closed, during
  // an input method's composition, or with a modifier key, Escape is left
  // alone, and the key never travels further than this element.
  const onDisclosureKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || !searchOpen || e.nativeEvent.isComposing) return
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    e.stopPropagation()
    closeSearch(searchToggleRef.current)
  }

  // The places disclosure. Unlike the search, opening it leaves focus on the
  // button: the list follows it in reading order, and its first link is the
  // next swipe or Tab. Both opening and closing focus the button explicitly,
  // because WebKit does not focus a button on click or tap. Nothing is
  // announced: the button's expanded state says it.
  const placesToggleRef = useRef<HTMLButtonElement>(null)
  const onPlacesToggle = (e: MouseEvent<HTMLButtonElement>) => {
    const button = e.currentTarget
    onPlacesOpenChange(!placesOpen)
    button.focus()
  }
  // Escape inside the open places disclosure (a place link or the expanded
  // button) closes it with focus on the button, under the same conditions as
  // the search's Escape.
  const onPlacesKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || !placesOpen || e.nativeEvent.isComposing) return
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    e.stopPropagation()
    onPlacesOpenChange(false)
    placesToggleRef.current?.focus()
  }

  // Enter or the iPhone Search key: never a page load, at any query length.
  // When an on-screen keyboard is open the field is blurred so it closes,
  // and focus moves to the results heading, which is the count;
  // the count is then not announced as well, since the heading says
  // it. A hardware keyboard, on a phone or a desktop, keeps focus here and
  // the count is spoken again even if unchanged.
  const onSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!searching || searchSentence === null) return
    lastSearchAnnouncement.set(searchSentence)
    if (isOnScreenKeyboardOpen()) {
      searchRef.current?.blur()
      if (resultsHeadingRef.current) {
        resultsHeadingRef.current.focus()
        return
      }
    }
    announce(searchSentence)
  }

  const locationError = isFailure(geo.status)
    ? geo.position
      ? t.nearby.locationUpdateFailed
      : failureText(geo.status)
    : null

  return (
    <>
      <h1 id={headingId} ref={headingRef} tabIndex={-1}>
        {t.nearby.title}
      </h1>

      <section className="location-section">
        {/* Plain text, not a live region: the count announcement and the focus move already say it. */}
        {landmark && <p className="landmark">{t.nearby.nearestStop(landmark.name, landmark.distance)}</p>}
        <button
          ref={locateRef}
          type="button"
          className="button-primary"
          onClick={(e) => void onLocate(e.currentTarget)}
          aria-describedby={locationError ? errorId : undefined}
        >
          {geo.status === 'requesting'
            ? t.nearby.requesting
            : geo.position
              ? t.nearby.updateLocation
              : t.nearby.showNearby}
        </button>
        {locationError && (
          <p id={errorId} className="inline-error">
            {locationError}
          </p>
        )}
        {stopsError && (
          <>
            <p className="inline-error">{t.nearby.stopsLoadFailed}</p>
            <button type="button" className="button-secondary" onClick={(e) => void onRetry(e.currentTarget)}>
              {t.nearby.retryStops}
            </button>
          </>
        )}
      </section>

      <div className="search-disclosure" onKeyDown={onDisclosureKeyDown}>
        <button
          ref={searchToggleRef}
          type="button"
          className="button-secondary disclosure-button"
          aria-expanded={searchOpen}
          aria-controls={searchRegionId}
          onClick={onSearchToggle}
        >
          {t.nearby.searchToggle}
        </button>
        {/* Always in the page, so aria-controls names an element; hidden and empty while closed. */}
        <div id={searchRegionId} className="search-region" hidden={!searchOpen}>
          {searchOpen && (
            <form role="search" className="search-section" onSubmit={onSearchSubmit}>
              <label htmlFor={searchId}>{t.nearby.searchLabel}</label>
              <input
                ref={searchRef}
                id={searchId}
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                aria-describedby={query === '' ? hintId : undefined}
              />
              {/* The hint goes while the field has text: it is no longer needed and no longer the description. */}
              {query === '' && (
                <p id={hintId} className="hint">
                  {t.nearby.searchHint}
                </p>
              )}
              {searching && stops && (
                <>
                  {/* The heading is the count and names the list; the Search key with an on-screen keyboard focuses it. */}
                  <h2 id={resultsHeadingId} ref={resultsHeadingRef} tabIndex={-1}>
                    {t.nearby.searchHeading(search.truncated ? SEARCH_LIMIT : results.length, search.truncated)}
                  </h2>
                  {search.truncated && <p className="hint">{t.nearby.searchTruncated(SEARCH_LIMIT)}</p>}
                  {results.length > 0 && (
                    <StopList items={results} onSelect={onSelect} labelledBy={resultsHeadingId} list="search" />
                  )}
                </>
              )}
            </form>
          )}
        </div>
      </div>

      <div className="places-disclosure" onKeyDown={onPlacesKeyDown}>
        <button
          ref={placesToggleRef}
          id={placesButtonId}
          type="button"
          className="button-secondary disclosure-button"
          aria-expanded={placesOpen}
          aria-controls={placesRegionId}
          onClick={onPlacesToggle}
        >
          {t.nearby.placesToggle}
        </button>
        {/* Always in the page, so aria-controls names an element; hidden and empty while closed. The button names the list. */}
        <div id={placesRegionId} className="places-region" hidden={!placesOpen}>
          {placesOpen && <PlaceLinks labelledBy={placesButtonId} onSelect={onSelectPlace} />}
        </div>
      </div>

      {geo.position && !stopsError && (
        <section ref={nearbyRef} className="nearby-section">
          {/*
            No heading of its own: the page heading is "Lähimad peatused" and
            names the list. An approximate position shows as "umbes" in every link.
          */}
          {!stops ? (
            <p className="empty-state">{t.nearby.loadingStops}</p>
          ) : nearby.length > 0 ? (
            <StopList
              items={nearby}
              onSelect={onSelect}
              labelledBy={headingId}
              list="nearby"
              approximate={approximate}
            />
          ) : (
            <p className="empty-state">{t.nearby.noNearbyStops}</p>
          )}
        </section>
      )}


      <StatusMessage message={message} />
    </>
  )
}
