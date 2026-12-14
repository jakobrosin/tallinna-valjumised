/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Every browser test runs in Chromium only (playwright.config.ts: a Pixel 7
 * profile and a Home Screen profile, both Chromium). They prove nothing about
 * Safari, WebKit or VoiceOver: Chromium focuses a button on click and WebKit
 * does not, iOS fires different events, and no screen reader is involved.
 * Where a test imitates WebKit (a click that leaves focus on the body), it
 * imitates one known difference, not the browser. The device checks listed in
 * the README (section „Ligipääsetavus“) are the real proof.
 */

/**
 * The Content-Security-Policy the built page must carry in its meta tag, one
 * directive per item. Written out here on purpose, so a change to the policy
 * in vite.config.ts is a visible change to the tests as well. GitHub Pages
 * cannot send response headers, so the meta tag is the only copy that
 * reaches the browser (e2e/page-meta.spec.ts, e2e/pages/smoke.pages.ts).
 */
export const EXPECTED_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self' https://transport.tallinn.ee",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
]

export const SIRI_URL = 'https://transport.tallinn.ee/siri-stop-departures.php*'

/**
 * The search results list is named by its heading, which is the count:
 * "12 peatust leitud", "Üle 20 peatuse leitud". The nearby
 * list, named by the page heading "Lähimad peatused", never matches.
 */
export const SEARCH_RESULTS = { name: / leitud$/ }

/**
 * The search sits behind a disclosure button, "Otsi peatust", and the field
 * inside is labelled "Peatuse nimi".
 */
export const SEARCH_TOGGLE = { name: 'Otsi peatust' }
export const SEARCH_FIELD = { name: 'Peatuse nimi' }

/** The search field, whether or not the disclosure is open. */
export function searchField(page: Page): Locator {
  return page.getByRole('searchbox', SEARCH_FIELD)
}

/**
 * Opens the search disclosure with a click, unless it is open already, and
 * returns the field, which takes focus when the disclosure opens.
 */
export async function openSearch(page: Page): Promise<Locator> {
  const toggle = page.getByRole('button', SEARCH_TOGGLE)
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
    await expect(searchField(page)).toBeFocused()
  }
  return searchField(page)
}

/** Vabaduse väljak, central Tallinn. */
export const CENTRAL_TALLINN = { latitude: 59.4339, longitude: 24.7442 }

/** Seconds since local midnight in Europe/Tallinn. */
export function tallinnServiceSeconds(now = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Tallinn',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return get('hour') * 3600 + get('minute') * 60 + get('second')
}

export interface MockDeparture {
  mode?: string
  line: string
  destination: string
  inSeconds: number
  /** False gives the feed's "no prediction" form (expected time -1), a schedule-only departure. */
  predicted?: boolean
}

/**
 * Builds a body in the shape the live feed really sends: with departures it
 * has a "stop" line echoing the requested id, then rows; with none it is the
 * header line alone, which is what the feed sends for an id it does not know
 * and which the app reads as zero departures. `liveId` is the id that was
 * requested (`stopid=`), the stop's live id, not its stop_id.
 */
export function siriBody(liveId: string, departures: MockDeparture[], now = new Date()): string {
  const feed = tallinnServiceSeconds(now)
  const header = `Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024`
  if (departures.length === 0) return `${header}\n`
  const rows = departures.map(
    (d) =>
      `${d.mode ?? 'bus'},${d.line},${d.predicted === false ? -1 : feed + d.inSeconds},${feed + d.inSeconds},${d.destination},${d.inSeconds},Z`,
  )
  return [header, `stop,${liveId}`, ...rows, ''].join('\n')
}

export const DEFAULT_DEPARTURES: MockDeparture[] = [
  { line: '21', destination: 'Landi', inSeconds: 170 },
  { line: 'T3', mode: 'tram', destination: 'Kadriorg', inSeconds: 45 },
  { line: '21', destination: 'Landi', inSeconds: 1010 },
  { line: '42', destination: 'Kaubamaja', inSeconds: 4000 },
]

/**
 * Every row form the stop page draws: "kohe", minutes, a
 * single departure, schedule only, clock times an hour or more away, a
 * three-character and a four-character line name, and a long destination.
 */
export const MIXED_DEPARTURES: MockDeparture[] = [
  { mode: 'tram', line: 'T4', destination: 'Lennujaam', inSeconds: 40 },
  { mode: 'tram', line: 'T4', destination: 'Lennujaam', inSeconds: 540 },
  { line: '21', destination: 'Landi', inSeconds: 150 },
  { line: '21', destination: 'Landi', inSeconds: 1010 },
  { line: '8', destination: 'Zoo', inSeconds: 400 },
  { line: '36', destination: 'Reisisadam', inSeconds: 600, predicted: false },
  { line: '36', destination: 'Reisisadam', inSeconds: 1200, predicted: false },
  { line: '49', destination: 'Muuga', inSeconds: 4000 },
  { line: '49', destination: 'Muuga', inSeconds: 7600 },
  { line: '114', destination: 'Pärnamäe', inSeconds: 700 },
  { line: '114', destination: 'Pärnamäe', inSeconds: 1900 },
  { mode: 'regionalbus', line: '120A', destination: 'Tallinna Lennujaama reisiterminal ja Ülemiste kaubanduskeskus', inSeconds: 900 },
]

