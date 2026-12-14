import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchDepartures, fetchDeparturesForStops, SiriHttpError, type SiriMultiResponse, type SiriResponse } from '../adapters/siri'
import {
  afterOutcome,
  idlePauseMs,
  initialPollState,
  intervalForPlaceResponse,
  intervalForResponse,
  isHeld,
  nextDelayMs,
  parseRetryAfter,
  resumeRetryAllowed,
  spread,
  staleAfterMs,
  visibilityRefreshAllowed,
  wakeAction,
  wakeAtMs,
  type PollOutcome,
  type PollState,
} from '../lib/polling'
import { primaryPointerIsCoarse } from '../lib/platform'

export type RunResult = 'ok' | 'failed' | 'skipped'
/** iOS often fails the first request right after unlock; one quick retry covers it. */
export const RESUME_RETRY_MS = 1500

/**
 * Interaction that keeps automatic polling going.
 * Listened to passively. `focusin` and `click` are there for screen-reader
 * users: moving the VoiceOver or NVDA cursor onto a control focuses it, and
 * activating anything fires a click, while reading produces none of the
 * pointer, key or scroll events.
 */
const INTERACTION_EVENTS = [
  'pointerdown',
  'pointermove',
  'touchstart',
  'keydown',
  'wheel',
  'scroll',
  'focusin',
  'click',
] as const

/** An answer and the client clock when it arrived; every arrival is anchored to that moment. */
export interface TimedResponse<R> {
  response: R
  fetchedAtMs: number
}

export interface LivePollingState<R> {
  snapshot: TimedResponse<R> | null
  lastSuccessAt: number | null
  /** True after the most recent attempt failed. */
  failed: boolean
  /** True until the first attempt completes (success or failure). */
  initialLoading: boolean
  refreshing: boolean
  /**
   * True from the moment the page becomes visible again (or polling resumes
   * after an idle pause) until the refresh that follows has completed
   * (including its one retry). While resuming, the view announces nothing:
   * the data aged while nobody was watching, not in front of the user.
   */
  resuming: boolean
  /**
   * True while automatic polling is stopped because nobody has interacted
   * with the page for 15 minutes (fine pointer) or 60 (coarse pointer).
   */
  paused: boolean
  /** Data older than this without a good response is stale: three intervals of the latest good response's rate. */
  staleAfterMs: number
  /** The most recent completed attempt; `seq` increments each time. */
  attempt: { seq: number; manual: boolean }
}

/** A stop page's state: one stop's answer. */
export type DeparturesState = LivePollingState<SiriResponse>
/** A place page's state: one answer about all of its stops. */
export type PlaceDeparturesState = LivePollingState<SiriMultiResponse>

function initialState<R>(firstIntervalMs: number): LivePollingState<R> {
  return {
    snapshot: null,
    lastSuccessAt: null,
    failed: false,
    initialLoading: true,
    refreshing: false,
    resuming: false,
    paused: false,
    staleAfterMs: staleAfterMs(firstIntervalMs),
    attempt: { seq: 0, manual: false },
  }
}

export interface UseDeparturesOptions {
  /** A number in [0, 1), as Math.random gives; spreads each automatic wait. Tests pass a constant. */
  random?: () => number
}

/**
 * What a page polls: `fetch` sends the one request and parses the answer,
 * `intervalFor` gives the rate an answer sets (and, given undefined, the
 * rate before the first one).
 */
export interface LiveSource<R> {
  fetch: (signal: AbortSignal) => Promise<R>
  intervalFor: (response: R | undefined) => number
}

/**
 * One stop page: polls the stop's live id. `liveId` is the stop's live feed
 * id (`Stop.liveId`, GTFS thoreb_id), not its stop_id; the two differ for
 * about one stop in six. Mount it keyed by stop id (see App.tsx) so a stop
 * change starts from a clean state.
 */
export function useDepartures(liveId: string, onSuccess?: (atMs: number) => void, options: UseDeparturesOptions = {}) {
  const source = useMemo<LiveSource<SiriResponse>>(
    () => ({
      fetch: (signal) => fetchDepartures(liveId, { signal }),
      intervalFor: (response) => intervalForResponse(response),
    }),
    [liveId],
  )
  return useLivePolling(liveId, source, onSuccess, options)
}

