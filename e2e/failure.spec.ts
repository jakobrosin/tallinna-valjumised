import { expect, test } from '@playwright/test'
import {
  DEFAULT_DEPARTURES,
  SEARCH_RESULTS,
  SIRI_URL,
  announcements,
  expectNoSeriousA11yViolations,
  focusBody,
  mockSiri,
  openSearch,
  recordAnnouncements,
  siriBody,
} from './helpers.ts'

test('service error shows a clear unavailable state with Refresh', async ({ page }) => {
  await page.route(SIRI_URL, (route) => route.fulfill({ status: 503, body: 'down' }))
  await page.goto('/stop/1013')
  await expect(page.getByRole('heading', { level: 1 })).not.toBeEmpty()
  // Says what happens next (decision D6).
  await expect(page.locator('.update-status')).toHaveText(
    /Reaalajas väljumised pole praegu saadaval\. Proovin automaatselt uuesti\.$/,
  )
  await expect(page.getByRole('button', { name: 'Uuenda' })).toBeVisible()
  await expectNoSeriousA11yViolations(page)
})

test('HTML instead of data is rejected, not rendered', async ({ page }) => {
  await page.route(SIRI_URL, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body><h1>Oops</h1></body></html>' }),
  )
  await page.goto('/stop/1013')
  await expect(page.locator('.update-status')).toContainText('Reaalajas väljumised pole praegu saadaval.')
  await expect(page.getByRole('heading', { name: 'Oops' })).toHaveCount(0)
})

test('no upcoming departures (a header-only body, read as zero departures) is stated explicitly', async ({ page }) => {
  await mockSiri(page, [])
  await recordAnnouncements(page)
  await page.goto('/stop/1013')
  await expect(page.locator('.empty-state')).toHaveText('Lähiajal väljumisi ei ole.')
  await expect(page.locator('.update-status')).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)
  await expect(page.getByRole('button', { name: 'Uuenda' })).toBeVisible()
  // The open announcement says it too (decision D2).
  await expect.poll(() => announcements(page)).toEqual(['Lähiajal väljumisi ei ole.'])
  await expectNoSeriousA11yViolations(page)
})

test('an unknown stop id in the list is a proper page with title, heading and Back', async ({ page }) => {
  await mockSiri(page, [])
  await page.goto('/stop/000000')
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sellist peatust ei leitud. Otsi peatust nime järgi.' }),
  ).toBeVisible()
  await expect(page).toHaveTitle(/Peatust ei leitud/)
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})

test('a failed refresh keeps the data, reports the failure, and is not a state change', async ({ page }) => {
  let fail = false
  await page.route(SIRI_URL, (route) => {
    if (fail) return route.fulfill({ status: 500, body: 'x' })
    return route.fulfill({ status: 200, body: siriBody('1013', [{ line: '21', destination: 'Landi', inSeconds: 300 }]) })
  })
  await page.goto('/stop/1013')
  const times = page.getByRole('list', { name: 'Väljumised' }).locator('.departure-times')
  await expect(times).toHaveText(/^5 min/)
  fail = true
  await page.getByRole('button', { name: 'Uuenda' }).click()
  await expect(page.getByRole('status').last()).toHaveText('Uuendamine ebaõnnestus. Näitan viimati saadud andmeid.')
  // The state word leads; one failed poll is not a state change (decision D6).
  await expect(page.locator('.update-status')).toHaveText(
    /Reaalajas\. Uuendatud just praegu\. Viimane katse ebaõnnestus\.$/,
  )
  await expect(page.getByText(/aegunud/i)).toHaveCount(0)
  await expect(times).toHaveText(/^5 min/)
  // Recovery is silent: no "restored" because nothing was lost.
  fail = false
  await page.getByRole('button', { name: 'Uuenda' }).click()
  await expect(page.getByRole('status').last()).toHaveText('Buss 21 suunas Landi, väljub 5 minuti pärast. Uuendatud.')
})

