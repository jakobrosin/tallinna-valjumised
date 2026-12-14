/// <reference lib="dom" />
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EXPECTED_CSP, expectNoSeriousA11yViolations, mockSiri, SEARCH_FIELD, SEARCH_RESULTS, SEARCH_TOGGLE } from '../helpers.ts'
import { at, expect, test } from './fixtures.ts'
import { PAGES_ORIGIN, PAGES_OUT_DIR, PAGES_PREFIX } from './site.ts'

/**
 * The app built for GitHub Pages under a prefix, served the way Pages serves
 * it (e2e/pages/server.ts). Service workers are blocked here so the live
 * feed can be mocked; offline.pages.ts covers the worker. Every test also
 * fails on a request outside the prefix (fixtures.ts).
 */

const HOME_H1 = { level: 1, name: 'Lähimad peatused' } as const
const MANUAL_LINK = { name: 'Kasutusjuhend' }

test('the first screen opens at the prefix, with the CSP and referrer meta tags and prefixed icon links', async ({
  page,
}) => {
  const response = await page.goto(at())
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', HOME_H1)).toBeVisible()
  await expect(page).toHaveTitle('Lähimad peatused – Tallinna väljumised')

  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(csp?.split('; ')).toEqual(EXPECTED_CSP)
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer')

  for (const selector of ['link[rel="icon"]', 'link[rel="apple-touch-icon"]', 'link[rel="manifest"]']) {
    // Two browser icons since the visual pass: the SVG and a 32 pixel PNG.
    for (const link of await page.locator(selector).all()) {
      await expect(link).toHaveAttribute('href', new RegExp(`^${PAGES_PREFIX}`))
    }
  }
  // The decorative mark above the heading is the icon from under the prefix, never from the origin's root.
  const mark = await page.evaluate(() => getComputedStyle(document.querySelector('main')!, '::before').backgroundImage)
  expect(mark).toBe(`url("${PAGES_ORIGIN}${PAGES_PREFIX}icons/icon.svg")`)
  // The footer shows the build date, so the bundle and its define made it through.
  await expect(page.getByRole('contentinfo')).toContainText(/Tallinna väljumised\. Versioon \d{1,2}\. \S+ \d{4}/)
  await expectNoSeriousA11yViolations(page)
})

test('keyboard only: search, open a stop, the address carries the prefix, Back returns to the same result', async ({
  page,
}) => {
  await mockSiri(page)
  await page.goto(at())
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', SEARCH_TOGGLE)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('searchbox', SEARCH_FIELD)).toBeFocused()
  // The stop list came from the prefix, or the search would find nothing.
  await page.keyboard.type('Astri')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText(/^\d+ peatust? leitud\.$/)
  await page.keyboard.press('Tab')
  const result = page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()
  await expect(result).toBeFocused()
  await expect(result).toHaveAttribute('href', new RegExp(`^${PAGES_PREFIX}stop/[^/]+$`))
  await page.keyboard.press('Enter')

  await expect(page).toHaveURL(new RegExp(`^${PAGES_ORIGIN}${PAGES_PREFIX}stop/[^/]+$`))
  const h1 = page.getByRole('heading', { level: 1 })
  await expect(h1).toBeFocused()
  await expect(h1).toContainText('Astri')
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()

  const back = page.getByRole('link', { name: 'Tagasi' })
  await expect(back).toHaveAttribute('href', PAGES_PREFIX)
  await page.keyboard.press('Shift+Tab')
  await expect(back).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}`)
  await expect(page.getByRole('list', SEARCH_RESULTS).getByRole('link').first()).toBeFocused()
})

test('a cold deep link to a stop is answered by 404.html with status 404 and shows the stop; Back goes home', async ({
  page,
}) => {
  await mockSiri(page)
  const response = await page.goto(at('stop/1013'))
  expect(response?.status()).toBe(404)
  const h1 = page.getByRole('heading', { level: 1 })
  await expect(h1).toHaveText(/Astri/)
  await expect(page).toHaveTitle(/^Astri.* – Tallinna väljumised$/)
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await expectNoSeriousA11yViolations(page)

  // Opened cold, Back replaces the entry with home rather than leaving the app.
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}`)
  await expect(page.getByRole('heading', HOME_H1)).toBeFocused()
})

