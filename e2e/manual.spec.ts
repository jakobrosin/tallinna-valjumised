/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { MONTHS } from '../src/i18n/months.ts'
import { CHANGELOG_URL, RELEASES_SHOWN, extractChangelog, parseChangelog } from '../src/lib/changelog.ts'
import { splitInline } from '../src/lib/manual.ts'
import { SIRI_URL, announcements, focusBody, mockSiri, recordAnnouncements } from './helpers.ts'

/**
 * The user manual: a third page at /juhend,
 * reached by the link "Kasutusjuhend" first in the footer of every other
 * screen. Its text is the part of README.md between the markers, put in the
 * bundle at build time. The page has the Back link, the level-one heading
 * "Kasutusjuhend", the link "Liigu muudatuste logi juurde", the manual's
 * sections as level-two headings, then the changelog from CHANGELOG.md: the
 * level-two heading "Muudatuste logi", release dates as level-three and
 * section names as level-four headings. No status region, no timers,
 * nothing announced. Chromium only (see e2e/helpers.ts).
 */

const MANUAL_LINK = { name: 'Kasutusjuhend' }
const TITLE = 'Kasutusjuhend – Tallinna väljumised'
const SECTIONS = [
  'Kuidas leida lähimad peatused',
  'Kuidas otsida peatust nime järgi',
  'Kuidas vaadata, millal buss tuleb',
  'Kuidas vaadata peatusi olulise koha juures',
  'Mida sõnad väljumiste juures tähendavad',
  'Kuidas lisada rakendus iPhone’i avakuvale',
  'Kuidas lisada rakendus Androidi telefoni avakuvale',
  'Kui midagi ei tööta',
  'Kasutamine ekraanilugejaga',
  'Sinu andmed',
]
const VERSION = /^Tallinna väljumised\. Versioon /
const JUMP_LINK = { name: 'Liigu muudatuste logi juurde' }
const CHANGELOG_HEADING = { level: 2, name: 'Muudatuste logi' } as const

