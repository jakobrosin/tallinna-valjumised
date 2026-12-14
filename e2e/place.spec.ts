/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import {
  SIRI_URL,
  announcements,
  expectNoSeriousA11yViolations,
  focusBody,
  mockSiri,
  primaryPointer,
  recordAnnouncements,
  requestedLiveIds,
  siriPlaceBody,
  type MockDeparture,
} from './helpers.ts'

/**
 * The place page at /place/<slug>, with the committed stop list. Tallinna
 * bussijaam has seven stops; their live ids, nearest first, are below. The
 * D-terminal has three: 1229, live 5983 (stop 143814) and live 6161 (stop
 * 147045).
 */
const BUSSIJAAM = '/place/bussijaam'
const BUSSIJAAM_LIVE_IDS = ['1261', '1262', '1264', '11607', '11610', '11609', '5797']
const FIRST_HEADING = 'Bussijaam, suunas Kadaka, Väike-Õismäe, 70 meetrit, bussid 23, 54'
const TRAM_HEADING = 'Bussijaam, suunas Kopli, Tondi, Pärnu mnt depoo, 200 meetrit, trammid T2, T4, T6'
const D_TERMINAL = '/place/d-terminal'

const DEPARTURES: MockDeparture[] = [
  { line: '54', destination: 'Priisle', inSeconds: 170 },
  { line: '54', destination: 'Priisle', inSeconds: 1010 },
  { line: '67', destination: 'Seli', inSeconds: 400 },
]

/** Records every request to the live endpoint, as the list of ids it asked for. */
function recordRequests(page: Page): string[][] {
  const seen: string[][] = []
  page.on('request', (req) => {
    if (req.url().startsWith('https://transport.tallinn.ee/siri-stop-departures.php')) seen.push(requestedLiveIds(req.url()))
  })
  return seen
}

/** Makes each automatic wait exactly its interval: the spread is 10 percent either way by Math.random. */
async function noSpread(page: Page) {
  await page.addInitScript(() => {
    Math.random = () => 0.5
  })
}

async function advance(page: Page, ms: number, step = 1000) {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(10)
  }
}

const stopHeadings = (page: Page) => page.getByRole('heading', { level: 2 })

test('a cold open shows the place, the honest identity line and seven stop headings with their departures; one request; announced once', async ({
  page,
}) => {
  const requests = recordRequests(page)
  await mockSiri(page, DEPARTURES)
  await recordAnnouncements(page)
  await page.goto(BUSSIJAAM)

  await expect(page).toHaveTitle('Tallinna bussijaam – Tallinna väljumised')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tallinna bussijaam')
  await expect(page.locator('.update-status')).toHaveText(
    '7 peatust, kaugused bussijaamast, mitte sinu asukohast. Reaalajas. Uuendatud just praegu.',
  )
  await expect(stopHeadings(page)).toHaveCount(7)
  await expect(stopHeadings(page).first()).toHaveText(FIRST_HEADING)
  // Each heading is a link to its stop's page.
  await expect(stopHeadings(page).nth(2).getByRole('link', { name: TRAM_HEADING })).toHaveAttribute('href', '/stop/1264')
  // Each list follows its heading and has no name of its own: the heading says which stop it is,
  // so neither "Väljumised" seven times nor the long heading twice is spoken.
  await expect(page.locator('.departure-list').first()).toBeVisible()
  await expect(page.locator('.departure-list[aria-label], .departure-list[aria-labelledby]')).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Väljumised' })).toHaveCount(0)
  await expect(page.locator('.place-stop').first().locator('.row-sentence').first()).toHaveText(
    'Buss 54 suunas Priisle, 3 minuti pärast, seejärel 17 minuti pärast.',
  )
  await expect.poll(() => announcements(page)).toEqual(['Väljumised laaditud, 7 peatust.'])
  // One request for all seven stops, by their live ids.
  expect(requests).toEqual([BUSSIJAAM_LIVE_IDS])
  // A cold open does not move focus.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
  // The departure lists are not live regions; the one status region is the last element of main.
  await expect(page.locator('main [aria-live]')).toHaveCount(1)
  await expect(page.locator('main > :last-child')).toHaveAttribute('role', 'status')
  await expectNoSeriousA11yViolations(page)
})

