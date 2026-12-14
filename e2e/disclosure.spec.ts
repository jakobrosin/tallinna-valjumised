/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import {
  CENTRAL_TALLINN,
  SEARCH_FIELD,
  SEARCH_RESULTS,
  SEARCH_TOGGLE,
  announcements,
  expectNoSeriousA11yViolations,
  focusBody,
  mockSiri,
  openSearch,
  recordAnnouncements,
  scriptGeolocation,
  searchField,
} from './helpers.ts'

/**
 * The first screen's structure: no skip link and no banner, so the
 * level-one heading is the first thing on the first screen (Back, then the
 * heading, on a stop page); search behind a disclosure button, "Otsi
 * peatust", above the nearby list; the location button says "Näita minule
 * lähimaid peatuseid" with no explanation paragraph before it; once a
 * position is known, a landmark sentence names the nearest stop.
 */

const LOCATE = { name: 'Näita minule lähimaid peatuseid' }
const LANDMARK = /^Lähim peatus .+, (umbes )?\d+(,\d)? (meetrit|kilomeetrit)\.$/

/** The direct children of each landmark in the accessibility tree, as aria-snapshot lines. */
async function tree(page: Page): Promise<string[]> {
  const yaml = await page.locator('body').ariaSnapshot()
  if (process.env.PRINT_TREE) console.log(`---- ${page.url()}\n${yaml}`)
  // Top-level nodes ("- main:") and their direct children ("  - heading ..."); deeper lines are details.
  return yaml.split('\n').filter((line) => /^(- |  - )/.test(line))
}

async function expectNoSkipLinkOrBanner(page: Page) {
  await expect(page.getByRole('banner')).toHaveCount(0)
  await expect(page.locator('header')).toHaveCount(0)
  await expect(page.locator('a[href^="#"]')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Liigu põhisisu juurde' })).toHaveCount(0)
}

test.describe('reading order', () => {
  test('first screen: the level-one heading is the first element, then the location button and the two disclosures', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toBeVisible()
    const lines = await tree(page)
    expect(lines[0]).toBe('- main:')
    expect(lines[1]).toBe('  - heading "Lähimad peatused" [level=1]')
    expect(lines[2]).toBe('  - button "Näita minule lähimaid peatuseid"')
    // Playwright writes a collapsed button without a state and an expanded one with [expanded];
    // aria-expanded itself is checked in the disclosure tests below.
    expect(lines[3]).toBe('  - button "Otsi peatust"')
    expect(lines[4]).toBe('  - button "Olulised kohad"')
    // The footer is the only thing after main: the link to the manual, then the app name and version.
    const footer = lines.findIndex((l) => l === '- contentinfo:')
    expect(footer).toBeGreaterThan(3)
    expect(lines[footer + 1]).toMatch(/^  - link "Kasutusjuhend"/)
    expect(lines[footer + 2]).toMatch(/^  - paragraph: Tallinna väljumised\. Versioon /)
    // No explanation paragraph before the button any more.
    await expect(page.getByText('Kasuta oma asukohta')).toHaveCount(0)
    await expectNoSkipLinkOrBanner(page)
  })

  test('first screen with the search open: the field, the hint, then the results', async ({ page }) => {
    await page.goto('/')
    await openSearch(page)
    let lines = await tree(page)
    expect(lines.slice(0, 4)).toEqual([
      '- main:',
      '  - heading "Lähimad peatused" [level=1]',
      '  - button "Näita minule lähimaid peatuseid"',
      '  - button "Otsi peatust" [expanded]',
    ])
    expect(lines[4]).toBe('  - search:')
    await searchField(page).fill('Kalev')
    await expect(page.getByRole('heading', { level: 2, name: / leitud$/ })).toBeVisible()
    lines = await tree(page)
    expect(lines[4]).toBe('  - search:')
  })

  test('stop page and stop placeholders: Back first, then the level-one heading', async ({ page }) => {
    await mockSiri(page)
    await page.goto('/stop/1013')
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    let lines = await tree(page)
    expect(lines[0]).toBe('- main:')
    expect(lines[1]).toMatch(/^  - link "Tagasi"/)
    expect(lines[2]).toBe('  - heading "Astri" [level=1]')
    await expectNoSkipLinkOrBanner(page)

    await page.goto('/stop/0')
    await expect(page.getByRole('heading', { level: 1, name: 'Sellist peatust ei leitud. Otsi peatust nime järgi.' })).toBeVisible()
    lines = await tree(page)
    expect(lines[1]).toMatch(/^  - link "Tagasi"/)
    expect(lines[2]).toBe('  - heading "Sellist peatust ei leitud. Otsi peatust nime järgi." [level=1]')
    await expectNoSkipLinkOrBanner(page)

    await page.route('**/stops.json', (route) => route.fulfill({ status: 503, body: 'down' }))
    await page.goto('/stop/1013')
    await expect(page.getByRole('button', { name: 'Proovi uuesti' })).toBeVisible()
    lines = await tree(page)
    expect(lines[1]).toMatch(/^  - link "Tagasi"/)
    expect(lines[2]).toBe('  - heading "Peatuste nimekirja ei õnnestunud laadida." [level=1]')
    await expectNoSkipLinkOrBanner(page)
  })

  test('the loading placeholder: Back, then "Laen"', async ({ page }) => {
    await page.route('**/stops.json', async (route) => {
      await new Promise((r) => setTimeout(r, 2000))
      await route.continue()
    })
    await page.goto('/stop/1013')
    await expect(page.getByRole('heading', { level: 1, name: 'Laen' })).toBeVisible()
    const lines = await tree(page)
    expect(lines[1]).toMatch(/^  - link "Tagasi"/)
    expect(lines[2]).toBe('  - heading "Laen" [level=1]')
    await expectNoSkipLinkOrBanner(page)
  })
})

