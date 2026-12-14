/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { at, expect, test } from './fixtures.ts'
import { PAGES_ORIGIN, PAGES_PREFIX } from './site.ts'

/**
 * The sub-path build with the service worker allowed (project "pages-pwa"):
 * the worker must register at the prefix, precache only prefixed addresses
 * and serve the shell offline for every route. Nothing here mocks the live
 * feed, so no test opens a stop page while online. The request guard in
 * fixtures.ts also sees the worker's own requests.
 */

async function waitForControllingWorker(page: Page): Promise<{ scope: string; script: string }> {
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }),
      )
    }
    return { scope: reg.scope, script: navigator.serviceWorker.controller?.scriptURL ?? '' }
  })
}

test('the worker registers with the prefix as its scope and precaches only prefixed addresses', async ({ page }) => {
  await page.goto(at())
  const { scope, script } = await waitForControllingWorker(page)
  expect(scope).toBe(`${PAGES_ORIGIN}${PAGES_PREFIX}`)
  expect(script).toBe(`${PAGES_ORIGIN}${PAGES_PREFIX}sw.js`)

  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(req.url)
    }
    return urls
  })
  const paths = cached.map((u) => new URL(u).pathname)
  expect(cached.every((u) => u.startsWith(`${PAGES_ORIGIN}${PAGES_PREFIX}`)), cached.join('\n')).toBe(true)
  for (const file of ['index.html', 'stops.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg']) {
    expect(paths, file).toContain(`${PAGES_PREFIX}${file}`)
  }
  expect(paths.filter((p) => p.endsWith('404.html'))).toEqual([])
  expect(cached.filter((u) => u.includes('transport.tallinn.ee'))).toEqual([])
})

test('offline, the first screen reloads and a stop, a place and the manual open cold from the worker', async ({
  page,
  context,
}) => {
  await page.goto(at())
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()
  await waitForControllingWorker(page)

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Lähimad peatused' })).toBeVisible()

  // The worker answers the navigation with the shell (status 200, not the host's 404).
  const stop = await page.goto(at('stop/1013'))
  expect(stop?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Astri/)
  await expect(page.getByRole('link', { name: 'Tagasi' })).toHaveAttribute('href', PAGES_PREFIX)
  // The live feed is network-only: offline there is no cached answer, and the page says so.
  await expect(page.locator('.update-status')).toHaveText(/Oled võrguühenduseta\./)

  // A place opens cold too; its stop headings come from the precached stop list.
  const place = await page.goto(at('place/lennujaam'))
  expect(place?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Lennujaam' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(3)
  await expect(page.locator('.update-status')).toHaveText(/^3 peatust, kaugused lennujaamast, mitte sinu asukohast\. Oled võrguühenduseta\./)

  const manual = await page.goto(at('juhend'))
  expect(manual?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Kasutusjuhend' })).toBeVisible()
  await expect(page).toHaveTitle('Kasutusjuhend – Tallinna väljumised')
  // The changelog is part of the bundle too, so it shows offline.
  await expect(page.getByRole('heading', { level: 2, name: 'Muudatuste logi' })).toBeVisible()
  await context.setOffline(false)
})