test('while the departures load, the stop headings are already there', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(SIRI_URL, async (route) => {
    await gate
    const ids = requestedLiveIds(route.request().url())
    await route.fulfill({ status: 200, body: siriPlaceBody(ids.map((id) => [id, DEPARTURES])) })
  })
  await page.goto(BUSSIJAAM)
  await expect(page.locator('.update-status')).toHaveText(
    '7 peatust, kaugused bussijaamast, mitte sinu asukohast. Laen väljumisi.',
  )
  await expect(stopHeadings(page)).toHaveCount(7)
  await expect(page.locator('.departure-list')).toHaveCount(0)
  await expect(page.locator('.empty-state')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Uuenda' })).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  release()
  await expect(page.locator('.departure-list')).toHaveCount(7)
})

test('a stop the answer left out has nothing due, like a stop with an empty section', async ({ page }) => {
  await recordAnnouncements(page)
  await page.route(SIRI_URL, (route) =>
    route.fulfill({
      status: 200,
      body: siriPlaceBody([
        ['1229', [{ line: '66', destination: 'Pelguranna', inSeconds: 300 }]],
        ['5983', []],
      ]),
    }),
  )
  await page.goto(D_TERMINAL)
  await expect(page.locator('.update-status')).toHaveText(
    '3 peatust, kaugused D-terminalist, mitte sinu asukohast. Reaalajas. Uuendatud just praegu.',
  )
  const sections = page.locator('.place-stop')
  await expect(sections.nth(0).locator('.row-sentence')).toHaveText(
    'Buss 66 suunas Pelguranna, 5 minuti pärast, hilisemat väljumist pole teada.',
  )
  await expect(sections.nth(1).locator('.empty-state')).toHaveText('Lähiajal väljumisi ei ole.')
  await expect(sections.nth(2).locator('.empty-state')).toHaveText('Lähiajal väljumisi ei ole.')
  await expect.poll(() => announcements(page)).toEqual(['Väljumised laaditud, 3 peatust.'])
  await expectNoSeriousA11yViolations(page)
})

test('when no stop has anything due, the open announcement says so', async ({ page }) => {
  await recordAnnouncements(page)
  await mockSiri(page, [])
  await page.goto(D_TERMINAL)
  await expect(page.locator('.empty-state')).toHaveText([
    'Lähiajal väljumisi ei ole.',
    'Lähiajal väljumisi ei ole.',
    'Lähiajal väljumisi ei ole.',
  ])
  await expect.poll(() => announcements(page)).toEqual(['Lähiajal väljumisi ei ole.'])
})

test('an answer with the header alone means no stop has anything due: said once, then polled every 60 seconds', async ({
  page,
}) => {
  await noSpread(page)
  const requests = recordRequests(page)
  await recordAnnouncements(page)
  await page.route(SIRI_URL, (route) => route.fulfill({ status: 200, body: siriPlaceBody([]) }))
  await page.clock.install()
  await page.goto(BUSSIJAAM)
  await expect(page.locator('.update-status')).toHaveText(
    '7 peatust, kaugused bussijaamast, mitte sinu asukohast. Reaalajas. Uuendatud just praegu.',
  )
  await expect(page.locator('.place-stop .empty-state')).toHaveText(Array(7).fill('Lähiajal väljumisi ei ole.'))
  await expect(page.locator('.departure-list')).toHaveCount(0)
  await advance(page, 500, 100)
  await expect.poll(() => announcements(page)).toEqual(['Lähiajal väljumisi ei ole.'])
  // Nothing due anywhere: the place page's slow rate.
  await advance(page, 58_000)
  expect(requests).toHaveLength(1)
  await advance(page, 3000)
  await expect.poll(() => requests.length).toBe(2)
  expect(await announcements(page)).toEqual(['Lähiajal väljumisi ei ole.'])
  await expectNoSeriousA11yViolations(page)
})

