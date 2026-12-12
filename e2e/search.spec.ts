import { expect, test } from '@playwright/test'
import {
  SEARCH_FIELD,
  SEARCH_RESULTS,
  SEARCH_TOGGLE,
  announcements,
  expectNoSeriousA11yViolations,
  mockSiri,
  openSearch,
  recordAnnouncements,
} from './helpers.ts'

const HINT = 'Sisesta osa peatuse nimest, näiteks „Vabaduse“ või „tee“.'
/** The announced count for a number of results that was not cut (decision D5). */
const countSentence = (n: number) => (n === 1 ? '1 peatus leitud.' : `${n} peatust leitud.`)

test('location denied: error is announced, focus stays on the button, search works', async ({ page, context }) => {
  // No geolocation permission granted → the request is denied.
  await context.clearPermissions()
  await mockSiri(page)
  await recordAnnouncements(page)
  await page.goto('/')

  const locate = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
  await locate.click()
  // The test profile is an Android phone, so the neutral wording applies; the iPhone texts are in location.spec.ts.
  const denied = 'Asukoha kasutamine on keelatud. Otsi peatust nime järgi või luba asukoht brauseri seadetes.'
  await expect(page.getByRole('status')).toHaveText(denied)
  // Shown after the button as its description, and focus does not move (DESIGN.md section 15).
  await expect(page.locator('.inline-error')).toHaveText(denied)
  await expect(locate).toHaveAccessibleDescription(denied)
  await expect(locate).toBeFocused()
  expect(await announcements(page)).toEqual([denied])
  await expectNoSeriousA11yViolations(page)
  const search = await openSearch(page)
  await expect(search).toHaveAccessibleDescription(HINT)

  await search.fill('vabaduse')
  const results = page.getByRole('list', SEARCH_RESULTS)
  await expect(results.getByRole('link').first()).toContainText('Vabaduse väljak')
  await expectNoSeriousA11yViolations(page)

  await results.getByRole('link').first().click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Vabaduse väljak')
  await expect(page.getByRole('list', { name: 'Väljumised' }).getByRole('listitem').first()).toBeVisible()
})

test('the search field sits in a search landmark with the attributes a phone keyboard needs', async ({ page }) => {
  await page.goto('/')
  await openSearch(page)
  // The field's label says what to type; the disclosure button carries "Otsi peatust" (12 December 2026).
  const search = page.getByRole('search').getByRole('searchbox', SEARCH_FIELD)
  await expect(page.getByRole('searchbox', { name: 'Otsi peatust' })).toHaveCount(0)
  await expect(search).toHaveAttribute('enterkeyhint', 'search')
  await expect(search).toHaveAttribute('autocorrect', 'off')
  await expect(search).toHaveAttribute('autocapitalize', 'none')
  await expect(search).toHaveAttribute('autocomplete', 'off')
  await expect(search).toHaveAttribute('spellcheck', 'false')
  // No heading over the search (DESIGN.md section 15); the results heading is level two.
  await expect(page.getByRole('heading', { name: 'Otsi peatust' })).toHaveCount(0)
  await search.fill('Kalev')
  // The results heading is the count and names the list; "Otsingutulemused" is gone (decision D5).
  const heading = page.getByRole('heading', { level: 2, name: / leitud$/ })
  await expect(heading).toHaveText(/^\d+ peatust? leitud$/)
  const list = page.getByRole('list', { name: (await heading.textContent()) ?? '' })
  await expect(list.getByRole('link').first()).toBeVisible()
  await expect(page.getByText('Otsingutulemused')).toHaveCount(0)
})

test('search matches without diacritics and reports no results', async ({ page }) => {
  await page.goto('/')
  const search = await openSearch(page)
  await search.fill('harkujarve')
  await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toContainText('Harkujärve')
  await search.fill('zzzzqqq')
  // No results: the heading says so, and there is no separate paragraph and no list.
  await expect(page.getByRole('heading', { level: 2, name: 'Selle nimega peatust ei leitud' })).toBeVisible()
  await expect(page.locator('.search-section').getByText('Selle nimega peatust ei leitud')).toHaveCount(1)
  await expect(page.locator('.search-section').getByRole('list')).toHaveCount(0)
  await expectNoSeriousA11yViolations(page)
})