test.describe('the search disclosure', () => {
  test('collapsed by default: aria-expanded false, the region hidden and empty, no field and no search landmark', async ({
    page,
  }) => {
    await page.goto('/')
    const toggle = page.getByRole('button', SEARCH_TOGGLE)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toHaveAttribute('type', 'button')
    const regionId = await toggle.getAttribute('aria-controls')
    expect(regionId).toBeTruthy()
    const region = page.locator(`[id="${regionId}"]`)
    await expect(region).toHaveCount(1)
    await expect(region).toBeHidden()
    await expect(region).toBeEmpty()
    await expect(page.getByRole('searchbox')).toHaveCount(0)
    await expect(page.getByRole('search')).toHaveCount(0)
    expect(await page.locator('body').ariaSnapshot()).not.toContain('Peatuse nimi')
    await expectNoSeriousA11yViolations(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousA11yViolations(page)
  })

  test('opening it moves focus into the field; the region holds the search landmark, the label and the hint', async ({
    page,
  }) => {
    await page.goto('/')
    const toggle = page.getByRole('button', SEARCH_TOGGLE)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const field = page.getByRole('search').getByRole('searchbox', SEARCH_FIELD)
    await expect(field).toBeFocused()
    const region = page.locator(`[id="${await toggle.getAttribute('aria-controls')}"]`)
    await expect(region).toBeVisible()
    await expect(region.getByRole('searchbox', SEARCH_FIELD)).toHaveCount(1)
    await expect(field).toHaveAccessibleDescription('Sisesta osa peatuse nimest, näiteks „Vabaduse“ või „tee“.')
    // The field follows the button directly in the Tab order.
    await page.keyboard.press('Shift+Tab')
    await expect(toggle).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(field).toBeFocused()
    await expectNoSeriousA11yViolations(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousA11yViolations(page)
  })

  test('WebKit-like: a click that leaves focus on the body still puts focus in the field', async ({ page }) => {
    await page.goto('/')
    await focusBody(page)
    await page.getByRole('button', SEARCH_TOGGLE).dispatchEvent('click')
    await expect(searchField(page)).toBeFocused()
  })

  test('Space and Enter work as on any button; closing keeps focus on the button and announces nothing', async ({
    page,
  }) => {
    await recordAnnouncements(page)
    await page.goto('/')
    const toggle = page.getByRole('button', SEARCH_TOGGLE)
    await toggle.focus()
    await page.keyboard.press('Space')
    await expect(searchField(page)).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(toggle).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toBeFocused()
    await expect(page.getByRole('searchbox')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(searchField(page)).toBeFocused()
    await page.waitForTimeout(1200)
    expect(await announcements(page)).toEqual([])
  })

  test('WebKit-like close: focus was in the field, the press left it there, and it lands on the button', async ({
    page,
  }) => {
    await page.goto('/')
    const field = await openSearch(page)
    await field.fill('Kalev')
    await expect(field).toBeFocused()
    const toggle = page.getByRole('button', SEARCH_TOGGLE)
    await toggle.dispatchEvent('click')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toBeFocused()
  })

  test('closing keeps the query; reopening shows the same search without repeating the count', async ({ page }) => {
    await recordAnnouncements(page)
    await page.goto('/')
    const field = await openSearch(page)
    await field.fill('Kalev')
    await expect(page.getByRole('status')).toHaveText(/^\d+ peatust? leitud\.$/)
    const heading = (await page.getByRole('heading', { level: 2, name: / leitud$/ }).textContent()) ?? ''
    await page.getByRole('button', SEARCH_TOGGLE).click()
    await expect(page.getByRole('list', SEARCH_RESULTS)).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: / leitud$/ })).toHaveCount(0)
    await page.getByRole('button', SEARCH_TOGGLE).click()
    await expect(searchField(page)).toBeFocused()
    await expect(searchField(page)).toHaveValue('Kalev')
    await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible()
    await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeVisible()
    await page.waitForTimeout(1500)
    expect(await announcements(page)).toHaveLength(1)
  })

  test('nothing is announced while collapsed: a count still waiting when it closes is never spoken', async ({
    page,
  }) => {
    await recordAnnouncements(page)
    await page.goto('/')
    const field = await openSearch(page)
    await field.fill('Kalev')
    // Close before the 800 ms pause has passed.
    await page.getByRole('button', SEARCH_TOGGLE).click()
    await page.waitForTimeout(2000)
    expect(await announcements(page)).toEqual([])
    // Reopening is the person's own action: the count for the text in the field follows once.
    await page.getByRole('button', SEARCH_TOGGLE).click()
    await expect.poll(() => announcements(page)).toEqual([expect.stringMatching(/^\d+ peatust? leitud\.$/)])
  })

  test('open state and query survive a visit to a stop; Back puts focus on the activated result', async ({ page }) => {
    await mockSiri(page)
    await page.goto('/')
    await (await openSearch(page)).fill('Kalev')
    const result = page.getByRole('list', SEARCH_RESULTS).getByRole('link').nth(1)
    const id = await result.getAttribute('data-stop-id')
    await result.click()
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'true')
    await expect(searchField(page)).toHaveValue('Kalev')
    await expect(page.locator(`a[data-list="search"][data-stop-id="${id}"]`)).toBeFocused()
    await expectNoSeriousA11yViolations(page)
  })

  test('a search opened then closed stays closed after a visit to a nearby stop', async ({ page }) => {
    await mockSiri(page)
    await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 20 }])
    await page.goto('/')
    await page.getByRole('button', LOCATE).click()
    const first = page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()
    await expect(first).toBeFocused()
    await (await openSearch(page)).fill('Kalev')
    await page.getByRole('button', SEARCH_TOGGLE).click()
    await first.click()
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await page.goBack()
    await expect(first).toBeFocused()
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('button', SEARCH_TOGGLE).click()
    await expect(searchField(page)).toHaveValue('Kalev')
  })

  test('the first location still moves focus to the nearest stop link, past the closed disclosure; the count is announced', async ({
    page,
  }) => {
    await recordAnnouncements(page)
    await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 20 }])
    await page.goto('/')
    await page.getByRole('button', LOCATE).click()
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused()
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'false')
    // Twelve stops are within 300 metres of Vabaduse väljak, so all twelve are listed.
    await expect.poll(() => announcements(page)).toEqual(['12 lähedal asuvat peatust leitud.'])
  })

  test('stop list failed: "Proovi uuesti" stays before the disclosure, which still opens and reports the failure once', async ({
    page,
  }) => {
    await page.route('**/stops.json', (route) => route.fulfill({ status: 503, body: 'down' }))
    await recordAnnouncements(page)
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Proovi uuesti' })).toBeVisible()
    const lines = await tree(page)
    const retryAt = lines.findIndex((l) => l === '  - button "Proovi uuesti"')
    const toggleAt = lines.findIndex((l) => l.startsWith('  - button "Otsi peatust"'))
    expect(retryAt).toBeGreaterThan(0)
    expect(toggleAt).toBeGreaterThan(retryAt)
    const field = await openSearch(page)
    await field.fill('Kalev')
    await expect.poll(() => announcements(page)).toEqual(['Peatuste nimekirja ei õnnestunud laadida.'])
    await expect(page.getByRole('list', SEARCH_RESULTS)).toHaveCount(0)
    await expectNoSeriousA11yViolations(page)
  })
})