test('Uuenda sends one request, announces "Väljumised uuendatud, 7 peatust." once and keeps focus', async ({ page }) => {
  const requests = recordRequests(page)
  await mockSiri(page, DEPARTURES)
  await recordAnnouncements(page)
  await page.goto(BUSSIJAAM)
  await expect.poll(() => announcements(page)).toHaveLength(1)
  const refresh = page.getByRole('button', { name: 'Uuenda' })
  await refresh.click()
  await expect.poll(() => announcements(page)).toEqual(['Väljumised laaditud, 7 peatust.', 'Väljumised uuendatud, 7 peatust.'])
  await expect(refresh).toBeFocused()
  await expect(refresh).toBeEnabled()
  expect(requests).toHaveLength(2)
  // The visible copy of the message is after the button and hidden from assistive technology.
  await expect(page.locator('.status-echo')).toHaveText('Väljumised uuendatud, 7 peatust.')
  await expect(page.locator('.status-echo')).toHaveAttribute('aria-hidden', 'true')
})

test('polls every 30 seconds, not every 15, even with a departure a minute away', async ({ page }) => {
  await noSpread(page)
  const requests = recordRequests(page)
  await mockSiri(page, [{ line: '54', destination: 'Priisle', inSeconds: 60 }])
  await page.clock.install()
  await page.goto(BUSSIJAAM)
  await expect(page.locator('.departure-list')).toHaveCount(7)
  await advance(page, 29_000)
  expect(requests).toHaveLength(1)
  await advance(page, 2000)
  await expect.poll(() => requests.length).toBe(2)
  await advance(page, 30_000)
  await expect.poll(() => requests.length).toBe(3)
  expect(requests.every((ids) => ids.join() === BUSSIJAAM_LIVE_IDS.join())).toBe(true)
})

test('after 90 seconds without data the rows take the stale form; announced once', async ({ page }) => {
  let fail = false
  await page.route(SIRI_URL, (route) => {
    if (fail) return route.fulfill({ status: 503, body: 'down' })
    const ids = requestedLiveIds(route.request().url())
    return route.fulfill({ status: 200, body: siriPlaceBody(ids.map((id) => [id, DEPARTURES])) })
  })
  await recordAnnouncements(page)
  await page.clock.install()
  await page.goto(BUSSIJAAM)
  await expect(page.locator('.departure-list')).toHaveCount(7)
  fail = true
  await advance(page, 85_000)
  await expect(page.locator('.update-status')).toHaveText(/Reaalajas\. .*Viimane katse ebaõnnestus\.$/)
  await advance(page, 7000)
  await expect(page.locator('.update-status')).toHaveText(
    /^7 peatust, kaugused bussijaamast, mitte sinu asukohast\. Andmed on aegunud\. Uuendatud kell \d{1,2}:\d\d\.$/,
  )
  await advance(page, 500, 100)
  await expect.poll(() => announcements(page)).toEqual(['Väljumised laaditud, 7 peatust.', 'Reaalajas andmed pole enam saadaval.'])
  await expect(page.locator('.place-stop').first().locator('.row-sentence').first()).toHaveText(
    /^Aegunud\. Buss 54 suunas Priisle, plaani järgi kell \d{1,2}:\d\d, seejärel kell \d{1,2}:\d\d\.$/,
  )
  await expectNoSeriousA11yViolations(page)
})

test('after 15 idle minutes polling pauses and says so once', async ({ page }) => {
  test.setTimeout(120_000)
  await primaryPointer(page, 'fine')
  await recordAnnouncements(page)
  await mockSiri(page, DEPARTURES)
  await page.clock.install()
  await page.goto(D_TERMINAL)
  await expect(page.locator('.departure-list')).toHaveCount(3)
  await advance(page, 15 * 60_000 + 5000, 5000)
  await expect(page.locator('.update-status')).toHaveText(
    /^3 peatust, kaugused D-terminalist, mitte sinu asukohast\. Uuendamine on peatatud\. Uuendatud kell \d{1,2}:\d\d\. Jätkamiseks vajuta Uuenda\.$/,
  )
  await advance(page, 500, 100)
  await expect.poll(() => announcements(page)).toContain('Uuendamine on peatatud. Jätkamiseks vajuta Uuenda.')
  await expectNoSeriousA11yViolations(page)
})

