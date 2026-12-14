/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import {
  CENTRAL_TALLINN,
  SEARCH_TOGGLE,
  announcements,
  expectNoSeriousA11yViolations,
  focusBody,
  mockSiri,
  openSearch,
  recordAnnouncements,
  scriptGeolocation,
} from './helpers.ts'

/**
 * The first screen's places disclosure, "Olulised kohad": a button right
 * after "Otsi peatust", closed by default, whose open region is a list of
 * the eight places as links, named by the button. Opening leaves focus on
 * the button. A place opened from it is marked as pushed from home, so its
 * Back goes back to the first screen with the list still open and focus on
 * that place's link.
 */

const LOCATE = { name: 'Näita minule lähimaid peatuseid' }
const PLACES_TOGGLE = { name: 'Olulised kohad' }
const PLACE_NAMES = [
  'Tallinna bussijaam',
  'Balti jaam',
  'Ülemiste jaam',
  'Lennujaam',
  'Reisisadama A-terminal',
  'Reisisadama D-terminal',
  'Eesti Pimedate Liit',
  'Põhja-Eesti Pimedate Ühing',
]
const UUS_SADAMA = 'Uus-Sadama, suunas Väike-Õismäe, Tiskre, Laagri alevik, 290 meetrit, bussid 8, 19, 25'

const placesToggle = (page: Page) => page.getByRole('button', PLACES_TOGGLE)
const placesList = (page: Page) => page.getByRole('list', { name: 'Olulised kohad' })
const placeLink = (page: Page, name: string) => placesList(page).getByRole('link', { name, exact: true })

test('closed by default, right after "Otsi peatust"; opening leaves focus on the button and shows the eight places', async ({
  page,
}) => {
  await recordAnnouncements(page)
  await page.goto('/')
  const toggle = placesToggle(page)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const region = page.locator(`#${await toggle.getAttribute('aria-controls')}`)
  await expect(region).toBeHidden()
  await expect(region).toBeEmpty()
  const buttons = await page.locator('main button').allInnerTexts()
  expect(buttons.slice(0, 3)).toEqual(['Näita minule lähimaid peatuseid', 'Otsi peatust', 'Olulised kohad'])

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle).toBeFocused()
  await expect(placesList(page).getByRole('link')).toHaveText(PLACE_NAMES)
  for (const box of await placesList(page).getByRole('link').evaluateAll((links) =>
    links.map((a) => a.getBoundingClientRect().height),
  ))
    expect(box).toBeGreaterThanOrEqual(44)
  expect(await announcements(page)).toEqual([])
  await expectNoSeriousA11yViolations(page)
})

test('WebKit-like presses, which leave focus on the body, still put focus on the button when opening and closing', async ({
  page,
}) => {
  await page.goto('/')
  await focusBody(page)
  await placesToggle(page).dispatchEvent('click')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(placesToggle(page)).toBeFocused()
  await focusBody(page)
  await placesToggle(page).dispatchEvent('click')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(placesToggle(page)).toBeFocused()
})