test.describe('Escape closes the open search', () => {
  /** Opens the search, types "Kalev" and waits for its one count announcement. */
  async function openWithKalev(page: Page) {
    await recordAnnouncements(page)
    await page.goto('/')
    const field = await openSearch(page)
    await field.fill('Kalev')
    await expect.poll(() => announcements(page)).toHaveLength(1)
    return field
  }

  /** Closed as by the button: collapsed, focus on it, no field, nothing more announced, the text back on reopening. */
  async function expectClosedKeepingText(page: Page) {
    const toggle = page.getByRole('button', SEARCH_TOGGLE)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toBeFocused()
    await expect(page.getByRole('searchbox')).toHaveCount(0)
    await expect(page.getByRole('search')).toHaveCount(0)
    await page.waitForTimeout(1200)
    expect(await announcements(page)).toHaveLength(1)
    await page.keyboard.press('Enter')
    await expect(searchField(page)).toBeFocused()
    await expect(searchField(page)).toHaveValue('Kalev')
    await page.waitForTimeout(1200)
    expect(await announcements(page)).toHaveLength(1)
  }

  test('from the field: the text is kept (Chromium would clear it), focus on the button', async ({ page }) => {
    const field = await openWithKalev(page)
    await expect(field).toBeFocused()
    await page.keyboard.press('Escape')
    await expectClosedKeepingText(page)
  })

  test('from a result link', async ({ page }) => {
    await openWithKalev(page)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expectClosedKeepingText(page)
  })

  test('from the expanded button', async ({ page }) => {
    await openWithKalev(page)
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('button', SEARCH_TOGGLE)).toBeFocused()
    await page.keyboard.press('Escape')
    await expectClosedKeepingText(page)
  })

  test('changes nothing while collapsed, or with focus outside the disclosure', async ({ page }) => {
    await recordAnnouncements(page)
    await page.goto('/')
    const toggle = page.getByRole('button', SEARCH_TOGGLE)
    await toggle.focus()
    await page.keyboard.press('Escape')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toBeFocused()
    await (await openSearch(page)).fill('Kalev')
    await page.getByRole('button', LOCATE).focus()
    await page.keyboard.press('Escape')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('button', LOCATE)).toBeFocused()
    await expect(searchField(page)).toHaveValue('Kalev')
    await expectNoSeriousA11yViolations(page)
  })
})

