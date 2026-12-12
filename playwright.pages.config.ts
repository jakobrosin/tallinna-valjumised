import { defineConfig, devices } from '@playwright/test'
import { PAGES_ORIGIN, PAGES_OUT_DIR, PAGES_PORT, PAGES_PREFIX } from './e2e/pages/site.ts'

/**
 * The sub-path smoke suite (`npm run test:e2e:pages`): the app built for
 * GitHub Pages under a prefix, served by a server that answers like Pages
 * (e2e/pages/server.ts: no rewrites, unknown addresses get 404.html with
 * status 404). The build goes to dist-pages, never dist, because dist is
 * what the owner's device preview on port 4173 serves. The main suite
 * (playwright.config.ts) is unchanged and tests the root-path build.
 */
export default defineConfig({
  testDir: './e2e/pages',
  testMatch: /\.pages\.ts$/,
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  outputDir: 'test-results/pages',
  use: {
    baseURL: PAGES_ORIGIN,
    trace: 'on-first-retry',
    locale: 'et-EE',
    timezoneId: 'Europe/Tallinn',
  },
  projects: [
    {
      // Service worker blocked, so the live feed can be mocked with page.route.
      name: 'pages',
      use: { ...devices['Pixel 7'], browserName: 'chromium', serviceWorkers: 'block' },
      testIgnore: /offline\.pages\.ts/,
    },
    {
      // The Home Screen app: service worker allowed; nothing here can mock the live feed.
      name: 'pages-pwa',
      use: { ...devices['Pixel 7'], browserName: 'chromium', serviceWorkers: 'allow' },
      testMatch: /offline\.pages\.ts/,
    },
  ],
  webServer: {
    command: `npx vite build --outDir ${PAGES_OUT_DIR} --emptyOutDir && node e2e/pages/server.ts ${PAGES_OUT_DIR} ${PAGES_PORT}`,
    env: { BASE_PATH: PAGES_PREFIX },
    url: `${PAGES_ORIGIN}${PAGES_PREFIX}`,
    // Always a fresh build: a server left on this port fails the run instead of being tested.
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