/**
 * One place page: polls all of its stops in one request (at most 15 live
 * ids), never more often than every 30 seconds (src/lib/polling.ts). Mount
 * it keyed by the place, so a change of place or of its stops starts clean.
 */
export function usePlaceDepartures(
  liveIds: readonly string[],
  onSuccess?: (atMs: number) => void,
  options: UseDeparturesOptions = {},
) {
  const key = liveIds.join(',')
  const source = useMemo<LiveSource<SiriMultiResponse>>(
    () => ({
      fetch: (signal) => fetchDeparturesForStops(key.split(','), { signal }),
      intervalFor: (response) => intervalForPlaceResponse(response),
    }),
    [key],
  )
  return useLivePolling(key, source, onSuccess, options)
}

/**
 * Polls one source while the page is visible, at the rate its latest answer
 * sets (src/lib/polling.ts), backs off after failures and honours
 * Retry-After, pauses when hidden or after 15 minutes without interaction
 * (60 on a phone or tablet), refreshes immediately on becoming visible,
 * never overlaps requests and aborts in-flight work on unmount. `key` names
 * what is polled; a new key (a new `source`) starts a new polling loop, but
 * the state is reset only by remounting, so callers mount it keyed.
 *
 * `onSuccess` is called with the receipt time of every successful response,
 * in the same tick as this hook's own state update, so the view can treat
 * it as proof of being online without a render in between.
 */
