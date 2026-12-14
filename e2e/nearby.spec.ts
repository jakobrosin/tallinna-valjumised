import { expect, test } from '@playwright/test'
import {
  CENTRAL_TALLINN,
  SEARCH_RESULTS,
  announcements,
  expectNoSeriousA11yViolations,
  mockSiri,
  openSearch,
  recordAnnouncements,
} from './helpers.ts'

test.use({ geolocation: CENTRAL_TALLINN, permissions: ['geolocation'] })

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test('nearby stops → stop details → back, with focus management', async ({ page }) => {
  await mockSiri(page)
  await recordAnnouncements(page)
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
  await expect(page).toHaveTitle(/Lähimad peatused/)
  await expectNoSeriousA11yViolations(page)

  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()

  const nearbyList = page.getByRole('list', { name: 'Lähimad peatused' })
  await expect(nearbyList).toBeVisible()
  const links = nearbyList.getByRole('link')
  await expect(links.first()).toBeVisible()
  const count = await links.count()
  // Every stop within 300 metres, and never fewer than eight here; e2e/nearby-count.spec.ts checks the rule exactly.
  expect(count).toBeGreaterThanOrEqual(8)

  // One element per stop: the label is the name, directions, distance in full and lines grouped
  // by mode; the visible parts say the same, line by line, and are hidden from assistive technology.
  // No middle dot, no coordinates or ids.
  const first = links.first()
  const stopName = (await first.locator('.stop-name').textContent()) ?? ''
  const visibleParts = await first.evaluate((a) =>
    [...a.querySelectorAll('.stop-link-parts > span')].map((p) => (p.textContent ?? '').trim()).join(', '),
  )
  const accessibleName = (await first.getAttribute('aria-label')) ?? ''
  // Label in Name: the label is exactly the visible parts in visible order.
  expect(accessibleName).toBe(visibleParts)
  await expect(first).toHaveAccessibleName(accessibleName)
  expect(accessibleName).not.toMatch(/ ,/)
  expect(accessibleName.startsWith(`${stopName}, `)).toBe(true)
  // The distance is the number and the unit only.
  expect(accessibleName).toMatch(/, \d+ meetrit|, \d,\d kilomeetrit/)
  expect(accessibleName).not.toContain('kaugusel')
  expect(accessibleName).not.toContain('·')
  expect(accessibleName).not.toMatch(/\d{2}\.\d{4}/)
  expect(accessibleName).toMatch(/(trammid?|trollid?|bussid?|liinid?) T?\d/)
  await expect(first.locator('.stop-link-parts')).toHaveAttribute('aria-hidden', 'true')
  await expect(first.locator('[aria-hidden="true"]')).toHaveCount(1)
  await expect(first.locator('.visually-hidden, .line-end-comma')).toHaveCount(0)
  await expect(page.getByText('Asukoht on ligikaudne')).toHaveCount(0)

  // Status announced politely, once; focus moved to the nearest stop.
  await expect(page.getByRole('status')).toHaveText(/^(\d+ lähedal asuvat peatust|1 lähedal asuv peatus) leitud\.$/)
  await expect(first).toBeFocused()
  await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
  await expectNoSeriousA11yViolations(page)

  // Open the first stop.
  await first.click()
  await expect(page).toHaveURL(/\/stop\/\w+/)
  const h1 = page.getByRole('heading', { level: 1 })
  await expect(h1).toHaveText(stopName)
  await expect(h1).toBeFocused()
  // At most two directions in the title.
  await expect(page).toHaveTitle(new RegExp(`^${escape(stopName)}(, suunas [^,–]+(, [^,–]+)?)? – Tallinna väljumised$`))
  // The stop name is the only heading; the list carries its name itself.
  await expect(page.getByRole('heading')).toHaveCount(1)

  // Identity and status in one paragraph after the heading.
  await expect(page.locator('.update-status')).toHaveText(/^(Suunas .+\. |\S.+\. )?Reaalajas\. Uuendatud just praegu\.$/)

  // Departures grouped and ordered by next arrival: tram T3 (45 s, "kohe") first.
  const list = page.getByRole('list', { name: 'Väljumised' })
  const items = list.getByRole('listitem')
  await expect(items).toHaveCount(3)
  // The visible block in source order: line box, mode word, destination, next time, following.
  await expect(items.nth(0).locator('[aria-hidden="true"]')).toHaveText(/^T3\s*Tramm\s*Kadriorg\s*kohe\s*hilisemat väljumist pole teada$/)
  await expect(items.nth(1).locator('[aria-hidden="true"]')).toHaveText(/^21\s*Buss\s*Landi\s*3 min\s*seejärel 17 min$/)
  await expect(items.nth(2)).toContainText(/kell \d{1,2}:\d\d/)
  await expect(items.nth(2)).not.toContainText(/kell 0\d:/)
  // The screen-reader sentence, one per row.
  await expect(items.nth(0).locator('.row-sentence')).toHaveText('Tramm T3 suunas Kadriorg, kohe, hilisemat väljumist pole teada.')
  await expect(items.nth(1).locator('.row-sentence')).toHaveText(
    'Buss 21 suunas Landi, 3 minuti pärast, seejärel 17 minuti pärast.',
  )
  await expect(items.nth(2).locator('.row-sentence')).toHaveText(/^Buss 42 suunas Kaubamaja, kell \d{1,2}:\d\d, hilisemat väljumist pole teada\.$/)
  await expectNoSeriousA11yViolations(page)

  // Opening the stop said the first departure once.
  await expect.poll(() => announcements(page).then((a) => a.at(-1))).toBe('Tramm T3 suunas Kadriorg, väljub kohe.')

  // Manual refresh names the first departure and keeps the list.
  await page.getByRole('button', { name: 'Uuenda' }).click()
  await expect(page.getByRole('status')).toHaveText('Tramm T3 suunas Kadriorg, väljub kohe. Uuendatud.')
  await expect(items).toHaveCount(3)

  // Back returns focus to the stop link that was activated.
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused()

  const said = await announcements(page)
  expect(said.filter((s) => s.endsWith('leitud.'))).toHaveLength(1)
  expect(said.filter((s) => s.startsWith('Tramm T3 suunas Kadriorg, väljub'))).toHaveLength(2)
})

