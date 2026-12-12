/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import {
  SEARCH_RESULTS,
  SEARCH_TOGGLE,
  announcements,
  expectNoSeriousA11yViolations,
  mockSiri,
  openSearch,
  recordAnnouncements,
  searchField,
} from './helpers.ts'

/** A search count as announced: "12 peatust leitud." or "1 peatus leitud." */
const COUNT = /^\d+ peatust? leitud\.$/

/**
 * Regression tests for the bugs in the review of 28 November 2026 and
 * the removals in its section 4. Each test names its plan item.
 */

/** Holds back the stop list so the app runs for a while without it. */
async function delayStops(page: Page, ms: number) {
  await page.route('**/stops.json', async (route) => {
    await new Promise((r) => setTimeout(r, ms))
    await route.continue()
  })
}

/** Advances a fake clock in steps with short real pauses, so React renders and timers chain. */
async function advance(page: Page, ms: number, step = 500) {
  for (let done = 0; done < ms; done += step) {
    await page.clock.runFor(Math.min(step, ms - done))
    await page.waitForTimeout(10)
  }
}

async function openFirstSearchResult(page: Page, query: string) {
  await (await openSearch(page)).fill(query)
  await page.getByRole('list', SEARCH_RESULTS).getByRole('link').first().click()
  await expect(page).toHaveURL(/\/stop\//)
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
}

test('2.3: a location request that never answers ends as a timeout after 30 seconds and releases search', async ({
  page,
}) => {
  // A permission prompt left unanswered: neither callback ever fires.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = () => {}
  })
  await recordAnnouncements(page)
  await page.clock.install()
  await page.goto('/')
  const search = await openSearch(page)
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  await expect(page.getByRole('button', { name: 'Määran asukohta' })).toBeVisible()
  await search.fill('Kalev')
  // The search count waits while the location request runs.
  await advance(page, 20_000)
  expect(await announcements(page)).toEqual([])
  await advance(page, 11_000)
  const timeout = 'Asukoha määramine võttis liiga kaua aega. Proovi uuesti või otsi peatust nime järgi.'
  await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeVisible()
  expect((await announcements(page))[0]).toBe(timeout)
  await expect(page.locator('.inline-error')).toHaveText(timeout)
  // After the location sentence has had its moment, the count is spoken.
  await advance(page, 4000)
  const said = await announcements(page)
  expect(said).toHaveLength(2)
  expect(said[1]).toMatch(COUNT)
})

test('2.6: returning home with text in the search field does not repeat the count', async ({ page }) => {
  await mockSiri(page)
  await recordAnnouncements(page)
  await page.goto('/')
  await (await openSearch(page)).fill('Kalev')
  await expect(page.getByRole('status')).toHaveText(COUNT)
  await page.getByRole('list', SEARCH_RESULTS).getByRole('link').first().click()
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeFocused()
  await page.waitForTimeout(1500)
  // Again, this time with the browser's own Back.
  await page.getByRole('list', SEARCH_RESULTS).getByRole('link').first().click()
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeFocused()
  await page.waitForTimeout(1500)
  expect((await announcements(page)).filter((s) => COUNT.test(s))).toHaveLength(1)
  // A changed query is still announced; the search is still open after both visits.
  await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'true')
  await searchField(page).fill('zzzzqqq')
  await expect(page.getByRole('status')).toHaveText('Selle nimega peatust ei leitud.')
})

test.describe('2.7: Back never leaves two home entries', () => {
  test('after a reload on the stop page, Back goes back to the home entry', async ({ page }) => {
    await mockSiri(page)
    await page.goto('/')
    await openFirstSearchResult(page, 'Kalev')
    const stopUrl = page.url()
    const length = await page.evaluate(() => history.length)
    await page.reload()
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeFocused()
    expect(await page.evaluate(() => history.length)).toBe(length)
    // Back went back rather than replacing the stop entry, so Forward returns to the stop.
    await page.goForward()
    await expect(page).toHaveURL(stopUrl)
    await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  })

  test('Back, then Forward, then Back again goes back each time', async ({ page }) => {
    await mockSiri(page)
    await page.goto('/')
    await openFirstSearchResult(page, 'Kalev')
    const stopUrl = page.url()
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/$/)
    await page.goForward()
    await expect(page).toHaveURL(stopUrl)
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page).toHaveURL(/\/$/)
    await page.goForward()
    await expect(page).toHaveURL(stopUrl)
  })

  test('a cold deep link has no home entry to go back to, so Back replaces it with home', async ({ page }) => {
    await mockSiri(page)
    await page.goto('/stop/1013')
    const length = await page.evaluate(() => history.length)
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeFocused()
    expect(await page.evaluate(() => history.length)).toBe(length)
  })
})

test('2.8: the search key blurs the field only with the on-screen keyboard open (see search.spec.ts)', async ({
  page,
}) => {
  await page.goto('/')
  const search = await openSearch(page)
  await search.fill('Kalev')
  await search.press('Enter')
  await expect(page.getByRole('status')).toHaveText(COUNT)
  await expect(search).toBeFocused()
})

