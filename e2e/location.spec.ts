import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  CENTRAL_TALLINN,
  announcements,
  expectNoSeriousA11yViolations,
  focusBody,
  geolocationOptions,
  mockSiri,
  openSearch,
  recordAnnouncements,
  scriptGeolocation,
} from './helpers.ts'

/** The nearby count as announced: "8 lähedal asuvat peatust leitud." or "1 lähedal asuv peatus leitud." */
const NEARBY_COUNT = /^(\d+ lähedal asuvat peatust|1 lähedal asuv peatus) leitud\.$/

/** Holds back the stop list so the position arrives first. */
async function delayStops(page: Page, ms: number) {
  await page.route('**/stops.json', async (route) => {
    await new Promise((r) => setTimeout(r, ms))
    await route.continue()
  })
}

const HERE = { ...CENTRAL_TALLINN, accuracy: 20 }

/**
 * True when the nearby section holds the stop list alone, named by the page heading: the list has
 * no heading of its own (Jakob, 13 December 2026) and no paragraph before it.
 */
async function listStandsAlone(page: Page): Promise<boolean> {
  return page.getByRole('list', { name: 'Lähimad peatused' }).evaluate((list) => {
    const h1 = document.querySelector('main h1')
    return (
      list.parentElement?.children.length === 1 &&
      h1 !== null &&
      list.getAttribute('aria-labelledby') === h1.id &&
      document.querySelectorAll('main h2').length === 0
    )
  })
}

test('approximate location: no notice paragraph, "umbes" distances and the count followed by the approximate sentence', async ({
  page,
}) => {
  await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 1200 }])
  await recordAnnouncements(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  const list = page.getByRole('list', { name: 'Lähimad peatused' })
  await expect(list).toBeVisible()
  // Jakob, 12 and 13 December 2026: no paragraph and no heading before the list.
  await expect(page.getByText('Asukoht on ligikaudne, seega')).toHaveCount(0)
  expect(await listStandsAlone(page)).toBe(true)
  await expect(page.getByText(/^Lähim peatus .+, umbes \d+ meetrit\.$/)).toBeVisible()
  for (const text of await list.getByRole('link').allTextContents()) {
    expect(text).toMatch(/umbes (\d00 meetrit|\d,\d kilomeetrit)/)
    expect(text).not.toContain('kaugusel')
  }
  await expect(page.getByRole('status')).toHaveText(/^\d+ lähedal asuva?t? peatust? leitud\. Asukoht on ligikaudne\.$/)
  expect(await announcements(page)).toHaveLength(1)
  await expectNoSeriousA11yViolations(page)
})

test('a timeout has its own text, announced once, and focus stays on the button', async ({ page }) => {
  await scriptGeolocation(page, [{ error: 3 }])
  await recordAnnouncements(page)
  await page.goto('/')
  const locate = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
  await locate.click()
  const text = 'Asukoha määramine võttis liiga kaua aega. Proovi uuesti või otsi peatust nime järgi.'
  await expect(page.getByRole('status')).toHaveText(text)
  await expect(page.locator('.inline-error')).toHaveText(text)
  await expect(locate).toBeFocused()
  expect(await announcements(page)).toEqual([text])
  await expectNoSeriousA11yViolations(page)
})

test('unavailable location has its own text', async ({ page }) => {
  await scriptGeolocation(page, [{ error: 2 }])
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  await expect(page.getByRole('status')).toHaveText(
    'Asukohta ei õnnestunud määrata. Proovi uuesti või otsi peatust nime järgi.',
  )
})