/**
 * A body for a request about several stops, in the shape the feed sends:
 * the header once, then for each entry a "stop,<id>" line and its rows (an
 * empty list gives the stop line alone, a stop with nothing due). Ids left
 * out of `sections` get no section, as the feed does for an id it does not
 * know; with no sections at all it is the header alone.
 */
export function siriPlaceBody(sections: [liveId: string, departures: MockDeparture[]][], now = new Date()): string {
  const feed = tallinnServiceSeconds(now)
  const lines = [`Transport,RouteNum,ExpectedTimeInSeconds,ScheduleTimeInSeconds,${feed},version20201024`]
  for (const [liveId, departures] of sections) {
    lines.push(`stop,${liveId}`)
    for (const d of departures) {
      lines.push(
        `${d.mode ?? 'bus'},${d.line},${d.predicted === false ? -1 : feed + d.inSeconds},${feed + d.inSeconds},${d.destination},${d.inSeconds},Z`,
      )
    }
  }
  return `${lines.join('\n')}\n`
}

/** The live ids one request asked for: the comma-separated `stopid`. */
export function requestedLiveIds(url: string): string[] {
  return (new URL(url).searchParams.get('stopid') ?? '').split(',').filter((id) => id !== '')
}

/**
 * Mocks the live endpoint for any stop with the given departures, echoing
 * the requested id. A request about several stops (a place page) gets a
 * section per id, each with the same departures.
 */
export async function mockSiri(page: Page, departures: MockDeparture[] = DEFAULT_DEPARTURES) {
  await page.route(SIRI_URL, async (route) => {
    const ids = requestedLiveIds(route.request().url())
    const body =
      ids.length > 1 ? siriPlaceBody(ids.map((id) => [id, departures])) : siriBody(ids[0] ?? '', departures)
    await route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body })
  })
}

export async function expectNoSeriousA11yViolations(page: Page) {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  if (serious.length > 0) {
    throw new Error(
      'Serious/critical accessibility violations:\n' +
        serious.map((v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.map((n) => n.html).join('\n  ')}`).join('\n'),
    )
  }
}

/**
 * Records every non-empty text the status region shows, in order, so a test
 * can assert what was announced and how often without racing the
 * announcer's ten-second clear. Call before page.goto.
 */
export async function recordAnnouncements(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __announced: string[] }
    w.__announced = []
    let last = ''
    new MutationObserver(() => {
      const text = document.querySelector('[role="status"]')?.textContent ?? ''
      if (text !== last && text !== '') w.__announced.push(text)
      last = text
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}

export async function announcements(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __announced: string[] }).__announced)
}

/**
 * Replaces getCurrentPosition so each call answers with the next outcome:
 * a position, or a GeolocationPositionError code (1 denied, 2 unavailable,
 * 3 timeout). Call before page.goto.
 */
export async function scriptGeolocation(
  page: Page,
  outcomes: ({ latitude: number; longitude: number; accuracy: number } | { error: 1 | 2 | 3 })[],
) {
  await page.addInitScript((list) => {
    let i = 0
    const w = window as unknown as { __geoOptions: (PositionOptions | undefined)[] }
    w.__geoOptions = []
    navigator.geolocation.getCurrentPosition = (success, failure, options) => {
      w.__geoOptions.push(options)
      const next = list[Math.min(i++, list.length - 1)]
      setTimeout(() => {
        if ('error' in next) {
          failure?.({ code: next.error, message: '', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError)
        } else {
          success({
            coords: { ...next, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
            timestamp: Date.now(),
          } as GeolocationPosition)
        }
      }, 50)
    }
  }, outcomes)
}

/** The options the app passed to each getCurrentPosition call, in order (with scriptGeolocation). */
export async function geolocationOptions(page: Page): Promise<(PositionOptions | undefined)[]> {
  return page.evaluate(() => (window as unknown as { __geoOptions: (PositionOptions | undefined)[] }).__geoOptions)
}

/**
 * Makes `(pointer: coarse)` and `(pointer: fine)` answer as on a phone or a
 * desktop, whatever the device profile says. The idle pause is 60 minutes
 * with a coarse pointer and 15 with a fine one. Call before page.goto.
 */
export async function primaryPointer(page: Page, kind: 'coarse' | 'fine') {
  await page.addInitScript((kind) => {
    const original = window.matchMedia.bind(window)
    window.matchMedia = (query: string) => {
      const m = /^\(pointer: (coarse|fine|none)\)$/.exec(query.trim())
      if (!m) return original(query)
      return { ...original(query), matches: m[1] === kind, media: query } as MediaQueryList
    }
  }, kind)
}

/** Blurs whatever has focus, so the active element is the body, as after a tap or click in WebKit. */
export async function focusBody(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}