test.describe('2.9 and section 4: focus moves once per navigation, and main is not a focus target', () => {
  test('the stop list arriving late does not pull focus back to the heading', async ({ page }) => {
    await mockSiri(page)
    await delayStops(page, 2500)
    const stopsArrived = page.waitForResponse('**/stops.json')
    await page.goto('/stop/1013')
    await expect(page.getByRole('heading', { level: 1, name: 'Laen' })).toBeVisible()
    await page.getByRole('link', { name: 'Tagasi' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeFocused()
    const search = await openSearch(page)
    await stopsArrived
    await page.waitForTimeout(500)
    await expect(search).toBeFocused()
  })

  test('when the real stop page replaces the loading placeholder, focus inside main moves to its heading', async ({
    page,
  }) => {
    await mockSiri(page)
    await delayStops(page, 1500)
    await page.goto('/stop/1013')
    await expect(page.getByRole('heading', { level: 1, name: 'Laen' })).toBeVisible()
    await page.getByRole('link', { name: 'Tagasi' }).focus()
    const h1 = page.getByRole('heading', { level: 1 })
    await expect(h1).not.toHaveText('Laen', { timeout: 10_000 })
    await expect(h1).toBeFocused()
  })

  test('focus that never entered main is left alone when the placeholder is replaced', async ({ page }) => {
    // Nothing outside main is focusable since the skip link went (12 December 2026); a cold deep
    // link starts with focus on the body, and the real page arriving does not move it.
    await mockSiri(page)
    await delayStops(page, 1500)
    await page.goto('/stop/1013')
    await expect(page.getByRole('heading', { level: 1, name: 'Laen' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Laen', { timeout: 10_000 })
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
  })

  test('main has no tabindex and no id to jump to: clicking its text focuses nothing', async ({ page }) => {
    await page.goto('/')
    const main = page.getByRole('main')
    await expect(main).not.toHaveAttribute('tabindex')
    await expect(main).not.toHaveAttribute('id')
    await openSearch(page)
    await page.getByText('Sisesta osa peatuse nimest').click()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
  })
})

test('2.10: a malformed stop address gives the unknown-stop page, not a blank one', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await mockSiri(page, [])
  // Vite's preview server answers 404 for an address it cannot decode; on GitHub Pages the site's
  // 404.html (a copy of the shell) and the service worker serve the shell for it, so this route
  // plays their part.
  const shell = await (await request.get('/')).text()
  await page.route('**/stop/%E0%A4%A', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: shell }))
  await page.goto('/stop/%E0%A4%A')
  await expect(page.getByRole('heading', { level: 1, name: 'Sellist peatust ei leitud. Otsi peatust nime järgi.' })).toBeVisible()
  await expect(page).toHaveTitle(/Peatust ei leitud/)
  expect(errors).toEqual([])
  await expectNoSeriousA11yViolations(page)
})

test('2.11: a departure 59 minutes and some seconds away shows its clock time, never "60 minuti pärast"', async ({
  page,
}) => {
  await mockSiri(page, [{ line: '5', destination: 'Metsakooli', inSeconds: 3560 }])
  await page.goto('/stop/1013')
  const sentence = page.getByRole('list', { name: 'Väljumised' }).locator('.row-sentence').first()
  await expect(sentence).toHaveText(/^Buss 5 suunas Metsakooli, kell \d{1,2}:\d\d, hilisemat väljumist pole teada\.$/)
  await expect(page.getByText(/60 minuti/)).toHaveCount(0)
})

test.describe('2.13: small defects', () => {
  test('the search disclosure button is at least 44 pixels in both directions, also at 320 pixels with 200 percent text', async ({
    page,
  }) => {
    await page.goto('/')
    const toggle = page.getByRole('button', SEARCH_TOGGLE)
    for (const big of [false, true]) {
      if (big) {
        await page.setViewportSize({ width: 320, height: 640 })
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%'
        })
      }
      const box = await toggle.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    }
  })

  test('the search field text never goes under 16 pixels, even at a small root font', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '12px'
    })
    const size = await (await openSearch(page))
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(size).toBeGreaterThanOrEqual(16)
  })

  test('every hover style sits inside a (hover: hover) media query', async ({ page }) => {
    await page.goto('/')
    const loose = await page.evaluate(() => {
      const found: string[] = []
      const walk = (rules: CSSRuleList, inHover: boolean) => {
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSMediaRule) walk(rule.cssRules, inHover || /hover:\s*hover/.test(rule.conditionText))
          else if (rule instanceof CSSStyleRule && rule.selectorText.includes(':hover') && !inHover) found.push(rule.selectorText)
        }
      }
      for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules, false)
      return found
    })
    expect(loose).toEqual([])
  })

  test('the search field border uses the control-border token, not the separator token', async ({ page }) => {
    await page.goto('/')
    await openSearch(page)
    const colours = await page.evaluate(() => {
      const input = document.querySelector('input[type="search"]')!
      const probe = document.createElement('div')
      probe.style.color = 'var(--control-border)'
      document.body.append(probe)
      const token = getComputedStyle(probe).color
      probe.remove()
      return { border: getComputedStyle(input).borderTopColor, token }
    })
    expect(colours.border).toBe(colours.token)
    expect(colours.border).toBe('rgb(107, 115, 133)') // #6b7385, DESIGN.md 17.3
  })
})

test('a slow first load shows a loading sentence in the page itself, replaced when the app starts', async ({
  page,
  request,
}) => {
  const html = await (await request.get('/')).text()
  expect(html).toContain('<div id="root"><p>Laen</p></div>')
  // No ellipsis anywhere a string can be spoken (decision D6).
  expect(html).not.toContain('…')
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Lähedal asuvad peatused' })).toBeVisible()
  await expect(page.locator('#root > p')).toHaveCount(0)
})