test('a failed "Uuenda asukohta" keeps the earlier list and says so', async ({ page }) => {
  await scriptGeolocation(page, [HERE, { error: 2 }])
  await recordAnnouncements(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  const list = page.getByRole('list', { name: 'Lähimad peatused' })
  await expect(list).toBeVisible()
  const before = await list.getByRole('link').allTextContents()
  const update = page.getByRole('button', { name: 'Uuenda asukohta' })
  await update.click()
  const text = 'Asukohta ei õnnestunud uuendada. Lähimad peatused on eelmise asukoha järgi.'
  await expect(page.getByRole('status')).toHaveText(text)
  await expect(page.locator('.inline-error')).toHaveText(text)
  await expect(list.getByRole('link')).toHaveText(before)
  await expect(update).toBeFocused()
  await expectNoSeriousA11yViolations(page)
})

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'

test('on an iPhone in Safari the denied text names Safari settings', async ({ page }) => {
  await page.addInitScript((ua) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => ua, configurable: true })
  }, IPHONE_UA)
  await scriptGeolocation(page, [{ error: 1 }])
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  await expect(page.getByRole('status')).toHaveText(
    'Asukoha kasutamine on keelatud. Otsi peatust nime järgi või luba asukoht Safari seadetes.',
  )
})

test('in the iPhone Home Screen app the denied text points to the phone settings', async ({ page }) => {
  await page.addInitScript((ua) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => ua, configurable: true })
    const original = window.matchMedia.bind(window)
    window.matchMedia = (query: string) =>
      query === '(display-mode: standalone)' ? ({ matches: true } as MediaQueryList) : original(query)
  }, IPHONE_UA)
  await scriptGeolocation(page, [{ error: 1 }])
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  await expect(page.getByRole('status')).toHaveText(
    "Asukoha kasutamine on keelatud. Otsi peatust nime järgi või luba asukoht seadme seadetes.",
  )
})

test.describe('decision D1: focus after the first successful location', () => {
  test('moves to the nearest stop link, and the count is still announced once', async ({ page }) => {
    await scriptGeolocation(page, [HERE])
    await recordAnnouncements(page)
    await page.goto('/')
    const locate = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
    await locate.focus()
    await page.keyboard.press('Enter')
    const first = page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()
    await expect(first).toBeFocused()
    await expect(page.getByRole('status')).toHaveText(NEARBY_COUNT)
    await page.waitForTimeout(500)
    expect(await announcements(page)).toHaveLength(1)
    await expectNoSeriousA11yViolations(page)
  })

  test('"Uuenda asukohta" keeps focus on the button', async ({ page }) => {
    await scriptGeolocation(page, [HERE, HERE])
    await recordAnnouncements(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused()
    const update = page.getByRole('button', { name: 'Uuenda asukohta' })
    // Let the first outcome be spoken; a press within its 150 ms gap would replace it, by design.
    await expect.poll(() => announcements(page)).toHaveLength(1)
    await update.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => announcements(page)).toHaveLength(2)
    await expect(update).toBeFocused()
  })

  test('when the stop list arrives after the position, focus moves then, if it is still on the button', async ({
    page,
  }) => {
    await delayStops(page, 1500)
    await scriptGeolocation(page, [HERE])
    await page.goto('/')
    const locate = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
    await locate.click()
    // The position is here, the list is not: focus waits on the button.
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeFocused()
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused({
      timeout: 5000,
    })
  })

  test('does not move focus when the person has moved on before the list arrived', async ({ page }) => {
    await delayStops(page, 1500)
    await scriptGeolocation(page, [HERE])
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    const search = await openSearch(page)
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeVisible({
      timeout: 5000,
    })
    await page.waitForTimeout(300)
    await expect(search).toBeFocused()
  })

  // WebKit does not focus a button on click or tap; Chromium does. These imitate WebKit by clicking
  // without focusing (dispatchEvent) while the active element is the body.
  test('WebKit-like: a click that leaves focus on the body still moves focus to the nearest stop link', async ({
    page,
  }) => {
    await scriptGeolocation(page, [HERE])
    await recordAnnouncements(page)
    await page.goto('/')
    const locate = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
    await focusBody(page)
    await locate.dispatchEvent('click')
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    const first = page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()
    await expect(first).toBeFocused()
    await expect(page.getByRole('status')).toHaveText(NEARBY_COUNT)
  })

  test('WebKit-like, list arriving later: the move still happens when focus stayed on the body', async ({ page }) => {
    await delayStops(page, 1500)
    await scriptGeolocation(page, [HERE])
    await page.goto('/')
    await focusBody(page)
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).dispatchEvent('click')
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused({
      timeout: 5000,
    })
  })

  test('WebKit-like, moved on: focus put in the search field before the list arrived stays there', async ({ page }) => {
    await delayStops(page, 1500)
    await scriptGeolocation(page, [HERE])
    await page.goto('/')
    await focusBody(page)
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).dispatchEvent('click')
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    const search = await openSearch(page)
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeVisible({
      timeout: 5000,
    })
    await page.waitForTimeout(300)
    await expect(search).toBeFocused()
  })

  test('WebKit-like, moved on and back to the body: focus that landed elsewhere after the press cancels the move', async ({
    page,
  }) => {
    await delayStops(page, 1500)
    await scriptGeolocation(page, [HERE])
    await page.goto('/')
    await focusBody(page)
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).dispatchEvent('click')
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    // The person visits the search field and leaves it (a screen reader cursor moving on, then off a control).
    await openSearch(page)
    await focusBody(page)
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeVisible({
      timeout: 5000,
    })
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
  })

  test('moves focus on the first success even when an earlier press failed', async ({
    page,
  }) => {
    await scriptGeolocation(page, [{ error: 2 }, HERE])
    await page.goto('/')
    const locate = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
    await locate.click()
    await expect(page.locator('.inline-error')).toBeVisible()
    await expect(locate).toBeFocused()
    await locate.click()
    await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused()
  })
})

