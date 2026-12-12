/// <reference lib="dom" />
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EXPECTED_CSP } from './helpers.ts'

/**
 * The root-path build as GitHub Pages receives it. Pages cannot send
 * response headers, so the security policy must be in the page itself; the
 * sub-path build has the same checks in e2e/pages/smoke.pages.ts.
 */
test('the built page carries the Content-Security-Policy and referrer meta tags', async ({ page }) => {
  await page.goto('/')
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(csp?.split('; ')).toEqual(EXPECTED_CSP)
  // Nothing in the policy loosens it for inline code or data URLs.
  expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|data:/)
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer')
})

test('the build writes 404.html as a copy of index.html and an empty .nojekyll, and no host header files', () => {
  const dir = resolve('dist')
  const index = readFileSync(resolve(dir, 'index.html'), 'utf8')
  expect(readFileSync(resolve(dir, '404.html'), 'utf8')).toBe(index)
  expect(readFileSync(resolve(dir, '.nojekyll'), 'utf8')).toBe('')
  expect(existsSync(resolve(dir, '_headers'))).toBe(false)
  expect(existsSync(resolve(dir, '_redirects'))).toBe(false)
})
