import { expect, test } from '@playwright/test'
import { CENTRAL_TALLINN, SEARCH_TOGGLE, mockSiri, openSearch } from './helpers.ts'

test.use({ geolocation: CENTRAL_TALLINN, permissions: ['geolocation'] })

/** The stop list is delayed so the location button is pressed before it has loaded; it must still take the press. */
async function delayStops(page: import('@playwright/test').Page, ms: number) {
  await page.route('**/stops.json', async (route) => {
    await new Promise((r) => setTimeout(r, ms))
    await route.continue()
  })
}

test('nearby flow by keyboard only: focus never drops, Back returns to the same link', async ({ page }) => {
  await mockSiri(page)
  await delayStops(page, 1500)
  await page.goto('/')

  // The first tab stop is the location button: no skip link, and the heading is not tabbable.
  await page.keyboard.press('Tab')
  const locate = page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' })
  await expect(locate).toBeFocused()
  await expect(locate).toBeEnabled()
  await page.keyboard.press('Enter')
  // The press lands before the stop list has arrived: the section says it is loading, not "no stops".
  await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeVisible()
  await expect(page.getByText('Laen lähimaid peatuseid.')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toHaveCount(0)
  await expect(page.getByText('Sinu lähedal peatusi ei leitud')).toHaveCount(0)
  // Focus stays on the button while the stop list is on its way, then moves to the nearest stop,
  // past the closed search disclosure; the count is announced as well.
  await expect(page.getByRole('button', { name: 'Uuenda asukohta' })).toBeFocused()
  const first = page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()
  await expect(first).toBeFocused()
  await expect(page.getByRole('status').last()).toContainText(/lähedal asuva?t? peatust? leitud\.$/)

  await expect(page.getByRole('button', SEARCH_TOGGLE)).toHaveAttribute('aria-expanded', 'false')

  // A second press, from the button three Shift+Tabs back (past the two disclosures), is confirmed
  // again with the same count and keeps focus there.
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('button', { name: 'Olulised kohad' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('button', SEARCH_TOGGLE)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  const update = page.getByRole('button', { name: 'Uuenda asukohta' })
  await expect(update).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').last()).toHaveText('')
  await expect(page.getByRole('status').last()).toContainText(/leitud\.$/)
  await expect(update).toBeFocused()

  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  const name = (await first.locator('.stop-name').textContent()) ?? ''
  await page.keyboard.press('Enter')
  const h1 = page.getByRole('heading', { level: 1 })
  await expect(h1).toHaveText(name)
  await expect(h1).toBeFocused()

  // Refresh keeps focus and stays enabled.
  await page.keyboard.press('Tab')
  const refresh = page.getByRole('button', { name: 'Uuenda' })
  await expect(refresh).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').last()).toHaveText(
    /^\S+ \S+ suunas .+, väljub (kohe|\d+ minuti pärast|kell \d{1,2}:\d\d)\. Uuendatud\.$/,
  )
  await expect(refresh).toBeFocused()
  await expect(refresh).toBeEnabled()

  // Back is the tab stop before Refresh (the heading is not tabbable); after it, focus is on the same stop link.
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('link', { name: 'Tagasi' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toBeFocused()
  await expect(page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first()).toContainText(name)
})

test('the stop page starts with Back and then the heading; nothing focusable comes before Back', async ({ page }) => {
  await mockSiri(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  await page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first().click()
  await expect(page).toHaveURL(/\/stop\/\w+$/)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  // From the h1, Shift+Tab reaches Back, which is the first control in the document (no skip link before it).
  await page.keyboard.press('Shift+Tab')
  const back = page.getByRole('link', { name: 'Tagasi' })
  await expect(back).toBeFocused()
  expect(await page.evaluate(() => document.querySelector('a, button, input') === document.activeElement)).toBe(true)
  await expect(page.locator('a[href="#main"]')).toHaveCount(0)

  await back.click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
})

for (const where of ['the home page', 'the home page with the search open', 'a stop page'] as const) {
  test(`every tabbable element on ${where} shows a focus outline and there is no keyboard trap`, async ({ page }) => {
    await mockSiri(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
    await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toBeVisible()
    if (where === 'a stop page') {
      await page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first().click()
      await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
    }
    if (where === 'the home page with the search open') {
      await (await openSearch(page)).fill('Kalev')
      await expect(page.getByRole('heading', { level: 2, name: / leitud$/ })).toBeVisible()
    }
    // Start the sweep at the first tab stop (the location button, or Back on
    // a stop page; there is no skip link), reached by the keyboard so that
    // focus-visible styles apply as they would for a user.
    const first =
      where === 'a stop page'
        ? page.getByRole('link', { name: 'Tagasi' })
        : page.getByRole('button', { name: 'Uuenda asukohta' })
    await first.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    await sweep(page)
  })
}

async function sweep(page: import('@playwright/test').Page) {
  const focusInfo = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return null
      const cs = getComputedStyle(el)
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0
      const shadow = cs.boxShadow !== 'none'
      const index = Array.from(document.querySelectorAll('a, button, input')).indexOf(el)
      return { index, label: el.tagName + ':' + (el.textContent ?? '').trim().slice(0, 40), visible: outline || shadow }
    })

  // Forward through every tab stop until focus leaves the document.
  const seen: number[] = []
  for (let i = 0; i < 60; i++) {
    if (i > 0) await page.keyboard.press('Tab')
    const info = await focusInfo()
    if (!info) break
    expect(info.visible, `${info.label} has no visible focus style`).toBe(true)
    expect(seen, `focus returned to ${info.label}: trap`).not.toContain(info.index)
    seen.push(info.index)
  }
  expect(seen.length).toBeGreaterThanOrEqual(2) // a stop page has exactly Back and Refresh
  expect(seen[0], 'the sweep must start at the first control in the document').toBe(0)

  // And backwards from the end, visiting the same stops in reverse order.
  await page.keyboard.press('Shift+Tab')
  for (let i = seen.length - 1; i > 0; i--) {
    const info = await focusInfo()
    expect(info?.index).toBe(seen[i])
    await page.keyboard.press('Shift+Tab')
  }
  expect((await focusInfo())?.index).toBe(seen[0])
}
