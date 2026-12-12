import { expect, test } from '@playwright/test'

test('the Home Screen name, and status bar colours that match the top of the page', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'Tallinna väljumised')
  await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')).toHaveAttribute(
    'content',
    '#ffffff',
  )
  await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toHaveAttribute(
    'content',
    '#121212',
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
  expect(await top()).toEqual({ body: 'rgb(255, 255, 255)', painted: 'rgb(255, 255, 255)' })
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await top()).toEqual({ body: 'rgb(18, 18, 18)', painted: 'rgb(18, 18, 18)' })
  await page.emulateMedia({ colorScheme: 'light' })

  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  const manifest = await (await request.get(href ?? '/manifest.webmanifest')).json()
  expect(manifest.short_name).toBe('Tallinna väljumised')
  expect(manifest.theme_color).toBe('#ffffff')
})
