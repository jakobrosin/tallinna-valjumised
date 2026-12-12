import { expect, test } from '@playwright/test'
import {
  SIRI_URL,
  announcements,
  expectNoSeriousA11yViolations,
  recordAnnouncements,
  siriBody,
  type MockDeparture,
} from './helpers.ts'

/**
 * Stale data with Playwright's clock: the first response succeeds, every
 * later poll fails, and the page clock is run forward. Only the page's
 * timers and Date are faked; the network answers in real time, so the test
 * waits for each rendered state rather than counting polls.
 */
async function liveThenFailing(page: import('@playwright/test').Page, departures: MockDeparture[]) {
  let fail = false
  await page.route(SIRI_URL, (route) => {
    if (fail) return route.fulfill({ status: 503, body: 'down' })
    return route.fulfill({ status: 200, contentType: 'text/plain; charset=UTF-8', body: siriBody('1013', departures) })
  })
  await recordAnnouncements(page)
  await page.clock.install()
  await page.goto('/stop/1013')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  fail = true
}

test('after 45 seconds without data the rows stop counting and say they are stale; announced once', async ({
  page,
}) => {
  await liveThenFailing(page, [
    { line: '21', destination: 'Landi', inSeconds: 300 },
    { line: '21', destination: 'Landi', inSeconds: 1140 },
  ])
  const status = page.locator('.update-status')
  await expect(status).toHaveText(/Reaalajas\. Uuendatud just praegu\.$/)

  await page.clock.runFor(50_000)
  await expect(status).toHaveText(/Andmed on aegunud\. Uuendatud kell \d{1,2}:\d\d\.$/)
  await page.clock.runFor(500)
  await expect(page.getByRole('status')).toHaveText('Reaalajas andmed pole enam saadaval.')

  const row = page.getByRole('list', { name: 'Väljumised' }).getByRole('listitem').first()
  await expect(row.locator('.row-sentence')).toHaveText(
    /^Aegunud\. Buss 21 suunas Landi, plaani järgi kell \d{1,2}:\d\d, seejärel kell \d{1,2}:\d\d\.$/,
  )
  await expect(row.locator('.departure-times')).toHaveText(/^Aegunud\. Plaani järgi kell \d{1,2}:\d\d,\s*seejärel kell \d{1,2}:\d\d$/)
  const frozen = await row.locator('.row-sentence').textContent()
  await expectNoSeriousA11yViolations(page)

  // A minute later nothing counts down and nothing more is announced.
  await page.clock.runFor(60_000)
  await expect(row.locator('.row-sentence')).toHaveText(frozen ?? '')
  // The open announcement when the page loaded, then the loss, once.
  expect(await announcements(page)).toEqual([
    'Buss 21 suunas Landi, väljub 5 minuti pärast.',
    'Reaalajas andmed pole enam saadaval.',
  ])
})

test('when every last known departure has passed, the list gives way to a paragraph that says so', async ({ page }) => {
  await liveThenFailing(page, [{ line: '21', destination: 'Landi', inSeconds: 120 }])
  await page.clock.runFor(50_000)
  await expect(page.locator('.update-status')).toHaveText(/Andmed on aegunud\./)
  await page.clock.runFor(2 * 60_000)
  await expect(page.getByText('Viimati teada olnud väljumised on juba möödas.')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Väljumised' })).toHaveCount(0)
  await expect(page.getByText('Lähiajal väljumisi ei ole.')).toHaveCount(0)
  await expectNoSeriousA11yViolations(page)
})
