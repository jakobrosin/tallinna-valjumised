/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { MONTHS } from './src/i18n/months.ts'
import { extractChangelog } from './src/lib/changelog.ts'
import { extractManual } from './src/lib/manual.ts'
import { tallinnIsoDate } from './src/lib/tallinnDate.ts'

const LIVE_DATA_ORIGIN = 'https://transport.tallinn.ee'

/**
 * Deploy under a sub-path by setting BASE_PATH=/repo-name/. The publish
 * workflow (.github/workflows/ci.yml) sets it for GitHub Pages: the
 * repository variable PAGES_BASE_PATH, or /<repository name>/. A value
 * without both slashes would give asset and router paths that do not join,
 * so the build stops instead.
 */
const BASE = process.env.BASE_PATH || '/'
if (!BASE.startsWith('/') || !BASE.endsWith('/')) {
  throw new Error(`BASE_PATH must start and end with "/", for example "/tallinna-valjumised/"; got "${BASE}"`)
}

/**
 * Content Security Policy for production builds. Dev mode needs inline
 * styles/scripts for HMR, so the meta tag is only injected at build time.
 * GitHub Pages cannot send response headers, so this meta tag is the only
 * place the policy reaches the browser. `frame-ancestors` is left out
 * because browsers ignore it in a meta tag (see README, „Paigaldamine“).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  `connect-src 'self' ${LIVE_DATA_ORIGIN}`,
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')

function cspPlugin(): Plugin {
  return {
    name: 'csp-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      )
    },
  }
}

/**
 * GitHub Pages has no rewrite rules: an address it has no file for, such as
 * `/stop/1013` or `/juhend` opened cold, is answered with the site's
 * `404.html` (HTTP status 404). A copy of `index.html` there starts the app,
 * whose router reads the address. Written into whatever directory the build
 * writes to (`--outDir`), so every build output has it. `.nojekyll` tells
 * Pages not to run Jekyll over a branch deploy; the Actions deploy does not
 * run Jekyll anyway, so it is only a safeguard. The service worker never
 * precaches `404.html` (see `globIgnores`): its navigate fallback serves
 * `index.html`.
 */
function staticHostFilesPlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'static-host-files',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    writeBundle() {
      copyFileSync(resolve(outDir, 'index.html'), resolve(outDir, '404.html'))
      writeFileSync(resolve(outDir, '.nojekyll'), '')
    },
  }
}

/**
 * The user manual's one source is README.md between the markers
 * `<!-- kasutusjuhend:algus -->` and `<!-- kasutusjuhend:lõpp -->`. This
 * plugin exposes only that part as the virtual module
 * `virtual:kasutusjuhend` (a string), so the technical documentation after
 * it never reaches the bundle. Missing or misplaced markers throw, which
 * fails the build, the dev server and the unit tests loudly. README.md is
 * watched, so an edit shows up in the dev server.
 */
const MANUAL_MODULE = 'virtual:kasutusjuhend'
const README = fileURLToPath(new URL('./README.md', import.meta.url))

function manualPlugin(): Plugin {
  const resolvedId = `\0${MANUAL_MODULE}`
  return {
    name: 'kasutusjuhend',
    resolveId(id) {
      return id === MANUAL_MODULE ? resolvedId : undefined
    },
    load(id) {
      if (id !== resolvedId) return undefined
      this.addWatchFile(README)
      return `export default ${JSON.stringify(extractManual(readFileSync(README, 'utf8')))}\n`
    },
  }
}

/**
 * The changelog („Muudatuste logi“) has one source too: CHANGELOG.md in the
 * repository root. This plugin checks the whole file against its
 * conventions (src/lib/changelog.ts) and exposes the newest releases as the
 * virtual module `virtual:muudatuste-logi` (`{ markdown, older }`), which the
 * manual page shows after the manual. A missing file, a file without a
 * release or any broken convention throws, with the line and what to fix,
 * which fails the build, the dev server and the unit tests. The file is
 * watched, so an edit shows up in the dev server.
 */
const CHANGELOG_MODULE = 'virtual:muudatuste-logi'
const CHANGELOG = fileURLToPath(new URL('./CHANGELOG.md', import.meta.url))