test('a first load that fails announces the unavailable state once', async ({ page }) => {
  await page.route(SIRI_URL, (route) => route.fulfill({ status: 500, body: 'x' }))
  await recordAnnouncements(page)
  await page.goto('/stop/1013')
  await expect(page.getByRole('status').last()).toHaveText(
    'Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.',
  )
  await page.waitForTimeout(500)
  expect(await announcements(page)).toEqual(['Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.'])
})

test('after a failed first load, the first departures that arrive get the open sentence (decision D2)', async ({ page }) => {
  let fail = true
  await page.route(SIRI_URL, (route) => {
    if (fail) return route.fulfill({ status: 500, body: 'x' })
    return route.fulfill({ status: 200, body: siriBody('1013', [{ line: '21', destination: 'Landi', inSeconds: 300 }]) })
  })
  await recordAnnouncements(page)
  await page.goto('/stop/1013')
  await expect(page.getByRole('status')).toHaveText(/Proovin automaatselt uuesti\.$/)
  fail = false
  // The next automatic poll, 15 seconds later (first back-off step, give or take 10 percent), brings data.
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible({ timeout: 20_000 })
  await expect
    .poll(() => announcements(page), { timeout: 5000 })
    .toEqual([
      'Reaalajas väljumised pole praegu saadaval. Proovin automaatselt uuesti.',
      'Buss 21 suunas Landi, väljub 5 minuti pärast.',
    ])
})

test('offline with data: the last update time stays, rows turn stale, Refresh tries and explains itself', async ({
  page,
  context,
}) => {
  // A routed request still answers while the context is offline, so the mock decides whether the network works.
  let reachable = true
  await page.route(SIRI_URL, (route) => {
    if (!reachable) return route.abort('internetdisconnected')
    const liveId = new URL(route.request().url()).searchParams.get('stopid') ?? ''
    return route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: siriBody(liveId, DEFAULT_DEPARTURES) })
  })
  await recordAnnouncements(page)
  await page.goto('/stop/1013')
  const list = page.getByRole('list', { name: 'Väljumised' })
  await expect(list).toBeVisible()
  const open = 'Tramm 3 suunas Kadriorg, väljub kohe.'
  await expect.poll(() => announcements(page)).toEqual([open])
  reachable = false
  await context.setOffline(true)
  // Shown at once.
  await expect(page.locator('.update-status')).toHaveText(
    /Oled võrguühenduseta\. Andmed on aegunud\. Uuendatud kell \d{1,2}:\d\d\.$/,
  )
  await expect(list.locator('.row-sentence').first()).toHaveText(/^Aegunud\. Tramm 3 suunas Kadriorg, plaani järgi kell \d{1,2}:\d\d, /)
  await expect(list.locator('.departure-times').first()).toHaveText(/^Aegunud\. Plaani järgi kell \d{1,2}:\d\d,/)
  // Announced only once it has lasted about 5 seconds (plan item 2.2).
  await page.waitForTimeout(3500)
  expect(await announcements(page)).toEqual([open])
  await expect(page.getByRole('status')).toHaveText('Reaalajas andmed pole enam saadaval.', { timeout: 5000 })
  await expectNoSeriousA11yViolations(page)
  const refresh = page.getByRole('button', { name: 'Uuenda' })
  await refresh.click()
  await expect(page.getByRole('status')).toHaveText('Oled võrguühenduseta. Väljumisi ei saa praegu uuendada.')
  await expect(refresh).toBeFocused()

  // The browser still says offline, but the network works again: Refresh tries anyway, and the
  // success brings back the live form (plan item 2.1).
  reachable = true
  await refresh.click()
  await expect(page.getByRole('status')).toHaveText('Tramm 3 suunas Kadriorg, väljub kohe. Uuendatud.')
  await expect(page.locator('.update-status')).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)
  await expect(list.locator('.row-sentence').first()).toHaveText(/^Tramm 3 suunas Kadriorg, kohe/)
  await context.setOffline(false)
  await page.waitForTimeout(500)
  expect(await announcements(page)).toEqual([
    open,
    'Reaalajas andmed pole enam saadaval.',
    'Oled võrguühenduseta. Väljumisi ei saa praegu uuendada.',
    'Tramm 3 suunas Kadriorg, väljub kohe. Uuendatud.',
  ])
})