test.describe('decision D9: location accuracy', () => {
  test('high accuracy; a cached position only on the first press, a fresh one for "Uuenda asukohta"', async ({
    page,
  }) => {
    await scriptGeolocation(page, [HERE, HERE])
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
    await page.getByRole('button', { name: 'Uuenda asukohta' }).click()
    await expect.poll(() => geolocationOptions(page).then((o) => o.length)).toBe(2)
    expect(await geolocationOptions(page)).toEqual([
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    ])
  })

  test('an accuracy worse than 100 metres is approximate, 100 or better is not', async ({ page }) => {
    await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 150 }, { ...CENTRAL_TALLINN, accuracy: 100 }])
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('status')).toHaveText(/Asukoht on ligikaudne\.$/)
    for (const text of await page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').allTextContents()) {
      expect(text).toContain('umbes')
    }
    await page.getByRole('button', { name: 'Uuenda asukohta' }).click()
    await expect(page.getByRole('status')).toHaveText(NEARBY_COUNT)
    for (const text of await page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').allTextContents()) {
      expect(text).not.toContain('umbes')
    }
  })
})

test('stop links end cut directions with "ja teised" (decision D8)', async ({ page }) => {
  await mockSiri(page)
  await page.goto('/')
  await (await openSearch(page)).fill('Vabaduse väljak')
  const labels = await page
    .getByRole('list', { name: / leitud$/ })
    .getByRole('link')
    .evaluateAll((links) => links.map((a) => a.getAttribute('aria-label') ?? ''))
  expect(
    labels.filter((l) => l.startsWith('Vabaduse väljak, suunas Väike-Õismäe, Pelguranna, Landi ja teised, bussid 3, 9, 16, 21, 41, 46')),
  ).toHaveLength(1)
  // A cut line list ends with "ja veel" instead (Jakob, 12 December 2026); stop 1280 has both cut.
  expect(labels).toContain('Vabaduse väljak, suunas Priisle, Kaubamaja, Seli ja teised, trollid 81, 83, bussid 35, 40, 42, 67 ja veel')
  expect(labels.filter((l) => / ja veel, /.test(l) || / ja teised$/.test(l))).toEqual([])
})