export function useLivePolling<R>(
  key: string,
  source: LiveSource<R>,
  onSuccess?: (atMs: number) => void,
  options: UseDeparturesOptions = {},
) {
  const [state, setState] = useState<LivePollingState<R>>(() => initialState<R>(source.intervalFor(undefined)))
  const onSuccessRef = useRef(onSuccess)
  const randomRef = useRef(options.random ?? Math.random)
  useEffect(() => {
    onSuccessRef.current = onSuccess
    randomRef.current = options.random ?? Math.random
  })
  const inFlight = useRef<Promise<RunResult> | null>(null)
  const controller = useRef<AbortController | null>(null)
  /**
   * The newest snapshot, set before the state update so a caller awaiting
   * refresh() can read what that refresh brought before React re-renders.
   */
  const latest = useRef<TimedResponse<R> | null>(null)
  /**
   * Set when a manual press joined an automatic poll already in flight. The
   * poll's result is then recorded as a manual attempt, so the view announces
   * the Refresh outcome and not the automatic state change as well.
   */
  const joinedByManual = useRef(false)
  /** Interval, failures in a row and any Retry-After wait; updated after every attempt, manual or automatic. */
  const poll = useRef<PollState>(initialPollState(source.intervalFor(undefined)))
  /** Kept in refs so interaction events cost no render. */
  const lastInteraction = useRef(0)
  const paused = useRef(false)
  /** Set by the effect: reschedules the automatic timer after an attempt has finished. */
  const settled = useRef<(() => void) | null>(null)

  const run = useCallback(
    (manual: boolean, waitForRunning = manual): Promise<RunResult> => {
      // A manual press (or the refresh on returning to the app) during an
      // automatic poll waits for that poll and reports its outcome, so the
      // press is never silently ignored and "resuming" lasts until a
      // result exists.
      if (inFlight.current) {
        if (manual) joinedByManual.current = true
        return waitForRunning ? inFlight.current : Promise.resolve('skipped')
      }
      if (!manual && document.visibilityState !== 'visible') return Promise.resolve('skipped')
      const ctrl = new AbortController()
      controller.current = ctrl
      setState((s) => ({ ...s, refreshing: true }))
      const promise = (async (): Promise<RunResult> => {
        let outcome: PollOutcome | null = null
        try {
          const response = await source.fetch(ctrl.signal)
          if (ctrl.signal.aborted) return 'skipped'
          const intervalMs = source.intervalFor(response)
          outcome = { kind: 'ok', intervalMs }
          // Read the flag now: React evaluates the updater later, after finally has reset it.
          const recordedManual = manual || joinedByManual.current
          const now = Date.now()
          const snapshot: TimedResponse<R> = { response, fetchedAtMs: now }
          latest.current = snapshot
          onSuccessRef.current?.(now)
          const staleAfter = staleAfterMs(intervalMs)
          setState((s) => ({
            snapshot,
            lastSuccessAt: now,
            failed: false,
            initialLoading: false,
            refreshing: false,
            resuming: false,
            paused: s.paused,
            staleAfterMs: staleAfter,
            attempt: { seq: s.attempt.seq + 1, manual: recordedManual },
          }))
          return 'ok'
        } catch (err) {
          if (ctrl.signal.aborted) return 'skipped'
          if (import.meta.env.DEV) console.warn('[departures] fetch failed', key, err)
          outcome =
            err instanceof SiriHttpError && err.throttled
              ? { kind: 'throttled', retryAfterMs: parseRetryAfter(err.retryAfter, Date.now()) }
              : { kind: 'failed' }
          const recordedManual = manual || joinedByManual.current
          setState((s) => ({
            ...s,
            failed: true,
            initialLoading: false,
            refreshing: false,
            attempt: { seq: s.attempt.seq + 1, manual: recordedManual },
          }))
          return 'failed'
        } finally {
          // Runs never overlap, so if this controller is still current the
          // in-flight promise is this one too.
          if (controller.current === ctrl) {
            controller.current = null
            inFlight.current = null
            joinedByManual.current = false
          }
          // Every finished attempt, manual or automatic, sets the next wait.
          if (outcome) {
            poll.current = afterOutcome(poll.current, outcome, Date.now())
            settled.current?.()
          }
        }
      })()
      inFlight.current = promise
      return promise
    },
    [key, source],
  )

  useEffect(() => {
    let pollTimer: number | undefined
    let retryTimer: number | undefined
    /** When the next automatic request is due, spread included. */
    let dueAt = 0
    let disposed = false
    /** When returning to the page last sent its refresh; at most one per 5 s. */
    let lastVisibilityRefreshAt: number | null = null
    /** A resume deferred from an interaction event, see onInteraction. */
    let interactionTimer: number | undefined
    // Read once per stop page: a phone or tablet gets the longer limit.
    const idleMs = idlePauseMs(primaryPointerIsCoarse())
    lastInteraction.current = Date.now()

    /** Sets the one timer: it wakes when the request is due or when the page would become idle, whichever is first. */
    const arm = () => {
      window.clearTimeout(pollTimer)
      pollTimer = undefined
      if (disposed || paused.current || document.visibilityState !== 'visible') return
      const delay = Math.max(0, wakeAtMs(dueAt, lastInteraction.current, idleMs) - Date.now())
      pollTimer = window.setTimeout(wake, delay)
    }

    const schedule = () => {
      const now = Date.now()
      const base = nextDelayMs(poll.current, now)
      // A Retry-After wait is never shortened by the spread.
      dueAt = now + spread(base, randomRef.current, isHeld(poll.current, now) ? base : 0)
      arm()
    }

    const pause = () => {
      paused.current = true
      window.clearTimeout(retryTimer)
      setState((s) => (s.paused ? s : { ...s, paused: true }))
    }

    function wake() {
      pollTimer = undefined
      if (disposed || document.visibilityState !== 'visible') return
      switch (wakeAction(Date.now(), dueAt, lastInteraction.current, idleMs)) {
        case 'pause':
          pause()
          return
        case 'poll':
          // Its completion reschedules; a run already in flight does so too.
          void run(false)
          return
        case 'wait':
          arm()
      }
    }

    /**
     * On return to the page and on the first interaction after an idle
     * pause: one refresh at once and, if it fails, one retry 1.5 s later,
     * unless two or more attempts in a row had already failed before it.
     * Nothing is sent while a Retry-After wait runs; the timer ends it.
     */
    const resume = () => {
      window.clearTimeout(retryTimer)
      paused.current = false
      if (isHeld(poll.current, Date.now())) {
        setState((s) => (s.paused ? { ...s, paused: false } : s))
        schedule()
        return
      }
      setState((s) => (s.snapshot || s.paused ? { ...s, paused: false, resuming: s.snapshot ? true : s.resuming } : s))
      const failuresBefore = poll.current.failures
      void run(false, true).then((result) => {
        if (disposed) return
        // No quick retry after 429 or 403: the server asked the app to wait.
        // None either when earlier attempts had already failed in a row.
        if (result === 'failed' && !isHeld(poll.current, Date.now()) && resumeRetryAllowed(failuresBefore)) {
          retryTimer = window.setTimeout(() => {
            // Wait for a request that started in the gap rather than
            // skipping the retry; "resuming" ends when a result exists.
            void run(false, true).then(() => {
              if (!disposed) setState((s) => ({ ...s, resuming: false }))
            })
          }, RESUME_RETRY_MS)
        } else {
          setState((s) => (s.resuming ? { ...s, resuming: false } : s))
        }
      })
    }

    settled.current = schedule

    // Synchronising with the network is exactly what this effect is for.
    // oxlint-disable-next-line react/set-state-in-effect
    void run(false)

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        window.clearTimeout(pollTimer)
        pollTimer = undefined
        return
      }
      const now = Date.now()
      lastInteraction.current = now
      // Hiding and showing the page again and again (app switching, quick
      // lock and unlock) sends at most one refresh per 5 s; a return in
      // between only restarts the timer, which keeps the back-off.
      // (It cannot be paused here: the return less than 5 s ago counted as interaction.)
      if (!visibilityRefreshAllowed(now, lastVisibilityRefreshAt)) {
        arm()
        return
      }
      lastVisibilityRefreshAt = now
      resume()
    }
    document.addEventListener('visibilitychange', onVisibility)

    // Cheap on purpose: a timestamp, and a resume only when paused. The
    // armed timer reads the timestamp when it wakes. The resume waits until
    // the event has been handled: when the event is the click on "Uuenda",
    // the button's own refresh ends the pause and its outcome is the one
    // announcement, so this resume then finds nothing to do.
    const onInteraction = () => {
      lastInteraction.current = Date.now()
      if (!paused.current || interactionTimer !== undefined) return
      interactionTimer = window.setTimeout(() => {
        interactionTimer = undefined
        if (!disposed && paused.current && document.visibilityState === 'visible') resume()
      }, 0)
    }
    const listenOptions: AddEventListenerOptions = { passive: true, capture: true }
    for (const type of INTERACTION_EVENTS) document.addEventListener(type, onInteraction, listenOptions)

    // Coming back online: fetch at once rather than waiting for the next
    // tick, so "live again" is claimed only once real data has arrived;
    // not while paused or while the server has asked the app to wait.
    const onOnline = () => {
      if (!paused.current && !isHeld(poll.current, Date.now())) void run(false, true)
    }
    window.addEventListener('online', onOnline)

    return () => {
      disposed = true
      settled.current = null
      window.removeEventListener('online', onOnline)
      for (const type of INTERACTION_EVENTS) document.removeEventListener(type, onInteraction, listenOptions)
      window.clearTimeout(pollTimer)
      window.clearTimeout(retryTimer)
      window.clearTimeout(interactionTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      controller.current?.abort()
      inFlight.current = null
    }
  }, [run])

  /**
   * The Refresh button: always sends one request (or joins the one running),
   * whatever the back-off or Retry-After state, and ends an idle pause. A
   * screen reader's activation produces a click but no pointer or key event
   * on the document; the click counts as interaction, and this is what
   * makes it end the pause with one announced outcome.
   */
  const refresh = useCallback(async (): Promise<RunResult> => {
    lastInteraction.current = Date.now()
    const wasPaused = paused.current
    if (wasPaused) {
      paused.current = false
      // Silent like any resume: the Refresh outcome is the one announcement.
      setState((s) => ({ ...s, paused: false, resuming: s.snapshot ? true : s.resuming }))
    }
    const result = await run(true)
    if (wasPaused) setState((s) => (s.resuming ? { ...s, resuming: false } : s))
    return result
  }, [run])
  const latestSnapshot = useCallback(() => latest.current, [])

  return { ...state, refresh, latestSnapshot }
}
