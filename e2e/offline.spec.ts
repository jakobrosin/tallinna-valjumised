/// <reference lib="dom" />
import { expect, test } from '@playwright/test'

/**
 * Runs in the "pwa" project with service workers allowed. The worker must
 * precache the shell and the stop list and serve them offline, including a
 * stop deep link opened cold. Nothing here mocks the live endpoint: with a
 * worker active the page's requests are not routable, and offline the live
 * request simply fails, which is the state under test.
 */
test('the shell, a stop and a place deep link open offline once the worker is installed', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
  // Wait until the worker controls the page and its precache is complete.
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }),
      )
    }
    return reg.active?.state
  })

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()

  // Cold deep link to a stop while offline: shell and stop list come from the precache.
  await page.goto('/stop/1013')
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/Laen|ei leitud/)
  await expect(page.getByRole('link', { name: 'Tagasi' })).toBeVisible()
  // After the identity part ("Suunas …") the status line says the device is offline.
  await expect(page.locator('.update-status')).toHaveText(/Oled võrguühenduseta\./)

  // Cold deep link to a place while offline: the stop headings come from the precached stop list.
  await page.goto('/place/bussijaam')
  await expect(page.getByRole('heading', { level: 1, name: 'Tallinna bussijaam' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(7)
  await expect(page.locator('.update-status')).toHaveText(/Oled võrguühenduseta\./)

  // Cold deep link to the manual while offline: its text is part of the bundle.
  await page.goto('/juhend')
  await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Kui midagi ei tööta' })).toBeVisible()
  await expect(page).toHaveTitle('Kasutusjuhend – Tallinna väljumised')
  await context.setOffline(false)
})

test('the precache holds the shell and stop list, and nothing from the live-data origin', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(req.url)
    }
    return urls
  })
  // Workbox stores precached URLs with a revision query string.
  expect(cached.some((u) => u.includes('/stops.json'))).toBe(true)
  expect(cached.some((u) => /\/assets\/index-[^/]*\.js/.test(u))).toBe(true)
  expect(cached.filter((u) => u.includes('transport.tallinn.ee'))).toEqual([])
  // The worker's live-data route is a literal, not a reference to a build-time constant.
  const sw = await page.evaluate(async () => (await fetch('/sw.js')).text())
  expect(sw).not.toContain('LIVE_DATA_ORIGIN')
})

test('the worker is asked for a new version when the page becomes visible, at most once an hour', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __updateCalls: number }
    w.__updateCalls = 0
    const original = ServiceWorkerRegistration.prototype.update
    ServiceWorkerRegistration.prototype.update = function (this: ServiceWorkerRegistration) {
      w.__updateCalls++
      return original.call(this)
    }
  })
  await page.clock.install()
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  const returnToPage = () =>
    page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'))
      return (window as unknown as { __updateCalls: number }).__updateCalls
    })
  // Within the first hour after registering, a return does not ask.
  await page.waitForTimeout(500)
  expect(await returnToPage()).toBe(0)
  // An hour later it asks once, and not again on the next returns.
  await page.clock.fastForward('01:00:01')
  await expect.poll(returnToPage).toBe(1)
  expect(await returnToPage()).toBe(1)
  expect(await returnToPage()).toBe(1)
  // Nothing reloaded the page: the app still shows the same screen.
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
})
