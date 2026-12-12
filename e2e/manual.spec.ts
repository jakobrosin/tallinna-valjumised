/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { SIRI_URL, announcements, focusBody, mockSiri, recordAnnouncements } from './helpers.ts'

/**
 * The user manual (Jakob, 12 December 2026): a third page at /juhend,
 * reached by the link "Kasutusjuhend" first in the footer of every other
 * screen. Its text is the part of README.md between the markers, put in the
 * bundle at build time. The page has the Back link, the level-one heading
 * "Kasutusjuhend" and the manual's sections as level-two headings; no
 * status region, no timers, nothing announced. Chromium only (see
 * e2e/helpers.ts).
 */

const MANUAL_LINK = { name: 'Kasutusjuhend' }
const TITLE = 'Kasutusjuhend – Tallinna väljumised'
const SECTIONS = [
  'Kuidas leida lähimad peatused',
  'Kuidas otsida peatust nime järgi',
  'Kuidas vaadata, millal buss tuleb',
  'Mida sõnad väljumiste juures tähendavad',
  'Kuidas lisada rakendus iPhone’i avakuvale',
  'Kuidas lisada rakendus Androidi telefoni avakuvale',
  'Kui midagi ei tööta',
  'Kasutamine ekraanilugejaga',
  'Sinu andmed',
]
const VERSION = /^Tallinna väljumised\. Versioon /

/** The direct children of each landmark in the accessibility tree, as aria-snapshot lines. */
async function tree(page: Page): Promise<string[]> {
  const yaml = await page.locator('body').ariaSnapshot()
  return yaml.split('\n').filter((line) => /^(- |  - )/.test(line))
}

/** The footer's direct children: the link "Kasutusjuhend", then the name and version. */
async function expectFooterWithLink(page: Page) {
  const lines = await tree(page)
  const footer = lines.indexOf('- contentinfo:')
  expect(footer).toBeGreaterThan(0)
  expect(lines[footer + 1]).toMatch(/^ {2}- link "Kasutusjuhend"/)
  expect(lines[footer + 2]).toMatch(/^ {2}- paragraph: Tallinna väljumised\. Versioon /)
  expect(lines).toHaveLength(footer + 3)
  const link = page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)
  await expect(link).toHaveAttribute('href', '/juhend')
  const box = await link.boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(44)
}

async function expectManualPage(page: Page) {
  await expect(page).toHaveURL(/\/juhend$/)
  await expect(page).toHaveTitle(TITLE)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kasutusjuhend')
  // One h1, then the sections as level-two headings in order, nothing deeper.
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(SECTIONS)
  expect(await page.locator('h3, h4, h5, h6').count()).toBe(0)
  // No status region and no link to itself in the footer.
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page.locator('[aria-live]')).toHaveCount(0)
  await expect(page.getByRole('contentinfo').getByRole('link')).toHaveCount(0)
  await expect(page.getByRole('contentinfo')).toHaveText(VERSION)
}

test.describe('footer link "Kasutusjuhend"', () => {
  test('is first in the footer of the first screen and of a stop page, at least 44 pixels tall', async ({ page }) => {
    await mockSiri(page)
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Otsi peatust' })).toBeVisible()
    await expectFooterWithLink(page)
    await page.goto('/stop/1013')
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await expectFooterWithLink(page)
  })
})

