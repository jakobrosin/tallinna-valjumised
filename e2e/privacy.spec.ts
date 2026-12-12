import { expect, test } from '@playwright/test'
import { SIRI_URL, mockSiri } from './helpers.ts'

/** Distinctive digits that would stand out anywhere they leaked. */
const POSITION = { latitude: 59.437118, longitude: 24.753531 }
const FRAGMENTS = ['59.437', '24.753', '437118', '753531']

test.use({ geolocation: POSITION, permissions: ['geolocation'] })

test('the position never leaves the page: not in requests, URLs, storage, history or the console', async ({
  page,
  context,
}) => {
  await mockSiri(page)
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url() + ' ' + (r.postData() ?? '')))
  const consoleLines: string[] = []
  page.on('console', (m) => consoleLines.push(m.text()))

  await page.addInitScript(() => {
    const w = window as unknown as { __geoCalls: number }
    w.__geoCalls = 0
    const original = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
    navigator.geolocation.getCurrentPosition = (...args) => {
      w.__geoCalls++
      return original(...args)
    }
    const originalWatch = navigator.geolocation.watchPosition.bind(navigator.geolocation)
    navigator.geolocation.watchPosition = (...args) => {
      w.__geoCalls++
      return originalWatch(...args)
    }
  })

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(0)

  await page.getByRole('button', { name: 'Näita minule lähimaid peatuseid' }).click()
  await expect(page.getByRole('list', { name: 'Lähimad peatused' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(1)

  const homeState = await page.evaluate(() => JSON.stringify(history.state) + location.href)
  await page.getByRole('list', { name: 'Lähimad peatused' }).getByRole('link').first().click()
  await expect(page.getByRole('list', { name: 'Väljumised' })).toBeVisible()
  await page.waitForRequest(SIRI_URL)

  const everything = [
    ...requests,
    homeState,
    page.url(),
    ...consoleLines,
    await page.evaluate(() => JSON.stringify({ ls: { ...localStorage }, ss: { ...sessionStorage }, h: history.state })),
    ...(await context.cookies()).map((c) => c.name + c.value),
  ].join('\n')
  for (const f of FRAGMENTS) expect(everything, `found ${f}`).not.toContain(f)
})