test('a broad search says that only the first 20 matches are shown', async ({ page }) => {
  await page.goto('/')
  const search = await openSearch(page)
  await search.fill('tee')
  await expect(page.getByRole('heading', { level: 2, name: 'Üle 20 peatuse leitud' })).toBeVisible()
  await expect(page.getByText('Näitan esimesed 20 peatust. Täpsusta otsingut.')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Üle 20 peatuse leitud' }).getByRole('link')).toHaveCount(20)
  await search.fill('Vabaduse')
  await expect(page.getByText(/Täpsusta otsingut/)).toHaveCount(0)
})

test('a query typed with accents does not match unaccented names', async ({ page }) => {
  await page.goto('/')
  const search = await openSearch(page)
  await search.fill('õismäe')
  const links = page.getByRole('list', SEARCH_RESULTS).getByRole('link')
  await expect(links.first()).toContainText('Õismäe')
  const names = await links.locator('.stop-name').allTextContents()
  for (const n of names) expect(n.toLowerCase()).toContain('õismäe')
})

test('the result count is announced after typing pauses, only when it changes, and again on Enter', async ({ page }) => {
  await recordAnnouncements(page)
  await page.goto('/')
  await page.evaluate(() => ((window as unknown as { __marker: boolean }).__marker = true))
  const search = await openSearch(page)

  // Typing letter by letter announces nothing until the pause.
  await search.pressSequentially('vabaduse', { delay: 60 })
  await page.waitForTimeout(300)
  expect(await announcements(page)).toEqual([])
  const count = await page.getByRole('list', SEARCH_RESULTS).getByRole('link').count()
  const sentence = countSentence(count)
  await expect(page.getByRole('status')).toHaveText(sentence)
  // The heading says the same words without the full stop.
  await expect(page.getByRole('heading', { level: 2, name: sentence.slice(0, -1) })).toBeVisible()
  expect(await announcements(page)).toEqual([sentence])
  await expect(search).toBeFocused()

  // A keystroke that leaves the count unchanged is not announced again.
  await search.press('End')
  await search.pressSequentially(' ')
  await page.waitForTimeout(1200)
  expect(await announcements(page)).toEqual([sentence])

  // Enter repeats the count and does not reload the page. No on-screen keyboard is showing in this
  // profile, so focus stays in the field; the test with a simulated keyboard is below.
  await search.press('Enter')
  await expect.poll(() => announcements(page)).toEqual([sentence, sentence])
  expect(await page.evaluate(() => (window as unknown as { __marker?: boolean }).__marker)).toBe(true)
  await expect(page).toHaveURL(/\/$/)

  // A changed count is announced; no results and the truncation have their own sentences.
  await search.fill('zzzzqqq')
  await expect(page.getByRole('status')).toHaveText('Selle nimega peatust ei leitud.')
  await search.fill('tee')
  await expect(page.getByRole('status')).toHaveText('Üle 20 peatuse leitud, näitan esimesed 20 peatust.')
  await expectNoSeriousA11yViolations(page)
})

test('with the on-screen keyboard open, the Search key closes it and moves focus to the results heading, without announcing', async ({
  page,
}) => {
  // Simulate the keyboard: the visual viewport loses half of the layout viewport's height.
  await page.addInitScript(() => {
    const real = window.visualViewport
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      get: () =>
        new Proxy(real as VisualViewport, {
          get: (target, key) =>
            key === 'height' ? document.documentElement.clientHeight / 2 : Reflect.get(target, key, target),
        }),
    })
  })
  await recordAnnouncements(page)
  await mockSiri(page)
  await page.goto('/')
  const search = await openSearch(page)
  await search.fill('Kalev')
  await expect(page.getByRole('status')).toHaveText(/^\d+ peatust? leitud\.$/)
  await search.press('Enter')
  // Focus is on the heading, which is the count (decision D5); the count is not announced again.
  const heading = page.getByRole('heading', { level: 2, name: / leitud$/ })
  await expect(heading).toBeFocused()
  await expect(heading).toHaveAttribute('tabindex', '-1')
  await expect(search).not.toBeFocused()
  await page.waitForTimeout(1200)
  expect(await announcements(page)).toHaveLength(1)
  await expectNoSeriousA11yViolations(page)
  // The next Tab goes to the first result.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeFocused()
})

