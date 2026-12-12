import { useCallback, useEffect, useState } from 'react'

export type Route = { view: 'home' } | { view: 'stop'; stopId: string } | { view: 'manual' }

/** The manual page's path segment (Jakob, 12 December 2026). */
const MANUAL_SEGMENT = 'juhend'

/** Deployment base path, always with a trailing slash (e.g. "/" or "/repo/"). */
export const BASE_PATH = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`

/**
 * A malformed percent-encoding ("/stop/%E0%A4%A") keeps the raw segment as
 * the id instead of throwing. No stop has such an id, so the address gets
 * the unknown-stop page, never a blank one (the service worker serves the
 * shell for any address, so a throw here would blank the Home Screen app).
 */
export function parseRoute(pathname: string, base = BASE_PATH): Route {
  const rel = pathname.startsWith(base) ? pathname.slice(base.length) : pathname.replace(/^\//, '')
  if (rel === MANUAL_SEGMENT || rel === `${MANUAL_SEGMENT}/`) return { view: 'manual' }
  const m = /^stop\/([^/]+)\/?$/.exec(rel)
  if (!m) return { view: 'home' }
  let stopId: string
  try {
    stopId = decodeURIComponent(m[1])
  } catch {
    stopId = m[1]
  }
  return { view: 'stop', stopId }
}

export function homePath(): string {
  return BASE_PATH
}

export function stopPath(stopId: string): string {
  return `${BASE_PATH}stop/${encodeURIComponent(stopId)}`
}

export function manualPath(): string {
  return `${BASE_PATH}${MANUAL_SEGMENT}`
}

/**
 * What the app records in `history.state`. `fromHome` marks a stop entry
 * that was pushed on top of the home entry, so Back can go back to it
 * instead of adding a second home entry. `fromApp` marks a manual entry
 * pushed from any screen of the app (the footer link), so its Back goes
 * back to that screen. Both survive a reload and Back then Forward, which
 * an in-memory flag did not.
 */
export interface HistoryState {
  fromHome?: true
  fromApp?: true
}

export function currentHistoryState(): HistoryState {
  const s: unknown = window.history.state
  if (s === null || typeof s !== 'object') return {}
  const state: HistoryState = {}
  if ((s as HistoryState).fromHome === true) state.fromHome = true
  if ((s as HistoryState).fromApp === true) state.fromApp = true
  return state
}

/**
 * Tiny History-API router: three routes do not justify a dependency. Returns
 * the current route, a navigate function, whether the current route was
 * reached by in-app navigation (so views know when to move focus), and a
 * counter that increases with every navigation, so focus moves once per
 * navigation and not again when data arrives later.
 */
export function useRoute() {
  const [state, setState] = useState<{ route: Route; navigated: boolean; seq: number }>(() => ({
    route: parseRoute(window.location.pathname),
    navigated: false,
    seq: 0,
  }))

  useEffect(() => {
    const onPop = () =>
      setState((s) => ({ route: parseRoute(window.location.pathname), navigated: true, seq: s.seq + 1 }))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigate = useCallback((path: string, opts: { replace?: boolean; state?: HistoryState } = {}) => {
    const historyState = opts.state ?? null
    if (opts.replace) window.history.replaceState(historyState, '', path)
    else window.history.pushState(historyState, '', path)
    setState((s) => ({ route: parseRoute(path), navigated: true, seq: s.seq + 1 }))
  }, [])

  return { route: state.route, navigated: state.navigated, navigationSeq: state.seq, navigate }
}
