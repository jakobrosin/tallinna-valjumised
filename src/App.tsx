import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { currentHistoryState, homePath, manualPath, placePath, stopPath, useRoute } from './app/router'
import { AppFooter } from './components/AppFooter'
import { BackLink } from './components/BackLink'
import { RetryStopsButton } from './components/RetryStopsButton'
import type { StopListName } from './components/StopList'
import { useGeolocation } from './hooks/useGeolocation'
import { usePressRecord, type PressRecord } from './hooks/usePressRecord'
import { useStops } from './hooks/useStops'
import { t } from './i18n'
import { placeBySlug, type Place } from './lib/places'
import type { Stop } from './lib/stops'
import { ManualView } from './views/ManualView'
import { NearbyStopsView, type SearchMemory } from './views/NearbyStopsView'
import { PlaceView, UnknownPlaceView } from './views/PlaceView'
import { StopDetailsView } from './views/StopDetailsView'

export default function App() {
  const { route, navigated, navigationSeq, navigate } = useRoute()
  const { stops, error: stopsError, needsLines, retry: retryStops } = useStops()
  const geo = useGeolocation()
  const [query, setQuery] = useState('')
  /**
   * Whether the search disclosure is open. Kept here beside the query so it
   * survives a visit to a stop: it is open whenever the person opened it and
   * has not closed it, so coming Back to a search result finds it open.
   */
  const [searchOpen, setSearchOpen] = useState(false)
  /**
   * Whether the places disclosure ("Olulised kohad") is open, kept for the
   * visit like the search's, so coming Back from a place finds the list open
   * with focus on that place's link.
   */
  const [placesOpen, setPlacesOpen] = useState(false)
  /** The last search count announced for `query`; kept here so returning home does not repeat it. */
  const lastSearchSentence = useRef<string | null>(null)
  const lastSearchAnnouncement = useMemo<SearchMemory>(
    () => ({
      get: () => lastSearchSentence.current,
      set: (sentence) => {
        lastSearchSentence.current = sentence
      },
    }),
    [],
  )
  const headingRef = useRef<HTMLHeadingElement>(null)
  /**
   * The link on the first screen that was activated last, a stop in the
   * nearby list or the search results, or a place in the places
   * disclosure; focus returns to it when Back comes home.
   */
  const lastActivatedHome = useRef<{ kind: 'stop'; id: string; list: StopListName } | { kind: 'place'; slug: string } | null>(
    null,
  )
  /** The stop heading link on a place page that opened a stop page, for focus on return to the place page. */
  const lastActivatedPlaceStop = useRef<string | null>(null)
  /**
   * Whether focus was inside main. Removing a focused element fires no blur,
   * so after the loading placeholder is replaced this still says where focus
   * was. Tracked with focus events bubbling from main's children; main
   * itself is not focusable.
   */
  const focusInMain = useRef(false)
  /**
   * The press on the stop placeholder's "Proovi uuesti". WebKit does not
   * focus a button on click or tap, so focus events alone would not show
   * that the person was in main; the press itself is the record.
   */
  const retryPress = usePressRecord()
  /**
   * Set when the footer link "Kasutusjuhend" opened the manual; the next
   * navigation away from the manual (Back) returns focus to that link, the
   * way returning from a stop returns it to the stop link.
   */
  const returnToManualLink = useRef(false)
  /** The navigation whose focus move has been made; focus moves once per navigation. */
  const focusedNavigation = useRef(0)
  /**
   * The route of the page that was shown before the current navigation.
   * A remembered link gets focus only when the person comes back from the
   * page that link opened: Back from a stop opened on a place page focuses
   * that stop's heading link, but Forward from the first screen to the same
   * place page lands on its h1, because the first screen is not the page
   * that link opened.
   */
  const shownRoute = useRef(route)

  const stopById = useMemo(() => new Map((stops ?? []).map((s) => [s.id, s])), [stops])

  // Focus management for client-side navigation: new h1; on returning from
  // the manual, the footer link that opened it; on returning home from a
  // stop, the stop link that was activated. Once per navigation: the stop
  // list arriving later must not pull focus back to the heading; the
  // placeholder case is handled by the effect below.
  useEffect(() => {
    if (!navigated || focusedNavigation.current === navigationSeq) return
    focusedNavigation.current = navigationSeq
    const left = shownRoute.current
    shownRoute.current = route
    // Arriving at the manual by the footer link, or by Forward after coming back from it:
    // leaving it again returns focus to the footer link.
    if (route.view === 'manual') returnToManualLink.current = true
    if (route.view !== 'manual' && returnToManualLink.current) {
      returnToManualLink.current = false
      const link = document.querySelector<HTMLAnchorElement>('a[data-manual-link]')
      if (link) {
        link.focus()
        // The manual's Back link was removed with focus on it, which fires no blur.
        focusInMain.current = false
        return
      }
    }
    // Back from a stop opened on a place page: focus on that stop's heading
    // link, or on the place's heading when the stop is no longer there.
    const placeStop = lastActivatedPlaceStop.current
    if (route.view === 'place' && placeStop && left.view === 'stop' && left.stopId === placeStop) {
      const link = document.querySelector<HTMLAnchorElement>(
        `a[data-stop-id="${CSS.escape(placeStop)}"][data-list="place"]`,
      )
      if (link) {
        link.focus()
        return
      }
    }
    // Back to the first screen from the stop or place a link there opened.
    const home = lastActivatedHome.current
    if (route.view === 'home' && home?.kind === 'place' && left.view === 'place' && left.slug === home.slug) {
      // The places disclosure is still open (its state lives here), so the link is there.
      const link = document.querySelector<HTMLAnchorElement>(`a[data-place="${CSS.escape(home.slug)}"]`)
      if (link) {
        link.focus()
        return
      }
    }
    if (route.view === 'home' && home?.kind === 'stop' && left.view === 'stop' && left.stopId === home.id) {
      // The same stop can be in both the nearby list and the search results;
      // prefer the copy that was activated, then any copy.
      const selector = `a[data-stop-id="${CSS.escape(home.id)}"]`
      const link =
        document.querySelector<HTMLAnchorElement>(`${selector}[data-list="${home.list}"]`) ??
        document.querySelector<HTMLAnchorElement>(selector)
      if (link) {
        link.focus()
        return
      }
    }
    headingRef.current?.focus()
  }, [navigationSeq, navigated, route])

  // A cold deep link shows a placeholder until the stop list arrives, then
  // the real page replaces it. If focus was on the placeholder's Back link
  // it would be dropped to the body; move it to the new heading instead.
  // The same after "Proovi uuesti" succeeds, when the person has not moved
  // on since pressing it (focus on the body, and no focus event elsewhere).
  useEffect(() => {
    if (!stops || (route.view !== 'stop' && route.view !== 'place')) return
    const pressedRetry = retryPress.stillHere()
    retryPress.clear()
    if (pressedRetry || (focusInMain.current && document.activeElement === document.body)) headingRef.current?.focus()
  }, [stops, route.view, retryPress])

  const onSelect = (stop: Stop, list: StopListName) => {
    lastActivatedHome.current = { kind: 'stop', id: stop.id, list }
    navigate(stopPath(stop.id), { state: { fromHome: true } })
  }
  // A place link in the first screen's places disclosure: marked like a stop
  // opened from home, so the place page's Back goes back to the first screen.
  const onSelectPlaceFromHome = (place: Place) => {
    lastActivatedHome.current = { kind: 'place', slug: place.slug }
    lastActivatedPlaceStop.current = null
    navigate(placePath(place.slug), { state: { fromHome: true } })
  }

  // A stop heading on a place page: the stop entry remembers the place, so
  // its Back returns to the place page instead of replacing it with home.
  const onSelectFromPlace = (stop: Stop, place: Place) => {
    lastActivatedPlaceStop.current = stop.id
    navigate(stopPath(stop.id), { state: { fromPlace: place.slug } })
  }
  // A place link on the unknown-place page: an ordinary new entry.
  const onSelectPlace = (place: Place) => {
    lastActivatedPlaceStop.current = null
    navigate(placePath(place.slug))
  }

  // The footer link: the manual entry is marked as pushed from inside the
  // app, so its Back goes back to the screen it came from.
  const onManual = () => {
    navigate(manualPath(), { state: { fromApp: true } })
  }
  const onManualBack = () => {
    if (currentHistoryState().fromApp) window.history.back()
    else {
      // A cold deep link to the manual: the home page replaces it, with focus on its heading.
      returnToManualLink.current = false
      navigate(homePath(), { replace: true })
    }
  }

  // The history entry itself says whether it was pushed from home or from a
  // place page, so after a reload, or Back then Forward, Back still goes
  // back to that entry instead of adding a second one. A cold deep link has
  // no mark: the home page replaces it.
  const onBack = () => {
    const state = currentHistoryState()
    if (state.fromHome || state.fromPlace) window.history.back()
    else navigate(homePath(), { replace: true })
  }

  let content
  if (route.view === 'manual') {
    content = <ManualView headingRef={headingRef} onBack={onManualBack} />
  } else if (route.view === 'stop') {
    const stop = stopById.get(route.stopId)
    if (stop) {
      content = (
        <StopDetailsView
          key={stop.id}
          stop={stop}
          showLines={needsLines.has(stop.id)}
          onBack={onBack}
          headingRef={headingRef}
        />
      )
    } else if (stopsError) {
      content = (
        <StopsFailedPlaceholder headingRef={headingRef} onBack={onBack} onRetry={retryStops} retryPress={retryPress} />
      )
    } else if (stops) {
      content = (
        <StopPlaceholder title={t.stop.unknownStopTitle} heading={t.stop.unknownStop} headingRef={headingRef} onBack={onBack} />
      )
    } else {
      content = <StopPlaceholder title={t.appName} heading={t.loading} headingRef={headingRef} onBack={onBack} />
    }
  } else if (route.view === 'place') {
    const place = placeBySlug(route.slug)
    content = place ? (
      <PlaceView
        key={place.slug}
        place={place}
        stops={stops}
        stopsError={stopsError}
        onRetryStops={retryStops}
        retryPress={retryPress}
        onBack={onBack}
        onSelectStop={(stop) => onSelectFromPlace(stop, place)}
        headingRef={headingRef}
      />
    ) : (
      <UnknownPlaceView onBack={onBack} onSelectPlace={onSelectPlace} headingRef={headingRef} />
    )
  } else {
    content = (
      <NearbyStopsView
        stops={stops}
        stopsError={stopsError}
        onRetryStops={retryStops}
        geo={geo}
        query={query}
        onQueryChange={setQuery}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        placesOpen={placesOpen}
        onPlacesOpenChange={setPlacesOpen}
        onSelect={onSelect}
        onSelectPlace={onSelectPlaceFromHome}
        headingRef={headingRef}
        lastSearchAnnouncement={lastSearchAnnouncement}
      />
    )
  }

  return (
    <>
      {/* No skip link and no banner before main: the level-one heading, or the Back link and then the heading, comes first, so a screen reader starts on the page's subject. */}
      <main
        className="main"
        onFocus={() => {
          focusInMain.current = true
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focusInMain.current = false
        }}
      >
        {content}
      </main>
      {/* No link to the manual on the manual page itself. */}
      <AppFooter onManual={route.view === 'manual' ? undefined : onManual} />
    </>
  )
}