test('offline without data is explained', async ({ page, context }) => {
  // No mock of the live endpoint: a mocked route would still answer while offline.
  await page.goto('/')
  // Search works offline once the stop list is loaded; open a stop from the results while offline.
  await (await openSearch(page)).fill('Vabaduse')
  const result = page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()
  await expect(result).toBeVisible()
  await context.setOffline(true)
  await result.click()
  await expect(page.locator('.update-status')).toHaveText(
    /Oled võrguühenduseta\. Väljumised ilmuvad, kui ühendus taastub\.$/,
  )
  await expect(page.getByRole('list', { name: 'Väljumised' })).toHaveCount(0)
  await expectNoSeriousA11yViolations(page)
  await context.setOffline(false)
})

test('untrusted destination text is rendered as text, not HTML', async ({ page }) => {
  await page.route(SIRI_URL, (route) =>
    route.fulfill({
      status: 200,
      body: siriBody('1013', [{ line: '1', destination: '<img src=x onerror=alert(1)>', inSeconds: 120 }]),
    }),
  )
  await page.goto('/stop/1013')
  await expect(page.locator('.departure-destination')).toHaveText('<img src=x onerror=alert(1)>')
  await expect(page.locator('.row-sentence')).toContainText('<img src=x onerror=alert(1)>')
  await expect(page.locator('img')).toHaveCount(0)
})

/** Fails every stop list request while `failing()` says so, then lets it through. */
async function flakyStops(page: import('@playwright/test').Page, failing: () => boolean) {
  await page.route('**/stops.json', (route) => (failing() ? route.fulfill({ status: 503, body: 'down' }) : route.continue()))
}