test('the hidden departure sentence has the same box as its row (touch exploration itself is a device check)', async ({
  page,
}) => {
  await mockSiri(page)
  await page.goto('/stop/1013')
  const row = page.getByRole('list', { name: 'Väljumised' }).getByRole('listitem').first()
  await expect(row).toBeVisible()
  const rowBox = await row.boundingBox()
  const sentenceBox = await row.locator('.row-sentence').boundingBox()
  expect(rowBox && sentenceBox).toBeTruthy()
  expect(sentenceBox!.width).toBeGreaterThanOrEqual(rowBox!.width - 1)
  expect(sentenceBox!.height).toBeGreaterThanOrEqual(rowBox!.height - 1)
  // Invisible but still exposed to assistive technology, and it receives
  // pointer events so touch exploration lands on it and not on the hidden block.
  await expect(row.locator('.row-sentence')).toHaveCSS('opacity', '0')
  await expect(row.locator('.row-sentence')).toHaveCSS('pointer-events', 'auto')
})

test('browser back from a stop returns to the list', async ({ page }) => {
  await mockSiri(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  await page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first().click()
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toBeVisible()
})

test('Back returns focus to the search result that was activated, not the nearby copy of the same stop', async ({
  page,
}) => {
  await mockSiri(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  const nearbyFirst = page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()
  const name = (await nearbyFirst.locator('.stop-name').textContent()) ?? ''
  const id = await nearbyFirst.getAttribute('data-stop-id')
  await (await openSearch(page)).fill(name)
  const result = page.getByRole('list', SEARCH_RESULTS).locator(`a[data-stop-id="${id}"]`)
  await result.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(result).toBeFocused()
})
