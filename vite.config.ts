/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { extractManual } from './src/lib/manual.ts'
import { tallinnIsoDate } from './src/lib/tallinnDate.ts'

const LIVE_DATA_ORIGIN = 'https://transport.tallinn.ee'

/** Deploy under a sub-path (e.g. GitHub Pages) by setting BASE_PATH=/repo-name/. */
const BASE = process.env.BASE_PATH ?? '/'

/**
 * Content Security Policy for production builds. Dev mode needs inline
 * styles/scripts for HMR, so the meta tag is only injected at build time.
 * The deployment host should send the same policy as an HTTP header, adding
 * `frame-ancestors 'none'`, which browsers ignore in a meta tag.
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
 * Netlify reads `_redirects` and `_headers` from the publish directory. The
 * SPA fallback keeps deep links working on reload; the headers deliver the
 * CSP (with frame-ancestors, which only works as a header) and keep the
 * service worker uncached so updates are picked up.
 */
function netlifyFilesPlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'netlify-files',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      writeFileSync(resolve(outDir, '_redirects'), `${BASE}*    ${BASE}index.html   200\n`)
      writeFileSync(
        resolve(outDir, '_headers'),
        [
          '/*',
          `  Content-Security-Policy: ${CSP}; frame-ancestors 'none'`,
          '  X-Content-Type-Options: nosniff',
          '  Referrer-Policy: no-referrer',
          '  Permissions-Policy: geolocation=(self)',
          '',
          `${BASE}sw.js`,
          '  Cache-Control: no-cache',
          '',
          `${BASE}stops.json`,
          '  Cache-Control: no-cache',
          '',
        ].join('\n'),
      )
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
    cspPlugin(),
    netlifyFilesPlugin(),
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
        background_color: '#ffffff',
        // The light page background, the top surface of every screen since the header went
        // (12 December 2026); index.html sets per-scheme theme colours.
        theme_color: '#ffffff',
        icons: [
          { src: `${BASE}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${BASE}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${BASE}icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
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
        globPatterns: ['**/*.{js,css,html,json}', 'icons/apple-touch-icon.png'],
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
