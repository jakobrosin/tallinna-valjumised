import { defineConfig, devices } from '@playwright/test'

/**
 * The browser tests' own port. 4173 is Vite's default preview port, which
 * the owner's device testing over Tailscale uses; reusing a server there
 * could run the tests against an old build.
 */
const PORT = 4183

export default defineConfig({
  testDir: './e2e',
  // Text snapshots only (the accessibility-tree guard, e2e/a11y-tree.spec.ts): the same file on
  // every platform and project, so baselines recorded on a Mac are compared as they are on Linux.
  snapshotPathTemplate: '{testDir}/__snapshots__/{testFilePath}/{arg}{ext}',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
    locale: 'et-EE',
    timezoneId: 'Europe/Tallinn',
    // Route mocking must see every request; the service worker would bypass it.
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'], browserName: 'chromium' },
      testIgnore: /offline\.spec\.ts/,
    },
    {
      // The Home Screen app: service worker allowed, so these tests cannot
      // mock the live endpoint and only check what the worker serves.
      name: 'pwa',
      use: { ...devices['Pixel 7'], browserName: 'chromium', serviceWorkers: 'allow' },
      testMatch: /offline\.spec\.ts/,
    },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    // Always a fresh build: a server left on this port fails the run instead of being tested.
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
