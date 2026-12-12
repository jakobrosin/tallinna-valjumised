import { expect, test, type Page } from '@playwright/test'
import {
  SIRI_URL,
  announcements,
  expectNoSeriousA11yViolations,
  primaryPointer,
  recordAnnouncements,
  siriBody,
  type MockDeparture,
} from './helpers.ts'

/**
 * How hard the stop page leans on the city's live feed (DESIGN.md section 8),
 * measured with Playwright's clock: the page's timers and Date are faked,
 * the routed network answers in real time, so the clock is advanced in
 * short steps with a real pause after each for requests and renders.
 */

const PAUSED = 'Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.'
/** The status line while paused: the stop's identity part, the pause, the last update time, the way back. */
const PAUSED_STATUS = /^Suunas .+\. Uuendamine on peatatud\. Uuendatud kell \d{1,2}:\d\d\. Jätkamiseks vajuta Uuenda\.$/

async function advance(page: Page, ms: number, step = 1000) {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(10)
  }
}

/** Routes the feed with `departures` (relative to each request) and counts the requests. */
async function countingFeed(page: Page, departures: MockDeparture[]) {
  const counter = { requests: 0 }
  await page.route(SIRI_URL, (route) => {
    counter.requests++
    const liveId = new URL(route.request().url()).searchParams.get('stopid') ?? ''
    return route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: siriBody(liveId, departures) })
  })
  return counter
}

/** axe in light and dark, and at 320 pixels with 200 percent text in both. Needs real timers. */
async function auditPresentations(page: Page) {
  const original = page.viewportSize()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expectNoSeriousA11yViolations(page)
    await page.setViewportSize({ width: 320, height: 640 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await expectNoSeriousA11yViolations(page)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, `${scheme}, 320 px, 200 percent text: horizontal overflow`).toBeLessThanOrEqual(0)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = ''
    })
    if (original) await page.setViewportSize(original)
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

test('next departure 40 minutes away: about ten requests in ten minutes, not forty', async ({ page }) => {
  test.setTimeout(120_000)
  const feed = await countingFeed(page, [{ line: '21', destination: 'Landi', inSeconds: 2400 }])
  await page.clock.install()
  await page.goto('/stop/1013')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  const atOpen = feed.requests
  // Keep the page from pausing for idleness, as a person reading it would.
  for (let minute = 0; minute < 10; minute++) {
    await page.mouse.move(10 + minute, 10)
    await advance(page, 60_000)
  }
  const inTenMinutes = feed.requests - atOpen
  console.log(`40 minutes away: ${atOpen} request on opening, then ${inTenMinutes} in ten minutes`)
  // 60 s apart with a spread of up to 10 percent either way: 9 to 11.
  expect(inTenMinutes).toBeGreaterThanOrEqual(9)
  expect(inTenMinutes).toBeLessThanOrEqual(11)
  // At 60 s the data is stale only after 180 s without an answer, so it is live throughout.
  await expect(page.locator('.update-status')).toHaveText(/Reaalajas\. Uuendatud (just praegu|1 minut tagasi)\.$/)
})

test('an idle page with a fine pointer (desktop) stops asking after 15 minutes, says so once, and Uuenda alone brings it back', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await primaryPointer(page, 'fine')
  const feed = await countingFeed(page, [
    { line: '21', destination: 'Landi', inSeconds: 300 },
    { line: '21', destination: 'Landi', inSeconds: 2400 },
  ])
  await recordAnnouncements(page)
  await page.clock.install()
  await page.goto('/stop/1013')
  const status = page.locator('.update-status')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await expect(status).toHaveText(/Reaalajas\./)

  await advance(page, 14 * 60_000 + 50_000)
  const before = feed.requests
  await expect(status).toHaveText(/Reaalajas\./)
  await advance(page, 15_000)
  await expect(status).toHaveText(PAUSED_STATUS)
  const atPause = feed.requests
  await advance(page, 5 * 60_000)
  const afterPause = feed.requests - atPause
  console.log(
    `idle: ${before} requests in the first 14 minutes 50 seconds, ${atPause} by the pause at 15 minutes, ${afterPause} in the 5 minutes after it`,
  )
  expect(atPause).toBeGreaterThanOrEqual(55)
  expect(atPause).toBeLessThanOrEqual(67)
  expect(afterPause).toBe(0)
  await expect(status).toHaveText(PAUSED_STATUS)
  const row = page.getByRole('list', { name: 'Väljumised' }).getByRole('listitem').first()
  await expect(row.locator('.row-sentence')).toHaveText(/^Aegunud\. Buss 21 suunas Landi, plaani järgi kell \d{1,2}:\d\d/)
  const said = await announcements(page)
  expect(said).toHaveLength(2)
  expect(said[0]).toMatch(/väljub/)
  expect(said[1]).toBe(PAUSED)

  // axe needs real timers.
  await page.clock.resume()
  await auditPresentations(page)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)

  // A screen reader's activation fires a click and nothing else on the document.
  const refresh = page.getByRole('button', { name: 'Uuenda' })
  await refresh.dispatchEvent('click')
  await advance(page, 500, 100)
  expect(feed.requests).toBe(atPause + 1)
  await expect(page.getByRole('status')).toHaveText(/^Buss 21 suunas Landi, väljub \d+ minuti pärast\. Uuendatud\.$/)
  await expect(status).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)
  await advance(page, 30_000)
  expect(feed.requests).toBeGreaterThanOrEqual(atPause + 2)
  expect((await announcements(page)).slice(2)).toEqual([expect.stringMatching(/Uuendatud\.$/)])
})