/** The releases the page should show, read from the real file the way the build reads it. */
const CHANGELOG_FILE = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
const SHOWN = extractChangelog(CHANGELOG_FILE, MONTHS)
const RELEASES = parseChangelog(SHOWN.markdown)
/** A list item's text as the page renders it: a link's text without its markdown. */
const rendered = (text: string) =>
  splitInline(text)
    .map((part) => part.text)
    .join('')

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
  // One h1, the manual's sections and then the changelog as level-two headings, in order.
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([...SECTIONS, 'Muudatuste logi'])
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(RELEASES.map((r) => r.date))
  expect(await page.locator('h5, h6').count()).toBe(0)
  // The link that jumps to the changelog comes directly after the heading.
  await expect(page.getByRole('main').getByRole('link', JUMP_LINK)).toBeVisible()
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
    expect(lines[3]).toMatch(/^ {2}- link "Liigu muudatuste logi juurde"/)
    expect(lines[4]).toMatch(/^ {2}- paragraph: Tallinna väljumised näitab/)
    expect(lines.at(-2)).toBe('- contentinfo:')
    expect(lines.at(-1)).toMatch(/^ {2}- paragraph: Tallinna väljumised\. Versioon /)

    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
    await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeFocused()
    expect(await announcements(page)).toEqual([])
  })

  test('renders the manual\'s lists as real lists and its text as text', async ({ page }) => {
    await page.goto('/juhend')
    const main = page.getByRole('main')
    // Ordered lists in six sections of the manual, unordered in the rest and in the changelog.
    expect(await main.locator('.manual:not(.changelog) ol').count()).toBe(6)
    expect(await main.locator('.changelog ol').count()).toBe(0)
    expect(await main.locator('.manual:not(.changelog) ul').count()).toBeGreaterThan(5)
    await expect(main.locator('ol').first().getByRole('listitem')).toHaveCount(3)
    // The manual part only: the changelog quotes some of the same sentences.
    const manual = main.locator('.manual:not(.changelog)')
    await expect(manual.getByText('Lähim peatus Hobujaama, 60 meetrit.', { exact: false })).toBeVisible()
    await expect(manual.getByText('Klaviatuuril sulgeb otsingu ka klahv Esc.', { exact: false })).toBeVisible()
    // Nothing of the contributor documentation reached the page.
    await expect(main.getByText('Arendajale')).toHaveCount(0)
    await expect(main.getByText('npm run')).toHaveCount(0)
    // Text only: no element the manual's markdown could have produced besides these.
    const tags = await main.evaluate((m) => [...new Set([...m.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()))].sort())
    expect(tags).toEqual(['a', 'div', 'h1', 'h2', 'h3', 'h4', 'li', 'ol', 'p', 'ul'])
  })

  test('keyboard only: Tab to the footer link, Enter, Shift-Tab to Back, Enter', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Otsi peatust' })).toBeVisible()
    const link = page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)
    // Location button, the two disclosures, then the footer link.
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Otsi peatust' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Olulised kohad' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(link).toBeFocused()
    await page.keyboard.press('Enter')
    await expectManualPage(page)
    const heading = page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })
    await expect(heading).toBeFocused()
    // From the heading, Tab reaches the jump link first.
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', JUMP_LINK)).toBeFocused()
    // The heading is not a Tab stop, so Shift-Tab from the jump link reaches Back.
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
    await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeFocused()
  })

  test('a cold deep link works; focus is left alone and Back goes to the first screen', async ({ page }) => {
    await page.goto('/juhend')
    await expectManualPage(page)
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    const entries = await page.evaluate(() => history.length)
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeFocused()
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
      const box = await page.getByRole('link', JUMP_LINK).boundingBox()
      expect(box!.height, `${mode.scheme}, big ${mode.big}: jump link height`).toBeGreaterThanOrEqual(44)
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

test.describe('the changelog on the manual page', () => {
  test('keyboard: Tab to "Liigu muudatuste logi juurde", Enter moves focus to the changelog heading; no address change, nothing announced, one Back leaves', async ({
    page,
  }) => {
    await recordAnnouncements(page)
    await page.goto('/')
    const footerLink = page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)
    await footerLink.click()
    await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeFocused()
    const url = page.url()
    const entries = await page.evaluate(() => history.length)

    const jump = page.getByRole('link', JUMP_LINK)
    await expect(jump).toHaveAttribute('href', '#muudatuste-logi')
    const box = await jump.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Tab')
    await expect(jump).toBeFocused()
    await page.keyboard.press('Enter')

    const heading = page.getByRole('heading', CHANGELOG_HEADING)
    await expect(heading).toBeFocused()
    await expect(heading).toHaveAttribute('tabindex', '-1')
    await expect(heading).toBeInViewport()
    // The address and the history are exactly as before: no fragment, no new entry.
    expect(page.url()).toBe(url)
    expect(await page.evaluate(() => history.length)).toBe(entries)
    // Tab from the heading goes on into the changelog, not back to the top.
    await page.keyboard.press('Tab')
    const next = await page.evaluate(() => document.activeElement?.closest('.changelog') !== null)
    expect(next).toBe(true)
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(page.locator('[aria-live]')).toHaveCount(0)

    // One Back, the browser's own, leaves the page with focus on the footer link that opened it.
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
    await expect(footerLink).toBeFocused()
    expect(await announcements(page)).toEqual([])
  })

  test('the jump works where a click does not focus the link (WebKit), and the Back link still leaves in one step', async ({
    page,
  }) => {
    await page.goto('/')
    await page.getByRole('contentinfo').getByRole('link', MANUAL_LINK).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeFocused()
    const url = page.url()
    const entries = await page.evaluate(() => history.length)

    await focusBody(page)
    await page.getByRole('link', JUMP_LINK).dispatchEvent('click')
    const heading = page.getByRole('heading', CHANGELOG_HEADING)
    await expect(heading).toBeFocused()
    await expect(heading).toBeInViewport()
    expect(page.url()).toBe(url)
    expect(await page.evaluate(() => history.length)).toBe(entries)

    // A real click as well, after scrolling back to the top.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.getByRole('link', JUMP_LINK).click()
    await expect(heading).toBeFocused()
    expect(page.url()).toBe(url)

    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeFocused()
  })

  test('heading levels run unbroken: h1, the manual as h2, "Muudatuste logi" as h2, dates as h3, sections as h4', async ({
    page,
  }) => {
    await page.goto('/juhend')
    const headings = await page
      .getByRole('main')
      .locator('h1, h2, h3, h4, h5, h6')
      .evaluateAll((els) => els.map((e) => ({ level: Number(e.tagName[1]), text: e.textContent ?? '' })))
    const expected = [
      { level: 1, text: 'Kasutusjuhend' },
      ...SECTIONS.map((text) => ({ level: 2, text })),
      { level: 2, text: 'Muudatuste logi' },
      ...RELEASES.flatMap((r) => [{ level: 3, text: r.date }, ...r.sections.map((sec) => ({ level: 4, text: sec.name }))]),
    ]
    expect(headings).toEqual(expected)
    // No level is skipped anywhere.
    headings.forEach((h, i) => {
      if (i > 0) expect(h.level, `${h.text} after ${headings[i - 1].text}`).toBeLessThanOrEqual(headings[i - 1].level + 1)
    })
  })

  test('the newest release is first, with its summary, and every entry of the file is a list item under its section', async ({
    page,
  }) => {
    await page.goto('/juhend')
    const changelog = page.locator('.changelog')
    const newest = RELEASES[0]
    await expect(changelog.getByRole('heading', { level: 3 }).first()).toHaveText(newest.date)
    // The release heading comes straight after "Muudatuste logi", then the summary paragraph.
    const order = await changelog.evaluate((el) => [...el.children].slice(0, 3).map((c) => `${c.tagName.toLowerCase()}: ${c.textContent}`))
    expect(order[0]).toBe('h2: Muudatuste logi')
    expect(order[1]).toBe(`h3: ${newest.date}`)
    if (newest.summary) expect(order[2]).toBe(`p: ${rendered(newest.summary)}`)

    const lists = changelog.locator('ul')
    const sections = RELEASES.flatMap((r) => r.sections)
    await expect(lists).toHaveCount(sections.length)
    for (const [i, section] of sections.entries()) {
      const list = lists.nth(i)
      // Each list follows its own section heading.
      expect(await list.evaluate((ul) => ul.previousElementSibling?.textContent)).toBe(section.name)
      await expect(list.getByRole('listitem')).toHaveText(section.items.map((item) => rendered(item.paragraphs.join(' '))))
    }
    // The introduction about the convention is for the repository, not the page.
    await expect(page.getByText('Keep a Changelog')).toHaveCount(0)
    // A link in an entry is an ordinary https link; no markdown shows.
    for (const href of await changelog.getByRole('link').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) {
      expect(href).toMatch(/^https:\/\//)
    }
    await expect(changelog.getByText('](https', { exact: false })).toHaveCount(0)
  })

  test('older releases are linked on GitHub only when the file has more than ten', async ({ page }) => {
    await page.goto('/juhend')
    const older = page.getByRole('link', { name: 'muudatuste logi täisversioonis GitHubis' })
    if (SHOWN.older) {
      await expect(older).toHaveAttribute('href', CHANGELOG_URL)
      await expect(older.locator('xpath=..')).toHaveText('Vanemad muudatused on kirjas muudatuste logi täisversioonis GitHubis.')
      await expect(page.getByRole('heading', { level: 3 })).toHaveCount(RELEASES_SHOWN)
    } else {
      await expect(older).toHaveCount(0)
    }
  })

  test('axe after the jump, in light and dark and at 320 pixels with 200 percent text', async ({ page }) => {
    await page.goto('/juhend')
    await page.getByRole('link', JUMP_LINK).click()
    await expect(page.getByRole('heading', CHANGELOG_HEADING)).toBeFocused()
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
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    }
  })
})
