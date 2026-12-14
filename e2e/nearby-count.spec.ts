/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  CENTRAL_TALLINN,
  announcements,
  expectNoSeriousA11yViolations,
  recordAnnouncements,
  scriptGeolocation,
} from './helpers.ts'

/**
 * How many stops the first screen lists: every stop within 300 metres of
 * the person, nearest first, and when that is fewer than eight, the nearest
 * eight within 1500 metres. The stop list is the frozen copy the ARIA
 * snapshots use, so the counts below do not move with `npm run stops:update`:
 * twelve stops within 300 metres of Vabaduse väljak, 28 beside Hobujaama,
 * and three on Toompea, where the list is filled up to eight.
 */

const STOPS_FIXTURE = readFileSync(new URL('./fixtures/stops-tree.json', import.meta.url), 'utf8')
const LOCATE = { name: 'Näita minule lähimaid peatuseid' }
const HOBUJAAMA = { latitude: 59.4373, longitude: 24.7581 }
const TOOMPEA = { latitude: 59.4372, longitude: 24.737 }

test.beforeEach(async ({ page }) => {
  await page.route('**/stops.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: STOPS_FIXTURE }),
  )
})

const nearbyLinks = (page: Page) => page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link')

/** The distance part of each link's visible text, in metres ("80 meetrit" is 80). */
async function shownMetres(page: Page): Promise<number[]> {
  const texts = await page.locator('a[data-list="nearby"] .stop-distance').allTextContents()
  return texts.map((t) => {
    const km = /^(?:umbes )?(\d+),(\d) kilomeetrit$/.exec(t)
    if (km) return Number(km[1]) * 1000 + Number(km[2]) * 100
    const m = /^(?:umbes )?(\d+) meetrit?$/.exec(t)
    if (!m) throw new Error(`unexpected distance "${t}"`)
    return Number(m[1])
  })
}

test('city centre: all twelve stops within 300 metres, nearest first; counted, focus on the nearest, axe passes', async ({
  page,
}) => {
  await recordAnnouncements(page)
  await scriptGeolocation(page, [{ ...CENTRAL_TALLINN, accuracy: 20 }])
  await page.goto('/')
  await page.getByRole('button', LOCATE).click()

  await expect(nearbyLinks(page)).toHaveCount(12)
  await expect(nearbyLinks(page).first()).toBeFocused()
  await expect.poll(() => announcements(page)).toEqual(['12 lähedal asuvat peatust leitud.'])
  const metres = await shownMetres(page)
  expect(metres.every((m) => m <= 300)).toBe(true)
  expect([...metres].sort((a, b) => a - b)).toEqual(metres)
  // The landmark sentence names the first, nearest stop.
  const first = nearbyLinks(page).first()
  await expect(page.getByText(/^Lähim peatus /)).toHaveText(
    `Lähim peatus ${await first.locator('.stop-name').textContent()}, ${await first.locator('.stop-distance').textContent()}.`,
  )
  await expectNoSeriousA11yViolations(page)
})

test('beside Hobujaama: 28 stops within 300 metres, every one listed and counted, each one Tab stop', async ({ page }) => {
  await recordAnnouncements(page)
  await scriptGeolocation(page, [{ ...HOBUJAAMA, accuracy: 20 }])
  await page.goto('/')
  await page.getByRole('button', LOCATE).click()
  await expect(nearbyLinks(page)).toHaveCount(28)
  await expect(nearbyLinks(page).first()).toBeFocused()
  await expect.poll(() => announcements(page)).toEqual(['28 lähedal asuvat peatust leitud.'])
  expect((await shownMetres(page)).every((m) => m <= 300)).toBe(true)
  for (let i = 1; i < 28; i++) {
    await page.keyboard.press('Tab')
    await expect(nearbyLinks(page).nth(i)).toBeFocused()
  }
  await page.keyboard.press('Tab')
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Kasutusjuhend' })).toBeFocused()
})

test('Toompea: only three within 300 metres, so the nearest eight are listed, some farther than 300', async ({ page }) => {
  await recordAnnouncements(page)
  await scriptGeolocation(page, [{ ...TOOMPEA, accuracy: 20 }])
  await page.goto('/')
  await page.getByRole('button', LOCATE).click()
  await expect(nearbyLinks(page)).toHaveCount(8)
  await expect.poll(() => announcements(page)).toEqual(['8 lähedal asuvat peatust leitud.'])
  const metres = await shownMetres(page)
  expect(metres.filter((m) => m <= 300)).toHaveLength(3)
  expect(Math.max(...metres)).toBeGreaterThan(300)
})

test('"Uuenda asukohta" from the centre to Toompea: the list goes from twelve to eight, counted once, focus kept on the button', async ({
  page,
}) => {
  await recordAnnouncements(page)
  await scriptGeolocation(page, [
    { ...CENTRAL_TALLINN, accuracy: 20 },
    { ...TOOMPEA, accuracy: 20 },
  ])
  await page.goto('/')
  await page.getByRole('button', LOCATE).click()
  await expect(nearbyLinks(page)).toHaveCount(12)
  await expect.poll(() => announcements(page)).toEqual(['12 lähedal asuvat peatust leitud.'])
  const update = page.getByRole('button', { name: 'Uuenda asukohta' })
  await update.focus()
  await update.press('Enter')
  await expect(nearbyLinks(page)).toHaveCount(8)
  await expect(update).toBeFocused()
  await expect.poll(() => announcements(page)).toEqual(['12 lähedal asuvat peatust leitud.', '8 lähedal asuvat peatust leitud.'])
})

test('at 320 pixels with 200 percent text, 28 stops: no sideways scrolling, every target at least 44 pixels', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await scriptGeolocation(page, [{ ...HOBUJAAMA, accuracy: 20 }])
  await page.goto('/')
  await page.getByRole('button', LOCATE).click()
  await expect(nearbyLinks(page)).toHaveCount(28)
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
  }
  await expectNoSeriousA11yViolations(page)
})