test('keyboard only: a key press after the pause resumes silently, and Uuenda keeps focus', async ({ page }) => {
  test.setTimeout(180_000)
  await primaryPointer(page, 'fine')
  const feed = await countingFeed(page, [
    { line: '21', destination: 'Landi', inSeconds: 300 },
    { line: '21', destination: 'Landi', inSeconds: 2400 },
  ])
  await recordAnnouncements(page)
  await page.clock.install()
  await page.goto('/stop/1013')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await advance(page, 16 * 60_000, 2000)
  const status = page.locator('.update-status')
  await expect(status).toHaveText(PAUSED_STATUS)
  const atPause = feed.requests

  // Tab from the top: Back, Uuenda (no skip link). The first key press resumes polling.
  await page.keyboard.press('Tab')
  await advance(page, 500, 100)
  expect(feed.requests).toBe(atPause + 1)
  await expect(status).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)
  await page.keyboard.press('Tab')
  const refresh = page.getByRole('button', { name: 'Uuenda' })
  await expect(refresh).toBeFocused()
  await advance(page, 3000, 500)
  // Resuming by interaction says nothing.
  expect((await announcements(page)).slice(2)).toEqual([])
  await page.keyboard.press('Enter')
  await advance(page, 500, 100)
  await expect(page.getByRole('status')).toHaveText(/Uuendatud\.$/)
  await expect(refresh).toBeFocused()
  expect(await announcements(page)).toHaveLength(3)
})

test('a phone (coarse pointer) keeps polling past 15 minutes without interaction and pauses at 60', async ({ page }) => {
  test.setTimeout(240_000)
  await primaryPointer(page, 'coarse')
  const feed = await countingFeed(page, [
    { line: '21', destination: 'Landi', inSeconds: 300 },
    { line: '21', destination: 'Landi', inSeconds: 7200 },
  ])
  await recordAnnouncements(page)
  await page.clock.install()
  await page.goto('/stop/1013')
  const status = page.locator('.update-status')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await advance(page, 20 * 60_000, 5000)
  await expect(status).toHaveText(/Reaalajas\./)
  const at20 = feed.requests
  await advance(page, 39 * 60_000, 15_000)
  await expect(status).toHaveText(/Reaalajas\./)
  await advance(page, 90_000, 5000)
  await expect(status).toHaveText(PAUSED_STATUS)
  const atPause = feed.requests
  await advance(page, 5 * 60_000, 15_000)
  console.log(`coarse pointer: ${at20} requests by 20 minutes, ${atPause} by the pause at 60, ${feed.requests - atPause} in the 5 minutes after`)
  expect(feed.requests).toBe(atPause)
  expect(await announcements(page)).toEqual([expect.stringMatching(/väljub/), PAUSED])
})

test('HTTP 429 with Retry-After 2 again and again backs off: 4 requests in 3 minutes', async ({ page }) => {
  test.setTimeout(120_000)
  const feed = { requests: 0 }
  await page.route(SIRI_URL, (route) => {
    feed.requests++
    return route.fulfill({
      status: 429,
      headers: {
        'Retry-After': '2',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Retry-After',
      },
      body: '',
    })
  })
  await page.clock.install()
  await page.goto('/stop/1013')
  await expect(page.locator('.update-status')).toHaveText(/Reaalajas väljumised pole praegu saadaval/)
  await advance(page, 180_000)
  console.log(`429 with Retry-After 2: ${feed.requests} requests in the first 3 minutes`)
  // At 0, 15, 45 and 105 seconds; the next at 225.
  expect(feed.requests).toBe(4)
  await advance(page, 60_000)
  expect(feed.requests).toBe(5)
})

test('50 hide-and-show cycles in one second send one request, not 50', async ({ page }) => {
  const feed = await countingFeed(page, [{ line: '21', destination: 'Landi', inSeconds: 300 }])
  await page.goto('/stop/1013')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  const atOpen = feed.requests
  await page.evaluate(async () => {
    let state: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    for (let i = 0; i < 50; i++) {
      state = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
      state = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((r) => setTimeout(r, 20))
    }
  })
  await page.waitForTimeout(500)
  const cycles = feed.requests - atOpen
  console.log(`50 hide-and-show cycles in about one second: ${atOpen} request on opening, ${cycles} for the cycles`)
  expect(cycles).toBe(1)
})

test('returning to the page after two failed polls sends one request and no quick retry', async ({ page }) => {
  test.setTimeout(60_000)
  let fail = false
  const feed = { requests: 0, at: [] as number[] }
  await page.route(SIRI_URL, (route) => {
    feed.requests++
    if (fail) return route.fulfill({ status: 503, body: 'down' })
    const liveId = new URL(route.request().url()).searchParams.get('stopid') ?? ''
    return route.fulfill({
      status: 200,
      contentType: 'text/plain; charset=UTF-8',
      body: siriBody(liveId, [{ line: '21', destination: 'Landi', inSeconds: 300 }]),
    })
  })
  await page.clock.install()
  await page.goto('/stop/1013')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  fail = true
  await advance(page, 46_000) // polls at 15 and 30 seconds (back-off 15) fail
  const beforeReturn = feed.requests
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await advance(page, 10_000)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await advance(page, 5000, 250)
  console.log(`return after failures: ${beforeReturn} requests before it, ${feed.requests - beforeReturn} in the 5 seconds after it`)
  expect(feed.requests - beforeReturn).toBe(1)
})