/**
 * The stop route while the stop list is still loading, failed to load, or
 * does not contain the id: the same Back link, title and level-one heading
 * as a real stop page, so a cold deep link never lands on a bare line.
 */
function StopPlaceholder({
  title,
  heading,
  headingRef,
  onBack,
  children,
}: {
  title: string
  heading: string
  headingRef: RefObject<HTMLHeadingElement | null>
  onBack: () => void
  children?: ReactNode
}) {
  useEffect(() => {
    document.title = title
  }, [title])
  return (
    <>
      <BackLink onBack={onBack} />
      <h1 ref={headingRef} tabIndex={-1}>
        {heading}
      </h1>
      {children}
    </>
  )
}

/**
 * The stop route when the stop list failed to load: the failure as the
 * heading and a real "Proovi uuesti" button, because the
 * Home Screen app has no reload. A failed retry is announced through the
 * button's own status region. A successful one replaces the
 * placeholder with the stop page (or the unknown-stop placeholder); the
 * button that had focus is gone, so App moves focus to the new heading.
 */
function StopsFailedPlaceholder({
  headingRef,
  onBack,
  onRetry,
  retryPress,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>
  onBack: () => void
  onRetry: () => Promise<boolean>
  retryPress: PressRecord
}) {
  return (
    <StopPlaceholder title={t.stop.stopsFailedTitle} heading={t.nearby.stopsLoadFailed} headingRef={headingRef} onBack={onBack}>
      <RetryStopsButton onRetry={onRetry} retryPress={retryPress} />
    </StopPlaceholder>
  )
}