test('first screen, "Olulised kohad", a place, a stop, then Back, Back, Back, with focus checked at every step', async ({
  page,
}) => {
  await mockSiri(page)
  await recordAnnouncements(page)
  await page.goto('/')
  const start = page.url()
  await placesToggle(page).click()
  await placeLink(page, 'Reisisadama D-terminal').click()

  await expect(page).toHaveURL(/\/place\/d-terminal$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Reisisadama D-terminal' })).toBeFocused()
  await expect(page).toHaveTitle('Reisisadama D-terminal – Tallinna väljumised')
  await expect.poll(() => announcements(page)).toEqual(['Väljumised laaditud, 3 peatust.'])

  await page.getByRole('link', { name: UUS_SADAMA }).click()
  await expect(page).toHaveURL(/\/stop\/147045$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Uus-Sadama' })).toBeFocused()

  // Back 1: Tagasi on the stop page returns to the place, focus on the stop's heading link.
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(/\/place\/d-terminal$/)
  await expect(page.getByRole('link', { name: UUS_SADAMA })).toBeFocused()

  // Back 2: Tagasi on the place page goes back to the first screen: the list is still open, focus on the place link.
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(start)
  await expect(page).toHaveTitle('Lähimad peatused – Tallinna väljumised')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(placeLink(page, 'Reisisadama D-terminal')).toBeFocused()

  // Back 3: the browser's Back leaves the app, so no Tagasi added an entry of its own.
  await page.goBack()
  await expect(page).not.toHaveURL(start)
})

test('the browser\'s Forward and Back between the first screen and a place: the place heading, then the place link again', async ({
  page,
}) => {
  await mockSiri(page)
  await page.goto('/')
  await placesToggle(page).click()
  await placeLink(page, 'Balti jaam').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Balti jaam' })).toBeFocused()
  await page.goBack()
  await expect(placeLink(page, 'Balti jaam')).toBeFocused()
  await page.goForward()
  await expect(page.getByRole('heading', { level: 1, name: 'Balti jaam' })).toBeFocused()
  await page.goBack()
  await expect(placeLink(page, 'Balti jaam')).toBeFocused()
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
})

test('Forward after coming back from a place and its stop lands on each page\'s heading; Back still returns focus to the link that opened the page', async ({
  page,
}) => {
  await mockSiri(page)
  await page.goto('/')
  await placesToggle(page).click()
  await placeLink(page, 'Reisisadama D-terminal').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Reisisadama D-terminal' })).toBeFocused()
  await page.getByRole('link', { name: UUS_SADAMA }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Uus-Sadama' })).toBeFocused()
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page.getByRole('link', { name: UUS_SADAMA })).toBeFocused()
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(placeLink(page, 'Reisisadama D-terminal')).toBeFocused()

  // Forward from the first screen opens the place anew: focus on its heading, not on the stop opened earlier.
  await page.goForward()
  await expect(page).toHaveURL(/\/place\/d-terminal$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Reisisadama D-terminal' })).toBeFocused()
  await page.goForward()
  await expect(page).toHaveURL(/\/stop\/147045$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Uus-Sadama' })).toBeFocused()

  // Coming back from each page still returns to the link that opened it.
  await page.goBack()
  await expect(page.getByRole('link', { name: UUS_SADAMA })).toBeFocused()
  await page.goBack()
  await expect(placeLink(page, 'Reisisadama D-terminal')).toBeFocused()
})

test('keyboard only: Tab to the button, Enter opens with focus kept, Tab through the places, Enter opens one, Tagasi returns, Escape closes', async ({
  page,
}) => {
  await mockSiri(page)
  await page.goto('/')
  const order: string[] = []
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab')
    order.push(await page.evaluate(() => (document.activeElement as HTMLElement).innerText.trim()))
  }
  expect(order).toEqual(['Näita minule lähimaid peatuseid', 'Otsi peatust', 'Olulised kohad'])
  await page.keyboard.press('Enter')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(placesToggle(page)).toBeFocused()

  const links: string[] = []
  for (let i = 0; i < PLACE_NAMES.length + 1; i++) {
    await page.keyboard.press('Tab')
    links.push(await page.evaluate(() => (document.activeElement as HTMLElement).innerText.trim()))
  }
  // The places in order, then the footer: nothing else on the first screen before a location.
  expect(links).toEqual([...PLACE_NAMES, 'Kasutusjuhend'])

  await page.keyboard.press('Shift+Tab')
  await expect(placeLink(page, 'Põhja-Eesti Pimedate Ühing')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Põhja-Eesti Pimedate Ühing' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('link', { name: 'Tagasi' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(placeLink(page, 'Põhja-Eesti Pimedate Ühing')).toBeFocused()

  // Escape from a place link closes the list, focus on the button; Space opens it again.
  await page.keyboard.press('Escape')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(placesToggle(page)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(placesToggle(page)).toBeFocused()
  // Escape on the expanded button closes it too; with a modifier it does nothing.
  await page.keyboard.press('Shift+Escape')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'false')
  // Collapsed, Escape changes nothing.
  await page.keyboard.press('Escape')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(placesToggle(page)).toBeFocused()
})

test('both disclosures open at once: the search first, then the places; each Escape closes only its own; axe passes', async ({
  page,
}) => {
  await page.goto('/')
  const field = await openSearch(page)
  await field.fill('Balti')
  await placesToggle(page).click()
  await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'true')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  const yaml = await page.locator('main').ariaSnapshot()
  expect(yaml.indexOf('- search:')).toBeGreaterThan(-1)
  expect(yaml.indexOf('- search:')).toBeLessThan(yaml.indexOf('- button "Olulised kohad"'))
  await expectNoSeriousA11yViolations(page)

  await field.press('Escape')
  await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'false')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await placeLink(page, 'Lennujaam').press('Escape')
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(placesToggle(page)).toBeFocused()
})

test('with the places list open, the first location still moves focus to the nearest stop link', async ({ page }) => {
  await recordAnnouncements(page)
  await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 20 }])
  await page.goto('/')
  await placesToggle(page).click()
  await page.getByRole('button', LOCATE).click()
  await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused()
  await expect(placesToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => announcements(page)).toEqual(['12 lähedal asuvat peatust leitud.'])
  await expectNoSeriousA11yViolations(page)
})