test('stop list failed on the first screen: the sentence, a real "Proovi uuesti" button, one outcome per press (decision D6)', async ({
  page,
}) => {
  let failing = true
  await flakyStops(page, () => failing)
  await recordAnnouncements(page)
  await page.goto('/')
  await expect(page.locator('.inline-error')).toHaveText('Peatuste nimekirja ei õnnestunud laadida.')
  await expect(page.getByText(/Proovi lehte/)).toHaveCount(0)
  const retry = page.getByRole('button', { name: 'Proovi uuesti' })
  await expect(retry).toBeVisible()
  await expectNoSeriousA11yViolations(page)

  // Still failing: said once, focus stays on the button, which is never disabled.
  await retry.click()
  await expect(page.getByRole('status')).toHaveText('Peatuste nimekirja ei õnnestunud laadida.')
  await expect(retry).toBeFocused()
  await expect(retry).toBeEnabled()
  expect(await announcements(page)).toEqual(['Peatuste nimekirja ei õnnestunud laadida.'])

  // Now it loads: the failure and the button go, focus moves to the location button, and that is said once.
  failing = false
  await retry.click()
  await expect(page.getByRole('status')).toHaveText('Peatuste nimekiri laaditud.')
  await expect(retry).toHaveCount(0)
  await expect(page.locator('.inline-error')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeFocused()
  await (await openSearch(page)).fill('Kalev')
  await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeVisible()
  expect(await announcements(page)).toEqual(['Peatuste nimekirja ei õnnestunud laadida.', 'Peatuste nimekiri laaditud.'])
})

test('stop list failed on a stop address: "Proovi uuesti" there too, and success opens the stop with focus on its heading', async ({
  page,
}) => {
  let failing = true
  await flakyStops(page, () => failing)
  await mockSiri(page)
  await recordAnnouncements(page)
  await page.goto('/stop/1013')
  await expect(page.getByRole('heading', { level: 1, name: 'Peatuste nimekirja ei õnnestunud laadida.' })).toBeVisible()
  await expect(page).toHaveTitle('Viga – Tallinna väljumised')
  const retry = page.getByRole('button', { name: 'Proovi uuesti' })
  await expectNoSeriousA11yViolations(page)
  await retry.click()
  await expect(page.getByRole('status')).toHaveText('Peatuste nimekirja ei õnnestunud laadida.')
  await expect(retry).toBeFocused()
  failing = false
  await retry.click()
  const h1 = page.getByRole('heading', { level: 1 })
  // Stop 1013 in the committed list.
  await expect(h1).toHaveText('Astri')
  await expect(h1).toBeFocused()
  await expect(page).toHaveTitle(/^Astri/)
  await expect
    .poll(() => announcements(page))
    .toEqual(['Peatuste nimekirja ei õnnestunud laadida.', 'Tramm 3 suunas Kadriorg, väljub kohe.'])
})

/** Fails every stop list request while `failing()` says so; once it lets one through, that one is held back `delayMs`. */
async function flakySlowStops(page: import('@playwright/test').Page, failing: () => boolean, delayMs: number) {
  await page.route('**/stops.json', async (route) => {
    if (failing()) return route.fulfill({ status: 503, body: 'down' })
    await new Promise((r) => setTimeout(r, delayMs))
    return route.continue()
  })
}

// WebKit does not focus a button on click or tap; Chromium does. These imitate WebKit by clicking
// without focusing (dispatchEvent) while the active element is the body.
test.describe('"Proovi uuesti" with focus left on the body (WebKit-like)', () => {
  test('first screen: success still moves focus to the location button', async ({ page }) => {
    let failing = true
    await flakyStops(page, () => failing)
    await page.goto('/')
    const retry = page.getByRole('button', { name: 'Proovi uuesti' })
    await expect(retry).toBeVisible()
    failing = false
    await focusBody(page)
    await retry.dispatchEvent('click')
    await expect(retry).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeFocused()
    await expect(page.getByRole('status')).toHaveText('Peatuste nimekiri laaditud.')
  })

  test('first screen: focus moved to the search field before the list arrived stays there', async ({ page }) => {
    let failing = true
    await flakySlowStops(page, () => failing, 1500)
    await page.goto('/')
    const retry = page.getByRole('button', { name: 'Proovi uuesti' })
    await expect(retry).toBeVisible()
    failing = false
    await focusBody(page)
    await retry.dispatchEvent('click')
    const search = await openSearch(page)
    await expect(retry).toHaveCount(0, { timeout: 5000 })
    await page.waitForTimeout(300)
    await expect(search).toBeFocused()
  })

  test('stop address: success still moves focus to the stop heading', async ({ page }) => {
    let failing = true
    await flakyStops(page, () => failing)
    await mockSiri(page)
    await page.goto('/stop/1013')
    const retry = page.getByRole('button', { name: 'Proovi uuesti' })
    await expect(retry).toBeVisible()
    failing = false
    await focusBody(page)
    await retry.dispatchEvent('click')
    const h1 = page.getByRole('heading', { level: 1 })
    await expect(h1).toHaveText('Astri')
    await expect(h1).toBeFocused()
  })

  test('stop address: focus moved to Back before the list arrived goes to the new heading, not the body', async ({ page }) => {
    let failing = true
    await flakySlowStops(page, () => failing, 1500)
    await mockSiri(page)
    await page.goto('/stop/1013')
    const retry = page.getByRole('button', { name: 'Proovi uuesti' })
    await expect(retry).toBeVisible()
    failing = false
    await focusBody(page)
    await retry.dispatchEvent('click')
    // Moving on cancels the press, but Back is replaced with the placeholder, so focus that was inside
    // main goes to the real page's heading rather than falling to the body (nothing outside main is
    // focusable since the skip link went, 12 December 2026).
    await page.getByRole('link', { name: 'Tagasi' }).focus()
    const h1 = page.getByRole('heading', { level: 1 })
    await expect(h1).toHaveText('Astri', { timeout: 5000 })
    await expect(h1).toBeFocused()
  })
})