test('a cold deep link to a place is answered by 404.html and shows its stops; a stop heading and Back stay under the prefix', async ({
  page,
}) => {
  await mockSiri(page)
  const response = await page.goto(at('place/bussijaam'))
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1, name: 'Tallinna bussijaam' })).toBeVisible()
  await expect(page).toHaveTitle('Tallinna bussijaam – Tallinna väljumised')
  // The stop list came from the prefix, or there would be no stop headings.
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(7)
  await expect(page.locator('.departure-list')).toHaveCount(7)
  await expectNoSeriousA11yViolations(page)

  const heading = page.getByRole('heading', { level: 2 }).first().getByRole('link')
  await expect(heading).toHaveAttribute('href', `${PAGES_PREFIX}stop/1261`)
  await heading.click()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}stop/1261`)
  await expect(page.getByRole('heading', { level: 1, name: 'Bussijaam' })).toBeFocused()
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}place/bussijaam`)
  await expect(page.getByRole('heading', { level: 2 }).first().getByRole('link')).toBeFocused()

  // Opened cold, the place page's Back replaces it with home.
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}`)
  await expect(page.getByRole('heading', HOME_H1)).toBeFocused()
})

test('a cold deep link to the manual is answered by 404.html and shows the manual', async ({ page }) => {
  const response = await page.goto(at('juhend'))
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Kui midagi ei tööta' })).toBeVisible()
  await expect(page).toHaveTitle('Kasutusjuhend – Tallinna väljumised')
  await expect(page.getByRole('link', { name: 'Tagasi' })).toHaveAttribute('href', PAGES_PREFIX)
})

test('the changelog shows on the manual page under the prefix; the jump keeps the address and one Back leaves', async ({
  page,
}) => {
  await page.goto(at())
  await page.getByRole('contentinfo').getByRole('link', MANUAL_LINK).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeFocused()
  const changelog = page.getByRole('heading', { level: 2, name: 'Muudatuste logi' })
  await expect(changelog).toBeAttached()
  // The newest release from CHANGELOG.md, a date written out, with its sections and their lists.
  await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText(/^[1-9]\d?\. \p{Ll}+ \d{4}$/u)
  await expect(page.getByRole('heading', { level: 4 }).first()).toHaveText(
    /^(Lisatud|Muudetud|Iganenud|Eemaldatud|Parandatud|Turvalisus)$/,
  )
  expect(await page.locator('.changelog li').count()).toBeGreaterThan(0)

  const entries = await page.evaluate(() => history.length)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Liigu muudatuste logi juurde' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(changelog).toBeFocused()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}juhend`)
  expect(await page.evaluate(() => history.length)).toBe(entries)
  await expectNoSeriousA11yViolations(page)

  await page.goBack()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}`)
  await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeFocused()
})

test('an unknown address under the prefix gets the first screen, an unknown stop its own page', async ({ page }) => {
  expect((await page.goto(at('no/such/page')))?.status()).toBe(404)
  await expect(page.getByRole('heading', HOME_H1)).toBeVisible()
  expect((await page.goto(at('stop/999999999')))?.status()).toBe(404)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sellist peatust ei leitud. Otsi peatust nime järgi.' }),
  ).toBeVisible()
})

test('the footer link opens the manual under the prefix; Back returns focus to the link', async ({ page }) => {
  await page.goto(at())
  const link = page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)
  await expect(link).toHaveAttribute('href', `${PAGES_PREFIX}juhend`)
  await link.click()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}juhend`)
  await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeFocused()
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(`${PAGES_ORIGIN}${PAGES_PREFIX}`)
  await expect(page.getByRole('contentinfo').getByRole('link', MANUAL_LINK)).toBeFocused()
})

test('icons, manifest, stop list and worker answer 200 under the prefix and 404 at the bare root', async ({
  request,
}) => {
  for (const path of [
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/apple-touch-icon.png',
    'icons/icon-maskable-512.png',
    'icons/icon.svg',
    'icons/icon-32.png',
    'manifest.webmanifest',
    'stops.json',
    'sw.js',
  ]) {
    expect((await request.get(at(path))).status(), at(path)).toBe(200)
    // The imitation answers like Pages: the bare root is another site.
    expect((await request.get(`/${path}`)).status(), `/${path}`).toBe(404)
  }
  // The prefix without its slash is redirected to it, as GitHub Pages does.
  const bare = await request.get(PAGES_PREFIX.slice(0, -1), { maxRedirects: 0 })
  expect(bare.status()).toBe(301)
  expect(bare.headers().location).toBe(PAGES_PREFIX)

  const manifest = (await (await request.get(at('manifest.webmanifest'))).json()) as {
    start_url: string
    scope: string
    icons: { src: string }[]
  }
  expect(manifest.start_url).toBe(PAGES_PREFIX)
  expect(manifest.scope).toBe(PAGES_PREFIX)
  // Icon sources are relative to the manifest; resolved, each lies under the prefix and answers 200.
  const manifestUrl = `${PAGES_ORIGIN}${at('manifest.webmanifest')}`
  for (const icon of manifest.icons) {
    const url = new URL(icon.src, manifestUrl)
    expect(url.pathname.startsWith(PAGES_PREFIX), url.pathname).toBe(true)
    expect((await request.get(url.pathname)).status()).toBe(200)
  }

  const sw = await (await request.get(at('sw.js'))).text()
  // The navigate fallback is the prefixed shell, and the live feed stays network-only.
  expect(sw).toContain(`createHandlerBoundToURL("${PAGES_PREFIX}index.html")`)
  expect(sw).toMatch(/registerRoute\(\/\^https:\\\/\\\/transport\\\.tallinn\\\.ee\\\/\/,new \w+\.NetworkOnly/)
  // 404.html is for the host, not the precache.
  expect(sw).not.toContain('404.html')
})

test('the build output has 404.html as a copy of index.html, an empty .nojekyll, and no _headers or _redirects', () => {
  const dir = resolve(PAGES_OUT_DIR)
  const index = readFileSync(resolve(dir, 'index.html'), 'utf8')
  expect(readFileSync(resolve(dir, '404.html'), 'utf8')).toBe(index)
  expect(readFileSync(resolve(dir, '.nojekyll'), 'utf8')).toBe('')
  expect(existsSync(resolve(dir, '_headers'))).toBe(false)
  expect(existsSync(resolve(dir, '_redirects'))).toBe(false)
})