test.describe('every location failure names the places, and "Olulised kohad" is right there', () => {
  const cases = [
    {
      what: 'denied',
      outcome: { error: 1 as const },
      text: 'Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht brauseri seadetes.',
    },
    {
      what: 'unavailable',
      outcome: { error: 2 as const },
      text: 'Asukohta ei õnnestunud määrata. Proovi uuesti, otsi peatust või vali oluline koht.',
    },
    {
      what: 'timed out',
      outcome: { error: 3 as const },
      text: 'Asukoha määramine võttis liiga kaua aega. Proovi uuesti, otsi peatust või vali oluline koht.',
    },
    {
      what: 'nothing within 1500 metres',
      outcome: { latitude: 59.0, longitude: 23.0, accuracy: 20 },
      text: 'Sinu lähedal peatusi ei leitud. Otsi peatust või vali oluline koht.',
    },
  ]
  for (const c of cases) {
    test(c.what, async ({ page }) => {
      await scriptGeolocation(page, [c.outcome])
      await recordAnnouncements(page)
      await page.goto('/')
      await page.getByRole('button', LOCATE).click()
      await expect(page.getByRole('status')).toHaveText(c.text)
      await expect(page.getByText(c.text, { exact: true }).first()).toBeVisible()
      expect(await announcements(page)).toEqual([c.text])
      await placesToggle(page).click()
      await expect(placesList(page).getByRole('link')).toHaveCount(8)
      await expectNoSeriousA11yViolations(page)
    })
  }
})

test('at 320 pixels with 200 percent text, the list open: no sideways scrolling, every target at least 44 pixels', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/')
  await openSearch(page)
  await placesToggle(page).click()
  await expect(placesList(page)).toBeVisible()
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
    // Every place name is whole: no ellipsis, no clipping.
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll('.place-list a, .place-list .stop-name')]
        .filter((el) => el.scrollWidth > el.clientWidth + 0.5)
        .map((el) => el.textContent),
    )
    expect(cut).toEqual([])
  }
  await expectNoSeriousA11yViolations(page)
})

test('the unknown-place page offers the same places, in the same order, from the same list', async ({ page }) => {
  await page.goto('/place/ei-ole')
  const list = page.getByRole('main').getByRole('list')
  await expect(list.getByRole('link')).toHaveText(PLACE_NAMES)
  await page.getByRole('link', { name: 'Tagasi' }).click()
  await placesToggle(page).click()
  const fromHome = await placesList(page).getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href')))
  expect(fromHome).toHaveLength(8)
  expect(fromHome.every((href) => /\/place\/[a-z-]+$/.test(href ?? ''))).toBe(true)
})

test('Back to a place page whose stop is no longer there puts focus on the heading', async ({ page }) => {
  await mockSiri(page)
  await page.goto('/')
  await placesToggle(page).click()
  await placeLink(page, 'Reisisadama D-terminal').click()
  await page.getByRole('link', { name: UUS_SADAMA }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Uus-Sadama' })).toBeFocused()

  // A new stop list without Uus-Sadama (147045) is published while the stop page is open, and the page is reloaded.
  await page.route('**/stops.json', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.stops = body.stops.filter((row: unknown[]) => row[0] !== '147045')
    await route.fulfill({ response, json: body })
  })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Sellist peatust ei leitud. Otsi peatust nime järgi.' })).toBeVisible()

  await page.getByRole('link', { name: 'Tagasi' }).click()
  await expect(page).toHaveURL(/\/place\/d-terminal$/)
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(2)
  await expect(page.getByRole('heading', { level: 1, name: 'Reisisadama D-terminal' })).toBeFocused()
})