test('the Search key with the on-screen keyboard open focuses the heading even before any count was spoken', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const real = window.visualViewport
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      get: () =>
        new Proxy(real as VisualViewport, {
          get: (target, key) =>
            key === 'height' ? document.documentElement.clientHeight / 2 : Reflect.get(target, key, target),
        }),
    })
  })
  await recordAnnouncements(page)
  await page.goto('/')
  const search = await openSearch(page)
  await search.fill('va')
  await search.press('Enter')
  await expect(page.getByRole('heading', { level: 2, name: 'Üle 20 peatuse leitud' })).toBeFocused()
  await page.waitForTimeout(1200)
  // Neither the automatic count (two characters) nor the Search key spoke.
  expect(await announcements(page)).toEqual([])
})

test('no automatic count under three characters; Enter announces at any length (decision D5)', async ({ page }) => {
  await recordAnnouncements(page)
  await page.goto('/')
  const search = await openSearch(page)
  await search.pressSequentially('va', { delay: 60 })
  await page.waitForTimeout(1500)
  expect(await announcements(page)).toEqual([])
  // Two spaces around do not count as characters.
  await search.fill(' va ')
  await page.waitForTimeout(1500)
  expect(await announcements(page)).toEqual([])
  await search.press('Enter')
  await expect.poll(() => announcements(page)).toEqual(['Üle 20 peatuse leitud, näitan esimesed 20 peatust.'])
  await expect(search).toBeFocused()
  // The third character brings the automatic count back.
  await search.fill('vabaduse v')
  const count = await page.getByRole('list', SEARCH_RESULTS).getByRole('link').count()
  await expect.poll(() => announcements(page)).toEqual(['Üle 20 peatuse leitud, näitan esimesed 20 peatust.', countSentence(count)])
})

test('the hint is gone while the field has text, and is no longer its description (decision D5)', async ({ page }) => {
  await page.goto('/')
  const search = await openSearch(page)
  await expect(page.getByText(HINT)).toBeVisible()
  await expect(search).toHaveAccessibleDescription(HINT)
  await search.fill('k')
  await expect(page.getByText(HINT)).toHaveCount(0)
  await expect(search).toHaveAccessibleDescription('')
  await expect(search).not.toHaveAttribute('aria-describedby')
  await search.fill('')
  await expect(page.getByText(HINT)).toBeVisible()
  await expect(search).toHaveAccessibleDescription(HINT)
})

test('keyboard only: tab to the search disclosure, open it with Enter, pick a stop with Enter', async ({ page }) => {
  await mockSiri(page)
  await page.goto('/')
  await page.keyboard.press('Tab') // location button, the first tab stop: there is no skip link
  await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeFocused()
  await page.keyboard.press('Tab') // the search disclosure
  const toggle = page.getByRole('button', SEARCH_TOGGLE)
  await expect(toggle).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('searchbox', SEARCH_FIELD)).toBeFocused()
  await page.keyboard.type('Kalev')
  // Enter (the Search key) must not submit the page; no on-screen keyboard is open, so focus
  // stays in the field and the next Tab reaches the first result.
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText(/^\d+ peatust? leitud\.$/)
  await expect(page.getByRole('searchbox', SEARCH_FIELD)).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})