function changelogPlugin(): Plugin {
  const resolvedId = `\0${CHANGELOG_MODULE}`
  return {
    name: 'muudatuste-logi',
    resolveId(id) {
      return id === CHANGELOG_MODULE ? resolvedId : undefined
    },
    load(id) {
      if (id !== resolvedId) return undefined
      this.addWatchFile(CHANGELOG)
      if (!existsSync(CHANGELOG)) {
        throw new Error('CHANGELOG.md is missing from the repository root; the manual page shows it (see „Muudatuste logi“ in README.md).')
      }
      return `export default ${JSON.stringify(extractChangelog(readFileSync(CHANGELOG, 'utf8'), MONTHS))}\n`
    },
  }
}

/**
 * The build date in Europe/Tallinn, shown as "Versioon 12. detsember 2026"
 * at the end of every screen (decision D10). Written into the bundle as a
 * constant, so no inline script is needed and the CSP stays as it is.
 */
const BUILD_DATE = tallinnIsoDate(new Date())

export default defineConfig({
  base: BASE,
  define: {
    __BUILD_DATE__: JSON.stringify(BUILD_DATE),
  },
  plugins: [
    react(),
    manualPlugin(),
    changelogPlugin(),
    cspPlugin(),
    staticHostFilesPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registered from src/app/serviceWorker.ts through virtual:pwa-register,
      // which also asks for updates on return; nothing is injected into
      // index.html, so the CSP needs no inline script.
      injectRegister: false,
      // Everything under public/ that matches globPatterns below is precached
      // already; listing files in includeAssets as well put them in twice.
      manifest: {
        name: 'Tallinna väljumised',
        // iOS may truncate this under the icon; Jakob chose the full name (DESIGN.md section 15).
        short_name: 'Tallinna väljumised',
        description: 'Lähedal asuvad peatused ja järgmised väljumised reaalajas.',
        lang: 'et',
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        // The light page background (--bg in src/index.css), so the Home Screen launch screen
        // matches the page (DESIGN.md 17.3); src/theme.test.ts checks both.
        background_color: '#f4f6fa',
        // The light page background, the top surface of every screen since the header went
        // (12 December 2026); index.html sets per-scheme theme colours.
        theme_color: '#f4f6fa',
        // Relative to the manifest, which sits at the base path, so they work under any prefix.
        // They must be relative: the plugin finds them in public/ by these paths to precache
        // them, and an absolute "/repo/icons/…" matched nothing, so a sub-path build left
        // both icons out of the precache.
        icons: [
          // Drawn by scripts/make-icons.ts (DESIGN.md 17.11). The maskable icon is a file of its
          // own with the art inside the safe zone; one file for both purposes is advised against.
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Set explicitly: the plugin only sets them for some register modes,
        // and without them a new worker waits forever and users keep the old
        // shell and stop list.
        skipWaiting: true,
        clientsClaim: true,
        // The app shell and the stop asset are precached together with content
        // hashes, so an update swaps both atomically. Running pages keep their
        // in-memory stop list, so activating mid-session is safe.
        // The plugin adds the manifest and its icons itself, so the glob
        // leaves them out to keep each file in the precache once.
        // The browser icons are precached too; icon.svg is also the first screen's decorative mark.
        globPatterns: ['**/*.{js,css,html,json}', 'icons/apple-touch-icon.png', 'icons/icon.svg', 'icons/icon-32.png'],
        // A copy of index.html for GitHub Pages (staticHostFilesPlugin); caching it twice is waste.
        globIgnores: ['404.html'],
        navigateFallback: `${BASE}index.html`,
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Live departures must never be served from cache. This must be a
            // literal: the matcher is serialised into sw.js, where no
            // constant from this file exists. (A function that referenced
            // LIVE_DATA_ORIGIN threw inside the worker on every request.)
            urlPattern: /^https:\/\/transport\.tallinn\.ee\//,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  build: {
    // Vite's "baseline-widely-available" set, written out so the supported
    // browsers are a decision in this file: iOS and Safari 16.4, Chrome and
    // Edge 111, Firefox 114. The README states the same minimum.
    target: ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4'],
  },
  preview: {
    // Allow testing from the tailnet (tailscale serve proxies to this server).
    allowedHosts: ['.ts.net'],
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    restoreMocks: true,
  },
})
