import { expect, test } from '@playwright/test'

test('the Home Screen name, and status bar colours that match the top of the page', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'Tallinna väljumised')
  await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')).toHaveAttribute(
    'content',
    '#f4f6fa',
  )
  await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toHaveAttribute(
    'content',
    '#0f1115',
  )
  // There is no header since 12 December 2026, so the top of every screen is the page itself:
  // each theme colour is the body's background in that scheme, and nothing at the top of the
  // page paints a different one.
  const top = () =>
    page.evaluate(() => {
      const body = getComputedStyle(document.body).backgroundColor
      const atTop = document.elementFromPoint(document.documentElement.clientWidth / 2, 1)
      let el: Element | null = atTop
      let painted = 'rgba(0, 0, 0, 0)'
      while (el && painted === 'rgba(0, 0, 0, 0)') {
        painted = getComputedStyle(el).backgroundColor
        el = el.parentElement
      }
      return { body, painted }
    })
  expect(await top()).toEqual({ body: 'rgb(244, 246, 250)', painted: 'rgb(244, 246, 250)' })
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await top()).toEqual({ body: 'rgb(15, 17, 21)', painted: 'rgb(15, 17, 21)' })
  await page.emulateMedia({ colorScheme: 'light' })

  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  const manifest = await (await request.get(href ?? '/manifest.webmanifest')).json()
  expect(manifest.short_name).toBe('Tallinna väljumised')
  expect(manifest.theme_color).toBe('#f4f6fa')
  // The launch screen takes the light page colour too (DESIGN.md 17.3).
  expect(manifest.background_color).toBe('#f4f6fa')
})