test('failed without data: the stop headings stay, with nothing under them, and Uuenda stays', async ({ page }) => {
  await recordAnnouncements(page)
  await page.route(SIRI_URL, (route) => route.fulfill({ status: 503, body: 'down' }))
  await page.goto(BUSSIJAAM)
  await expect(page.locator('.update-status')).toHaveText(
    '7 peatust, kaugused bussijaamast, mitte sinu asukohast. Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.',
  )
  await expect(stopHeadings(page)).toHaveCount(7)
  await expect(page.locator('.departure-list, .empty-state')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Uuenda' })).toBeVisible()
  await expect
    .poll(() => announcements(page))
    .toEqual(['Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.'])
  await expectNoSeriousA11yViolations(page)
})

test('offline without data: the stop headings still say which stops are there', async ({ page, context }) => {
  // A routed request still answers while offline, so the mock aborts as a dead network does.
  await page.route(SIRI_URL, (route) => route.abort('internetdisconnected'))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
  await context.setOffline(true)
  await page.evaluate((path) => {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, BUSSIJAAM)
  await expect(page.locator('.update-status')).toHaveText(
    '7 peatust, kaugused bussijaamast, mitte sinu asukohast. Oled võrguühenduseta. Väljumised ilmuvad, kui ühendus taastub.',
  )
  await expect(stopHeadings(page)).toHaveCount(7)
  await expectNoSeriousA11yViolations(page)
  await context.setOffline(false)
})

test('the stop list failing keeps the place heading; "Proovi uuesti" brings the stops and focus to the heading', async ({
  page,
}) => {
  let stopsUp = false
  await page.route('**/stops.json', (route) => (stopsUp ? route.continue() : route.fulfill({ status: 503, body: 'down' })))
  await mockSiri(page, DEPARTURES)
  await page.goto(BUSSIJAAM)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tallinna bussijaam')
  await expect(page.getByText('Peatuste nimekirja ei õnnestunud laadida.')).toBeVisible()
  const retry = page.getByRole('button', { name: 'Proovi uuesti' })
  await expectNoSeriousA11yViolations(page)
  stopsUp = true
  await retry.click()
  await focusBody(page)
  await expect(stopHeadings(page)).toHaveCount(7)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})

test('an unknown place address lists the places; a place link opens that place with focus on its heading', async ({
  page,
}) => {
  const requests = recordRequests(page)
  await mockSiri(page, DEPARTURES)
  await page.goto('/place/tartu-bussijaam')
  await expect(page).toHaveTitle('Kohta ei leitud – Tallinna väljumised')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sellist kohta ei leitud. Vali koht loendist.')
  // The list has no name of its own: the heading directly before it says the same.
  const list = page.getByRole('main').getByRole('list')
  await expect(list).not.toHaveAttribute('aria-labelledby')
  await expect(list).not.toHaveAttribute('aria-label')
  await expect(list.getByRole('link')).toHaveText([
    'Tallinna bussijaam',
    'Balti jaam',
    'Ülemiste jaam',
    'Lennujaam',
    'Reisisadama A-terminal',
    'Reisisadama D-terminal',
    'Eesti Pimedate Liit',
    'Põhja-Eesti Pimedate Ühing',
  ])
  await expect(page.getByRole('status')).toHaveCount(0)
  await expectNoSeriousA11yViolations(page)
  expect(requests).toEqual([])
  await list.getByRole('link', { name: 'Lennujaam' }).click()
  await expect(page).toHaveURL(/\/place\/lennujaam$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Lennujaam' })).toBeFocused()
  await expect(page.locator('.update-status')).toHaveText(/^3 peatust, kaugused lennujaamast, mitte sinu asukohast\./)
})

test('a stop heading opens its stop page; Tagasi returns to the same heading, and the place announces once more', async ({
  page,
}) => {
  await mockSiri(page, DEPARTURES)
  await recordAnnouncements(page)
  await page.goto(BUSSIJAAM)
  await expect.poll(() => announcements(page)).toEqual(['Väljumised laaditud, 7 peatust.'])

  await page.getByRole('link', { name: TRAM_HEADING }).click()
  await expect(page).toHaveURL(/\/stop\/1264$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Bussijaam' })).toBeFocused()
  await expect(page).toHaveTitle('Bussijaam, suunas Kopli, Tondi – Tallinna väljumised')
  await expect.poll(async () => (await announcements(page)).length).toBe(2)

  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(/\/place\/bussijaam$/)
  await expect(page.getByRole('link', { name: TRAM_HEADING })).toBeFocused()
  await expect(page).toHaveTitle('Tallinna bussijaam – Tallinna väljumised')
  await expect.poll(async () => (await announcements(page)).at(-1)).toBe('Väljumised laaditud, 7 peatust.')
  const count = (await announcements(page)).length
  expect(count).toBe(3)

  // The browser's Back and Forward do the same.
  await page.goForward()
  await expect(page.getByRole('heading', { level: 1, name: 'Bussijaam' })).toBeFocused()
  await page.goBack()
  await expect(page.getByRole('link', { name: TRAM_HEADING })).toBeFocused()

  // A place opened cold has no page behind it in the app: Tagasi replaces it with the first screen.
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeFocused()
  await page.goBack()
  await expect(page).not.toHaveURL(/\/place\//)
})

test('keyboard only: Tagasi, Uuenda, the stop headings in order, then the footer; Enter opens a stop and Tagasi returns to it', async ({
  page,
}) => {
  await mockSiri(page, DEPARTURES)
  await page.goto(D_TERMINAL)
  await expect(page.locator('.departure-list')).toHaveCount(3)
  const order: string[] = []
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    order.push(await page.evaluate(() => (document.activeElement as HTMLElement).innerText.trim()))
  }
  expect(order).toEqual([
    'Tagasi',
    'Uuenda',
    'Reisisadama D-terminal, suunas Pelguranna, 130 meetrit, buss 66',
    'Reisisadama D-terminal, suunas Priisle, Tiskre, Laagri alevik, 130 meetrit, bussid 19, 25, 66',
    'Uus-Sadama, suunas Väike-Õismäe, Tiskre, Laagri alevik, 290 meetrit, bussid 8, 19, 25',
    'Kasutusjuhend',
  ])
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Uus-Sadama' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('link', { name: 'Tagasi' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('link', { name: /^Uus-Sadama/ })).toBeFocused()
  // Enter on Uuenda refreshes and keeps focus there.
  await page.getByRole('button', { name: 'Uuenda' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText('Väljumised uuendatud, 3 peatust.')
  await expect(page.getByRole('button', { name: 'Uuenda' })).toBeFocused()
})

test('at 320 pixels with 200 percent text: no sideways scrolling, nothing cut, targets at least 44 pixels', async ({ page }) => {
  await mockSiri(page, DEPARTURES)
  await page.setViewportSize({ width: 320, height: 640 })
  // Balti jaam has the longest headings: cut direction and line lists.
  await page.goto('/place/balti-jaam')
  await expect(page.locator('.departure-list')).toHaveCount(10)
  for (const large of [true, false]) {
    await page.evaluate((on) => {
      document.documentElement.style.fontSize = on ? '200%' : ''
    }, large)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, large ? '200 percent text' : 'default text').toBeLessThanOrEqual(0)
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('main a, main button')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width < 44 - 0.01 || r.height < 44 - 0.01)
        .map(({ el, r }) => `${el.textContent} ${r.width}x${r.height}`),
    )
    expect(small).toEqual([])
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll('.place-stop-heading, .place-stop-heading a')]
        .map((el) => getComputedStyle(el))
        .filter((cs) => cs.textOverflow === 'ellipsis' || cs.whiteSpace === 'nowrap' || ['hidden', 'clip'].includes(cs.overflowX)).length,
    )
    expect(cut).toBe(0)
  }
  await expectNoSeriousA11yViolations(page)
})