test.describe('the manual page', () => {
  test('opens from the first screen with focus on its heading; Back returns focus to the footer link', async ({ page }) => {
    await recordAnnouncements(page)
    await page.goto('/')
    await page.getByRole('contentinfo').getByRole('link', MANUAL_LINK).click()
    await expectManualPage(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeFocused()

    const lines = await tree(page)
    expect(lines[0]).toBe('- main:')
    expect(lines[1]).toMatch(/^ {2}- link "Tagasi"/)
    expect(lines[2]).toBe('  - heading "Kasutusjuhend" [level=1]')
    expect(lines[3]).toMatch(/^ {2}- paragraph: Tallinna väljumised näitab/)
    expect(lines.at(-2)).toBe('- contentinfo:')
    expect(lines.at(-1)).toMatch(/^ {2}- paragraph: Tallinna väljumised\. Versioon /)

    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeVisible()
    await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeFocused()
    expect(await announcements(page)).toEqual([])
  })

  test('renders the manual\'s lists as real lists and its text as text', async ({ page }) => {
    await page.goto('/juhend')
    const main = page.getByRole('main')
    // Ordered lists in five sections, unordered in the rest; every one has items.
    expect(await main.locator('ol').count()).toBe(5)
    expect(await main.locator('ul').count()).toBeGreaterThan(5)
    await expect(main.locator('ol').first().getByRole('listitem')).toHaveCount(3)
    await expect(main.getByText('Lähim peatus Hobujaama, 60 meetrit.', { exact: false })).toBeVisible()
    await expect(main.getByText('Klaviatuuril sulgeb otsingu ka klahv Esc.', { exact: false })).toBeVisible()
    // Nothing of the contributor documentation reached the page.
    await expect(main.getByText('Arendajale')).toHaveCount(0)
    await expect(main.getByText('npm run')).toHaveCount(0)
    // Text only: no element the manual's markdown could have produced besides these.
    const tags = await main.evaluate((m) => [...new Set([...m.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()))].sort())
    expect(tags).toEqual(['a', 'div', 'h1', 'h2', 'li', 'ol', 'p', 'ul'])
  })

  test('keyboard only: Tab to the footer link, Enter, Shift-Tab to Back, Enter', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Otsi peatust' })).toBeVisible()
    const link = page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)
    // Location button, search disclosure, then the footer link.
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Otsi peatust' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(link).toBeFocused()
    await page.keyboard.press('Enter')
    await expectManualPage(page)
    const heading = page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })
    await expect(heading).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('link', { name: 'Tagasi' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/$/)
    await expect(link).toBeFocused()
    // The browser's own Back and Forward work as well: Forward reopens the manual with focus on its heading.
    await page.goForward()
    await expect(heading).toBeFocused()
    await page.goBack()
    await expect(link).toBeFocused()
  })

  test('from a stop page: no live requests while the manual is open; Back reopens the stop once, focus on the footer link', async ({
    page,
  }) => {
    await mockSiri(page)
    // Registered after the mock, so it sees each request first and then hands it on.
    let requests = 0
    await page.route(SIRI_URL, async (route) => {
      requests++
      await route.fallback()
    })
    await recordAnnouncements(page)
    await page.clock.install()
    await page.goto('/stop/1013')
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await expect.poll(() => announcements(page)).toHaveLength(1)
    const opened = (await announcements(page))[0]
    expect(opened).toMatch(/väljub .+\.$/)
    const before = requests

    // WebKit leaves focus on the body after a click; the footer link must still work.
    await focusBody(page)
    await page.getByRole('contentinfo').getByRole('link', MANUAL_LINK).dispatchEvent('click')
    await expectManualPage(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeFocused()
    // Two minutes on the manual: the stop's polling (every 15 to 60 seconds) has stopped.
    for (let i = 0; i < 8; i++) {
      await page.mouse.move(5 + i, 5)
      await page.clock.runFor(15_000)
    }
    expect(requests).toBe(before)
    expect(await announcements(page)).toEqual([opened])

    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/stop\/1013$/)
    await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeFocused()
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    // The stop opens again as it did the first time: one request, one open announcement, focus left alone.
    await expect.poll(() => announcements(page)).toHaveLength(2)
    expect((await announcements(page))[1]).toMatch(/väljub .+\.$/)
    expect(requests).toBe(before + 1)
    await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeFocused()
    // Back again leaves the stop for the first screen it was not opened from: home replaces it.
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeFocused()
  })

  test('a cold deep link works; focus is left alone and Back goes to the first screen', async ({ page }) => {
    await page.goto('/juhend')
    await expectManualPage(page)
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    const entries = await page.evaluate(() => history.length)
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeFocused()
    // The manual entry was replaced, not kept under the home page.
    expect(await page.evaluate(() => history.length)).toBe(entries)
  })

  test('axe in light and dark and at 320 pixels with 200 percent text; no horizontal overflow', async ({ page }) => {
    await page.goto('/juhend')
    await expectManualPage(page)
    for (const mode of [
      { scheme: 'light' as const, big: false },
      { scheme: 'dark' as const, big: false },
      { scheme: 'light' as const, big: true },
      { scheme: 'dark' as const, big: true },
    ]) {
      await page.emulateMedia({ colorScheme: mode.scheme })
      if (mode.big) {
        await page.setViewportSize({ width: 320, height: 640 })
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })
      }
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze()
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`), `${mode.scheme}, big ${mode.big}`).toEqual([])
      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }))
      expect(scroll, `${mode.scheme}, big ${mode.big}: horizontal overflow`).toBeLessThanOrEqual(client)
    }
  })

  test('the first screen and the stop page with the footer link pass axe at 320 pixels with 200 percent text', async ({ page }) => {
    await mockSiri(page)
    await page.setViewportSize({ width: 320, height: 640 })
    for (const path of ['/', '/stop/1013']) {
      await page.goto(path)
      await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeVisible()
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%'
      })
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze()
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([])
      const box = await page.getByRole('contentinfo').getByRole('link', MANUAL_LINK).boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    }
  })
})

test('the manual links to Apple’s and Google’s own help pages, as ordinary links', async ({ page }) => {
  await page.goto('/juhend')
  const main = page.getByRole('main')
  const apple = main.getByRole('link', { name: 'Turn a website into an app in Safari on iPhone' })
  const google = main.getByRole('link', { name: 'Veebirakenduste kasutamine Androidi telefonis' })
  await expect(apple).toHaveAttribute('href', /^https:\/\/support\.apple\.com\//)
  await expect(google).toHaveAttribute('href', /^https:\/\/support\.google\.com\//)
  for (const link of [apple, google]) {
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(link).not.toHaveAttribute('target', /.*/)
  }
  // The raw markdown never shows: no brackets left around a link.
  await expect(main.getByText('](https', { exact: false })).toHaveCount(0)
})