test.describe('the landmark sentence', () => {
  test('absent before a location; after it, a paragraph between the heading and the button, never announced', async ({
    page,
  }) => {
    await mockSiri(page)
    await recordAnnouncements(page)
    await scriptGeolocation(page, [{ latitude: 59.4373, longitude: 24.7581, accuracy: 20 }])
    await page.goto('/')
    await expect(page.getByRole('button', LOCATE)).toBeVisible()
    await expect(page.getByText(/^Lähim peatus /)).toHaveCount(0)
    await page.getByRole('button', LOCATE).click()
    const first = page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()
    await expect(first).toBeFocused()
    const landmark = page.getByText(/^Lähim peatus /)
    await expect(landmark).toHaveText(LANDMARK)
    // The same stop and distance as the first link.
    const name = (await first.locator('.stop-name').textContent()) ?? ''
    const distance = (await first.locator('.stop-distance').textContent()) ?? ''
    await expect(landmark).toHaveText(`Lähim peatus ${name}, ${distance}.`)
    const lines = await tree(page)
    expect(lines.slice(0, 5)).toEqual([
      '- main:',
      '  - heading "Lähimad peatused" [level=1]',
      `  - paragraph: Lähim peatus ${name}, ${distance}.`,
      '  - button "Uuenda asukohta"',
      '  - button "Otsi peatust"',
    ])
    // Not in a live region, and the announcements are what they were.
    expect(await landmark.evaluate((el) => el.closest('[role="status"], [aria-live]') === null)).toBe(true)
    await page.waitForTimeout(1200)
    // 28 stops are within 300 metres of this point beside Hobujaama.
    expect(await announcements(page)).toEqual(['28 lähedal asuvat peatust leitud.'])
    await expectNoSeriousA11yViolations(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousA11yViolations(page)
  })

  test('approximate position: "umbes" and 100 metre rounding; a failed update keeps it', async ({ page }) => {
    await scriptGeolocation(page, [{ latitude: 59.4373, longitude: 24.7581, accuracy: 900 }, { error: 2 }])
    await page.goto('/')
    await page.getByRole('button', LOCATE).click()
    const landmark = page.getByText(/^Lähim peatus /)
    await expect(landmark).toHaveText(/^Lähim peatus Hobujaama, umbes \d00 meetrit\.$/)
    const before = await landmark.textContent()
    await page.getByRole('button', { name: 'Uuenda asukohta' }).click()
    await expect(page.getByRole('status')).toHaveText(/Asukohta ei õnnestunud uuendada/)
    await expect(landmark).toHaveText(before ?? '')
  })

  test('absent when nothing is within the radius, and while the stop list is still loading', async ({ page }) => {
    await page.route('**/stops.json', async (route) => {
      await new Promise((r) => setTimeout(r, 1500))
      await route.continue()
    })
    await scriptGeolocation(page, [{ latitude: 59.0, longitude: 23.0, accuracy: 20 }])
    await page.goto('/')
    await page.getByRole('button', LOCATE).click()
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    await expect(page.getByText(/^Lähim peatus /)).toHaveCount(0)
    await expect(page.getByText('Sinu lähedal peatusi ei leitud. Otsi peatust või vali oluline koht.').first()).toBeVisible({
      timeout: 5000,
    })
    await expect(page.getByText(/^Lähim peatus /)).toHaveCount(0)
  })

  test('a position that arrives before the stop list: the sentence appears with the list, not before', async ({ page }) => {
    await page.route('**/stops.json', async (route) => {
      await new Promise((r) => setTimeout(r, 1500))
      await route.continue()
    })
    await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 20 }])
    await page.goto('/')
    await page.getByRole('button', LOCATE).click()
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toHaveCount(0)
    await expect(page.getByText(/^Lähim peatus /)).toHaveCount(0)
    await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toBeVisible({ timeout: 5000 })
    await expect(page.getByText(/^Lähim peatus /)).toHaveText(LANDMARK)
  })
})
